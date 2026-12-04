// ═══ COLECTAS ═══
// Reemplaza la planilla "Colectas 2026". La lista de cada día se arma sola
// (en el servidor) con los clientes que colectan ese día de la semana, su
// chofer y su horario; acá se marca qué pasó: chofer, paquetes, llegada o
// por qué no se hizo. También el ABM de clientes y choferes y el resumen.
// Lo ven los de "solo Colectas" y la gente de Planet con el permiso.

const COL_MOTIVOS = ['Sin paquetes', 'Cliente cerrado', 'Reprogramada', 'Sin chofer', 'Feriado', 'Otro'];
const COL_VEHICULOS = { moto: 'Moto', auto: 'Auto', camioneta: 'Camioneta' };
const COL_DIAS = [['L', 'Lun'], ['M', 'Mar'], ['X', 'Mié'], ['J', 'Jue'], ['V', 'Vie'], ['S', 'Sáb']];
const COL_TOLERANCIA_MIN = 15;         // llegar al depósito hasta 15 min después de lo estimado cuenta como "a horario"
const COL_REFRESCO_MS = 60000;         // otra persona puede estar cargando el mismo día
const COL_LD_CADA_MS = 10 * 60000;     // con el día de hoy abierto, se trae de Lightdata cada 10 minutos

let colFecha = '';
let colDia = [];                       // colectas del día en pantalla
let colChoferes = [], colPuntos = [], colTarifas = [];
let colFiltro = 'todas';
let colVistaActual = 'dia';
let colResumen = [];
let colTimer = null;
let colElegido = null;                 // punto elegido en "Agregar colecta"
let colLdSync = 0;                     // última vez que este día se completó desde Lightdata (ms)
let colLdTrayendo = false;
let colAccesos = {};                   // chofer_id → usuario del perfil del chofer
let colMapa = null, colMapaCapa = null, colMapaTimer = null;

const colHoy = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' });
const colHoraAhora = () => new Date().toLocaleTimeString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', minute: '2-digit', hour12: false });
const colSumar = (f, n) => new Date(Date.parse(f + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const colPlata = n => '$' + Math.round(n || 0).toLocaleString('es-AR');
const colMin = h => { const m = /^(\d\d):(\d\d)$/.exec(h || ''); return m ? +m[1] * 60 + +m[2] : null; };
const colChofer = id => colChoferes.find(c => c.id === id);
function colFechaTexto(f) {
  const d = new Date(f + 'T12:00:00Z');
  const dia = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'][d.getUTCDay()];
  return `${dia} ${d.getUTCDate()}/${d.getUTCMonth() + 1}`;
}
// Llegó al depósito más tarde de lo estimado (con tolerancia)
const colTarde = c => {
  const h = colMin(c.llegada_prog), l = colMin(c.llegada);
  return c.estado === 'hecha' && h !== null && l !== null && l - h > COL_TOLERANCIA_MIN;
};
const colMedible = c => c.estado === 'hecha' && colMin(c.llegada_prog) !== null && colMin(c.llegada) !== null;

// ── ENTRAR ──
// "Solo Colectas": la pantalla de Planet sin menú, notas ni avisos, directo en Colectas
function abrirVistaSoloColectas() {
  $('planet-name').textContent = sesion.nombre;
  $('planet-role').textContent = 'Colectas';
  $('planet-avatar').textContent = (sesion.nombre || '?')[0];
  $('planet-avatar').style.background = avatarColor(sesion.nombre);
  $('screen-planet').classList.add('solo-colectas');
  $('colectas-btn').hidden = false;
  mostrarPantalla('screen-planet');
  irA('planet-colectas');
}

// Colectas: solo quien tiene el permiso. Si se lo sacaron estando adentro, vuelve a Consultas.
function mostrarBotonColectas() {
  $('colectas-btn').hidden = !sesion.colectas;
  if (!sesion.colectas && $('planet-colectas').classList.contains('active')) irA('planet-consultas');
}

async function cargarColectas() {
  if (!colFecha) colFecha = colHoy();
  colVista(colVistaActual);
  await colCargarDatos();
  if (colVistaActual === 'dia') colCargarDia();
  clearInterval(colTimer);
  colTimer = setInterval(() => {
    const visible = !document.hidden && $('planet-colectas').classList.contains('active');
    if (visible && colVistaActual === 'dia' && !$('modal-col').classList.contains('active') && !estaOcupado()) {
      if (colFecha === colHoy() && Date.now() - colLdSync > COL_LD_CADA_MS) colTraerLightdata(true);
      else colCargarDia(true);
    }
  }, COL_REFRESCO_MS);
}

async function colCargarDatos() {
  const res = await api({ action: 'col_datos' });
  if (!res.ok) { toast('Error: ' + (res.error || 'No se pudieron cargar los clientes de colecta')); return; }
  colChoferes = res.choferes; colPuntos = res.puntos; colTarifas = res.tarifas; colAccesos = res.accesos || {};
  window.COL_DEPOSITO = res.deposito || '';
  if (colVistaActual === 'clientes') colPintarPuntos();
  if (colVistaActual === 'choferes') colPintarChoferes();
}

function colVista(v) {
  colVistaActual = v;
  document.querySelectorAll('#planet-colectas .col-tab').forEach(b => b.classList.toggle('on', b.dataset.v === v));
  document.querySelectorAll('#planet-colectas .col-vista').forEach(s => s.classList.toggle('on', s.id === 'col-v-' + v));
  if (v === 'dia' && colFecha) colCargarDia();
  if (v === 'clientes') colPintarPuntos();
  if (v === 'choferes') colPintarChoferes();
  if (v === 'rutas') colCargarRutas();
  if (v === 'resumen') { if (!$('col-res-desde').value) colAtajoResumen('semana'); else colCargarResumen(); }
  clearInterval(colMapaTimer);
  if (v === 'mapa') { colCargarMapa(); colMapaTimer = setInterval(() => { if (!document.hidden && colVistaActual === 'mapa') colCargarMapa(); }, 2 * 60000); }
}

// ── EL DÍA ──
function colIrADia(f) { if (!f) return; colFecha = f; colCargarDia(); }
function colMoverDia(n) {
  let f = colSumar(colFecha, n);
  if (new Date(f + 'T12:00:00Z').getUTCDay() === 0) f = colSumar(f, n);   // los domingos no hay colectas
  colIrADia(f);
}

async function colCargarDia(callado) {
  const fecha = colFecha;
  $('col-fecha').value = fecha;
  $('col-fecha-txt').textContent = colFechaTexto(fecha) + (fecha === colHoy() ? ' · hoy' : '');
  if (!callado) $('col-lista').innerHTML = esqueletoHtml(4);
  const res = await api({ action: 'col_dia', fecha });
  if (fecha !== colFecha) return;   // mientras tanto cambiaron de día
  if (!res.ok) {
    if (!callado) $('col-lista').innerHTML = `<div class="empty-state"><p>${esc(res.error || 'No se pudo cargar el día')}</p></div>`;
    return;
  }
  colDia = res.colectas;
  colLdSync = res.ld_sync || 0;
  $('col-ld-hora').textContent = colLdSync ? new Date(colLdSync).toLocaleTimeString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', minute: '2-digit', hour12: false }) : '';
  colPintarDia();
  // Al abrir hoy (o un día pasado que nunca se completó), se trae solo de Lightdata
  if (!callado && !colLdTrayendo && fecha <= colHoy() && Date.now() - colLdSync > COL_LD_CADA_MS && (fecha === colHoy() || !colLdSync)) colTraerLightdata(true);
}

// Completa Retiró, paquetes, En planta y chofer desde el Informe de Colecta de
// Lightdata. El servidor lo hace de a pasos; acá se piden hasta que termina.
async function colTraerLightdata(callado) {
  if (colLdTrayendo) return;
  const fecha = colFecha;
  if (fecha > colHoy()) { if (!callado) toast('Lightdata todavía no tiene colectas de ese día'); return; }
  colLdTrayendo = true;
  const btn = $('col-ld-btn');
  btn.disabled = true; btn.classList.add('girando');
  let p = { action: 'col_lightdata', fecha }, res, sinVincular = [], cambios = 0, nuevas = 0;
  try {
    for (let i = 0; i < 30; i++) {
      res = await api(p);
      if (!res.ok) break;
      if (res.sinVincular) sinVincular = res.sinVincular;
      if (res.sinPunto && res.sinPunto.length) toast('Falta el punto de colecta de ' + res.sinPunto.join(', '), { desc: 'Dalo de alta en "Clientes de colecta" con ese nombre para sumarle lo que se le llevó.' });
      cambios += res.actualizadas || 0; nuevas += res.nuevas || 0;
      if (res.listo) break;
      p = { action: 'col_lightdata', fecha, paso: res.paso, desde: res.desde };
    }
  } finally {
    colLdTrayendo = false;
    btn.disabled = false; btn.classList.remove('girando');
  }
  if (fecha !== colFecha) return;
  if (!res.ok) { if (!callado) toast('Error: ' + (res.error || 'No se pudo leer Lightdata')); return; }
  colPintarAvisoLd(sinVincular);
  if (!callado || cambios) toast(cambios ? `✓ Lightdata: ${cambios} colecta${cambios === 1 ? '' : 's'} actualizada${cambios === 1 ? '' : 's'}` : '✓ Lightdata: sin novedades',
    nuevas ? { desc: `${nuevas} no estaba${nuevas === 1 ? '' : 'n'} en la lista y se agregó.` } : undefined);
  colCargarDia(true);
  if (fecha === colHoy()) colRepasarAyer();
}

// Lo que se retiró tarde puede llegar al depósito cuando ya nadie tiene Colectas
// abierta: una vez por día, al leer Lightdata de hoy, se repasa la llegada de ayer.
let colAyerRepasado = '';
async function colRepasarAyer() {
  const hoy = colHoy();
  if (colAyerRepasado === hoy) return;
  colAyerRepasado = hoy;
  const ayer = new Date(Date.parse(hoy + 'T12:00:00Z') - 864e5).toISOString().slice(0, 10);
  let p = { action: 'col_lightdata', fecha: ayer, paso: 'planta', desde: 0 };
  for (let i = 0; i < 10; i++) {
    const res = await api(p);
    if (!res.ok) { colAyerRepasado = ''; return; }   // se reintenta en la próxima lectura
    if (res.listo) return;
    p = { action: 'col_lightdata', fecha: ayer, paso: 'planta', desde: res.desde };
  }
}

// Clientes que tuvieron colecta en Lightdata pero no están en "Clientes de colecta"
function colPintarAvisoLd(sinVincular) {
  $('col-ld-aviso').innerHTML = !sinVincular.length ? '' : `<div class="col-ld-aviso">
    <b>En Lightdata hubo colecta de ${sinVincular.length} cliente${sinVincular.length === 1 ? '' : 's'} que no ${sinVincular.length === 1 ? 'está' : 'están'} en Colectas:</b>
    <div class="col-ld-lista">${sinVincular.map(n => {
      const nombre = n.replace(/ \(\d+\)$/, '');
      return `<label class="col-ld-item"><span>${esc(n)}</span>
        <select onchange="colVincularLd(${jsArg(nombre)}, this)"><option value="">es…</option>
          <option value="+">➕ Cliente nuevo</option>${colClientesUnicos().map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}</select></label>`;
    }).join('')}</div>
    <div class="field-hint">Elegí a qué cliente de Colectas corresponde cada uno. Queda guardado ("Nombre en Lightdata" de su ficha) y no se vuelve a preguntar.</div></div>`;
}
const colClientesUnicos = () => [...new Set(colPuntos.filter(p => p.activo).map(p => p.cliente))].sort((a, b) => a.localeCompare(b, 'es'));

// "Es tal cliente": se guarda el nombre de Lightdata en todos sus puntos y se vuelve a traer
async function colVincularLd(nombreLd, sel) {
  const cliente = sel.value;
  if (!cliente) return;
  if (cliente === '+') { sel.value = ''; return colAltaDesdeLd(nombreLd); }
  sel.disabled = true;
  for (const p of colPuntos.filter(x => x.cliente === cliente)) {
    const nombres = [...colNombresLd(p).filter(n => normalizar(n) !== normalizar(nombreLd)), nombreLd];
    const res = await api(Object.assign({}, p, { action: 'col_punto', lightdata_nombre: nombres.join(', ') }));
    if (!res.ok) { sel.disabled = false; return toast('Error: ' + (res.error || 'No se pudo guardar')); }
  }
  toast(`✓ "${nombreLd}" quedó vinculado a ${cliente}`);
  await colCargarDatos();
  colTraerLightdata();
}
// Saca el nombre de Lightdata de un cliente (si se vinculó con el que no era)
// Nombres de Lightdata de un cliente de colecta (varios, separados por coma)
const colNombresLd = p => String(p.lightdata_nombre || '').split(',').map(n => n.trim()).filter(Boolean);

async function colDesvincularLd(id, nombre, btn) {
  const p = colPuntos.find(x => x.id === id);
  if (!confirm(`¿Desvincular "${nombre}" de ${p.cliente}?\n\nLightdata deja de cargarle esos paquetes. Las colectas que ya se cargaron mal, quitalas desde el día (⋯ → Quitar del día).`)) return;
  btn.disabled = true;
  const res = await api(Object.assign({}, p, { action: 'col_punto', lightdata_nombre: colNombresLd(p).filter(n => n !== nombre).join(', ') }));
  if (!res.ok) { btn.disabled = false; return toast('Error: ' + (res.error || 'No se pudo guardar')); }
  toast(`✓ "${nombre}" ya no está vinculado a ${p.cliente}`);
  await colCargarDatos();
}
function colAltaDesdeLd(nombre) {
  colEditarPunto(0);
  $('cp-cliente').value = nombre;
  $('cp-ld').value = nombre;
}

function colPintarDia() {
  const tot = colDia.length;
  const hechas = colDia.filter(c => c.estado === 'hecha').length;
  const no = colDia.filter(c => c.estado === 'no').length;
  const enCamino = colDia.filter(c => c.estado === 'retirada').length;
  const pend = tot - hechas - no - enCamino;
  const costo = colDia.filter(c => c.estado === 'hecha' || c.estado === 'retirada').reduce((a, c) => a + (c.costo || 0), 0);
  $('col-stats').innerHTML = [
    [tot, 'programadas', ''], [pend, 'por retirar', 'pend'], [enCamino, 'en camino al depósito', 'camino'],
    [hechas, 'en el depósito', 'ok'], [no, 'no se hicieron', 'no'], [colPlata(costo), 'costo del día', ''],
  ].map(([n, t, cls]) => `<div class="col-stat ${cls}"><b>${n}</b><span>${t}</span></div>`).join('');
  if (colFecha === colHoy()) { $('sb-colectas').textContent = pend; $('sb-colectas').hidden = !pend; }

  const sinConf = colDia.filter(c => c.estado === 'pendiente' && !c.confirmacion).length;
  const rechazadas = colDia.filter(c => c.confirmacion === 'rechazada').length;
  $('col-filtros').innerHTML = [['todas', 'Todas', tot], ['pendiente', 'Por retirar', pend], ['retirada', 'En camino', enCamino], ['hecha', 'En el depósito', hechas], ['no', 'No se hicieron', no], ['sinconf', 'Sin confirmar', sinConf], ['rechazada', 'Rechazadas', rechazadas]]
    .map(([k, t, n]) => `<button class="client-chip${colFiltro === k ? ' active' : ''}" onclick="colFiltro='${k}'; colPintarDia()">${t} <span class="col-chip-n">${n}</span></button>`).join('');

  const q = normalizar($('col-busca-dia').value);
  const enFiltro = c => colFiltro === 'todas' || (colFiltro === 'sinconf' ? c.estado === 'pendiente' && !c.confirmacion
    : colFiltro === 'rechazada' ? c.confirmacion === 'rechazada' : c.estado === colFiltro);
  const lista = colDia.filter(c => enFiltro(c)
    && (!q || normalizar([c.cliente, c.direccion, c.localidad, c.chofer, c.ld_chofer].join(' ')).includes(q)));
  if (!tot) {
    const pasado = colFecha < colHoy();
    $('col-lista').innerHTML = `<div class="empty-state"><p>${pasado ? 'No hay colectas cargadas ese día.' : 'No hay clientes que colecten este día.'}</p>
      <p class="field-hint">Con "+ Agregar colecta" cargás una a mano. Los días fijos de cada cliente se marcan en "Clientes de colecta".</p></div>`;
    return;
  }
  if (!lista.length) { $('col-lista').innerHTML = `<div class="empty-state"><p>${q ? 'Nada con esa búsqueda.' : 'Nada en este filtro.'}</p></div>`; return; }
  $('col-lista').innerHTML = lista.map(colFilaHtml).join('');
}

function colOpcionesChofer(sel) {
  const activos = colChoferes.filter(c => c.activo || c.id === sel);
  return '<option value="">Sin chofer</option>' + activos.map(c =>
    `<option value="${c.id}"${c.id === sel ? ' selected' : ''}>${esc(c.nombre)}${c.flete ? ' (flete)' : ''}</option>`).join('');
}

// "→ 13:52 (12 min)": del primer al último paquete colectado (Lightdata)
function colTramo(c) {
  const a = colMin(c.retiro), b = colMin(c.ultimo_paq);
  if (a == null || b == null || b <= a) return '';
  return ` → ${esc(c.ultimo_paq)} <small>(${b - a} min)</small>`;
}

// Confirmación: sin confirmar / confirmada / rechazada (la oficina o el chofer)
function colConfHtml(c) {
  if (c.estado === 'no') return '';
  const quien = String(c.conf_por || '').startsWith('chofer:') ? 'el chofer' : '';
  const titulo = c.confirmacion === 'rechazada' ? `Rechazada${quien ? ' por ' + quien : ''}: ${c.conf_motivo}` : c.confirmacion === 'confirmada' ? `Confirmada${quien ? ' por ' + quien : ''}` : 'Sin confirmar';
  return `<select class="col-conf ${esc(c.confirmacion || 'sin')}" onchange="colConfirmar(${c.id}, this)" title="${esc(titulo)}" aria-label="Confirmación">
    <option value=""${!c.confirmacion ? ' selected' : ''}>Sin confirmar</option>
    <option value="confirmada"${c.confirmacion === 'confirmada' ? ' selected' : ''}>✓ Confirmada</option>
    <option value="rechazada"${c.confirmacion === 'rechazada' ? ' selected' : ''}>✗ Rechazada</option></select>`;
}
async function colConfirmar(id, sel) {
  const que = sel.value;
  let motivo = '';
  if (que === 'rechazada') {
    motivo = (prompt('¿Por qué se rechaza? (ej: el cliente no tiene paquetes)') || '').trim();
    if (!motivo) { colPintarDia(); return; }
  }
  const res = await api({ action: 'col_confirmar', id, que, motivo });
  if (!res.ok) { toast('Error: ' + (res.error || 'No se pudo guardar')); colPintarDia(); return; }
  const i = colDia.findIndex(x => x.id === id);
  if (i >= 0) colDia[i] = res.colecta;
  colPintarDia();
}

function colFilaHtml(c) {
  const cls = c.estado === 'hecha' ? (colTarde(c) ? 'hecha tarde' : 'hecha') : c.estado === 'no' ? 'no' : c.estado === 'retirada' ? 'camino' : '';
  const veh = c.vehiculo ? `<span class="col-tag ${esc(c.vehiculo)}">${esc(COL_VEHICULOS[c.vehiculo] || c.vehiculo)}</span>` : '';
  let accion;
  const retiro = c.retiro ? `<span class="col-hito">Retiró ${esc(c.retiro)}${colTramo(c)}</span>` : '';
  if (c.estado === 'hecha') accion = `${retiro}<button class="btn-chico col-hecho" onclick="colEditar(${c.id})" title="Corregir">✓ En depósito ${esc(c.llegada)}</button>`;
  else if (c.estado === 'no') accion = `<button class="btn-chico peligro" onclick="colEditar(${c.id})" title="Corregir">✗ ${esc(c.motivo)}</button>`;
  else if (c.estado === 'retirada') accion = `${retiro}<button class="btn-chico col-llego" onclick="colEnBase(${c.id}, this)">Llegó al depósito</button>`;
  else accion = `<button class="btn-chico col-retiro" onclick="colRetiro(${c.id}, this)">Retiró</button>
      <select class="col-motivo" onchange="colNoSeHizo(${c.id}, this)" aria-label="No se hizo">
        <option value="">No se hizo…</option>${COL_MOTIVOS.map(m => `<option>${m}</option>`).join('')}</select>`;
  return `<div class="col-fila ${cls}${c.confirmacion === 'rechazada' ? ' rechazada' : ''}" data-id="${c.id}">
    <div class="col-hora">${esc(c.horario || '—')}<small>${c.llegada_prog ? 'depósito ' + esc(c.llegada_prog) : ''}</small><small>${c.corte ? 'corte ' + esc(c.corte) : 'sin corte'}</small></div>
    <div class="col-cli">
      <div><b>${esc(c.cliente)}</b> ${veh}</div>
      <div class="col-dir">${esc(c.direccion)}${c.localidad ? ' · ' + esc(c.localidad) : ''}</div>
      ${c.ld_detalle ? `<div class="col-detalle">📦 ${esc(c.ld_detalle)}</div>` : ''}
      ${c.problema ? `<div class="col-problema">⚠ El chofer avisó: ${esc(c.problema)}</div>` : ''}
      ${c.confirmacion === 'rechazada' ? `<div class="col-problema">✗ Rechazada${String(c.conf_por || '').startsWith('chofer:') ? ' por el chofer' : ''}: ${esc(c.conf_motivo)}</div>` : ''}
      <div class="col-meta">${c.km != null ? esc(c.km) + ' km · ' : ''}${c.costo ? colPlata(c.costo) : 'sin costo'}${c.obs ? ' · ' + esc(c.obs) : ''}${c.visto_en ? ` · <span class="col-visto" title="El chofer la vio en su celular">👁 ${new Date(c.visto_en).toLocaleTimeString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', minute: '2-digit', hour12: false })}</span>` : ''}${Number(c.auto) === 1 ? ' · <span class="col-auto" title="Retiró, paquetes y llegada vienen de Lightdata">⚡ Lightdata</span>' : ''}${c.ld_chofer && c.ld_chofer !== c.chofer ? ` · <span class="col-auto" title="Según Lightdata">retiró ${esc(c.ld_chofer)}</span>` : ''}</div>
    </div>
    <div class="col-acc">
      ${colConfHtml(c)}
      <select class="col-chofer" onchange="colGuardar(${c.id}, { chofer_id: this.value })" aria-label="Chofer">${colOpcionesChofer(c.chofer_id)}</select>
      <input class="col-paq" type="number" min="0" inputmode="numeric" placeholder="paq." value="${c.paquetes ?? ''}"
             onchange="colGuardar(${c.id}, { paquetes: this.value })" aria-label="Paquetes">
      ${accion}
      <button class="icon-btn col-mas" onclick="colEditar(${c.id})" title="Editar" aria-label="Editar">⋯</button>
    </div>
  </div>`;
}

// Guarda un cambio y redibuja con lo que devolvió el servidor
async function colGuardar(id, cambios, btn) {
  const listo = btn ? ocupado(btn, '…') : () => {};
  const res = await api(Object.assign({ action: 'col_guardar', id }, cambios));
  listo();
  if (!res.ok) { toast('Error: ' + (res.error || 'No se pudo guardar')); colPintarDia(); return false; }
  const i = colDia.findIndex(c => c.id === id);
  if (i >= 0) colDia[i] = res.colecta;
  colPintarDia();
  return true;
}

function colRetiro(id, btn) { colGuardar(id, { estado: 'retirada', retiro: colHoraAhora() }, btn); }
function colEnBase(id, btn) { colGuardar(id, { estado: 'hecha', llegada: colHoraAhora() }, btn); }
function colNoSeHizo(id, sel) { if (sel.value) colGuardar(id, { estado: 'no', motivo: sel.value }); }

// ── VENTANA: editar una colecta ──
function colEditar(id) {
  const c = colDia.find(x => x.id === id);
  if (!c) return;
  $('modal-col-titulo').textContent = c.cliente;
  $('modal-col-cuerpo').innerHTML = `
    <p class="field-hint" style="margin:-4px 0 12px">${esc(c.direccion)}${c.localidad ? ' · ' + esc(c.localidad) : ''}</p>
    <div class="col-form">
      <div class="field"><label>Estado</label>
        <select id="ce-estado" onchange="colEstadoEdicion(this.value)">
          ${[['pendiente', 'Por retirar'], ['retirada', 'Retirada, en camino'], ['hecha', 'En el depósito'], ['no', 'No se hizo']].map(([v, t]) => `<option value="${v}"${c.estado === v ? ' selected' : ''}>${t}</option>`).join('')}
        </select></div>
      <div class="field" id="ce-retiro-wrap"${c.estado === 'retirada' || c.estado === 'hecha' ? '' : ' hidden'}><label>Retiró en el cliente</label><input type="time" id="ce-retiro" value="${esc(c.retiro)}"></div>
      <div class="field" id="ce-llegada-wrap"${c.estado === 'hecha' ? '' : ' hidden'}><label>Llegó al depósito</label><input type="time" id="ce-llegada" value="${esc(c.llegada)}"></div>
      <div class="field" id="ce-motivo-wrap"${c.estado === 'no' ? '' : ' hidden'}><label>Motivo</label>
        <select id="ce-motivo">${COL_MOTIVOS.map(m => `<option${c.motivo === m ? ' selected' : ''}>${m}</option>`).join('')}</select></div>
      <div class="field"><label>Horario de colecta</label><input type="time" id="ce-horario" value="${esc(c.horario)}"></div>
      <div class="field"><label>Llegada estimada al depósito</label><input type="time" id="ce-llegada-prog" value="${esc(c.llegada_prog)}"></div>
      <div class="field"><label>Chofer</label><select id="ce-chofer">${colOpcionesChofer(c.chofer_id)}</select></div>
      <div class="field"><label>Paquetes</label><input type="number" min="0" id="ce-paq" value="${c.paquetes ?? ''}"></div>
      <div class="field"><label>Costo <span class="field-hint">(se calcula solo; si lo cambiás queda fijo)</span></label><input type="number" min="0" step="500" id="ce-costo" value="${c.costo || 0}"></div>
      <div class="field col-ancho"><label>Observación</label><input type="text" id="ce-obs" maxlength="300" value="${esc(c.obs)}"></div>
    </div>
    <div class="form-actions col-acciones-modal">
      ${c.estado === 'pendiente' || c.estado === 'no' || Number(c.auto) === 1 ? `<button class="btn-chico peligro" onclick="colQuitar(${c.id}, this)">Quitar del día</button>` : ''}
      <span class="col-espacio"></span>
      <button class="btn-chico" onclick="cerrarModal('modal-col')">Cancelar</button>
      <button class="btn-chico primario" onclick="colGuardarEdicion(${c.id}, this)">Guardar</button>
    </div>`;
  abrirModal('modal-col');
}

function colEstadoEdicion(v) {
  $('ce-motivo-wrap').hidden = v !== 'no';
  $('ce-retiro-wrap').hidden = v !== 'retirada' && v !== 'hecha';
  $('ce-llegada-wrap').hidden = v !== 'hecha';
}

async function colGuardarEdicion(id, btn) {
  const c = colDia.find(x => x.id === id);
  const estado = $('ce-estado').value;
  const cambios = {
    estado, horario: $('ce-horario').value, llegada_prog: $('ce-llegada-prog').value, chofer_id: $('ce-chofer').value,
    paquetes: $('ce-paq').value, obs: $('ce-obs').value.trim(),
    motivo: estado === 'no' ? $('ce-motivo').value : '',
    retiro: estado === 'retirada' || estado === 'hecha' ? $('ce-retiro').value : '',
    llegada: estado === 'hecha' ? ($('ce-llegada').value || colHoraAhora()) : '',
  };
  if (String(c.chofer_id || '') === cambios.chofer_id) delete cambios.chofer_id;
  if (Number($('ce-costo').value) !== (c.costo || 0)) cambios.costo = $('ce-costo').value;
  if (await colGuardar(id, cambios, btn)) cerrarModal('modal-col');
}

async function colQuitar(id, btn) {
  const c = colDia.find(x => x.id === id);
  const aviso = Number(c.auto) === 1
    ? `¿Quitar la colecta de ${c.cliente} de este día?\n\nLa cargó Lightdata: no se vuelve a cargar hoy. Si se cargó acá porque el cliente está mal vinculado, sacale el nombre de Lightdata en "Clientes de colecta" (la ✕ al lado del nombre).`
    : `¿Quitar la colecta de ${c.cliente} de este día?`;
  if (!confirm(aviso)) return;
  const listo = ocupado(btn, 'Quitando...');
  const res = await api({ action: 'col_quitar', id });
  listo();
  if (!res.ok) return toast('Error: ' + (res.error || 'No se pudo quitar'));
  cerrarModal('modal-col');
  colDia = colDia.filter(x => x.id !== id);
  colPintarDia();
}

// ── VENTANA: agregar una colecta al día ──
function colAbrirAgregar() {
  colElegido = null;
  $('modal-col-titulo').textContent = 'Agregar colecta · ' + colFechaTexto(colFecha);
  $('modal-col-cuerpo').innerHTML = `
    <div class="field"><label>Cliente</label>
      <input type="search" id="ca-busca" autocomplete="off" placeholder="Escribí el nombre, la dirección o la localidad…" oninput="colSugerir(this.value)"></div>
    <div class="col-sug" id="ca-sug"></div>
    <div class="col-form">
      <div class="field"><label>Chofer</label><select id="ca-chofer">${colOpcionesChofer(null)}</select></div>
      <div class="field"><label>Horario</label><input type="time" id="ca-horario"></div>
    </div>
    <p class="field-hint">¿No está en la lista? Primero dalo de alta en "Clientes de colecta".</p>
    <div class="form-actions">
      <button class="btn-chico" onclick="cerrarModal('modal-col')">Cancelar</button>
      <button class="btn-chico primario" onclick="colAgregar(this)">Agregar</button>
    </div>`;
  abrirModal('modal-col');
  colSugerir('');
  setTimeout(() => $('ca-busca').focus(), 250);
}

function colSugerir(q) {
  q = normalizar(q);
  const lista = colPuntos.filter(p => p.activo && (!q || normalizar(p.cliente + ' ' + p.direccion + ' ' + p.localidad).includes(q))).slice(0, 8);
  $('ca-sug').innerHTML = lista.map(p => `<button type="button" onclick="colElegir(${p.id})"><b>${esc(p.cliente)}</b><small>${esc(p.direccion)}${p.localidad ? ' · ' + esc(p.localidad) : ''}</small></button>`).join('')
    || '<div class="field-hint" style="padding:8px">No hay clientes con ese nombre.</div>';
}

function colElegir(id) {
  colElegido = colPuntos.find(p => p.id === id);
  $('ca-busca').value = colElegido.cliente + ' · ' + colElegido.direccion;
  $('ca-sug').innerHTML = '';
  $('ca-chofer').innerHTML = colOpcionesChofer(colElegido.chofer_id);
  $('ca-horario').value = colElegido.horario || '';
}

async function colAgregar(btn) {
  if (!colElegido) return toast('Elegí un cliente de la lista');
  const listo = ocupado(btn, 'Agregando...');
  const res = await api({ action: 'col_agregar', fecha: colFecha, punto_id: colElegido.id, chofer_id: $('ca-chofer').value, horario: $('ca-horario').value });
  listo();
  if (!res.ok) return toast('Error: ' + (res.error || 'No se pudo agregar'));
  cerrarModal('modal-col');
  toast('✓ Colecta agregada');
  colCargarDia(true);
}

// ── CLIENTES DE COLECTA ──
function colPintarPuntos() {
  const q = normalizar($('col-busca-punto').value);
  const bajas = $('col-ver-bajas').checked;
  const lista = colPuntos.filter(p => (bajas || p.activo) && (!q || normalizar([p.cliente, p.direccion, p.localidad, p.lightdata_nombre].join(' ')).includes(q)));
  if (!lista.length) { $('col-puntos').innerHTML = '<div class="empty-state"><p>No hay clientes de colecta' + (q ? ' con esa búsqueda' : '') + '.</p></div>'; return; }
  $('col-puntos').innerHTML = `<div class="col-tabla-wrap"><table class="col-tabla">
    <thead><tr><th>Cliente</th><th>Dirección</th><th class="col-ocultar">Km</th><th class="col-ocultar">Colecta → depósito</th><th>Días</th><th class="col-ocultar">Chofer habitual</th><th class="col-ocultar n">Costo</th><th></th></tr></thead>
    <tbody>${lista.map(p => {
      const ch = colChofer(p.chofer_id);
      return `<tr class="${p.activo ? '' : 'col-baja'}">
        <td><b>${esc(p.cliente)}</b>${p.activo ? '' : ' <span class="etiqueta">baja</span>'}
          ${colNombresLd(p).map(n => `<small class="col-ld-vinculo">⚡ Lightdata: ${esc(n)} <button class="col-ld-quitar" onclick="colDesvincularLd(${p.id}, ${jsArg(n)}, this)" title="Desvincular de Lightdata" aria-label="Desvincular de Lightdata">✕</button></small>`).join('')}</td>
        <td>${esc(p.direccion)}<small>${esc(p.localidad)}</small></td>
        <td class="col-ocultar">${p.km ?? '—'}</td>
        <td class="col-ocultar">${esc(p.horario || '—')}${p.llegada ? ' → ' + esc(p.llegada) : ''}${p.corte ? `<small>corte ${esc(p.corte)}</small>` : ''}</td>
        <td><span class="col-dias">${COL_DIAS.map(([d]) => `<span class="${p.dias.includes(d) ? 'si' : ''}">${d}</span>`).join('')}</span></td>
        <td class="col-ocultar">${ch ? esc(ch.nombre) : '—'}</td>
        <td class="col-ocultar n">${p.costo ? colPlata(p.costo) : '—'}</td>
        <td><button class="btn-chico" onclick="colEditarPunto(${p.id})">Editar</button></td>
      </tr>`;
    }).join('')}</tbody></table></div>`;
}

// Costo sugerido por el cuadro, según km y vehículo del chofer habitual
function colTarifa(km, vehiculo) {
  if (km == null || km === '') return null;
  const t = colTarifas.filter(x => x.vehiculo === vehiculo && Number(km) <= x.km_hasta).sort((a, b) => a.km_hasta - b.km_hasta)[0];
  return t ? t.monto : null;
}
function colSugerirCosto() {
  const ch = colChofer(Number($('cp-chofer').value));
  const m = colTarifa($('cp-km').value, ch ? ch.vehiculo : 'auto');
  $('cp-costo-hint').textContent = m != null ? `Según el cuadro: ${colPlata(m)}` : '';
}

function colEditarPunto(id) {
  const p = colPuntos.find(x => x.id === id) || { cliente: '', direccion: '', localidad: '', km: '', peaje: 0, corte: '', horario: '', llegada: '', dias: 'LMXJV', chofer_id: null, costo: 0, notas: '', activo: 1 };
  $('modal-col-titulo').textContent = id ? 'Editar cliente de colecta' : 'Nuevo cliente de colecta';
  $('modal-col-cuerpo').innerHTML = `
    <div class="col-form">
      <div class="field"><label>Cliente *</label><input type="text" id="cp-cliente" maxlength="80" value="${esc(p.cliente)}" list="cp-clientes"></div>
      <datalist id="cp-clientes">${[...new Set(colPuntos.map(x => x.cliente))].map(n => `<option value="${esc(n)}">`).join('')}</datalist>
      <div class="field"><label>Localidad</label><input type="text" id="cp-localidad" maxlength="80" value="${esc(p.localidad)}"></div>
      <div class="field col-ancho"><label>Dirección *</label><input type="text" id="cp-direccion" maxlength="150" value="${esc(p.direccion)}"></div>
      <div class="field"><label>Horario de colecta</label><input type="time" id="cp-horario" value="${esc(p.horario)}"></div>
      <div class="field"><label>Llegada estimada al depósito</label><input type="time" id="cp-llegada" value="${esc(p.llegada)}"></div>
      <div class="field"><label>Corte del cliente <span class="field-hint">(vacío = sin corte)</span></label><input type="time" id="cp-corte" value="${esc(p.corte)}"></div>
      <div class="field col-ancho"><label>Días que colecta</label>
        <div class="col-dias-elegir">${COL_DIAS.map(([d, t]) => `<label><input type="checkbox" value="${d}"${p.dias.includes(d) ? ' checked' : ''}> ${t}</label>`).join('')}</div></div>
      <div class="field"><label>Chofer habitual</label><select id="cp-chofer" onchange="colSugerirCosto()">${colOpcionesChofer(p.chofer_id)}</select></div>
      <div class="field"><label>Km desde el depósito</label><input type="number" step="0.1" min="0" id="cp-km" value="${p.km ?? ''}" oninput="colSugerirCosto()"></div>
      <div class="field"><label>Costo de la colecta <span class="field-hint">(si el chofer la cobra)</span></label>
        <input type="number" step="500" min="0" id="cp-costo" value="${p.costo || 0}"><div class="field-hint" id="cp-costo-hint"></div></div>
      <div class="field"><label>&nbsp;</label><label class="check-fila"><input type="checkbox" id="cp-peaje"${p.peaje ? ' checked' : ''}> Tiene peaje</label></div>
      <div class="field col-ancho"><label>Nombre en Lightdata <span class="field-hint">(si se llama distinto; si en este lugar retiramos de varios clientes, ponelos todos separados por coma)</span></label><input type="text" id="cp-ld" maxlength="400" value="${esc(p.lightdata_nombre || '')}"></div>
      <div class="field col-ancho"><label>Notas</label><input type="text" id="cp-notas" maxlength="300" value="${esc(p.notas)}" placeholder="Timbre, contacto, a quién pedir…"></div>
      ${id ? `<div class="field col-ancho"><label class="check-fila"><input type="checkbox" id="cp-activo"${p.activo ? ' checked' : ''}> Activo <span class="field-hint">(si lo destildás, deja de aparecer en los días nuevos)</span></label></div>` : ''}
    </div>
    <div class="form-actions">
      <button class="btn-chico" onclick="cerrarModal('modal-col')">Cancelar</button>
      <button class="btn-chico primario" onclick="colGuardarPunto(${id || 0}, this)">Guardar</button>
    </div>`;
  abrirModal('modal-col');
  colSugerirCosto();
}

async function colGuardarPunto(id, btn) {
  const params = {
    action: 'col_punto', id: id || undefined,
    cliente: $('cp-cliente').value.trim(), direccion: $('cp-direccion').value.trim(), localidad: $('cp-localidad').value.trim(),
    horario: $('cp-horario').value, llegada: $('cp-llegada').value, corte: $('cp-corte').value, chofer_id: $('cp-chofer').value,
    km: $('cp-km').value, costo: $('cp-costo').value, peaje: $('cp-peaje').checked, notas: $('cp-notas').value.trim(),
    lightdata_nombre: $('cp-ld').value.trim(),
    dias: [...document.querySelectorAll('.col-dias-elegir input:checked')].map(i => i.value).join(''),
    activo: id ? $('cp-activo').checked : true,
  };
  const listo = ocupado(btn, 'Guardando...');
  const res = await api(params);
  listo();
  if (!res.ok) return toast('Error: ' + (res.error || 'No se pudo guardar'));
  cerrarModal('modal-col');
  toast('✓ Cliente de colecta guardado', { desc: 'Los cambios valen para los días que todavía no se armaron.' });
  await colCargarDatos();
  colPintarPuntos();
  if (colVistaActual === 'dia' && $('col-ld-aviso').innerHTML) colTraerLightdata();
}

// ── CHOFERES ──
function colPintarChoferes() {
  const q = normalizar($('col-busca-chofer').value);
  const choferes = colChoferes.filter(c => !q || normalizar([c.nombre, c.telefono, c.lightdata_nombre].join(' ')).includes(q));
  $('col-choferes').innerHTML = !colChoferes.length ? '<div class="empty-state"><p>Todavía no hay choferes cargados.</p></div>'
    : !choferes.length ? '<div class="empty-state"><p>Ningún chofer con esa búsqueda.</p></div>'
    : `<div class="col-tabla-wrap"><table class="col-tabla"><thead><tr><th>Chofer</th><th>Vehículo</th><th>Tipo</th><th class="col-ocultar">Teléfono</th><th>Cobra la colecta</th><th>Acceso al celular</th><th></th></tr></thead>
    <tbody>${choferes.map(c => `<tr class="${c.activo ? '' : 'col-baja'}">
      <td><b>${esc(c.nombre)}</b>${c.activo ? '' : ' <span class="etiqueta">baja</span>'}</td>
      <td><span class="col-tag ${esc(c.vehiculo)}">${esc(COL_VEHICULOS[c.vehiculo] || c.vehiculo)}</span></td>
      <td>${Number(c.externa) === 1 ? '<span class="etiqueta">Logística externa · la llevamos</span>' : Number(c.externa) === 2 ? '<span class="etiqueta">Logística externa · vienen a buscar</span>' : c.flete ? 'Flete' : 'Propio'}</td>
      <td class="col-ocultar">${esc(c.telefono || '—')}</td>
      <td>${c.cobra_colecta ? 'Sí' : 'No'}</td>
      <td>${Number(c.externa) ? '—' : colAccesos[c.id] ? `<span class="col-acceso">${esc(colAccesos[c.id])}</span> <button class="btn-chico" onclick="colAcceso(${c.id})">Cambiar</button>` : `<button class="btn-chico primario" onclick="colAcceso(${c.id})">Crear acceso</button>`}</td>
      <td><button class="btn-chico" onclick="colEditarChofer(${c.id})">Editar</button></td></tr>`).join('')}</tbody></table></div>`;
  const kms = [...new Set(colTarifas.map(t => t.km_hasta))].sort((a, b) => a - b);
  let antes = 0;
  $('col-tarifas').innerHTML = `<div class="col-tabla-wrap"><table class="col-tabla"><thead><tr><th>Distancia</th>${Object.values(COL_VEHICULOS).map(v => `<th class="n">${v}</th>`).join('')}</tr></thead>
    <tbody>${kms.map(k => {
      const fila = `<tr><td>${antes ? antes + ' a ' + k : 'Hasta ' + k} km</td>${Object.keys(COL_VEHICULOS).map(v => {
        const t = colTarifas.find(x => x.km_hasta === k && x.vehiculo === v);
        return `<td class="n">${t ? colPlata(t.monto) : '—'}</td>`;
      }).join('')}</tr>`;
      antes = k;
      return fila;
    }).join('')}</tbody></table></div>`;
}

function colEditarChofer(id) {
  const c = colChoferes.find(x => x.id === id) || { nombre: '', vehiculo: 'moto', flete: 0, cobra_colecta: 0, externa: 0, telefono: '', lightdata_nombre: '', activo: 1 };
  $('modal-col-titulo').textContent = id ? 'Editar chofer' : 'Nuevo chofer';
  $('modal-col-cuerpo').innerHTML = `
    <div class="col-form">
      <div class="field col-ancho"><label>Nombre y apellido *</label><input type="text" id="cc-nombre" maxlength="80" value="${esc(c.nombre)}"></div>
      <div class="field"><label>Vehículo</label><select id="cc-vehiculo">${Object.entries(COL_VEHICULOS).map(([v, t]) => `<option value="${v}"${c.vehiculo === v ? ' selected' : ''}>${t}</option>`).join('')}</select></div>
      <div class="field"><label>Teléfono</label><input type="tel" id="cc-tel" maxlength="40" value="${esc(c.telefono)}"></div>
      <div class="field col-ancho"><label>Nombre en Lightdata <span class="field-hint">(solo si figura distinto; así se reconoce quién retiró)</span></label><input type="text" id="cc-ld" maxlength="80" value="${esc(c.lightdata_nombre || '')}"></div>
      <label class="check-fila"><input type="checkbox" id="cc-flete"${c.flete ? ' checked' : ''}> Es flete (no es de Planet)</label>
      <label class="check-fila"><input type="checkbox" id="cc-cobra"${c.cobra_colecta ? ' checked' : ''}> Cobra cada colecta aparte</label>
      <div class="field col-ancho"><label>¿Es una logística externa?</label>
        <select id="cc-externa">
          <option value="0"${!Number(c.externa) ? ' selected' : ''}>No, es un chofer</option>
          <option value="1"${Number(c.externa) === 1 ? ' selected' : ''}>Sí, se la llevamos nosotros (cuenta como colecta, ej. Mensajeria JM)</option>
          <option value="2"${Number(c.externa) === 2 ? ' selected' : ''}>Sí, vienen a buscar (no es colecta, ej. Punto Alas)</option>
        </select>
        <div class="field-hint">En Lightdata figuran como "quien retiró" los paquetes que se les pasan.</div></div>
      ${id ? `<label class="check-fila col-ancho"><input type="checkbox" id="cc-activo"${c.activo ? ' checked' : ''}> Activo</label>` : ''}
    </div>
    <div class="form-actions">
      <button class="btn-chico" onclick="cerrarModal('modal-col')">Cancelar</button>
      <button class="btn-chico primario" onclick="colGuardarChofer(${id || 0}, this)">Guardar</button>
    </div>`;
  abrirModal('modal-col');
}

async function colGuardarChofer(id, btn) {
  const listo = ocupado(btn, 'Guardando...');
  const res = await api({
    action: 'col_chofer', id: id || undefined, nombre: $('cc-nombre').value.trim(), vehiculo: $('cc-vehiculo').value,
    telefono: $('cc-tel').value.trim(), lightdata_nombre: $('cc-ld').value.trim(), externa: $('cc-externa').value, flete: $('cc-flete').checked, cobra_colecta: $('cc-cobra').checked,
    activo: id ? $('cc-activo').checked : true,
  });
  listo();
  if (!res.ok) return toast('Error: ' + (res.error || 'No se pudo guardar'));
  cerrarModal('modal-col');
  toast('✓ Chofer guardado');
  await colCargarDatos();
  colPintarChoferes();
}

// ── RESUMEN ──
function colAtajoResumen(cual) {
  const hoy = colHoy();
  const dow = (new Date(hoy + 'T12:00:00Z').getUTCDay() + 6) % 7;   // 0 = lunes
  let desde, hasta;
  if (cual === 'semana') { desde = colSumar(hoy, -dow); hasta = colSumar(desde, 5); }
  else if (cual === 'anterior') { desde = colSumar(hoy, -dow - 7); hasta = colSumar(desde, 5); }
  else { desde = hoy.slice(0, 8) + '01'; hasta = hoy; }
  $('col-res-desde').value = desde; $('col-res-hasta').value = hasta;
  colCargarResumen();
}

async function colCargarResumen() {
  const desde = $('col-res-desde').value, hasta = $('col-res-hasta').value;
  if (!desde || !hasta) return;
  $('col-res-tablas').innerHTML = esqueletoHtml(3);
  const res = await api({ action: 'col_resumen', desde, hasta });
  if (!res.ok) { $('col-res-tablas').innerHTML = `<div class="empty-state"><p>${esc(res.error || 'No se pudo cargar')}</p></div>`; return; }
  colResumen = res.colectas.filter(c => c.motivo !== 'Feriado');   // los feriados no cuentan
  colPintarResumen();
}

function colAgrupar(lista, clave) {
  const g = {};
  lista.forEach(c => {
    const k = clave(c) || '(sin chofer)';
    const x = g[k] || (g[k] = { nombre: k, total: 0, hechas: 0, no: 0, tarde: 0, conHora: 0, paquetes: 0, costo: 0 });
    x.total++;
    if (c.estado === 'hecha') {
      x.hechas++; x.costo += c.costo || 0;
      if (colMedible(c)) { x.conHora++; if (colTarde(c)) x.tarde++; }
    }
    if (c.estado === 'no') x.no++;
    x.paquetes += c.paquetes || 0;
  });
  return Object.values(g).sort((a, b) => b.total - a.total);
}
const colAHorario = x => x.conHora ? Math.round(100 * (x.conHora - x.tarde) / x.conHora) + '%' : '—';

function colPintarResumen() {
  const tot = colAgrupar(colResumen, () => 'total')[0] || { total: 0, hechas: 0, no: 0, tarde: 0, conHora: 0, paquetes: 0, costo: 0 };
  $('col-res-stats').innerHTML = [
    [tot.hechas + ' / ' + tot.total, 'colectas hechas', ''], [tot.no, 'no se hicieron', tot.no ? 'no' : ''],
    [tot.paquetes.toLocaleString('es-AR'), 'paquetes', ''], [colPlata(tot.costo), 'costo', ''],
    [tot.paquetes ? colPlata(tot.costo / tot.paquetes) : '—', 'costo por paquete', ''], [colAHorario(tot), 'llegaron a horario', 'ok'],
  ].map(([n, t, cls]) => `<div class="col-stat ${cls}"><b>${n}</b><span>${t}</span></div>`).join('');
  if (!colResumen.length) { $('col-res-tablas').innerHTML = '<div class="empty-state"><p>No hay colectas en esas fechas.</p></div>'; return; }
  const tabla = (titulo, filas) => `<h3 class="col-subtitulo">${titulo}</h3><div class="col-tabla-wrap"><table class="col-tabla">
    <thead><tr><th></th><th class="n">Colectas</th><th class="n">Hechas</th><th class="n">No se hicieron</th><th class="n col-ocultar">Paquetes</th><th class="n">A horario</th><th class="n">Costo</th></tr></thead>
    <tbody>${filas.map(x => `<tr><td><b>${esc(x.nombre)}</b></td><td class="n">${x.total}</td><td class="n">${x.hechas}</td><td class="n">${x.no || '—'}</td>
      <td class="n col-ocultar">${x.paquetes || '—'}</td><td class="n">${colAHorario(x)}</td><td class="n">${x.costo ? colPlata(x.costo) : '—'}</td></tr>`).join('')}</tbody></table></div>`;
  const motivos = {};
  colResumen.filter(c => c.estado === 'no').forEach(c => { motivos[c.motivo] = (motivos[c.motivo] || 0) + 1; });
  $('col-res-tablas').innerHTML = tabla('Por chofer', colAgrupar(colResumen, c => c.chofer))
    + tabla('Por cliente', colAgrupar(colResumen, c => c.cliente))
    + (Object.keys(motivos).length ? `<h3 class="col-subtitulo">Por qué no se hicieron</h3><p>${Object.entries(motivos).sort((a, b) => b[1] - a[1]).map(([m, n]) => `${esc(m)}: <b>${n}</b>`).join(' · ')}</p>` : '');
}

function colExcel() {
  if (!colResumen.length) return toast('No hay colectas en esas fechas');
  const desde = $('col-res-desde').value, hasta = $('col-res-hasta').value;
  const dd = f => f.split('-').reverse().join('/');
  const enc = ['Fecha', 'Cliente', 'Dirección', 'Localidad', 'Km', 'Corte', 'Colecta', 'Retiró', 'Último paquete', 'Min. en cliente', 'Llegada estimada', 'Llegó al depósito', 'Estado', 'Confirmación', 'Motivo', 'Chofer', 'Vehículo', 'Paquetes', 'Costo', 'Observación'];
  const enCliente = c => { const a = colMin(c.retiro), b = colMin(c.ultimo_paq); return a != null && b != null && b > a ? b - a : ''; };
  const confTxt = c => c.confirmacion === 'confirmada' ? 'Confirmada' : c.confirmacion === 'rechazada' ? `Rechazada: ${c.conf_motivo}` : '';
  const filas = [
    [{ v: `Colectas del ${dd(desde)} al ${dd(hasta)}`, e: 'titulo' }],
    [],
    enc.map(v => ({ v, e: 'encabezado' })),
    ...colResumen.map(c => [dd(c.fecha), c.cliente, c.direccion, c.localidad, c.km ?? '', c.corte, c.horario, c.retiro, c.ultimo_paq || '', enCliente(c), c.llegada_prog, c.llegada,
      { pendiente: 'Por retirar', retirada: 'En camino', hecha: 'En el depósito', no: 'No se hizo' }[c.estado], confTxt(c), c.motivo, c.chofer, COL_VEHICULOS[c.vehiculo] || c.vehiculo,
      c.paquetes ?? '', { v: c.costo || 0, e: 'plata' }, c.obs].map(v => (typeof v === 'object' && v !== null ? v : { v, e: 'celda' }))),
  ];
  const total = colResumen.filter(c => c.estado === 'hecha').reduce((a, c) => a + (c.costo || 0), 0);
  filas.push([{ v: 'Total', e: 'total' }, ...Array(17).fill({ v: '', e: 'total' }), { v: total, e: 'totalPlata' }, { v: '', e: 'total' }]);
  const blob = crearXlsx({ nombre: 'Colectas', anchos: [11, 22, 28, 16, 6, 7, 8, 8, 9, 8, 9, 9, 11, 18, 14, 22, 11, 9, 11, 30], filas, combinar: ['A1:T1'], horizontal: true });
  descargarArchivo(blob, `Colectas ${desde} a ${hasta}.xlsx`);
}

// ── ACCESO DEL CHOFER AL CELULAR ──
function colClaveNueva() {
  const letras = 'abcdefghjkmnpqrstuvwxyz23456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), n => letras[n % letras.length]).join('');
}
function colAcceso(id) {
  const c = colChoferes.find(x => x.id === id);
  const usuario = colAccesos[id] || normalizar(c.nombre).trim().split(/\s+/).slice(0, 2).join('.');
  $('modal-col-titulo').textContent = 'Acceso de ' + c.nombre;
  $('modal-col-cuerpo').innerHTML = `
    <p class="field-hint" style="margin:-4px 0 12px">Con esto el chofer entra al portal desde el celular y ve solo sus colectas del día (sin costos).
      ${colAccesos[id] ? 'Si guardás, la clave anterior deja de andar.' : ''}</p>
    <div class="col-form">
      <div class="field"><label>Usuario</label><input type="text" id="ca-usuario" value="${esc(usuario)}" autocomplete="off"></div>
      <div class="field"><label>Clave</label><input type="text" id="ca-clave" value="${colClaveNueva()}" autocomplete="off"></div>
    </div>
    <div class="form-actions">
      ${colAccesos[id] ? `<button class="btn-chico peligro" onclick="colQuitarAcceso(${id}, this)">Quitar acceso</button><span class="col-espacio"></span>` : ''}
      <button class="btn-chico" onclick="cerrarModal('modal-col')">Cancelar</button>
      <button class="btn-chico primario" onclick="colGuardarAcceso(${id}, this)">Guardar</button>
    </div>`;
  abrirModal('modal-col');
}
async function colGuardarAcceso(id, btn) {
  const usuario = $('ca-usuario').value.trim(), clave = $('ca-clave').value.trim();
  const listo = ocupado(btn, 'Guardando...');
  const res = await api({ action: 'col_acceso', chofer_id: id, usuario, password: clave });
  listo();
  if (!res.ok) return toast('Error: ' + (res.error || 'No se pudo crear'));
  colAccesos[id] = res.usuario;
  const c = colChoferes.find(x => x.id === id);
  const texto = `Hola ${c.nombre.split(' ')[0]}! Desde ahora tus colectas las ves en el celular:\n${location.origin}${location.pathname}\nUsuario: ${res.usuario}\nClave: ${clave}\nAgregalo a la pantalla de inicio y activá los avisos.`;
  $('modal-col-titulo').textContent = '✓ Acceso listo';
  $('modal-col-cuerpo').innerHTML = `
    <p>Mandale esto a ${esc(c.nombre)}:</p>
    <textarea id="ca-mensaje" readonly style="width:100%;min-height:130px">${esc(texto)}</textarea>
    <div class="form-actions">
      <a class="btn-chico" href="https://wa.me/${esc((c.telefono || '').replace(/\D/g, ''))}?text=${encodeURIComponent(texto)}" target="_blank" rel="noopener">Abrir WhatsApp</a>
      <button class="btn-chico" onclick="navigator.clipboard.writeText($('ca-mensaje').value).then(() => toast('✓ Copiado'))">Copiar</button>
      <button class="btn-chico primario" onclick="cerrarModal('modal-col')">Listo</button>
    </div>`;
  colPintarChoferes();
}
async function colQuitarAcceso(id, btn) {
  if (!confirm('¿Quitarle el acceso al celular? Deja de poder entrar.')) return;
  const listo = ocupado(btn, 'Quitando...');
  const res = await api({ action: 'col_quitar_acceso', chofer_id: id });
  listo();
  if (!res.ok) return toast('Error: ' + (res.error || 'No se pudo quitar'));
  delete colAccesos[id];
  cerrarModal('modal-col');
  colPintarChoferes();
}

// ── MAPA ──
// Leaflet + OpenStreetMap (gratis). Se carga recién al abrir la pestaña.
let colLeaflet = null;
function colCargarLeaflet() {
  if (colLeaflet) return colLeaflet;
  colLeaflet = new Promise((ok, mal) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet'; css.href = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css';
    document.head.appendChild(css);
    const js = document.createElement('script');
    js.src = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js';
    js.onload = ok; js.onerror = () => { colLeaflet = null; mal(new Error('No se pudo cargar el mapa')); };
    document.head.appendChild(js);
  });
  return colLeaflet;
}
const colHace = ms => { const m = Math.round((Date.now() - ms) / 60000); return m < 1 ? 'recién' : m < 60 ? `hace ${m} min` : `hace ${Math.floor(m / 60)} h ${m % 60} min`; };
const colColorEdad = ms => { const m = (Date.now() - ms) / 60000; return m < 15 ? '#059669' : m < 60 ? '#d97706' : '#94a3b8'; };

async function colCargarMapa() {
  try { await colCargarLeaflet(); } catch (e) { $('col-mapa-lista').innerHTML = `<div class="empty-state"><p>${esc(e.message)}</p></div>`; return; }
  if (!colMapa) {
    colMapa = L.map('col-mapa').setView([-34.55, -58.5], 11);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '&copy; OpenStreetMap' }).addTo(colMapa);
    colMapaCapa = L.layerGroup().addTo(colMapa);
  }
  setTimeout(() => colMapa.invalidateSize(), 50);
  const res = await api({ action: 'col_mapa' });
  if (!res.ok) { toast('Error: ' + (res.error || 'No se pudo cargar el mapa')); return; }
  // Primero los que traen colectas (los más cerca de llegar arriba), después el resto por último movimiento
  const lista = res.choferes.sort((a, b) => (!!b.trae - !!a.trae) || b.cuando - a.cuando);
  colMapaCapa.clearLayers();
  const puntos = [];
  // El depósito (si está configurado) y cuánto le falta a cada chofer que trae colectas
  const dep = String(res.deposito || '').split(',').map(Number);
  const deposito = dep.length === 2 && dep.every(Number.isFinite) ? { lat: dep[0], lng: dep[1] } : null;
  if (deposito) {
    L.marker([deposito.lat, deposito.lng], { icon: L.divIcon({ className: 'col-mapa-deposito', html: '🏠', iconSize: [28, 28] }) })
      .bindTooltip('<b>Depósito</b>', { direction: 'top' }).addTo(colMapaCapa);
    puntos.push([deposito.lat, deposito.lng]);
    await colCalcularLlegadas(lista.filter(c => c.trae), deposito);
  }
  lista.forEach((c, i) => {
    const color = colColorEdad(c.cuando);
    const m = L.circleMarker([c.lat, c.lng], { radius: 9, color: '#fff', weight: 2, fillColor: color, fillOpacity: 1 })
      .bindTooltip(`<b>${esc(c.nombre)}</b><br>${colHace(c.cuando)} · ${c.origen === 'portal' ? 'celular' : 'Lightdata: ' + esc(c.que || '')}`, { direction: 'top' })
      .addTo(colMapaCapa);
    c._marca = m; c._i = i;
    puntos.push([c.lat, c.lng]);
  });
  window._colMapaLista = lista;
  if (puntos.length && !colMapa._centrado) { colMapa.fitBounds(puntos, { padding: [30, 30], maxZoom: 14 }); colMapa._centrado = true; }
  if (deposito) lista.sort((a, b) => (!!b.trae - !!a.trae) || ((a.llegaMin ?? 1e9) - (b.llegaMin ?? 1e9)) || b.cuando - a.cuando);
  $('col-mapa-info').textContent = (res.aviso ? res.aviso + ' ' : '') + `${lista.length} chofer${lista.length === 1 ? '' : 'es'} con ubicación · se actualiza cada 2 minutos.`
    + (deposito ? '' : ' Falta cargar la ubicación del depósito para calcular la hora de llegada.');
  $('col-mapa-lista').innerHTML = lista.map(c => `
    <button class="col-mapa-item" onclick="colIrAChofer(${c._i})">
      <span class="col-mapa-punto" style="background:${colColorEdad(c.cuando)}"></span>
      <span><b>${esc(c.nombre)}</b><small>${colHace(c.cuando)} · ${c.origen === 'portal' ? '📱 celular' : '📦 ' + esc(c.que || 'escaneo')}${c.chofer_id ? '' : ' · sin ficha'}</small>
        ${c.trae ? `<small class="col-trae">🚚 Trae ${c.trae.paquetes ? c.trae.paquetes + ' paq.' : c.trae.colectas + ' colecta' + (c.trae.colectas === 1 ? '' : 's')} de ${esc(c.trae.clientes.join(', '))}</small>` : ''}
        ${c.llegaMin != null ? `<small class="col-llega">Llega ~${colHoraMas(c.llegaMin)} · en ${c.llegaMin} min (${c.llegaKm} km)${c.llegaAprox ? ' aprox.' : ''}</small>` : ''}</span>
    </button>`).join('') || '<div class="empty-state"><p>Todavía no hay ubicaciones de hoy.</p></div>';
}
function colIrAChofer(i) {
  const c = window._colMapaLista[i];
  colMapa.setView([c.lat, c.lng], 15);
  c._marca.openTooltip();
}

// Hora de llegada al depósito: tiempo de manejo desde la última ubicación, con el
// servicio público de rutas de OpenStreetMap (OSRM). Si no contesta, se estima en
// línea recta a 25 km/h. No tiene en cuenta el tránsito: es aproximada.
const colHoraMas = min => new Date(Date.now() + min * 60000).toLocaleTimeString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', minute: '2-digit', hour12: false });
async function colCalcularLlegadas(choferes, dep) {
  if (!choferes.length) return;
  const recta = (c) => {
    const r = Math.PI / 180, x = (dep.lng - c.lng) * r * Math.cos((dep.lat + c.lat) * r / 2), y = (dep.lat - c.lat) * r;
    return Math.sqrt(x * x + y * y) * 6371;
  };
  try {
    const coords = choferes.map(c => `${c.lng},${c.lat}`).concat(`${dep.lng},${dep.lat}`).join(';');
    const ctl = new AbortController(); setTimeout(() => ctl.abort(), 8000);
    const r = await fetch(`https://router.project-osrm.org/table/v1/driving/${coords}?destinations=${choferes.length}&annotations=duration,distance`, { signal: ctl.signal });
    const j = await r.json();
    if (j.code !== 'Ok') throw new Error(j.code);
    choferes.forEach((c, i) => {
      c.llegaMin = Math.round(j.durations[i][0] / 60);
      c.llegaKm = Math.round(j.distances[i][0] / 100) / 10;
    });
  } catch {
    choferes.forEach(c => { const km = recta(c) * 1.3; c.llegaKm = Math.round(km * 10) / 10; c.llegaMin = Math.round(km / 25 * 60); c.llegaAprox = true; });
  }
}
