// Perfil del chofer: cada chofer de colectas entra con su usuario (team 'chofer')
// y ve solo sus colectas del día, sin costos. Marca "Retiré" / "Llegué a la
// base", avisa problemas y, mientras tiene la página abierta, manda su ubicación.
// La oficina le crea el acceso y ve el mapa.

import { ok, err } from './http.js';
import { hashPassword } from './auth.js';
import { texto, idValido } from './util.js';
import { verDia, guardarColecta, confirmarColecta, hoyAR } from './colectas.js';
import { avisarA } from './push.js';
import { normalizar } from './colectas_lightdata.js';

// Lo que ve el chofer de cada colecta (sin costos ni nada de otros)
const CAMPOS_CHOFER = ['id', 'fecha', 'cliente', 'direccion', 'localidad', 'corte', 'horario', 'llegada_prog',
  'estado', 'motivo', 'retiro', 'llegada', 'paquetes', 'obs', 'problema', 'visto_en',
  'confirmacion', 'conf_motivo', 'conf_por', 'orden', 'vuelta', 'lat', 'lng', 'ld_detalle'];
const paraChofer = (c) => Object.fromEntries(CAMPOS_CHOFER.map((k) => [k, c[k] ?? null]));
const horaAR = (ms = Date.now()) => new Date(ms - 3 * 3600000).toISOString().slice(11, 16);

async function miColecta(db, me, id) {
  const c = idValido(id) && await db.prepare('SELECT * FROM col_colectas WHERE id = ?').bind(idValido(id)).first();
  if (!c || !me.col_chofer_id || c.chofer_id !== me.col_chofer_id) return null;
  return c;
}

// Las colectas del chofer en el día (por defecto hoy). Marca las que ve por primera vez.
export async function miDia(db, env, me, p) {
  if (!me.col_chofer_id) return err('Tu usuario no está vinculado a un chofer. Avisale a la oficina.');
  const fecha = String(p.fecha || hoyAR());
  const dia = await verDia(db, me, { fecha });   // arma el día si hace falta
  if (!dia.ok) return dia;
  // En el orden de la ruta (si la oficina la armó); si no, por horario. Con la ubicación del cliente.
  const mias = dia.colectas.filter((c) => c.chofer_id === me.col_chofer_id)
    .sort((a, b) => (a.orden || 1e9) - (b.orden || 1e9) || String(a.horario || '99').localeCompare(String(b.horario || '99')));
  const ids = [...new Set(mias.map((c) => c.punto_id).filter(Boolean))];
  if (ids.length) {
    const { results: pts } = await db.prepare(`SELECT id, lat, lng FROM col_puntos WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all();
    const pos = Object.fromEntries(pts.map((x) => [x.id, x]));
    for (const c of mias) if (pos[c.punto_id]) { c.lat = pos[c.punto_id].lat; c.lng = pos[c.punto_id].lng; }
  }
  const nuevas = mias.filter((c) => !c.visto_en && c.estado !== 'hecha');
  if (nuevas.length) {
    const ahora = Date.now();
    await db.batch(nuevas.map((c) => db.prepare('UPDATE col_colectas SET visto_en = ? WHERE id = ?').bind(ahora, c.id)));
    nuevas.forEach((c) => { c.visto_en = ahora; });
  }
  const chofer = await db.prepare('SELECT nombre FROM col_choferes WHERE id = ?').bind(me.col_chofer_id).first();
  return ok({ fecha, hoy: dia.hoy, chofer: chofer ? chofer.nombre : '', deposito: env.DEPOSITO || '', colectas: mias.map(paraChofer) });
}

// "Retiré" / "Llegué a la base" / "Deshacer" / avisar un problema
export async function marcar(db, env, me, p) {
  const c = await miColecta(db, me, p.id);
  if (!c) return err('Colecta no encontrada');
  let r;
  if (p.que === 'retire') r = await guardarColecta(db, me, { id: c.id, estado: 'retirada', retiro: c.retiro || horaAR() });
  else if (p.que === 'base') r = await guardarColecta(db, me, { id: c.id, estado: 'hecha', retiro: c.retiro || horaAR(), llegada: horaAR() });
  else if (p.que === 'deshacer') r = await guardarColecta(db, me, { id: c.id, estado: c.estado === 'hecha' ? 'retirada' : 'pendiente' });
  else if (p.que === 'aceptar') r = await confirmarColecta(db, me, { id: c.id, que: 'confirmada' }, 'chofer:' + me.usuario);
  else if (p.que === 'rechazar') {
    r = await confirmarColecta(db, me, { id: c.id, que: 'rechazada', motivo: p.texto }, 'chofer:' + me.usuario);
    if (r.ok) await avisarOficina(env, { titulo: `${me.nombre} rechazó ${c.cliente}`, cuerpo: texto(p.texto, 200) });
  } else if (p.que === 'problema') {
    const t = texto(p.texto, 300);
    if (!t) return err('Contá qué pasó');
    const ahora = Date.now();
    await db.batch([
      db.prepare('UPDATE col_colectas SET problema = ?, problema_en = ? WHERE id = ?').bind(t, ahora, c.id),
      db.prepare('INSERT INTO col_cambios (colecta_id, campo, antes, despues, usuario, cuando) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(c.id, 'problema', c.problema || null, t, me.usuario, ahora),
    ]);
    await avisarOficina(env, { titulo: `${me.nombre}: ${c.cliente}`, cuerpo: t });
    r = ok({ colecta: { ...c, problema: t, problema_en: ahora } });
  } else return err('Acción inválida');
  if (!r.ok) return r;
  return ok({ colecta: paraChofer(r.colecta) });
}

// Ubicación del chofer (con la página abierta). Se guarda solo la última.
export async function guardarUbicacion(db, me, p) {
  if (!me.col_chofer_id) return err('Usuario sin chofer');
  const lat = Number(p.lat), lng = Number(p.lng), prec = Number(p.precision);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return err('Ubicación inválida');
  await db.prepare(
    `INSERT INTO col_ubicaciones (chofer_id, lat, lng, precision, origen, cuando) VALUES (?, ?, ?, ?, 'portal', ?)
     ON CONFLICT(chofer_id) DO UPDATE SET lat = excluded.lat, lng = excluded.lng, precision = excluded.precision, origen = 'portal', cuando = excluded.cuando`
  ).bind(me.col_chofer_id, lat, lng, Number.isFinite(prec) ? Math.round(prec) : null, Date.now()).run();
  return ok();
}

// La oficina le crea (o le cambia la clave de) el acceso a un chofer
export async function crearAcceso(db, p) {
  const choferId = idValido(p.chofer_id);
  const ch = choferId && await db.prepare('SELECT * FROM col_choferes WHERE id = ?').bind(choferId).first();
  if (!ch) return err('Chofer no encontrado');
  if (Number(ch.externa)) return err('Es una logística externa, no un chofer');
  const usuario = texto(p.usuario, 100).toLowerCase().replace(/\s+/g, '.');
  const password = texto(p.password, 200);
  if (!/^[a-z0-9._-]{3,}$/.test(usuario)) return err('Usuario inválido: letras, números y puntos, mínimo 3');
  if (password.length < 6) return err('La clave tiene que tener al menos 6 caracteres');
  const otro = await db.prepare('SELECT usuario, team, col_chofer_id FROM usuarios WHERE lower(usuario) = ?').bind(usuario).first();
  if (otro && !(otro.team === 'chofer' && otro.col_chofer_id === choferId)) return err('Ese usuario ya existe');
  const hash = await hashPassword(password);
  await db.batch([
    // Un acceso por chofer: si tenía otro, se reemplaza
    db.prepare("DELETE FROM sesiones WHERE lower(usuario) IN (SELECT lower(usuario) FROM usuarios WHERE team = 'chofer' AND col_chofer_id = ?)").bind(choferId),
    db.prepare("DELETE FROM usuarios WHERE team = 'chofer' AND col_chofer_id = ?").bind(choferId),
    db.prepare("INSERT INTO usuarios (usuario, nombre, password_hash, team, cliente, role, col_chofer_id) VALUES (?, ?, ?, 'chofer', '-', 'user', ?)")
      .bind(usuario, ch.nombre, hash, choferId),
  ]);
  return ok({ usuario });
}

export async function quitarAcceso(db, p) {
  const choferId = idValido(p.chofer_id);
  if (!choferId) return err('Chofer no encontrado');
  await db.batch([
    db.prepare("DELETE FROM sesiones WHERE lower(usuario) IN (SELECT lower(usuario) FROM usuarios WHERE team = 'chofer' AND col_chofer_id = ?)").bind(choferId),
    db.prepare("DELETE FROM usuarios WHERE team = 'chofer' AND col_chofer_id = ?").bind(choferId),
  ]);
  return ok();
}

export async function accesosDeChoferes(db) {
  const { results } = await db.prepare("SELECT usuario, col_chofer_id FROM usuarios WHERE team = 'chofer' AND col_chofer_id IS NOT NULL").all();
  return Object.fromEntries(results.map((u) => [u.col_chofer_id, u.usuario]));
}

// ── AVISOS ─────────────────────────────────────────────────
async function usuariosDeChoferes(db, ids) {
  const lista = [...new Set(ids.filter(Boolean))];
  if (!lista.length) return [];
  const { results } = await db.prepare(
    `SELECT usuario FROM usuarios WHERE team = 'chofer' AND col_chofer_id IN (${lista.map(() => '?').join(',')})`
  ).bind(...lista).all();
  return results.map((u) => u.usuario);
}

async function avisarOficina(env, aviso) {
  const { results } = await env.DB.prepare("SELECT usuario FROM usuarios WHERE team = 'colectas' OR (team IN ('planet', 'secciones') AND colectas = 1)").all();
  try { await avisarA(env, results.map((u) => u.usuario), aviso); } catch (e) { console.error('Aviso a la oficina', e); }
}

// Después de un cambio en la oficina: le avisa al chofer que le asignaron, cambiaron o sacaron
// una colecta (solo de hoy en adelante).
export async function avisarCambio(env, antes, despues) {
  const c = despues || antes;
  if (!c || c.fecha < hoyAR()) return;
  const dia = c.fecha === hoyAR() ? 'hoy' : c.fecha.split('-').reverse().slice(0, 2).join('/');
  const avisos = [];
  const choferAntes = antes ? antes.chofer_id : null, choferDespues = despues ? despues.chofer_id : null;
  if (choferDespues && choferDespues !== choferAntes) avisos.push([choferDespues, { titulo: `Nueva colecta ${dia}`, cuerpo: `${c.cliente} · ${c.direccion}${c.horario ? ' · ' + c.horario : ''}` }]);
  if (choferAntes && choferAntes !== choferDespues) avisos.push([choferAntes, { titulo: `Te sacaron una colecta ${dia}`, cuerpo: `${c.cliente} · ${c.direccion}` }]);
  if (antes && despues && choferAntes && choferAntes === choferDespues && antes.horario !== despues.horario) {
    avisos.push([choferDespues, { titulo: `Cambió el horario ${dia}`, cuerpo: `${c.cliente}: ahora ${despues.horario || 'sin horario'}` }]);
  }
  for (const [id, aviso] of avisos) {
    try { await avisarA(env, await usuariosDeChoferes(env.DB, [id]), aviso); } catch (e) { console.error('Aviso al chofer', e); }
  }
}

// ── MAPA ───────────────────────────────────────────────────
// Última ubicación de cada chofer: la del portal (página abierta) y la del último
// escaneo en Lightdata; se queda la más nueva.
export async function mapaChoferes(db, env, lightdata) {
  const { results: choferes } = await db.prepare('SELECT id, nombre, lightdata_nombre, vehiculo, externa FROM col_choferes WHERE activo = 1').all();
  const { results: ubic } = await db.prepare('SELECT * FROM col_ubicaciones').all();
  const porId = Object.fromEntries(ubic.map((u) => [u.chofer_id, { lat: u.lat, lng: u.lng, precision: u.precision, origen: u.origen, cuando: u.cuando, que: 'página abierta' }]));
  let deLightdata = [], aviso = '';
  try { deLightdata = lightdata ? await lightdata() : []; } catch (e) { aviso = 'No se pudo leer Lightdata: se muestran solo las ubicaciones del portal.'; }
  const chPorNombre = {};
  for (const c of choferes) for (const n of [c.lightdata_nombre, c.nombre]) if (normalizar(n)) chPorNombre[normalizar(n)] ??= c;
  const sinFicha = [];
  for (const l of deLightdata) {
    const ch = chPorNombre[normalizar(l.nombre)];
    if (!ch) { sinFicha.push(l); continue; }
    const previo = porId[ch.id];
    if (!previo || l.cuando > previo.cuando) porId[ch.id] = { lat: l.lat, lng: l.lng, origen: 'lightdata', cuando: l.cuando, que: l.que };
  }
  // Lo que trae cada chofer: colectas de hoy ya retiradas que todavía no llegaron a la base
  const { results: enCamino } = await db.prepare(
    "SELECT chofer_id, cliente, paquetes, retiro FROM col_colectas WHERE fecha = ? AND estado = 'retirada' AND chofer_id IS NOT NULL ORDER BY retiro"
  ).bind(hoyAR()).all();
  const trae = {};
  for (const c of enCamino) {
    const t = trae[c.chofer_id] || (trae[c.chofer_id] = { colectas: 0, paquetes: 0, clientes: [], desde: c.retiro });
    t.colectas++; t.paquetes += c.paquetes || 0;
    if (!t.clientes.includes(c.cliente)) t.clientes.push(c.cliente);
  }
  const salida = choferes.filter((c) => porId[c.id] && !Number(c.externa))
    .map((c) => ({ chofer_id: c.id, nombre: c.nombre, vehiculo: c.vehiculo, ...porId[c.id], trae: trae[c.id] || null }))
    .concat(sinFicha.map((l) => ({ chofer_id: null, nombre: l.nombre, vehiculo: '', lat: l.lat, lng: l.lng, origen: 'lightdata', cuando: l.cuando, que: l.que })));
  return ok({ choferes: salida, ahora: Date.now(), aviso, deposito: env.DEPOSITO || '' });
}
