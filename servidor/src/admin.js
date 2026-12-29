// Gestión de usuarios (solo admin) y de clientes.

import { ok, err } from './http.js';
import { hashPassword, borrarSesionesDe } from './auth.js';
import { ahoraAR, texto, idValido, esVerdadero } from './util.js';

// 'cobros' / 'colectas' = solo ve esa sección (sin empresa, sin turno, nunca admin)
// 'secciones' = solo ve las secciones tildadas (Cobros, Colectas y/o Torre de control)
const EQUIPOS = ['planet', 'cliente', 'cobros', 'colectas', 'secciones'];
const UN_MODULO = ['cobros', 'colectas', 'secciones'];
const ROLES = ['user', 'admin'];
const CAMPOS_CLIENTE = ['nombre', 'contacto', 'telefono', 'email', 'direccion', 'notas'];

// ── USUARIOS ───────────────────────────────────────────────
export async function listarUsuarios(db) {
  const { results } = await db.prepare(
    'SELECT usuario, nombre, team, cliente, role, turno_desde, turno_hasta, cobros, colectas, torre, devoluciones, comercial FROM usuarios ORDER BY usuario'
  ).all();
  return ok({ usuarios: results });
}

// Hora de turno: número entre 0 y 24 (admite media hora). '' o inválido → NULL.
function horaTurno(v) {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 24) return null;
  return Math.round(n * 2) / 2;   // a la media hora más cercana
}

async function existeUsuario(db, usuario) {
  return !!(await db.prepare('SELECT 1 FROM usuarios WHERE lower(usuario) = ?').bind(usuario).first());
}

export async function crearUsuario(db, p) {
  const usuario = texto(p.usuario, 100).toLowerCase();
  const nombre = texto(p.nombre, 100);
  const password = texto(p.password, 200);
  const team = EQUIPOS.includes(p.team) ? p.team : 'cliente';
  const role = !UN_MODULO.includes(team) && ROLES.includes(p.role) ? p.role : 'user';
  const cliente = team === 'cliente' ? texto(p.cliente, 100) : '-';
  if (!usuario || !nombre || !password) return err('Faltan campos');
  if (team === 'cliente' && (!cliente || cliente === '-')) return err('Falta la empresa del cliente');
  // Cobros y Colectas se pueden tildar para Planet y para "Solo secciones"
  const conSecciones = team === 'planet' || team === 'secciones';
  const cobros = conSecciones && esVerdadero(p.cobros) ? 1 : 0;
  const colectas = conSecciones && esVerdadero(p.colectas) ? 1 : 0;
  const torre = conSecciones && esVerdadero(p.torre) ? 1 : 0;
  const devoluciones = conSecciones && esVerdadero(p.devoluciones) ? 1 : 0;
  const comercial = conSecciones && esVerdadero(p.comercial) ? 1 : 0;
  if (team === 'secciones' && !cobros && !colectas && !torre && !devoluciones && !comercial) return err('Tildá al menos una sección');
  if (await existeUsuario(db, usuario)) return err('El usuario ya existe');

  await db.prepare(
    'INSERT INTO usuarios (usuario, nombre, password_hash, team, cliente, role, cobros, colectas, torre, devoluciones, comercial) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).bind(usuario, nombre, await hashPassword(password), team, cliente, role, cobros, colectas, torre, devoluciones, comercial).run();
  return ok();
}

export async function editarUsuario(db, me, p) {
  const usuario = texto(p.usuario, 100).toLowerCase();
  if (!usuario) return err('Falta usuario');
  const actual = await db.prepare('SELECT team, cliente, role, cobros, colectas, torre, devoluciones, comercial FROM usuarios WHERE lower(usuario) = ?').bind(usuario).first();
  if (!actual) return err('Usuario no encontrado');

  const cambios = {};
  if (texto(p.nombre, 100)) cambios.nombre = texto(p.nombre, 100);
  if (EQUIPOS.includes(p.team)) cambios.team = p.team;
  if (ROLES.includes(p.role)) cambios.role = p.role;
  if (cambios.team === 'planet' || UN_MODULO.includes(cambios.team)) cambios.cliente = '-';
  else if (texto(p.cliente, 100)) cambios.cliente = texto(p.cliente, 100);
  if (UN_MODULO.includes(cambios.team)) cambios.role = 'user';
  const password = texto(p.password, 200);
  if (password) cambios.password_hash = await hashPassword(password);
  // Turno (para las métricas por persona) y permisos de Cobros y Colectas: solo para Planet
  // (a "solo Cobros" / "solo Colectas" el permiso le viene por el equipo; "Solo secciones" tilda las suyas)
  if (cambios.team === 'cliente' || cambios.team === 'cobros' || cambios.team === 'colectas') {
    cambios.turno_desde = null; cambios.turno_hasta = null; cambios.cobros = 0; cambios.colectas = 0; cambios.torre = 0; cambios.devoluciones = 0; cambios.comercial = 0;
  }
  else {
    if (cambios.team === 'secciones') { cambios.turno_desde = null; cambios.turno_hasta = null; }
    else {
      if (p.turno_desde !== undefined) cambios.turno_desde = horaTurno(p.turno_desde);
      if (p.turno_hasta !== undefined) cambios.turno_hasta = horaTurno(p.turno_hasta);
    }
    if (p.cobros !== undefined) cambios.cobros = esVerdadero(p.cobros) ? 1 : 0;
    if (p.colectas !== undefined) cambios.colectas = esVerdadero(p.colectas) ? 1 : 0;
    if (p.torre !== undefined) cambios.torre = esVerdadero(p.torre) ? 1 : 0;
    if (p.devoluciones !== undefined) cambios.devoluciones = esVerdadero(p.devoluciones) ? 1 : 0;
    if (p.comercial !== undefined) cambios.comercial = esVerdadero(p.comercial) ? 1 : 0;
  }

  const final = { ...actual, ...cambios };
  if (final.team === 'secciones' && !Number(final.cobros) && !Number(final.colectas) && !Number(final.torre) && !Number(final.devoluciones) && !Number(final.comercial)) return err('Tildá al menos una sección');
  if (final.team === 'cliente' && (!final.cliente || final.cliente === '-')) return err('Falta la empresa del cliente');
  // Si el único admin se saca el permiso, nadie más puede administrar el portal
  if (usuario === String(me.usuario).toLowerCase() && (final.team !== 'planet' || final.role !== 'admin')) {
    return err('No podés quitarte a vos mismo el permiso de administrador');
  }

  const cols = Object.keys(cambios);   // nombres fijos, no vienen del usuario
  if (!cols.length) return ok();
  const ops = [
    db.prepare(`UPDATE usuarios SET ${cols.map((k) => `${k} = ?`).join(', ')} WHERE lower(usuario) = ?`)
      .bind(...cols.map((k) => cambios[k]), usuario),
  ];
  // Con contraseña nueva se cierran sus otras sesiones abiertas
  if (password) ops.push(borrarSesionesDe(db, usuario, usuario === String(me.usuario).toLowerCase() ? me.token : ''));
  await db.batch(ops);
  return ok();
}

export async function eliminarUsuario(db, me, p) {
  const usuario = texto(p.usuario, 100).toLowerCase();
  if (!usuario) return err('Falta usuario');
  if (usuario === String(me.usuario).toLowerCase()) return err('No podés eliminar tu propio usuario');
  const [res] = await db.batch([
    db.prepare('DELETE FROM usuarios WHERE lower(usuario) = ?').bind(usuario),
    borrarSesionesDe(db, usuario),
  ]);
  if (!res.meta.changes) return err('Usuario no encontrado');
  return ok();
}

// ── CLIENTES ───────────────────────────────────────────────
export async function listarClientes(db) {
  const { results } = await db.prepare('SELECT * FROM clientes ORDER BY id').all();
  return ok({ clientes: results });
}

export async function crearCliente(db, p) {
  const nombre = texto(p.nombre, 100);
  if (!nombre) return err('Falta el nombre del cliente');
  const existe = await db.prepare('SELECT 1 FROM clientes WHERE lower(nombre) = lower(?)').bind(nombre).first();
  if (existe) return err('Ya existe un cliente con ese nombre');
  const res = await db.prepare(
    `INSERT INTO clientes (nombre, contacto, telefono, email, direccion, notas, fecha_alta)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).bind(nombre, texto(p.contacto, 200), texto(p.telefono, 100), texto(p.email, 200),
         texto(p.direccion, 300), texto(p.notas, 1000), ahoraAR(true)).run();
  return ok({ id: res.meta.last_row_id });
}

export async function editarCliente(db, p) {
  const id = idValido(p.id);
  if (!id) return err('Falta id del cliente');
  const cols = CAMPOS_CLIENTE.filter((f) => p[f] !== undefined && p[f] !== null);
  if (!cols.length) return ok();
  const res = await db.prepare(`UPDATE clientes SET ${cols.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`)
    .bind(...cols.map((k) => texto(p[k], 1000)), id).run();
  if (!res.meta.changes) return err('Cliente no encontrado');
  return ok();
}

export async function eliminarCliente(db, p) {
  const id = idValido(p.id);
  if (!id) return err('Falta id del cliente');
  // Con plata de por medio no se borra: quedarían cobros y rendiciones sin dueño
  const conCobros = await db.prepare(`SELECT 1 FROM clientes k WHERE k.id = ? AND k.cobro_clave <> '' AND (
      EXISTS (SELECT 1 FROM cobros c WHERE c.cliente = k.cobro_clave) OR EXISTS (SELECT 1 FROM cob_visitas v WHERE v.cliente = k.cobro_clave)
      OR EXISTS (SELECT 1 FROM cob_rendiciones r WHERE r.cliente = k.cobro_clave))`).bind(id).first();
  if (conCobros) return err('Tiene movimientos de Contrareembolso: pasalo a Inactivo en vez de eliminarlo');
  const [res] = await db.batch([
    db.prepare('DELETE FROM clientes WHERE id = ?').bind(id),
    db.prepare('DELETE FROM cliente_contactos WHERE cliente_id = ?').bind(id),
    db.prepare('DELETE FROM cliente_puntos WHERE cliente_id = ?').bind(id),
  ]);
  if (!res.meta.changes) return err('Cliente no encontrado');
  return ok();
}
