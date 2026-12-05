// ═══ PERFIL DEL CHOFER ═══
// El chofer de colectas entra con su usuario y ve solo sus colectas del día:
// a dónde ir, a qué hora y cuántos paquetes. Marca "Retiré" y "Llegué al
// depósito" (si Lightdata no lo tomó solo), avisa problemas a la oficina y,
// mientras tiene la página abierta, manda su ubicación para el mapa.
// Lo que cambia la oficina le llega como aviso al celular.

const CHF_REFRESCO_MS = 60000;
const CHF_UBIC_CADA_MS = 2 * 60000;       // como mucho una ubicación cada 2 minutos…
const CHF_UBIC_METROS = 150;              // …o antes, si se movió más de 150 m
const CHF_PROBLEMAS = ['No tiene paquetes', 'Está cerrado', 'No me atienden', 'Faltan paquetes', 'Llego tarde'];
const CHF_RECHAZOS = ['No llego a ese horario', 'Estoy lejos', 'No entra en el vehículo', 'Problema con el vehículo'];

let chfDatos = null;
let chfTimer = null;
let chfGeo = null;                         // id de watchPosition
let chfUltimaUbic = null;                  // { lat, lng, cuando }
let chfUbicEstado = '';                    // '' | 'ok' | 'denegada' | 'no'

const chfHora = () => new Date().toLocaleTimeString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', minute: '2-digit', hour12: false });

function abrirVistaChofer() {
  $('planet-name').textContent = sesion.nombre;
  $('planet-role').textContent = 'Chofer · Colectas';
  $('planet-avatar').textContent = (sesion.nombre || '?')[0];
  $('planet-avatar').style.background = avatarColor(sesion.nombre);
  $('screen-planet').classList.add('solo-chofer');
  mostrarPantalla('screen-planet');
  document.querySelectorAll('#screen-planet .planet-sub').forEach(s => s.classList.toggle('active', s.id === 'planet-chofer'));
  chfCargar();
  clearInterval(chfTimer);
  chfTimer = setInterval(() => { if (!document.hidden) chfCargar(true); }, CHF_REFRESCO_MS);
  chfArrancarUbicacion();
  chfPintarAvisos();
}

// Al volver a la página: recarga y retoma la ubicación
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !sesion || sesion.team !== 'chofer') return;
  chfCargar(true);
  chfArrancarUbicacion();
});

async function chfCargar(callado) {
  if (!callado && !chfDatos) $('chf-lista').innerHTML = esqueletoHtml(3);
  const res = await api({ action: 'chf_dia' });
  if (!res.ok) {
    if (!callado) $('chf-lista').innerHTML = `<div class="empty-state"><p>${esc(res.error || 'No se pudo cargar')}</p></div>`;
    return;
  }
  chfDatos = res;
  chfPintar();
}

function chfPintar() {
  const lista = chfDatos.colectas;
  const hechas = lista.filter(c => c.estado === 'hecha').length;
  const d = new Date(chfDatos.fecha + 'T12:00:00Z');
  const dia = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'][d.getUTCDay()];
  $('chf-titulo').textContent = `${dia} ${d.getUTCDate()}/${d.getUTCMonth() + 1}`;
  $('chf-resumen').textContent = !lista.length ? 'No tenés colectas asignadas por ahora.'
    : `${lista.length} colecta${lista.length === 1 ? '' : 's'} · ${hechas} en el depósito`;
  const conRuta = lista.some(c => Number(c.orden) > 0);
  $('chf-lista').innerHTML = (lista.length ? chfBotonRuta() : '') + lista.map((c, i) => chfTarjeta(c, conRuta ? i + 1 : 0)
      + (conRuta && Number(c.vuelta) && i < lista.length - 1 ? '<div class="chf-vuelta">🏠 Volvé al depósito a descargar</div>' : '')).join('')
    || '<div class="empty-state"><p>Cuando la oficina te asigne una colecta, aparece acá y te llega un aviso.</p></div>';
  if (typeof APP_NATIVA !== 'undefined' && APP_NATIVA) appMiDia();
}

// Google Maps con las próximas paradas pendientes hasta la siguiente vuelta, y el depósito al final
function chfBotonRuta() {
  const pend = [];
  for (const c of chfDatos.colectas) {
    if (c.estado === 'pendiente' && c.confirmacion !== 'rechazada' && c.lat != null && c.lng != null) pend.push(c);
    if (pend.length && Number(c.vuelta)) break;
  }
  if (!pend.length) return '';
  const dep = String(chfDatos.deposito || '');
  const destino = dep || `${pend[pend.length - 1].lat},${pend[pend.length - 1].lng}`;
  const paradas = (dep ? pend : pend.slice(0, -1)).slice(0, 9).map(c => `${c.lat},${c.lng}`).join('|');
  const url = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destino)}&travelmode=driving${paradas ? '&waypoints=' + encodeURIComponent(paradas) : ''}`;
  return `<a class="chf-boton mapa chf-ruta-btn" href="${url}" target="_blank" rel="noopener">🗺 Abrir el recorrido en Google Maps (${pend.length} parada${pend.length === 1 ? '' : 's'}${dep ? ' y vuelta al depósito' : ''})</a>`;
}

function chfTarjeta(c, n) {
  const destino = encodeURIComponent([c.direccion, c.localidad, 'Buenos Aires'].filter(Boolean).join(', '));
  let estado, botones;
  if (c.estado === 'hecha') {
    estado = `<span class="chf-estado ok">✓ En el depósito ${esc(c.llegada)}</span>`;
    botones = `<button class="btn-chico" onclick="chfMarcar(${c.id}, 'deshacer', this)">Deshacer</button>`;
  } else if (c.estado === 'retirada') {
    estado = `<span class="chf-estado camino">Retirada ${esc(c.retiro)} · en camino</span>`;
    botones = `<button class="chf-boton base" onclick="chfMarcar(${c.id}, 'base', this)">Llegué al depósito</button>`;
  } else if (c.estado === 'no') {
    estado = `<span class="chf-estado no">No se hace: ${esc(c.motivo)}</span>`;
    botones = '';
  } else {
    estado = '<span class="chf-estado">Por retirar</span>';
    botones = c.confirmacion === 'rechazada' ? ''
      : c.confirmacion === 'confirmada' ? `<button class="chf-boton retiro" onclick="chfMarcar(${c.id}, 'retire', this)">Retiré</button>`
      : `<button class="chf-boton retiro" onclick="chfMarcar(${c.id}, 'aceptar', this)">Acepto</button>
         <button class="chf-boton rechazar" onclick="chfRechazar(${c.id})">No puedo</button>`;
  }
  const conf = c.estado !== 'pendiente' || !c.confirmacion ? ''
    : c.confirmacion === 'confirmada' ? '<div class="chf-conf confirmada">✓ Confirmada</div>'
    : `<div class="chf-conf rechazada">✗ ${String(c.conf_por || '').startsWith('chofer:') ? 'La rechazaste' : 'Rechazada por la oficina'}: ${esc(c.conf_motivo)}</div>`;
  return `<div class="chf-tarjeta ${esc(c.estado)}">
    <div class="chf-cab">
      <div class="chf-hora">${esc(c.horario || '—')}</div>
      <div class="chf-cli"><b>${n ? `<span class="chf-orden">${n}</span>` : ''}${esc(c.cliente)}</b>
        <div>${esc(c.direccion)}${c.localidad ? ' · ' + esc(c.localidad) : ''}</div>
        <div class="chf-meta">${c.corte ? 'Corte ' + esc(c.corte) : 'Sin corte'}${c.llegada_prog ? ' · en el depósito ' + esc(c.llegada_prog) : ''}${c.paquetes != null ? ' · ' + c.paquetes + ' paquetes' : ''}</div>
        ${c.obs ? `<div class="chf-obs">📝 ${esc(c.obs)}</div>` : ''}
        ${c.ld_detalle && c.ld_detalle.includes(' · ') ? `<div class="chf-meta">📦 ${esc(c.ld_detalle)}</div>` : ''}
        ${c.problema ? `<div class="chf-problema">⚠ Avisaste: ${esc(c.problema)}</div>` : ''}
        ${conf}
      </div>
    </div>
    <div class="chf-pie">${estado}</div>
    <div class="chf-acciones">
      <a class="chf-boton mapa" href="https://www.google.com/maps/dir/?api=1&destination=${destino}" target="_blank" rel="noopener">📍 Cómo llegar</a>
      <a class="chf-boton mapa" href="${c.lat != null && c.lng != null ? `https://waze.com/ul?ll=${c.lat},${c.lng}&navigate=yes` : `https://waze.com/ul?q=${destino}&navigate=yes`}" target="_blank" rel="noopener">🚗 Waze</a>
      ${botones}
      ${c.estado !== 'hecha' ? `<button class="btn-chico" onclick="chfProblema(${c.id})">Avisar problema</button>` : ''}
    </div>
  </div>`;
}

async function chfMarcar(id, que, btn) {
  const listo = ocupado(btn, '…');
  const res = await api({ action: 'chf_marcar', id, que });
  listo();
  if (!res.ok) return toast('Error: ' + (res.error || 'No se pudo guardar'));
  const i = chfDatos.colectas.findIndex(c => c.id === id);
  if (i >= 0) { const v = chfDatos.colectas[i]; chfDatos.colectas[i] = { ...res.colecta, lat: v.lat, lng: v.lng }; }
  chfPintar();
  if (que === 'retire') toast('✓ Retirada a las ' + chfHora());
  if (que === 'base') toast('✓ En el depósito');
  if (que === 'aceptar') toast('✓ Le avisamos a la oficina que la hacés');
  chfMandarUbicacion(true);
}

function chfProblema(id) {
  const c = chfDatos.colectas.find(x => x.id === id);
  $('modal-col-titulo').textContent = 'Avisar a la oficina · ' + c.cliente;
  $('modal-col-cuerpo').innerHTML = `
    <div class="chf-rapidos">${CHF_PROBLEMAS.map(t => `<button class="btn-chico" onclick="$('chf-texto').value=${jsArg(t)}">${esc(t)}</button>`).join('')}</div>
    <div class="field"><label>¿Qué pasó?</label><textarea id="chf-texto" maxlength="300" placeholder="Contale a la oficina…"></textarea></div>
    <div class="form-actions">
      <button class="btn-chico" onclick="cerrarModal('modal-col')">Cancelar</button>
      <button class="btn-chico primario" onclick="chfMandarProblema(${id}, this)">Avisar</button>
    </div>`;
  abrirModal('modal-col');
}

// "No puedo": rechaza la colecta con un motivo y le avisa a la oficina para que la reasigne
function chfRechazar(id) {
  const c = chfDatos.colectas.find(x => x.id === id);
  $('modal-col-titulo').textContent = 'No puedo hacer · ' + c.cliente;
  $('modal-col-cuerpo').innerHTML = `
    <div class="chf-rapidos">${CHF_RECHAZOS.map(t => `<button class="btn-chico" onclick="$('chf-texto').value=${jsArg(t)}">${esc(t)}</button>`).join('')}</div>
    <div class="field"><label>¿Por qué?</label><textarea id="chf-texto" maxlength="200" placeholder="Contale a la oficina…"></textarea></div>
    <div class="form-actions">
      <button class="btn-chico" onclick="cerrarModal('modal-col')">Cancelar</button>
      <button class="btn-chico peligro" onclick="chfMandarRechazo(${id}, this)">Avisar que no puedo</button>
    </div>`;
  abrirModal('modal-col');
}
async function chfMandarRechazo(id, btn) {
  const texto = $('chf-texto').value.trim();
  if (!texto) return toast('Contá por qué');
  const listo = ocupado(btn, 'Avisando...');
  const res = await api({ action: 'chf_marcar', id, que: 'rechazar', texto });
  listo();
  if (!res.ok) return toast('Error: ' + (res.error || 'No se pudo avisar'));
  cerrarModal('modal-col');
  toast('✓ Le avisamos a la oficina');
  chfCargar(true);
}

async function chfMandarProblema(id, btn) {
  const texto = $('chf-texto').value.trim();
  if (!texto) return toast('Contá qué pasó');
  const listo = ocupado(btn, 'Avisando...');
  const res = await api({ action: 'chf_marcar', id, que: 'problema', texto });
  listo();
  if (!res.ok) return toast('Error: ' + (res.error || 'No se pudo avisar'));
  cerrarModal('modal-col');
  toast('✓ Le avisamos a la oficina');
  chfCargar(true);
}

// ── UBICACIÓN ──
// Solo mientras la página está abierta (el navegador no deja otra cosa).
function chfArrancarUbicacion() {
  // Adentro de la app de Android, el GPS lo lleva js/app-chofer.js (también con la pantalla apagada)
  if (typeof APP_NATIVA !== 'undefined' && APP_NATIVA) { appGpsArrancar(); chfPintarUbic(); return; }
  if (!('geolocation' in navigator)) { chfUbicEstado = 'no'; chfPintarUbic(); return; }
  if (chfGeo !== null) return;
  chfGeo = navigator.geolocation.watchPosition(
    (pos) => { chfUbicEstado = 'ok'; chfUltimaPos = pos; chfMandarUbicacion(); chfPintarUbic(); },
    (e) => { chfUbicEstado = e.code === 1 ? 'denegada' : 'no'; chfPintarUbic(); if (e.code === 1) { navigator.geolocation.clearWatch(chfGeo); chfGeo = null; } },
    { enableHighAccuracy: true, maximumAge: 30000, timeout: 60000 });
}
let chfUltimaPos = null;

function chfMetros(a, b) {
  const r = Math.PI / 180, x = (b.lng - a.lng) * r * Math.cos((a.lat + b.lat) * r / 2), y = (b.lat - a.lat) * r;
  return Math.sqrt(x * x + y * y) * 6371000;
}

async function chfMandarUbicacion(forzar) {
  if (!chfUltimaPos) return;
  const p = { lat: chfUltimaPos.coords.latitude, lng: chfUltimaPos.coords.longitude };
  const u = chfUltimaUbic;
  if (!forzar && u && Date.now() - u.cuando < CHF_UBIC_CADA_MS && chfMetros(u, p) < CHF_UBIC_METROS) return;
  chfUltimaUbic = { ...p, cuando: Date.now() };
  const res = await api({ action: 'chf_ubicacion', ...p, precision: chfUltimaPos.coords.accuracy });
  if (!res.ok) chfUltimaUbic = u;   // se reintenta con la próxima posición
  chfPintarUbic();
}

function chfPintarUbic() {
  const el = $('chf-ubic');
  if (!el) return;
  if (typeof APP_NATIVA !== 'undefined' && APP_NATIVA) {
    const e = appEstadoUbic();
    el.innerHTML = e.html;
    el.className = 'chf-ubic ' + e.clase;
    return;
  }
  if (chfUbicEstado === 'ok') el.innerHTML = `<span class="chf-punto"></span> Compartiendo tu ubicación con la oficina${chfUltimaUbic ? ' · ' + new Date(chfUltimaUbic.cuando).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false }) : ''}`;
  else if (chfUbicEstado === 'denegada') el.innerHTML = '⚠ No diste permiso de ubicación. Activalo en el navegador (candado al lado de la dirección) para que la oficina sepa dónde estás.';
  else if (chfUbicEstado === 'no') el.innerHTML = '⚠ No se pudo leer la ubicación de este celular.';
  else el.innerHTML = 'Buscando tu ubicación…';
  el.className = 'chf-ubic ' + chfUbicEstado;
}

function chfPintarAvisos() {
  const activos = typeof Notification !== 'undefined' && Notification.permission === 'granted';
  $('chf-avisos').hidden = activos;
}
