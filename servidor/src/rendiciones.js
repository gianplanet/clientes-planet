// Rendiciones de Cobros: lo que se le rinde a cada cliente con cobro.
//
// Para un cliente y unos días de entrega: lo cobrado en efectivo y por
// transferencia (las que recibió Planet), menos lo que Planet le cobra por cada
// envío según su zona (cob_zonas → nivel → cob_tarifas, precios sin IVA).
// Un envío entra recién cuando está cobrado completo: lo que se debe espera
// hasta que se pague. Los cobrados tarde de días anteriores, que todavía no se
// rindieron, se suman solos. Al marcar "rendido" cada envío queda atado a esa
// rendición y ya no se puede cambiar su forma de pago.

import { ok, err } from './http.js';
import { texto, idValido } from './util.js';
import { CLIENTES_COBRO, rango, diaValido, sumarDias } from './cobros.js';
import { entregadosDe } from './lightdata.js';
import { esAdmin } from './auth.js';

export const NIVELES = ['mismo', 'cercano', 'lejano', 'gba3'];
const VENTANA_DIAS = 30;   // como en cobros.js: venta hasta un mes antes de la entrega

// Pagado completo: efectivo, transferencia, o mixto que llega al monto
const SQL_PAGADO = `(c.forma IN ('efectivo', 'transferencia') OR (c.forma = 'mixto' AND c.pago_efectivo + c.pago_transferencia >= c.monto))`;
const COLUMNAS = `c.did, c.cliente, c.tracking, c.destinatario, c.direccion, c.chofer, c.monto, c.entregado, c.dia,
  c.forma, c.pago_efectivo, c.pago_transferencia, c.zona, c.transf_a, c.rendicion_id`;

const clienteValido = (v) => CLIENTES_COBRO.find((c) => c === String(v || '')) || '';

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

// A cada envío su nivel y su precio, y los totales
function armar(items, { zonas, precios }) {
  const t = { envios: 0, efectivo: 0, transferencia: 0, transferencia_cliente: 0, costo: 0, neto: 0 };
  const sinTarifa = new Map();
  for (const c of items) {
    c.nivel = zonas.get(String(c.zona || '').trim().toLowerCase()) || '';
    c.precio = c.nivel ? Math.round(precios.get(c.nivel) || 0) : 0;
    if (!c.nivel) sinTarifa.set(c.zona || '', (sinTarifa.get(c.zona || '') || 0) + 1);
    const p = pagos(c);
    t.envios++;
    t.efectivo += p.ef;
    if (c.transf_a === 'cliente') t.transferencia_cliente += p.tr; else t.transferencia += p.tr;
    t.costo += c.precio;
  }
  t.neto = t.efectivo + t.transferencia - t.costo;
  return { totales: t, sinTarifa: [...sinTarifa].map(([zona, n]) => ({ zona, n })) };
}

// Completa desde Lightdata la zona de los envíos que no la tienen
async function completarZonas(db, env, cliente, items) {
  const faltan = items.filter((c) => !c.zona);
  if (!faltan.length || !env.LIGHTDATA_USUARIO) return;
  const dias = faltan.map((c) => c.dia).sort();
  const res = await entregadosDe(env, cliente, sumarDias(dias[0], -VENTANA_DIAS), dias[dias.length - 1]).catch(() => null);
  if (!res || res.error) return;
  const zonaDe = new Map(res.rows.map((r) => [Number(r.did), texto(r.zona, 40)]));
  const ops = [];
  for (const c of faltan) {
    const z = zonaDe.get(c.did);
    if (z) { c.zona = z; ops.push(db.prepare("UPDATE cobros SET zona = ? WHERE did = ? AND zona = ''").bind(z, c.did)); }
  }
  for (let i = 0; i < ops.length; i += 50) await db.batch(ops.slice(i, i + 50));
}

// ── VER ────────────────────────────────────────────────────
// Con id: una rendición ya hecha (para volver a verla o bajar su Excel).
// Sin id: lo que hay para rendir de ese cliente en esos días.
export async function verRendicion(db, env, p) {
  const id = idValido(p.id);
  if (id) {
    const r = await db.prepare('SELECT * FROM cob_rendiciones WHERE id = ?').bind(id).first();
    if (!r) return err('Esa rendición no existe');
    const { results } = await db.prepare(`SELECT ${COLUMNAS} FROM cobros c WHERE c.rendicion_id = ? ORDER BY c.dia, c.entregado`).bind(id).all();
    const { totales, sinTarifa } = armar(results, await tablas(db, r.cliente));
    return ok({ rendicion: r, items: results, totales: { ...totales, costo: r.costo, neto: r.neto }, sinTarifa, sinCobrar: [] });
  }

  const cliente = clienteValido(p.cliente);
  if (!cliente) return err('Elegí el cliente');
  const r = rango(p);
  if (r.error) return err(r.error);
  const desdeCorte = diaValido(env.COBROS_DESDE) || '2000-01-01';
  const [enRango, tarde, sinCobrar] = await db.batch([
    db.prepare(`SELECT ${COLUMNAS} FROM cobros c WHERE c.cliente = ? AND c.dia BETWEEN ? AND ? AND c.rendicion_id = 0 AND ${SQL_PAGADO}
                ORDER BY c.dia, c.entregado`).bind(cliente, r.desde, r.hasta),
    db.prepare(`SELECT ${COLUMNAS} FROM cobros c WHERE c.cliente = ? AND c.dia < ? AND c.dia >= ? AND c.rendicion_id = 0 AND ${SQL_PAGADO}
                ORDER BY c.dia, c.entregado`).bind(cliente, r.desde, desdeCorte),
    db.prepare(`SELECT ${COLUMNAS} FROM cobros c WHERE c.cliente = ? AND c.dia BETWEEN ? AND ? AND c.rendicion_id = 0 AND NOT ${SQL_PAGADO}
                ORDER BY c.chofer, c.dia, c.entregado`).bind(cliente, r.desde, r.hasta),
  ]);
  const items = [...tarde.results.map((c) => ({ ...c, tarde: true })), ...enRango.results];
  await completarZonas(db, env, cliente, items);
  const { totales, sinTarifa } = armar(items, await tablas(db, cliente));
  const anteriores = await db.prepare(`SELECT r.*, COALESCE(u.nombre, r.hecha_por) AS hecha_nombre FROM cob_rendiciones r
      LEFT JOIN usuarios u ON lower(u.usuario) = lower(r.hecha_por) WHERE r.cliente = ? ORDER BY r.id DESC LIMIT 20`).bind(cliente).all();
  return ok({
    cliente, desde: r.desde, hasta: r.hasta, items, totales, sinTarifa,
    sinCobrar: sinCobrar.results.map((c) => ({ did: c.did, tracking: c.tracking, chofer: c.chofer, dia: c.dia, monto: c.monto, forma: c.forma })),
    anteriores: anteriores.results,
  });
}

// ── MARCAR RENDIDO ─────────────────────────────────────────
// Rinde exactamente los envíos que se vieron en pantalla (dids). Si alguno
// cambió mientras tanto (se rindió, dejó de estar pagado), no se hace nada.
export async function marcarRendicion(db, env, me, p) {
  const cliente = clienteValido(p.cliente);
  if (!cliente) return err('Elegí el cliente');
  const r = rango(p);
  if (r.error) return err(r.error);
  const dids = [...new Set((Array.isArray(p.dids) ? p.dids : String(p.dids || '').split(',')).map(idValido).filter(Boolean))];
  if (!dids.length) return err('No hay envíos para rendir');
  if (dids.length > 2000) return err('Demasiados envíos para una sola rendición');

  const items = [];
  for (let i = 0; i < dids.length; i += 90) {
    const parte = dids.slice(i, i + 90);
    const { results } = await db.prepare(`SELECT ${COLUMNAS} FROM cobros c WHERE c.did IN (${parte.map(() => '?').join(',')})
        AND c.cliente = ? AND c.rendicion_id = 0 AND ${SQL_PAGADO}`).bind(...parte, cliente).all();
    items.push(...results);
  }
  if (items.length !== dids.length) return err('Algunos envíos cambiaron mientras tanto. Actualizá la rendición y volvé a intentar.');
  const { totales, sinTarifa } = armar(items, await tablas(db, cliente));
  if (sinTarifa.length) return err(`Hay envíos sin tarifa (zona ${sinTarifa.map((z) => z.zona || 'sin zona').join(', ')}). Asignales un nivel antes de rendir.`);

  const ahora = Date.now();
  const res = await db.prepare(`INSERT INTO cob_rendiciones (cliente, desde, hasta, envios, efectivo, transferencia, transferencia_cliente, costo, neto, hecha_por, hecha_en)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(cliente, r.desde, r.hasta, totales.envios, totales.efectivo, totales.transferencia, totales.transferencia_cliente,
          totales.costo, totales.neto, me.usuario, ahora).run();
  const id = res.meta.last_row_id;
  const ops = [];
  for (let i = 0; i < dids.length; i += 90) {
    const parte = dids.slice(i, i + 90);
    ops.push(db.prepare(`UPDATE cobros SET rendicion_id = ? WHERE did IN (${parte.map(() => '?').join(',')}) AND rendicion_id = 0`).bind(id, ...parte));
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

// ── TARIFAS Y ZONAS ────────────────────────────────────────
export async function listarTarifas(db) {
  const [t, z] = await db.batch([
    db.prepare('SELECT cliente, nivel, precio FROM cob_tarifas ORDER BY cliente, nivel'),
    db.prepare('SELECT zona, nivel FROM cob_zonas ORDER BY zona'),
  ]);
  return ok({ clientes: CLIENTES_COBRO, tarifas: t.results, zonas: z.results });
}

export async function guardarTarifa(db, me, p) {
  if (!esAdmin(me)) return err('Solo un administrador puede cambiar tarifas');
  const cliente = clienteValido(p.cliente);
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
  const zona = texto(p.zona, 40).toLowerCase();
  const nivel = NIVELES.includes(p.nivel) ? p.nivel : '';
  if (!zona || !nivel) return err('Faltan datos');
  await db.prepare(`INSERT INTO cob_zonas (zona, nivel) VALUES (?, ?) ON CONFLICT (zona) DO UPDATE SET nivel = excluded.nivel`).bind(zona, nivel).run();
  return ok();
}
