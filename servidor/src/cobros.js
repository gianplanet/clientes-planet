// Cobros contra entrega: los entregados de los clientes que cobran en la
// puerta (traídos de Lightdata) y cómo pagó cada uno (efectivo o transferencia).
//
// Lo de Lightdata se guarda una sola vez por envío: al traer, solo se pide el
// detalle de los que todavía no están. El plan gratis de Workers deja unos 50
// pedidos afuera por llamada, así que se trae de a tandas y la pantalla vuelve
// a pedir mientras falten. El listado se pide una vez por carga: lo que queda
// pendiente se guarda un rato en KV y las tandas siguientes lo toman de ahí.

import { ok, err } from './http.js';
import { texto, idValido, esVerdadero, DIA_MS } from './util.js';
import { entregadosDe, datosDeCobro, cookieLightdata } from './lightdata.js';
import { subirImagen } from './imagenes.js';

// Clientes con cobro, tal cual se llaman en Lightdata
export const CLIENTES_COBRO = ['HAPPE', 'Tienda Directa.ar', 'BigOutlet'];
// Si un cliente cambia de nombre en Lightdata, acá se suma el nombre nuevo: en
// el portal sigue con el de siempre (cobros, tarifas y rendiciones no se pierden)
// y se busca en Lightdata con todos sus nombres.
const NOMBRES_LIGHTDATA = { 'Tienda Directa.ar': ['Tienda Directa.ar', 'ALAMIA'] };
export async function deTodosSusNombres(listar, env, cliente, desde, hasta) {
  const rows = [];
  for (const nombre of NOMBRES_LIGHTDATA[cliente] || [cliente]) {
    const res = await listar(env, nombre, desde, hasta);
    if (res.error) return res;
    rows.push(...res.rows);
  }
  return { rows };
}
// 'debe' = se revisó y quedó sin pagar (o el chofer no lo rindió): se arrastra a los días siguientes
// 'mixto' = parte en efectivo y parte por transferencia (pago_efectivo + pago_transferencia);
//           si no llegan al monto, lo que falta cuenta como debe y también se arrastra
const FORMAS = ['efectivo', 'transferencia', 'debe', 'mixto'];
// Lo que sigue pendiente: sin marcar, debe, o mixto que no llega al monto
const SQL_PENDIENTE = `(c.forma IN ('', 'debe') OR (c.forma = 'mixto' AND c.pago_efectivo + c.pago_transferencia < c.monto))`;
const ARRASTRE_POR_DEFECTO_DIAS = 31;   // si no está configurado COBROS_DESDE
const VENTANA_DIAS = 30;          // un envío puede entregarse hasta un mes después de la venta
const DETALLES_POR_TANDA = 40;    // + las páginas del listado y el login, por debajo de los 50 pedidos
const PENDIENTES_TTL_S = 600;     // lo que quedó por traer, entre una tanda y la siguiente
const MAX_RANGO_DIAS = 62;

export const diaValido = (v) => {
  const s = texto(v, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T12:00:00Z')) ? s : '';
};
export const sumarDias = (dia, n) => new Date(Date.parse(dia + 'T12:00:00Z') + n * DIA_MS).toISOString().slice(0, 10);
// "29/10/2026 20:48" → "2026-10-29". Lo entregado de madrugada (antes de
// HORA_CORTE) es de la ruta del día anterior y cuenta para ese día.
const HORA_CORTE = 6;
export const diaDeFechaAR = (s) => {
  const m = String(s || '').match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{1,2}):)?/);
  if (!m) return '';
  const dia = `${m[3]}-${m[2]}-${m[1]}`;
  return m[4] !== undefined && Number(m[4]) < HORA_CORTE ? sumarDias(dia, -1) : dia;
};

export function rango(p) {
  const desde = diaValido(p.desde), hasta = diaValido(p.hasta);
  if (!desde || !hasta) return { error: 'Faltan las fechas' };
  if (desde > hasta) return { error: 'La fecha "desde" es posterior a "hasta"' };
  if ((Date.parse(hasta) - Date.parse(desde)) / DIA_MS > MAX_RANGO_DIAS) return { error: 'Elegí un rango de hasta dos meses' };
  return { desde, hasta };
}

// Comienzo de un día de Argentina (UTC-3) en ms
const msDia = (dia) => Date.parse(dia + 'T00:00:00-03:00');

// ── LEER ───────────────────────────────────────────────────
// Los cobros del rango (la plata cuenta en el día de ENTREGA), y además:
//  · pendientes: de días anteriores, sin marcar o que deben. Se arrastran hasta
//    que se marquen, pero solo desde COBROS_DESDE (el día que se empezó a usar
//    el portal: lo de antes se llevó en papel y no tiene marcas).
//  · cobradosDespues: de días anteriores que se marcaron como pagados dentro del
//    rango. Se muestran para saber qué entró, pero suman en su día de entrega.
export async function listarCobros(db, env, p) {
  const r = rango(p);
  if (r.error) return err(r.error);
  const arrastreDesde = diaValido(env.COBROS_DESDE) || sumarDias(r.desde, -ARRASTRE_POR_DEFECTO_DIAS);
  const columnas = `c.did, c.cliente, c.tracking, c.destinatario, c.direccion, c.chofer, c.monto, c.entregado, c.dia,
            c.forma, c.pago_efectivo, c.pago_transferencia, c.marcado_por, c.marcado_en, c.rendicion_id, c.transf_a, c.comprobantes,
            COALESCE(u.nombre, c.marcado_por) AS marcado_nombre
     FROM cobros c LEFT JOIN usuarios u ON lower(u.usuario) = lower(c.marcado_por)`;
  const orden = 'ORDER BY c.chofer, c.dia, c.entregado';
  const [rango_, pend, despues] = await db.batch([
    db.prepare(`SELECT ${columnas} WHERE c.dia BETWEEN ? AND ? ${orden}`).bind(r.desde, r.hasta),
    db.prepare(`SELECT ${columnas} WHERE c.dia < ? AND c.dia >= ? AND ${SQL_PENDIENTE} ${orden}`)
      .bind(r.desde, arrastreDesde),
    // También desde el corte: lo de antes no aparece en ninguna parte
    db.prepare(`SELECT ${columnas} WHERE c.dia < ? AND c.dia >= ? AND c.forma IN ('efectivo', 'transferencia', 'mixto') AND NOT ${SQL_PENDIENTE}
                AND c.marcado_en >= ? AND c.marcado_en < ? ${orden}`)
      .bind(r.desde, arrastreDesde, msDia(r.desde), msDia(r.hasta) + DIA_MS),
  ]);
  return ok({
    cobros: rango_.results, pendientes: pend.results, cobradosDespues: despues.results,
    arrastreDesde, clientes: CLIENTES_COBRO,
  });
}

// ── TRAER DE LIGHTDATA ─────────────────────────────────────
// Los entregados de los clientes con cobro que todavía no están guardados.
// Devuelve [{ did, cliente, tracking, chofer }], o null si Lightdata no contestó.
async function pendientesDeLightdata(db, env, r) {
  const filas = [];
  for (const cliente of CLIENTES_COBRO) {
    const res = await deTodosSusNombres(entregadosDe, env, cliente, sumarDias(r.desde, -VENTANA_DIAS), r.hasta);
    if (res.error) return null;
    for (const row of res.rows) {
      if (idValido(row.did)) filas.push({ did: Number(row.did), cliente, tracking: texto(row.tracking, 60), chofer: texto(row.namecadete, 150), zona: texto(row.zona, 40) });
    }
  }
  // Los que ya están guardados no se vuelven a pedir (D1: hasta 100 valores por consulta)
  const guardados = new Set();
  for (let i = 0; i < filas.length; i += 90) {
    const parte = filas.slice(i, i + 90).map((f) => f.did);
    const { results } = await db.prepare(`SELECT did FROM cobros WHERE did IN (${parte.map(() => '?').join(',')})`)
      .bind(...parte).all();
    for (const x of results) guardados.add(Number(x.did));
  }
  // A los ya guardados sin zona (de antes de Rendiciones) se les completa
  const sinZona = filas.filter((f) => guardados.has(f.did) && f.zona);
  for (let i = 0; i < sinZona.length; i += 50) {
    await db.batch(sinZona.slice(i, i + 50).map((f) => db.prepare("UPDATE cobros SET zona = ? WHERE did = ? AND zona = ''").bind(f.zona, f.did)));
  }
  return { pendientes: filas.filter((f) => !guardados.has(f.did)), revisados: filas.length };
}

// Una tanda: guarda hasta DETALLES_POR_TANDA de los que faltan. Con `seguir`,
// toma lo pendiente de la tanda anterior en vez de volver a listar.
// Devuelve cuántos guardó y cuántos quedan.
export async function traerCobros(db, env, p) {
  const r = rango(p);
  if (r.error) return err(r.error);
  const kv = env.IMAGENES;
  const clave = `cobros:pendientes:${r.desde}:${r.hasta}`;

  let lista = esVerdadero(p.seguir) && kv ? await kv.get(clave, 'json') : null;
  let revisados = null;
  if (!Array.isArray(lista)) {
    const res = await pendientesDeLightdata(db, env, r);
    if (!res) return err('No se pudo leer Lightdata. Probá de nuevo en un rato.');
    lista = res.pendientes;
    revisados = res.revisados;
  }

  const tanda = lista.slice(0, DETALLES_POR_TANDA);
  const resto = lista.slice(DETALLES_POR_TANDA);
  let cookie = await cookieLightdata(env, false);
  let datos = await Promise.all(tanda.map((f) => datosDeCobro(cookie, f.did)));
  if (tanda.length && datos.every((d) => !d)) {      // ninguno contestó: seguro venció la sesión
    cookie = await cookieLightdata(env, true);
    datos = await Promise.all(tanda.map((f) => datosDeCobro(cookie, f.did)));
  }

  const ahora = Date.now();
  const ops = [];
  tanda.forEach((f, i) => {
    const d = datos[i];
    const dia = d && diaDeFechaAR(d.entregado);
    if (!dia) return;
    ops.push(db.prepare(
      `INSERT OR IGNORE INTO cobros (did, cliente, tracking, destinatario, direccion, chofer, monto, entregado, dia, traido_en, zona,
                                     forma, marcado_por, marcado_en)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(f.did, f.cliente, f.tracking, texto(d.destinatario, 150), texto(d.direccion, 300), f.chofer,
           d.monto, texto(d.entregado, 20), dia, ahora, f.zona || '',
           // Sin plata que cobrar: queda pagada sola (el envío igual se le cobra al cliente en la rendición)
           d.monto > 0 ? '' : 'efectivo', d.monto > 0 ? '' : 'sistema', d.monto > 0 ? 0 : ahora));
  });
  if (ops.length) await db.batch(ops);
  if (kv) {
    if (resto.length) await kv.put(clave, JSON.stringify(resto), { expirationTtl: PENDIENTES_TTL_S });
    else await kv.delete(clave);
  }
  return ok({
    guardados: ops.length,
    sinDatos: tanda.length - ops.length,   // Lightdata no contestó: se reintentan en la próxima carga
    faltan: resto.length,
    revisados,
  });
}

// ── MARCAR LA FORMA DE PAGO ────────────────────────────────
// Monto en pesos: entero >= 0, o null si no es un número
const pesos = (v) => {
  const n = Math.round(Number(v === '' || v === null || v === undefined ? 0 : v));
  return Number.isFinite(n) && n >= 0 && n <= 1e10 ? n : null;
};
// Cómo queda escrito en el historial: "mixto:20000+10000" o la forma sola
const textoMarca = (forma, ef, tr) => (forma === 'mixto' ? `mixto:${ef}+${tr}` : forma);

export async function marcarCobro(db, me, p) {
  const did = idValido(p.did);
  if (!did) return err('Falta el envío');
  let forma = p.forma ? String(p.forma) : '';
  if (forma && !FORMAS.includes(forma)) return err('La forma de pago tiene que ser efectivo, transferencia, mixto o debe');
  const actual = await db.prepare('SELECT forma, monto, pago_efectivo, pago_transferencia, rendicion_id FROM cobros WHERE did = ?').bind(did).first();
  if (!actual) return err('Ese cobro no está cargado');
  if (actual.rendicion_id) return err('Ese cobro ya se le rindió al cliente: no se puede cambiar');

  let ef = 0, tr = 0;
  if (forma === 'mixto') {
    ef = pesos(p.efectivo); tr = pesos(p.transferencia);
    if (ef === null || tr === null) return err('Los montos tienen que ser números');
    if (ef + tr === 0) return err('Poné cuánto pagó en efectivo y/o por transferencia');
    if (ef + tr > actual.monto) return err(`Entre efectivo y transferencia se pasan del total ($${actual.monto.toLocaleString('es-AR')})`);
    // Todo de una sola forma: queda como esa forma
    if (ef + tr === actual.monto && tr === 0) { forma = 'efectivo'; ef = 0; }
    else if (ef + tr === actual.monto && ef === 0) { forma = 'transferencia'; tr = 0; }
  }
  const antes = textoMarca(actual.forma, actual.pago_efectivo, actual.pago_transferencia);
  const despues = textoMarca(forma, ef, tr);
  if (antes === despues) return ok();
  const ahora = Date.now();
  await db.batch([
    db.prepare('UPDATE cobros SET forma = ?, pago_efectivo = ?, pago_transferencia = ?, marcado_por = ?, marcado_en = ? WHERE did = ?')
      .bind(forma, ef, tr, forma ? me.usuario : '', forma ? ahora : 0, did),
    db.prepare('INSERT INTO cobros_cambios (did, antes, despues, usuario, cuando) VALUES (?, ?, ?, ?, ?)')
      .bind(did, antes, despues, me.usuario, ahora),
  ]);
  return ok({ forma, pago_efectivo: ef, pago_transferencia: tr, marcado_por: me.usuario, marcado_nombre: me.nombre, marcado_en: ahora });
}

// ── COMPROBANTES DE TRANSFERENCIA ──────────────────────────
// Capturas de la transferencia de un cobro (se guardan como las fotos de las
// consultas). Solo en cobros con transferencia y mientras no se rindieron.
const MAX_COMPROBANTES = 5;
const listaComprobantes = (txt) => { try { const l = JSON.parse(txt || '[]'); return Array.isArray(l) ? l : []; } catch { return []; } };

export async function subirComprobante(db, env, p, origen) {
  const did = idValido(p.did);
  if (!did) return err('Falta el envío');
  const c = await db.prepare('SELECT forma, rendicion_id, comprobantes FROM cobros WHERE did = ?').bind(did).first();
  if (!c) return err('Ese cobro no está cargado');
  if (c.rendicion_id) return err('Ese cobro ya se rindió: no se puede cambiar');
  if (!['transferencia', 'mixto'].includes(c.forma)) return err('Primero marcalo como transferencia');
  const lista = listaComprobantes(c.comprobantes);
  if (lista.length >= MAX_COMPROBANTES) return err(`Hasta ${MAX_COMPROBANTES} comprobantes por cobro`);
  const subida = await subirImagen(env, p, origen);
  if (!subida.ok) return subida;
  lista.push(subida.id);
  await db.prepare('UPDATE cobros SET comprobantes = ? WHERE did = ?').bind(JSON.stringify(lista), did).run();
  return ok({ comprobantes: lista });
}

export async function quitarComprobante(db, p) {
  const did = idValido(p.did);
  if (!did) return err('Falta el envío');
  const c = await db.prepare('SELECT rendicion_id, comprobantes FROM cobros WHERE did = ?').bind(did).first();
  if (!c) return err('Ese cobro no está cargado');
  if (c.rendicion_id) return err('Ese cobro ya se rindió: no se puede cambiar');
  const lista = listaComprobantes(c.comprobantes).filter((u) => u !== String(p.url || ''));
  await db.prepare('UPDATE cobros SET comprobantes = ? WHERE did = ?').bind(JSON.stringify(lista), did).run();
  return ok({ comprobantes: lista });
}
