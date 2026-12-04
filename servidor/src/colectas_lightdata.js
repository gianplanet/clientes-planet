// Colectas: completar solo desde el Informe de Colecta de Lightdata.
//
//   Retiró     = la primera "fecha de colecta" de los paquetes de la tanda
//   Último paq. = la última (lo que tardó el chofer en el cliente)
//   Paquetes   = cuántos paquetes tiene la tanda
//   En la base = cuándo se puso "En planta" un paquete de la tanda (historial)
//   Chofer     = quién lo retiró (historial), si la colecta no tenía chofer
//
// Un cliente puede tener varias colectas en el día (Auto Click): los paquetes
// se separan en grupos cuando entre uno y otro pasan más de 20 minutos, y cada
// tanda va a la colecta de horario más cercano. Ojo: a veces Lightdata vuelve a
// marcar más tarde paquetes que ya se habían retirado (Flinker: retirados 11:13,
// "fecha de colecta" 14:52). Por eso, de cada tanda que no es la primera se mira
// el historial de un paquete: si el "Retirado" cae en una tanda anterior, se suma
// a esa; si no, es otra colecta, con la hora real del Retirado.
//
// Logísticas externas: cuando se les pasan paquetes, Lightdata los marca
// "Retirado" por ellas. Mensajeria JM (externa = 1): los llevamos nosotros, es un
// viaje que se paga como colecta → esos paquetes se suman en la colecta de JM del
// día (una por pasada), no en la del cliente. Punto Alas (externa = 2): vienen a
// buscarlos → no es colecta, se ignora. En ningún caso cambian el chofer. Lo que alguien cargó a mano no
// se pisa: solo se completa lo vacío o lo que antes vino de Lightdata (auto = 1).
//
// Los Workers tienen un tope de pedidos a otros sitios por llamada: el trabajo
// va en pasos (clientes de a POR_PASO, después "En planta" de a POR_PASO) y el
// portal pide el siguiente hasta que vuelve listo: true.

import { ok, err } from './http.js';
import { hora } from './colectas.js';

// Clientes por paso (cada uno es un pedido a Lightdata, van de a varios a la vez)
export const POR_PASO = 8;
// Historiales por paso ("En planta" y quién retiró)
export const POR_PASO_PLANTA = 20;
const GRUPO_MIN = 20;          // paquetes marcados con más de 20 min de diferencia: se revisa si es otra colecta
const MISMA_COLECTA_MIN = 30;  // "Retirado" a menos de 30 min de otra tanda = la misma colecta

export const normalizar = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const minutos = (h) => { const m = /^(\d\d):(\d\d)$/.exec(h || ''); return m ? +m[1] * 60 + +m[2] : null; };
// "30/11/2026 14:23" → { fecha: "2026-11-30", hora: "14:23" }
function fechaHora(s) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})/.exec(String(s || '').trim());
  if (!m) return null;
  return { fecha: `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`, hora: hora(`${m[4]}:${m[5]}`) };
}

// Paquetes de un cliente en el día → tandas [{ retiro, ultimo, paquetes, did }]
export function tandas(paquetes, fecha) {
  const lista = paquetes.map((p) => ({ ...p, fh: fechaHora(p.fecha_colecta) }))
    .filter((p) => p.fh && p.fh.fecha === fecha)
    .sort((a, b) => minutos(a.fh.hora) - minutos(b.fh.hora));
  const out = [];
  let ultima = null;
  for (const p of lista) {
    const m = minutos(p.fh.hora);
    if (!out.length || m - ultima > GRUPO_MIN) out.push({ retiro: p.fh.hora, ultimo: p.fh.hora, paquetes: 0, did: p.did });
    out[out.length - 1].paquetes++;
    out[out.length - 1].ultimo = p.fh.hora;
    ultima = m;
  }
  return out;
}

// Junta las tandas que en realidad son paquetes de una colecta anterior y aparta
// las de logísticas externas. hist[i] = historial de un paquete de ts[i];
// tipoExterna(quien) → 0 (chofer), 1 (la llevamos: JM) o 2 (vienen a buscar).
// Devuelve las tandas del cliente; las de JM quedan en .externas.
export function unirTandas(ts, hist, fecha, tipoExterna = () => 0) {
  const out = [];
  out.externas = [];
  ts.forEach((t, i) => {
    const r = (hist[i] || []).map((h) => ({ ...h, fh: fechaHora(h.fecha) })).find((h) => h.estado === 0 && h.fh && h.fh.fecha === fecha);
    const tipo = r ? tipoExterna(r.quien) : 0;
    if (tipo === 2) return;
    if (tipo === 1) { out.externas.push({ ...t, retiro: r.fh.hora, quien: r.quien }); return; }
    const retiro = r ? r.fh.hora : t.retiro;
    const previa = out.find((o) => Math.abs(minutos(o.retiro) - minutos(retiro)) <= MISMA_COLECTA_MIN);
    if (previa) {
      previa.paquetes += t.paquetes;
      // Si es la misma colecta en dos tandas (no un re-marcado), el último paquete es el de la segunda
      if (retiro === t.retiro && t.ultimo && minutos(t.ultimo) > minutos(previa.ultimo)) previa.ultimo = t.ultimo;
    } else out.push({ ...t, retiro, ultimo: retiro === t.retiro ? t.ultimo : retiro });
  });
  out.sort((a, b) => minutos(a.retiro) - minutos(b.retiro));
  return out;
}

// Varios clientes de Lightdata en el mismo lugar: las tandas a menos de MISMA_COLECTA_MIN
// entre sí son la misma pasada del chofer → una colecta, con los paquetes sumados y el
// detalle por cliente ("Cliente A 12 · Cliente B 5"). Con un solo cliente no cambia nada.
export function juntarClientes(porCliente) {
  if (porCliente.length === 1) return porCliente[0].tandas;
  const todas = porCliente.flatMap(({ cliente, tandas: ts }) => ts.map((t) => ({ ...t, cliente })))
    .sort((a, b) => minutos(a.retiro) - minutos(b.retiro));
  const out = [];
  for (const t of todas) {
    const previa = out.find((o) => Math.abs(minutos(o.retiro) - minutos(t.retiro)) <= MISMA_COLECTA_MIN);
    if (previa) {
      previa.paquetes += t.paquetes;
      if (minutos(t.ultimo) > minutos(previa.ultimo)) previa.ultimo = t.ultimo;
      previa.porCliente[t.cliente] = (previa.porCliente[t.cliente] || 0) + t.paquetes;
    } else out.push({ retiro: t.retiro, ultimo: t.ultimo, paquetes: t.paquetes, did: t.did, porCliente: { [t.cliente]: t.paquetes } });
  }
  return out.map(({ porCliente: pc, ...t }) => ({ ...t, detalle: Object.entries(pc).map(([c, n]) => `${c} ${n}`).join(' · ') }));
}

// quien → tipo de logística externa (0 si es un chofer o no se conoce)
async function externas(db) {
  const { results } = await db.prepare('SELECT nombre, lightdata_nombre, externa FROM col_choferes WHERE externa > 0').all();
  const m = new Map();
  for (const c of results) for (const n of [c.nombre, c.lightdata_nombre]) if (normalizar(n)) m.set(normalizar(n), Number(c.externa));
  return (quien) => m.get(normalizar(quien)) || 0;
}

// Nombres de Lightdata de un punto: puede tener varios separados por coma, cuando en
// el mismo lugar retiramos de varios clientes (ej. Working Depot)
export const nombresLightdata = (p) => String(p.lightdata_nombre || '').split(',').map((n) => n.trim()).filter(Boolean);

// Puntos de colecta por nombre (el de Colectas o alguno de los de Lightdata). Si no está
// con el mismo nombre, uno que lo contenga ("Sarkarino Shop" ↔ "Sarkarino"); con nombres
// cortos no, que "MMS" está adentro de muchos.
function buscadorDePuntos(puntos) {
  const porNombre = {};
  for (const p of puntos) {
    for (const n of new Set([...nombresLightdata(p).map(normalizar), normalizar(p.cliente)])) {
      if (n) (porNombre[n] = porNombre[n] || []).push(p);
    }
  }
  const nombres = Object.keys(porNombre);
  return (nombre) => {
    const n = normalizar(nombre);
    if (porNombre[n]) return porNombre[n];
    if (n.length < 5) return null;
    const parecidos = nombres.filter((x) => x.length >= 5 && (x.includes(n) || n.includes(x)));
    return parecidos.length === 1 ? porNombre[parecidos[0]] : null;
  };
}

// La colecta de horario más cercano (sin horario cuenta como lejos)
function masCercana(libres, hora) {
  let mejor = null, dist = Infinity;
  for (const c of libres) {
    const d = minutos(c.horario) === null ? 999 : Math.abs(minutos(c.horario) - minutos(hora));
    if (d < dist) { mejor = c; dist = d; }
  }
  return mejor;
}

function registrar(db, id, campo, antes, despues, ahora) {
  return db.prepare('INSERT INTO col_cambios (colecta_id, campo, antes, despues, usuario, cuando) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(id, campo, antes == null ? null : String(antes), despues == null ? null : String(despues), 'lightdata', ahora);
}
function actualizar(db, c, cambios, ahora) {
  const campos = Object.keys(cambios).filter((k) => String(cambios[k] ?? '') !== String(c[k] ?? ''));
  if (!campos.length) return [];
  return [
    db.prepare(`UPDATE col_colectas SET ${campos.map((k) => k + ' = ?').join(', ')}, actualizado_por = 'lightdata', actualizado_en = ? WHERE id = ?`)
      .bind(...campos.map((k) => cambios[k]), ahora, c.id),
    ...campos.filter((k) => ['estado', 'retiro', 'llegada', 'paquetes', 'chofer'].includes(k))
      .map((k) => registrar(db, c.id, k, c[k], cambios[k], ahora)),
  ];
}

// Paso "clientes": reparte las tandas de cada cliente en sus colectas del día
async function pasoClientes(db, ld, fecha, desde, armarFila) {
  const deLightdata = await ld.clientes(fecha);
  const { results: puntos } = await db.prepare('SELECT * FROM col_puntos ORDER BY activo DESC, id').all();
  const buscar = buscadorDePuntos(puntos);
  for (const c of deLightdata) c.puntos = buscar(c.cliente);
  const sinVincular = deLightdata.filter((c) => !c.puntos).map((c) => `${c.cliente.trim()} (${c.paquetes})`);
  const vinculados = deLightdata.filter((c) => c.puntos);
  // Los clientes de Lightdata que van al mismo lugar (mismos puntos) se procesan juntos:
  // sus paquetes del mismo momento son una sola colecta
  const porLugar = new Map();
  for (const c of vinculados) {
    const clave = c.puntos.map((p) => p.id).sort((a, b) => a - b).join(',');
    if (!porLugar.has(clave)) porLugar.set(clave, { puntos: c.puntos, clientes: [] });
    porLugar.get(clave).clientes.push(c);
  }
  const lugares = [...porLugar.values()];
  const deEstePaso = lugares.slice(desde, desde + POR_PASO);
  const tanda = deEstePaso.flatMap((l) => l.clientes);
  const ahora = Date.now();
  let actualizadas = 0, nuevas = 0;
  // Los paquetes de los clientes del paso, pedidos todos a la vez, y después
  // el historial de un paquete de cada tanda
  const esExterna = await externas(db);
  // Las tandas que alguien quitó a mano ese día no se vuelven a cargar
  const { results: descartadas } = await db.prepare("SELECT antes FROM col_cambios WHERE campo = 'ld_descartada' AND despues = ?").bind(fecha).all();
  const quitadas = new Set(descartadas.map((d) => String(d.antes)));
  const crudas = await Promise.all(tanda.map(async (cli) => {
    const ts = tandas(await ld.paquetes(cli.idCliente, fecha), fecha);
    const hist = await Promise.all(ts.map((t) => ld.historial(t.did)));
    return unirTandas(ts, hist, fecha, esExterna);
  }));

  // Lo que se llevó a JM se anota aparte; se suma al final (paso "externas")
  await db.batch(tanda.flatMap((cli, i) => [
    db.prepare('DELETE FROM col_ld_externas WHERE fecha = ? AND id_cliente = ?').bind(fecha, cli.idCliente),
    ...crudas[i].externas.map((t) => db.prepare('INSERT OR REPLACE INTO col_ld_externas (fecha, id_cliente, did, quien, retiro, paquetes) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(fecha, cli.idCliente, t.did, t.quien, t.retiro, t.paquetes)),
  ]));

  const deCliente = new Map(tanda.map((cli, i) => [cli, crudas[i]]));
  for (const lugar of deEstePaso) {
    const ps = lugar.puntos;
    const ts = juntarClientes(lugar.clientes.map((cli) => ({ cliente: cli.cliente.trim(), tandas: deCliente.get(cli) })))
      .filter((t) => !quitadas.has(String(t.did)));
    if (!ts.length) continue;
    const ids = ps.map((p) => p.id);
    const { results: colectas } = await db.prepare(
      `SELECT * FROM col_colectas WHERE fecha = ? AND punto_id IN (${ids.map(() => '?').join(',')}) ORDER BY horario = '', horario, id`
    ).bind(fecha, ...ids).all();
    const libres = [...colectas];
    const ops = [];
    for (const t of ts) {
      // La colecta de horario más cercano a la hora de retiro
      let mejor = masCercana(libres, t.retiro);
      if (mejor) libres.splice(libres.indexOf(mejor), 1);
      else {
        // No estaba en la lista del día: se agrega ya completa (un solo paso, no quedan filas a medias)
        const punto = ps.find((p) => p.activo) || ps[0];
        const fila = { ...(await armarFila(punto)), retiro: t.retiro, ultimo_paq: t.ultimo || '', paquetes: t.paquetes, ld_detalle: t.detalle || '', estado: 'retirada', auto: 1, ld_did: t.did };
        const r = await db.prepare(`INSERT INTO col_colectas (${Object.keys(fila).join(', ')}) VALUES (${Object.keys(fila).map(() => '?').join(', ')})`)
          .bind(...Object.values(fila)).run();
        ops.push(registrar(db, r.meta.last_row_id, 'agregada', null, 'desde Lightdata', ahora));
        nuevas++;
        continue;
      }
      const c = mejor, auto = Number(c.auto) === 1;
      const cambios = { ld_did: t.did, ultimo_paq: t.ultimo || '', ld_detalle: t.detalle || '' };
      if (auto || !c.retiro) cambios.retiro = t.retiro;
      if (auto || c.paquetes == null) cambios.paquetes = t.paquetes;
      if (c.estado === 'pendiente' || c.estado === 'no') { cambios.estado = 'retirada'; cambios.motivo = ''; }
      if (auto || (!c.retiro && c.paquetes == null)) cambios.auto = 1;
      const o = actualizar(db, c, cambios, ahora);
      if (o.length) { ops.push(...o); actualizadas++; }
    }
    if (ops.length) await db.batch(ops);
  }
  const siguiente = desde + POR_PASO;
  return { sinVincular, actualizadas, nuevas, clientes: vinculados.length, listoClientes: siguiente >= lugares.length, siguiente };
}

// Paso "externas": lo que se llevó a JM (de todos los clientes) se junta por
// pasada y va a las colectas de ese punto. La hora es la de la entrega en JM.
async function pasoExternas(db, fecha, armarFila) {
  const { results: filas } = await db.prepare('SELECT * FROM col_ld_externas WHERE fecha = ? ORDER BY retiro').bind(fecha).all();
  const { results: puntos } = await db.prepare('SELECT * FROM col_puntos ORDER BY activo DESC, id').all();
  const buscar = buscadorDePuntos(puntos);
  const porQuien = {};
  for (const f of filas) (porQuien[normalizar(f.quien)] = porQuien[normalizar(f.quien)] || { nombre: f.quien.replace(/\s+/g, ' ').trim(), filas: [] }).filas.push(f);
  const sinPunto = [];
  const ahora = Date.now();
  let actualizadas = 0, nuevas = 0;
  for (const { nombre, filas: fs } of Object.values(porQuien)) {
    const ps = buscar(nombre);
    if (!ps) { sinPunto.push(nombre); continue; }
    // Pasadas: entregas a menos de 30 min una de otra son el mismo viaje
    const pasadas = [];
    for (const f of fs) {
      const p = pasadas.find((x) => Math.abs(minutos(x.ultima) - minutos(f.retiro)) <= MISMA_COLECTA_MIN);
      if (p) { p.paquetes += f.paquetes; p.ultima = f.retiro; } else pasadas.push({ hora: f.retiro, ultima: f.retiro, paquetes: f.paquetes });
    }
    const ids = ps.map((p) => p.id);
    const { results: colectas } = await db.prepare(
      `SELECT * FROM col_colectas WHERE fecha = ? AND punto_id IN (${ids.map(() => '?').join(',')}) ORDER BY horario = '', horario, id`
    ).bind(fecha, ...ids).all();
    // Primero las que ya trajo Lightdata (en el orden de antes), después las demás
    const libres = [...colectas.filter((c) => Number(c.auto) === 1), ...colectas.filter((c) => Number(c.auto) !== 1)];
    const ops = [];
    for (const p of pasadas) {
      const c = libres.shift();
      const datos = { retiro: p.hora, llegada: p.hora, paquetes: p.paquetes, estado: 'hecha', motivo: '' };
      if (!c) {
        const punto = ps.find((x) => x.activo) || ps[0];
        const fila = { ...(await armarFila(punto)), ...datos, auto: 1 };
        const r = await db.prepare(`INSERT INTO col_colectas (${Object.keys(fila).join(', ')}) VALUES (${Object.keys(fila).map(() => '?').join(', ')})`)
          .bind(...Object.values(fila)).run();
        ops.push(registrar(db, r.meta.last_row_id, 'agregada', null, 'desde Lightdata', ahora));
        nuevas++;
        continue;
      }
      const auto = Number(c.auto) === 1;
      const cambios = { estado: 'hecha', motivo: '' };
      if (auto || !c.retiro) cambios.retiro = datos.retiro;
      if (auto || !c.llegada) cambios.llegada = datos.llegada;
      if (auto || c.paquetes == null) cambios.paquetes = datos.paquetes;
      if (auto || (!c.retiro && c.paquetes == null)) cambios.auto = 1;
      const o = actualizar(db, c, cambios, ahora);
      if (o.length) { ops.push(...o); actualizadas++; }
    }
    if (ops.length) await db.batch(ops);
  }
  return { actualizadas, nuevas, sinPunto };
}

// Paso "planta": del historial de un paquete de cada colecta, cuándo se puso
// En planta y quién la retiró. Va por id, de a POR_PASO.
async function pasoPlanta(db, ld, fecha, desdeId) {
  const { results: colectas } = await db.prepare(
    "SELECT * FROM col_colectas WHERE fecha = ? AND id > ? AND ld_did IS NOT NULL ORDER BY id LIMIT ?"
  ).bind(fecha, desdeId, POR_PASO_PLANTA).all();
  const { results: choferes } = await db.prepare('SELECT * FROM col_choferes').all();
  const chPorNombre = {};
  for (const c of choferes) for (const n of [c.lightdata_nombre, c.nombre]) if (normalizar(n)) chPorNombre[normalizar(n)] ??= c;
  const esExterna = await externas(db);
  const ahora = Date.now();
  let actualizadas = 0;
  const historiales = await Promise.all(colectas.map((c) => ld.historial(c.ld_did)));
  for (const [i, c] of colectas.entries()) {
    const hist = historiales[i];
    const conFecha = hist.map((h) => ({ ...h, fh: fechaHora(h.fecha) })).filter((h) => h.fh && h.fh.fecha === fecha);
    // El Retirado de una logística externa no cuenta: el de verdad es el del chofer
    const retiro = conFecha.find((h) => h.estado === 0 && !esExterna(h.quien));
    const planta = conFecha.find((h) => h.estado === 1 && (!retiro || minutos(h.fh.hora) >= minutos(retiro.fh.hora)));
    const cambios = {};
    const auto = Number(c.auto) === 1;
    if (retiro && auto && retiro.fh.hora !== c.retiro) cambios.retiro = retiro.fh.hora;
    if (retiro && retiro.quien) {
      cambios.ld_chofer = retiro.quien.replace(/\s+/g, ' ').trim();
      // El chofer lo manda Lightdata (quien escaneó el retiro), si se lo reconoce
      const ch = chPorNombre[normalizar(retiro.quien)];
      if (ch && !Number(ch.externa) && ch.id !== c.chofer_id) {
        cambios.chofer_id = ch.id; cambios.chofer = ch.nombre; cambios.vehiculo = ch.vehiculo;
        if (!Number(c.costo_manual)) {
          const punto = c.punto_id ? await db.prepare('SELECT costo FROM col_puntos WHERE id = ?').bind(c.punto_id).first() : null;
          cambios.costo = Number(ch.cobra_colecta) === 1 ? Number(punto && punto.costo) || 0 : 0;
        }
      }
    }
    if (planta && (auto || !c.llegada)) {
      cambios.llegada = planta.fh.hora;
      if (c.estado !== 'no') cambios.estado = 'hecha';
    }
    const ops = actualizar(db, c, cambios, ahora);
    if (ops.length) { await db.batch(ops); actualizadas++; }
  }
  const ultimo = colectas.length ? colectas[colectas.length - 1].id : desdeId;
  return { actualizadas, listo: colectas.length < POR_PASO_PLANTA, siguiente: ultimo };
}

// Una llamada del portal: { fecha, paso: 'clientes' | 'externas' | 'planta', desde }
export async function traerDeLightdata(db, ld, p, armarFila) {
  const fecha = String(p.fecha || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return err('Fecha inválida');
  const desde = Math.max(0, Number(p.desde) || 0);
  try {
    if (p.paso !== 'planta' && p.paso !== 'externas') {
      const r = await pasoClientes(db, ld, fecha, desde, armarFila);
      return ok({ ...r, paso: r.listoClientes ? 'externas' : 'clientes', desde: r.listoClientes ? 0 : r.siguiente, listo: false });
    }
    if (p.paso === 'externas') {
      const r = await pasoExternas(db, fecha, armarFila);
      return ok({ ...r, paso: 'planta', desde: 0, listo: false });
    }
    const r = await pasoPlanta(db, ld, fecha, desde);
    if (r.listo) {
      await db.prepare("INSERT INTO col_dias (fecha, armado_por, ld_sync) VALUES (?, 'lightdata', ?) ON CONFLICT(fecha) DO UPDATE SET ld_sync = excluded.ld_sync")
        .bind(fecha, Date.now()).run();
    }
    return ok({ ...r, paso: 'planta', desde: r.siguiente });
  } catch (e) {
    console.error('Colectas desde Lightdata', e);
    return err('No se pudo leer Lightdata en este momento. Probá de nuevo en un rato.');
  }
}
