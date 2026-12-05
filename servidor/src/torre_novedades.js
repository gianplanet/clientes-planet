// ── TORRE DE CONTROL: novedades de los choferes y aviso a reprogramadores ──
//
// Alguien de la torre carga la novedad ("se le rompió el auto"). Si pide avisar, se arma el
// mensaje con los paquetes que el chofer todavía tiene en camino (una consulta a la ruta del
// chofer en Lightdata, en el momento) y queda en la cola. La PC de Planet lo manda al grupo
// de reprogramadores por WhatsApp (Agentes de ia\reporte_chofer\fin_de_ruta.py) y lo marca.

import { ok, err } from './http.js';
import { texto } from './util.js';
import { jornada, fuenteLightdata, direccionCompleta } from './torre.js';

export const TIPOS_NOVEDAD = ['Se le rompió el auto', 'Accidente / choque', 'Se retira antes', 'Le robaron', 'Problema con el celular o la app', 'Otro'];
const EN_CAMINO = new Set(['2', '11', '12']);   // en camino, en camino 2da visita, en camino reprogramado
const MAX_PAQUETES = 40;

const json = (s, d) => { if (s == null || s === '') return d; try { return JSON.parse(s) ?? d; } catch { return d; } };
const hhmm = (ms) => new Date(ms - 3 * 3600000).toISOString().slice(11, 16);
const limpio = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();

// Paquetes que le quedan en camino, con su dirección (si Lightdata no contesta, va sin la lista)
async function paquetesEnCamino(fuente, cid) {
  try {
    const r = await fuente.ruta(cid);
    return Object.entries((r && r.dataEnvios) || {})
      .filter(([, e]) => EN_CAMINO.has(String(e.estado_envio)))
      .map(([did, e]) => ({ did, direccion: limpio(e.direccion) || limpio(`${e.calle || ''} ${e.numeracion || ''}`), localidad: limpio(e.localidad), cliente: limpio(e.cliente) }));
  } catch {
    return null;
  }
}

export function armarMensaje({ chofer, zona, tipo, detalle, enCamino, paquetes, cargo, cuando }) {
  const L = [`🚨 *Novedad · ${hhmm(cuando)}*`, `Chofer: *${chofer}*${zona ? ` (${zona})` : ''}`, `${tipo}${detalle ? ' — ' + detalle : ''}`];
  if (enCamino) {
    L.push('', `📦 Le quedan *${enCamino}* paquetes en camino para reprogramar${paquetes && paquetes.length ? ':' : '.'}`);
    (paquetes || []).slice(0, MAX_PAQUETES).forEach((p) => L.push(`• #${p.did} ${direccionCompleta(p.direccion, p.localidad)}${p.cliente ? ' (' + p.cliente + ')' : ''}`));
    if (paquetes && paquetes.length > MAX_PAQUETES) L.push(`… y ${paquetes.length - MAX_PAQUETES} más (ver en la Torre de control)`);
    if (!paquetes) L.push('(No se pudo traer la lista de Lightdata: mirala en la Torre de control.)');
  } else L.push('', 'No le quedan paquetes en camino.');
  L.push('', `Cargó: ${cargo}`);
  return L.join('\n');
}

export async function cargarNovedad(db, env, me, p, fuente = fuenteLightdata(env)) {
  const cid = texto(p.cid, 20);
  const tipo = texto(p.tipo, 60);
  if (!/^\d+$/.test(cid)) return err('Elegí el chofer');
  if (!TIPOS_NOVEDAD.includes(tipo)) return err('Elegí qué pasó');
  const detalle = texto(p.detalle, 300);
  if (tipo === 'Otro' && !detalle) return err('Contá qué pasó en el detalle');
  const fecha = jornada(Date.now());
  const dia = await db.prepare('SELECT choferes, zonas FROM torre_dia WHERE fecha = ?').bind(fecha).first();
  const c = dia && json(dia.choferes, {})[cid];
  if (!c) return err('Ese chofer no está en la torre hoy');
  const zona = (json(dia.zonas, {})[cid] || {}).zona || '';
  const avisar = p.avisar === true || p.avisar === 'true' || p.avisar === 1;
  const cuando = Date.now();
  const yo = String(me.usuario).toLowerCase();
  const quien = (await db.prepare('SELECT nombre FROM usuarios WHERE lower(usuario) = ?').bind(yo).first())?.nombre || yo;
  const paquetes = avisar && c.camino ? await paquetesEnCamino(fuente, cid) : [];
  const mensaje = avisar ? armarMensaje({ chofer: c.nombre, zona, tipo, detalle, enCamino: c.camino, paquetes, cargo: quien, cuando }) : '';
  const r = await db.prepare(`INSERT INTO torre_novedades (fecha, cid, chofer, tipo, detalle, en_camino, mensaje, cargo, cargado_en, aviso_estado)
                              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(fecha, cid, c.nombre, tipo, detalle, c.camino, mensaje, yo, cuando, avisar ? 'pendiente' : '').run();
  return ok({ id: r.meta.last_row_id, mensaje });
}

// Para la PC que manda los avisos
export async function colaNovedades(db) {
  const { results } = await db.prepare("SELECT id, fecha, chofer, mensaje FROM torre_novedades WHERE aviso_estado = 'pendiente' ORDER BY id").all();
  return ok({ pendientes: results });
}
export async function marcarNovedad(db, p) {
  const id = Number(p.id) || 0, estado = String(p.estado || '');
  if (!['enviado', 'error'].includes(estado)) return err('Estado no válido');
  const r = await db.prepare("UPDATE torre_novedades SET aviso_estado = ?, aviso_en = ?, aviso_detalle = ? WHERE id = ? AND aviso_estado = 'pendiente'")
    .bind(estado, Date.now(), texto(p.detalle, 200), id).run();
  return r.meta.changes ? ok() : err('Ese aviso no está pendiente');
}
