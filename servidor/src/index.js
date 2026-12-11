/**
 * Portal Clientes Planet — servidor en Cloudflare Workers.
 *
 * Organización:
 *   acciones.js   qué acciones hay y quién puede usar cada una
 *   auth.js       contraseñas, sesiones, límite de intentos
 *   consultas.js  listar, crear, responder, cambiar estado
 *   metricas.js   números para la pantalla de métricas
 *   notas.js      post-its de Planet
 *   admin.js      usuarios y clientes
 *   imagenes.js   fotos adjuntas
 *   http.js / util.js  respuestas, fechas y ayudas chicas
 *
 * La estructura de la base está en migrations/ (se aplica con wrangler).
 */

import { CORS, responderJson, leerParametros, err } from './http.js';
import { ejecutar } from './acciones.js';
import { servirImagen } from './imagenes.js';
import { leerTorre, cierreTorre, fuenteLightdata, MAX_FICHAS } from './torre.js';
import { servirReporte, reportesAutomaticos } from './torre_reporte.js';

export default {
  async fetch(request, env, ejecucion) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
    if (url.pathname.startsWith('/img/')) return servirImagen(env, url);
    // Tarjeta del reporte de fin de ruta (la clave es larga y al azar)
    if (url.pathname.startsWith('/reporte/')) return servirReporte(env, url.pathname.slice(9));

    const p = await leerParametros(request, url);
    if (!p.action) return responderJson(err('Falta el parámetro action'));

    const ctx = { origen: url.origin, ip: request.headers.get('CF-Connecting-IP') || '', ejecucion };
    try {
      return responderJson(await ejecutar(String(p.action), p, env, ctx));
    } catch (e) {
      // El detalle queda en los registros de Cloudflare, no se le muestra al usuario
      console.error('Error en', p.action, e);
      return responderJson(err('Error interno del servidor. Probá de nuevo en unos segundos.'));
    }
  },

  // Tarea programada (cada 5 minutos, ver wrangler.toml): el lector de la Torre de control.
  // Él mismo decide si toca leer (horario, 5 minutos desde la última, si ya no queda nadie).
  // Después, el cierre de los días terminados con las fichas que dejó libres la lectura.
  async scheduled(evento, env, ejecucion) {
    const fuente = fuenteLightdata(env);
    ejecucion.waitUntil((async () => {
      const r = await leerTorre(env.DB, fuente);
      await cierreTorre(env.DB, fuente, Date.now(), MAX_FICHAS - ((r && r.fichas) || 0));
      await reportesAutomaticos(env.DB, Date.now());   // reportes de fin de ruta: solos, 40 min después de terminar
    })().catch((e) => console.error('Torre de control', e)));
  },
};
