// ═══ APP DE ANDROID DEL CHOFER ═══
// La APK (carpeta "App choferes", hecha con Capacitor) abre este mismo portal.
// Adentro de la app, y solo para un chofer, esto toma el lugar de la ubicación
// del navegador: guarda la posición todo el turno, también con la pantalla
// apagada, y la manda al servidor en tandas (chf_gps). Sin señal, la guarda en
// el celular y la manda cuando vuelve.
// En el navegador común no hace nada.

const APP_NATIVA = !!(window.Capacitor && typeof Capacitor.isNativePlatform === 'function' && Capacitor.isNativePlatform());
const APP_FRANJA = { desde: 6, hasta: 22 };       // igual que el servidor (servidor/src/gps.js)
const APP_ACEPTO = 'gps_acepto_v1';               // versión del texto que aceptó
const APP_COLA = 'gps_cola';
const APP_COLA_MAX = 6000;                        // ~2 días sin señal; si se llena, se tiran los más viejos
const APP_TANDA = 400;
const APP_MANDAR_CADA_MS = 60000;

let appWatcher = null;
let appUltimoEnvio = 0;
let appEnviando = false;
let appUltimoPunto = null;                        // { t, acc }
let appError = '';
let appTimer = null;

const appPlugin = (nombre) => (APP_NATIVA && Capacitor.Plugins && Capacitor.Plugins[nombre]) || null;
const appHoraAR = (ms) => new Date(ms - 3 * 3600000).getUTCHours();
const appEnFranja = (ms = Date.now()) => { const h = appHoraAR(ms); return h >= APP_FRANJA.desde && h < APP_FRANJA.hasta; };

function appCola() { try { return JSON.parse(localStorage.getItem(APP_COLA) || '[]'); } catch { return []; } }
function appGuardarCola(c) { try { localStorage.setItem(APP_COLA, JSON.stringify(c.slice(-APP_COLA_MAX))); } catch { /* lleno: se pierde lo último */ } }

// Lo llama chofer.js en lugar de la ubicación del navegador
function appGpsArrancar() {
  if (!APP_NATIVA || !sesion || sesion.team !== 'chofer') return;
  if (localStorage.getItem(APP_ACEPTO) !== '1') { appPedirAcuerdo(); return; }
  if (appWatcher !== null) { appMandar(); return; }
  const bg = appPlugin('BackgroundGeolocation');
  if (!bg) { appError = 'Esta versión de la app no tiene el GPS. Pedile a la oficina la última.'; chfPintarUbic(); return; }
  appWatcher = 'arrancando';
  // Android 13 o más nuevo: sin permiso de notificaciones no se ve el aviso fijo de "registrando"
  const notif = appPlugin('LocalNotifications');
  (notif ? notif.requestPermissions().catch(() => {}) : Promise.resolve()).then(() => bg.addWatcher({
    backgroundTitle: 'Planet · registrando tu recorrido',
    backgroundMessage: 'De 6 a 22 h, para medir km y tiempos de colecta y reparto.',
    requestPermissions: true,
    stale: false,
    distanceFilter: 25,
  }, appNuevaPosicion)).then((id) => {
    appWatcher = id;
    // Quieto, el GPS no avisa nada: igual se manda lo pendiente cada minuto
    clearInterval(appTimer);
    appTimer = setInterval(() => { if (appCola().length) appMandar(); }, APP_MANDAR_CADA_MS);
  }).catch((e) => { appWatcher = null; appError = 'No se pudo arrancar el GPS: ' + (e && e.message || e); chfPintarUbic(); });
}

function appGpsParar() {
  const bg = appPlugin('BackgroundGeolocation');
  if (bg && appWatcher && appWatcher !== 'arrancando') bg.removeWatcher({ id: appWatcher }).catch(() => {});
  appWatcher = null;
  clearInterval(appTimer);
}

async function appNuevaPosicion(pos, error) {
  if (error) {
    appError = error.code === 'NOT_AUTHORIZED'
      ? 'No diste permiso de ubicación. Tocá acá para abrir los ajustes y permitila.'
      : 'No se pudo leer la ubicación.';
    chfPintarUbic();
    return;
  }
  appError = '';
  const t = Math.round(pos.time || Date.now());
  if (!appEnFranja(t)) { chfPintarUbic(); return; }
  appUltimoPunto = { t, acc: pos.accuracy };
  const bat = await appBateria();
  // Leer y guardar la cola sin esperas en el medio: si llegan dos posiciones juntas, no se pisan
  const cola = appCola();
  cola.push({
    t, lat: pos.latitude, lng: pos.longitude,
    acc: pos.accuracy != null ? Math.round(pos.accuracy) : null,
    vel: pos.speed != null ? Math.round(pos.speed * 36) / 10 : null,   // m/s → km/h
    bat,
  });
  appGuardarCola(cola);
  chfPintarUbic();
  if (cola.length >= 20 || Date.now() - appUltimoEnvio > APP_MANDAR_CADA_MS) appMandar();
}

let appBat = { valor: null, cuando: 0 };
async function appBateria() {
  if (Date.now() - appBat.cuando < 5 * 60000) return appBat.valor;
  const dev = appPlugin('Device');
  try { const b = dev && await dev.getBatteryInfo(); appBat = { valor: b && b.batteryLevel != null ? Math.round(b.batteryLevel * 100) : null, cuando: Date.now() }; }
  catch { appBat = { valor: null, cuando: Date.now() }; }
  return appBat.valor;
}

async function appMandar() {
  if (appEnviando || !sesion) return;
  appEnviando = true;
  try {
    let cola = appCola();
    while (cola.length) {
      const tanda = cola.slice(0, APP_TANDA);
      const res = await api({ action: 'chf_gps', puntos: tanda });
      if (!res.ok) break;                      // sin señal o error: queda para la próxima
      appUltimoEnvio = Date.now();
      cola = appCola().filter((p) => !tanda.some((x) => x.t === p.t));
      appGuardarCola(cola);
    }
  } finally {
    appEnviando = false;
    chfPintarUbic();
    if (!document.hidden && Date.now() - appUltimoEnvio < 5000) appMiDia();   // con lo recién mandado
  }
}

// Texto para la franja de ubicación de la pantalla del chofer
function appEstadoUbic() {
  if (localStorage.getItem(APP_ACEPTO) !== '1') return { clase: 'no', html: '⚠ Falta que aceptes el registro del recorrido. <a href="#" onclick="appPedirAcuerdo();return false">Ver</a>' };
  if (appError) return { clase: 'denegada', html: `⚠ <a href="#" onclick="appAbrirAjustes();return false">${esc(appError)}</a>` };
  if (!appEnFranja()) return { clase: '', html: 'Fuera de horario (6 a 22 h): no se registra tu ubicación.' };
  if (!appUltimoPunto) return { clase: '', html: 'Buscando señal de GPS…' };
  const pend = appCola().length;
  const hora = new Date(appUltimoPunto.t).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });
  return { clase: 'ok', html: `<span class="chf-punto"></span> Registrando tu recorrido · ${hora}${pend > 20 ? ` · ${pend} puntos sin mandar (sin señal)` : ''}` };
}

function appAbrirAjustes() {
  const bg = appPlugin('BackgroundGeolocation');
  if (bg && bg.openSettings) bg.openSettings();
}

// ── ACUERDO ──
// Una vez por celular: qué se registra, cuándo y para qué.
function appPedirAcuerdo() {
  if ($('modal-gps')) { $('modal-gps').classList.add('active'); return; }
  const m = document.createElement('div');
  m.className = 'modal-overlay active';
  m.id = 'modal-gps';
  m.innerHTML = `<div class="modal-content">
    <div class="modal-title">Registro del recorrido</div>
    <p>Mientras tengas la sesión abierta en esta app, Planet registra la ubicación de este celular <b>de 6 a 22 h</b>, también con la pantalla apagada.</p>
    <p>Se usa para medir los km y los tiempos de tus colectas y del reparto, y para que la oficina sepa dónde estás durante el turno. Fuera de ese horario, o si cerrás la sesión, no se registra nada.</p>
    <p>Android te va a pedir dos permisos: <b>ubicación</b> (elegí "Mientras la app está en uso") y <b>notificaciones</b> (Permitir). Arriba vas a ver un aviso fijo mientras se registra.</p>
    <div class="app-gps-botones">
      <button class="btn-secondary" onclick="appRechazar()">Ahora no</button>
      <button class="btn-primary" onclick="appAceptar()">Acepto</button>
    </div>
  </div>`;
  document.body.appendChild(m);
}

function appAceptar() {
  localStorage.setItem(APP_ACEPTO, '1');
  $('modal-gps').classList.remove('active');
  appGpsArrancar();
  chfPintarUbic();
}

function appRechazar() {
  $('modal-gps').classList.remove('active');
  chfPintarUbic();
}

// ── CÓMO ME FUE ──
async function appMiDia() {
  const el = $('chf-midia');
  if (!el) return;
  el.innerHTML = '<div class="spinner"></div>';
  const r = await api({ action: 'chf_recorrido' });
  if (!r.ok) { el.innerHTML = `<p class="chf-meta">${esc(r.error || 'No se pudo cargar')}</p>`; return; }
  if (!r.viajes || !r.viajes.length) { el.innerHTML = '<p class="chf-meta">Todavía no hay recorrido registrado hoy.</p>'; return; }
  const hs = (min) => `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
  const t = r.totales || {};
  const fila = (nombre, x) => x ? `<div class="chf-midia-fila"><b>${nombre}</b><span>${x.viajes} viaje${x.viajes === 1 ? '' : 's'} · ${x.km_sin_ida ?? x.km} km · ${hs(x.minutos_sin_ida ?? x.minutos)}</span></div>` : '';
  const colectas = r.viajes.reduce((s, v) => s + v.colectas, 0);
  el.innerHTML = `<div class="chf-midia">
    ${fila('Colecta', t.colecta)}
    ${r.ida ? `<div class="chf-midia-fila"><b>Ida desde tu casa</b><span>${r.ida.km} km · ${hs(r.ida.minutos)}</span></div>` : ''}
    ${fila('Reparto', t.reparto)}
    <div class="chf-meta">${colectas} colecta${colectas === 1 ? '' : 's'} visitada${colectas === 1 ? '' : 's'} · registrado de ${esc(r.desde)} a ${esc(r.hasta)}</div>
  </div>`;
}

if (APP_NATIVA) {
  document.documentElement.classList.add('app-nativa');
  // Al cerrar sesión se deja de registrar
  const salirDelPortal = salir;
  salir = function (...args) { appGpsParar(); return salirDelPortal.apply(this, args); };
  // Al volver a la app: manda lo pendiente
  document.addEventListener('visibilitychange', () => { if (!document.hidden && appWatcher !== null) appMandar(); });
}
