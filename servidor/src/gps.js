// GPS propio de los choferes (app de Android).
//
// La app manda puntos en tandas (chf_gps). Con los puntos de un día se arma el
// recorrido (gps_recorrido / chf_recorrido):
//   - Cada vez que el chofer pasa por la base (DEPOSITO) se corta un viaje.
//   - El primer viaje suele salir de su casa directo a la primera colecta:
//     ese tramo ("ida") se muestra aparte, no suma al costo de la colecta.
//   - Un viaje con paradas en vendedores del chofer ese día es de colecta.
//     Los viajes sin colectas que salen después de la última colecta son reparto.
//   - Parada = quedarse quieto (radio chico) unos minutos.

import { ok, err } from './http.js';
import { idValido } from './util.js';
import { hoyAR } from './colectas.js';

// Solo se guarda lo que cae en la franja de trabajo (hora Argentina)
export const FRANJA = { desde: 6, hasta: 22 };
const MAX_POR_TANDA = 500;
const ATRASO_MAX_MS = 7 * 24 * 3600000;   // la app guarda sin señal, pero no una semana
const PRECISION_MAX = 100;                // metros: peor que eso no se usa para medir
const VELOCIDAD_MAX = 150;                // km/h: un salto más rápido es un error del GPS
const RADIO_BASE = 150;                   // metros alrededor del depósito
const BASE_MIN_MS = 2 * 60000;            // pasar por la puerta sin quedarse no corta el viaje
const RADIO_PARADA = 80;
const PARADA_MIN_MS = 3 * 60000;
const RADIO_COLECTA = 150;                // parada a menos de esto de un vendedor = estuvo ahí

const horaAR = (ms) => new Date(ms - 3 * 3600000).getUTCHours();
const hhmm = (ms) => new Date(ms - 3 * 3600000).toISOString().slice(11, 16);
const num = (v) => (v === null || v === undefined || v === '' ? NaN : Number(v));

// Distancia en metros entre dos puntos {lat, lng}
export function metros(a, b) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function deposito(env) {
  const [lat, lng] = String(env.DEPOSITO || '').split(',').map(Number);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

// ── RECIBIR ────────────────────────────────────────────────
// p.puntos: [{ t (ms), lat, lng, acc (m), vel (km/h), bat (%) }]
export async function recibirPuntos(db, me, p) {
  if (!me.col_chofer_id) return err('Tu usuario no está vinculado a un chofer. Avisale a la oficina.');
  let lista = p.puntos;
  if (typeof lista === 'string') { try { lista = JSON.parse(lista); } catch { lista = null; } }
  if (!Array.isArray(lista)) return err('Faltan los puntos');
  if (lista.length > MAX_POR_TANDA) return err(`Máximo ${MAX_POR_TANDA} puntos por tanda`);

  const ahora = Date.now();
  const filas = [];
  for (const x of lista) {
    const t = Math.round(num(x && x.t)), lat = num(x && x.lat), lng = num(x && x.lng);
    if (!Number.isFinite(t) || t < ahora - ATRASO_MAX_MS || t > ahora + 5 * 60000) continue;
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) continue;
    const h = horaAR(t);
    if (h < FRANJA.desde || h >= FRANJA.hasta) continue;
    const acc = num(x.acc), vel = num(x.vel), bat = num(x.bat);
    filas.push([me.col_chofer_id, t, lat, lng,
      Number.isFinite(acc) ? Math.round(acc) : null,
      Number.isFinite(vel) ? Math.round(vel * 10) / 10 : null,
      Number.isFinite(bat) ? Math.round(bat) : null, ahora]);
  }
  if (filas.length) {
    // De a 12 filas por sentencia (8 valores cada una: D1 acepta hasta 100 por sentencia)
    const sentencias = [];
    for (let i = 0; i < filas.length; i += 12) {
      const grupo = filas.slice(i, i + 12);
      sentencias.push(db.prepare(
        `INSERT OR IGNORE INTO gps_puntos (chofer_id, cuando, lat, lng, precision, velocidad, bateria, recibido)
         VALUES ${grupo.map(() => '(?, ?, ?, ?, ?, ?, ?, ?)').join(', ')}`
      ).bind(...grupo.flat()));
    }
    // El mapa de Colectas muestra la última ubicación de cada chofer
    const ultimo = filas.reduce((a, b) => (b[1] > a[1] ? b : a));
    sentencias.push(db.prepare(
      `INSERT INTO col_ubicaciones (chofer_id, lat, lng, precision, origen, cuando) VALUES (?, ?, ?, ?, 'app', ?)
       ON CONFLICT(chofer_id) DO UPDATE SET lat = excluded.lat, lng = excluded.lng, precision = excluded.precision,
         origen = 'app', cuando = excluded.cuando WHERE excluded.cuando > col_ubicaciones.cuando`
    ).bind(ultimo[0], ultimo[2], ultimo[3], ultimo[4], ultimo[1]));
    await db.batch(sentencias);
  }
  return ok({ guardados: filas.length, descartados: lista.length - filas.length });
}

// ── RECORRIDO DEL DÍA ──────────────────────────────────────
// Puntos útiles: precisión aceptable y sin saltos imposibles.
// Si el raro es el punto anterior (p. ej. el primero al prender el GPS cae en otro lado),
// los que vienen después coinciden entre sí: con 3 seguidos así, se descarta el anterior.
const imposible = (a, b) => {
  const horas = (b.cuando - a.cuando) / 3600000;
  return horas > 0 && metros(a, b) / 1000 / horas > VELOCIDAD_MAX;
};
function limpiar(puntos) {
  const salida = [];
  let dudosos = [];
  for (const pt of puntos) {
    if (pt.precision != null && pt.precision > PRECISION_MAX) continue;
    const prev = salida[salida.length - 1];
    if (prev && imposible(prev, pt)) {
      dudosos = dudosos.length && !imposible(dudosos[dudosos.length - 1], pt) ? [...dudosos, pt] : [pt];
      if (dudosos.length >= 3) { salida.pop(); salida.push(...dudosos); dudosos = []; }
      continue;
    }
    dudosos = [];
    salida.push(pt);
  }
  return salida;
}

// Hasta cuándo estuvo en un lugar: el celular no manda puntos mientras está quieto,
// así que se fue cuando aparece el primer punto lejos (o el último, si no hay más)
const seFue = (puntos, j) => (j + 1 < puntos.length ? puntos[j + 1].cuando : puntos[j].cuando);

// Paradas: tramos de al menos PARADA_MIN_MS sin alejarse más de RADIO_PARADA del primer punto
export function paradas(puntos) {
  const salida = [];
  let i = 0;
  while (i < puntos.length) {
    let j = i;
    while (j + 1 < puntos.length && metros(puntos[i], puntos[j + 1]) <= RADIO_PARADA) j++;
    if (seFue(puntos, j) - puntos[i].cuando >= PARADA_MIN_MS) {
      const grupo = puntos.slice(i, j + 1);
      salida.push({
        lat: grupo.reduce((s, x) => s + x.lat, 0) / grupo.length,
        lng: grupo.reduce((s, x) => s + x.lng, 0) / grupo.length,
        desde: puntos[i].cuando, hasta: seFue(puntos, j), i, j,
      });
      i = j + 1;
    } else i++;
  }
  return salida;
}

const km = (puntos, desde = 0, hasta = puntos.length - 1) => {
  let m = 0;
  for (let k = desde + 1; k <= hasta; k++) m += metros(puntos[k - 1], puntos[k]);
  return Math.round(m / 100) / 10;
};
const minutos = (a, b) => Math.round((b - a) / 60000);

// Arma el recorrido de un chofer en un día a partir de sus puntos y sus colectas
export function armarRecorrido(puntosCrudos, colectas, base) {
  const pts = limpiar(puntosCrudos);
  if (pts.length < 2) return { puntos: pts.length, viajes: [], ida: null, totales: {}, colectas_sin_ubicacion: 0 };
  const cerca = (pt) => !!base && metros(pt, base) <= RADIO_BASE;
  const enBase = cerca;

  // En la base = cerca del depósito al menos BASE_MIN_MS seguidos
  const adentro = pts.map(cerca);
  for (let k = 0; k < pts.length;) {
    if (!adentro[k]) { k++; continue; }
    let j = k;
    while (j + 1 < pts.length && adentro[j + 1]) j++;
    if (seFue(pts, j) - pts[k].cuando < BASE_MIN_MS) for (let x = k; x <= j; x++) adentro[x] = false;
    k = j + 1;
  }

  // Cortes: cada tramo continuo fuera de la base es un viaje; incluye el último punto en la
  // base antes de salir y el primero al volver, para que los km cuenten desde la puerta.
  const tramos = [];
  let ini = null;
  for (let k = 0; k < pts.length; k++) {
    const fuera = !adentro[k];
    if (fuera && ini === null) ini = k;
    if (!fuera && ini !== null) { tramos.push({ a: Math.max(ini - 1, 0), b: k, vuelve: true, sale_de_base: ini > 0 }); ini = null; }
  }
  if (ini !== null) tramos.push({ a: Math.max(ini - 1, 0), b: pts.length - 1, vuelve: false, sale_de_base: ini > 0 });

  const conUbicacion = colectas.filter((c) => Number.isFinite(c.lat) && Number.isFinite(c.lng));
  const usadas = new Set();
  const viajes = tramos.map((t) => {
    const tramo = pts.slice(t.a, t.b + 1);
    const visitas = [];
    for (const par of paradas(tramo)) {
      if (enBase(par)) continue;
      let mejor = null, dMejor = Infinity;
      for (const c of conUbicacion) {
        const d = metros(par, c);
        if (d <= RADIO_COLECTA && d < dMejor) { mejor = c; dMejor = d; }
      }
      visitas.push({
        llegada: hhmm(par.desde), salida: hhmm(par.hasta), espera_min: minutos(par.desde, par.hasta),
        lat: Math.round(par.lat * 1e5) / 1e5, lng: Math.round(par.lng * 1e5) / 1e5,
        colecta_id: mejor ? mejor.id : null, cliente: mejor ? mejor.cliente : '',
        _i: par.i,
      });
      if (mejor) usadas.add(mejor.id);
    }
    return {
      inicio: hhmm(tramo[0].cuando), fin: hhmm(tramo[tramo.length - 1].cuando),
      minutos: minutos(tramo[0].cuando, tramo[tramo.length - 1].cuando), km: km(tramo),
      sale_de_base: t.sale_de_base, vuelve_a_base: t.vuelve,
      paradas: visitas, colectas: visitas.filter((v) => v.colecta_id).length, _tramo: tramo,
    };
  });

  // Tipo de cada viaje
  let ultimaColecta = -1;
  viajes.forEach((v, n) => { if (v.colectas) ultimaColecta = n; });
  viajes.forEach((v, n) => { v.tipo = v.colectas ? 'colecta' : n > ultimaColecta ? 'reparto' : 'otro'; });

  // Ida desde la casa: el primer viaje, si no sale de la base, hasta la primera colecta
  let ida = null;
  const primero = viajes[0];
  if (primero && !primero.sale_de_base && primero.tipo === 'colecta') {
    const hasta = primero.paradas.find((v) => v.colecta_id);
    ida = { desde: primero.inicio, hasta: hasta.llegada, km: km(primero._tramo, 0, hasta._i), minutos: minutos(primero._tramo[0].cuando, primero._tramo[hasta._i].cuando) };
  }

  const totales = {};
  for (const v of viajes) {
    const t = totales[v.tipo] || (totales[v.tipo] = { viajes: 0, km: 0, minutos: 0 });
    t.viajes++; t.km = Math.round((t.km + v.km) * 10) / 10; t.minutos += v.minutos;
  }
  // El costo de la colecta no lleva la ida desde la casa
  if (ida && totales.colecta) {
    totales.colecta.km_sin_ida = Math.round((totales.colecta.km - ida.km) * 10) / 10;
    totales.colecta.minutos_sin_ida = totales.colecta.minutos - ida.minutos;
  }

  for (const v of viajes) { delete v._tramo; v.paradas.forEach((x) => delete x._i); }
  return {
    puntos: pts.length, desde: hhmm(pts[0].cuando), hasta: hhmm(pts[pts.length - 1].cuando),
    viajes, ida, totales,
    colectas_sin_ubicacion: colectas.length - conUbicacion.length,
    colectas_sin_visita: conUbicacion.filter((c) => !usadas.has(c.id)).map((c) => ({ id: c.id, cliente: c.cliente })),
  };
}

export async function recorrido(db, env, choferId, fecha) {
  const id = idValido(choferId);
  if (!id) return err('Chofer no encontrado');
  const dia = String(fecha || hoyAR());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) return err('Fecha inválida');
  const desde = Date.parse(dia + 'T00:00:00-03:00');
  const { results: puntos } = await db.prepare(
    'SELECT cuando, lat, lng, precision FROM gps_puntos WHERE chofer_id = ? AND cuando >= ? AND cuando < ? ORDER BY cuando'
  ).bind(id, desde, desde + 24 * 3600000).all();
  // Ubicación de cada colecta: la de su punto de colecta
  const { results: colectas } = await db.prepare(
    `SELECT c.id, c.cliente, p.lat, p.lng
     FROM col_colectas c LEFT JOIN col_puntos p ON p.id = c.punto_id
     WHERE c.fecha = ? AND c.chofer_id = ?`
  ).bind(dia, id).all();
  const chofer = await db.prepare('SELECT nombre FROM col_choferes WHERE id = ?').bind(id).first();
  const ultimo = await db.prepare('SELECT cuando, bateria FROM gps_puntos WHERE chofer_id = ? ORDER BY cuando DESC LIMIT 1').bind(id).first();
  return ok({
    fecha: dia, chofer_id: id, chofer: chofer ? chofer.nombre : '',
    ultimo_punto: ultimo ? ultimo.cuando : null, bateria: ultimo ? ultimo.bateria : null,
    ...armarRecorrido(puntos, colectas, deposito(env)),
  });
}
