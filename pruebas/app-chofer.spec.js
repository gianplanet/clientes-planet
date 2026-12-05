// App de Android del chofer (js/app-chofer.js). Adentro de la app, el portal
// tiene "Capacitor" con los plugins nativos; acá se simulan.
import { test, expect } from '@playwright/test';
import { ventana, apiDe, ref } from './ayuda.js';

const hoy = () => new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10);
const ayer = () => new Date(Date.now() - 3 * 3600000 - 864e5).toISOString().slice(0, 10);

// La oficina carga un chofer con acceso y una colecta de hoy con ubicación
async function prepararChofer(browser) {
  const oficina = await ventana(browser);
  await oficina.fill('#login-user', 'carla.colectas');
  await oficina.fill('#login-pass', 'clave123');
  await oficina.click('#login-btn');
  await expect(oficina.locator('#planet-colectas')).toHaveClass(/active/);
  const chofer = await apiDe(oficina, { action: 'col_chofer', nombre: ref('Ale'), vehiculo: 'auto' });
  const usuario = ref('ale').toLowerCase().replace(/[^a-z0-9.]/g, '.');
  await apiDe(oficina, { action: 'col_acceso', chofer_id: chofer.id, usuario, password: 'clave123' });
  const cliente = ref('Anika');
  const punto = await apiDe(oficina, { action: 'col_punto', cliente, direccion: 'Av San Martin 2159', localidad: 'Paternal', horario: '11:00', dias: '', chofer_id: chofer.id });
  await apiDe(oficina, { action: 'col_ubicar_punto', id: punto.id, lat: -34.58, lng: -58.5 });
  await apiDe(oficina, { action: 'col_dia', fecha: hoy() });
  expect((await apiDe(oficina, { action: 'col_agregar', fecha: hoy(), punto_id: punto.id })).ok).toBe(true);
  return { oficina, chofer, usuario, cliente };
}

async function entrarChofer(page, usuario) {
  await page.fill('#login-user', usuario);
  await page.fill('#login-pass', 'clave123');
  await page.click('#login-btn');
  await expect(page.locator('#planet-chofer')).toHaveClass(/active/);
}

// Lo que la APK le pone al portal: Capacitor y los plugins (simulados)
const capacitorSimulado = () => {
  window.__gps = { opciones: null, avisar: null, quitado: false };
  window.Capacitor = {
    isNativePlatform: () => true,
    Plugins: {
      BackgroundGeolocation: {
        addWatcher: (opciones, avisar) => { window.__gps.opciones = opciones; window.__gps.avisar = avisar; return Promise.resolve('w1'); },
        removeWatcher: () => { window.__gps.quitado = true; return Promise.resolve(); },
        openSettings: () => Promise.resolve(),
      },
      Device: { getBatteryInfo: () => Promise.resolve({ batteryLevel: 0.8 }) },
      LocalNotifications: { requestPermissions: () => Promise.resolve({ display: 'granted' }) },
    },
  };
};

test('en el navegador: botón de Waze y nada de la app', async ({ browser }) => {
  const { usuario, cliente } = await prepararChofer(browser);
  const page = await ventana(browser);
  await entrarChofer(page, usuario);
  const tarjeta = page.locator('.chf-tarjeta', { hasText: cliente });
  await expect(tarjeta.locator('a', { hasText: 'Waze' })).toHaveAttribute('href', 'https://waze.com/ul?ll=-34.58,-58.5&navigate=yes');
  await expect(page.locator('#modal-gps')).toHaveCount(0);
  await expect(page.locator('.chf-midia-caja')).toBeHidden();
  expect(page.errores).toEqual([]);
});

test('en la app: pide el acuerdo, registra, manda en tandas y deja de registrar al salir', async ({ browser }) => {
  const { oficina, chofer, usuario } = await prepararChofer(browser);
  const page = await ventana(browser);
  await page.context().addInitScript(capacitorSimulado);
  await page.reload();
  await entrarChofer(page, usuario);

  // Primero el acuerdo; sin aceptar no arranca el GPS
  await expect(page.locator('#modal-gps')).toHaveClass(/active/);
  expect(await page.evaluate(() => window.__gps.avisar)).toBeNull();
  await page.click('#modal-gps .btn-primary');
  await expect.poll(() => page.evaluate(() => typeof window.__gps.avisar)).toBe('function');
  await expect(page.locator('.chf-midia-caja')).toBeVisible();

  // 25 posiciones de ayer a la mañana (dentro de la franja): con 20 ya manda una tanda
  await page.evaluate((base) => {
    for (let i = 0; i < 25; i++) window.__gps.avisar({ time: base + i * 30000, latitude: -34.5 - i * 0.001, longitude: -58.5, accuracy: 8, speed: 10 });
  }, Date.parse(ayer() + 'T10:00:00-03:00'));
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('gps_cola') || '[]').length)).toBeLessThan(25);
  await page.evaluate(() => appMandar());
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('gps_cola') || '[]').length)).toBe(0);

  // La oficina ve el recorrido de ayer
  const r = await apiDe(oficina, { action: 'gps_recorrido', chofer_id: chofer.id, fecha: ayer() });
  expect(r.ok).toBe(true);
  expect(r.puntos).toBe(25);
  expect(r.bateria).toBe(80);

  // Al cerrar sesión se apaga el GPS
  await page.evaluate(() => salir());
  await expect.poll(() => page.evaluate(() => window.__gps.quitado)).toBe(true);
  expect(page.errores).toEqual([]);
});
