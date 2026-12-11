// ── TORRE DE CONTROL: reporte de fin de ruta para el chofer ──────
//
// 1. Quien sigue al chofer abre "Ver reporte" en la torre (se arma con los datos del momento).
// 2. Si está bien, lo pide ("Enviar al chofer"): queda en la cola con esos números fijos.
// 3. La PC de Planet (Agentes de ia\reporte_chofer\fin_de_ruta.py) toma la cola, saca la
//    imagen de /reporte/<clave> y la manda por el WhatsApp de Planet. Después lo marca.
//
// La tarjeta se dibuja acá, una sola vez: la misma que se ve en el portal es la que llega.

import { ok, err } from './http.js';
import { texto } from './util.js';
import { jornada, direccionCompleta, neCorregidos, NE_NO_SUYOS } from './torre.js';

const DIAS_PROMEDIO = 7;
const VENCE_DIAS = 3;   // la tarjeta deja de verse a los 3 días

const json = (s, d) => { if (s == null || s === '') return d; try { return JSON.parse(s) ?? d; } catch { return d; } };
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hhmm = (ms) => (ms ? new Date(ms - 3 * 3600000).toISOString().slice(11, 16) : '');
const efect = (ent, ne) => (ent + ne ? Math.round((ent / (ent + ne)) * 100) : null);
const DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const fechaLinda = (f) => { const d = new Date(f + 'T12:00:00Z'); return `${DIAS[d.getUTCDay()]} ${d.getUTCDate()} de ${MESES[d.getUTCMonth()]}`; };
// "Lucas  Roa" → "Lucas"; "Leandro Guercio LA PLATA (Logistica)" → "Leandro"
const primerNombre = (n) => (String(n || '').replace(/\(.*?\)/g, '').trim().split(/\s+/)[0] || '').replace(/^./, (c) => c.toUpperCase());

// Los números del reporte, con lo que vio la torre
export async function armarDatos(db, fecha, cid) {
  const [dia, ne, previos] = await db.batch([
    db.prepare('SELECT choferes, zonas FROM torre_dia WHERE fecha = ?').bind(fecha),
    db.prepare('SELECT * FROM torre_ne WHERE fecha = ? AND cid = ?').bind(fecha, cid),
    db.prepare('SELECT choferes FROM torre_dia WHERE fecha < ? AND ultima > 0 ORDER BY fecha DESC LIMIT ?').bind(fecha, DIAS_PROMEDIO),
  ]);
  const d = dia.results[0];
  const c0 = d && json(d.choferes, {})[cid];
  if (!c0) return null;
  // Sin los no entregados de otro día que volvieron a la ruta
  const c = { ...c0, ...neCorregidos(c0, cid, ne.results) };
  const zona = (json(d.zonas, {})[cid] || {}).zona || '';
  // Promedio de los días anteriores en que repartió (si hay al menos 2)
  const pasados = previos.results.map((x) => json(x.choferes, {})[cid]).filter((x) => x && x.ent + x.ne > 0);
  const promedio = pasados.length >= 2 ? efect(pasados.reduce((t, x) => t + x.ent, 0), pasados.reduce((t, x) => t + x.ne, 0)) : null;
  const nes = ne.results.filter((x) => !NE_NO_SUYOS.includes(x.cumple) && x.final !== 'entregado').map((x) => ({ direccion: x.direccion, localidad: x.localidad, estado: x.estado, cumple: x.cumple, motivo: x.motivo }));
  return {
    fecha, cid, nombre: c.nombre, zona, primer: c.primer || 0, ultimo: c.ultimo || 0,
    asig: c.asig, ent: c.ent, ne: c.ne, camino: c.camino, ef: efect(c.ent, c.ne),
    promedio, diasPromedio: pasados.length,
    incompletos: nes.filter((x) => x.cumple === 'no'),
    completos: nes.filter((x) => x.cumple !== 'no').length,
    conDetalle: nes.length,
  };
}

// La tarjeta (540 px de ancho, para ver en el celular)
export function htmlReporte(r, logo) {
  const ef = r.ef == null ? '—' : r.ef + '%';
  const okEnt = r.asig ? Math.min(100, (r.ent / r.asig) * 100) : 0, okNe = r.asig ? Math.min(100 - okEnt, (r.ne / r.asig) * 100) : 0;
  let comp = '';
  if (r.promedio != null && r.ef != null) {
    const dif = r.ef - r.promedio;
    comp = dif > 0 ? `<div class="comp"><span class="fl sube">▲</span><div>Estás <b>${dif} ${dif === 1 ? 'punto' : 'puntos'} arriba</b> de tu promedio de los últimos días (${r.promedio}%). ¡Muy bien!</div></div>`
      : dif < 0 ? `<div class="comp baja"><span class="fl">▼</span><div>Estás <b>${-dif} ${dif === -1 ? 'punto' : 'puntos'} abajo</b> de tu promedio de los últimos días (${r.promedio}%).</div></div>`
      : `<div class="comp"><span class="fl">＝</span><div>Igual que tu promedio de los últimos días (${r.promedio}%).</div></div>`;
  }
  const bien = [];
  if (!r.ne && r.ent) bien.push(['🎯', '<b>Ningún no entregado</b> en toda la ruta.']);
  else if (r.conDetalle && !r.incompletos.length) bien.push(['👏', '<b>Todos tus no entregados</b> con foto y observación completas.']);
  else if (r.completos) bien.push(['👏', `<b>${r.completos} de ${r.conDetalle} no entregados</b> con foto y observación completas.`]);
  if (r.ef != null && r.ef >= 95 && r.ne) bien.push(['🚀', `Efectividad de <b>${r.ef}%</b>.`]);
  const faltan = r.incompletos.map((n) => `<div class="item falta"><span class="ico">⚠️</span><div><b>${esc(direccionCompleta(n.direccion, n.localidad))}</b><small>${esc(n.motivo.charAt(0).toUpperCase() + n.motivo.slice(1))}. Completalo desde la app así queda bien cargado.</small></div></div>`).join('');
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=540"><title>Reporte de ${esc(r.nombre)}</title>
<style>
@import url('https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700;800&display=swap');
*{box-sizing:border-box;margin:0;padding:0}
body{width:540px;font-family:'DM Sans',system-ui,sans-serif;background:#eef2f7;color:#0f172a;padding:18px}
.card{background:#fff;border-radius:22px;overflow:hidden;box-shadow:0 6px 24px rgba(15,23,42,.10)}
.top{background:linear-gradient(135deg,#1e3a8a,#2563eb);color:#fff;padding:22px 24px 26px}
.marca{display:flex;align-items:center;gap:10px;font-weight:700;font-size:15px}
.marca img{width:34px;height:34px;background:#fff;border-radius:9px;padding:3px}
.fecha{margin-left:auto;font-size:13px;font-weight:500;opacity:.85}
.hola{margin-top:18px;font-size:26px;font-weight:800;line-height:1.15}
.sub{margin-top:6px;font-size:14px;opacity:.9}
.ruta{display:flex;gap:8px;margin-top:14px;flex-wrap:wrap}
.pill{background:rgba(255,255,255,.18);border-radius:20px;padding:5px 12px;font-size:13px;font-weight:600}
.cuerpo{padding:20px 22px 22px}
.grande{display:grid;grid-template-columns:1.25fr 1fr 1fr;gap:10px}
.num{background:#f8fafc;border:1px solid #e2e8f0;border-radius:16px;padding:14px 10px;text-align:center}
.num b{display:block;font-size:34px;font-weight:800;line-height:1}
.num span{display:block;margin-top:6px;font-size:11px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:#64748b}
.num.ef{background:#ecfdf5;border-color:#a7f3d0}.num.ef b,.num.ok b{color:#059669}.num.ne b{color:#dc2626}
.barra{margin-top:16px;height:12px;border-radius:6px;background:#e2e8f0;overflow:hidden;display:flex}.barra i{display:block}
.leyenda{display:flex;justify-content:space-between;margin-top:6px;font-size:12px;color:#64748b}
.comp{margin-top:16px;display:flex;align-items:center;gap:12px;background:#eff6ff;border-radius:14px;padding:12px 14px;font-size:14px;color:#1e40af}
.comp.baja{background:#f8fafc;color:#334155}.comp .fl{font-size:22px;font-weight:800}.comp .sube{color:#059669}
h3{margin-top:20px;font-size:13px;font-weight:800;letter-spacing:.05em;text-transform:uppercase;color:#475569}
.item{display:flex;gap:10px;align-items:flex-start;margin-top:10px;padding:12px 14px;border-radius:14px;font-size:14px;line-height:1.35}
.item.falta{background:#fef2f2;border:1px solid #fecaca}.item.bien{background:#f0fdf4;border:1px solid #bbf7d0}
.item .ico{font-size:18px;line-height:1.1}.item small{display:block;color:#64748b;font-size:12px;margin-top:2px}
.pie{margin-top:20px;text-align:center;font-size:15px;font-weight:700}.pie2{margin-top:4px;text-align:center;font-size:12px;color:#94a3b8}
</style></head><body><div class="card" id="tarjeta">
<div class="top"><div class="marca">${logo ? `<img src="${esc(logo)}" alt="" onerror="this.remove()">` : ''}Planet <span class="fecha">${fechaLinda(r.fecha)}</span></div>
<div class="hola">¡Terminaste la ruta, ${esc(primerNombre(r.nombre))}! 🙌</div>
<div class="sub">Así te fue hoy${r.zona ? ' en la zona ' + esc(r.zona) : ''}</div>
<div class="ruta">${r.primer && r.ultimo ? `<span class="pill">🕙 ${hhmm(r.primer)} → ${hhmm(r.ultimo)}</span>` : ''}<span class="pill">📦 ${r.asig} paquetes</span></div></div>
<div class="cuerpo"><div class="grande"><div class="num ef"><b>${ef}</b><span>Efectividad</span></div><div class="num ok"><b>${r.ent}</b><span>Entregados</span></div><div class="num ne"><b>${r.ne}</b><span>No entregados</span></div></div>
<div class="barra"><i style="width:${okEnt}%;background:#10b981"></i><i style="width:${okNe}%;background:#ef4444"></i></div>
<div class="leyenda"><span>${r.ent} entregados</span><span>${r.ne} no entregados</span></div>
${comp}
${faltan ? `<h3>📸 Para completar hoy</h3>${faltan}` : ''}
${bien.length ? `<h3>✅ Lo que hiciste bien</h3>${bien.map(([i, t]) => `<div class="item bien"><span class="ico">${i}</span><div>${t}</div></div>`).join('')}` : ''}
<div class="pie">Gracias por la ruta de hoy 💪</div><div class="pie2">Torre de control · Planet</div></div></div></body></html>`;
}

const logoDe = (env) => (env.PORTAL_URL && /^https:/.test(env.PORTAL_URL) ? env.PORTAL_URL.replace(/\/?$/, '/') + 'logo.png' : '');

// Ver, pedir o cancelar el reporte de un chofer (solo del día de hoy)
export async function reporteTorre(db, env, me, p) {
  const cid = texto(p.cid, 20);
  if (!/^\d+$/.test(cid)) return err('Falta el chofer');
  const fecha = jornada(Date.now());
  const que = String(p.que || 'ver');
  const actual = await db.prepare('SELECT estado, pedido_por FROM torre_reportes WHERE fecha = ? AND cid = ?').bind(fecha, cid).first();
  if (que === 'cancelar') {
    // "No mandarlo": queda anotado como cancelado, así el envío automático no lo vuelve a poner en la cola
    if (actual && actual.estado === 'enviado') return err('El reporte de hoy ya se mandó');
    if (actual && actual.estado === 'cancelado') return ok();
    const datos = actual ? null : await armarDatos(db, fecha, cid);
    if (!actual && !datos) return err('Ese chofer no está en la torre hoy');
    await db.prepare(`INSERT INTO torre_reportes (fecha, cid, clave, chofer, datos, estado, pedido_por, pedido_en) VALUES (?, ?, ?, ?, '{}', 'cancelado', ?, ?)
                      ON CONFLICT(fecha, cid) DO UPDATE SET estado = 'cancelado', pedido_por = excluded.pedido_por, pedido_en = excluded.pedido_en, detalle = ''`)
      .bind(fecha, cid, crypto.randomUUID().replace(/-/g, ''), datos ? datos.nombre : '', String(me.usuario).toLowerCase(), Date.now()).run();
    return ok();
  }
  const datos = await armarDatos(db, fecha, cid);
  if (!datos) return err('Ese chofer no está en la torre hoy');
  if (que === 'ver') {
    const whatsapp = await db.prepare('SELECT telefono, enviar, origen, cargo, cuando FROM torre_telefonos WHERE cid = ?').bind(cid).first();
    return ok({ html: htmlReporte(datos, logoDe(env)), datos, estado: actual ? actual.estado : '', whatsapp: whatsapp || null });
  }
  if (que !== 'pedir') return err('Acción no reconocida');
  if (actual && actual.estado !== 'error' && actual.estado !== 'cancelado') return err(actual.estado === 'enviado' ? 'El reporte de hoy ya se mandó' : 'Ya está pedido, esperando que salga');
  if (!datos.ent && !datos.ne) return err('Todavía no repartió nada hoy');
  return ok({ clave: await encolar(db, fecha, cid, datos, String(me.usuario).toLowerCase()) });
}

async function encolar(db, fecha, cid, datos, quien) {
  const clave = crypto.randomUUID().replace(/-/g, '');
  await db.prepare(`INSERT INTO torre_reportes (fecha, cid, clave, chofer, datos, estado, pedido_por, pedido_en) VALUES (?, ?, ?, ?, ?, 'pendiente', ?, ?)
                    ON CONFLICT(fecha, cid) DO UPDATE SET clave = excluded.clave, datos = excluded.datos, estado = 'pendiente', pedido_por = excluded.pedido_por,
                    pedido_en = excluded.pedido_en, enviado_en = 0, detalle = ''`)
    .bind(fecha, cid, clave, datos.nombre, JSON.stringify(datos), quien, Date.now()).run();
  return clave;
}

// ── Envío automático ──
// Cuando un chofer termina (no le queda nada en camino ni en planta) y pasan ESPERA minutos sin que vuelva a
// salir, el reporte va solo a la cola. Si tiene turno fijo al mediodía o a la tarde, espera a que haya hecho su
// turno (o a que ya no tenga sentido esperarlo). Si alguien tocó "No mandarlo", no se manda. Si después vuelve a
// salir y termina de nuevo, se manda otro con el día completo. Las logísticas no reciben reporte.
export const ESPERA_REPORTE_MS = 40 * 60000;
const INICIO_TURNO = { Mediodía: 11, Tarde: 14 };
const horaDe = (ms) => { const d = new Date(ms - 3 * 3600000); return d.getUTCHours() + d.getUTCMinutes() / 60; };
const MAX_AUTO = 10;   // por corrida
export async function reportesAutomaticos(db, ahora = Date.now()) {
  const h = horaDe(ahora);
  if (h >= 3 && h < 8) return { encolados: 0 };
  const fecha = jornada(ahora);
  const [dia, reps, turnos] = await db.batch([
    db.prepare('SELECT choferes FROM torre_dia WHERE fecha = ?').bind(fecha),
    db.prepare('SELECT cid, estado, enviado_en FROM torre_reportes WHERE fecha = ?').bind(fecha),
    db.prepare('SELECT cid, turno FROM torre_turnos'),
  ]);
  const choferes = json(dia.results[0] && dia.results[0].choferes, {});
  const rep = Object.fromEntries(reps.results.map((r) => [r.cid, r]));
  const fijo = Object.fromEntries(turnos.results.map((t) => [t.cid, t.turno]));
  let encolados = 0;
  for (const [cid, c] of Object.entries(choferes)) {
    if (encolados >= MAX_AUTO) break;
    const sal = c.salidas || [];
    if (c.tipo === 'logistica' || !sal.length || c.camino > 0 || c.planta > 0 || !(c.ent + c.ne > 0)) continue;
    const ult = sal[sal.length - 1];
    if (ahora - (c.ultimo || ult.en) < ESPERA_REPORTE_MS) continue;
    const ini = INICIO_TURNO[fijo[cid]];
    if (ini && h < ini + 3 && !sal.some((s) => !s.antes && horaDe(s.en) >= ini - 1)) continue;   // todavía le falta su turno
    const r = rep[cid];
    if (r && (r.estado === 'pendiente' || r.estado === 'cancelado' || r.estado === 'error')) continue;
    if (r && r.estado === 'enviado' && ult.en <= r.enviado_en) continue;   // ya se le mandó después de su última salida
    const datos = await armarDatos(db, fecha, cid);
    if (!datos || (!datos.ent && !datos.ne)) continue;
    await encolar(db, fecha, cid, datos, 'automático');
    encolados++;
  }
  return { encolados };
}

// Para la PC que manda: la cola y la marca de enviado o error
// (telefono: el que sabe la torre; si viene vacío, la PC usa el de choferes.csv)
export async function colaReportes(db) {
  const { results } = await db.prepare(`SELECT r.fecha, r.cid, r.clave, r.chofer, r.pedido_por, r.pedido_en, COALESCE(t.telefono, '') AS telefono
                                        FROM torre_reportes r LEFT JOIN torre_telefonos t ON t.cid = r.cid
                                        WHERE r.estado = 'pendiente' ORDER BY r.pedido_en`).all();
  return ok({ pendientes: results });
}
export async function marcarReporte(db, p) {
  const clave = texto(p.clave, 64), estado = String(p.estado || '');
  if (!['enviado', 'error'].includes(estado)) return err('Estado no válido');
  const r = await db.prepare("UPDATE torre_reportes SET estado = ?, enviado_en = ?, detalle = ? WHERE clave = ? AND estado = 'pendiente'")
    .bind(estado, Date.now(), texto(p.detalle, 200), clave).run();
  return r.meta.changes ? ok() : err('Ese reporte no está pendiente');
}

// ── El WhatsApp de cada chofer ──
// La lista de verdad es choferes.csv, en la PC de Planet. La PC le pasa a la torre quién tiene número
// (torre_telefonos_lista); si falta, se carga desde la torre (torre_telefono) y la PC lo anota en
// choferes.csv (lo pide con torre_telefonos_hoy → nuevos, y avisa con anotados).

// "11 2345-6789", "+54 9 11 2345 6789", "011 15 2345-6789" → "5491123456789". null si no se entiende.
export function normalizarTelefono(s) {
  let d = String(s == null ? '' : s).replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('54')) { d = d.slice(2); if (d.startsWith('9')) d = d.slice(1); } else if (d.startsWith('0')) d = d.slice(1);
  // Con el 15 en el medio: característica (2 a 4 números) + 15 + número
  if (d.length === 12) {
    for (const n of d.startsWith('11') ? [2] : [3, 4]) if (d.slice(n, n + 2) === '15') { d = d.slice(0, n) + d.slice(n + 2); break; }
  }
  return /^[1-9]\d{9}$/.test(d) ? '549' + d : null;
}

async function choferesDeHoy(db) {
  const d = await db.prepare('SELECT choferes FROM torre_dia WHERE fecha = ?').bind(jornada(Date.now())).first();
  return json(d && d.choferes, {});
}

// Cargar (o corregir) el número desde la torre. Si el reporte de hoy no salió, vuelve a la cola.
export async function telefonoTorre(db, me, p) {
  const cid = texto(p.cid, 20);
  if (!/^\d+$/.test(cid)) return err('Falta el chofer');
  const tel = normalizarTelefono(p.telefono);
  if (!tel) return err('Ese número no se entiende. Poné la característica y el número, por ejemplo 11 2345-6789');
  const antes = await db.prepare('SELECT nombre, enviar FROM torre_telefonos WHERE cid = ?').bind(cid).first();
  if (antes && Number(antes.enviar) === 0) return err('Ese chofer está marcado para no recibir mensajes (enviar = no en choferes.csv)');
  const c = (await choferesDeHoy(db))[cid];
  const nombre = (c && c.nombre) || (antes && antes.nombre) || '';
  if (!nombre) return err('Ese chofer no está en la torre hoy');
  const fecha = jornada(Date.now());
  const [, re] = await db.batch([
    db.prepare(`INSERT INTO torre_telefonos (cid, nombre, telefono, enviar, origen, cargo, cuando, anotado) VALUES (?, ?, ?, 1, 'torre', ?, ?, 0)
                ON CONFLICT(cid) DO UPDATE SET nombre = excluded.nombre, telefono = excluded.telefono, origen = 'torre',
                cargo = excluded.cargo, cuando = excluded.cuando, anotado = 0`)
      .bind(cid, nombre, tel, String(me.usuario).toLowerCase(), Date.now()),
    db.prepare("UPDATE torre_reportes SET estado = 'pendiente', detalle = '', enviado_en = 0 WHERE fecha = ? AND cid = ? AND estado = 'error'").bind(fecha, cid),
  ]);
  return ok({ telefono: tel, reenviado: re.meta.changes > 0 });
}

// Para la PC: los choferes de hoy (para buscarlos en choferes.csv) y los números cargados en la torre
export async function telefonosHoy(db) {
  const choferes = Object.entries(await choferesDeHoy(db)).map(([cid, c]) => ({ cid, nombre: c.nombre }));
  const { results } = await db.prepare('SELECT cid, nombre, telefono FROM torre_telefonos WHERE anotado = 0').all();
  return ok({ choferes, nuevos: results });
}

// La PC pasa lo que dice choferes.csv. Un número cargado en la torre que la PC todavía no anotó, no se pisa.
// anotados: los que la PC ya escribió en choferes.csv (desde ahí manda otra vez la lista).
export async function telefonosLista(db, p) {
  const lista = Array.isArray(p.lista) ? p.lista.slice(0, 1000) : [];
  const anotados = Array.isArray(p.anotados) ? p.anotados.map((x) => texto(x, 20)).filter((x) => /^\d+$/.test(x)) : [];
  const ahora = Date.now();
  const st = [];
  for (const x of anotados) st.push(db.prepare("UPDATE torre_telefonos SET anotado = 1, origen = 'lista' WHERE cid = ?").bind(x));
  for (const x of lista) {
    const cid = texto(x && x.cid, 20);
    if (!/^\d+$/.test(cid)) continue;
    const tel = x.telefono ? normalizarTelefono(x.telefono) || '' : '';
    st.push(db.prepare(`INSERT INTO torre_telefonos (cid, nombre, telefono, enviar, origen, cuando, anotado) VALUES (?, ?, ?, ?, 'lista', ?, 1)
                        ON CONFLICT(cid) DO UPDATE SET nombre = excluded.nombre, enviar = excluded.enviar,
                        telefono = CASE WHEN torre_telefonos.anotado = 0 THEN torre_telefonos.telefono ELSE excluded.telefono END,
                        cuando = CASE WHEN torre_telefonos.anotado = 0 THEN torre_telefonos.cuando ELSE excluded.cuando END`)
      .bind(cid, texto(x.nombre, 120), tel, x.enviar === false || x.enviar === 0 ? 0 : 1, ahora));
  }
  if (st.length) await db.batch(st);
  return ok({ guardados: lista.length, anotados: anotados.length });
}

// La tarjeta por su clave (la abre la PC para sacarle la foto, y sirve para verla)
export async function servirReporte(env, clave) {
  const fila = /^[0-9a-f]{32}$/.test(clave) ? await env.DB.prepare('SELECT fecha, datos FROM torre_reportes WHERE clave = ?').bind(clave).first() : null;
  const vencido = fila && Date.parse(fila.fecha + 'T12:00:00Z') < Date.now() - VENCE_DIAS * 86400000;
  if (!fila || vencido) return new Response('Reporte no encontrado', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  return new Response(htmlReporte(json(fila.datos, {}), logoDe(env)), {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer' },
  });
}
