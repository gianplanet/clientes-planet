// Devoluciones al cliente: se escanea el QR de cada paquete y se arma la lista
// del día con los datos de Lightdata. Solo se consulta Lightdata al escanear
// (1 o 2 pedidos por paquete); un repetido no la consulta.

import { ok, err } from './http.js';
import { ahoraAR, texto, idValido } from './util.js';

const EMPRESA_PLANET = '12';   // el "empresa" de los QR de Lightdata que imprime Planet
const CAMPOS = { idml: 60, cliente: 100, domicilio: 200, localidad: 100, cp: 20, destinatario: 120 };

const hoyAR = () => ahoraAR(true).split('/').reverse().join('-');

// Lo que leyó la cámara o la pistola → { did } | { numero } | { ajeno: true } | null.
//   Directo:        {"local": 1, "did": "900001", "cliente": 284, "empresa": 12}
//   Mercado Libre:  {"id":"40000000001","sender_id":11111111,...}
// Una pistola con el teclado en otro idioma cambia los signos (¨Ñ en vez de ":),
// así que si no es JSON se buscan las palabras y el número que les sigue.
export function leerCodigo(crudo) {
  const s = texto(crudo, 600);
  if (/^\d{1,20}$/.test(s)) return { numero: s };
  let d = null;
  try { d = JSON.parse(s); } catch { /* se lee abajo */ }
  if (!d || typeof d !== 'object') {
    const campo = (nombre) => (s.match(new RegExp('(?:^|[^a-z])' + nombre + '[^a-z0-9]+(\\d+)', 'i')) || [])[1];
    // "sender_id" también termina en "id": se lo saca antes de buscar el "id" del envío
    const envio = s.replace(/sender[^a-z0-9]*id[^a-z0-9]+\d+/i, '');
    d = { did: campo('did'), empresa: campo('empresa'), id: (envio.match(/(?:^|[^a-z])id[^a-z0-9]+(\d+)/i) || [])[1] };
  }
  const soloNumero = (v) => (/^\d{1,20}$/.test(String(v ?? '')) ? String(v) : '');
  if (soloNumero(d.did)) {
    if (d.empresa != null && String(d.empresa) !== EMPRESA_PLANET) return { ajeno: true };
    return { did: soloNumero(d.did) };
  }
  return soloNumero(d.id) ? { numero: soloNumero(d.id) } : null;
}

const claveDe = (leido) => (leido.did ? 'did:' + leido.did : 'num:' + leido.numero);
const leidoDe = (codigo) => (codigo.startsWith('did:') ? { did: codigo.slice(4) } : { numero: codigo.slice(4).split('|')[0] });

// Mercado Libre agrega " (R)" o " (C)" al final de la dirección (residencial / comercial)
const domicilioLimpio = (s) => String(s || '').replace(/\s*\([RC]\)\s*$/, '').replace(/\s+/g, ' ');

const datosDe = (envio, leido) => ({
  did: String(envio.did ?? leido.did ?? ''),
  idml: texto(envio.idml || envio.tracking || leido.numero, CAMPOS.idml),
  cliente: texto(envio.cliente, CAMPOS.cliente),
  domicilio: texto(domicilioLimpio(envio.direccion), CAMPOS.domicilio),
  localidad: texto(envio.localidad || envio.municipio, CAMPOS.localidad),
  cp: texto(envio.cp, CAMPOS.cp),
  destinatario: texto(envio.destinatario, CAMPOS.destinatario),
  estado: texto(envio.estadoTexto, 60),
});

export async function listaDevoluciones(db, p) {
  const fecha = /^\d{4}-\d{2}-\d{2}$/.test(String(p.fecha || '')) ? p.fecha : hoyAR();
  const { results } = await db.prepare('SELECT * FROM devoluciones WHERE fecha = ? ORDER BY id').bind(fecha).all();
  return ok({ fecha, hoy: hoyAR(), filas: results });
}

const filaPorId = (db, id) => db.prepare('SELECT * FROM devoluciones WHERE id = ?').bind(id).first();
const repetido = (fila) => ok({ repetido: true, fila });

// buscar(leido, cliente) → el envío de Lightdata (ver envioParaDevolucion en lightdata.js)
export async function escanearDevolucion(db, me, p, buscar) {
  let leido = leerCodigo(p.codigo);
  // Escrito a mano: hay clientes que numeran con letras
  if (!leido && p.manual && /^[\w./-]{1,40}$/.test(texto(p.codigo, 60))) leido = { numero: texto(p.codigo, 60) };
  if (!leido) return err('No reconozco ese código. Probá de nuevo o escribí el número de la etiqueta.');
  if (leido.ajeno) return err('Ese QR es de otra logística, no de Planet.');

  const fecha = hoyAR(), codigo = claveDe(leido);
  const cliente = texto(p.cliente, 100);
  // Un número corto escrito a mano se repite entre clientes: ahí decide el did, más abajo
  const unico = !!leido.did || /^\d{9,}$/.test(leido.numero);
  if (unico) {
    const ya = await db.prepare('SELECT * FROM devoluciones WHERE fecha = ? AND codigo = ?').bind(fecha, codigo).first();
    if (ya) return repetido(ya);
  }

  const envio = await buscar(leido, cliente);
  if (envio.varios) return ok({ elegir: envio.candidatos });
  if (envio.motivo === 'falta_cliente') return err('Hay muchos envíos con un número parecido. Poné también el cliente.');

  const encontrado = envio.encontrado ? 1 : 0;
  const d = encontrado ? datosDe(envio, leido)
    : { did: leido.did || '', idml: leido.numero || '', cliente, domicilio: '', localidad: '', cp: '', destinatario: '', estado: '' };
  // La clave del día: el did si se conoce; si no, lo leído (con el cliente, si el número es corto)
  const clave = unico ? codigo : d.did ? 'did:' + d.did : codigo + (cliente ? '|' + cliente.toLowerCase() : '');

  const r = await db.prepare(
    `INSERT OR IGNORE INTO devoluciones (fecha, codigo, did, idml, cliente, domicilio, localidad, cp, destinatario, estado, encontrado, usuario, creado)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(fecha, clave, d.did, d.idml, d.cliente, d.domicilio, d.localidad, d.cp, d.destinatario, d.estado, encontrado, me.usuario, Date.now()).run();
  if (!r.meta.changes) {
    return repetido(await db.prepare("SELECT * FROM devoluciones WHERE fecha = ? AND (codigo = ? OR (did <> '' AND did = ?))")
      .bind(fecha, clave, d.did).first());
  }
  // ¿Ya se había cargado otro día? Se agrega igual, pero se avisa
  const antes = await db.prepare(
    "SELECT fecha FROM devoluciones WHERE fecha < ? AND (codigo = ? OR (did <> '' AND did = ?)) ORDER BY fecha DESC LIMIT 1"
  ).bind(fecha, clave, d.did).first();
  return ok({ fila: await filaPorId(db, r.meta.last_row_id), antes: antes ? antes.fecha : '', motivo: encontrado ? '' : envio.motivo || 'no_esta' });
}

// Volver a buscar en Lightdata uno que quedó sin datos
export async function reintentarDevolucion(db, p, buscar) {
  const fila = await filaPorId(db, idValido(p.id) || 0);
  if (!fila) return err('Ese paquete ya no está en la lista');
  const leido = leidoDe(fila.codigo);
  const envio = await buscar(leido, fila.cliente);
  if (envio.varios || envio.motivo === 'falta_cliente') return err('Hay más de un envío con ese número. Completalo a mano o quitalo y cargalo con el cliente.');
  if (!envio.encontrado) {
    return err(envio.motivo === 'lightdata_error' ? 'Lightdata no responde. Probá en un rato.' : 'Lightdata no tiene ese envío. Completalo a mano.');
  }
  const d = datosDe(envio, leido);
  const r = await db.prepare(
    `UPDATE OR IGNORE devoluciones SET did = ?, idml = ?, cliente = ?, domicilio = ?, localidad = ?, cp = ?, destinatario = ?, estado = ?, encontrado = 1 WHERE id = ?`
  ).bind(d.did, d.idml, d.cliente, d.domicilio, d.localidad, d.cp, d.destinatario, d.estado, fila.id).run();
  if (!r.meta.changes) return err('Ese paquete ya está en la lista con otro código. Quitá uno de los dos.');
  return ok({ fila: await filaPorId(db, fila.id) });
}

// Corregir o completar a mano
export async function guardarDevolucion(db, p) {
  const id = idValido(p.id);
  const cols = Object.keys(CAMPOS).filter((k) => p[k] !== undefined);   // nombres fijos, no vienen del usuario
  if (!id || !cols.length) return err('Faltan datos');
  const r = await db.prepare(`UPDATE devoluciones SET ${cols.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`)
    .bind(...cols.map((k) => texto(p[k], CAMPOS[k])), id).run();
  if (!r.meta.changes) return err('Ese paquete ya no está en la lista');
  return ok({ fila: await filaPorId(db, id) });
}

export async function quitarDevolucion(db, p) {
  await db.prepare('DELETE FROM devoluciones WHERE id = ?').bind(idValido(p.id) || 0).run();
  return ok();
}
