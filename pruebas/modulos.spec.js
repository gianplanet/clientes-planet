// La barra lateral con los tres módulos y la página inicial.
import { test, expect } from '@playwright/test';
import { ventana, entrar, apiDe } from './ayuda.js';

const deModulo = (page, m) => page.locator(`.mod[data-modulo="${m}"]`);

test('entra en la página inicial, y cada uno ve solo los módulos que tiene permitidos', async ({ browser }) => {
  const admin = await ventana(browser);
  await entrar(admin, 'ana.planet');
  await admin.reload();
  await expect(admin.locator('#planet-inicio')).toBeVisible();
  await expect(admin.locator('.sidebar-item.active')).toHaveAttribute('data-seccion', 'planet-inicio');
  for (const m of ['operaciones', 'administracion', 'comercial']) await expect(deModulo(admin, m)).toBeVisible();

  // Sin permisos: solo Consultas. Comercial y Administración no aparecen
  const sinNada = { action: 'editar_usuario', usuario: 'beto.planet', cobros: false, colectas: false, torre: false, devoluciones: false };
  expect((await apiDe(admin, sinNada)).ok).toBe(true);
  const page = await ventana(browser);
  await entrar(page, 'beto.planet');
  await expect(deModulo(page, 'operaciones')).toBeVisible();
  await expect(deModulo(page, 'administracion')).toBeHidden();
  await expect(deModulo(page, 'comercial')).toBeHidden();
  await expect(page.locator('.mod .sidebar-item:visible')).toHaveCount(1);

  // Le dan Contrareembolso: aparece Administración, sin Usuarios
  expect((await apiDe(admin, { ...sinNada, cobros: true })).ok).toBe(true);
  await page.reload();
  await expect(deModulo(page, 'administracion')).toBeVisible();
  await expect(deModulo(page, 'administracion').locator('.sidebar-item:visible')).toHaveCount(1);
  await apiDe(admin, sinNada);
  expect(admin.errores.concat(page.errores)).toEqual([]);
});

test('barra desplegable: módulos cerrados al empezar, se abren y quedan como los dejó', async ({ browser }) => {
  const page = await ventana(browser);
  await entrar(page, 'ana.planet');
  await page.evaluate(() => { local.borrar(claveModulos()); local.borrar(claveBarra()); });
  await page.reload();
  await expect(page.locator('#planet-inicio')).toBeVisible();
  await expect(page.locator('.mod .sidebar-item:visible')).toHaveCount(0);
  const com = deModulo(page, 'comercial');
  await com.locator('.mod-cab').click();
  await expect(com.locator('.sidebar-item').first()).toBeVisible();
  await page.reload();
  await expect(com.locator('.sidebar-item').first()).toBeVisible();
  await expect(deModulo(page, 'administracion').locator('.sidebar-item').first()).toBeHidden();

  // Colectas va primera en Operaciones; Nueva consulta está adentro de Consultas
  expect(await page.locator('.mod[data-modulo="operaciones"] .sidebar-item').first().getAttribute('data-seccion')).toBe('planet-colectas');
  await deModulo(page, 'operaciones').locator('.mod-cab').click();
  await page.click('.sidebar-item[data-seccion="planet-consultas"]');
  await page.click('#nueva-btn');
  await expect(page.locator('#planet-nueva')).toBeVisible();
  await expect(page.locator('.sidebar-item.active')).toHaveAttribute('data-seccion', 'planet-consultas');
  await page.click('.volver-consultas');
  await expect(page.locator('#planet-consultas')).toBeVisible();

  // La barra entera se achica a íconos, queda así, y un ícono la despliega
  const ancho = () => page.locator('.sidebar').evaluate((e) => e.offsetWidth);
  await page.click('#barra-boton');
  await expect.poll(ancho).toBeLessThan(60);
  await page.reload();
  await expect.poll(ancho).toBeLessThan(60);
  await deModulo(page, 'administracion').locator('.mod-cab').click();
  await expect.poll(ancho).toBeGreaterThan(200);
  await expect(page.locator('#admin-btn')).toBeVisible();
  expect(page.errores).toEqual([]);
});
