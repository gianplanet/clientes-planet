// La entrada con el camión: sale al ingresar, no al recargar, y nunca traba el portal.
import { test, expect } from '@playwright/test';
import { ventana } from './ayuda.js';

async function poner(page, clave = 'clave123', usuario = 'ana.planet') {
  await page.fill('#login-user', usuario);
  await page.fill('#login-pass', clave);
  await page.click('#login-btn');
}

test('sale al ingresar y se va sola; al recargar no aparece', async ({ browser }) => {
  const page = await ventana(browser, { conIntro: true });
  await poner(page, 'mala');
  await expect(page.locator('#login-error')).toBeVisible();
  await expect(page.locator('.intro')).toHaveCount(0);          // con la clave mal no sale
  await poner(page);
  await expect(page.locator('.intro')).toBeVisible();
  await expect(page.locator('#screen-planet')).toHaveClass(/active/);   // el portal carga por detrás
  if (process.env.SALIDA) { await page.waitForTimeout(1300); await page.screenshot({ path: process.env.SALIDA + '/14-a.png' }); await page.waitForTimeout(1500); await page.screenshot({ path: process.env.SALIDA + '/14-b.png' }); }
  await expect(page.locator('.intro')).toHaveCount(0, { timeout: 6000 });
  await page.reload();
  await expect(page.locator('#screen-planet')).toHaveClass(/active/);
  await expect(page.locator('.intro')).toHaveCount(0);
  expect(page.errores.filter((e) => !/40[01]/.test(e))).toEqual([]);
});

test('se saltea con un toque o una tecla, y no sale si el equipo pide menos movimiento', async ({ browser }) => {
  const page = await ventana(browser, { conIntro: true, viewport: { width: 375, height: 700 } });
  await poner(page, 'clave123', 'nico.nume');
  await page.locator('.intro').click();
  await expect(page.locator('.intro')).toHaveCount(0, { timeout: 1000 });
  await expect(page.locator('#screen-client')).toHaveClass(/active/);

  const otra = await ventana(browser, { conIntro: true });
  await poner(otra);
  await expect(otra.locator('.intro')).toBeVisible();
  await otra.keyboard.press('Escape');
  await expect(otra.locator('.intro')).toHaveCount(0, { timeout: 1000 });

  const quieta = await ventana(browser, { conIntro: true, reducedMotion: 'reduce' });
  await poner(quieta);
  await expect(quieta.locator('#screen-planet')).toHaveClass(/active/);
  await expect(quieta.locator('.intro')).toHaveCount(0);
  expect([...page.errores, ...otra.errores, ...quieta.errores]).toEqual([]);
});
