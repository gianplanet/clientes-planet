// Colectas: puntos de colecta, choferes, la lista de cada día y el resumen.
//
// La lista de un día se arma sola la primera vez que alguien la abre (hoy o
// adelante), con los puntos activos que colectan ese día de la semana, su
// chofer y su horario de siempre. Después se edita a mano.

import { ok, err } from './http.js';
import { texto, idValido, esVerdadero, DIA_MS } from './util.js';

const VEHICULOS = ['moto', 'auto', 'camioneta'];
// pendiente → retirada (la levantó en el cliente) → hecha (llegó a la base); o no (con motivo)
const ESTADOS = ['pendiente', 'retirada', 'hecha', 'no'];
const LETRAS = 'DLMXJVS';               // getUTCDay(): 0 = domingo
const MAX_DIAS_RESUMEN = 93;

// ── FECHAS (Argentina, UTC-3) ──────────────────────────────
export const hoyAR = (ms = Date.now()) => new Date(ms - 3 * 3600000).toISOString().slice(0, 10);
const fechaValida = (f) => /^\d{4}-\d{2}-\d{2}$/.test(f) && !Number.isNaN(Date.parse(f + 'T12:00:00Z'));
const letraDelDia = (f) => LETRAS[new Date(f + 'T12:00:00Z').getUTCDay()];
const sumarDias = (f, n) => new Date(Date.parse(f + 'T12:00:00Z') + n * DIA_MS).toISOString().slice(0, 10);

// "9:5" / "09:05" / "0905" → "09:05"; cualquier otra cosa → ''
export function hora(v) {
  const m = String(v == null ? '' : v).trim().match(/^(\d{1,2}):?(\d{2})$/);
  if (!m || +m[1] > 23 || +m[2] > 59) return '';
  return m[1].padStart(2, '0') + ':' + m[2];
}
export const dias = (v) => [...'LMXJVS'].filter((d) => String(v || '').toUpperCase().includes(d)).join('');
const numero = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));
const plata = (v) => Math.max(0, Math.round(Number(v) || 0));

// ── DATOS FIJOS (choferes, puntos, tarifas) ────────────────
export async function datosColectas(db) {
  const [ch, pu, ta] = await db.batch([
    db.prepare('SELECT * FROM col_choferes ORDER BY activo DESC, nombre'),
    db.prepare('SELECT * FROM col_puntos ORDER BY activo DESC, cliente, direccion'),
    db.prepare('SELECT * FROM col_tarifas ORDER BY km_hasta, vehiculo'),
  ]);
  return ok({ choferes: ch.results, puntos: pu.results, tarifas: ta.results, hoy: hoyAR() });
}

export async function guardarChofer(db, p) {
  const id = idValido(p.id);
  const c = {
    nombre: texto(p.nombre, 80).replace(/\s+/g, ' '),
    vehiculo: VEHICULOS.includes(p.vehiculo) ? p.vehiculo : 'moto',
    flete: esVerdadero(p.flete) ? 1 : 0,
    cobra_colecta: esVerdadero(p.cobra_colecta) ? 1 : 0,
    externa: [0, 1, 2].includes(Number(p.externa)) ? Number(p.externa) : 0,
    telefono: texto(p.telefono, 40),
    lightdata_nombre: texto(p.lightdata_nombre, 80),
    activo: p.activo === undefined || esVerdadero(p.activo) ? 1 : 0,
  };
  if (!c.nombre) return err('Falta el nombre del chofer');
  const igual = await db.prepare('SELECT id FROM col_choferes WHERE lower(nombre) = lower(?) AND id != ?').bind(c.nombre, id || 0).first();
  if (igual) return err('Ya hay un chofer con ese nombre');
  const cols = Object.keys(c);
  if (id) {
    const r = await db.prepare(`UPDATE col_choferes SET ${cols.map((k) => k + ' = ?').join(', ')} WHERE id = ?`).bind(...cols.map((k) => c[k]), id).run();
    if (!r.meta.changes) return err('Chofer no encontrado');
    return ok({ id });
  }
  const r = await db.prepare(`INSERT INTO col_choferes (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).bind(...cols.map((k) => c[k])).run();
  return ok({ id: r.meta.last_row_id });
}

export async function guardarPunto(db, me, p) {
  const id = idValido(p.id);
  const c = {
    cliente: texto(p.cliente, 80).replace(/\s+/g, ' '),
    direccion: texto(p.direccion, 150),
    localidad: texto(p.localidad, 80),
    km: numero(p.km),
    peaje: esVerdadero(p.peaje) ? 1 : 0,
    corte: hora(p.corte),
    horario: hora(p.horario),
    llegada: hora(p.llegada),
    dias: dias(p.dias),
    chofer_id: idValido(p.chofer_id),
    costo: plata(p.costo),
    notas: texto(p.notas, 300),
    lightdata_nombre: texto(p.lightdata_nombre, 400).split(',').map((x) => x.trim()).filter(Boolean).join(', '),
    activo: p.activo === undefined || esVerdadero(p.activo) ? 1 : 0,
    actualizado_por: me.usuario,
    actualizado_en: Date.now(),
  };
  if (!c.cliente) return err('Falta el cliente');
  if (!c.direccion) return err('Falta la dirección');
  if (c.chofer_id && !(await db.prepare('SELECT 1 FROM col_choferes WHERE id = ?').bind(c.chofer_id).first())) return err('Chofer no encontrado');
  const cols = Object.keys(c);
  if (id) {
    // Si cambió la dirección, la ubicación en el mapa ya no sirve (en SQLite el SET compara con lo anterior)
    const r = await db.prepare(`UPDATE col_puntos SET ${cols.map((k) => k + ' = ?').join(', ')},
      lat = CASE WHEN direccion = ? AND localidad = ? THEN lat END, lng = CASE WHEN direccion = ? AND localidad = ? THEN lng END WHERE id = ?`)
      .bind(...cols.map((k) => c[k]), c.direccion, c.localidad, c.direccion, c.localidad, id).run();
    if (!r.meta.changes) return err('Punto de colecta no encontrado');
    await ajustarDiasArmados(db, me, { ...c, id });
    return ok({ id });
  }
  const r = await db.prepare(`INSERT INTO col_puntos (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).bind(...cols.map((k) => c[k])).run();
  await ajustarDiasArmados(db, me, { ...c, id: r.meta.last_row_id });
  return ok({ id: r.meta.last_row_id });
}

// Cada día se arma una sola vez. Si después se da de alta un cliente o se le cambian
// los días, el horario o el chofer, se corrigen hoy y los días siguientes ya armados.
// Solo se tocan colectas "Por retirar" que nadie modificó a mano ni cargó Lightdata.
export async function ajustarDiasArmados(db, me, punto) {
  const { results: armados } = await db.prepare('SELECT fecha FROM col_dias WHERE fecha >= ?').bind(hoyAR()).all();
  if (!armados.length) return;
  const { results: actuales } = await db.prepare(
    `SELECT c.*, (SELECT count(*) FROM col_cambios x WHERE x.colecta_id = c.id) AS cambios
     FROM col_colectas c WHERE c.punto_id = ? AND c.fecha >= ?`
  ).bind(punto.id, hoyAR()).all();
  const ch = punto.chofer_id ? await db.prepare('SELECT * FROM col_choferes WHERE id = ? AND activo = 1').bind(punto.chofer_id).first() : null;
  const intacta = (c) => c.estado === 'pendiente' && !Number(c.auto) && !Number(c.cambios);
  const ahora = Date.now();
  const ops = [];
  for (const { fecha } of armados) {
    const delDia = actuales.filter((c) => c.fecha === fecha);
    const corresponde = Number(punto.activo) === 1 && String(punto.dias || '').includes(letraDelDia(fecha));
    if (corresponde && !delDia.length) {
      ops.push(insertar(db, filaDesdePunto(fecha, punto, ch, '', me.usuario)));
    } else if (corresponde) {
      for (const c of delDia.filter(intacta)) {
        const f = filaDesdePunto(fecha, punto, ch, '', me.usuario);
        delete f.fecha; delete f.punto_id;
        const cols = Object.keys(f);
        ops.push(db.prepare(`UPDATE col_colectas SET ${cols.map((k) => k + ' = ?').join(', ')} WHERE id = ?`).bind(...cols.map((k) => f[k]), c.id));
      }
    } else {
      for (const c of delDia.filter(intacta)) {
        ops.push(db.prepare('DELETE FROM col_colectas WHERE id = ?').bind(c.id));
        ops.push(db.prepare('INSERT INTO col_cambios (colecta_id, campo, antes, despues, usuario, cuando) VALUES (?, ?, ?, ?, ?, ?)')
          .bind(c.id, 'quitada', `${c.fecha} ${c.cliente} ${c.direccion}`, 'el cliente ya no colecta ese día', me.usuario, ahora));
      }
    }
  }
  if (ops.length) await db.batch(ops);
}

// ── LA LISTA DEL DÍA ───────────────────────────────────────
const costoDe = (chofer, punto) => (chofer && Number(chofer.cobra_colecta) === 1 ? Number(punto.costo) || 0 : 0);

function filaDesdePunto(fecha, punto, chofer, horario, usuario) {
  return {
    fecha, punto_id: punto.id, cliente: punto.cliente, direccion: punto.direccion, localidad: punto.localidad,
    km: punto.km, corte: punto.corte, horario: horario || punto.horario, llegada_prog: punto.llegada || '',
    chofer_id: chofer ? chofer.id : null, chofer: chofer ? chofer.nombre : '', vehiculo: chofer ? chofer.vehiculo : '',
    costo: costoDe(chofer, punto), actualizado_por: usuario, actualizado_en: Date.now(),
  };
}
// Fila nueva para un punto, con su chofer habitual (la usa también Lightdata)
export async function filaNueva(db, fecha, punto, usuario) {
  const ch = punto.chofer_id ? await db.prepare('SELECT * FROM col_choferes WHERE id = ? AND activo = 1').bind(punto.chofer_id).first() : null;
  return filaDesdePunto(fecha, punto, ch, '', usuario);
}

const insertar = (db, f) => {
  const cols = Object.keys(f);
  return db.prepare(`INSERT INTO col_colectas (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).bind(...cols.map((k) => f[k]));
};

// Arma el día si todavía no se armó (solo de hoy en adelante: el pasado es historial)
async function armarDia(db, me, fecha) {
  if (fecha < hoyAR()) return;
  if (await db.prepare('SELECT 1 FROM col_dias WHERE fecha = ?').bind(fecha).first()) return;
  const letra = letraDelDia(fecha);
  const { results: puntos } = await db.prepare(
    "SELECT * FROM col_puntos WHERE activo = 1 AND instr(dias, ?) > 0"
  ).bind(letra).all();
  const { results: choferes } = await db.prepare('SELECT * FROM col_choferes').all();
  const porId = Object.fromEntries(choferes.map((c) => [c.id, c]));
  // INSERT OR IGNORE: si dos personas abren el día a la vez, lo arma una sola
  const marca = await db.prepare('INSERT OR IGNORE INTO col_dias (fecha, armado_por, armado_en) VALUES (?, ?, ?)')
    .bind(fecha, me.usuario, Date.now()).run();
  if (!marca.meta.changes || !puntos.length) return;
  await db.batch(puntos.map((p) => {
    const ch = porId[p.chofer_id];
    return insertar(db, filaDesdePunto(fecha, p, ch && ch.activo ? ch : null, '', me.usuario));
  }));
}

export async function verDia(db, me, p) {
  const fecha = String(p.fecha || hoyAR());
  if (!fechaValida(fecha)) return err('Fecha inválida');
  await armarDia(db, me, fecha);
  const [{ results }, dia] = await Promise.all([
    db.prepare("SELECT * FROM col_colectas WHERE fecha = ? ORDER BY horario = '', horario, cliente, id").bind(fecha).all(),
    db.prepare('SELECT ld_sync FROM col_dias WHERE fecha = ?').bind(fecha).first(),
  ]);
  return ok({ fecha, colectas: results, hoy: hoyAR(), ld_sync: dia ? dia.ld_sync : 0 });
}

export async function agregarColecta(db, me, p) {
  const fecha = String(p.fecha || '');
  if (!fechaValida(fecha)) return err('Fecha inválida');
  const punto = await db.prepare('SELECT * FROM col_puntos WHERE id = ?').bind(idValido(p.punto_id) || 0).first();
  if (!punto) return err('Elegí un cliente de la lista');
  const chId = p.chofer_id === undefined ? punto.chofer_id : idValido(p.chofer_id);
  const chofer = chId ? await db.prepare('SELECT * FROM col_choferes WHERE id = ?').bind(chId).first() : null;
  if (chId && !chofer) return err('Chofer no encontrado');
  const r = await insertar(db, filaDesdePunto(fecha, punto, chofer, hora(p.horario), me.usuario)).run();
  // Queda anotada: una cargada a mano no la toca el ajuste automático de los días armados
  await db.prepare('INSERT INTO col_cambios (colecta_id, campo, antes, despues, usuario, cuando) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(r.meta.last_row_id, 'agregada', null, 'a mano', me.usuario, Date.now()).run();
  return ok({ id: r.meta.last_row_id });
}

export async function quitarColecta(db, me, p) {
  const id = idValido(p.id);
  const c = id && await db.prepare('SELECT * FROM col_colectas WHERE id = ?').bind(id).first();
  if (!c) return err('Colecta no encontrada');
  // Las que cargó Lightdata se pueden quitar aunque figuren retiradas (ej. se vinculó mal el cliente);
  // las cargadas a mano, solo si todavía no se retiraron
  const deLightdata = Number(c.auto) === 1;
  if (!deLightdata && (c.estado === 'hecha' || c.estado === 'retirada')) return err('Ya se retiró: primero volvela a pendiente');
  const ahora = Date.now();
  const ops = [
    db.prepare('DELETE FROM col_colectas WHERE id = ?').bind(id),
    db.prepare('INSERT INTO col_cambios (colecta_id, campo, antes, despues, usuario, cuando) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(id, 'quitada', `${c.fecha} ${c.cliente} ${c.direccion}`, null, me.usuario, ahora),
  ];
  // Se anota qué tanda de Lightdata era, para que la carga automática no la vuelva a crear ese día
  if (c.ld_did) ops.push(db.prepare('INSERT INTO col_cambios (colecta_id, campo, antes, despues, usuario, cuando) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(id, 'ld_descartada', String(c.ld_did), c.fecha, me.usuario, ahora));
  await db.batch(ops);
  return ok();
}

// Cambia lo que venga: chofer, horario, llegada_prog, estado, motivo, retiro, llegada, paquetes, costo, obs
export async function guardarColecta(db, me, p) {
  const id = idValido(p.id);
  const c = id && await db.prepare('SELECT * FROM col_colectas WHERE id = ?').bind(id).first();
  if (!c) return err('Colecta no encontrada');
  const cambios = {};

  if (p.chofer_id !== undefined) {
    const chId = idValido(p.chofer_id);
    const ch = chId ? await db.prepare('SELECT * FROM col_choferes WHERE id = ?').bind(chId).first() : null;
    if (chId && !ch) return err('Chofer no encontrado');
    cambios.chofer_id = ch ? ch.id : null;
    cambios.chofer = ch ? ch.nombre : '';
    cambios.vehiculo = ch ? ch.vehiculo : '';
    if ((ch ? ch.id : null) !== c.chofer_id) {
      if (String(c.conf_por || '').startsWith('chofer:')) Object.assign(cambios, { confirmacion: '', conf_motivo: '', conf_por: '' });
      Object.assign(cambios, { orden: 0, vuelta: 0 });
    }
    if (!Number(c.costo_manual)) {
      const punto = c.punto_id && await db.prepare('SELECT costo FROM col_puntos WHERE id = ?').bind(c.punto_id).first();
      cambios.costo = costoDe(ch, punto || { costo: 0 });
    }
  }
  if (p.horario !== undefined) cambios.horario = hora(p.horario);
  if (p.llegada_prog !== undefined) cambios.llegada_prog = hora(p.llegada_prog);
  if (p.estado !== undefined) {
    if (!ESTADOS.includes(p.estado)) return err('Estado inválido');
    cambios.estado = p.estado;
    if (p.estado !== 'no') cambios.motivo = '';
    if (p.estado === 'pendiente' || p.estado === 'no') cambios.retiro = '';
    if (p.estado !== 'hecha') cambios.llegada = '';
  }
  if (p.motivo !== undefined) cambios.motivo = texto(p.motivo, 60);
  for (const k of ['retiro', 'llegada']) {
    if (p[k] === undefined) continue;
    cambios[k] = hora(p[k]);
    if (p[k] && !cambios[k]) return err(k === 'retiro' ? 'Hora de retiro inválida' : 'Hora de llegada inválida');
  }
  if ((cambios.estado || c.estado) === 'no' && !(cambios.motivo ?? c.motivo)) return err('Falta el motivo');
  if (p.paquetes !== undefined) {
    const n = numero(p.paquetes);
    if (n !== null && (!Number.isInteger(n) || n < 0 || n > 100000)) return err('Cantidad de paquetes inválida');
    cambios.paquetes = n;
  }
  if (p.costo !== undefined) { cambios.costo = plata(p.costo); cambios.costo_manual = 1; }
  // Si alguien corrige a mano lo que trajo Lightdata, Lightdata ya no lo pisa
  if (['retiro', 'llegada', 'paquetes'].some((k) => cambios[k] !== undefined && String(cambios[k] ?? '') !== String(c[k] ?? ''))) cambios.auto = 0;
  if (p.obs !== undefined) cambios.obs = texto(p.obs, 300);

  const campos = Object.keys(cambios).filter((k) => String(cambios[k] ?? '') !== String(c[k] ?? ''));
  if (!campos.length) return ok({ colecta: c });
  const ahora = Date.now();
  const ops = [
    db.prepare(`UPDATE col_colectas SET ${campos.map((k) => k + ' = ?').join(', ')}, actualizado_por = ?, actualizado_en = ? WHERE id = ?`)
      .bind(...campos.map((k) => cambios[k]), me.usuario, ahora, id),
    ...campos.filter((k) => !['chofer_id', 'vehiculo', 'costo_manual', 'auto', 'conf_motivo', 'conf_por', 'orden', 'vuelta'].includes(k)).map((k) =>
      db.prepare('INSERT INTO col_cambios (colecta_id, campo, antes, despues, usuario, cuando) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(id, k, c[k] == null ? null : String(c[k]), cambios[k] == null ? null : String(cambios[k]), me.usuario, ahora)),
  ];
  await db.batch(ops);
  return ok({ colecta: await db.prepare('SELECT * FROM col_colectas WHERE id = ?').bind(id).first() });
}

// ── CONFIRMACIÓN ───────────────────────────────────────────
// La oficina (o el chofer, con por = 'chofer:usuario') confirma o rechaza una colecta.
// que: 'confirmada' | 'rechazada' | '' (volver a "sin confirmar")
export async function confirmarColecta(db, me, p, por = me.usuario) {
  const id = idValido(p.id);
  const c = id && await db.prepare('SELECT * FROM col_colectas WHERE id = ?').bind(id).first();
  if (!c) return err('Colecta no encontrada');
  const que = ['confirmada', 'rechazada', ''].includes(p.que) ? p.que : null;
  if (que === null) return err('Acción inválida');
  const motivo = que === 'rechazada' ? texto(p.motivo, 200) : '';
  if (que === 'rechazada' && !motivo) return err('Contá por qué se rechaza');
  const ahora = Date.now();
  await db.batch([
    db.prepare('UPDATE col_colectas SET confirmacion = ?, conf_motivo = ?, conf_por = ?, conf_en = ? WHERE id = ?')
      .bind(que, motivo, que ? por : '', que ? ahora : null, id),
    db.prepare('INSERT INTO col_cambios (colecta_id, campo, antes, despues, usuario, cuando) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(id, 'confirmacion', c.confirmacion || null, (que + (motivo ? ': ' + motivo : '')) || null, me.usuario, ahora),
  ]);
  return ok({ colecta: await db.prepare('SELECT * FROM col_colectas WHERE id = ?').bind(id).first() });
}

// ── RUTA ───────────────────────────────────────────────────
// Orden de las colectas de un chofer en el día y dónde vuelve al depósito.
// lista: [{ id, vuelta }] en el orden del recorrido; las que no vienen quedan sin orden.
export async function guardarRuta(db, p) {
  const fecha = String(p.fecha || ''), chofer = idValido(p.chofer_id);
  if (!fechaValida(fecha) || !chofer) return err('Faltan la fecha o el chofer');
  const lista = Array.isArray(p.lista) ? p.lista.slice(0, 60) : [];
  const { results } = await db.prepare('SELECT id FROM col_colectas WHERE fecha = ? AND chofer_id = ?').bind(fecha, chofer).all();
  const suyas = new Set(results.map((r) => r.id));
  const ids = lista.map((x) => idValido(x && x.id));
  if (ids.some((x) => !suyas.has(x)) || new Set(ids).size !== ids.length) return err('La ruta tiene colectas que no son de ese chofer ese día');
  const ops = [db.prepare('UPDATE col_colectas SET orden = 0, vuelta = 0 WHERE fecha = ? AND chofer_id = ?').bind(fecha, chofer)];
  lista.forEach((x, i) => ops.push(db.prepare('UPDATE col_colectas SET orden = ?, vuelta = ? WHERE id = ?')
    .bind(i + 1, x.vuelta ? 1 : 0, ids[i])));
  await db.batch(ops);
  return ok();
}

// Ubicación de un cliente de colecta (para el mapa y la ruta)
export async function ubicarPunto(db, p) {
  const id = idValido(p.id), lat = Number(p.lat), lng = Number(p.lng);
  if (!id) return err('Falta el cliente');
  const borrar = p.lat === null || p.lat === '';
  if (!borrar && (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180)) return err('Ubicación inválida');
  const r = await db.prepare('UPDATE col_puntos SET lat = ?, lng = ? WHERE id = ?').bind(borrar ? null : lat, borrar ? null : lng, id).run();
  if (!r.meta.changes) return err('Cliente no encontrado');
  return ok();
}

// ── RESUMEN ────────────────────────────────────────────────
// Devuelve las colectas del rango; los totales se arman en pantalla (y el Excel)
export async function resumenColectas(db, p) {
  const desde = String(p.desde || ''), hasta = String(p.hasta || '');
  if (!fechaValida(desde) || !fechaValida(hasta) || desde > hasta) return err('Fechas inválidas');
  if (sumarDias(desde, MAX_DIAS_RESUMEN) < hasta) return err(`El rango no puede pasar de ${MAX_DIAS_RESUMEN} días`);
  const { results } = await db.prepare(
    'SELECT * FROM col_colectas WHERE fecha BETWEEN ? AND ? ORDER BY fecha, horario, cliente, id'
  ).bind(desde, hasta).all();
  return ok({ desde, hasta, colectas: results });
}
