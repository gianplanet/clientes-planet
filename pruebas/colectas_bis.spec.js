// Colectas bis: copia en prueba de Colectas que toma los clientes de la ficha de Comercial.
import { test, expect } from '@playwright/test';
import { ventana, entrar, apiDe, ref } from './ayuda.js';

test('Colectas bis: solo admins, con los clientes de la ficha y lo que les falta', async ({ browser }) => {
  const page = await ventana(browser, { viewport: { width: 1366, height: 768 } });
  await entrar(page, 'ana.planet');
  const conLugar = ref('BAZAR'), sinLugar = ref('LIBRERIA');
  const alta = (d) => apiDe(page, { action: 'com_guardar', llegada: 'colecta', ...d });
  expect((await alta({ nombre: conLugar, corte: '13:00', contactos: [{ nombre: 'Pablo', telefono: '11 0000 0002', para: 'Pagos' }, { nombre: 'Laura', telefono: '11 0000 0001', para: 'Colectas' }],
    puntos_nuevos: [{ direccion: 'Mitre 100', localidad: 'Munro', horario: '11:00', dias: 'LMXJVS' }] })).ok).toBe(true);
  expect((await alta({ nombre: sinLugar })).ok).toBe(true);
  const chofer = ref('Ale');
  await apiDe(page, { action: 'cbis_chofer', nombre: chofer, vehiculo: 'auto', cobra_colecta: true });

  await page.click('#colectas-bis-btn');
  await expect(page.locator('#planet-colectas-bis')).toBeVisible();
  const bis = page.locator('#planet-colectas-bis');
  await bis.locator('.col-tab[data-v="clientes"]').click();
  const fila = (n) => page.locator('#cbi-puntos tr', { hasText: n });
  await expect(fila(conLugar)).toContainText('corte 13:00');
  await expect(fila(conLugar)).toContainText('Laura');            // el de Colectas, no el de Pagos
  await expect(fila(conLugar).locator('.cbi-falta')).toHaveText('chofer');
  await expect(fila(sinLugar).locator('.cbi-falta')).toContainText('lugar de colecta');

  // Se completa el chofer y el costo
  await fila(conLugar).getByText('Editar').click();
  await page.click('#cp-chofer-btn');
  await page.fill('.col-pick-busca', chofer);
  await page.keyboard.press('Enter');
  await page.fill('#cp-costo', '7000');
  await page.locator('#modal-col').getByText('Guardar', { exact: true }).click();
  await expect(fila(conLugar)).toContainText(chofer);
  await expect(fila(conLugar).locator('.cbi-falta')).toHaveText('');
  await page.check('#cbi-con-falta');
  await expect(fila(conLugar)).toHaveCount(0);
  await expect(fila(sinLugar)).toHaveCount(1);
  await page.uncheck('#cbi-con-falta');

  // Cambia el corte en Comercial: el bis lo toma, también en un día ya armado
  const f = (await apiDe(page, { action: 'com_fichas' })).fichas.find((x) => x.nombre === conLugar);
  await page.evaluate(() => { cbiFecha = '2099-01-05'; });
  await bis.locator('.col-tab[data-v="dia"]').click();
  const dia = page.locator('#cbi-lista tr', { hasText: conLugar });
  await expect(dia).toContainText('13:00');
  await expect(dia.locator('.cbi-tel')).toHaveAttribute('title', /Laura/);
  // El renglón hace lo mismo que la tarjeta: paquetes, retiró y llegó al depósito
  await dia.locator('.col-paq').fill('12');
  await dia.locator('.col-paq').press('Tab');
  await expect(page.locator('#cbi-totales')).toContainText('12 paquetes');
  await dia.getByRole('button', { name: 'Retiró' }).click();
  await dia.getByRole('button', { name: 'Llegó al depósito' }).click();
  await expect(dia).toHaveClass(/hecha/);
  await dia.getByLabel('Editar').click();
  await expect(page.locator('#modal-col-cuerpo .cbi-detalle')).toContainText('Laura');
  await page.locator('#modal-col').getByText('Cancelar').click();
  expect((await apiDe(page, { action: 'com_guardar', ...f, corte: '15:30' })).ok).toBe(true);
  await page.evaluate(() => cargarColectasBis());
  await expect(dia).toContainText('15:30');

  // En pantalla angosta vuelven las tarjetas
  await page.setViewportSize({ width: 1000, height: 800 });
  await expect(page.locator('#cbi-lista .col-fila', { hasText: conLugar })).toBeVisible();
  await page.setViewportSize({ width: 1366, height: 768 });
  await expect(dia).toBeVisible();

  // Las demás pestañas abren, y la ficha se abre desde el bis
  for (const v of ['rutas', 'deposito', 'choferes', 'resumen']) {
    await bis.locator(`.col-tab[data-v="${v}"]`).click();
    await expect(page.locator('#cbi-v-' + v)).toBeVisible();
  }
  await bis.locator('.col-tab[data-v="clientes"]').click();
  await fila(sinLugar).getByText('Ficha').click();
  await expect(page.locator('#cf-nombre')).toHaveValue(sinLugar);
  expect(page.errores).toEqual([]);

  // Quien no es admin no lo ve, aunque tenga Colectas
  await apiDe(page, { action: 'editar_usuario', usuario: 'beto.planet', colectas: true });
  const beto = await ventana(browser);
  await entrar(beto, 'beto.planet');
  await expect(beto.locator('#colectas-btn')).toBeVisible();
  await expect(beto.locator('#colectas-bis-btn')).toBeHidden();
  await apiDe(page, { action: 'editar_usuario', usuario: 'beto.planet', colectas: false });
  // Con muchas empresas, Usuarios arranca con los grupos cerrados: no se dejan clientes de más para las otras pruebas
  for (const c of (await apiDe(page, { action: 'com_fichas' })).fichas.filter((x) => [conLugar, sinLugar].includes(x.nombre))) {
    expect((await apiDe(page, { action: 'eliminar_cliente', id: c.id })).ok).toBe(true);
  }
});
