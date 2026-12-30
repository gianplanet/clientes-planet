// Ficha única de clientes (módulo Comercial). Lo que se carga acá llega solo a
// las demás áreas: el nombre a Consultas y Usuarios, y los lugares a Colectas.
// Nunca devuelve costos ni choferes: eso es de Operaciones.

import { ok, err } from './http.js';
import { ahoraAR, texto, idValido, esVerdadero } from './util.js';
import { hora, dias, hoyAR, ajustarDiasArmados } from './colectas.js';
import { normalizar, nombresLightdata } from './colectas_lightdata.js';

export const LLEGADAS = ['colecta', 'sin', 'moovex', 'externa'];
// Opciones que ya no están: las puede mandar una pantalla abierta desde antes del cambio
const LLEGADA_VIEJA = { traen: 'sin', working: 'colecta' };
const ESTADOS = ['activo', 'inactivo'];
const MAX_CONTACTOS = 10, MAX_LUGARES = 20;
const lista = (v) => (Array.isArray(v) ? v : []);
const unEspacio = (v, max) => texto(v, max).replace(/\s+/g, ' ');

export async function fichas(db) {
  const [cl, co, cp, pu] = await db.batch([
    db.prepare('SELECT id, nombre, estado, llegada, corte, cuit, contrareembolso, direccion, notas, fecha_alta, actualizado_por, actualizado_en FROM clientes'),
    db.prepare('SELECT id, cliente_id, nombre, telefono, email, para FROM cliente_contactos ORDER BY id'),
    db.prepare('SELECT cliente_id, punto_id FROM cliente_puntos'),
    db.prepare('SELECT id, cliente, direccion, localidad, horario, dias, activo, chofer_id IS NOT NULL AS con_chofer FROM col_puntos'),
  ]);
  const porId = new Map(cl.results.map((c) => [c.id, { ...c, contactos: [], puntos: [] }]));
  for (const { cliente_id, ...c } of co.results) porId.get(cliente_id)?.contactos.push(c);
  for (const { cliente_id, punto_id } of cp.results) porId.get(cliente_id)?.puntos.push(punto_id);
  return ok({ fichas: [...porId.values()], puntos: pu.results });
}

// ¿Hay otro cliente que se llame igual? (sin mirar mayúsculas, acentos, espacios ni signos)
async function nombreRepetido(db, nombre, id) {
  const { results } = await db.prepare('SELECT id, nombre FROM clientes').all();
  return results.find((c) => c.id !== id && normalizar(c.nombre) === normalizar(nombre));
}

export async function guardarFicha(db, me, p) {
  const id = idValido(p.id);
  const antes = id ? await db.prepare('SELECT * FROM clientes WHERE id = ?').bind(id).first() : null;
  if (id && !antes) return err('Cliente no encontrado');
  const llegada = LLEGADA_VIEJA[p.llegada] || p.llegada;
  const c = {
    nombre: unEspacio(p.nombre, 80),
    estado: ESTADOS.includes(p.estado) ? p.estado : 'activo',
    llegada: LLEGADAS.includes(llegada) ? llegada : '',
    corte: texto(p.corte, 40),
    cuit: texto(p.cuit, 20),
    contrareembolso: esVerdadero(p.contrareembolso) ? 1 : 0,
    notas: texto(p.notas, 1000),
    actualizado_por: me.usuario,
    actualizado_en: Date.now(),
  };
  if (!normalizar(c.nombre)) return err('Falta el nombre del cliente');
  // La coma separa nombres en los puntos de Colectas
  if (c.nombre.includes(',')) return err('El nombre no puede llevar comas');
  const otro = await nombreRepetido(db, c.nombre, id);
  if (otro) return err(`Ya existe un cliente con ese nombre: ${otro.nombre}`);

  // Contrareembolso: la primera vez que se tilda queda fija la clave de sus cobros. Si después
  // cambia de nombre, el anterior se sigue buscando en Lightdata
  if (c.contrareembolso && !antes?.cobro_clave) {
    const usada = await db.prepare('SELECT nombre FROM clientes WHERE lower(cobro_clave) = lower(?)').bind(c.nombre).first();
    if (usada) return err(`Contrareembolso ya usa ese nombre para ${usada.nombre}`);
    c.cobro_clave = c.nombre;
    c.cobro_desde = hoyAR();
  } else if (antes?.cobro_clave && normalizar(antes.nombre) !== normalizar(c.nombre)) {
    c.cobro_nombres = [...new Set([...antes.cobro_nombres.split(','), antes.nombre].map((n) => n.trim()).filter(Boolean))].slice(-3).join(',');
  }

  const contactos = lista(p.contactos).slice(0, MAX_CONTACTOS).map((x) => ({
    nombre: texto(x?.nombre, 100), telefono: texto(x?.telefono, 60), email: texto(x?.email, 150), para: texto(x?.para, 40),
  })).filter((x) => x.nombre || x.telefono || x.email);

  // Lugares de colecta: los ya cargados que se eligieron y los nuevos
  const conColecta = c.llegada === 'colecta';
  const pedidos = conColecta ? [...new Set(lista(p.puntos).map(idValido).filter(Boolean))].slice(0, MAX_LUGARES) : [];
  const nuevos = conColecta ? lista(p.puntos_nuevos).slice(0, MAX_LUGARES).map((x) => ({
    direccion: texto(x?.direccion, 150), localidad: texto(x?.localidad, 80), horario: hora(x?.horario), dias: dias(x?.dias),
  })) : [];
  if (nuevos.some((x) => !x.direccion)) return err('Falta la dirección del lugar de colecta');
  const { results: puntos } = await db.prepare('SELECT * FROM col_puntos').all();
  const punto = new Map(puntos.map((x) => [x.id, x]));
  if (pedidos.some((x) => !punto.has(x))) return err('Punto de colecta no encontrado');

  // El cliente primero: hace falta su id
  const cols = Object.keys(c);
  let idFicha = id;
  if (id) await db.prepare(`UPDATE clientes SET ${cols.map((k) => k + ' = ?').join(', ')} WHERE id = ?`).bind(...cols.map((k) => c[k]), id).run();
  else {
    const r = await db.prepare(`INSERT INTO clientes (${cols.join(', ')}, fecha_alta) VALUES (${cols.map(() => '?').join(', ')}, ?)`)
      .bind(...cols.map((k) => c[k]), ahoraAR(true)).run();
    idFicha = r.meta.last_row_id;
  }

  const { results: vinculos } = await db.prepare('SELECT cliente_id, punto_id FROM cliente_puntos').all();
  const tenia = vinculos.filter((v) => v.cliente_id === idFicha).map((v) => v.punto_id);
  const compartido = (pid) => vinculos.some((v) => v.punto_id === pid && v.cliente_id !== idFicha);
  const ops = [
    db.prepare('DELETE FROM cliente_contactos WHERE cliente_id = ?').bind(idFicha),
    ...contactos.map((x) => db.prepare('INSERT INTO cliente_contactos (cliente_id, nombre, telefono, email, para) VALUES (?, ?, ?, ?, ?)')
      .bind(idFicha, x.nombre, x.telefono, x.email, x.para)),
    db.prepare('DELETE FROM cliente_puntos WHERE cliente_id = ?').bind(idFicha),
    ...pedidos.map((pid) => db.prepare('INSERT INTO cliente_puntos (cliente_id, punto_id) VALUES (?, ?)').bind(idFicha, pid)),
  ];

  // Cambió de nombre: se cambia en todos lados, así nada queda suelto con el nombre viejo
  const viejo = antes ? antes.nombre : '';
  if (viejo && viejo !== c.nombre) ops.push(...renombrar(db, viejo, c.nombre));

  // En cada punto tiene que figurar su nombre: por ahí Lightdata reconoce sus paquetes
  const tocados = [];
  for (const pid of new Set([...tenia, ...pedidos])) {
    const pu = punto.get(pid);
    if (!pu) continue;
    const cambios = {};
    const nombre = viejo && normalizar(pu.cliente) === normalizar(viejo) ? c.nombre : pu.cliente;
    if (nombre !== pu.cliente) cambios.cliente = nombre;
    const deLd = nombresLightdata(pu).filter((n) => normalizar(n) !== normalizar(viejo) && normalizar(n) !== normalizar(c.nombre));
    if (pedidos.includes(pid) && normalizar(nombre) !== normalizar(c.nombre)) deLd.push(c.nombre);
    // Un punto que ya tenía su nombre anotado lo sigue teniendo
    else if (pedidos.includes(pid) && nombresLightdata(pu).length !== deLd.length) deLd.push(c.nombre);
    if (deLd.join(', ') !== nombresLightdata(pu).join(', ')) cambios.lightdata_nombre = deLd.join(', ');
    // Al pasar a inactivo se deja de colectar; si vuelve, se retoma. Si el lugar lo comparte con otro, no se toca
    if (antes && antes.estado !== c.estado && pedidos.includes(pid) && !compartido(pid)) cambios.activo = c.estado === 'activo' ? 1 : 0;
    const k = Object.keys(cambios);
    if (!k.length) continue;
    ops.push(db.prepare(`UPDATE col_puntos SET ${k.map((x) => x + ' = ?').join(', ')}, actualizado_por = ?, actualizado_en = ? WHERE id = ?`)
      .bind(...k.map((x) => cambios[x]), me.usuario, Date.now(), pid));
    if ('activo' in cambios || 'cliente' in cambios) tocados.push({ ...pu, ...cambios });
  }
  await db.batch(ops);

  for (const x of nuevos) {
    const nuevo = { cliente: c.nombre, ...x, corte: hora(c.corte), activo: c.estado === 'activo' ? 1 : 0, actualizado_por: me.usuario, actualizado_en: Date.now() };
    const k = Object.keys(nuevo);
    const r = await db.prepare(`INSERT INTO col_puntos (${k.join(', ')}) VALUES (${k.map(() => '?').join(', ')})`).bind(...k.map((n) => nuevo[n])).run();
    const pid = r.meta.last_row_id;
    await db.prepare('INSERT INTO cliente_puntos (cliente_id, punto_id) VALUES (?, ?)').bind(idFicha, pid).run();
    tocados.push(await db.prepare('SELECT * FROM col_puntos WHERE id = ?').bind(pid).first());
  }
  // Los días de Colectas ya armados se corrigen como cuando lo cambia Operaciones
  for (const x of tocados) await ajustarDiasArmados(db, me, x);
  return ok({ id: idFicha });
}

function renombrar(db, viejo, nuevo) {
  return [
    db.prepare("UPDATE consultas SET asunto = replace(asunto, ' · ' || cliente || ' · ', ' · ' || ? || ' · '), cliente = ? WHERE lower(cliente) = lower(?)").bind(nuevo, nuevo, viejo),
    db.prepare("UPDATE usuarios SET cliente = ? WHERE team = 'cliente' AND lower(cliente) = lower(?)").bind(nuevo, viejo),
    db.prepare('UPDATE col_colectas SET cliente = ? WHERE lower(cliente) = lower(?)').bind(nuevo, viejo),
  ];
}
