import { describe, it, expect } from 'vitest';
import { crearUsuario, entrar, escenario, db } from './ayuda.js';

// Planet con permiso de Cobros (admin y común) y un usuario "solo Cobros"
async function conCobros() {
  const esc = await escenario();
  await db.prepare("UPDATE usuarios SET cobros = 1 WHERE usuario IN ('ana.planet', 'beto.planet')").run();
  await crearUsuario('caro.cobros', { team: 'cobros', nombre: 'Caro' });
  await db.prepare("UPDATE usuarios SET cliente = '-' WHERE usuario = 'caro.cobros'").run();
  esc.cobros = await entrar('caro.cobros');
  return esc;
}

let sig = 1000;
async function envio({ cliente = 'HAPPE', dia = '2026-12-01', monto = 50000, zona = 'Caba 1', forma = 'efectivo', ef = 0, tr = 0, chofer = 'Ana Chofer' } = {}) {
  const did = ++sig;
  await db.prepare(`INSERT INTO cobros (did, cliente, tracking, chofer, monto, entregado, dia, forma, pago_efectivo, pago_transferencia, zona)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(did, cliente, 'T' + did, chofer, monto, dia.split('-').reverse().join('/') + ' 18:00', dia, forma, ef, tr, zona).run();
  return did;
}

const pedir = (api, extra = {}) => api({ action: 'rendicion', cliente: 'HAPPE', desde: '2026-12-01', hasta: '2026-12-07', ...extra });

describe('rendiciones', () => {
  it('suma efectivo y transferencias y descuenta el envío según la zona', async () => {
    const { cobros } = await conCobros();
    await envio({ monto: 50000, zona: 'Caba 1' });                                   // mismo: 4124
    await envio({ monto: 30000, zona: 'Norte 1A', forma: 'transferencia' });         // cercano: 5777
    await envio({ monto: 40000, zona: 'Sur 3', forma: 'mixto', ef: 10000, tr: 30000 }); // lejano: 7430
    await envio({ monto: 20000, forma: 'debe' });                                    // se debe: no entra
    await envio({ monto: 20000, forma: '' });                                        // sin marcar: no entra
    await envio({ cliente: 'BigOutlet' });                                           // otro cliente
    await envio({ dia: '2026-12-09' });                                              // fuera de fecha

    const r = await pedir(cobros);
    expect(r.ok).toBe(true);
    expect(r.totales).toEqual({ envios: 3, efectivo: 60000, transferencia: 60000, transferencia_cliente: 0, costo: 4124 + 5777 + 7430, neto: 120000 - 17331 });
    expect(r.sinCobrar).toHaveLength(2);
    expect(r.sinTarifa).toEqual([]);
  });

  it('la transferencia que recibió el cliente no se rinde, pero el envío se cobra igual', async () => {
    const { cobros } = await conCobros();
    const did = await envio({ monto: 30000, forma: 'transferencia' });
    expect((await cobros({ action: 'cobro_transf_a', did, a: 'cliente' })).ok).toBe(true);
    const r = await pedir(cobros);
    expect(r.totales).toMatchObject({ transferencia: 0, transferencia_cliente: 30000, costo: 4124, neto: -4124 });
  });

  it('marcar rendido guarda la rendición, traba los envíos y no los vuelve a mostrar', async () => {
    const { cobros, admin } = await conCobros();
    const a = await envio({ monto: 50000 });
    const b = await envio({ monto: 30000, forma: 'transferencia' });
    const r = await pedir(cobros);
    const m = await cobros({ action: 'rendicion_marcar', cliente: 'HAPPE', desde: '2026-12-01', hasta: '2026-12-07', dids: r.items.map((x) => x.did) });
    expect(m.ok).toBe(true);
    expect(m.totales.neto).toBe(80000 - 2 * 4124);

    expect((await pedir(cobros)).items).toEqual([]);
    expect(await cobros({ action: 'cobro_marcar', did: a, forma: 'debe' })).toMatchObject({ ok: false });
    expect(await cobros({ action: 'cobro_transf_a', did: b, a: 'cliente' })).toMatchObject({ ok: false });
    // Volver a rendir los mismos: no
    expect((await cobros({ action: 'rendicion_marcar', cliente: 'HAPPE', desde: '2026-12-01', hasta: '2026-12-07', dids: [a, b] })).ok).toBe(false);

    const vista = await cobros({ action: 'rendicion', id: m.id });
    expect(vista.items.map((x) => x.did).sort()).toEqual([a, b].sort());
    expect(vista.rendicion.neto).toBe(80000 - 2 * 4124);

    // Deshacer: solo admin
    expect((await cobros({ action: 'rendicion_anular', id: m.id })).ok).toBe(false);
    expect((await admin({ action: 'rendicion_anular', id: m.id })).ok).toBe(true);
    expect((await pedir(cobros)).items).toHaveLength(2);
  });

  it('lo cobrado tarde de días anteriores entra solo, y lo de antes del corte no', async () => {
    const { cobros } = await conCobros();
    await envio({ dia: '2026-11-30', monto: 10000 });     // antes del rango, cobrado y sin rendir
    await envio({ dia: '2026-11-20', monto: 10000 });     // antes del corte (COBROS_DESDE)
    const r = await pedir(cobros);
    expect(r.items.map((x) => x.dia)).toEqual(['2026-11-30']);
    expect(r.items[0].tarde).toBe(true);
  });

  it('una zona sin tarifa avisa y no deja rendir hasta asignarle nivel', async () => {
    const { cobros } = await conCobros();
    await envio({ zona: 'La Plata' });
    let r = await pedir(cobros);
    expect(r.sinTarifa).toEqual([{ zona: 'La Plata', n: 1 }]);
    expect((await cobros({ action: 'rendicion_marcar', cliente: 'HAPPE', desde: '2026-12-01', hasta: '2026-12-07', dids: r.items.map((x) => x.did) })).ok).toBe(false);
    expect((await cobros({ action: 'cob_zona_guardar', zona: 'La Plata', nivel: 'gba3' })).ok).toBe(true);
    r = await pedir(cobros);
    expect(r.sinTarifa).toEqual([]);
    expect(r.totales.costo).toBe(8669);
  });

  it('tarifas: las ve quien tiene Cobros, las cambia solo un admin', async () => {
    const { cobros, admin } = await conCobros();
    const t = await cobros({ action: 'cob_tarifas' });
    expect(t.tarifas.find((x) => x.cliente === 'BigOutlet' && x.nivel === 'mismo').precio).toBe(3710.74);
    expect((await cobros({ action: 'cob_tarifa_guardar', cliente: 'HAPPE', nivel: 'mismo', precio: 5000 })).ok).toBe(false);
    expect((await admin({ action: 'cob_tarifa_guardar', cliente: 'HAPPE', nivel: 'mismo', precio: '5000,50' })).ok).toBe(true);
    expect((await cobros({ action: 'cob_tarifas' })).tarifas.find((x) => x.cliente === 'HAPPE' && x.nivel === 'mismo').precio).toBe(5000.5);
  });

  it('un cliente o alguien de Planet sin el permiso no ve ni toca rendiciones', async () => {
    const esc = await conCobros();
    await db.prepare("UPDATE usuarios SET cobros = 0 WHERE usuario = 'beto.planet'").run();
    const did = await envio({ forma: 'transferencia' });
    for (const api of [esc.nume, esc.getbox, esc.planet]) {
      for (const p of [
        { action: 'rendicion', cliente: 'HAPPE', desde: '2026-12-01', hasta: '2026-12-07' },
        { action: 'rendicion_marcar', cliente: 'HAPPE', desde: '2026-12-01', hasta: '2026-12-07', dids: [did] },
        { action: 'cobro_transf_a', did, a: 'cliente' },
        { action: 'cob_tarifas' },
        { action: 'cob_zona_guardar', zona: 'x', nivel: 'mismo' },
      ]) expect((await api(p)).ok).toBe(false);
    }
    expect((await db.prepare('SELECT transf_a FROM cobros WHERE did = ?').bind(did).first()).transf_a).toBe('planet');
  });
});
