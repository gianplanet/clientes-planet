import { describe, it, expect } from 'vitest';
import { env } from 'cloudflare:workers';
import { crearUsuario, entrar, escenario, db } from './ayuda.js';
import { armarRecorrido, metros } from '../src/gps.js';
import { hoyAR } from '../src/colectas.js';

const [bLat, bLng] = env.DEPOSITO.split(',').map(Number);
const BASE = { lat: bLat, lng: bLng };
const CASA = { lat: -34.50, lng: -58.60 };
const A = { lat: -34.58, lng: -58.50 };   // vendedor 1
const B = { lat: -34.60, lng: -58.48 };   // vendedor 2
const C = { lat: -34.56, lng: -58.45 };   // vendedor 3 (segundo viaje)
const ENTREGA = { lat: -34.52, lng: -58.48 };

const AYER = new Date(Date.parse(hoyAR() + 'T12:00:00Z') - 864e5).toISOString().slice(0, 10);
const a8 = (fecha) => Date.parse(fecha + 'T08:00:00-03:00');

// Un día de punta a punta: un punto cada 30 segundos
function dia(inicio) {
  const pts = [];
  let t = inicio, aca = CASA;
  const ir = (destino, min) => {
    const pasos = min * 2;
    for (let k = 1; k <= pasos; k++) {
      pts.push({ cuando: t += 30000, lat: aca.lat + (destino.lat - aca.lat) * k / pasos, lng: aca.lng + (destino.lng - aca.lng) * k / pasos, precision: 10 });
    }
    aca = destino;
  };
  const quedarse = (min) => { for (let k = 0; k < min * 2; k++) pts.push({ cuando: t += 30000, lat: aca.lat, lng: aca.lng, precision: 10 }); };
  pts.push({ cuando: t, lat: CASA.lat, lng: CASA.lng, precision: 10 });
  ir(A, 25); quedarse(6); ir(B, 15); quedarse(5); ir(BASE, 25); quedarse(20);    // viaje 1 (sale de la casa)
  ir(C, 20); quedarse(5); ir(BASE, 20); quedarse(30);                           // viaje 2
  ir(ENTREGA, 20); quedarse(4); ir(CASA, 15);                                   // reparto
  return pts;
}

const COLECTAS = [{ id: 1, cliente: 'Anika', ...A }, { id: 2, cliente: 'NUME', ...B }, { id: 3, cliente: 'Flinker', ...C }];

describe('Recorrido del día', () => {
  it('corta los viajes en la base y separa colecta, ida desde la casa y reparto', () => {
    const r = armarRecorrido(dia(a8(AYER)), COLECTAS, BASE);
    expect(r.viajes.map((v) => v.tipo)).toEqual(['colecta', 'colecta', 'reparto']);
    expect(r.viajes[0]).toMatchObject({ inicio: '08:00', sale_de_base: false, vuelve_a_base: true, colectas: 2 });
    expect(r.viajes[0].paradas.map((p) => p.cliente)).toEqual(['Anika', 'NUME']);
    expect(r.viajes[0].paradas[0]).toMatchObject({ llegada: '08:25' });
    expect(r.viajes[0].paradas[0].espera_min).toBeGreaterThanOrEqual(5);
    expect(r.viajes[1]).toMatchObject({ sale_de_base: true, vuelve_a_base: true, colectas: 1 });
    expect(r.viajes[2]).toMatchObject({ sale_de_base: true, vuelve_a_base: false, colectas: 0 });
    // Ida: de la casa a Anika
    const idaKm = Math.round(metros(CASA, A) / 100) / 10;
    expect(r.ida).toMatchObject({ desde: '08:00', hasta: '08:25' });
    expect(Math.abs(r.ida.km - idaKm)).toBeLessThanOrEqual(0.2);
    expect(r.totales.colecta.viajes).toBe(2);
    expect(r.totales.colecta.km_sin_ida).toBeCloseTo(r.totales.colecta.km - r.ida.km, 1);
    expect(r.totales.reparto.viajes).toBe(1);
    expect(r.colectas_sin_visita).toEqual([]);
  });

  it('quieto, el celular no manda puntos: igual cuenta la espera en el vendedor y en la base', () => {
    // Se quitan los puntos repetidos en el mismo lugar (lo que hace el GPS con distancia mínima)
    const ralo = dia(a8(AYER)).filter((p, k, todos) => k === 0 || p.lat !== todos[k - 1].lat || p.lng !== todos[k - 1].lng);
    const r = armarRecorrido(ralo, COLECTAS, BASE);
    expect(r.viajes.map((v) => v.tipo)).toEqual(['colecta', 'colecta', 'reparto']);
    expect(r.viajes[0].paradas.map((p) => p.cliente)).toEqual(['Anika', 'NUME']);
    expect(r.viajes[0].paradas[0].espera_min).toBeGreaterThanOrEqual(5);
  });

  it('descarta saltos imposibles y puntos imprecisos', () => {
    const pts = dia(a8(AYER));
    const sinRuido = armarRecorrido(pts, COLECTAS, BASE);
    // Un punto en Córdoba en el medio y otro con 900 m de error
    pts.splice(10, 0, { cuando: pts[9].cuando + 1000, lat: -31.4, lng: -64.18, precision: 10 });
    pts.splice(20, 0, { cuando: pts[19].cuando + 1000, lat: -34.7, lng: -58.3, precision: 900 });
    const conRuido = armarRecorrido(pts, COLECTAS, BASE);
    expect(conRuido.totales.colecta.km).toBeCloseTo(sinRuido.totales.colecta.km, 1);
  });

  it('si el primer punto cae lejísimos (GPS recién prendido), no tira el resto del día', () => {
    const pts = dia(a8(AYER));
    pts.unshift({ cuando: pts[0].cuando - 5000, lat: 37.42, lng: -122.08, precision: 5 });   // California
    const r = armarRecorrido(pts, COLECTAS, BASE);
    expect(r.viajes.map((v) => v.tipo)).toEqual(['colecta', 'colecta', 'reparto']);
  });

  it('chofer solo de colecta: termina en la base, sin reparto', () => {
    const pts = dia(a8(AYER));
    const corte = pts.findIndex((p, k) => k > 200 && metros(p, BASE) < 50 && metros(pts[k - 1], BASE) >= 150 && k > pts.length / 2);
    const r = armarRecorrido(pts.slice(0, corte + 10), COLECTAS, BASE);
    expect(r.viajes.map((v) => v.tipo)).toEqual(['colecta', 'colecta']);
    expect(r.totales.reparto).toBeUndefined();
  });
});

async function conChofer() {
  const esc = await escenario();
  await crearUsuario('carla.colectas', { team: 'colectas', nombre: 'Carla' });
  await db.prepare("UPDATE usuarios SET cliente = '-' WHERE usuario = 'carla.colectas'").run();
  esc.colectas = await entrar('carla.colectas');
  const ch = (await esc.colectas({ action: 'col_chofer', nombre: 'Ale Polimeni', vehiculo: 'auto' })).id;
  const otro = (await esc.colectas({ action: 'col_chofer', nombre: 'Carlos Rodriguez', vehiculo: 'moto' })).id;
  await esc.colectas({ action: 'col_acceso', chofer_id: ch, usuario: 'ale', password: 'auto1234' });
  await esc.colectas({ action: 'col_acceso', chofer_id: otro, usuario: 'carlos', password: 'moto1234' });
  esc.chofer = await entrar('ale', 'auto1234');
  esc.otro = await entrar('carlos', 'moto1234');
  for (const c of COLECTAS) {
    const punto = await db.prepare('INSERT INTO col_puntos (cliente, lat, lng) VALUES (?, ?, ?) RETURNING id').bind(c.cliente, c.lat, c.lng).first();
    await db.prepare('INSERT INTO col_colectas (fecha, punto_id, cliente, chofer_id) VALUES (?, ?, ?, ?)').bind(AYER, punto.id, c.cliente, ch).run();
  }
  esc.ch = ch;
  return esc;
}

const comoApp = (pts) => pts.map((p) => ({ t: p.cuando, lat: p.lat, lng: p.lng, acc: p.precision, vel: 30, bat: 80 }));

describe('GPS desde la app', () => {
  it('guarda los puntos en tandas, sin duplicar, y arma el recorrido', async () => {
    const { chofer, colectas, ch } = await conChofer();
    const pts = comoApp(dia(a8(AYER)));
    for (let i = 0; i < pts.length; i += 400) {
      const r = await chofer({ action: 'chf_gps', puntos: pts.slice(i, i + 400) });
      expect(r).toMatchObject({ ok: true, descartados: 0 });
    }
    // La app repite una tanda (se cortó la señal antes de la respuesta): no duplica
    expect((await chofer({ action: 'chf_gps', puntos: pts.slice(0, 50) })).ok).toBe(true);
    const n = await db.prepare('SELECT COUNT(*) AS n FROM gps_puntos WHERE chofer_id = ?').bind(ch).first();
    expect(n.n).toBe(pts.length);

    const r = await colectas({ action: 'gps_recorrido', chofer_id: ch, fecha: AYER });
    expect(r.ok).toBe(true);
    expect(r).toMatchObject({ chofer: 'Ale Polimeni', bateria: 80 });
    expect(r.viajes.map((v) => v.tipo)).toEqual(['colecta', 'colecta', 'reparto']);

    // El chofer ve su propio día
    const mio = await chofer({ action: 'chf_recorrido', fecha: AYER });
    expect(mio.viajes).toHaveLength(3);

    // Y su última ubicación queda para el mapa de Colectas
    const u = await db.prepare('SELECT origen FROM col_ubicaciones WHERE chofer_id = ?').bind(ch).first();
    expect(u.origen).toBe('app');
  });

  it('descarta lo que cae fuera de la franja de trabajo o es inválido', async () => {
    const { chofer } = await conChofer();
    const noche = Date.parse(AYER + 'T23:30:00-03:00');
    const r = await chofer({ action: 'chf_gps', puntos: [
      { t: noche, lat: -34.5, lng: -58.5 },                       // 23:30: fuera de la franja
      { t: a8(AYER), lat: 'x', lng: -58.5 },                      // sin latitud
      { t: Date.now() + 3600000, lat: -34.5, lng: -58.5 },        // del futuro
      { t: Date.now() - 30 * 864e5, lat: -34.5, lng: -58.5 },     // de hace un mes
      { t: a8(AYER), lat: -34.5, lng: -58.5 },                    // este sí
    ] });
    expect(r).toMatchObject({ ok: true, guardados: 1, descartados: 4 });
    expect(await chofer({ action: 'chf_gps', puntos: 'nada' })).toMatchObject({ ok: false });
    expect(await chofer({ action: 'chf_gps', puntos: new Array(501).fill({ t: a8(AYER), lat: -34.5, lng: -58.5 }) })).toMatchObject({ ok: false });
  });

  it('cada uno ve solo lo que le toca', async () => {
    const { nume, planet, otro, ch } = await conChofer();
    // Un cliente y un Planet sin Colectas ni Torre no ven recorridos
    expect(await nume({ action: 'gps_recorrido', chofer_id: ch, fecha: AYER })).toMatchObject({ ok: false, error: 'No tenés permiso para esta acción' });
    expect(await planet({ action: 'gps_recorrido', chofer_id: ch, fecha: AYER })).toMatchObject({ ok: false });
    // Ni mandan puntos
    expect(await nume({ action: 'chf_gps', puntos: [] })).toMatchObject({ ok: false });
    // Con Torre de control, sí
    await db.prepare("UPDATE usuarios SET torre = 1 WHERE usuario = 'beto.planet'").run();
    expect((await planet({ action: 'gps_recorrido', chofer_id: ch, fecha: AYER })).ok).toBe(true);
    // Otro chofer no puede pedir el recorrido de Ale: chf_recorrido usa siempre el suyo
    const suyo = await otro({ action: 'chf_recorrido', fecha: AYER, chofer_id: ch });
    expect(suyo.chofer).toBe('Carlos Rodriguez');
    expect(await otro({ action: 'gps_recorrido', chofer_id: ch, fecha: AYER })).toMatchObject({ ok: false });
  });
});
