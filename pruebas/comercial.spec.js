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
  await page.locator('.com-nuevo [data-k="localidad"]').fill('Morón');
  await page.locator('.com-nuevo [data-k="horario"]').fill('11:00');
  await page.click('#cf-guardar');
  const fila = page.locator('.com-fila', { hasText: empresa });
  await expect(fila).toContainText('Calle Falsa 123');
  await expect(fila.locator('.com-dir')).toHaveText('Calle Falsa 123');
  await expect(fila.locator('.com-loc')).toHaveText('Morón');
  await expect(fila).toContainText('Lun a Vie');
  await expect(fila).toContainText('Laura');
  await expect(fila).not.toContainText('Falta');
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
  await page.click('#com-embudo');
  await page.getByLabel('Inactivos').check();
  await page.getByLabel('Activos', { exact: true }).uncheck();
  await page.click('text=Listo');
  await expect(page.locator('.com-fila', { hasText: empresa })).toContainText('Inactivo');
  await admin.reload();
  await expect(admin.locator('#pnq-cliente option', { hasText: 'NUME' })).toHaveCount(1);
  await expect(admin.locator(`#pnq-cliente option[value="${empresa}"]`)).toHaveCount(0);
  expect(admin.errores.concat(page.errores)).toEqual([]);
});

test('la casilla de la ficha suma el cliente a Contrareembolso y a Rendiciones, y al destildarla sale', async ({ browser }) => {
  const admin = await ventana(browser);
  await entrar(admin, 'ana.planet');
  await apiDe(admin, { action: 'editar_usuario', usuario: 'ana.planet', cobros: true });
  await admin.reload();
  const empresa = ref('COBRO');
  await admin.evaluate(() => irA('planet-clientes'));
  await admin.click('#com-vista-lista .btn-send');
  await admin.fill('#cf-nombre', empresa);
  await admin.check('#cf-contrareembolso');
  await admin.click('#cf-guardar');
  await expect(admin.locator('.com-fila', { hasText: empresa })).toBeVisible();

  await admin.evaluate(() => irA('planet-cobros'));
  await expect(admin.locator('#cob-clientes .client-chip', { hasText: empresa })).toBeVisible();
  await expect(admin.locator('#cob-clientes .client-chip', { hasText: 'GETBOX' })).toHaveCount(0);   // sin tildar, no aparece
  await admin.evaluate(() => cobVista('rend'));
  await expect(admin.locator('#ren-cliente option', { hasText: empresa })).toHaveCount(1);
  if (process.env.SALIDA) await admin.screenshot({ path: process.env.SALIDA + '/8-cobros.png' });

  await admin.evaluate(() => irA('planet-clientes'));
  await admin.locator('.com-fila', { hasText: empresa }).click();
  await admin.uncheck('#cf-contrareembolso');
  await admin.click('#cf-guardar');
  await expect(admin.locator('.com-fila', { hasText: empresa })).toBeVisible();
  await admin.evaluate(() => { cobVista('cobros'); irA('planet-cobros'); });
  await expect(admin.locator('#cob-clientes .client-chip', { hasText: empresa })).toHaveCount(0);
  await apiDe(admin, { action: 'editar_usuario', usuario: 'ana.planet', cobros: false });
  expect(admin.errores).toEqual([]);
});

test('embudo: cruza estado y forma de trabajar; tocar Clientes con una ficha abierta vuelve a la lista', async ({ browser }) => {
  const admin = await ventana(browser);
  await entrar(admin, 'ana.planet');
  const m = ref('MOOV'), w = ref('SINC'), x = ref('BAJA');
  for (const [nombre, llegada, estado] of [[m, 'moovex', 'activo'], [w, 'sin', 'activo'], [x, 'moovex', 'inactivo']]) {
    expect((await apiDe(admin, { action: 'com_guardar', nombre, llegada, estado })).ok).toBe(true);
  }
  const boton = admin.locator('#admin-clientes-btn'), fila = (t) => admin.locator('.com-fila', { hasText: t });
  await admin.evaluate(() => irA('planet-clientes'));
  await expect(fila(w)).toBeVisible();
  await expect(fila(w)).not.toContainText('FALTA DIRECCIÓN');      // Sin colecta: no hace falta
  await expect(fila('GETBOX')).toContainText('FALTA DIRECCIÓN');   // sin definir
  await admin.click('#com-embudo');
  await admin.getByLabel('Moovex').check();
  await expect(fila(m)).toBeVisible();
  await expect(fila(w)).toHaveCount(0);
  await expect(fila(x)).toHaveCount(0);       // Moovex pero inactivo
  await admin.getByLabel('Inactivos').check();
  await expect(fila(x)).toBeVisible();
  await admin.keyboard.press('Escape');
  await expect(admin.locator('#com-filtro')).toBeHidden();
  await admin.locator('#com-elegidos button', { hasText: 'Moovex' }).click();   // se saca desde la etiqueta
  await expect(fila(w)).toBeVisible();

  await fila(m).click();
  await expect(admin.locator('#com-ficha')).toBeVisible();
  await boton.click();
  await expect(admin.locator('#com-vista-lista')).toBeVisible();
  await expect(admin.locator('#com-ficha')).toBeHidden();
  // Con cambios sin guardar pregunta: si dice que no, sigue en la ficha
  await fila(m).click();
  await admin.fill('#cf-notas', 'algo');
  admin.removeAllListeners('dialog');
  admin.once('dialog', (d) => d.dismiss());
  await boton.click();
  await expect(admin.locator('#cf-notas')).toHaveValue('algo');
  admin.once('dialog', (d) => d.accept());
  await boton.click();
  await expect(admin.locator('#com-vista-lista')).toBeVisible();
  if (process.env.SALIDA) {
    const p = (await apiDe(admin, { action: 'com_guardar', nombre: ref('TIENDA'), llegada: 'colecta', corte: '13:00', contactos: [{ nombre: 'Laura', telefono: '11 0000 0001' }, { nombre: 'Leo', email: 'a@b.com' }], puntos_nuevos: [{ direccion: 'Calle Falsa 123', localidad: 'Morón', dias: 'LMXJV' }, { direccion: 'Av. Inventada 4500 piso 3', localidad: 'CABA', dias: 'LX' }] }));
    await admin.reload(); await admin.evaluate(() => irA('planet-clientes')); await admin.click('#com-embudo'); await admin.waitForTimeout(5000);
    await admin.screenshot({ path: process.env.SALIDA + '/9-tabla.png' });
    await admin.setViewportSize({ width: 375, height: 760 }); await admin.waitForTimeout(500);
    await admin.screenshot({ path: process.env.SALIDA + '/9-cel-filtro.png' });
    await admin.click('text=Listo'); await admin.evaluate(() => scrollTo(0, 9999)); await admin.waitForTimeout(400);
    await admin.screenshot({ path: process.env.SALIDA + '/9-cel.png' });
    console.log('ancho de más:', await admin.evaluate(() => document.documentElement.scrollWidth - innerWidth));
  }
  // Con muchas empresas Usuarios arranca plegado: no se dejan para las pruebas que siguen
  for (const f of (await apiDe(admin, { action: 'com_fichas' })).fichas.filter((c) => [m, w, x].includes(c.nombre))) await apiDe(admin, { action: 'eliminar_cliente', id: f.id });
  expect(admin.errores).toEqual([]);
});
