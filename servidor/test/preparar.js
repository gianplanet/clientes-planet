// Antes de cada archivo de pruebas: la estructura de migrations/.
// Antes de cada prueba: todas las tablas vacías, para que no se pisen entre sí.
import { beforeEach } from 'vitest';
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';

await applyD1Migrations(env.DB, env.MIGRACIONES);

const TABLAS = ['usuarios', 'consultas', 'mensajes', 'eventos', 'clientes', 'cliente_contactos', 'cliente_puntos', 'notas', 'sesiones', 'intentos_login',
  'cobros', 'cobros_cambios', 'cob_rendiciones', 'cob_visitas',
  'col_choferes', 'col_puntos', 'col_dias', 'col_colectas', 'col_cambios', 'col_ld_externas', 'col_ubicaciones', 'col_descargas', 'col_tele',
  'torre_dia', 'torre_eventos', 'torre_ne', 'torre_asignaciones', 'torre_alertas', 'torre_vistos', 'torre_reportes', 'torre_novedades', 'torre_telefonos', 'torre_turnos', 'gps_puntos', 'devoluciones'];
beforeEach(async () => {
  await env.DB.batch(TABLAS.map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
});
