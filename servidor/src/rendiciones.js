// Rendiciones de Cobros: lo que se le rinde a cada cliente con cobro.
//
// Para un cliente y unos días: lo cobrado en efectivo y por transferencia (las
// que recibió Planet), menos lo que Planet le cobra por cada envío según su zona
// (cob_zonas → nivel → cob_tarifas, precios sin IVA).
//  · Entregados (tabla cobros): entran cuando están cobrados completos; lo que
//    se debe espera hasta que se pague. Cuentan por día de entrega.
//  · No entregados pero visitados (tabla cob_visitas): se cobra el envío, sin
//    plata cobrada. Cuentan por el día de la primera visita. "No visitado" y lo
//    asignado al depósito no se cobran. Un envío se cobra una sola vez.
// Los de días anteriores que todavía no se rindieron se suman solos. Al marcar
// "rendido" cada envío queda atado a esa rendición y ya no se puede cambiar.

import { ok, err } from './http.js';
import { texto, idValido, esVerdadero } from './util.js';
import { clientesCobro, clienteCobro, paraPantalla, rango, diaValido, sumarDias, diaDeFechaAR, deTodosSusNombres } from './cobros.js';
import { entregadosDe, noEntregadosDe, visitaDe, cookieLightdata, textoEstado } from './lightdata.js';
import { esAdmin } from './auth.js';

export const NIVELES = ['mismo', 'cercano', 'lejano', 'gba3'];
const VENTANA_DIAS = 30;          // como en cobros.js: venta hasta un mes antes de la entrega
const DETALLES_POR_TANDA = 40;    // pedidos a Lightdata por llamada (el plan gratis deja ~50)
const PENDIENTES_TTL_S = 600;
const REVISAR_CADA_MS = 3 * 3600000;   // un envío sin visita todavía se vuelve a mirar cada 3 horas

// Pagado completo: efectivo, transferencia, o mixto que llega al monto
const SQL_PAGADO = `(c.forma IN ('efectivo', 'transferencia') OR (c.forma = 'mixto' AND c.pago_efectivo + c.pago_transferencia >= c.monto))`;
// Ya se cobró como visita en una rendición anterior: el envío no se vuelve a cobrar
const COLUMNAS = `c.did, c.cliente, c.tracking, c.destinatario, c.direccion, c.chofer, c.monto, c.entregado, c.dia,
  c.forma, c.pago_efectivo, c.pago_transferencia, c.zona, c.transf_a, c.rendicion_id,
  EXISTS (SELECT 1 FROM cob_visitas v WHERE v.did = c.did AND v.rendicion_id > 0 AND v.rendicion_id <> c.rendicion_id AND v.no_cobrar = 0) AS ya_cobrado`;
const COLUMNAS_VISITA = 'v.did, v.cliente, v.tracking, v.chofer, v.zona, v.estado, v.fecha, v.dia, v.no_cobrar, v.rendicion_id';
// Visitas que cuentan: con visita, y que no terminaron entregadas (esas van por cobros)
const SQL_VISITA = "v.dia <> '' AND NOT EXISTS (SELECT 1 FROM cobros c WHERE c.did = v.did)";

// Lightdata manda la zona con el sufijo de nivel ("SUR 7 - Z5"): la tabla cob_zonas la tiene sin él ("sur 7")
export const claveZona = (z) => String(z || '').split(' - ')[0].trim().toLowerCase();

// Cuánto entró de cada forma
function pagos(c) {
  if (c.forma === 'efectivo') return { ef: c.monto, tr: 0 };
  if (c.forma === 'transferencia') return { ef: 0, tr: c.monto };
  return { ef: c.pago_efectivo, tr: c.pago_transferencia };
}

async function tablas(db, cliente) {
  const [z, t] = await db.batch([
    db.prepare('SELECT zona, nivel FROM cob_zonas'),
    db.prepare('SELECT nivel, precio FROM cob_tarifas WHERE cliente = ?').bind(cliente),
  ]);
  return {
    zonas: new Map(z.results.map((x) => [x.zona, x.nivel])),
    precios: new Map(t.results.map((x) => [x.nivel, Number(x.precio) || 0])),
  };
}

// A cada envío (entregado o visita) su nivel y su precio, y los totales
function armar(items, visitas, { zonas, precios }) {
  const t = { envios: 0, entregados: 0, visitas: 0, efectivo: 0, transferencia: 0, transferencia_cliente: 0, costo: 0, costo_visitas: 0, neto: 0 };
  const sinTarifa = new Map(), sinPrecio = new Set();
  const tarifa = (c, cobra) => {
    c.nivel = zonas.get(claveZona(c.zona)) || '';
    c.precio = cobra && c.nivel ? Math.round(precios.get(c.nivel) || 0) : 0;
    if (cobra && c.nivel && !precios.has(c.nivel)) sinPrecio.add(c.nivel);   // cliente nuevo sin tarifas
    if (cobra && !c.nivel) sinTarifa.set(c.zona || '', (sinTarifa.get(c.zona || '') || 0) + 1);
  };
  for (const c of items) {
    tarifa(c, !c.ya_cobrado);
    const p = pagos(c);
    t.envios++; t.entregados++;
    t.efectivo += p.ef;
    if (c.transf_a === 'cliente') t.transferencia_cliente += p.tr; else t.transferencia += p.tr;
    t.costo += c.precio;
  }
  for (const v of visitas) {
    v.estadoTexto = textoEstado(v.estado);
    tarifa(v, !v.no_cobrar);
    if (!v.no_cobrar) { t.envios++; t.visitas++; }
    t.costo += v.precio; t.costo_visitas += v.precio;
  }
  t.neto = t.efectivo + t.transferencia - t.costo;
  return { totales: t, sinTarifa: [...sinTarifa].map(([zona, n]) => ({ zona, n })), sinPrecio: [...sinPrecio] };
}

// Completa desde Lightdata la zona de los entregados que no la tienen
async function completarZonas(db, env, ficha, items) {
  const faltan = items.filter((c) => !c.zona);
  if (!faltan.length || !env.LIGHTDATA_USUARIO) return;
  const dias = faltan.map((c) => c.dia).sort();
  const res = await deTodosSusNombres(entregadosDe, env, ficha, sumarDias(dias[0], -VENTANA_DIAS), dias[dias.length - 1]).catch(() => null);
  if (!res || res.error) return;
  const zonaDe = new Map(res.rows.map((r) => [Number(r.did), texto(r.zona, 40)]));
  const ops = [];
  for (const c of faltan) {
    const z = zonaDe.get(c.did);
    if (z) { c.zona = z; ops.push(db.prepare("UPDATE cobros SET zona = ? WHERE did = ? AND zona = ''").bind(z, c.did)); }
  }
  for (let i = 0; i < ops.length; i += 50) await db.batch(ops.slice(i, i + 50));
}

// ── TRAER VISITAS DE LIGHTDATA ─────────────────────────────
// Los no entregados del cliente (por fecha de asignación) y, de los que
// falten, el detalle para ver si hubo visita. De a tandas, como traerCobros:
// la pantalla vuelve a pedir mientras falten.
export async function traerVisitas(db, env, p) {
  const ficha = await clienteCobro(db, p.cliente);
  const cliente = ficha ? ficha.clave : '';
  if (!cliente) return err('Elegí el cliente');
  const r = rango(p);
  if (r.error) return err(r.error);
  if (!env.LIGHTDATA_USUARIO) return ok({ revisados: 0, faltan: 0 });   // sin Lightdata (pruebas locales)
  const kv = env.IMAGENES;
  const clave = `rendicion:visitas:${cliente}:${r.desde}:${r.hasta}`;

  let lista = esVerdadero(p.seguir) && kv ? await kv.get(clave, 'json') : null;
  if (!Array.isArray(lista)) {
    // Por fecha de asignación dentro de las fechas elegidas (un día más por lo que se visita de madrugada)
    const res = await deTodosSusNombres(noEntregadosDe, env, ficha, r.desde, sumarDias(r.hasta, 1));
    if (res.error) return err('No se pudo leer Lightdata. Probá de nuevo en un rato.');
    const filas = res.rows.filter((row) => idValido(row.did)).map((row) => ({
      did: Number(row.did), tracking: texto(row.tracking, 60), zona: texto(row.zona, 40), estado: Number(row.estado_envio),
    }));
    // Afuera: los ya resueltos (final) y los mirados hace poco
    const saltar = new Set();
    const ahora = Date.now();
    for (let i = 0; i < filas.length; i += 90) {
      const parte = filas.slice(i, i + 90).map((f) => f.did);
      const { results } = await db.prepare(`SELECT did FROM cob_visitas WHERE did IN (${parte.map(() => '?').join(',')})
          AND (final = 1 OR revisado_en > ?)`).bind(...parte, ahora - REVISAR_CADA_MS).all();
      for (const x of results) saltar.add(Number(x.did));
    }
    lista = filas.filter((f) => !saltar.has(f.did));
  }

  const tanda = lista.slice(0, DETALLES_POR_TANDA);
  const resto = lista.slice(DETALLES_POR_TANDA);
  let cookie = await cookieLightdata(env, false);
  let datos = await Promise.all(tanda.map((f) => visitaDe(cookie, f.did, f.estado)));
  if (tanda.length && datos.every((d) => !d)) {
    cookie = await cookieLightdata(env, true);
    datos = await Promise.all(tanda.map((f) => visitaDe(cookie, f.did, f.estado)));
  }
  const ahora = Date.now();
  const ops = [];
  tanda.forEach((f, i) => {
    const d = datos[i];
    if (!d || d.entregado) return;                    // sin respuesta, o entregado (va por Cobros)
    const dia = d.fecha ? diaDeFechaAR(d.fecha) : '';
    ops.push(db.prepare(`INSERT INTO cob_visitas (did, cliente, tracking, chofer, zona, estado, fecha, dia, final, revisado_en)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (did) DO UPDATE SET chofer = excluded.chofer, zona = excluded.zona, estado = excluded.estado,
          fecha = excluded.fecha, dia = excluded.dia, final = excluded.final, revisado_en = excluded.revisado_en
        WHERE cob_visitas.rendicion_id = 0`)
      .bind(f.did, cliente, f.tracking, texto(d.chofer, 150), f.zona, d.estado || 0, texto(d.fecha, 20), dia, d.final ? 1 : 0, ahora));
  });
  for (let i = 0; i < ops.length; i += 50) await db.batch(ops.slice(i, i + 50));
  if (kv) {
    if (resto.length) await kv.put(clave, JSON.stringify(resto), { expirationTtl: PENDIENTES_TTL_S });
    else await kv.delete(clave);
  }
  return ok({ revisados: tanda.length, faltan: resto.length });
}

// ── VER ────────────────────────────────────────────────────
// Con id: una rendición ya hecha (para volver a verla o bajar su Excel).
// Sin id: lo que hay para rendir de ese cliente en esos días.
export async function verRendicion(db, env, p) {
  const id = idValido(p.id);
  if (id) {
    const r = await db.prepare('SELECT * FROM cob_rendiciones WHERE id = ?').bind(id).first();
    if (!r) return err('Esa rendición no existe');
    const [items, visitas] = await db.batch([
      db.prepare(`SELECT ${COLUMNAS} FROM cobros c WHERE c.rendicion_id = ? ORDER BY c.dia, c.entregado`).bind(id),
      db.prepare(`SELECT ${COLUMNAS_VISITA} FROM cob_visitas v WHERE v.rendicion_id = ? ORDER BY v.dia, v.fecha`).bind(id),
    ]);
    const { totales, sinTarifa } = armar(items.results, visitas.results, await tablas(db, r.cliente));
    return ok({ rendicion: r, items: items.results, visitas: visitas.results, totales: { ...totales, costo: r.costo, neto: r.neto }, sinTarifa, sinCobrar: [] });
  }

  const ficha = await clienteCobro(db, p.cliente);
  const cliente = ficha ? ficha.clave : '';
  if (!cliente) return err('Elegí el cliente');
  const r = rango(p);
  if (r.error) return err(r.error);
  const desdeCorte = [diaValido(env.COBROS_DESDE) || '2000-01-01', ficha.desde].sort().pop();   // lo de antes de sumarse no cuenta
  const [enRango, tarde, sinCobrar, visitas] = await db.batch([
    db.prepare(`SELECT ${COLUMNAS} FROM cobros c WHERE c.cliente = ? AND c.dia BETWEEN ? AND ? AND c.rendicion_id = 0 AND ${SQL_PAGADO}
                ORDER BY c.dia, c.entregado`).bind(cliente, r.desde, r.hasta),
    db.prepare(`SELECT ${COLUMNAS} FROM cobros c WHERE c.cliente = ? AND c.dia < ? AND c.dia >= ? AND c.rendicion_id = 0 AND ${SQL_PAGADO}
                ORDER BY c.dia, c.entregado`).bind(cliente, r.desde, desdeCorte),
    db.prepare(`SELECT ${COLUMNAS} FROM cobros c WHERE c.cliente = ? AND c.dia BETWEEN ? AND ? AND c.rendicion_id = 0 AND NOT ${SQL_PAGADO}
                ORDER BY c.chofer, c.dia, c.entregado`).bind(cliente, r.desde, r.hasta),
    db.prepare(`SELECT ${COLUMNAS_VISITA} FROM cob_visitas v WHERE v.cliente = ? AND v.dia >= ? AND v.dia <= ? AND v.rendicion_id = 0 AND ${SQL_VISITA}
                ORDER BY v.dia, v.fecha`).bind(cliente, desdeCorte, r.hasta),
  ]);
  // Solo cuenta lo de los días elegidos (cada envío en su día de entrega o de visita).
  // Lo de días anteriores sin rendir se avisa aparte y se rinde eligiendo esos días.
  const items = enRango.results;
  const vis = visitas.results.filter((v) => v.dia >= r.desde);
  const visAntes = visitas.results.filter((v) => v.dia < r.desde && !v.no_cobrar);
  const antes = { envios: tarde.results.length, visitas: visAntes.length, efectivo: 0, transferencia: 0, desde: '' };
  for (const c of tarde.results) {
    const ef = c.forma === 'efectivo' ? c.monto : c.forma === 'mixto' ? c.pago_efectivo : 0;
    antes.efectivo += ef; antes.transferencia += c.forma === 'transferencia' ? c.monto : c.forma === 'mixto' ? c.pago_transferencia : 0;
  }
  antes.desde = [...tarde.results, ...visAntes].map((x) => x.dia).sort()[0] || '';
  await completarZonas(db, env, ficha, items);
  const { totales, sinTarifa, sinPrecio } = armar(items, vis, await tablas(db, cliente));
  const anteriores = await db.prepare(`SELECT r.*, COALESCE(u.nombre, r.hecha_por) AS hecha_nombre FROM cob_rendiciones r
      LEFT JOIN usuarios u ON lower(u.usuario) = lower(r.hecha_por) WHERE r.cliente = ? ORDER BY r.id DESC LIMIT 20`).bind(cliente).all();
  return ok({
    cliente, desde: r.desde, hasta: r.hasta, items, visitas: vis, totales, sinTarifa, sinPrecio, antes,
    sinCobrar: sinCobrar.results.map((c) => ({ did: c.did, tracking: c.tracking, chofer: c.chofer, dia: c.dia, monto: c.monto, forma: c.forma })),
    anteriores: anteriores.results,
  });
}

// ── MARCAR RENDIDO ─────────────────────────────────────────
// Rinde exactamente los envíos que se vieron en pantalla (dids de entregados y
// visitas). Si alguno cambió mientras tanto, no se hace nada.
const listaDids = (v) => [...new Set((Array.isArray(v) ? v : String(v || '').split(',')).map(idValido).filter(Boolean))];

async function buscarEnPartes(db, dids, sql, extra) {
  const filas = [];
  for (let i = 0; i < dids.length; i += 90) {
    const parte = dids.slice(i, i + 90);
    const { results } = await db.prepare(sql.replace('(?)', `(${parte.map(() => '?').join(',')})`)).bind(...parte, ...extra).all();
    filas.push(...results);
  }
  return filas;
}

export async function marcarRendicion(db, env, me, p) {
  const ficha = await clienteCobro(db, p.cliente);
  const cliente = ficha ? ficha.clave : '';
  if (!cliente) return err('Elegí el cliente');
  const r = rango(p);
  if (r.error) return err(r.error);
  const dids = listaDids(p.dids), vdids = listaDids(p.visitas);
  if (!dids.length && !vdids.length) return err('No hay envíos para rendir');
  if (dids.length + vdids.length > 3000) return err('Demasiados envíos para una sola rendición');

  const items = await buscarEnPartes(db, dids, `SELECT ${COLUMNAS} FROM cobros c WHERE c.did IN (?) AND c.cliente = ? AND c.rendicion_id = 0 AND ${SQL_PAGADO}`, [cliente]);
  const visitas = await buscarEnPartes(db, vdids, `SELECT ${COLUMNAS_VISITA} FROM cob_visitas v WHERE v.did IN (?) AND v.cliente = ? AND v.rendicion_id = 0 AND ${SQL_VISITA}`, [cliente]);
  if (items.length !== dids.length || visitas.length !== vdids.length) return err('Algunos envíos cambiaron mientras tanto. Actualizá la rendición y volvé a intentar.');
  const { totales, sinTarifa, sinPrecio } = armar(items, visitas, await tablas(db, cliente));
  if (sinTarifa.length) return err(`Hay envíos sin tarifa (zona ${sinTarifa.map((z) => z.zona || 'sin zona').join(', ')}). Asignales un nivel antes de rendir.`);
  if (sinPrecio.length) return err(`Falta cargar las tarifas de ${ficha.nombre} antes de rendir`);

  const res = await db.prepare(`INSERT INTO cob_rendiciones (cliente, desde, hasta, envios, efectivo, transferencia, transferencia_cliente, costo, neto, hecha_por, hecha_en)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(cliente, r.desde, r.hasta, totales.envios, totales.efectivo, totales.transferencia, totales.transferencia_cliente,
          totales.costo, totales.neto, me.usuario, Date.now()).run();
  const id = res.meta.last_row_id;
  const ops = [];
  for (let i = 0; i < dids.length; i += 90) {
    const parte = dids.slice(i, i + 90);
    ops.push(db.prepare(`UPDATE cobros SET rendicion_id = ? WHERE did IN (${parte.map(() => '?').join(',')}) AND rendicion_id = 0`).bind(id, ...parte));
  }
  for (let i = 0; i < vdids.length; i += 90) {
    const parte = vdids.slice(i, i + 90);
    ops.push(db.prepare(`UPDATE cob_visitas SET rendicion_id = ? WHERE did IN (${parte.map(() => '?').join(',')}) AND rendicion_id = 0`).bind(id, ...parte));
  }
  await db.batch(ops);
  return ok({ id, totales });
}

// Deshacer una rendición (solo admin): los envíos vuelven a quedar para rendir
export async function anularRendicion(db, me, p) {
  if (!esAdmin(me)) return err('Solo un administrador puede deshacer una rendición');
  const id = idValido(p.id);
  if (!id) return err('Falta la rendición');
  const r = await db.prepare('SELECT id FROM cob_rendiciones WHERE id = ?').bind(id).first();
  if (!r) return err('Esa rendición no existe');
  await db.batch([
    db.prepare('UPDATE cobros SET rendicion_id = 0 WHERE rendicion_id = ?').bind(id),
    db.prepare('UPDATE cob_visitas SET rendicion_id = 0 WHERE rendicion_id = ?').bind(id),
    db.prepare('DELETE FROM cob_rendiciones WHERE id = ?').bind(id),
  ]);
  return ok();
}

// Quién recibió la transferencia de un envío: Planet (se rinde) o el cliente
export async function transferenciaA(db, p) {
  const did = idValido(p.did);
  const a = p.a === 'cliente' ? 'cliente' : p.a === 'planet' ? 'planet' : '';
  if (!did || !a) return err('Faltan datos');
  const c = await db.prepare('SELECT forma, rendicion_id FROM cobros WHERE did = ?').bind(did).first();
  if (!c) return err('Ese cobro no está cargado');
  if (c.rendicion_id) return err('Ese cobro ya se rindió: no se puede cambiar');
  if (!['transferencia', 'mixto'].includes(c.forma)) return err('Ese cobro no tiene transferencia');
  await db.prepare('UPDATE cobros SET transf_a = ? WHERE did = ?').bind(a, did).run();
  return ok({ transf_a: a });
}

// Sacar (o volver a poner) a mano una visita de la rendición
export async function visitaNoCobrar(db, p) {
  const did = idValido(p.did);
  if (!did) return err('Falta el envío');
  const v = await db.prepare('SELECT rendicion_id FROM cob_visitas WHERE did = ?').bind(did).first();
  if (!v) return err('Esa visita no está cargada');
  if (v.rendicion_id) return err('Esa visita ya se rindió: no se puede cambiar');
  await db.prepare('UPDATE cob_visitas SET no_cobrar = ? WHERE did = ?').bind(esVerdadero(p.no_cobrar) ? 1 : 0, did).run();
  return ok();
}

// ── TARIFAS Y ZONAS ────────────────────────────────────────
export async function listarTarifas(db) {
  const [t, z] = await db.batch([
    db.prepare('SELECT cliente, nivel, precio FROM cob_tarifas ORDER BY cliente, nivel'),
    db.prepare('SELECT zona, nivel FROM cob_zonas ORDER BY zona'),
  ]);
  return ok({ ...paraPantalla(await clientesCobro(db)), tarifas: t.results, zonas: z.results });
}

export async function guardarTarifa(db, me, p) {
  if (!esAdmin(me)) return err('Solo un administrador puede cambiar tarifas');
  const ficha = await clienteCobro(db, p.cliente);
  const cliente = ficha ? ficha.clave : '';
  const nivel = NIVELES.includes(p.nivel) ? p.nivel : '';
  const precio = Number(String(p.precio ?? '').replace(',', '.'));
  if (!cliente || !nivel) return err('Faltan datos');
  if (!Number.isFinite(precio) || precio < 0 || precio > 10000000) return err('El precio tiene que ser un número');
  await db.prepare(`INSERT INTO cob_tarifas (cliente, nivel, precio) VALUES (?, ?, ?)
      ON CONFLICT (cliente, nivel) DO UPDATE SET precio = excluded.precio`).bind(cliente, nivel, Math.round(precio * 100) / 100).run();
  return ok();
}

// Qué nivel de tarifa lleva una zona de Lightdata (para las que no estaban)
export async function guardarZona(db, p) {
  const zona = claveZona(texto(p.zona, 40));
  const nivel = NIVELES.includes(p.nivel) ? p.nivel : '';
  if (!zona || !nivel) return err('Faltan datos');
  await db.prepare(`INSERT INTO cob_zonas (zona, nivel) VALUES (?, ?) ON CONFLICT (zona) DO UPDATE SET nivel = excluded.nivel`).bind(zona, nivel).run();
  return ok();
}
