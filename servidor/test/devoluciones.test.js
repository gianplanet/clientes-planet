import { describe, it, expect, vi, afterEach } from 'vitest';
import { entrar, escenario, db } from './ayuda.js';
import { env } from 'cloudflare:workers';
import { leerCodigo, escanearDevolucion, reintentarDevolucion } from '../src/devoluciones.js';
import { envioParaDevolucion } from '../src/lightdata.js';

const QR_DIRECTO = '{"local": 1, "did": "900001", "cliente": 284, "empresa": 12}';
const QR_ML = '{"id":"40000000001","sender_id":11111111,"hash_code":null,"security_digit":null}';
const me = { usuario: 'devo' };
const envio = (extra = {}) => ({
  encontrado: true, did: 900001, tracking: '7072', cliente: 'Bazar Uno', direccion: 'Av. Siempreviva 742',
  localidad: 'Capital Federal', cp: '1225', destinatario: 'Ana', estadoTexto: 'No entregado', ...extra,
});
const fijo = (r) => { const f = async (...a) => { f.veces++; f.con = a; return r; }; f.veces = 0; return f; };

async function conPermiso() {
  const esc = await escenario();
  await db.prepare("UPDATE usuarios SET devoluciones = 1 WHERE usuario = 'beto.planet'").run();
  return { ...esc, devo: await entrar('beto.planet') };
}

describe('devoluciones: permisos', () => {
  it('solo entra quien tiene el permiso; un cliente nunca', async () => {
    const { devo, admin, nume } = await conPermiso();
    expect(devo.login.user.devoluciones).toBe(true);
    expect((await devo({ action: 'dev_dia' })).ok).toBe(true);
    await admin({ action: 'editar_usuario', usuario: 'nico.nume', devoluciones: true });
    for (const action of ['dev_dia', 'dev_escanear', 'dev_reintentar', 'dev_guardar', 'dev_quitar']) {
      for (const otro of [nume, admin]) {
        expect(await otro({ action, codigo: QR_ML, id: 1 })).toMatchObject({ ok: false, error: 'No tenés permiso para esta acción' });
      }
    }
  });

  it('"Solo secciones" puede tener solo Devoluciones, y no puede quedar sin ninguna', async () => {
    const { admin } = await escenario();
    expect((await admin({ action: 'crear_usuario', usuario: 'devo', nombre: 'Devo', password: 'clave123', team: 'secciones', devoluciones: true })).ok).toBe(true);
    const devo = await entrar('devo');
    expect(devo.login.user).toMatchObject({ devoluciones: true, torre: false, colectas: false, cobros: false });
    expect(devo.login.consultas).toBeUndefined();
    expect((await admin({ action: 'editar_usuario', usuario: 'devo', team: 'secciones', devoluciones: false })).ok).toBe(false);
  });
});

describe('devoluciones: leer el código', () => {
  it.each([
    [QR_DIRECTO, { did: '900001' }],
    [QR_ML, { numero: '40000000001' }],
    ['40000000001', { numero: '40000000001' }],
    // Pistola con el teclado en español: cambia los signos
    ['¨Ñlocal¨Ñ 1, ¨did¨Ñ ¨900001¨, ¨cliente¨Ñ 284, ¨empresa¨Ñ 12*', { did: '900001' }],
    ['¨¨id¨Ñ¨40000000001¨,¨sender?id¨Ñ11111111,¨hash?code¨Ñnull*', { numero: '40000000001' }],
    ['¨sender?id¨Ñ11111111,¨id¨Ñ¨40000000001¨*', { numero: '40000000001' }],
    ['{"local":1,"did":"5","cliente":1,"empresa":99}', { ajeno: true }],
    ['https://ejemplo.com/hola', null],
    ['', null],
  ])('%s', (texto, esperado) => expect(leerCodigo(texto)).toEqual(esperado));
});

describe('devoluciones: escanear', () => {
  it('guarda los datos y un repetido no vuelve a consultar Lightdata', async () => {
    const buscar = fijo(envio());
    const r = await escanearDevolucion(db, me, { codigo: QR_DIRECTO }, buscar);
    expect(r.fila).toMatchObject({ idml: '7072', cliente: 'Bazar Uno', domicilio: 'Av. Siempreviva 742', cp: '1225', encontrado: 1, usuario: 'devo' });
    expect(await escanearDevolucion(db, me, { codigo: QR_DIRECTO }, buscar)).toMatchObject({ ok: true, repetido: true });
    expect(buscar.veces).toBe(1);
  });

  it('el mismo paquete por QR y por número es uno solo; números cortos iguales de dos clientes son dos', async () => {
    await escanearDevolucion(db, me, { codigo: QR_DIRECTO }, fijo(envio()));
    expect((await escanearDevolucion(db, me, { codigo: '7072', manual: true }, fijo(envio()))).repetido).toBe(true);
    const otro = await escanearDevolucion(db, me, { codigo: '7072', cliente: 'Local Tres', manual: true }, fijo(envio({ did: 5, cliente: 'Local Tres' })));
    expect(otro.repetido).toBeUndefined();
    expect(otro.fila.cliente).toBe('Local Tres');
  });

  it('número del directo, municipio si falta la localidad, y sin el (R) de Mercado Libre', async () => {
    const r = await escanearDevolucion(db, me, { codigo: QR_DIRECTO },
      fijo(envio({ tracking: '', idml: '19350', localidad: '', municipio: 'Ramos Mejia', direccion: 'Pasaje  Inventada 789 (R)' })));
    expect(r.fila).toMatchObject({ idml: '19350', localidad: 'Ramos Mejia', domicilio: 'Pasaje Inventada 789' });
  });

  it('si Lightdata falla queda guardado para reintentar', async () => {
    const r = await escanearDevolucion(db, me, { codigo: QR_ML }, fijo({ encontrado: false, motivo: 'lightdata_error' }));
    expect(r).toMatchObject({ ok: true, motivo: 'lightdata_error', fila: { encontrado: 0, idml: '40000000001' } });
    const buscar = fijo(envio({ did: 9, tracking: '40000000001' }));
    expect((await reintentarDevolucion(db, { id: r.fila.id }, buscar)).fila).toMatchObject({ encontrado: 1, did: '9' });
    expect(buscar.con[0]).toEqual({ numero: '40000000001' });
  });

  it('varios envíos con el mismo número: se elige, y no se guarda nada', async () => {
    const r = await escanearDevolucion(db, me, { codigo: '1', manual: true }, fijo({ encontrado: false, varios: true, candidatos: [{ did: 1 }, { did: 2 }] }));
    expect(r.elegir).toHaveLength(2);
    expect((await db.prepare('SELECT COUNT(*) n FROM devoluciones').first()).n).toBe(0);
  });

  it('avisa si ya se había cargado otro día', async () => {
    await escanearDevolucion(db, me, { codigo: QR_DIRECTO }, fijo(envio()));
    await db.prepare("UPDATE devoluciones SET fecha = '2026-01-05'").run();
    expect((await escanearDevolucion(db, me, { codigo: QR_DIRECTO }, fijo(envio()))).antes).toBe('2026-01-05');
  });

  it('se corrige y se quita; código raro o de otra logística, no entra', async () => {
    const { devo } = await conPermiso();
    const { fila } = await escanearDevolucion(db, me, { codigo: QR_DIRECTO }, fijo(envio()));
    expect((await devo({ action: 'dev_guardar', id: fila.id, domicilio: 'Prueba 100', fecha: '2000-01-01' })).fila).toMatchObject({ domicilio: 'Prueba 100', fecha: fila.fecha });
    expect((await devo({ action: 'dev_quitar', id: fila.id })).ok).toBe(true);
    expect((await devo({ action: 'dev_dia' })).filas).toEqual([]);
    expect((await devo({ action: 'dev_escanear', codigo: 'hola mundo' })).ok).toBe(false);
    expect((await devo({ action: 'dev_escanear', codigo: '{"did":"5","empresa":99}' })).error).toContain('otra logística');
  });
});

describe('devoluciones: Lightdata', () => {
  afterEach(() => vi.unstubAllGlobals());
  const falso = (rows, totalPaginas = 1) => {
    const f = { listado: 0, ficha: 0 };
    vi.stubGlobal('fetch', async (url) => {
      if (String(url).includes('process_login')) return new Response('{}', { headers: { 'Set-Cookie': 'PHPSESSID=x; path=/' } });
      if (String(url).includes('procesar_listado')) { f.listado++; return Response.json({ rows, totalPaginas }); }
      f.ficha++;
      return Response.json({ header: { tracking_number: '7072', nombre_fantasia: 'Bazar Uno', destination_shipping_address_line: 'Calle Falsa 123', destination_city_name: 'Capital Federal' } });
    });
    return f;
  };
  const e = { ...env, LIGHTDATA_USUARIO: 'u', LIGHTDATA_PASS: 'p' };

  it('directo: 1 pedido; Mercado Libre: 2', async () => {
    const f = falso([{ did: 3, tracking: '40000000001', nombre_fantasia: 'Tienda Dos' }]);
    expect(await envioParaDevolucion(e, { did: '900001' })).toMatchObject({ encontrado: true, direccion: 'Calle Falsa 123', cliente: 'Bazar Uno' });
    expect(f).toEqual({ listado: 0, ficha: 1 });
    expect(await envioParaDevolucion(e, { numero: '40000000001' })).toMatchObject({ encontrado: true, did: 3, cliente: 'Tienda Dos' });
    expect(f).toEqual({ listado: 1, ficha: 2 });
  });

  it('un número parecido no vale: solo el idéntico', async () => {
    falso([{ did: 3, tracking: '17072' }]);
    expect(await envioParaDevolucion(e, { numero: '7072' })).toMatchObject({ encontrado: false, motivo: 'no_esta' });
    falso([{ did: 3, tracking: '17072' }], 9);
    expect((await envioParaDevolucion(e, { numero: '7072' })).motivo).toBe('falta_cliente');
    falso([{ did: 3, tracking: '1' }, { did: 4, tracking: '1' }]);
    expect((await envioParaDevolucion(e, { numero: '1' })).candidatos).toHaveLength(2);
  });
});
