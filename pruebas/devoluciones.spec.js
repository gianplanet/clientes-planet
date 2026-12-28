// Devoluciones: escanear, completar, copiar y bajar el Excel. En local no hay
// Lightdata: lo que "trae" se simula respondiendo por él en dev_escanear.
import { test, expect, devices } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { ventana, entrar, apiDe, ref, API_PRODUCCION } from './ayuda.js';

const DATOS = {
  7072: { cliente: 'Bazar Uno', idml: '7072', domicilio: 'Av. Siempreviva 742', localidad: 'Capital Federal', cp: '1225', destinatario: 'Ana Prueba' },
  6979: { cliente: 'Bazar Uno', idml: '6979', domicilio: '=Calle Falsa 123', localidad: 'Capital Federal', cp: '1414', destinatario: 'Beto Díaz Prueba' },
  40000000002: { cliente: 'Tienda Dos', idml: '40000000002', domicilio: 'Calle Inventada 456', localidad: 'Capital Federal', cp: '1425', destinatario: 'Carla Prueba' },
};

async function comoDevoluciones(browser, opciones, preparar) {
  const admin = await ventana(browser);
  await entrar(admin, 'ana.planet');
  const usuario = ref('devo') + '.planet';
  expect((await apiDe(admin, { action: 'crear_usuario', usuario, nombre: 'Devo', password: 'clave123', team: 'secciones', devoluciones: true })).ok).toBe(true);
  // Lista del día vacía (la base la comparten las pruebas)
  await admin.context().close();
  const page = await ventana(browser, opciones);
  if (preparar) await page.evaluate(preparar);
  await entrar(page, usuario);
  await expect(page.locator('#planet-devoluciones')).toHaveClass(/active/);
  for (const f of (await apiDe(page, { action: 'dev_dia' })).filas) await apiDe(page, { action: 'dev_quitar', id: f.id });
  await page.evaluate(() => devCargar());
  await expect(page.locator('#dev-lista')).toContainText('Escaneá el primero');
  // "Lightdata" completa la fila que el servidor guardó sin datos
  await page.context().route(API_PRODUCCION + '/**', async (route) => {
    const p = JSON.parse(route.request().postData() || '{}');
    if (p.action !== 'dev_escanear') return route.fallback();
    const pedir = async (cuerpo) => (await route.fetch({ url: 'http://127.0.0.1:8787/', postData: JSON.stringify({ token: p.token, ...cuerpo }) })).json();
    const res = await pedir(p);
    const datos = res.fila && !res.repetido && DATOS[res.fila.idml];
    if (datos) { res.fila = { ...(await pedir({ action: 'dev_guardar', id: res.fila.id, ...datos })).fila, encontrado: 1 }; res.motivo = ''; }
    return route.fulfill({ json: res });
  });
  return page;
}
const escanear = async (page, codigo) => { await page.fill('#dev-codigo', codigo); await page.press('#dev-codigo', 'Enter'); };

test('escanear seguido, agrupar por cliente, repetidos, copiar y Excel', async ({ browser }) => {
  const page = await comoDevoluciones(browser, { permissions: ['clipboard-read', 'clipboard-write'] });
  await expect(page.locator('.sidebar-item:visible')).toHaveCount(1);
  await expect(page.locator('#dev-codigo')).toBeFocused();
  await escanear(page, '7072');
  await escanear(page, '{"id":"40000000002","sender_id":1}');
  await escanear(page, '6979');
  await expect(page.locator('.dev-fila')).toHaveCount(3);
  await expect(page.locator('.dev-fila td:nth-child(2)')).toHaveText(['Bazar Uno', 'Bazar Uno', 'Tienda Dos']);
  await expect(page.locator('.dev-corte')).toHaveCount(1);
  await page.screenshot({ path: 'test-results/devoluciones-pc.png' });
  await escanear(page, '40000000002');
  await expect(page.locator('#dev-aviso')).toContainText('Repetido');
  await expect(page.locator('.dev-fila')).toHaveCount(3);

  await page.click('#dev-copiar');
  const texto = await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('Bazar Uno').then(() => page.evaluate(() => navigator.clipboard.readText()));
  const filas = texto.replace(/\r/g, '').split('\n').map((l) => l.split('\t'));
  expect(filas).toHaveLength(4);
  expect(filas[0][0]).toMatch(/^\d\d\/\d\d\/\d\d$/);
  expect(filas[0].slice(1)).toEqual(['Bazar Uno', '7072', '', 'Av. Siempreviva 742', 'Capital Federal', '1225', 'Ana Prueba']);
  expect(filas[1][0]).toBe('');
  expect(filas[1][4]).toBe("'=Calle Falsa 123");
  expect(filas[2].join('')).toBe('');
  expect(filas[3][1]).toBe('Tienda Dos');

  const [descarga] = await Promise.all([page.waitForEvent('download'), page.click('#dev-excel')]);
  expect(descarga.suggestedFilename()).toMatch(/^Devoluciones \d{4}-\d\d-\d\d\.xlsx$/);
  const xml = readFileSync(await descarga.path()).toString('utf8');
  expect(xml).toContain('Destinatario');
  expect(xml).toContain('<v>40000000002</v>');
  expect(page.errores).toEqual([]);
});

test('lo que Lightdata no trae queda en rojo y se completa a mano', async ({ browser }) => {
  const page = await comoDevoluciones(browser);
  await escanear(page, '{"id":"48999999999","sender_id":1}');
  await expect(page.locator('.dev-fila.falta')).toHaveCount(1);
  await expect(page.locator('#dev-total')).toContainText('1 sin completar');
  await page.click('.dev-acc >> text=Completar');
  await page.fill('#dev-e-cliente', 'Local Tres');
  await page.fill('#dev-e-domicilio', '<b>Prueba</b> 200');
  await page.fill('#dev-e-localidad', 'Capital Federal');
  await page.click('.dev-fila.editando .primario');
  await expect(page.locator('.dev-fila')).toContainText('<b>Prueba</b> 200');
  await expect(page.locator('.dev-fila.falta')).toHaveCount(0);
  await page.click('.dev-fila >> text=Quitar');
  await expect(page.locator('.dev-fila')).toHaveCount(0);
  expect(page.errores).toEqual([]);
});

test('celular: solo la cámara; lee una vez cada QR, deshace, carga a mano y aparece en la compu', async ({ browser }) => {
  // Cámara y lector de mentira: siempre ven el mismo QR
  const camara = () => {
    const c = document.createElement('canvas'); c.width = 320; c.height = 240;
    navigator.mediaDevices.getUserMedia = async () => {
      const x = c.getContext('2d'); setInterval(() => x.fillRect(0, 0, 320, 240), 80);
      const s = c.captureStream(10); window._pista = s.getTracks()[0]; return s;
    };
    window._qr = '';
    window.BarcodeDetector = class {
      static async getSupportedFormats() { return ['qr_code']; }
      async detect() { window._leidas = (window._leidas || 0) + 1; return window._qr ? [{ rawValue: window._qr }] : []; }
    };
  };
  const page = await comoDevoluciones(browser, { ...devices['Pixel 7'] }, camara);
  await expect(page.locator('#dev-celu')).toBeVisible();
  await page.evaluate(() => { window._qr = '{"id":"40000000002","sender_id":1}'; });
  await expect(page.locator('#dc-aviso')).toContainText('Tienda Dos');
  const antes = await page.evaluate(() => window._leidas);
  await expect.poll(() => page.evaluate(() => window._leidas)).toBeGreaterThan(antes + 5);
  await expect(page.locator('#dc-aviso')).not.toContainText('Repetido');
  await expect(page.locator('#dc-n')).toHaveText('1');
  await page.screenshot({ path: 'test-results/devoluciones-celular.png' });

  await page.click('#dc-deshacer');
  await expect(page.locator('#dc-n')).toHaveText('0');
  await expect(page.locator('#dc-deshacer')).toBeDisabled();
  await page.evaluate(() => { window._qr = ''; });
  await page.click('text=A mano');
  await page.fill('#dc-codigo', '7072');
  await page.click('#dc-mano .primario');
  await expect(page.locator('#dc-n')).toHaveText('1');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const usuario = await page.evaluate(() => sesion.usuario);

  const pc = await ventana(browser);
  await entrar(pc, usuario);
  await expect(pc.locator('#dev-celu')).toBeHidden();
  await expect(pc.locator('.dev-fila')).toContainText('Av. Siempreviva 742');
  await page.click('#dc-deshacer');
  await expect(pc.locator('.dev-fila')).toHaveCount(0);   // se actualiza solo

  await page.click('.dc-arriba button');
  await expect(page.locator('#login-user')).toBeVisible();
  expect(await page.evaluate(() => window._pista.readyState)).toBe('ended');
  expect(page.errores).toEqual([]);
});
