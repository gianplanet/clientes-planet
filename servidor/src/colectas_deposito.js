// Colectas · Depósito: cuánto tardan en descargar.
//
// El encargado de colectas toca "Entró" cuando un chofer llega al depósito con
// sus colectas y "Salió" cuando se va. Al entrar, sus colectas retiradas del día
// pasan a "En el depósito" con esa hora (como "Llegó al depósito" en el Día).
// La tele del depósito muestra lo mismo, en vivo, con un link de solo lectura.
//
// Ubicación para "llega en ~N min": la última de col_ubicaciones (app de choferes o
// portal abierto). No se consulta Lightdata desde acá: la tele pide datos seguido.

import { ok, err } from './http.js';
import { idValido } from './util.js';
import { hoyAR, guardarColecta } from './colectas.js';

const horaAR = (ms) => new Date(ms - 3 * 3600000).toISOString().slice(11, 16);

// Colectas de hoy que el chofer trae (retiradas, todavía no en el depósito)
async function loQueTrae(db, fecha, choferId) {
  const { results } = await db.prepare(
    "SELECT * FROM col_colectas WHERE fecha = ? AND chofer_id = ? AND estado = 'retirada' ORDER BY retiro"
  ).bind(fecha, choferId).all();
  return results;
}

// Todo lo de hoy: quién llega, quién descarga, quién salió y los números del día
export async function depositoDia(db, env) {
  const fecha = hoyAR();
  const [{ results: retiradas }, { results: descargas }, { results: choferes }, { results: ubic }, hechas] = await Promise.all([
    db.prepare("SELECT chofer_id, cliente, paquetes, retiro FROM col_colectas WHERE fecha = ? AND estado = 'retirada' AND chofer_id IS NOT NULL ORDER BY retiro").bind(fecha).all(),
    db.prepare('SELECT * FROM col_descargas WHERE fecha = ? ORDER BY entro').bind(fecha).all(),
    db.prepare('SELECT id, nombre, externa FROM col_choferes').all(),
    db.prepare('SELECT chofer_id, lat, lng, origen, cuando FROM col_ubicaciones').all(),
    db.prepare("SELECT COALESCE(SUM(paquetes), 0) AS n FROM col_colectas WHERE fecha = ? AND estado = 'hecha'").bind(fecha).first(),
  ]);
  const ch = Object.fromEntries(choferes.map((c) => [c.id, c]));
  const pos = Object.fromEntries(ubic.map((u) => [u.chofer_id, u]));
  const adentro = new Set(descargas.filter((d) => !d.salio).map((d) => d.chofer_id));
  const nombre = (id) => (ch[id] || {}).nombre || '¿?';

  const porChofer = {};
  for (const c of retiradas) {
    if (!ch[c.chofer_id] || Number(ch[c.chofer_id].externa) || adentro.has(c.chofer_id)) continue;
    const t = porChofer[c.chofer_id] || (porChofer[c.chofer_id] = { chofer_id: c.chofer_id, chofer: nombre(c.chofer_id), paquetes: 0, clientes: [], desde: c.retiro });
    t.paquetes += c.paquetes || 0;
    if (!t.clientes.includes(c.cliente)) t.clientes.push(c.cliente);
  }
  // La ubicación solo si es de hoy y posterior a que retiró (si no, no dice dónde está ahora)
  const llegando = Object.values(porChofer).map((t) => {
    const u = pos[t.chofer_id];
    const sirve = u && hoyAR(u.cuando) === fecha && horaAR(u.cuando) >= (t.desde || '00:00');
    return { ...t, lat: sirve ? u.lat : null, lng: sirve ? u.lng : null, ubic_cuando: sirve ? u.cuando : null };
  });

  const fmt = (d) => ({ id: d.id, chofer_id: d.chofer_id, chofer: nombre(d.chofer_id), entro: d.entro, salio: d.salio, paquetes: d.paquetes, clientes: d.clientes });
  const salieron = descargas.filter((d) => d.salio).map(fmt).reverse();
  const minutos = salieron.map((d) => (d.salio - d.entro) / 60000);
  return ok({
    fecha, ahora: Date.now(), deposito: (env && env.DEPOSITO) || '',
    llegando, descargando: descargas.filter((d) => !d.salio).map(fmt), salieron,
    resumen: {
      salieron: salieron.length,
      promedio: minutos.length ? Math.round(minutos.reduce((a, b) => a + b, 0) / minutos.length) : null,
      maxima: minutos.length ? Math.round(Math.max(...minutos)) : null,
      paquetes: hechas ? hechas.n : 0,
    },
  });
}

// "Entró": empieza la descarga y sus colectas retiradas pasan a "En el depósito"
export async function marcarEntro(db, me, p) {
  const choferId = idValido(p.chofer_id);
  const chofer = choferId && await db.prepare('SELECT * FROM col_choferes WHERE id = ?').bind(choferId).first();
  if (!chofer) return err('Chofer no encontrado');
  const fecha = hoyAR();
  if (await db.prepare('SELECT 1 FROM col_descargas WHERE fecha = ? AND chofer_id = ? AND salio IS NULL').bind(fecha, choferId).first())
    return err(`${chofer.nombre} ya está descargando`);
  const trae = await loQueTrae(db, fecha, choferId);
  const ahora = Date.now();
  const clientes = [...new Set(trae.map((c) => c.cliente))].join(', ');
  const paquetes = trae.some((c) => c.paquetes != null) ? trae.reduce((a, c) => a + (c.paquetes || 0), 0) : null;
  const r = await db.prepare('INSERT INTO col_descargas (fecha, chofer_id, entro, paquetes, clientes, entro_por) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(fecha, choferId, ahora, paquetes, clientes, me.usuario).run();
  for (const c of trae) await guardarColecta(db, me, { id: c.id, estado: 'hecha', llegada: horaAR(ahora) });
  return ok({ id: r.meta.last_row_id, colectas: trae.length });
}

// "Salió": termina la descarga
export async function marcarSalio(db, me, p) {
  const id = idValido(p.id);
  const d = id && await db.prepare('SELECT * FROM col_descargas WHERE id = ?').bind(id).first();
  if (!d) return err('Descarga no encontrada');
  if (d.salio) return err('Ya estaba marcado que salió');
  await db.prepare('UPDATE col_descargas SET salio = ?, salio_por = ? WHERE id = ?').bind(Date.now(), me.usuario, id).run();
  return ok();
}

// Para corregir un "Entró" tocado por error (solo mientras sigue descargando).
// Las colectas quedan en el depósito: si no correspondía, se corrigen desde el Día.
export async function borrarDescarga(db, p) {
  const id = idValido(p.id);
  const r = id && await db.prepare('DELETE FROM col_descargas WHERE id = ? AND salio IS NULL').bind(id).run();
  if (!r || !r.meta.changes) return err('Solo se puede borrar una descarga que sigue abierta');
  return ok();
}

// ── LINK DE LA TELE ──
const nuevaClave = () => [...crypto.getRandomValues(new Uint8Array(18))].map((b) => b.toString(16).padStart(2, '0')).join('');

export async function claveTele(db, p) {
  let fila = await db.prepare('SELECT clave FROM col_tele WHERE id = 1').first();
  if (!fila || p.nueva) {
    const clave = nuevaClave();
    await db.prepare('INSERT INTO col_tele (id, clave, creado) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET clave = excluded.clave, creado = excluded.creado')
      .bind(clave, Date.now()).run();
    fila = { clave };
  }
  return ok({ clave: fila.clave });
}

// Lo que pide la tele: sin sesión, con la clave del link
export async function datosTele(db, env, p) {
  const fila = await db.prepare('SELECT clave FROM col_tele WHERE id = 1').first();
  if (!fila || !p.t || String(p.t) !== fila.clave) return err('Link de la tele vencido: pedí uno nuevo en Colectas → Depósito');
  return depositoDia(db, env);
}
