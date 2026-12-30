// Colectas bis (en prueba): lo que hace distinto de Colectas (colectas.js).
// Los clientes salen de la ficha de Comercial; acá se guarda solo lo del lugar.

import { ok, err } from './http.js';
import { idValido } from './util.js';
import { fichas } from './clientes.js';
import { guardarPunto } from './colectas.js';

// Lo mismo que Colectas más los clientes de la ficha, con contactos, corte y lugares
export async function datosBis(db, datos) {
  if (!datos.ok) return datos;
  const f = await fichas(db);
  const clientes = f.fichas.map(({ id, nombre, estado, llegada, corte, notas, contactos, puntos }) =>
    ({ id, nombre, estado, llegada, corte, notas, contactos, puntos }));
  return ok({ ...datos, clientes });
}

// Nombre, corte y alta o baja se cambian en Comercial: de lo que llegue, eso se ignora
const DEL_LUGAR = ['direccion', 'localidad', 'dias', 'horario', 'llegada', 'chofer_id', 'km', 'costo', 'peaje', 'notas', 'lightdata_nombre'];

export async function guardarLugar(db, me, p) {
  const id = idValido(p.id);
  const antes = id && await db.prepare('SELECT * FROM col_puntos WHERE id = ?').bind(id).first();
  if (!antes) return err('Lugar no encontrado: los nuevos se cargan en la ficha del cliente, en Comercial');
  const cambios = Object.fromEntries(DEL_LUGAR.filter((k) => p[k] !== undefined).map((k) => [k, p[k]]));
  return guardarPunto(db, me, { ...antes, ...cambios });
}
