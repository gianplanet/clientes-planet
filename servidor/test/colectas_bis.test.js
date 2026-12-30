import { describe, it, expect, vi, afterEach } from 'vitest';
import { env } from 'cloudflare:workers';
import { escenario, entrar, db } from './ayuda.js';

const NO = { ok: false, error: 'No tenés permiso para esta acción' };
afterEach(() => { vi.restoreAllMocks(); delete env.VAPID_PRIVADA; });

async function conLugar() {
  const e = await escenario();
  await e.admin({ action: 'com_guardar', nombre: 'Bazar', llegada: 'colecta', corte: '13:00', contactos: [{ nombre: 'Laura', telefono: '11' }],
    puntos_nuevos: [{ direccion: 'Mitre 1', localidad: 'Munro', horario: '11:00', dias: 'LMXJVS' }] });
  const { id: chofer } = await e.admin({ action: 'cbis_chofer', nombre: 'Ale', vehiculo: 'auto', cobra_colecta: true });
  const { puntos: [punto] } = await e.admin({ action: 'cbis_datos' });
  return { ...e, chofer, punto };
}

describe('Colectas bis', () => {
  it('solo admins: ni Planet, ni quien tiene Colectas, ni un cliente', async () => {
    const { admin, planet, nume } = await escenario();
    await admin({ action: 'editar_usuario', usuario: 'beto.planet', colectas: true });
    expect((await planet({ action: 'col_datos' })).ok).toBe(true);
    for (const n of ['datos', 'punto', 'agregar', 'quitar', 'guardar', 'dia', 'chofer', 'resumen', 'acceso', 'quitar_acceso', 'mapa',
      'confirmar', 'ruta', 'ubicar_punto', 'deposito', 'entro', 'salio', 'descarga_borrar', 'tele', 'lightdata']) {
      expect(await planet({ action: 'cbis_' + n })).toEqual(NO);
      expect(await nume({ action: 'cbis_' + n })).toEqual(NO);
    }
    expect((await admin({ action: 'cbis_datos' })).ok).toBe(true);
  });

  it('trae el cliente de la ficha con su corte, contacto y lugar', async () => {
    const { admin, punto } = await conLugar();
    const [c] = (await admin({ action: 'cbis_datos' })).clientes;
    expect(c).toMatchObject({ nombre: 'Bazar', corte: '13:00', llegada: 'colecta', puntos: [punto.id] });
    expect(c.contactos[0]).toMatchObject({ nombre: 'Laura', telefono: '11' });
  });

  it('guardar un lugar cambia solo lo que llega, y nunca el nombre, el corte ni la baja', async () => {
    const { admin, chofer, punto } = await conLugar();
    expect((await admin({ action: 'cbis_punto', id: punto.id, chofer_id: chofer, costo: 7000, cliente: 'Otro', corte: '09:00', activo: false })).ok).toBe(true);
    const p = await db.prepare('SELECT * FROM col_puntos WHERE id = ?').bind(punto.id).first();
    expect(p).toMatchObject({ cliente: 'Bazar', corte: '13:00', activo: 1, chofer_id: chofer, costo: 7000, direccion: 'Mitre 1', horario: '11:00', dias: 'LMXJVS' });
    expect((await admin({ action: 'cbis_punto', cliente: 'Nuevo', direccion: 'X 1' })).error).toMatch(/Comercial/);
  });

  it('cambiar una colecta desde el bis no le avisa al chofer; desde Colectas sí', async () => {
    const { admin, chofer, punto } = await conLugar();
    await admin({ action: 'editar_usuario', usuario: 'ana.planet', colectas: true });
    await admin({ action: 'cbis_acceso', chofer_id: chofer, usuario: 'ale', password: 'clave123' });
    const ale = await entrar('ale');
    const par = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const b64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const p256dh = b64(await crypto.subtle.exportKey('raw', par.publicKey)), auth = b64(crypto.getRandomValues(new Uint8Array(16)));
    const firma = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
    env.VAPID_PRIVADA = JSON.stringify(await crypto.subtle.exportKey('jwk', firma.privateKey));
    env.VAPID_PUBLICA ||= b64(await crypto.subtle.exportKey('raw', firma.publicKey));
    const espia = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 201 }));
    const sus = await ale({ action: 'push_alta', endpoint: 'https://avisos.test/x', p256dh, auth });
    expect(sus.ok).toBe(true);
    const fecha = '2099-01-05';
    const { id } = await admin({ action: 'cbis_agregar', fecha, punto_id: punto.id, chofer_id: chofer });
    await admin({ action: 'cbis_guardar', id, horario: '12:00' });
    await admin({ action: 'cbis_quitar', id });
    expect(espia).not.toHaveBeenCalled();
    await admin({ action: 'col_agregar', fecha, punto_id: punto.id, chofer_id: chofer });
    expect(espia).toHaveBeenCalled();
  });
});
