import { describe, it, expect } from 'vitest';
import { crearUsuario, entrar, escenario, db } from './ayuda.js';
import { leerTorre, jornada, clasificar, zonaLimpia, MIN_ENTRE_LECTURAS_MS } from '../src/torre.js';

// Un mediodía de Argentina (15:00 UTC) de una fecha fija
const MEDIODIA = Date.UTC(2026, 11, 4, 15, 0, 0);
const MIN = 60000;

// Lightdata falso: cuenta las consultas, como para ver que no se le carga de más
function falso({ choferes, rutas = {}, fichas = {}, nombres, envios = {} }) {
  const f = {
    pedidos: { enMano: 0, nombres: 0, ruta: 0, ficha: 0 },
    estado: { choferes, rutas, fichas, envios },
    async enMano() { f.pedidos.enMano++; return { estado: true, hora: '12:00', dataChofer: f.estado.choferes, dataEnvios: f.estado.envios }; },
    async nombres() { f.pedidos.nombres++; return nombres || { 1: 'Lucas Roa', 2: 'David Maciel', 3: 'DD Deposito Deposito', 4: 'Mensajeria JM' }; },
    async ruta(cid) { f.pedidos.ruta++; return { dataEnvios: f.estado.rutas[cid] || {} }; },
    async ficha(did) { f.pedidos.ficha++; return f.estado.fichas[did] || {}; },
    async pausa() {},
  };
  return f;
}
// Columnas de En mano RUT: 50 asignados, 2 en camino, 103 entregados, 102 no entregados, 101 batería
const ch = (asig, ent, ne, camino, extra = {}) => ({ 50: asig, 103: ent, 102: ne, 2: camino, 101: 80, ...extra });

async function conTorre() {
  const esc = await escenario();
  await db.prepare("UPDATE usuarios SET torre = 1 WHERE usuario = 'beto.planet'").run();
  await crearUsuario('lu.planet', { team: 'planet', nombre: 'Lucía' });
  await db.prepare("UPDATE usuarios SET torre = 1 WHERE usuario = 'lu.planet'").run();
  esc.torre = await entrar('beto.planet');
  esc.lu = await entrar('lu.planet');
  return esc;
}

describe('torre: permisos', () => {
  it('solo entra quien tiene el permiso de Torre de control', async () => {
    const { torre, planet, admin, nume } = await conTorre();
    expect((await torre({ action: 'torre_datos' })).ok).toBe(true);
    expect(torre.login.user.torre).toBe(true);
    await db.prepare("UPDATE usuarios SET torre = 0 WHERE usuario = 'beto.planet'").run();
    expect(await planet({ action: 'torre_datos' })).toMatchObject({ ok: false, error: 'No tenés permiso para esta acción' });
    expect(await admin({ action: 'torre_datos' })).toMatchObject({ ok: false });
    expect(await nume({ action: 'torre_datos' })).toMatchObject({ ok: false });
    expect(await nume({ action: 'torre_asignar', cids: ['1'], usuario: 'nico.nume' })).toMatchObject({ ok: false });
  });

  it('un cliente no entra aunque le tilden el permiso', async () => {
    const { admin } = await escenario();
    expect((await admin({ action: 'editar_usuario', usuario: 'nico.nume', torre: true })).ok).toBe(true);
    const nico = await entrar('nico.nume');
    expect(nico.login.user.torre).toBe(false);
    expect(await nico({ action: 'torre_datos' })).toMatchObject({ ok: false });
  });

  it('"Solo secciones" puede tener solo la torre', async () => {
    const { admin } = await escenario();
    expect((await admin({ action: 'crear_usuario', usuario: 'ruteo', nombre: 'Ruteo', password: 'clave123', team: 'secciones', torre: true })).ok).toBe(true);
    const ruteo = await entrar('ruteo');
    expect(ruteo.login.user).toMatchObject({ team: 'secciones', torre: true, cobros: false, colectas: false });
    expect((await ruteo({ action: 'torre_datos' })).ok).toBe(true);
    expect((await ruteo({ action: 'consultas' })).ok).toBe(false);
    expect(await admin({ action: 'crear_usuario', usuario: 'nada', nombre: 'Nada', password: 'clave123', team: 'secciones' })).toMatchObject({ ok: false, error: 'Tildá al menos una sección' });
  });
});

describe('torre: el lector', () => {
  it('lee, saca las categorías que no son choferes y anota los cambios', async () => {
    const f = falso({ choferes: { 1: ch(40, 10, 1, 29), 2: ch(30, 5, 0, 25), 3: ch(5, 0, 0, 5) } });
    expect(await leerTorre(db, f, MEDIODIA)).toMatchObject({ leyo: true, choferes: 2 });
    f.estado.choferes = { 1: ch(40, 13, 2, 25), 2: ch(30, 5, 0, 25), 3: ch(5, 0, 0, 5) };
    expect((await leerTorre(db, f, MEDIODIA + 5 * MIN)).leyo).toBe(true);

    const dia = await db.prepare('SELECT * FROM torre_dia WHERE fecha = ?').bind(jornada(MEDIODIA)).first();
    const choferes = JSON.parse(dia.choferes);
    expect(Object.keys(choferes).sort()).toEqual(['1', '2']);              // el depósito no es un chofer
    expect(choferes[1]).toMatchObject({ nombre: 'Lucas Roa', ent: 13, ne: 2, ultimo: MEDIODIA + 5 * MIN, primer: MEDIODIA + 5 * MIN });
    expect(choferes[2].ultimo).toBe(0);                                     // no se movió
    const { results } = await db.prepare('SELECT tipo, texto FROM torre_eventos ORDER BY id').all();
    expect(results).toEqual([{ tipo: 'ent', texto: 'entregó 3' }, { tipo: 'ne', texto: '1 no entregado' }]);
    expect(f.pedidos.nombres).toBe(1);                                      // los nombres se piden una vez
  });

  it('las cuentas internas del depósito no son choferes', async () => {
    const { noEsChofer } = await import('../src/torre.js');
    for (const n of ['CC CHICOS CHICOS', 'AAAAA AAAAA', 'CCCCC  CCCCC', 'BBBBB BBBBB', 'Fernando Dads', 'DD Deposito Deposito', 'DGT Diego Tomorrow', 'JRT jorgeramireztomorrow']) expect(noEsChofer(n)).toBe(true);
    for (const n of ['Lucas Roa', 'Ana Aaaa', 'Federico Prato']) expect(noEsChofer(n)).toBe(false);
  });

  it('nunca lee dos veces en menos de 5 minutos, ni de 3 a 8 de la mañana', async () => {
    const f = falso({ choferes: { 1: ch(40, 10, 1, 29) } });
    await leerTorre(db, f, MEDIODIA);
    expect(await leerTorre(db, f, MEDIODIA + 2 * MIN)).toMatchObject({ leyo: false });
    expect(await leerTorre(db, f, MEDIODIA + MIN_ENTRE_LECTURAS_MS - 1000)).toMatchObject({ leyo: false });
    expect(f.pedidos.enMano).toBe(1);
    const madrugada = Date.UTC(2026, 11, 5, 9, 0, 0);   // 6:00 de Argentina
    expect(await leerTorre(db, f, madrugada)).toMatchObject({ leyo: false, motivo: 'fuera de horario' });
    expect(f.pedidos.enMano).toBe(1);
  });

  it('lo de la madrugada es de la jornada anterior', () => {
    expect(jornada(Date.UTC(2026, 11, 5, 3, 30))).toBe('2026-12-04');     // 00:30 del 5 en Argentina
    expect(jornada(Date.UTC(2026, 11, 5, 15, 0))).toBe('2026-12-05');
  });

  it('corta solo cuando ya no queda nadie en la calle (dos lecturas seguidas)', async () => {
    const f = falso({ choferes: { 1: ch(40, 30, 1, 9) } });
    await leerTorre(db, f, MEDIODIA);
    f.estado.choferes = { 1: ch(40, 39, 1, 0) };
    await leerTorre(db, f, MEDIODIA + 5 * MIN);
    await leerTorre(db, f, MEDIODIA + 10 * MIN);
    expect(await leerTorre(db, f, MEDIODIA + 15 * MIN)).toMatchObject({ leyo: false, motivo: 'no queda nadie en la calle' });
    expect(f.pedidos.enMano).toBe(3);
  });

  it('a las 8, con restos del día anterior y nadie en la calle todavía, no corta', async () => {
    // Lo que pasó el 09/12: un chofer con 6 no entregados viejos y nadie en camino a las 8
    const f = falso({ choferes: { 1: ch(8, 0, 6, 0) } });
    for (let i = 0; i < 4; i++) expect((await leerTorre(db, f, MEDIODIA + i * 5 * MIN)).leyo).toBe(true);
    expect((await db.prepare('SELECT cortado FROM torre_dia').first()).cortado).toBe(0);
  });

  it('de madrugada Lightdata vacía En mano RUT: no se pisan los números del día', async () => {
    const f = falso({ choferes: { 1: ch(40, 35, 3, 2), 2: ch(30, 28, 2, 0) } });
    await leerTorre(db, f, MEDIODIA);
    // Un chofer deja de aparecer: queda con sus últimos números
    f.estado.choferes = { 1: ch(40, 36, 3, 1) };
    await leerTorre(db, f, MEDIODIA + 5 * MIN);
    let dia = await db.prepare('SELECT * FROM torre_dia').first();
    expect(JSON.parse(dia.choferes)[2]).toMatchObject({ ent: 28, ne: 2 });
    // Todo en 0: Lightdata cerró el día
    f.estado.choferes = { 1: ch(0, 0, 0, 0), 2: ch(0, 0, 0, 0) };
    expect(await leerTorre(db, f, MEDIODIA + 10 * MIN)).toMatchObject({ leyo: false, motivo: 'Lightdata ya cerró el día' });
    dia = await db.prepare('SELECT * FROM torre_dia').first();
    expect(dia.cortado).toBe(1);
    expect(JSON.parse(dia.choferes)).toMatchObject({ 1: { ent: 36, ne: 3 }, 2: { ent: 28, ne: 2 } });
  });

  it('a la mañana, sin reparto todavía, no corta', async () => {
    const f = falso({ choferes: { 1: ch(40, 0, 0, 0) } });
    for (let i = 0; i < 4; i++) expect((await leerTorre(db, f, MEDIODIA + i * 5 * MIN)).leyo).toBe(true);
  });

  it('lee los estados como vienen: en camino suma 2da visita y reprogramado; aparte, lo que está en planta', async () => {
    // Columnas: 1 en planta, 2 en camino, 11 en camino 2da visita, 12 en camino reprogramado, 5 entregado, 6 no entregado
    const f = falso({ choferes: { 1: ch(60, 2, 16, 2, { 1: 39, 11: 3, 12: 1, 5: 2, 6: 11, 10: 5 }) } });
    await leerTorre(db, f, MEDIODIA);
    let c = JSON.parse((await db.prepare('SELECT choferes FROM torre_dia').first()).choferes)[1];
    expect(c).toMatchObject({ camino: 6, planta: 39, est: { planta: 39, camino: 2, camino2: 3, reprogramado: 1, ent: 2, ne: 11, ne2: 5 } });
    expect(c.bat).toBeUndefined();   // la batería ya no se usa
    // Toca iniciar ruta: los de planta pasan a en camino
    f.estado.choferes = { 1: ch(60, 2, 16, 41, { 1: 0, 11: 3, 12: 1 }) };
    await leerTorre(db, f, MEDIODIA + 5 * MIN);
    c = JSON.parse((await db.prepare('SELECT choferes FROM torre_dia').first()).choferes)[1];
    expect(c).toMatchObject({ camino: 45, planta: 0 });
    const ev = await db.prepare("SELECT texto FROM torre_eventos WHERE tipo = 'ini'").first();
    expect(ev.texto).toBe('puso 39 paquetes en camino');
  });

  it('cuenta las direcciones que le faltan con la ruta del chofer, sin pasarse de 8 rutas por lectura', async () => {
    const ruta = {
      1: { estado_envio: '5', direccion: 'Mitre 100', localidad: 'Quilmes' },
      2: { estado_envio: '2', direccion: 'Lavalle 5', localidad: 'Quilmes' },
      3: { estado_envio: '2', direccion: 'Lavalle 5, Quilmes', localidad: 'Quilmes' },   // misma dirección
      4: { estado_envio: '11', direccion: 'Rivadavia 9', localidad: 'Bernal' },
    };
    const choferes = {}, rutas = {};
    for (let i = 1; i <= 10; i++) { choferes[i] = ch(4, 1, 0, 3); rutas[i] = ruta; }
    const nombres = Object.fromEntries(Object.keys(choferes).map((i) => [i, 'Chofer ' + i]));
    const f = falso({ choferes, rutas, nombres });
    await leerTorre(db, f, MEDIODIA);
    expect(f.pedidos.ruta).toBe(8);
    const dia = JSON.parse((await db.prepare('SELECT choferes FROM torre_dia').first()).choferes);
    expect(dia[1].dir).toMatchObject({ total: 3, faltan: 2, paq: 3 });
    // La siguiente: los 2 que faltaban; los demás recién en 30 minutos
    await leerTorre(db, f, MEDIODIA + 5 * MIN);
    expect(f.pedidos.ruta).toBe(10);
    await leerTorre(db, f, MEDIODIA + 10 * MIN);
    expect(f.pedidos.ruta).toBe(10);
  });

  it('anota cuándo sale cada chofer y lo que arrastra en camino de ayer', async () => {
    // Ayer: Martín terminó con 1 en camino; Jorge terminó todo
    await db.prepare("INSERT INTO torre_dia (fecha, choferes, ultima) VALUES ('2026-12-03', ?, 1)")
      .bind(JSON.stringify({ 1: { nombre: 'Lucas Roa', camino: 1, ent: 20 }, 2: { nombre: 'David Maciel', camino: 0, ent: 30 } })).run();
    // Hoy, primera lectura: Lucas sigue con 1 en camino (de ayer); David ya tiene 11 en camino de hoy; Mensajería JM en planta
    const f = falso({ choferes: { 1: ch(1, 0, 0, 1), 2: ch(11, 0, 0, 11), 4: ch(20, 0, 0, 0, { 1: 20 }) } });
    await leerTorre(db, f, MEDIODIA);
    let d = JSON.parse((await db.prepare('SELECT choferes FROM torre_dia WHERE fecha = ?').bind(jornada(MEDIODIA)).first()).choferes);
    expect(d[1]).toMatchObject({ deAyer: 1, salidas: [] });
    expect(d[2]).toMatchObject({ salidas: [{ en: MEDIODIA, antes: 1, base: 0, baseEnt: 0 }] });
    expect(d[2].deAyer).toBeUndefined();
    expect(d[4].salidas).toEqual([]);
    // JM toca iniciar ruta; David entrega, termina y a la tarde vuelve a salir
    f.estado.choferes = { 1: ch(1, 0, 0, 1), 2: ch(11, 11, 0, 0), 4: ch(20, 0, 0, 20, { 1: 0 }) };
    await leerTorre(db, f, MEDIODIA + 5 * MIN);
    f.estado.choferes = { 1: ch(1, 0, 0, 1), 2: ch(31, 11, 0, 20), 4: ch(20, 1, 0, 19, { 1: 0 }) };
    await leerTorre(db, f, MEDIODIA + 10 * MIN);
    d = JSON.parse((await db.prepare('SELECT choferes FROM torre_dia WHERE fecha = ?').bind(jornada(MEDIODIA)).first()).choferes);
    // La salida se confirma en la lectura siguiente (filtro de saltos): JM salió a los 5 y a los 10 sigue en camino
    expect(d[4].salidas).toEqual([{ en: MEDIODIA + 5 * MIN, base: 0, baseEnt: 0, prim: MEDIODIA + 10 * MIN }]);   // primera entrega a los 10 min
    expect(d[2].salidas).toHaveLength(1);
    expect(d[2].salidaProv).toEqual({ en: MEDIODIA + 10 * MIN, base: 11, baseEnt: 11 });   // en espera
    await leerTorre(db, f, MEDIODIA + 15 * MIN);
    d = JSON.parse((await db.prepare('SELECT choferes FROM torre_dia WHERE fecha = ?').bind(jornada(MEDIODIA)).first()).choferes);
    expect(d[2].salidas).toEqual([{ en: MEDIODIA, antes: 1, base: 0, baseEnt: 0, prim: MEDIODIA + 5 * MIN }, { en: MEDIODIA + 10 * MIN, base: 11, baseEnt: 11 }]);   // la 2da salida arranca con 11 hechos
    expect(d[2].salidaProv).toBeUndefined();
    expect(d[1]).toMatchObject({ deAyer: 1, salidas: [] });
    const { results } = await db.prepare("SELECT nombre, texto FROM torre_eventos WHERE tipo = 'ini' ORDER BY id").all();
    expect(results.map((x) => x.texto)).toEqual(['puso 20 paquetes en camino', 'salió a repartir a las 12:10 (20 en camino)']);
  });

  it('un no entregado de antes que le vuelven a asignar (lo marca otra persona a la mañana) es de otro día', async () => {
    const fichaCompleta = {
      historial: [{ estado: '6', fecha: '04/12/2026 12:03', quien: 'Lucas Roa' }],
      Observaciones: [{ fecha: '04/12/2026 12:03', observacion: 'nadie en domicilio', quien: 'Lucas Roa' }],
      imagenes: [{ nombre: 'img_1.jpg' }],
    };
    // 501: no entregado ayer por Lucas; hoy a las 9:09 Facundo se lo vuelve a asignar → de otro día
    const reasignado = { ...fichaCompleta, historial: [{ estado: '6', fecha: '03/12/2026 21:59', quien: 'Lucas Roa' }, { estado: '6', fecha: '04/12/2026 09:09', quien: 'Facundo Pilotti' }] };
    // 502: lo cargó Facundo hoy, sin no entregado de antes (al chofer le falló la app) → cuenta para el chofer
    const porElChofer = { ...fichaCompleta, historial: [{ estado: '6', fecha: '04/12/2026 13:00', quien: 'Facundo Pilotti' }] };
    const f = falso({
      choferes: { 1: ch(40, 10, 0, 30) },
      rutas: { 1: { 501: { estado_envio: '6' }, 502: { estado_envio: '6' }, 503: { estado_envio: '6' } } },
      fichas: { 501: reasignado, 502: porElChofer, 503: fichaCompleta },
    });
    await leerTorre(db, f, MEDIODIA);
    f.estado.choferes = { 1: ch(40, 10, 3, 27) };
    await leerTorre(db, f, MEDIODIA + 5 * MIN);
    const { results } = await db.prepare('SELECT did, cumple, motivo FROM torre_ne ORDER BY did').all();
    expect(results[0]).toEqual({ did: '501', cumple: 'anterior', motivo: 'no entregado del 03/12: se lo volvieron a asignar (lo marcó Facundo Pilotti)' });
    expect(results[1].cumple).not.toBe('anterior');
    expect(results[2].cumple).toBe('si');
    const { torre } = await conTorre();
    const d = await torre({ action: 'torre_datos', fecha: jornada(MEDIODIA) });
    expect(d.ne.map((x) => x.did).sort()).toEqual(['502', '503']);
    expect(d.neAnteriores.map((x) => x.did)).toEqual(['501']);
    expect(d.choferes[0]).toMatchObject({ ne: 2 });
    // Lo entrega en la 2da visita: queda anotado (sigue siendo de otro día, no se mezcla)
    f.estado.rutas[1][501] = { estado_envio: '9' };
    f.estado.choferes = { 1: ch(40, 11, 2, 27) };
    await leerTorre(db, f, MEDIODIA + 40 * MIN);
    const fila = await db.prepare("SELECT cumple, final, final_quien FROM torre_ne WHERE did = '501'").first();
    expect(fila).toEqual({ cumple: 'anterior', final: 'entregado', final_quien: 'Lucas Roa' });
  });

  it('un no entregado viejo que le reasignan no cuenta como salida', async () => {
    const f = falso({ choferes: { 1: ch(2, 0, 1, 0) } });
    await leerTorre(db, f, MEDIODIA);
    f.estado.choferes = { 1: ch(3, 0, 2, 0) };   // sube el no entregado sin bajar el en camino
    await leerTorre(db, f, MEDIODIA + 5 * MIN);
    f.estado.choferes = { 1: ch(3, 1, 2, 0) };   // le marcan un entregado desde la oficina, sin nada en camino
    await leerTorre(db, f, MEDIODIA + 10 * MIN);
    const c = JSON.parse((await db.prepare('SELECT choferes FROM torre_dia').first()).choferes)[1];
    expect(c).toMatchObject({ salidas: [], primer: 0 });
  });

  it('el turno fijo de cada chofer se guarda, se ve en los datos y se puede sacar', async () => {
    const { torre, nume } = await conTorre();
    expect((await torre({ action: 'torre_turno', cid: '1', turno: 'Mediodía', nombre: 'Lucas Roa' })).ok).toBe(true);
    expect(await torre({ action: 'torre_turno', cid: '1', turno: 'Noche' })).toMatchObject({ ok: false });
    expect(await nume({ action: 'torre_turno', cid: '1', turno: 'Tarde' })).toMatchObject({ ok: false });
    expect((await torre({ action: 'torre_datos' })).turnos).toEqual({ 1: 'Mediodía' });
    await torre({ action: 'torre_turno', cid: '1', turno: '' });
    expect((await torre({ action: 'torre_datos' })).turnos).toEqual({});
  });

  it('si Lightdata pide esperar, lo anota y no rompe nada', async () => {
    const f = falso({ choferes: {} });
    f.enMano = async () => ({ estado: false });
    expect(await leerTorre(db, f, MEDIODIA)).toMatchObject({ leyo: false });
    const dia = await db.prepare('SELECT mensaje FROM torre_dia').first();
    expect(dia.mensaje).toContain('exceso de solicitudes');
  });
});

describe('torre: memoria por paquete y filtro de saltos', () => {
  const datosDe = async () => JSON.parse((await db.prepare('SELECT choferes FROM torre_dia WHERE fecha = ?').bind(jornada(MEDIODIA)).first()).choferes);

  it('los no entregados de otro día que le asignan no son suyos ni cuentan como trabajo, y se anotan sin pedir fichas', async () => {
    // Ayer, 900-902 estuvieron en la calle
    await db.prepare("INSERT INTO torre_dia (fecha, choferes, ultima, paquetes) VALUES ('2026-12-03', '{}', 1, ?)")
      .bind(JSON.stringify({ 900: ['7', 'h', 1], 901: ['7', 'h', 1], 902: ['7', 'h', 1] })).run();
    const f = falso({ choferes: { 1: ch(2, 0, 0, 0, { 1: 2 }) }, envios: { 1: [10, 11] } });
    await leerTorre(db, f, MEDIODIA);
    // A la mañana se los asignan ya no entregados
    f.estado.choferes = { 1: ch(5, 0, 3, 0, { 1: 2 }) };
    f.estado.envios = { 1: [10, 11, 900, 901, 902] };
    f.estado.rutas = { 1: { 900: { estado_envio: '6' }, 901: { estado_envio: '6' }, 902: { estado_envio: '6' }, 10: { estado_envio: '1' }, 11: { estado_envio: '1' } } };
    await leerTorre(db, f, MEDIODIA + 5 * MIN);
    const c = (await datosDe())[1];
    expect(c).toMatchObject({ neTraido: 3, viejos: 3, salidas: [], ultimo: 0 });
    const { results: ev } = await db.prepare("SELECT tipo FROM torre_eventos WHERE tipo = 'ne'").all();
    expect(ev).toEqual([]);                                   // no es "3 no entregados" suyos
    const ne = (await db.prepare("SELECT did, cumple FROM torre_ne ORDER BY did").all()).results;
    expect(ne.map((x) => x.cumple)).toEqual(['anterior', 'anterior', 'anterior']);
    expect(f.pedidos.ficha).toBe(0);                          // sin cargar a Lightdata
    const { torre } = await conTorre();
    const d = await torre({ action: 'torre_datos', fecha: jornada(MEDIODIA) });
    expect(d.choferes[0]).toMatchObject({ ne: 0, neLightdata: 3 });
  });

  it('paquetes en camino que le pasan desde otro chofer no son una salida; queda en la actividad de quien reparte', async () => {
    const f = falso({ choferes: { 1: ch(1, 0, 0, 0, { 1: 1 }), 2: ch(3, 0, 0, 3) }, envios: { 1: [10], 2: [20, 21, 22] } });
    await leerTorre(db, f, MEDIODIA);
    f.estado.choferes = { 1: ch(3, 0, 0, 2, { 1: 1 }), 2: ch(1, 0, 0, 1) };
    f.estado.envios = { 1: [10, 21, 22], 2: [20] };
    await leerTorre(db, f, MEDIODIA + 5 * MIN);
    f.estado.choferes = { 1: ch(3, 0, 0, 2, { 1: 1 }), 2: ch(1, 1, 0, 0) };
    await leerTorre(db, f, MEDIODIA + 10 * MIN);
    const d = await datosDe();
    expect(d[1]).toMatchObject({ caminoTraido: 2, salidas: [] });
    expect(d[1].salidaProv).toBeUndefined();
    expect(d[2].ultimo).toBe(MEDIODIA + 10 * MIN);             // que le saquen paquetes no es moverse; entregar sí
    const { results } = await db.prepare("SELECT cid, texto FROM torre_eventos WHERE tipo = 'asig'").all();
    expect(results).toEqual([{ cid: '2', texto: 'le sacaron 2 paquetes (2 a Lucas Roa)' }]);
  });

  it('un no entregado que pasa a otro chofer: se anota quién lo tiene y si lo entrega', async () => {
    const f = falso({ choferes: { 1: ch(1, 0, 0, 1), 2: ch(2, 1, 0, 1) }, envios: { 1: [10], 2: [20, 21] } });
    await leerTorre(db, f, MEDIODIA);
    await db.prepare(`INSERT INTO torre_ne (fecha, did, cid, chofer, estado, cumple, motivo, detectado) VALUES (?, '21', '2', 'David Maciel', 'No entregado', 'si', '', 1)`).bind(jornada(MEDIODIA)).run();
    f.estado.choferes = { 1: ch(2, 0, 0, 2), 2: ch(1, 1, 0, 0) };
    f.estado.envios = { 1: [10, 21], 2: [20] };
    f.estado.rutas = { 1: { 10: { estado_envio: '2' }, 21: { estado_envio: '2' } } };
    await leerTorre(db, f, MEDIODIA + 5 * MIN);
    expect(await db.prepare("SELECT final, final_quien FROM torre_ne WHERE did = '21'").first()).toEqual({ final: 'otro', final_quien: 'Lucas Roa' });
    f.estado.rutas = { 1: { 10: { estado_envio: '2' }, 21: { estado_envio: '5' } } };
    f.estado.choferes = { 1: ch(2, 1, 0, 1), 2: ch(1, 1, 0, 0) };
    await leerTorre(db, f, MEDIODIA + 40 * MIN);
    expect(await db.prepare("SELECT final, final_quien FROM torre_ne WHERE did = '21'").first()).toEqual({ final: 'entregado', final_quien: 'Lucas Roa' });
  });

  it('si los entregados bajan, espera una lectura; si se repite, lo toma', async () => {
    const f = falso({ choferes: { 1: ch(30, 20, 0, 10) } });
    await leerTorre(db, f, MEDIODIA);
    f.estado.choferes = { 1: ch(30, 15, 0, 15) };
    await leerTorre(db, f, MEDIODIA + 5 * MIN);
    expect((await datosDe())[1]).toMatchObject({ ent: 20, camino: 10, raro: { en: MEDIODIA + 5 * MIN } });
    f.estado.choferes = { 1: ch(30, 21, 0, 9) };                 // fue un error de un rato: vuelve
    await leerTorre(db, f, MEDIODIA + 10 * MIN);
    expect((await datosDe())[1]).toMatchObject({ ent: 21, camino: 9 });
    expect((await datosDe())[1].raro).toBeUndefined();
    f.estado.choferes = { 1: ch(30, 18, 0, 12) };
    await leerTorre(db, f, MEDIODIA + 15 * MIN);
    f.estado.choferes = { 1: ch(30, 18, 0, 12) };
    await leerTorre(db, f, MEDIODIA + 20 * MIN);
    expect((await datosDe())[1]).toMatchObject({ ent: 18 });       // se repitió: era cierto
    const { results } = await db.prepare("SELECT texto FROM torre_eventos WHERE tipo = 'raro' ORDER BY id").all();
    expect(results.map((x) => x.texto)).toEqual([
      'Lightdata le bajó los entregados de 20 a 15: se espera la próxima lectura para confirmarlo',
      'Lightdata le bajó los entregados de 21 a 18: se espera la próxima lectura para confirmarlo',
      'se confirmó: Lightdata le bajó los entregados de 21 a 18']);
  });

  it('una salida que dura una sola lectura no cuenta', async () => {
    const f = falso({ choferes: { 1: ch(10, 0, 0, 0, { 1: 10 }) } });
    await leerTorre(db, f, MEDIODIA);
    f.estado.choferes = { 1: ch(10, 0, 0, 10, { 1: 0 }) };
    await leerTorre(db, f, MEDIODIA + 5 * MIN);
    f.estado.choferes = { 1: ch(10, 0, 0, 0, { 1: 10 }) };     // Lightdata los volvió a planta
    await leerTorre(db, f, MEDIODIA + 10 * MIN);
    const c = (await datosDe())[1];
    expect(c.salidas).toEqual([]);
    expect(c.salidaProv).toBeUndefined();
  });

  it('si de golpe desaparece más de la mitad de los paquetes, espera la próxima lectura', async () => {
    const f = falso({ choferes: { 1: ch(60, 10, 0, 50), 2: ch(40, 0, 0, 40) } });
    await leerTorre(db, f, MEDIODIA);
    f.estado.choferes = { 1: ch(20, 10, 0, 10), 2: ch(0, 0, 0, 0) };
    expect(await leerTorre(db, f, MEDIODIA + 5 * MIN)).toMatchObject({ leyo: false, motivo: 'lectura rara: se espera la próxima' });
    expect((await datosDe())[1]).toMatchObject({ asig: 60 });
    expect(await leerTorre(db, f, MEDIODIA + 10 * MIN)).toMatchObject({ leyo: true });
    expect((await datosDe())[1]).toMatchObject({ asig: 20 });
  });
});

describe('torre: no entregados', () => {
  const fichaCompleta = {
    historial: [{ estado: '6', fecha: '04/12/2026 12:03', quien: 'Lucas  Roa', ilat: '-34.6', ilong: '-58.4' }],
    Observaciones: [{ fecha: '04/12/2026 12:03', observacion: 'nadie en domicilio', quien: 'Lucas Roa' }],
    imagenes: [{ nombre: 'img_1.jpg', url: 'https://files.lightdata.app/upload/12/111/img_1.jpg' }],
  };

  it('trae la ficha solo de los choferes a los que les subió el contador', async () => {
    const f = falso({
      choferes: { 1: ch(40, 10, 0, 30), 2: ch(30, 5, 0, 25) },
      rutas: { 1: { 111: { estado_envio: '6', direccion: 'Mitre 100', localidad: 'Quilmes', cliente: 'NUME' }, 112: { estado_envio: '2' } } },
      fichas: { 111: fichaCompleta },
    });
    await leerTorre(db, f, MEDIODIA);
    expect(f.pedidos).toMatchObject({ ruta: 2, ficha: 0 });                 // las rutas, para contar direcciones; ninguna ficha
    f.estado.choferes = { 1: ch(40, 10, 1, 29), 2: ch(30, 6, 0, 24) };
    await leerTorre(db, f, MEDIODIA + 5 * MIN);
    expect(f.pedidos).toMatchObject({ ruta: 3, ficha: 1 });                 // solo Lucas, solo el no entregado
    const ne = await db.prepare('SELECT * FROM torre_ne').first();
    expect(ne).toMatchObject({ did: '111', cid: '1', chofer: 'Lucas Roa', estado: 'No entregado', direccion: 'Mitre 100', hora: '12:03', cumple: 'si', nuevo: 1 });
    expect(JSON.parse(ne.fotos)).toEqual(['https://files.lightdata.app/upload/12/envios/111/img_1.jpg']);
    expect(JSON.parse(ne.obs)).toEqual(['nadie en domicilio']);
    // En la lectura siguiente no se vuelve a pedir
    f.estado.choferes = { 1: ch(40, 11, 1, 28), 2: ch(30, 6, 0, 24) };
    await leerTorre(db, f, MEDIODIA + 10 * MIN);
    expect(f.pedidos).toMatchObject({ ruta: 3, ficha: 1 });
  });

  it('los no entregados que ya estaban se repasan de a poco', async () => {
    const choferes = {};
    for (let i = 1; i <= 7; i++) choferes[i] = ch(20, 19, 1, 0);   // sin paquetes en camino: no se miran direcciones
    const nombres = Object.fromEntries(Object.keys(choferes).map((i) => [i, 'Chofer ' + i]));
    const f = falso({ choferes, nombres });
    await leerTorre(db, f, MEDIODIA);
    expect(f.pedidos.ruta).toBe(3);
    await leerTorre(db, f, MEDIODIA + 5 * MIN);
    expect(f.pedidos.ruta).toBe(6);
    await leerTorre(db, f, MEDIODIA + 10 * MIN);
    expect(f.pedidos.ruta).toBe(7);
    await leerTorre(db, f, MEDIODIA + 15 * MIN);
    expect(f.pedidos.ruta).toBe(7);                                         // ya están todos repasados
  });

  it('cierre del día: vuelve a mirar los incompletos de a poco y deja el día cerrado', async () => {
    const fecha = jornada(MEDIODIA);
    await db.prepare("INSERT INTO torre_dia (fecha, choferes, ultima, intento, cortado) VALUES (?, '{}', ?, ?, 1)").bind(fecha, MEDIODIA, MEDIODIA).run();
    const ne = (did, cumple) => db.prepare(`INSERT INTO torre_ne (fecha, did, cid, chofer, estado, cumple, motivo, detectado) VALUES (?, ?, '1', 'Lucas Roa', 'No entregado', ?, ?, ?)`)
      .bind(fecha, did, cumple, cumple === 'no' ? 'falta observación del chofer' : '', MEDIODIA);
    await db.batch([ne('111', 'no'), ne('112', 'no'), ne('113', 'si')]);
    // 111: el chofer completó después; 112: sigue sin observación; 113: completo (se mira igual: por si después se entregó)
    const f = falso({ choferes: {}, fichas: { 111: fichaCompleta, 112: { ...fichaCompleta, Observaciones: [] } } });
    const { cierreTorre } = await import('../src/torre.js');
    // Una sola ficha libre en esta corrida
    expect(await cierreTorre(db, f, MEDIODIA + 5 * MIN, 1)).toMatchObject({ cerro: false, revisados: 1, quedan: 2 });
    // Antes de 5 minutos no vuelve a pedir
    expect(await cierreTorre(db, f, MEDIODIA + 6 * MIN, 12)).toMatchObject({ cerro: false, motivo: 'todavía no pasaron 5 minutos' });
    expect(await cierreTorre(db, f, MEDIODIA + 10 * MIN, 12)).toMatchObject({ cerro: true, revisados: 2 });
    expect(f.pedidos.ficha).toBe(3);
    const { results } = await db.prepare('SELECT did, cumple, revisado FROM torre_ne ORDER BY did').all();
    expect(results.map((x) => [x.did, x.cumple, x.revisado > 0])).toEqual([['111', 'si', true], ['112', 'no', true], ['113', 'si', true]]);
    const dia = await db.prepare('SELECT cierre, cierre_en FROM torre_dia').first();
    expect(dia).toMatchObject({ cierre: 'cerrado', cierre_en: MEDIODIA + 10 * MIN });
    // Cerrado: no se mira más
    expect(await cierreTorre(db, f, MEDIODIA + 20 * MIN, 12)).toMatchObject({ cerro: false, motivo: 'no hay días para cerrar' });
    expect(f.pedidos.ficha).toBe(3);
  });

  it('los no entregados de otro día que vuelven a la ruta no cuentan para hoy ni dan alerta', async () => {
    // Lo que pasó el 09/12: a las 8 la ruta de Diego traía no entregados del día anterior
    const viejo = { ...fichaCompleta, historial: [{ estado: '6', fecha: '03/12/2026 18:12', quien: 'Lucas Roa' }], Observaciones: [] };
    const f = falso({
      choferes: { 1: ch(40, 0, 2, 40) },
      rutas: { 1: { 201: { estado_envio: '6', direccion: 'Viejo 1' }, 202: { estado_envio: '6', direccion: 'Viejo 2' } } },
      fichas: { 201: viejo, 202: viejo, 203: fichaCompleta },
    });
    await leerTorre(db, f, MEDIODIA);
    const { results } = await db.prepare('SELECT did, cumple, nuevo FROM torre_ne ORDER BY did').all();
    expect(results).toEqual([{ did: '201', cumple: 'anterior', nuevo: 0 }, { did: '202', cumple: 'anterior', nuevo: 0 }]);
    // Hoy no entregó nada todavía: 0 no entregados, aunque En mano RUT diga 2
    const { torre } = await conTorre();
    let d = await torre({ action: 'torre_datos', fecha: jornada(MEDIODIA) });
    expect(d.ne).toHaveLength(0);
    expect(d.neOtroDia).toBe(2);
    expect(d.choferes[0]).toMatchObject({ ne: 0, neLightdata: 2 });
    // Sale y marca un no entregado de hoy
    f.estado.choferes = { 1: ch(40, 5, 3, 32) };
    f.estado.rutas[1][203] = { estado_envio: '6', direccion: 'Mitre 100' };
    await leerTorre(db, f, MEDIODIA + 5 * MIN);
    d = await torre({ action: 'torre_datos', fecha: jornada(MEDIODIA) });
    expect(d.ne.map((x) => x.did)).toEqual(['203']);
    expect(d.choferes[0]).toMatchObject({ ne: 1, ent: 5 });
  });

  it('un no entregado que después se entrega (él en otra visita u otro chofer) deja de contar', async () => {
    const f = falso({
      choferes: { 1: ch(40, 10, 0, 30), 2: ch(30, 5, 0, 25) },
      rutas: { 1: { 111: { estado_envio: '6', direccion: 'Mitre 100' }, 112: { estado_envio: '6', direccion: 'Lavalle 5' } } },
      fichas: { 111: fichaCompleta, 112: fichaCompleta },
    });
    await leerTorre(db, f, MEDIODIA);
    f.estado.choferes = { 1: ch(40, 10, 2, 28), 2: ch(30, 5, 0, 25) };
    await leerTorre(db, f, MEDIODIA + 5 * MIN);
    expect((await db.prepare('SELECT count(*) n FROM torre_ne').first()).n).toBe(2);
    // 111: Lucas lo entrega en otra visita. 112: se lo pasan a David, que lo entrega
    f.estado.rutas[1] = { 111: { estado_envio: '9', direccion: 'Mitre 100' } };
    f.estado.fichas[112] = { ...fichaCompleta, historial: [...fichaCompleta.historial, { estado: '5', fecha: '04/12/2026 15:40', quien: 'David Maciel' }] };
    f.estado.choferes = { 1: ch(39, 11, 0, 28), 2: ch(31, 6, 0, 25) };
    await leerTorre(db, f, MEDIODIA + 40 * MIN);   // pasaron 30 min: se vuelve a mirar su ruta
    let filas = (await db.prepare('SELECT did, final, final_quien FROM torre_ne ORDER BY did').all()).results;
    expect(filas).toEqual([{ did: '111', final: 'entregado', final_quien: 'Lucas Roa' }, { did: '112', final: 'mirar', final_quien: '' }]);
    // La ficha del que ya no está en su ruta dice quién lo entregó
    const { cierreTorre } = await import('../src/torre.js');
    await cierreTorre(db, f, MEDIODIA + 41 * MIN, 12);
    filas = (await db.prepare('SELECT did, final, final_quien, final_hora FROM torre_ne ORDER BY did').all()).results;
    expect(filas[1]).toEqual({ did: '112', final: 'entregado', final_quien: 'David Maciel', final_hora: '15:40' });
    // Ya no cuentan como no entregados de Lucas
    const { torre } = await conTorre();
    const d = await torre({ action: 'torre_datos', fecha: jornada(MEDIODIA) });
    expect(d.choferes.find((c) => c.id === '1')).toMatchObject({ ne: 0 });
  });

  it('lo marcado para volver a mirar se relee primero, con las fichas libres', async () => {
    const fecha = jornada(MEDIODIA);
    await db.prepare("INSERT INTO torre_dia (fecha, choferes, ultima, intento) VALUES (?, '{}', ?, ?)").bind(fecha, MEDIODIA, MEDIODIA).run();
    const fila = (did) => db.prepare(`INSERT INTO torre_ne (fecha, did, cid, chofer, estado, cumple, motivo, detectado) VALUES (?, ?, '1', 'Lucas Roa', 'No entregado', 'releer', '', ?)`).bind(fecha, did, MEDIODIA);
    await db.batch([fila('301'), fila('302')]);
    const viejo = { ...fichaCompleta, historial: [{ estado: '6', fecha: '01/12/2026 11:00', quien: 'Lucas Roa' }] };
    const f = falso({ choferes: {}, fichas: { 301: fichaCompleta, 302: viejo } });
    const { cierreTorre } = await import('../src/torre.js');
    expect(await cierreTorre(db, f, MEDIODIA + MIN, 12)).toMatchObject({ motivo: 'releyendo', releidos: 2 });
    const { results } = await db.prepare('SELECT did, cumple, revisado FROM torre_ne ORDER BY did').all();
    expect(results).toEqual([{ did: '301', cumple: 'si', revisado: 0 }, { did: '302', cumple: 'anterior', revisado: 0 }]);
  });

  it('el día de hoy no se cierra mientras hay reparto', async () => {
    const fecha = jornada(MEDIODIA);
    await db.prepare("INSERT INTO torre_dia (fecha, choferes, ultima, intento, cortado) VALUES (?, '{}', ?, ?, 0)").bind(fecha, MEDIODIA, MEDIODIA).run();
    const { cierreTorre } = await import('../src/torre.js');
    expect(await cierreTorre(db, falso({ choferes: {} }), MEDIODIA + 5 * MIN)).toMatchObject({ cerro: false, motivo: 'no hay días para cerrar' });
  });

  it('la regla de foto y observación es la del motor', () => {
    expect(clasificar(fichaCompleta, '04/12', 'Lucas Roa').cumple).toBe('si');
    expect(clasificar({ ...fichaCompleta, imagenes: [] }, '04/12', 'Lucas Roa')).toMatchObject({ cumple: 'no', motivo: 'falta foto' });
    expect(clasificar({ ...fichaCompleta, Observaciones: [{ ...fichaCompleta.Observaciones[0], observacion: 'mal geolocalizado' }] }, '04/12', 'Lucas Roa').cumple).toBe('revisar');
  });
});

describe('torre: trabajo en equipo', () => {
  it('tomar, soltar y pasar choferes solo a gente con la torre', async () => {
    const { torre, lu } = await conTorre();
    expect((await torre({ action: 'torre_asignar', cids: ['1', '2'], usuario: 'beto.planet' })).ok).toBe(true);
    expect((await lu({ action: 'torre_asignar', cids: ['2'], usuario: 'lu.planet' })).ok).toBe(true);
    expect(await torre({ action: 'torre_asignar', cids: ['3'], usuario: 'nico.nume' })).toMatchObject({ ok: false });
    let d = await lu({ action: 'torre_datos' });
    expect(d.asignaciones).toEqual({ 1: 'beto.planet', 2: 'lu.planet' });
    expect(d.equipo.map((u) => u.usuario).sort()).toEqual(['beto.planet', 'lu.planet']);
    await crearUsuario('pc-planet', { team: 'planet', nombre: 'PC' });
    await db.prepare("UPDATE usuarios SET torre = 1 WHERE usuario = 'pc-planet'").run();
    expect((await lu({ action: 'torre_datos' })).equipo.map((u) => u.usuario)).not.toContain('pc-planet');
    expect(d.equipo.find((u) => u.usuario === 'lu.planet').conectado).toBe(true);
    await torre({ action: 'torre_asignar', cids: ['1'], usuario: '' });
    d = await lu({ action: 'torre_datos' });
    expect(d.asignaciones).toEqual({ 2: 'lu.planet' });
  });

  it('una alerta la ve una sola persona y al resolverla queda qué se hizo', async () => {
    const { torre, lu } = await conTorre();
    expect((await torre({ action: 'torre_alerta', alerta: 'parado1', que: 'tomar' })).ok).toBe(true);
    expect(await lu({ action: 'torre_alerta', alerta: 'parado1', que: 'tomar' })).toMatchObject({ ok: false, error: 'Ya la está viendo beto.planet' });
    expect(await lu({ action: 'torre_alerta', alerta: 'parado1', que: 'soltar' })).toMatchObject({ ok: false });
    expect(await lu({ action: 'torre_alerta', alerta: 'parado1', que: 'resolver', accion: 'cualquiera' })).toMatchObject({ ok: false, error: 'Elegí qué se hizo' });
    expect((await lu({ action: 'torre_alerta', alerta: 'parado1', que: 'resolver', accion: 'Falsa alarma', nota: 'sincroniza de a tandas' })).ok).toBe(true);
    const a = (await torre({ action: 'torre_datos' })).alertas.parado1;
    expect(a).toMatchObject({ tomada_por: 'beto.planet', resuelta_por: 'lu.planet', accion: 'Falsa alarma', nota: 'sincroniza de a tandas' });
    expect(await torre({ action: 'torre_alerta', alerta: 'parado1', que: 'resolver', accion: 'Otro' })).toMatchObject({ ok: false });
    expect((await torre({ action: 'torre_alerta', alerta: 'parado1', que: 'reabrir' })).ok).toBe(true);
  });
});

describe('torre: zonas', () => {
  it('"SUR 7 - Z5" es la zona SUR 7 de la región SUR', () => {
    expect(zonaLimpia('SUR 7 - Z5')).toEqual({ zona: 'SUR 7', region: 'SUR' });
    expect(zonaLimpia('caba 3 - z1')).toEqual({ zona: 'CABA 3', region: 'CABA' });
    expect(zonaLimpia('')).toEqual({ zona: '', region: '' });
  });

  it('lee el listado de a una página por lectura y le pone a cada chofer su zona principal', async () => {
    const f = falso({ choferes: { 1: ch(40, 10, 0, 30), 2: ch(30, 5, 0, 25) } });
    const paginas = [
      [{ cid: '1', zona: 'SUR 7 - Z5' }, { cid: '1', zona: 'SUR 7 - Z5' }, { cid: '2', zona: 'CABA 3 - Z1' }],
      [{ cid: '1', zona: 'SUR 8 - Z5' }, { cid: '2', zona: 'CABA 3 - Z1' }],
    ];
    f.pedidos.asignados = 0;
    f.asignados = async (fecha, pagina) => { f.pedidos.asignados++; f.fecha = fecha; return { filas: paginas[pagina - 1], paginas: 2 }; };
    await leerTorre(db, f, MEDIODIA);
    expect(f.pedidos.asignados).toBe(1);
    expect(f.fecha).toBe('04/12/2026');
    await leerTorre(db, f, MEDIODIA + 5 * MIN);
    expect(f.pedidos.asignados).toBe(2);
    let lu = await entrarConTorre();
    const d = await lu({ action: 'torre_datos', fecha: '2026-12-04' });
    expect(d.choferes.find((c) => c.id === '1')).toMatchObject({ zona: 'SUR 7', region: 'SUR' });
    expect(d.choferes.find((c) => c.id === '2')).toMatchObject({ zona: 'CABA 3', region: 'CABA' });
    // Ya están todos con zona: no se vuelve a leer el listado
    await leerTorre(db, f, MEDIODIA + 10 * MIN);
    await leerTorre(db, f, MEDIODIA + 90 * MIN);
    expect(f.pedidos.asignados).toBe(2);
    // Aparece un chofer sin zona: se vuelve a mirar, pero no antes de una hora desde la última vez
    f.estado.choferes = { ...f.estado.choferes, 5: ch(20, 0, 0, 20) };
    await leerTorre(db, f, MEDIODIA + 95 * MIN);
    expect(f.pedidos.asignados).toBe(3);
  });
});

async function entrarConTorre() {
  await crearUsuario('zoe.planet', { team: 'planet', nombre: 'Zoe' });
  await db.prepare("UPDATE usuarios SET torre = 1 WHERE usuario = 'zoe.planet'").run();
  return entrar('zoe.planet');
}

describe('torre: resumen del día', () => {
  it('guarda quién seguía a cada chofer ese día y marca el día como cerrado', async () => {
    const f = falso({ choferes: { 1: ch(40, 38, 2, 0), 2: ch(30, 30, 0, 0) } });
    const lu = await entrarConTorre();
    await lu({ action: 'torre_asignar', cids: ['1'], usuario: 'zoe.planet' });
    await leerTorre(db, f, MEDIODIA);
    await leerTorre(db, f, MEDIODIA + 5 * MIN);                           // segunda sin nadie en la calle: cierra
    await lu({ action: 'torre_asignar', cids: ['1'], usuario: '' });        // al otro día ya no lo sigue
    const d = await lu({ action: 'torre_datos', fecha: '2026-12-04' });
    expect(d).toMatchObject({ fecha: '2026-12-04', cerrado: true, asignaciones: { 1: 'zoe.planet' } });
    expect(d.dias).toContain('2026-12-04');
    expect(d.choferes).toHaveLength(2);
  });
});

describe('torre: reporte de fin de ruta', () => {
  it('se ve, se pide una vez, la PC lo toma de la cola y lo marca enviado', async () => {
    // El día de hoy, cargado directo (el lector no lee de 3 a 8 y la prueba puede correr a cualquier hora)
    const choferes = { 1: { nombre: 'Lucas Roa', tipo: 'chofer', asig: 40, ent: 37, ne: 3, camino: 0, ultimo: Date.now() - 20 * MIN, primer: Date.now() - 8 * 60 * MIN } };
    await db.prepare('INSERT INTO torre_dia (fecha, choferes, ultima, intento) VALUES (?, ?, ?, ?)').bind(jornada(Date.now()), JSON.stringify(choferes), Date.now(), Date.now()).run();
    const lu = await entrarConTorre();
    const ver = await lu({ action: 'torre_reporte', cid: '1', que: 'ver' });
    expect(ver.ok).toBe(true);
    expect(ver.html).toContain('¡Terminaste la ruta, Lucas!');
    expect(ver.html).toContain('93%');
    const pedido = await lu({ action: 'torre_reporte', cid: '1', que: 'pedir' });
    expect(pedido.ok).toBe(true);
    expect(await lu({ action: 'torre_reporte', cid: '1', que: 'pedir' })).toMatchObject({ ok: false, error: 'Ya está pedido, esperando que salga' });
    const cola = await lu({ action: 'torre_reportes_cola' });
    expect(cola.pendientes).toHaveLength(1);
    expect(cola.pendientes[0]).toMatchObject({ cid: '1', chofer: 'Lucas Roa', pedido_por: 'zoe.planet' });
    // La tarjeta se abre por su clave, sin sesión
    const tarjeta = await llamarRuta('/reporte/' + pedido.clave);
    expect(tarjeta.status).toBe(200);
    expect(await tarjeta.text()).toContain('Lucas');
    expect((await llamarRuta('/reporte/' + '0'.repeat(32))).status).toBe(404);
    expect((await lu({ action: 'torre_reporte_marcar', clave: pedido.clave, estado: 'enviado' })).ok).toBe(true);
    expect((await lu({ action: 'torre_reportes_cola' })).pendientes).toHaveLength(0);
    const d = await lu({ action: 'torre_datos' });
    expect(d.reportes[1]).toMatchObject({ estado: 'enviado', pedido_por: 'zoe.planet' });
    expect(await lu({ action: 'torre_reporte', cid: '1', que: 'pedir' })).toMatchObject({ ok: false, error: 'El reporte de hoy ya se mandó' });
  });

  it('el reporte se manda solo 40 minutos después de terminar, salvo que le falte su turno o lo cancelen', async () => {
    const { reportesAutomaticos } = await import('../src/torre_reporte.js');
    const ahora = Date.now(), M = 60000, fecha = jornada(ahora);
    const hAR = new Date(ahora - 3 * 3600000).getUTCHours();
    if (hAR >= 3 && hAR < 8) return;   // de 3 a 8 la torre no hace nada (la prueba usa la hora real)
    const base = { tipo: 'chofer', asig: 40, ent: 38, ne: 2, camino: 0, planta: 0, primer: ahora - 300 * M };
    const choferes = {
      1: { ...base, nombre: 'Lucas Roa', ultimo: ahora - 45 * M, salidas: [{ en: ahora - 300 * M }] },        // terminó hace 45 min → sale
      2: { ...base, nombre: 'Ana Gil', ultimo: ahora - 20 * M, salidas: [{ en: ahora - 300 * M }] },          // hace 20 min → espera
      3: { ...base, nombre: 'Juan Paz', ultimo: ahora - 60 * M, salidas: [{ en: ahora - 300 * M }], camino: 5 },   // sigue en la calle
      4: { ...base, nombre: 'Leo Sur', ultimo: ahora - 60 * M, salidas: [{ en: ahora - 300 * M }] },          // lo cancelaron
      5: { ...base, nombre: 'Mensajeria JM', tipo: 'logistica', ultimo: ahora - 60 * M, salidas: [{ en: ahora - 300 * M }] },
    };
    await db.prepare('INSERT INTO torre_dia (fecha, choferes, ultima, intento) VALUES (?, ?, ?, ?)').bind(fecha, JSON.stringify(choferes), ahora, ahora).run();
    const lu = await entrarConTorre();
    expect((await lu({ action: 'torre_reporte', cid: '4', que: 'cancelar' })).ok).toBe(true);
    expect(await reportesAutomaticos(db, ahora)).toEqual({ encolados: 1 });
    const { results } = await db.prepare('SELECT cid, estado, pedido_por FROM torre_reportes ORDER BY cid').all();
    expect(results).toEqual([{ cid: '1', estado: 'pendiente', pedido_por: 'automático' }, { cid: '4', estado: 'cancelado', pedido_por: 'zoe.planet' }]);
    // No se repite mientras está en la cola
    expect(await reportesAutomaticos(db, ahora + 5 * M)).toEqual({ encolados: 0 });
    // Cancelado a mano, todavía se puede pedir a mano
    expect((await lu({ action: 'torre_reporte', cid: '4', que: 'pedir' })).ok).toBe(true);
  });

  it('un cliente no puede ver ni pedir reportes', async () => {
    const { nume } = await escenario();
    expect(await nume({ action: 'torre_reporte', cid: '1', que: 'ver' })).toMatchObject({ ok: false });
    expect(await nume({ action: 'torre_reportes_cola' })).toMatchObject({ ok: false });
    expect(await nume({ action: 'torre_telefono', cid: '1', telefono: '1123456789' })).toMatchObject({ ok: false });
    expect(await nume({ action: 'torre_telefonos_hoy' })).toMatchObject({ ok: false });
  });

  it('entiende los números como los escribe la gente', async () => {
    const { normalizarTelefono: n } = await import('../src/torre_reporte.js');
    expect(n('11 2345-6789')).toBe('5491123456789');
    expect(n('+54 9 11 2345 6789')).toBe('5491123456789');
    expect(n('5491123456789')).toBe('5491123456789');
    expect(n('011 15 2345-6789')).toBe('5491123456789');
    expect(n('221 15 456-7890')).toBe('5492214567890');
    expect(n('2214567890')).toBe('5492214567890');
    expect(n('2345-6789')).toBe(null);
    expect(n('')).toBe(null);
  });

  it('WhatsApp: la PC pasa la lista, se carga el que falta, el reporte vuelve a la cola y la PC lo anota', async () => {
    const choferes = { 1: { nombre: 'Lucas Roa', tipo: 'chofer', asig: 40, ent: 37, ne: 3, camino: 0 }, 2: { nombre: 'Ana Gil', tipo: 'chofer', asig: 30, ent: 30, ne: 0, camino: 0 } };
    await db.prepare('INSERT INTO torre_dia (fecha, choferes, ultima, intento) VALUES (?, ?, ?, ?)').bind(jornada(Date.now()), JSON.stringify(choferes), Date.now(), Date.now()).run();
    const lu = await entrarConTorre();
    // La PC pide los choferes de hoy y pasa lo que dice choferes.csv
    const hoy = await lu({ action: 'torre_telefonos_hoy' });
    expect(hoy.choferes.map((c) => c.cid).sort()).toEqual(['1', '2']);
    expect(hoy.nuevos).toEqual([]);
    await lu({ action: 'torre_telefonos_lista', lista: [{ cid: '1', nombre: 'Lucas Roa', telefono: '', enviar: true }, { cid: '2', nombre: 'Ana Gil', telefono: '5491100001111', enviar: false }] });
    expect((await lu({ action: 'torre_reporte', cid: '2', que: 'ver' })).whatsapp).toMatchObject({ telefono: '5491100001111', enviar: 0 });
    expect((await lu({ action: 'torre_reporte', cid: '1', que: 'ver' })).whatsapp).toMatchObject({ telefono: '', enviar: 1 });
    // Ana no recibe mensajes: no se le carga número
    expect(await lu({ action: 'torre_telefono', cid: '2', telefono: '1122223333' })).toMatchObject({ ok: false });
    // Lucas: el reporte no salió por falta de número; se carga y vuelve a la cola
    const pedido = await lu({ action: 'torre_reporte', cid: '1', que: 'pedir' });
    await lu({ action: 'torre_reporte_marcar', clave: pedido.clave, estado: 'error', detalle: 'no tiene teléfono en choferes.csv' });
    expect(await lu({ action: 'torre_telefono', cid: '1', telefono: 'once' })).toMatchObject({ ok: false });
    expect(await lu({ action: 'torre_telefono', cid: '1', telefono: '11 4444-5555' })).toMatchObject({ ok: true, telefono: '5491144445555', reenviado: true });
    const cola = await lu({ action: 'torre_reportes_cola' });
    expect(cola.pendientes).toHaveLength(1);
    expect(cola.pendientes[0]).toMatchObject({ cid: '1', telefono: '5491144445555' });
    // Hasta que la PC lo anota, la lista vieja no lo pisa
    await lu({ action: 'torre_telefonos_lista', lista: [{ cid: '1', nombre: 'Lucas Roa', telefono: '', enviar: true }] });
    expect((await lu({ action: 'torre_telefonos_hoy' })).nuevos).toEqual([{ cid: '1', nombre: 'Lucas Roa', telefono: '5491144445555' }]);
    // La PC lo anota en choferes.csv y desde ahí manda la lista con el número
    await lu({ action: 'torre_telefonos_lista', anotados: ['1'], lista: [{ cid: '1', nombre: 'Lucas Roa', telefono: '5491144445555', enviar: true }] });
    expect((await lu({ action: 'torre_telefonos_hoy' })).nuevos).toEqual([]);
    expect((await lu({ action: 'torre_reporte', cid: '1', que: 'ver' })).whatsapp).toMatchObject({ telefono: '5491144445555', origen: 'lista' });
  });
});

async function llamarRuta(ruta) {
  const { env } = await import('cloudflare:workers');
  const worker = (await import('../src/index.js')).default;
  return worker.fetch(new Request('https://portal.test' + ruta), env);
}

describe('torre: novedades', () => {
  it('se cargan, quedan en la cola para avisar y la PC las marca enviadas', async () => {
    const choferes = { 7: { nombre: 'Diego Paz', tipo: 'chofer', asig: 40, ent: 20, ne: 1, camino: 19, ultimo: Date.now(), primer: Date.now() } };
    await db.prepare('INSERT INTO torre_dia (fecha, choferes, zonas, ultima, intento) VALUES (?, ?, ?, ?, ?)')
      .bind(jornada(Date.now()), JSON.stringify(choferes), JSON.stringify({ 7: { zona: 'SUR 3', region: 'SUR' } }), Date.now(), Date.now()).run();
    const lu = await entrarConTorre();
    expect(await lu({ action: 'torre_novedad', cid: '7', tipo: 'Cualquiera' })).toMatchObject({ ok: false, error: 'Elegí qué pasó' });
    expect(await lu({ action: 'torre_novedad', cid: '7', tipo: 'Otro' })).toMatchObject({ ok: false });
    // Sin aviso: se guarda, pero no va a la cola
    expect((await lu({ action: 'torre_novedad', cid: '7', tipo: 'Se retira antes', avisar: false })).ok).toBe(true);
    expect((await lu({ action: 'torre_novedades_cola' })).pendientes).toHaveLength(0);
    // Con aviso: el mensaje dice el chofer, la zona, qué pasó y cuántos le quedan (acá Lightdata no contesta: va sin la lista)
    const r = await lu({ action: 'torre_novedad', cid: '7', tipo: 'Se le rompió el auto', detalle: 'espera grúa en Mitre y Lavalle', avisar: true });
    expect(r.ok).toBe(true);
    expect(r.mensaje).toContain('Diego Paz');
    expect(r.mensaje).toContain('SUR 3');
    expect(r.mensaje).toContain('Se le rompió el auto — espera grúa en Mitre y Lavalle');
    expect(r.mensaje).toContain('*19* paquetes en camino');
    expect(r.mensaje).toContain('Cargó: Zoe');
    const cola = await lu({ action: 'torre_novedades_cola' });
    expect(cola.pendientes).toHaveLength(1);
    expect((await lu({ action: 'torre_novedad_marcar', id: cola.pendientes[0].id, estado: 'enviado' })).ok).toBe(true);
    const d = await lu({ action: 'torre_datos' });
    expect(d.novedades.map((n) => [n.tipo, n.aviso_estado])).toEqual([['Se retira antes', ''], ['Se le rompió el auto', 'enviado']]);
  });

  it('el mensaje lista los paquetes en camino con su dirección', async () => {
    const { armarMensaje } = await import('../src/torre_novedades.js');
    const m = armarMensaje({ chofer: 'Diego Paz', zona: '', tipo: 'Accidente / choque', detalle: '', enCamino: 2, cargo: 'Gian', cuando: Date.now(),
      paquetes: [{ did: '111', direccion: 'Mitre 100', localidad: 'Quilmes', cliente: 'NUME' }, { did: '112', direccion: 'Lavalle 5', localidad: '', cliente: '' }] });
    expect(m).toContain('• #111 Mitre 100, Quilmes (NUME)');
    expect(m).toContain('• #112 Lavalle 5');
  });
});

describe('torre: direcciones', () => {
  it('no repite la localidad cuando Lightdata ya la trae en la dirección', async () => {
    const { direccionCompleta } = await import('../src/torre.js');
    expect(direccionCompleta('Calle Constituyentes 911, Mariano Acosta', 'Mariano Acosta')).toBe('Calle Constituyentes 911, Mariano Acosta');
    expect(direccionCompleta('Roma 1257 Casa con cerco verde , Marcos Paz, Marcos Paz', 'Marcos Paz')).toBe('Roma 1257 Casa con cerco verde, Marcos Paz');
    expect(direccionCompleta('Mitre 100', 'Quilmes')).toBe('Mitre 100, Quilmes');
    expect(direccionCompleta('Lavalle 5', '')).toBe('Lavalle 5');
    expect(direccionCompleta('Av. Belgrano 10, CABA', 'caba')).toBe('Av. Belgrano 10, CABA');
  });
});

