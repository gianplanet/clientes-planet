// ═══ DEVOLUCIONES ═══
// Se escanea el QR de cada paquete que se le devuelve al cliente y la dirección
// sale de Lightdata. Cada aparato hace una cosa:
//   celular → la cámara a pantalla completa, solo para escanear ("dc-" en el HTML)
//   compu   → la lista como la planilla, para completar, copiar o bajar el Excel
// La lista del día está en el servidor: lo que se escanea aparece solo en la compu.
// Todo lo de este archivo empieza con "dev".

const DEV_REFRESCO_MS = 5000, DEV_REFRESCO_CELU_MS = 20000;
const DEV_MISMO_QR_MS = 4000;      // la cámara ve el mismo QR muchas veces seguidas
const DEV_COLUMNAS = ['Fecha', 'Cliente', 'IDML', 'Zona', 'Domicilio', 'Localidad', 'CP', 'Destinatario'];

let devFecha = '', devHoy = '';    // '' = hoy
let devFilas = [];
let devCola = [], devLeyendo = false;
let devTimer = null, devEditando = null, devPedido = 0;
let devStream = null, devCamTimer = null, devUltimoQr = { texto: '', cuando: 0 };
let devAudio = null;
let devCelu = false;               // pantalla de escaneo del celular abierta
let devAbriendo = false;           // esperando el permiso de la cámara
let devMias = [];                  // lo que agregó este aparato (para Deshacer)
let devLinterna = false, devDespierta = null;

function mostrarBotonDevoluciones() {
  $('devoluciones-btn').hidden = !sesion.devoluciones;
  if (!sesion.devoluciones && $('planet-devoluciones').classList.contains('active')) irA('planet-consultas');
}
const devActiva = () => !!sesion && $('planet-devoluciones').classList.contains('active');

const devEsCelular = () => matchMedia('(pointer: coarse)').matches && Math.min(innerWidth, innerHeight) <= 600;

function cargarDevoluciones() {
  devCargar();
  if (devEsCelular()) devAbrirCelu(); else devEnfocar();
  clearInterval(devTimer);
  devTimer = setInterval(() => {
    if (!devActiva()) { devCerrarCelu(); clearInterval(devTimer); return; }
    if (!document.hidden && devEditando === null && !devLeyendo) devCargar(true);
  }, devEsCelular() ? DEV_REFRESCO_CELU_MS : DEV_REFRESCO_MS);
}

// La pistola escribe como un teclado: el cursor tiene que estar en el casillero.
// En el celular no, porque se abriría el teclado encima de todo.
function devEnfocar() { if (matchMedia('(pointer: fine)').matches && !devCelu) $('dev-codigo').focus(); }

async function devCargar(callado) {
  const pedido = ++devPedido;
  if (!callado) $('dev-lista').innerHTML = esqueletoHtml(3);
  const res = await api({ action: 'dev_dia', fecha: devFecha });
  if (pedido !== devPedido || devEditando !== null && callado) return;   // ya se pidió otra cosa
  if (!res.ok) {
    if (!callado) $('dev-lista').innerHTML = `<div class="empty-state"><p>${esc(res.error || 'No se pudo cargar')}</p></div>`;
    return;
  }
  // Sin novedades no se vuelve a pintar: no molesta al que está mirando o copiando
  const igual = callado && res.hoy === devHoy && JSON.stringify(res.filas) === JSON.stringify(devFilas);
  if (igual) return;
  devHoy = res.hoy; devFilas = res.filas;
  $('dev-fecha').value = res.fecha; $('dev-fecha').max = res.hoy;
  devPintar();
}
function devIrADia(f) { devEditando = null; devFecha = f && f !== devHoy ? f : ''; devCargar(); }

// ── ESCANEAR ──
// Los códigos se buscan de a uno, en orden: se puede escanear sin esperar.
function devEnviar(e, prefijo = 'dev') {
  e.preventDefault();
  const codigo = $(prefijo + '-codigo').value.trim();
  if (!codigo) return;
  const cliente = $(prefijo + '-cliente').value.trim();
  $(prefijo + '-codigo').value = '';
  if (prefijo === 'dc') devAMano(false);
  devEncolar({ codigo, cliente, manual: true });
}
function devEncolar(x) { devCola.push(x); devPintarCola(); devProcesar(); }
function devPintarCola() {
  const n = devCola.length + (devLeyendo ? 1 : 0);
  $(devCelu ? 'dc-cola' : 'dev-cola').textContent = n ? `Buscando ${n === 1 ? '1 paquete' : n + ' paquetes'}…` : '';
}

async function devProcesar() {
  if (devLeyendo) return;
  devLeyendo = true;
  try {
    while (devCola.length && sesion) {
      const x = devCola.shift();
      devPintarCola();
      devResultado(await api({ action: 'dev_escanear', ...x }), x);
    }
  } finally { devLeyendo = false; devPintarCola(); }
}

function devResultado(res, x) {
  if (!res.ok) {
    if (res.reintentar) return devAvisar('mal', 'No se cargó: ' + res.error, `<button class="btn-chico" onclick="devEncolar(${jsArg(x)}); devAvisar('', '')">Probar de nuevo</button>`);
    return devAvisar('mal', res.error || 'No se pudo cargar');
  }
  if (res.elegir) {
    return devAvisar('ojo', 'Hay más de un envío con ese número. ¿Cuál es?', res.elegir.map(c =>
      `<button class="btn-chico" onclick="devElegir(${jsArg(String(c.did))})">${esc(c.cliente || 'Sin cliente')} · ${esc(c.destinatario)}</button>`).join('')
      + '<span class="field-hint">Si no está, poné también el cliente.</span>');
  }
  const f = res.fila;
  if (res.repetido) return devAvisar('ojo', `Repetido: ${devNombre(f)} ya está en la lista de hoy`);
  // Lo escaneado siempre va al día de hoy
  if (devFecha) { devFecha = ''; devCargar(true); }
  else { devPedido++; devFilas.push(f); devPintar(); }
  devMias.push(f);
  devPintarCelu();
  if (!f.encontrado) {
    return devAvisar('mal', res.motivo === 'lightdata_error'
      ? 'Lightdata no respondió: quedó en rojo en la planilla, para reintentar' : 'Lightdata no lo tiene: quedó en rojo en la planilla, para completar');
  }
  if (res.antes) return devAvisar('ojo', `${devNombre(f)} · agregado, pero ya se había cargado el ${devFechaCorta(res.antes)}`);
  devAvisar('bien', `${devNombre(f)} · ${f.localidad}`);
}
const devNombre = f => [f.cliente, f.domicilio || f.idml].filter(Boolean).join(' · ') || 'El paquete';
function devElegir(did) { devAvisar('', ''); devEncolar({ codigo: JSON.stringify({ did }) }); }

// Cartel grande y sonido: el que escanea mira el paquete, no la pantalla
function devAvisar(tipo, texto, extra = '') {
  const el = $(devCelu ? 'dc-aviso' : 'dev-aviso');
  el.className = 'dev-aviso ' + tipo;
  el.innerHTML = texto ? `<b>${esc(texto)}</b>${extra ? `<div class="dev-aviso-extra">${extra}</div>` : ''}` : '';
  if (!tipo) return;
  if (navigator.vibrate) navigator.vibrate(tipo === 'bien' ? 60 : [80, 60, 160]);
  try {
    devAudio = devAudio || new (window.AudioContext || window.webkitAudioContext)();
    const o = devAudio.createOscillator(), g = devAudio.createGain();
    o.frequency.value = tipo === 'bien' ? 1050 : 320;
    g.gain.value = 0.12;
    o.connect(g).connect(devAudio.destination);
    o.start(); o.stop(devAudio.currentTime + (tipo === 'bien' ? 0.09 : 0.35));
  } catch (e) { /* sin sonido */ }
}

// ── CELULAR: SOLO ESCANEAR ──
function devAbrirCelu() {
  devCelu = true;
  $('dev-celu').hidden = false;
  devAMano(false);
  devPintarCelu();
  devAbrirCamara();
}
function devCerrarCelu() {
  if (!devCelu) return;
  devCelu = false;
  $('dev-celu').hidden = true;
  devCerrarCamara();
}
// Quien solo tiene Devoluciones no tiene a dónde volver: sale de la cuenta
function devSalirCelu() {
  if (soloSecciones() && !sesion.cobros && !sesion.colectas && !sesion.torre && !sesion.comercial) {
    if (confirm('¿Cerrar la sesión en este celular?')) { devCerrarCelu(); salir(); }
  } else devCerrarCelu();
}
function devPintarCelu() {
  $('dc-n').textContent = devFecha ? '' : devFilas.length;
  $('dc-deshacer').disabled = !devMias.length;
}
function devAMano(abrir) {
  $('dc-mano').hidden = !abrir;
  if (abrir) $('dc-codigo').focus(); else $('dc-codigo').blur();
}
async function devDeshacer(btn) {
  const f = devMias[devMias.length - 1];
  if (!f) return;
  const listo = ocupado(btn, '…');
  const res = await api({ action: 'dev_quitar', id: f.id });
  listo();
  if (!res.ok) return devAvisar('mal', res.error || 'No se pudo quitar');
  devPedido++;
  devMias = devMias.filter(x => x.id !== f.id);
  devFilas = devFilas.filter(x => x.id !== f.id);
  devUltimoQr = { texto: devUltimoQr.texto, cuando: Date.now() };   // si sigue frente a la cámara, que no lo vuelva a cargar
  devPintar(); devPintarCelu();
  devAvisar('ojo', `Quitado: ${devNombre(f)}`);
}

async function devAbrirCamara() {
  if (devStream || devAbriendo) return;
  devAbriendo = true;
  $('dc-abrir').hidden = true;
  let lector = null, falla = '';
  try {
    if ('BarcodeDetector' in window && (await BarcodeDetector.getSupportedFormats()).includes('qr_code')) lector = new BarcodeDetector({ formats: ['qr_code'] });
  } catch (e) { /* no se puede leer con este navegador */ }
  if (!lector) falla = 'Este navegador no lee QR. Usá Chrome en un Android, o cargalo con "A mano".';
  else {
    try {
      devStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } } });
    } catch (e) { falla = 'No se pudo abrir la cámara. Dale permiso y tocá "Abrir la cámara".'; }
  }
  devAbriendo = false;
  if (falla) { $('dc-abrir').hidden = !lector; return devAvisar('ojo', falla); }
  if (!devCelu || !devActiva() || document.hidden) return devCerrarCamara();   // se fue mientras aceptaba el permiso
  const video = $('dev-video'), pista = devStream.getVideoTracks()[0];
  video.srcObject = devStream;
  $('dc-luz').hidden = !(pista.getCapabilities && pista.getCapabilities().torch);
  try { devDespierta = await navigator.wakeLock.request('screen'); } catch (e) { /* la pantalla se apaga como siempre */ }
  try { await video.play(); } catch (e) { /* arranca solo */ }
  const mirar = async () => {
    if (!devStream) return;
    if (!devActiva() || document.hidden) return devCerrarCamara();
    try {
      const [qr] = video.readyState >= 2 && $('dc-mano').hidden ? await lector.detect(video) : [];
      if (qr && qr.rawValue && devStream) devQrVisto(qr.rawValue);
    } catch (e) { /* cuadro que no se pudo leer */ }
    devCamTimer = setTimeout(mirar, 180);
  };
  mirar();
}
// Al volver de otra app (o de la pantalla bloqueada), la cámara se abre sola
document.addEventListener('visibilitychange', () => {
  if (!devCelu) return;
  if (document.hidden) devCerrarCamara(); else { devAbrirCamara(); devCargar(true); }
});
async function devLuz() {
  if (!devStream) return;
  try {
    await devStream.getVideoTracks()[0].applyConstraints({ advanced: [{ torch: !devLinterna }] });
    devLinterna = !devLinterna;
  } catch (e) { /* no se pudo prender */ }
  $('dc-luz').setAttribute('aria-pressed', devLinterna);
}
function devQrVisto(texto) {
  const ahora = Date.now();
  const mismo = texto === devUltimoQr.texto && ahora - devUltimoQr.cuando < DEV_MISMO_QR_MS;
  devUltimoQr = { texto, cuando: ahora };
  if (!mismo) devEncolar({ codigo: texto });
}
function devCerrarCamara() {
  clearTimeout(devCamTimer);
  if (devStream) devStream.getTracks().forEach(t => t.stop());
  if (devDespierta) devDespierta.release().catch(() => {});
  devStream = devDespierta = null;
  devLinterna = false;
  $('dc-luz').hidden = true;
  $('dc-luz').setAttribute('aria-pressed', false);
  $('dev-video').srcObject = null;
}

// ── LISTA ──
// Agrupada por cliente, en el orden en que apareció cada uno; lo que no tiene cliente, al final
function devGrupos() {
  const grupos = new Map();
  for (const f of devFilas) {
    const clave = normalizar(f.cliente).trim();
    if (!grupos.has(clave)) grupos.set(clave, { cliente: f.cliente, filas: [] });
    grupos.get(clave).filas.push(f);
  }
  return [...grupos.values()].sort((a, b) => !a.cliente - !b.cliente);
}
const devIncompleta = f => !f.cliente || !f.domicilio || !f.localidad;

function devPintar() {
  const grupos = devGrupos(), faltan = devFilas.filter(devIncompleta).length;
  const clientes = grupos.filter(g => g.cliente).length;
  $('dev-total').innerHTML = devFilas.length
    ? `<b>${devFilas.length}</b> paquete${devFilas.length === 1 ? '' : 's'} · <b>${clientes}</b> cliente${clientes === 1 ? '' : 's'}${faltan ? ` · <span class="dev-faltan">${faltan} sin completar</span>` : ''}` : '';
  $('dev-excel').disabled = $('dev-copiar').disabled = !devFilas.length;
  devPintarCelu();
  if (!devFilas.length) {
    $('dev-lista').innerHTML = `<div class="empty-state"><p>${devFecha ? 'Ese día no se cargaron devoluciones.' : 'Todavía no hay paquetes. Escaneá el primero.'}</p></div>`;
    return;
  }
  const fecha = devFechaCorta(devFecha || devHoy);
  const vacio = n => '<td></td>'.repeat(n);
  $('dev-lista').innerHTML = `<div class="col-tabla-wrap"><table class="col-tabla dev-tabla">
    <thead><tr>${DEV_COLUMNAS.map(t => `<th>${t}</th>`).join('')}<th></th></tr></thead>
    <tbody>${grupos.map((g, i) => (i ? `<tr class="dev-corte" aria-hidden="true">${vacio(9)}</tr>` : '') + g.filas.map((f, n) => f.id === devEditando ? devFilaEditando(f) : `
      <tr class="dev-fila${devIncompleta(f) ? ' falta' : ''}">
        <td>${n ? '' : fecha}</td><td>${esc(f.cliente || 'Sin cliente')}</td><td>${esc(f.idml)}</td><td></td>
        <td><b>${esc(f.domicilio || 'Falta completar')}</b>${f.estado ? `<small>${esc(f.estado)}</small>` : ''}</td>
        <td>${esc(f.localidad)}</td><td>${esc(f.cp)}</td><td>${esc(f.destinatario)}</td>
        <td><div class="dev-acc">
          ${f.encontrado ? '' : `<button class="btn-chico" onclick="devReintentar(${f.id}, this)">Reintentar</button>`}
          <button class="btn-chico" onclick="devEditar(${f.id})">${devIncompleta(f) ? 'Completar' : 'Editar'}</button>
          <button class="btn-chico" onclick="devQuitar(${f.id})">Quitar</button>
        </div></td>
      </tr>`).join('')).join('')}</tbody></table></div>`;
}

const DEV_CAMPOS = [['cliente', 'Cliente'], ['idml', 'IDML'], ['domicilio', 'Domicilio'], ['localidad', 'Localidad'], ['cp', 'CP'], ['destinatario', 'Destinatario']];
function devFilaEditando(f) {
  return `<tr class="dev-fila editando"><td colspan="9"><form onsubmit="devGuardar(event, ${f.id})">
    <div class="admin-grid">${DEV_CAMPOS.map(([k, t]) => `<div class="field"><label for="dev-e-${k}">${t}</label><input type="text" id="dev-e-${k}" value="${esc(f[k])}" autocomplete="off"></div>`).join('')}</div>
    <div class="admin-botones"><button type="button" class="btn-chico" onclick="devEditar(null)">Cancelar</button><button class="btn-chico primario">Guardar</button></div>
  </form></td></tr>`;
}
function devEditar(id) { devEditando = id; devPintar(); if (id !== null) $('dev-e-cliente').focus(); else devEnfocar(); }

async function devGuardar(e, id) {
  e.preventDefault();
  const listo = ocupado(e.target.querySelector('.primario'), 'Guardando...');
  const cambios = Object.fromEntries(DEV_CAMPOS.map(([k]) => [k, $('dev-e-' + k).value.trim()]));
  const res = await api({ action: 'dev_guardar', id, ...cambios });
  listo();
  if (!res.ok) return toast('Error: ' + (res.error || 'No se pudo guardar'));
  devReemplazar(res.fila);
  devEditar(null);
}
async function devReintentar(id, btn) {
  const listo = ocupado(btn, 'Buscando...');
  const res = await api({ action: 'dev_reintentar', id });
  listo();
  if (!res.ok) return toast('Error: ' + (res.error || 'No se pudo buscar'));
  devReemplazar(res.fila);
  devPintar();
}
async function devQuitar(id) {
  const f = devFilas.find(x => x.id === id);
  if (!f || !confirm(`¿Quitar de la lista ${devNombre(f)}?`)) return;
  const res = await api({ action: 'dev_quitar', id });
  if (!res.ok) return toast('Error: ' + (res.error || 'No se pudo quitar'));
  devPedido++;
  devFilas = devFilas.filter(x => x.id !== id);
  devMias = devMias.filter(x => x.id !== id);
  devPintar();
  devEnfocar();
}
function devReemplazar(fila) { devPedido++; devFilas = devFilas.map(x => x.id === fila.id ? fila : x); }

// ── EXCEL Y COPIAR ──
// Como la planilla "Rendiciones 2026": la fecha solo en la primera fila de cada
// cliente y un renglón vacío entre uno y otro.
const devFechaCorta = iso => { const [a, m, d] = iso.split('-'); return `${d}/${m}/${a.slice(2)}`; };
function devRenglones() {
  const fecha = devFechaCorta(devFecha || devHoy);
  return devGrupos().flatMap((g, i) => [
    ...(i ? [[]] : []),
    ...g.filas.map((f, n) => [n ? '' : fecha, f.cliente, f.idml, '', f.domicilio, f.localidad, f.cp, f.destinatario]),
  ]);
}
function devAvisoFaltan(listo) {
  const n = devFilas.filter(devIncompleta).length;
  toast(n ? `${listo}. Ojo: ${n} sin completar` : `✓ ${listo}`);
}
function devExcel() {
  const numero = v => (/^[1-9]\d{0,14}$/.test(v) ? Number(v) : v);
  const celda = (v, col) => ({ v: col === 2 || col === 6 ? numero(v) : v, e: 'celda' });
  const filas = [DEV_COLUMNAS.map(v => ({ v, e: 'encabezado' })), ...devRenglones().map(r => r.map(celda))];
  const dia = devFecha || devHoy;
  descargarArchivo(crearXlsx({ nombre: 'Devoluciones', pie: `Devoluciones ${devFechaCorta(dia)}`, anchos: [10, 24, 16, 7, 40, 26, 8, 32], filas, horizontal: true }), `Devoluciones ${dia}.xlsx`);
  devAvisoFaltan('Excel descargado');
}
async function devCopiar() {
  // Un dato que empieza con = + - @ se tomaría como fórmula al pegarlo
  const limpio = v => String(v == null ? '' : v).replace(/[\t\r\n]+/g, ' ').replace(/^(?=[=+\-@])/, "'");
  const texto = devRenglones().map(r => (r.length ? r : DEV_COLUMNAS.map(() => '')).map(limpio).join('\t')).join('\n');
  try { await navigator.clipboard.writeText(texto); }
  catch (e) { return toast('Error: el navegador no dejó copiar. Usá Descargar Excel.'); }
  devAvisoFaltan('Copiado: pegalo en la columna Fecha de la planilla');
}
