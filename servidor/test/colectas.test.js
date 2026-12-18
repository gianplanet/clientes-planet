import { describe, it, expect } from 'vitest';
import { crearUsuario, entrar, escenario, db, llamar } from './ayuda.js';
import { hoyAR } from '../src/colectas.js';

const LETRAS = 'DLMXJVS';
const letraDe = (f) => LETRAS[new Date(f + 'T12:00:00Z').getUTCDay()];
const masDias = (f, n) => new Date(Date.parse(f + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
// Un día hábil (lunes a sábado) de hoy en adelante
function diaHabil() {
  let f = hoyAR();
  while (letraDe(f) === 'D') f = masDias(f, 1);
  return f;
}

async function conColectas() {
  const esc = await escenario();
  await crearUsuario('carla.colectas', { team: 'colectas', nombre: 'Carla' });
  await db.prepare("UPDATE usuarios SET cliente = '-' WHERE usuario = 'carla.colectas'").run();
  await db.prepare("UPDATE usuarios SET colectas = 1 WHERE usuario = 'beto.planet'").run();
  esc.colectas = await entrar('carla.colectas');
  return esc;
}

// Un flete que cobra la colecta y un propio en moto que no
async function cargarBase(api) {
  const flete = (await api({ action: 'col_chofer', nombre: 'Alejandro  Polimeni', vehiculo: 'camioneta', flete: true, cobra_colecta: true })).id;
  const moto = (await api({ action: 'col_chofer', nombre: 'Carlos Rodriguez', vehiculo: 'moto' })).id;
  const dia = diaHabil();
  const anika = (await api({
    action: 'col_punto', cliente: 'Anika Shop', direccion: 'Av San Martin 2159', localidad: 'Paternal',
    km: 9.6, corte: '13:00', horario: '11:00', llegada: '12:00', dias: 'LMXJVS', chofer_id: flete, costo: 15000,
  })).id;
  const nume = (await api({
    action: 'col_punto', cliente: 'NUME', direccion: 'Av Cabildo 2869', localidad: 'Belgrano',
    horario: '9:30', dias: letraDe(dia), chofer_id: moto,
  })).id;
  // Otro día de la semana: no tiene que aparecer
  await api({ action: 'col_punto', cliente: 'Flinker', direccion: 'Monasterio 265', dias: letraDe(masDias(dia, 1)) === 'D' ? 'L' : letraDe(masDias(dia, 1)) });
  return { flete, moto, anika, nume, dia };
}

describe('colectas: permisos', () => {
  it('solo entran los de Colectas y la gente de Planet con el permiso', async () => {
    const { colectas, planet, admin, nume } = await conColectas();
    expect((await colectas({ action: 'col_datos' })).ok).toBe(true);
    expect((await planet({ action: 'col_datos' })).ok).toBe(true);
    expect(await admin({ action: 'col_datos' })).toMatchObject({ ok: false, error: 'No tenés permiso para esta acción' });
    expect(await nume({ action: 'col_dia' })).toMatchObject({ ok: false });
    expect(await nume({ action: 'col_punto', cliente: 'X', direccion: 'Y' })).toMatchObject({ ok: false });
  });

  it('los de "solo Colectas" no ven consultas ni nada más', async () => {
    const { colectas } = await conColectas();
    expect(colectas.login.consultas).toBeUndefined();
    expect(colectas.login.user).toMatchObject({ team: 'colectas', colectas: true, cobros: false });
    expect(await colectas({ action: 'consultas' })).toMatchObject({ ok: false });
    expect(await colectas({ action: 'cobros' })).toMatchObject({ ok: false });
    expect(await colectas({ action: 'usuarios' })).toMatchObject({ ok: false });
  });

  it('el admin da y saca el permiso desde Usuarios', async () => {
    const { admin } = await conColectas();
    expect((await admin({ action: 'editar_usuario', usuario: 'ana.planet', colectas: true })).ok).toBe(true);
    expect((await admin({ action: 'col_datos' })).ok).toBe(true);
    const lista = (await admin({ action: 'usuarios' })).usuarios;
    expect(lista.find((u) => u.usuario === 'ana.planet').colectas).toBe(1);
    await admin({ action: 'crear_usuario', usuario: 'nueva', nombre: 'Nueva', password: 'x1234567', team: 'colectas', role: 'admin' });
    const nueva = await db.prepare("SELECT team, role, cliente FROM usuarios WHERE usuario = 'nueva'").first();
    expect(nueva).toEqual({ team: 'colectas', role: 'user', cliente: '-' });
  });

  it('"Solo algunas secciones": ve Cobros y Colectas si están tildadas, y nada de consultas', async () => {
    const { admin } = await conColectas();
    expect((await admin({ action: 'crear_usuario', usuario: 'mixto', nombre: 'Mixto', password: 'x1234567', team: 'secciones' })).error).toMatch(/al menos una/);
    expect((await admin({ action: 'crear_usuario', usuario: 'mixto', nombre: 'Mixto', password: 'x1234567', team: 'secciones', role: 'admin', cobros: true, colectas: true })).ok).toBe(true);
    expect(await db.prepare("SELECT team, role, cliente, cobros, colectas FROM usuarios WHERE usuario = 'mixto'").first())
      .toEqual({ team: 'secciones', role: 'user', cliente: '-', cobros: 1, colectas: 1 });
    const mixto = await entrar('mixto', 'x1234567');
    expect(mixto.login.consultas).toBeUndefined();
    expect(mixto.login.user).toMatchObject({ team: 'secciones', cobros: true, colectas: true });
    expect((await mixto({ action: 'col_datos' })).ok).toBe(true);
    expect((await mixto({ action: 'cobros' })).error).not.toMatch(/permiso/);
    expect(await mixto({ action: 'consultas' })).toMatchObject({ ok: false });
    expect(await mixto({ action: 'usuarios' })).toMatchObject({ ok: false });
    // Se le saca Cobros: sigue con Colectas; no se le pueden sacar las dos
    expect((await admin({ action: 'editar_usuario', usuario: 'mixto', team: 'secciones', cobros: false, colectas: true })).ok).toBe(true);
    expect((await mixto({ action: 'cobros' })).error).toMatch(/permiso/);
    expect((await mixto({ action: 'col_datos' })).ok).toBe(true);
    expect((await admin({ action: 'editar_usuario', usuario: 'mixto', team: 'secciones', cobros: false, colectas: false })).error).toMatch(/al menos una/);
  });
});

describe('colectas: la lista del día', () => {
  it('se arma sola con los puntos de ese día, su chofer, horario y costo', async () => {
    const { colectas } = await conColectas();
    const { dia } = await cargarBase(colectas);
    const r = await colectas({ action: 'col_dia', fecha: dia });
    expect(r.colectas.map((c) => [c.cliente, c.horario, c.llegada_prog, c.chofer, c.costo, c.estado])).toEqual([
      ['NUME', '09:30', '', 'Carlos Rodriguez', 0, 'pendiente'],
      ['Anika Shop', '11:00', '12:00', 'Alejandro Polimeni', 15000, 'pendiente'],
    ]);
  });

  it('se arma una sola vez: lo que se quita no vuelve y lo que se agrega queda', async () => {
    const { colectas, planet } = await conColectas();
    const { dia, anika, moto } = await cargarBase(colectas);
    const [nume] = (await colectas({ action: 'col_dia', fecha: dia })).colectas;
    expect((await colectas({ action: 'col_quitar', id: nume.id })).ok).toBe(true);
    expect((await planet({ action: 'col_agregar', fecha: dia, punto_id: anika, chofer_id: moto, horario: '15:00' })).ok).toBe(true);
    const r = await colectas({ action: 'col_dia', fecha: dia });
    expect(r.colectas.map((c) => [c.cliente, c.horario, c.chofer, c.costo])).toEqual([
      ['Anika Shop', '11:00', 'Alejandro Polimeni', 15000],
      ['Anika Shop', '15:00', 'Carlos Rodriguez', 0],
    ]);
  });

  it('los días pasados no se arman (son historial)', async () => {
    const { colectas } = await conColectas();
    await cargarBase(colectas);
    const r = await colectas({ action: 'col_dia', fecha: masDias(hoyAR(), -7) });
    expect(r.colectas).toEqual([]);
  });

  it('marcar llegada, no hecha con motivo, y deshacer', async () => {
    const { colectas } = await conColectas();
    const { dia } = await cargarBase(colectas);
    const [nume, anika] = (await colectas({ action: 'col_dia', fecha: dia })).colectas;
    let r = await colectas({ action: 'col_guardar', id: nume.id, estado: 'hecha', llegada: '9:41', paquetes: 38 });
    expect(r.colecta).toMatchObject({ estado: 'hecha', llegada: '09:41', paquetes: 38, actualizado_por: 'carla.colectas' });
    expect(await colectas({ action: 'col_guardar', id: anika.id, estado: 'no' })).toMatchObject({ ok: false, error: 'Falta el motivo' });
    r = await colectas({ action: 'col_guardar', id: anika.id, estado: 'no', motivo: 'Sin paquetes' });
    expect(r.colecta).toMatchObject({ estado: 'no', motivo: 'Sin paquetes' });
    r = await colectas({ action: 'col_guardar', id: nume.id, estado: 'pendiente' });
    expect(r.colecta).toMatchObject({ estado: 'pendiente', llegada: '' });
    expect(await colectas({ action: 'col_guardar', id: nume.id, paquetes: -3 })).toMatchObject({ ok: false });
    expect(await colectas({ action: 'col_guardar', id: nume.id, llegada: '25:00' })).toMatchObject({ ok: false });
    const { results } = await db.prepare('SELECT campo, antes, despues FROM col_cambios WHERE colecta_id = ? ORDER BY id').bind(nume.id).all();
    expect(results.map((x) => x.campo)).toEqual(['estado', 'llegada', 'paquetes', 'estado', 'llegada']);
  });

  it('cambiar de chofer recalcula el costo, salvo que se haya puesto a mano', async () => {
    const { colectas } = await conColectas();
    const { dia, moto, flete } = await cargarBase(colectas);
    const anika = (await colectas({ action: 'col_dia', fecha: dia })).colectas[1];
    let r = await colectas({ action: 'col_guardar', id: anika.id, chofer_id: moto });
    expect(r.colecta).toMatchObject({ chofer: 'Carlos Rodriguez', vehiculo: 'moto', costo: 0 });
    r = await colectas({ action: 'col_guardar', id: anika.id, costo: 9000 });
    r = await colectas({ action: 'col_guardar', id: anika.id, chofer_id: flete });
    expect(r.colecta).toMatchObject({ chofer: 'Alejandro Polimeni', costo: 9000 });
  });

  it('retiró en el cliente y después llegó a la base', async () => {
    const { colectas } = await conColectas();
    const { dia } = await cargarBase(colectas);
    const anika = (await colectas({ action: 'col_dia', fecha: dia })).colectas[1];
    let r = await colectas({ action: 'col_guardar', id: anika.id, estado: 'retirada', retiro: '11:05' });
    expect(r.colecta).toMatchObject({ estado: 'retirada', retiro: '11:05', llegada: '' });
    expect(await colectas({ action: 'col_quitar', id: anika.id })).toMatchObject({ ok: false });
    r = await colectas({ action: 'col_guardar', id: anika.id, estado: 'hecha', llegada: '12:10' });
    expect(r.colecta).toMatchObject({ estado: 'hecha', retiro: '11:05', llegada: '12:10', llegada_prog: '12:00' });
    r = await colectas({ action: 'col_guardar', id: anika.id, estado: 'pendiente' });
    expect(r.colecta).toMatchObject({ estado: 'pendiente', retiro: '', llegada: '' });
    expect(await colectas({ action: 'col_guardar', id: anika.id, retiro: '99' })).toMatchObject({ ok: false });
  });

  it('una colecta hecha no se puede quitar', async () => {
    const { colectas } = await conColectas();
    const { dia } = await cargarBase(colectas);
    const [nume] = (await colectas({ action: 'col_dia', fecha: dia })).colectas;
    await colectas({ action: 'col_guardar', id: nume.id, estado: 'hecha', llegada: '10:00' });
    expect(await colectas({ action: 'col_quitar', id: nume.id })).toMatchObject({ ok: false });
  });
});

describe('colectas: clientes, choferes y resumen', () => {
  it('no deja choferes repetidos ni puntos sin dirección', async () => {
    const { colectas } = await conColectas();
    await colectas({ action: 'col_chofer', nombre: 'Kevin Cordoba' });
    expect(await colectas({ action: 'col_chofer', nombre: 'kevin  cordoba ' })).toMatchObject({ ok: false });
    expect(await colectas({ action: 'col_punto', cliente: 'Happe' })).toMatchObject({ ok: false, error: 'Falta la dirección' });
  });

  it('un cliente nuevo, cambiado o dado de baja corrige los días ya armados', async () => {
    const { colectas } = await conColectas();
    const { dia, moto, nume } = await cargarBase(colectas);
    await colectas({ action: 'col_dia', fecha: dia });          // el día ya quedó armado
    const nuevo = (await colectas({ action: 'col_punto', cliente: 'Sancro', direccion: 'Niceto Vega 5519', horario: '13:00', dias: letraDe(dia), chofer_id: moto })).id;
    let lista = (await colectas({ action: 'col_dia', fecha: dia })).colectas;
    expect(lista.find((c) => c.punto_id === nuevo)).toMatchObject({ horario: '13:00', chofer: 'Carlos Rodriguez', estado: 'pendiente' });
    // Cambio de horario del cliente: la colecta sin tocar se actualiza
    const p = (await colectas({ action: 'col_datos' })).puntos.find((x) => x.id === nuevo);
    await colectas({ action: 'col_punto', ...p, horario: '15:00' });
    lista = (await colectas({ action: 'col_dia', fecha: dia })).colectas;
    expect(lista.find((c) => c.punto_id === nuevo).horario).toBe('15:00');
    // Una agregada a mano no se toca; la del día fijo se va al darlo de baja
    const extra = (await colectas({ action: 'col_agregar', fecha: dia, punto_id: nuevo })).id;
    await colectas({ action: 'col_punto', ...p, horario: '15:00', activo: false });
    lista = (await colectas({ action: 'col_dia', fecha: dia })).colectas;
    expect(lista.filter((c) => c.punto_id === nuevo).map((c) => c.id)).toEqual([extra]);
    // Una ya retirada tampoco se toca
    const n = lista.find((c) => c.punto_id === nume);
    await colectas({ action: 'col_guardar', id: n.id, estado: 'retirada', retiro: '09:40' });
    const pn = (await colectas({ action: 'col_datos' })).puntos.find((x) => x.id === nume);
    await colectas({ action: 'col_punto', ...pn, activo: false });
    expect((await colectas({ action: 'col_dia', fecha: dia })).colectas.find((c) => c.id === n.id)).toMatchObject({ estado: 'retirada' });
  });

  it('un punto dado de baja deja de aparecer en los días nuevos', async () => {
    const { colectas } = await conColectas();
    const { dia, nume } = await cargarBase(colectas);
    const p = (await colectas({ action: 'col_datos' })).puntos.find((x) => x.id === nume);
    await colectas({ action: 'col_punto', ...p, activo: false });
    const r = await colectas({ action: 'col_dia', fecha: dia });
    expect(r.colectas.map((c) => c.cliente)).toEqual(['Anika Shop']);
  });

  it('el resumen trae las colectas del rango y no acepta rangos enormes', async () => {
    const { colectas } = await conColectas();
    const { dia } = await cargarBase(colectas);
    await colectas({ action: 'col_dia', fecha: dia });
    const r = await colectas({ action: 'col_resumen', desde: dia, hasta: dia });
    expect(r.colectas).toHaveLength(2);
    expect(await colectas({ action: 'col_resumen', desde: '2026-01-01', hasta: '2026-12-31' })).toMatchObject({ ok: false });
  });
});

// ── Lightdata (simulado) ───────────────────────────────────
import { traerDeLightdata, tandas, unirTandas } from '../src/colectas_lightdata.js';
import { filaNueva } from '../src/colectas.js';

const dmy = (f) => f.split('-').reverse().join('/');
function lightdataFalso(fecha, { clientes, paquetes, historial }) {
  return {
    clientes: async () => clientes,
    paquetes: async (id) => (paquetes[id] || []).map(([did, h]) => ({ did, fecha_colecta: `${dmy(fecha)} ${h}` })),
    historial: async (did) => (historial[did] || []).map(([estado, h, quien]) => ({ estado, fecha: `${dmy(fecha)} ${h}`, quien: quien || '' })),
  };
}
async function traerTodo(db, ld, fecha) {
  let p = { fecha }, r;
  for (let i = 0; i < 10; i++) {
    r = await traerDeLightdata(db, ld, p, (punto) => filaNueva(db, fecha, punto, 'lightdata'));
    if (!r.ok || r.listo) return r;
    p = { fecha, paso: r.paso, desde: r.desde };
  }
  return r;
}

describe('colectas: completar desde Lightdata', () => {
  it('separa los paquetes en grupos cuando pasan más de 20 minutos', () => {
    const f = '2026-11-30';
    const t = tandas([['1', '11:10'], ['2', '11:05'], ['3', '15:20'], ['4', '11:20'], ['5', '09:00']].map(([did, h]) => ({ did, fecha_colecta: `30/11/2026 ${h}` }))
      .concat([{ did: 9, fecha_colecta: '29/11/2026 11:00' }]), f);
    expect(t).toEqual([
      { retiro: '09:00', ultimo: '09:00', paquetes: 1, did: '5' },
      { retiro: '11:05', ultimo: '11:20', paquetes: 3, did: '2' },
      { retiro: '15:20', ultimo: '15:20', paquetes: 1, did: '3' },
    ]);
  });

  it('paquetes vueltos a marcar más tarde se suman a la colecta en que se retiraron', () => {
    const f = '2026-11-30';
    const ts = [{ retiro: '11:10', paquetes: 250, did: 1 }, { retiro: '13:15', paquetes: 40, did: 2 }, { retiro: '14:52', paquetes: 20, did: 3 }];
    const hist = [
      [],
      [{ estado: 0, fecha: '30/11/2026 13:12' }],    // otra colecta de verdad
      [{ estado: 0, fecha: '30/11/2026 11:13' }],    // re-marcado: se retiró con la de las 11
    ];
    expect([...unirTandas(ts, hist, f)]).toEqual([
      { retiro: '11:10', paquetes: 270, did: 1 },
      { retiro: '13:12', ultimo: '13:12', paquetes: 40, did: 2 },
    ]);
  });

  it('completa retiró, paquetes, En planta y chofer; reparte tandas y agrega la que falta', async () => {
    const { colectas } = await conColectas();
    const { dia, moto } = await cargarBase(colectas);
    await colectas({ action: 'col_dia', fecha: dia });
    const ld = lightdataFalso(dia, {
      clientes: [{ idCliente: 7, cliente: 'ANIKA  SHOP', paquetes: 5 }, { idCliente: 8, cliente: 'Nume', paquetes: 2 }, { idCliente: 9, cliente: 'Otro Cliente', paquetes: 1 }],
      paquetes: { 7: [[101, '11:10'], [102, '11:12'], [103, '16:40'], [104, '16:41'], [105, '16:45']], 8: [[201, '09:41'], [202, '09:42']] },
      historial: { 101: [[0, '11:10', 'Alejandro Polimeni'], [1, '12:05']], 103: [[0, '16:40', 'Carlos  Rodriguez'], [1, '17:30']], 201: [[0, '09:41', 'Carlos Rodriguez']] },
    });
    const r = await traerTodo(db, ld, dia);
    expect(r.ok).toBe(true);
    const lista = (await colectas({ action: 'col_dia', fecha: dia })).colectas;
    const anika = lista.filter((c) => c.cliente === 'Anika Shop');
    expect(anika.map((c) => c.ultimo_paq)).toEqual(['11:12', '16:45']);
    expect(anika.map((c) => [c.horario, c.retiro, c.paquetes, c.llegada, c.estado, c.ld_chofer])).toEqual([
      ['11:00', '11:10', 2, '12:05', 'hecha', 'Alejandro Polimeni'],
      ['11:00', '16:40', 3, '17:30', 'hecha', 'Carlos Rodriguez'],   // la segunda tanda no estaba: se agregó
    ]);
    const nume = lista.find((c) => c.cliente === 'NUME');
    expect(nume).toMatchObject({ retiro: '09:41', paquetes: 2, llegada: '', estado: 'retirada', chofer_id: moto, auto: 1 });
  });

  it('lo que se corrigió a mano no se pisa', async () => {
    const { colectas } = await conColectas();
    const { dia } = await cargarBase(colectas);
    const nume = (await colectas({ action: 'col_dia', fecha: dia })).colectas[0];
    await colectas({ action: 'col_guardar', id: nume.id, estado: 'retirada', retiro: '09:30', paquetes: 40 });
    const ld = lightdataFalso(dia, {
      clientes: [{ idCliente: 8, cliente: 'NUME', paquetes: 2 }],
      paquetes: { 8: [[201, '09:41'], [202, '09:42']] },
      historial: { 201: [[0, '09:41', 'Carlos Rodriguez'], [1, '10:20']] },
    });
    await traerTodo(db, ld, dia);
    const c = (await colectas({ action: 'col_dia', fecha: dia })).colectas.find((x) => x.id === nume.id);
    expect(c).toMatchObject({ retiro: '09:30', paquetes: 40, llegada: '10:20', estado: 'hecha' });
  });

  it('un lugar con varios clientes de Lightdata (Working): una colecta con los paquetes sumados y el detalle', async () => {
    const { colectas } = await conColectas();
    const { dia, moto } = await cargarBase(colectas);
    const w = (await colectas({ action: 'col_punto', cliente: 'Working Depot', direccion: 'Marcelo T de Alvear 2509', horario: '11:00',
      dias: letraDe(dia), chofer_id: moto, lightdata_nombre: 'Tienda Uno ,  Tienda Dos' })).id;
    expect((await colectas({ action: 'col_datos' })).puntos.find((p) => p.id === w).lightdata_nombre).toBe('Tienda Uno, Tienda Dos');
    await colectas({ action: 'col_dia', fecha: dia });
    const ld = lightdataFalso(dia, {
      clientes: [{ idCliente: 21, cliente: 'Tienda Uno', paquetes: 3 }, { idCliente: 22, cliente: 'TIENDA DOS', paquetes: 2 }],
      paquetes: { 21: [[301, '11:05'], [302, '11:07'], [303, '11:09']], 22: [[401, '11:12'], [402, '11:14']] },
      historial: { 301: [[0, '11:05', 'Carlos Rodriguez']], 401: [[0, '11:12', 'Carlos Rodriguez']] },
    });
    const r = await traerTodo(db, ld, dia);
    expect(r.ok).toBe(true);
    const de = (await colectas({ action: 'col_dia', fecha: dia })).colectas.filter((c) => c.punto_id === w);
    expect(de).toHaveLength(1);
    expect(de[0]).toMatchObject({ retiro: '11:05', ultimo_paq: '11:14', paquetes: 5, ld_detalle: 'Tienda Uno 3 · TIENDA DOS 2', estado: 'retirada' });
  });

  it('una colecta de Lightdata mal vinculada se quita aunque esté retirada, y no vuelve', async () => {
    const { colectas } = await conColectas();
    const { dia } = await cargarBase(colectas);
    await colectas({ action: 'col_dia', fecha: dia });
    const ld = lightdataFalso(dia, {
      clientes: [{ idCliente: 7, cliente: 'Anika Shop', paquetes: 3 }],
      paquetes: { 7: [[101, '11:10'], [103, '16:40']] },
      historial: { 101: [[0, '11:10']], 103: [[0, '16:40']] },
    });
    await traerTodo(db, ld, dia);
    const deTarde = (await colectas({ action: 'col_dia', fecha: dia })).colectas.find((c) => c.retiro === '16:40');
    expect(deTarde).toMatchObject({ estado: 'retirada', auto: 1 });
    expect((await colectas({ action: 'col_quitar', id: deTarde.id })).ok).toBe(true);
    await traerTodo(db, ld, dia);
    const lista = (await colectas({ action: 'col_dia', fecha: dia })).colectas;
    expect(lista.filter((c) => c.cliente === 'Anika Shop').map((c) => c.retiro)).toEqual(['11:10']);
    // Una cargada a mano y ya retirada no se quita
    const nume = lista.find((c) => c.cliente === 'NUME');
    await colectas({ action: 'col_guardar', id: nume.id, estado: 'retirada', retiro: '09:30' });
    expect((await colectas({ action: 'col_quitar', id: nume.id })).error).toMatch(/Ya se retiró/);
  });

  it('el chofer lo manda Lightdata, también si figura con otro nombre', async () => {
    const { colectas } = await conColectas();
    const { dia, flete } = await cargarBase(colectas);
    const ch = (await colectas({ action: 'col_datos' })).choferes.find((c) => c.id === flete);
    await colectas({ action: 'col_chofer', ...ch, lightdata_nombre: 'Alejadro  Polimeni' });
    await colectas({ action: 'col_dia', fecha: dia });
    const ld = lightdataFalso(dia, {
      clientes: [{ idCliente: 8, cliente: 'NUME', paquetes: 1 }],
      paquetes: { 8: [[201, '09:41']] },
      historial: { 201: [[0, '09:41', 'Alejadro Polimeni']] },
    });
    await traerTodo(db, ld, dia);
    const nume = (await colectas({ action: 'col_dia', fecha: dia })).colectas.find((c) => c.cliente === 'NUME');
    expect(nume).toMatchObject({ chofer_id: flete, chofer: 'Alejandro Polimeni', vehiculo: 'camioneta', ld_chofer: 'Alejadro Polimeni' });
  });

  it('lo llevado a JM va a la colecta de JM (una por pasada); lo que buscan los de Punto Alas no cuenta', async () => {
    const { colectas } = await conColectas();
    const { dia, flete } = await cargarBase(colectas);
    await colectas({ action: 'col_chofer', nombre: 'Mensajeria JM', vehiculo: 'camioneta', externa: 1 });
    await colectas({ action: 'col_chofer', nombre: 'Punto Alas', vehiculo: 'moto', externa: 2 });
    await colectas({ action: 'col_punto', cliente: 'Mensajeria JM', direccion: 'Guemes 3615', dias: 'LMXJVS', chofer_id: flete, horario: '14:30' });
    await colectas({ action: 'col_dia', fecha: dia });
    const ld = lightdataFalso(dia, {
      clientes: [{ idCliente: 7, cliente: 'Anika Shop', paquetes: 13 }, { idCliente: 8, cliente: 'NUME', paquetes: 4 }],
      paquetes: {
        7: [[101, '11:10'], [102, '11:12'], [103, '14:52'], [104, '15:42'], [105, '16:20']],
        8: [[201, '14:50'], [202, '14:51'], [203, '14:51'], [204, '16:30']],
      },
      historial: {
        101: [[0, '11:08', 'Alejandro Polimeni'], [1, '12:05']],
        103: [[0, '14:49', 'Mensajeria  JM']],
        104: [[0, '15:38', 'Mensajeria JM']],
        105: [[0, '16:18', 'Punto Alas']],
        201: [[0, '14:48', 'Mensajeria JM']],
        204: [[0, '16:28', 'Punto Alas']],
      },
    });
    await traerTodo(db, ld, dia);
    const lista = (await colectas({ action: 'col_dia', fecha: dia })).colectas;
    expect(lista.filter((c) => c.cliente === 'Anika Shop').map((c) => [c.retiro, c.paquetes, c.llegada])).toEqual([['11:08', 2, '12:05']]);
    expect(lista.find((c) => c.cliente === 'NUME')).toMatchObject({ retiro: '', paquetes: null, estado: 'pendiente', chofer: 'Carlos Rodriguez' });
    // JM: una pasada a las 14:48 (1 de Anika + 3 de NUME) y otra a las 15:38 (1 de Anika)
    const jm = lista.filter((c) => c.cliente === 'Mensajeria JM');
    expect(jm.map((c) => [c.retiro, c.paquetes, c.estado, c.chofer])).toEqual([
      ['14:48', 4, 'hecha', 'Alejandro Polimeni'],
      ['15:38', 1, 'hecha', 'Alejandro Polimeni'],
    ]);
  });

  it('si Lightdata no contesta, avisa sin romper', async () => {
    const { colectas } = await conColectas();
    const { dia } = await cargarBase(colectas);
    const ld = { clientes: async () => { throw new Error('caído'); } };
    const r = await traerDeLightdata(db, ld, { fecha: dia }, () => null);
    expect(r).toMatchObject({ ok: false });
  });
});

// ── Perfil del chofer ──────────────────────────────────────
describe('colectas: perfil del chofer', () => {
  async function conChofer() {
    const esc = await conColectas();
    const base = await cargarBase(esc.colectas);
    const r = await esc.colectas({ action: 'col_acceso', chofer_id: base.moto, usuario: 'Carlos Rodriguez', password: 'moto1234' });
    expect(r).toMatchObject({ ok: true, usuario: 'carlos.rodriguez' });
    esc.chofer = await entrar('carlos.rodriguez', 'moto1234');
    return { ...esc, ...base };
  }

  it('ve solo sus colectas del día, sin costos, y queda marcado que las vio', async () => {
    const { chofer, colectas, dia } = await conChofer();
    expect(chofer.login.user).toMatchObject({ team: 'chofer', chofer: true, colectas: false });
    expect(chofer.login.consultas).toBeUndefined();
    const r = await chofer({ action: 'chf_dia', fecha: dia });
    expect(r.chofer).toBe('Carlos Rodriguez');
    expect(r.colectas.map((c) => c.cliente)).toEqual(['NUME']);   // Anika es del flete
    expect(r.colectas[0].costo).toBeUndefined();
    expect(r.colectas[0].visto_en).toBeGreaterThan(0);
    const oficina = (await colectas({ action: 'col_dia', fecha: dia })).colectas.find((c) => c.cliente === 'NUME');
    expect(oficina.visto_en).toBeGreaterThan(0);
  });

  it('marca Retiré, Llegué a la base y avisa problemas; no toca colectas de otros', async () => {
    const { chofer, colectas, dia } = await conChofer();
    const [nume, anika] = (await colectas({ action: 'col_dia', fecha: dia })).colectas;
    let r = await chofer({ action: 'chf_marcar', id: nume.id, que: 'retire' });
    expect(r.colecta).toMatchObject({ estado: 'retirada' });
    expect(r.colecta.retiro).toMatch(/^\d\d:\d\d$/);
    r = await chofer({ action: 'chf_marcar', id: nume.id, que: 'base' });
    expect(r.colecta).toMatchObject({ estado: 'hecha' });
    r = await chofer({ action: 'chf_marcar', id: nume.id, que: 'problema', texto: 'Faltaban 3 paquetes' });
    expect(r.colecta.problema).toBe('Faltaban 3 paquetes');
    expect(await chofer({ action: 'chf_marcar', id: anika.id, que: 'retire' })).toMatchObject({ ok: false });
    expect(await chofer({ action: 'col_dia', fecha: dia })).toMatchObject({ ok: false });
    expect(await chofer({ action: 'consultas' })).toMatchObject({ ok: false });
  });

  it('manda su ubicación y la oficina la ve en el mapa', async () => {
    const { chofer, colectas, nume } = await conChofer();
    void nume;
    expect((await chofer({ action: 'chf_ubicacion', lat: -34.53, lng: -58.49, precision: 12 })).ok).toBe(true);
    expect(await chofer({ action: 'chf_ubicacion', lat: 'x', lng: 0 })).toMatchObject({ ok: false });
    const m = await colectas({ action: 'col_mapa' });
    expect(m.choferes).toEqual([expect.objectContaining({ nombre: 'Carlos Rodriguez', lat: -34.53, lng: -58.49, origen: 'portal' })]);
    expect(await chofer({ action: 'col_mapa' })).toMatchObject({ ok: false });
  });

  it('un acceso por chofer: crear otro reemplaza al anterior', async () => {
    const { colectas, moto } = await conChofer();
    expect((await colectas({ action: 'col_acceso', chofer_id: moto, usuario: 'carlitos', password: 'otra1234' })).ok).toBe(true);
    expect((await colectas({ action: 'col_datos' })).accesos).toEqual({ [moto]: 'carlitos' });
    expect(await colectas({ action: 'col_acceso', chofer_id: moto, usuario: 'ana.planet', password: 'otra1234' })).toMatchObject({ ok: false, error: 'Ese usuario ya existe' });
  });

  it('confirmar y rechazar (oficina y chofer) y la ruta del chofer', async () => {
    const { chofer, colectas, dia, moto, anika } = await conChofer();
    let lista = (await colectas({ action: 'col_dia', fecha: dia })).colectas;
    const nume = lista.find((c) => c.chofer_id === moto);
    // La oficina confirma; rechazar pide motivo
    expect((await colectas({ action: 'col_confirmar', id: nume.id, que: 'confirmada' })).colecta).toMatchObject({ confirmacion: 'confirmada', conf_por: 'carla.colectas' });
    expect((await colectas({ action: 'col_confirmar', id: nume.id, que: 'rechazada' })).error).toMatch(/por qué/);
    // El chofer la rechaza con motivo: queda marcado que fue él
    const r = await chofer({ action: 'chf_marcar', id: nume.id, que: 'rechazar', texto: 'No llego a esa hora' });
    expect(r.colecta).toMatchObject({ confirmacion: 'rechazada', conf_motivo: 'No llego a esa hora', conf_por: 'chofer:carlos.rodriguez' });
    // Ruta: la oficina ordena las colectas del chofer y marca la vuelta al depósito
    const otra = (await colectas({ action: 'col_agregar', fecha: dia, punto_id: anika, chofer_id: moto })).id;
    expect((await colectas({ action: 'col_ruta', fecha: dia, chofer_id: moto, lista: [{ id: otra, vuelta: true }, { id: nume.id }] })).ok).toBe(true);
    expect((await colectas({ action: 'col_ruta', fecha: dia, chofer_id: moto, lista: [{ id: 999999 }] })).ok).toBe(false);
    const mio = await chofer({ action: 'chf_dia', fecha: dia });
    expect(mio.colectas.map((c) => [c.id, c.orden, c.vuelta])).toEqual([[otra, 1, 1], [nume.id, 2, 0]]);
    // Al pasarla a otro chofer se borra el rechazo del chofer y sale de la ruta
    await colectas({ action: 'col_guardar', id: nume.id, chofer_id: '' });
    lista = (await colectas({ action: 'col_dia', fecha: dia })).colectas;
    expect(lista.find((c) => c.id === nume.id)).toMatchObject({ confirmacion: '', orden: 0 });
    // Ubicación del cliente; si cambia la dirección se borra
    expect((await colectas({ action: 'col_ubicar_punto', id: anika, lat: -34.6, lng: -58.45 })).ok).toBe(true);
    let p = (await colectas({ action: 'col_datos' })).puntos.find((x) => x.id === anika);
    expect([p.lat, p.lng]).toEqual([-34.6, -58.45]);
    await colectas({ action: 'col_punto', ...p, notas: 'timbre 2' });
    p = (await colectas({ action: 'col_datos' })).puntos.find((x) => x.id === anika);
    expect(p.lat).toBe(-34.6);
    await colectas({ action: 'col_punto', ...p, direccion: 'Otra 123' });
    p = (await colectas({ action: 'col_datos' })).puntos.find((x) => x.id === anika);
    expect(p.lat).toBeNull();
  });
});

describe('colectas: depósito (entró / salió) y la tele', () => {
  it('Entró pasa sus colectas al depósito, Salió cierra la descarga y la tele lo ve con su link', async () => {
    const { colectas } = await conColectas();
    const { moto } = await cargarBase(colectas);
    const hoy = hoyAR();
    // Una colecta de hoy retirada por el chofer
    const p = (await colectas({ action: 'col_datos' })).puntos[0];
    const id = (await colectas({ action: 'col_agregar', fecha: hoy, punto_id: p.id, chofer_id: moto })).id;
    await colectas({ action: 'col_guardar', id, estado: 'retirada', retiro: '10:00', paquetes: 12 });
    let dep = await colectas({ action: 'col_deposito' });
    expect(dep.llegando.map((l) => [l.chofer_id, l.paquetes])).toEqual([[moto, 12]]);

    const e = await colectas({ action: 'col_entro', chofer_id: moto });
    expect(e).toMatchObject({ ok: true, colectas: 1 });
    expect((await colectas({ action: 'col_entro', chofer_id: moto })).error).toMatch(/ya está descargando/);
    expect((await colectas({ action: 'col_dia', fecha: hoy })).colectas.find((c) => c.id === id).estado).toBe('hecha');
    dep = await colectas({ action: 'col_deposito' });
    expect(dep.llegando).toEqual([]);
    expect(dep.descargando[0]).toMatchObject({ chofer_id: moto, paquetes: 12 });

    expect((await colectas({ action: 'col_salio', id: e.id })).ok).toBe(true);
    dep = await colectas({ action: 'col_deposito' });
    expect(dep.descargando).toEqual([]);
    expect(dep.resumen).toMatchObject({ salieron: 1, paquetes: 12 });

    // La tele: sin sesión, solo con la clave del link; al cambiarla, la vieja deja de andar
    const { clave } = await colectas({ action: 'col_tele' });
    expect((await llamar({ action: 'tele_datos', t: clave })).salieron).toHaveLength(1);
    expect((await llamar({ action: 'tele_datos', t: 'otra' })).ok).toBe(false);
    const nueva = (await colectas({ action: 'col_tele', nueva: true })).clave;
    expect((await llamar({ action: 'tele_datos', t: clave })).ok).toBe(false);
    expect((await llamar({ action: 'tele_datos', t: nueva })).ok).toBe(true);
  });
});
