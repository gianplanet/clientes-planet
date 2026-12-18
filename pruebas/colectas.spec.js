// Colectas: la persona de "solo Colectas" carga el día, y alguien de Planet
// con el permiso lo ve desde su menú.
import { test, expect } from '@playwright/test';

import { ventana, entrar, apiDe, ref } from './ayuda.js';

async function entrarColectas(page) {
  await page.fill('#login-user', 'carla.colectas');
  await page.fill('#login-pass', 'clave123');
  await page.click('#login-btn');
  await expect(page.locator('#planet-colectas')).toHaveClass(/active/);
}

// Un chofer y un cliente que colecta todos los días hábiles
async function cargarCliente(page) {
  const nombre = ref('Anika');
  const chofer = await apiDe(page, { action: 'col_chofer', nombre: ref('Polimeni'), vehiculo: 'camioneta', flete: true, cobra_colecta: true });
  await apiDe(page, {
    action: 'col_punto', cliente: nombre, direccion: 'Av San Martin 2159', localidad: 'Paternal',
    horario: '11:00', llegada: '12:00', dias: 'LMXJVS', chofer_id: chofer.id, costo: 15000,
  });
  return nombre;
}

test('solo Colectas: entra directo, sin menú ni consultas', async ({ browser }) => {
  const page = await ventana(browser);
  await entrarColectas(page);
  await expect(page.locator('#screen-planet .sidebar')).toBeHidden();
  await expect(page.locator('#planet-role')).toHaveText('Colectas');
  expect(page.errores).toEqual([]);
});

test('agregar un cliente, cargarlo en el día, retirar y llegar a la base', async ({ browser }) => {
  const page = await ventana(browser);
  await entrarColectas(page);
  const cliente = await cargarCliente(page);

  // Un día con la lista ya armada (el de hoy puede ser domingo): se agrega a mano
  await page.evaluate(() => colIrADia(colHoy()));
  await page.evaluate(() => colCargarDatos());
  await page.click('text=+ Agregar colecta');
  await page.fill('#ca-busca', cliente.slice(0, 8));
  await page.locator('#ca-sug button', { hasText: cliente }).first().click();
  await expect(page.locator('#ca-horario')).toHaveValue('11:00');
  await page.locator('#modal-col .btn-chico.primario').click();
  await expect(page.locator('#modal-col')).not.toHaveClass(/active/);

  const fila = page.locator('.col-fila', { hasText: cliente }).last();
  await expect(fila).toContainText('depósito 12:00');

  // Chofer con buscador: se saca, y se vuelve a poner escribiendo parte del nombre + Enter
  const nombre = await page.evaluate((cli) => colChofer(colPuntos.find((p) => p.cliente === cli).chofer_id).nombre, cliente);
  await fila.locator('.col-chofer').click();
  await expect(page.locator('.col-pick')).toContainText('Habitual de este cliente');
  await page.locator('.col-pick-op.sin').click();
  await expect(fila.locator('.col-chofer')).toHaveText('Sin chofer');
  await fila.locator('.col-chofer').click();
  await page.locator('.col-pick-busca').fill(nombre.split('-').slice(1).join('-'));   // la parte única (en paralelo hay otros "Polimeni")
  await page.locator('.col-pick-busca').press('Enter');
  await expect(fila.locator('.col-chofer')).toContainText(nombre);
  await fila.locator('.col-paq').fill('38');
  await fila.locator('.col-paq').dispatchEvent('change');
  await fila.locator('text=Retiró').click();
  await expect(fila).toHaveClass(/camino/);
  await fila.locator('text=Llegó al depósito').click();
  await expect(fila).toHaveClass(/hecha/);
  await expect(fila.locator('.col-hecho')).toContainText('En depósito');

  // Quedó guardado en el servidor
  const dia = await apiDe(page, { action: 'col_dia', fecha: await page.evaluate(() => colHoy()) });
  const c = dia.colectas.filter((x) => x.cliente === cliente).pop();
  expect(c).toMatchObject({ estado: 'hecha', paquetes: 38, costo: 15000 });
  expect(c.retiro).toMatch(/^\d\d:\d\d$/);
  expect(page.errores).toEqual([]);
});

test('no se hizo con motivo, y el resumen lo cuenta', async ({ browser }) => {
  const page = await ventana(browser);
  await entrarColectas(page);
  const cliente = await cargarCliente(page);
  const hoy = await page.evaluate(() => colHoy());
  const punto = (await apiDe(page, { action: 'col_datos' })).puntos.find((p) => p.cliente === cliente);
  await apiDe(page, { action: 'col_agregar', fecha: hoy, punto_id: punto.id });
  await page.evaluate(() => colCargarDia());
  const fila = page.locator('.col-fila', { hasText: cliente }).last();
  await fila.locator('.col-motivo').selectOption('Sin paquetes');
  await expect(fila).toHaveClass(/ no/);

  await page.click('.col-tab[data-v="resumen"]');
  await page.evaluate((f) => { $('col-res-desde').value = f; $('col-res-hasta').value = f; return colCargarResumen(); }, hoy);
  await expect(page.locator('#col-res-tablas')).toContainText(cliente);
  await expect(page.locator('#col-res-tablas')).toContainText('Sin paquetes');
  expect(page.errores).toEqual([]);
});

test('Planet sin el permiso no ve Colectas; con el permiso, sí', async ({ browser }) => {
  const page = await ventana(browser);
  await entrar(page, 'beto.planet');
  await expect(page.locator('#colectas-btn')).toBeHidden();
  const admin = await ventana(browser);
  await entrar(admin, 'ana.planet');
  expect((await apiDe(admin, { action: 'editar_usuario', usuario: 'beto.planet', colectas: true })).ok).toBe(true);
  await page.reload();
  await expect(page.locator('#colectas-btn')).toBeVisible();
  await page.click('#colectas-btn');
  await expect(page.locator('#planet-colectas')).toHaveClass(/active/);
  await apiDe(admin, { action: 'editar_usuario', usuario: 'beto.planet', colectas: false });
  expect(page.errores).toEqual([]);
});

test('depósito: Entró y Salió con reloj, y la tele lo muestra con su link', async ({ browser }) => {
  const page = await ventana(browser);
  await entrarColectas(page);
  const cliente = await cargarCliente(page);
  // Una colecta de hoy retirada por su chofer habitual
  const hoy = await page.evaluate(() => colHoy());
  const { puntos } = await apiDe(page, { action: 'col_datos' });
  const p = puntos.find((x) => x.cliente === cliente);
  const { id } = await apiDe(page, { action: 'col_agregar', fecha: hoy, punto_id: p.id });
  await apiDe(page, { action: 'col_guardar', id, estado: 'retirada', retiro: '10:00', paquetes: 9 });
  await page.evaluate(() => colCargarDatos());

  await page.click('.col-tab[data-v="deposito"]');
  const fila = page.locator('.dep-card', { hasText: cliente });
  await expect(fila).toContainText('9 paq.');
  await fila.locator('.dep-btn.entro').click();
  const descargando = page.locator('.dep-card[data-entro]', { hasText: cliente });
  await expect(descargando.locator('.dep-reloj')).toHaveText(/^00:0\d$/);

  // La tele, con el link de Colectas → Depósito
  const { clave } = await apiDe(page, { action: 'col_tele' });
  const tele = await page.context().newPage();
  await tele.goto('/tele.html?t=' + clave);
  await expect(tele.locator('.anden[data-entro]')).toContainText('9 paq.');
  await expect(tele.locator('.anden.libre')).toHaveCount(3);

  await descargando.locator('.dep-btn.salio').click();
  await expect(page.locator('.dep-card.salio')).toHaveCount(1);
  await tele.reload();
  await expect(tele.locator('.anden.libre')).toHaveCount(4);
  expect(page.errores).toEqual([]);
});
