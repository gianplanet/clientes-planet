import { describe, it, expect } from 'vitest';
import { entrar, escenario, consulta, fila, db } from './ayuda.js';

const NO = { ok: false, error: 'No tenés permiso para esta acción' };
const punto = (cliente, extra = {}) => {
  const p = { cliente, direccion: 'Calle Falsa 123', localidad: 'Morón', dias: 'LMXJV', costo: 9999, ...extra };
  const k = Object.keys(p);
  return db.prepare(`INSERT INTO col_puntos (${k.join(', ')}) VALUES (${k.map(() => '?').join(', ')})`).bind(...k.map((x) => p[x])).run().then((r) => r.meta.last_row_id);
};
const verPunto = (id) => db.prepare('SELECT * FROM col_puntos WHERE id = ?').bind(id).first();

describe('ficha de clientes: permisos', () => {
  it('entran los admins y quien tenga Comercial; el resto no', async () => {
    const { admin, planet, nume } = await escenario();
    for (const action of ['com_fichas', 'com_guardar']) {
      expect(await planet({ action })).toEqual(NO);
      expect(await nume({ action })).toEqual(NO);
    }
    expect((await admin({ action: 'com_fichas' })).ok).toBe(true);
    await admin({ action: 'editar_usuario', usuario: 'beto.planet', comercial: true });
    expect((await planet({ action: 'com_fichas' })).ok).toBe(true);
    expect((await planet({ action: 'yo' })).user.comercial).toBe(true);
    await admin({ action: 'editar_usuario', usuario: 'nico.nume', comercial: true });   // a un cliente no le sirve
    expect(await nume({ action: 'com_fichas' })).toEqual(NO);
  });

  it('"Solo secciones" puede tener solo Comercial, y no recibe costos', async () => {
    const { admin } = await escenario();
    expect((await admin({ action: 'crear_usuario', usuario: 'come', nombre: 'Come', password: 'clave123', team: 'secciones', comercial: true })).ok).toBe(true);
    await punto('NUME');
    const come = await entrar('come');
    const r = await come({ action: 'com_fichas' });
    expect(r.puntos).toHaveLength(1);
    expect(JSON.stringify(r)).not.toMatch(/9999|costo/);
    expect(await come({ action: 'consultas' })).toEqual(NO);
  });
});

describe('ficha de clientes: guardar', () => {
  it('varios contactos, CUIT opcional y nombre sin repetir', async () => {
    const { admin } = await escenario();
    const { id } = await admin({ action: 'com_guardar', nombre: ' Tienda  Güemes ', contactos: [{ nombre: 'Laura', telefono: '11', para: 'Pagos' }, { email: 'a@b.c' }, {}] });
    const [f] = (await admin({ action: 'com_fichas' })).fichas;
    expect(f).toMatchObject({ id, nombre: 'Tienda Güemes', estado: 'activo', cuit: '' });
    expect(f.contactos.map((c) => c.nombre + c.email)).toEqual(['Laura', 'a@b.c']);
    expect((await admin({ action: 'com_guardar', nombre: 'TIENDA GUEMES' })).error).toMatch(/Ya existe/);
    expect((await admin({ action: 'com_guardar', nombre: ' ' })).error).toMatch(/Falta el nombre/);
    expect((await admin({ action: 'com_guardar', nombre: 'A, B' })).error).toMatch(/comas/);
    expect((await admin({ action: 'com_guardar', id, nombre: 'Tienda Güemes', contactos: [] })).ok).toBe(true);
    expect((await admin({ action: 'com_fichas' })).fichas[0].contactos).toEqual([]);
  });

  it('un lugar nuevo aparece en Colectas, sin chofer ni costo', async () => {
    const { admin } = await escenario();
    const { id } = await admin({ action: 'com_guardar', nombre: 'Bazar', llegada: 'colecta', corte: '13:00', puntos_nuevos: [{ direccion: 'Mitre 1', localidad: 'Munro', horario: '11:00', dias: 'LXV' }] });
    const r = await admin({ action: 'com_fichas' });
    expect(r.puntos[0]).toMatchObject({ cliente: 'Bazar', direccion: 'Mitre 1', dias: 'LXV', con_chofer: 0 });
    expect(r.fichas[0]).toMatchObject({ id, puntos: [r.puntos[0].id] });
    expect((await admin({ action: 'com_guardar', id, nombre: 'Bazar', llegada: 'colecta', puntos_nuevos: [{}] })).error).toMatch(/dirección/);
  });

  it('dos clientes en el mismo lugar: figura cada nombre, y uno inactivo no corta al otro', async () => {
    const { admin } = await escenario();
    const p = await punto('Anika');
    const anika = (await admin({ action: 'com_guardar', nombre: 'Anika', llegada: 'colecta', puntos: [p] })).id;
    const jamui = (await admin({ action: 'com_guardar', nombre: 'Jamui', llegada: 'colecta', puntos: [p] })).id;
    expect(await verPunto(p)).toMatchObject({ cliente: 'Anika', lightdata_nombre: 'Jamui', activo: 1, costo: 9999 });
    await admin({ action: 'com_guardar', id: jamui, nombre: 'Jamui', llegada: 'colecta', puntos: [p], estado: 'inactivo' });
    expect((await verPunto(p)).activo).toBe(1);
    // Se le saca el lugar: su nombre ya no figura ahí
    await admin({ action: 'com_guardar', id: jamui, nombre: 'Jamui', llegada: 'traen' });   // opción vieja: pasa a "Sin colecta"
    expect((await admin({ action: 'com_fichas' })).fichas.find((f) => f.id === jamui).llegada).toBe('sin');
    expect((await verPunto(p)).lightdata_nombre).toBe('');
    await admin({ action: 'com_guardar', id: anika, nombre: 'Anika', llegada: 'colecta', puntos: [p], estado: 'inactivo' });
    expect((await verPunto(p)).activo).toBe(0);
    await admin({ action: 'com_guardar', id: anika, nombre: 'Anika', llegada: 'colecta', puntos: [p] });
    expect((await verPunto(p)).activo).toBe(1);
  });

  it('cambiar el nombre lo cambia en consultas, usuarios y Colectas', async () => {
    const { admin, nume } = await escenario();
    const p = await punto('NUME');
    const { id: consultaId } = await consulta(nume);
    const { id } = await admin({ action: 'com_guardar', nombre: 'NUME', llegada: 'colecta', puntos: [p] });
    expect((await admin({ action: 'com_guardar', id, nombre: 'Farma Nueva', llegada: 'colecta', puntos: [p] })).ok).toBe(true);
    expect(await fila(consultaId)).toMatchObject({ cliente: 'Farma Nueva', asunto: '152089 · Farma Nueva · No entregado' });
    expect((await verPunto(p)).cliente).toBe('Farma Nueva');
    // El cliente sigue viendo sus consultas
    expect((await nume({ action: 'consultas' })).consultas).toHaveLength(1);
  });

  it('eliminar la ficha se lleva sus contactos y vínculos, no el punto de colecta', async () => {
    const { admin } = await escenario();
    const p = await punto('Bazar');
    const { id } = await admin({ action: 'com_guardar', nombre: 'Bazar', llegada: 'colecta', puntos: [p], contactos: [{ nombre: 'X' }] });
    await admin({ action: 'eliminar_cliente', id });
    expect((await db.prepare('SELECT (SELECT count(*) FROM cliente_contactos) + (SELECT count(*) FROM cliente_puntos) AS n').first()).n).toBe(0);
    expect(await verPunto(p)).toBeTruthy();
  });
});
