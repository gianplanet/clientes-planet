// Comercial: la ficha única de cada cliente y cómo llega a las demás áreas.
import { test, expect } from '@playwright/test';
import { ventana, entrar, apiDe, ref } from './ayuda.js';

test('solo Comercial: carga un cliente con dos contactos y un lugar, y lo ven Colectas y Consultas', async ({ browser }) => {
  const admin = await ventana(browser);
  await entrar(admin, 'ana.planet');
  const usuario = ref('come').toLowerCase() + '.planet', empresa = ref('BAZAR');
  expect((await apiDe(admin, { action: 'crear_usuario', usuario, nombre: 'Come', password: 'clave123', team: 'secciones', comercial: true })).ok).toBe(true);

  const page = await ventana(browser);
  await entrar(page, usuario);
  await expect(page.locator('#planet-clientes')).toBeVisible();
  await expect(page.locator('.sidebar-item:visible')).toHaveCount(1);
  await page.click('#com-vista-lista .btn-send');
  await page.click('#cf-guardar');
  await expect(page.locator('#com-ficha')).toBeVisible();   // sin nombre no guarda
  await page.fill('#cf-nombre', empresa);
  const contacto = (n) => page.locator('.com-contacto').nth(n);
  await contacto(0).getByLabel('Nombre del contacto').fill('Laura');
  await contacto(0).getByLabel('WhatsApp').fill('11 0000 0001');
  await page.click('text=+ Agregar contacto');
  await contacto(1).getByLabel('Email').fill('pagos@ejemplo.com');
  await contacto(1).getByLabel('Para qué es').selectOption('Pagos');
  await expect(contacto(0).getByLabel('Nombre del contacto')).toHaveValue('Laura');   // sumar otro no borra lo escrito
  await page.selectOption('#cf-llegada', 'colecta');
  await page.click('text=+ Lugar nuevo');
  await page.locator('.com-nuevo [data-k="direccion"]').fill('Calle Falsa 123');
  await page.locator('.com-nuevo [data-k="horario"]').fill('11:00');
  await page.click('#cf-guardar');
  const fila = page.locator('.com-fila', { hasText: empresa });
  await expect(fila).toContainText('Completo');
  await fila.click();
  await expect(page.locator('.com-contacto')).toHaveCount(2);
  await expect(page.locator('.com-lugar')).toContainText('falta chofer');

  // Consultas lo ofrece y Colectas tiene el lugar
  await admin.reload();
  await expect(admin.locator(`#pnq-cliente option[value="${empresa}"]`)).toHaveCount(1);
  await apiDe(admin, { action: 'editar_usuario', usuario: 'ana.planet', colectas: true });
  expect((await apiDe(admin, { action: 'col_datos' })).puntos.find((p) => p.cliente === empresa)).toMatchObject({ direccion: 'Calle Falsa 123', horario: '11:00', dias: 'LMXJV', chofer_id: null });
  await apiDe(admin, { action: 'editar_usuario', usuario: 'ana.planet', colectas: false });

  // Inactivo: sale de la lista y ya no se ofrece para consultas nuevas
  await page.selectOption('#cf-estado', 'inactivo');
  await page.click('#cf-guardar');
  await expect(page.locator('.com-fila', { hasText: empresa })).toHaveCount(0);
  await page.selectOption('#com-filtro', 'inactivo');
  await expect(page.locator('.com-fila', { hasText: empresa })).toContainText('Inactivo');
  await admin.reload();
  await expect(admin.locator('#pnq-cliente option', { hasText: 'NUME' })).toHaveCount(1);
  await expect(admin.locator(`#pnq-cliente option[value="${empresa}"]`)).toHaveCount(0);
  expect(admin.errores.concat(page.errores)).toEqual([]);
});
