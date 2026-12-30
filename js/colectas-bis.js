// ═══ COLECTAS BIS (en prueba) ═══
// Copia de Colectas para ir modificando sin tocar la original (js/colectas.js).
// Qué cambia hasta ahora:
//   · Los clientes salen de la ficha de Comercial: nombre, corte y contactos se
//     leen de ahí. Acá se completa lo de la operación (chofer, costo, km…).
//   · Marca qué le falta a cada cliente con colecta para poder trabajar.
//   · El día es una tabla, una colecta por renglón (tarjetas en pantallas angostas).
//   · Los choferes no reciben avisos por lo que se cambia acá.
// Las colectas, los lugares y los choferes son los mismos que en Colectas.
// La ven solo los admins. Todo empieza con "cbi" (rutas: "rbi", depósito: "dbi").

const CBI_MOTIVOS = ['Sin paquetes', 'Cliente cerrado', 'Reprogramada', 'Sin chofer', 'Feriado', 'Otro'];
const CBI_VEHICULOS = { moto: 'Moto', auto: 'Auto', camioneta: 'Camioneta' };
const CBI_DIAS = [['L', 'Lun'], ['M', 'Mar'], ['X', 'Mié'], ['J', 'Jue'], ['V', 'Vie'], ['S', 'Sáb']];
const CBI_TOLERANCIA_MIN = 15;         // llegar al depósito hasta 15 min después de lo estimado cuenta como "a horario"
const CBI_REFRESCO_MS = 60000;         // otra persona puede estar cargando el mismo día
const CBI_LD_CADA_MS = 10 * 60000;     // con el día de hoy abierto, se trae de Lightdata cada 10 minutos

let cbiFecha = '';
let cbiDia = [];                       // colectas del día en pantalla
let cbiChoferes = [], cbiPuntos = [], cbiTarifas = [];
let cbiFichas = [];                    // clientes de Comercial, con sus contactos y sus lugares
let cbiFiltro = 'todas';
let cbiVistaActual = 'dia';
let cbiResumen = [];
let cbiTimer = null;
let cbiElegido = null;                 // punto elegido en "Agregar colecta"
let cbiLdSync = 0;                     // última vez que este día se completó desde Lightdata (ms)
let cbiLdTrayendo = false;
let cbiAccesos = {};                   // chofer_id → usuario del perfil del chofer
let cbiMapa = null, cbiMapaCapa = null, cbiMapaTimer = null;

const cbiHoy = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' });
const cbiHoraAhora = () => new Date().toLocaleTimeString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', minute: '2-digit', hour12: false });
const cbiSumar = (f, n) => new Date(Date.parse(f + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const cbiPlata = n => '$' + Math.round(n || 0).toLocaleString('es-AR');
const cbiMin = h => { const m = /^(\d\d):(\d\d)$/.exec(h || ''); return m ? +m[1] * 60 + +m[2] : null; };
const cbiChofer = id => cbiChoferes.find(c => c.id === id);
function cbiFechaTexto(f) {
  const d = new Date(f + 'T12:00:00Z');
  const dia = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'][d.getUTCDay()];
  return `${dia} ${d.getUTCDate()}/${d.getUTCMonth() + 1}`;
}
// Llegó al depósito más tarde de lo estimado (con tolerancia)
const cbiTarde = c => {
  const h = cbiMin(c.llegada_prog), l = cbiMin(c.llegada);
  return c.estado === 'hecha' && h !== null && l !== null && l - h > CBI_TOLERANCIA_MIN;
};
const cbiMedible = c => c.estado === 'hecha' && cbiMin(c.llegada_prog) !== null && cbiMin(c.llegada) !== null;

// ── ENTRAR ──
const cbiPuede = () => esPlanet() && sesion.role === 'admin';
function mostrarBotonColectasBis() {
  $('colectas-bis-btn').hidden = !cbiPuede();
  if (!cbiPuede() && $('planet-colectas-bis').classList.contains('active')) irA('planet-consultas');
}

async function cargarColectasBis() {
  if (!cbiFecha) cbiFecha = cbiHoy();
  cbiVista(cbiVistaActual);
  await cbiCargarDatos();
  if (cbiVistaActual === 'dia') cbiCargarDia();
  clearInterval(cbiTimer);
  cbiTimer = setInterval(() => {
    const visible = !document.hidden && $('planet-colectas-bis').classList.contains('active');
    if (visible && cbiVistaActual === 'dia' && !$('modal-col').classList.contains('active') && !estaOcupado()) {
      if (cbiFecha === cbiHoy() && Date.now() - cbiLdSync > CBI_LD_CADA_MS) cbiTraerLightdata(true);
      else cbiCargarDia(true);
    }
  }, CBI_REFRESCO_MS);
}

async function cbiCargarDatos() {
  const res = await api({ action: 'cbis_datos' });
  if (!res.ok) { toast('Error: ' + (res.error || 'No se pudieron cargar los clientes de colecta')); return; }
  cbiChoferes = res.choferes; cbiPuntos = res.puntos; cbiTarifas = res.tarifas; cbiAccesos = res.accesos || {};
  cbiFichas = (res.clientes || []).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  window.CBI_DEPOSITO = res.deposito || '';
  if (cbiVistaActual === 'clientes') cbiPintarPuntos();
  if (cbiVistaActual === 'choferes') cbiPintarChoferes();
}

function cbiVista(v) {
  cbiVistaActual = v;
  document.querySelectorAll('#planet-colectas-bis .col-tab').forEach(b => b.classList.toggle('on', b.dataset.v === v));
  document.querySelectorAll('#planet-colectas-bis .col-vista').forEach(s => s.classList.toggle('on', s.id === 'cbi-v-' + v));
  if (v === 'dia' && cbiFecha) cbiCargarDia();
  if (v === 'clientes') cbiPintarPuntos();
  if (v === 'choferes') cbiPintarChoferes();
  if (v === 'rutas') cbiCargarRutas();
  if (v === 'deposito') cbiAbrirDeposito(); else if (typeof cbiCerrarDeposito === 'function') cbiCerrarDeposito();
  if (v === 'resumen') { if (!$('cbi-res-desde').value) cbiAtajoResumen('semana'); else cbiCargarResumen(); }
  clearInterval(cbiMapaTimer);
  if (v === 'mapa') { cbiCargarMapa(); cbiMapaTimer = setInterval(() => { if (!document.hidden && cbiVistaActual === 'mapa') cbiCargarMapa(); }, 2 * 60000); }
}

// ── EL DÍA ──
function cbiIrADia(f) { if (!f) return; cbiFecha = f; cbiCargarDia(); }
function cbiMoverDia(n) {
  let f = cbiSumar(cbiFecha, n);
  if (new Date(f + 'T12:00:00Z').getUTCDay() === 0) f = cbiSumar(f, n);   // los domingos no hay colectas
  cbiIrADia(f);
}

async function cbiCargarDia(callado) {
  const fecha = cbiFecha;
  $('cbi-fecha').value = fecha;
  $('cbi-fecha-txt').textContent = cbiFechaTexto(fecha) + (fecha === cbiHoy() ? ' · hoy' : '');
  if (!callado) $('cbi-lista').innerHTML = esqueletoHtml(4);
  const res = await api({ action: 'cbis_dia', fecha });
  if (fecha !== cbiFecha) return;   // mientras tanto cambiaron de día
  if (!res.ok) {
    if (!callado) $('cbi-lista').innerHTML = `<div class="empty-state"><p>${esc(res.error || 'No se pudo cargar el día')}</p></div>`;
    return;
  }
  cbiDia = res.colectas;
  cbiLdSync = res.ld_sync || 0;
  $('cbi-ld-hora').textContent = cbiLdSync ? new Date(cbiLdSync).toLocaleTimeString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', minute: '2-digit', hour12: false }) : '';
  cbiPintarDia();
  // Al abrir hoy (o un día pasado que nunca se completó), se trae solo de Lightdata
  if (!callado && !cbiLdTrayendo && fecha <= cbiHoy() && Date.now() - cbiLdSync > CBI_LD_CADA_MS && (fecha === cbiHoy() || !cbiLdSync)) cbiTraerLightdata(true);
}

// Completa Retiró, paquetes, En planta y chofer desde el Informe de Colecta de
// Lightdata. El servidor lo hace de a pasos; acá se piden hasta que termina.
async function cbiTraerLightdata(callado) {
  if (cbiLdTrayendo) return;
  const fecha = cbiFecha;
  if (fecha > cbiHoy()) { if (!callado) toast('Lightdata todavía no tiene colectas de ese día'); return; }
  cbiLdTrayendo = true;
  const btn = $('cbi-ld-btn');
  btn.disabled = true; btn.classList.add('girando');
  let p = { action: 'cbis_lightdata', fecha }, res, sinVincular = [], cambios = 0, nuevas = 0;
  try {
    for (let i = 0; i < 30; i++) {
      res = await api(p);
      if (!res.ok) break;
      if (res.sinVincular) sinVincular = res.sinVincular;
      if (res.sinPunto && res.sinPunto.length) toast('Falta el punto de colecta de ' + res.sinPunto.join(', '), { desc: 'Cargalo en Comercial → Clientes con ese nombre para sumarle lo que se le llevó.' });
      cambios += res.actualizadas || 0; nuevas += res.nuevas || 0;
      if (res.listo) break;
      p = { action: 'cbis_lightdata', fecha, paso: res.paso, desde: res.desde };
    }
  } finally {
    cbiLdTrayendo = false;
    btn.disabled = false; btn.classList.remove('girando');
  }
  if (fecha !== cbiFecha) return;
  if (!res.ok) { if (!callado) toast('Error: ' + (res.error || 'No se pudo leer Lightdata')); return; }
  cbiPintarAvisoLd(sinVincular);
  if (!callado || cambios) toast(cambios ? `✓ Lightdata: ${cambios} colecta${cambios === 1 ? '' : 's'} actualizada${cambios === 1 ? '' : 's'}` : '✓ Lightdata: sin novedades',
    nuevas ? { desc: `${nuevas} no estaba${nuevas === 1 ? '' : 'n'} en la lista y se agregó.` } : undefined);
  cbiCargarDia(true);
  if (fecha === cbiHoy()) cbiRepasarAyer();
}

// Lo que se retiró tarde puede llegar al depósito cuando ya nadie tiene Colectas
// abierta: una vez por día, al leer Lightdata de hoy, se repasa la llegada de ayer.
let cbiAyerRepasado = '';
async function cbiRepasarAyer() {
  const hoy = cbiHoy();
  if (cbiAyerRepasado === hoy) return;
  cbiAyerRepasado = hoy;
  const ayer = new Date(Date.parse(hoy + 'T12:00:00Z') - 864e5).toISOString().slice(0, 10);
  let p = { action: 'cbis_lightdata', fecha: ayer, paso: 'planta', desde: 0 };
  for (let i = 0; i < 10; i++) {
    const res = await api(p);
    if (!res.ok) { cbiAyerRepasado = ''; return; }   // se reintenta en la próxima lectura
    if (res.listo) return;
    p = { action: 'cbis_lightdata', fecha: ayer, paso: 'planta', desde: res.desde };
  }
}

// Clientes que tuvieron colecta en Lightdata pero no están en Colectas
function cbiPintarAvisoLd(sinVincular) {
  $('cbi-ld-aviso').innerHTML = !sinVincular.length ? '' : `<div class="col-ld-aviso">
    <b>En Lightdata hubo colecta de ${sinVincular.length} cliente${sinVincular.length === 1 ? '' : 's'} que no ${sinVincular.length === 1 ? 'está' : 'están'} en Colectas:</b>
    <div class="col-ld-lista">${sinVincular.map(n => {
      const nombre = n.replace(/ \(\d+\)$/, '');
      return `<label class="col-ld-item"><span>${esc(n)}</span>
        <select onchange="cbiVincularLd(${jsArg(nombre)}, this)"><option value="">es…</option>
          <option value="+">➕ Cliente nuevo</option>${cbiClientesUnicos().map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}</select></label>`;
    }).join('')}</div>
    <div class="field-hint">Elegí a qué cliente de Colectas corresponde cada uno. Queda guardado ("Nombre en Lightdata" de su ficha) y no se vuelve a preguntar.</div></div>`;
}
const cbiClientesUnicos = () => [...new Set(cbiPuntos.filter(p => p.activo).map(p => p.cliente))].sort((a, b) => a.localeCompare(b, 'es'));

// "Es tal cliente": se guarda el nombre de Lightdata en todos sus puntos y se vuelve a traer
async function cbiVincularLd(nombreLd, sel) {
  const cliente = sel.value;
  if (!cliente) return;
  if (cliente === '+') { sel.value = ''; return cbiAltaDesdeLd(nombreLd); }
  sel.disabled = true;
  for (const p of cbiPuntos.filter(x => x.cliente === cliente)) {
    const nombres = [...cbiNombresLd(p).filter(n => normalizar(n) !== normalizar(nombreLd)), nombreLd];
    const res = await api({ action: 'cbis_punto', id: p.id, lightdata_nombre: nombres.join(', ') });
    if (!res.ok) { sel.disabled = false; return toast('Error: ' + (res.error || 'No se pudo guardar')); }
  }
  toast(`✓ "${nombreLd}" quedó vinculado a ${cliente}`);
  await cbiCargarDatos();
  cbiTraerLightdata();
}
// Saca el nombre de Lightdata de un cliente (si se vinculó con el que no era)
// Nombres de Lightdata de un cliente de colecta (varios, separados por coma)
const cbiNombresLd = p => String(p.lightdata_nombre || '').split(',').map(n => n.trim()).filter(Boolean);

async function cbiDesvincularLd(id, nombre, btn) {
  const p = cbiPuntos.find(x => x.id === id);
  if (!confirm(`¿Desvincular "${nombre}" de ${p.cliente}?\n\nLightdata deja de cargarle esos paquetes. Las colectas que ya se cargaron mal, quitalas desde el día (⋯ → Quitar del día).`)) return;
  btn.disabled = true;
  const res = await api({ action: 'cbis_punto', id: p.id, lightdata_nombre: cbiNombresLd(p).filter(n => n !== nombre).join(', ') });
  if (!res.ok) { btn.disabled = false; return toast('Error: ' + (res.error || 'No se pudo guardar')); }
  toast(`✓ "${nombre}" ya no está vinculado a ${p.cliente}`);
  await cbiCargarDatos();
}
// Un cliente nuevo se da de alta en Comercial, con el nombre que trae Lightdata
const cbiAltaDesdeLd = nombre => cbiAbrirFicha(0, nombre);

function cbiPintarDia() {
  const tot = cbiDia.length;
  const hechas = cbiDia.filter(c => c.estado === 'hecha').length;
  const no = cbiDia.filter(c => c.estado === 'no').length;
  const enCamino = cbiDia.filter(c => c.estado === 'retirada').length;
  const pend = tot - hechas - no - enCamino;
  const costo = cbiDia.filter(c => c.estado === 'hecha' || c.estado === 'retirada').reduce((a, c) => a + (c.costo || 0), 0);
  // Los conteos ya están en los filtros: acá queda solo lo que no se ve en otro lado
  const paquetes = cbiDia.reduce((a, c) => a + (c.paquetes || 0), 0);
  $('cbi-totales').innerHTML = `<b>${paquetes.toLocaleString('es-AR')}</b> paquetes · <b>${cbiPlata(costo)}</b> costo del día`;

  const sinConf = cbiDia.filter(c => c.estado === 'pendiente' && !c.confirmacion).length;
  const rechazadas = cbiDia.filter(c => c.confirmacion === 'rechazada').length;
  $('cbi-filtros').innerHTML = [['todas', 'Todas', tot], ['pendiente', 'Por retirar', pend], ['retirada', 'En camino', enCamino], ['hecha', 'En el depósito', hechas], ['no', 'No se hicieron', no], ['sinconf', 'Sin confirmar', sinConf], ['rechazada', 'Rechazadas', rechazadas]]
    .map(([k, t, n]) => `<button class="client-chip${cbiFiltro === k ? ' active' : ''}" onclick="cbiFiltro='${k}'; cbiPintarDia()">${t} <span class="col-chip-n">${n}</span></button>`).join('');

  const q = normalizar($('cbi-busca-dia').value);
  const enFiltro = c => cbiFiltro === 'todas' || (cbiFiltro === 'sinconf' ? c.estado === 'pendiente' && !c.confirmacion
    : cbiFiltro === 'rechazada' ? c.confirmacion === 'rechazada' : c.estado === cbiFiltro);
  const lista = cbiDia.filter(c => enFiltro(c)
    && (!q || normalizar([c.cliente, ...cbiFichasDe(c.punto_id).map(f => f.nombre), c.direccion, c.localidad, c.chofer, c.ld_chofer].join(' ')).includes(q)));
  if (!tot) {
    const pasado = cbiFecha < cbiHoy();
    $('cbi-lista').innerHTML = `<div class="empty-state"><p>${pasado ? 'No hay colectas cargadas ese día.' : 'No hay clientes que colecten este día.'}</p>
      <p class="field-hint">Con "+ Agregar colecta" cargás una a mano. Los días fijos de cada cliente se marcan en "Clientes".</p></div>`;
    return;
  }
  if (!lista.length) { $('cbi-lista').innerHTML = `<div class="empty-state"><p>${q ? 'Nada con esa búsqueda.' : 'Nada en este filtro.'}</p></div>`; return; }
  $('cbi-lista').innerHTML = cbiEntraTabla.matches ? cbiTablaDia(lista) : lista.map(cbiFilaHtml).join('');
}
// En pantallas angostas la tabla no entra: ahí quedan las tarjetas
const cbiEntraTabla = matchMedia('(min-width: 1180px)');
cbiEntraTabla.addEventListener('change', () => { if (cbiDia.length) cbiPintarDia(); });

// ── EL DÍA EN TABLA: una colecta por renglón ──
function cbiTablaDia(lista) {
  return `<div class="cbi-dia-caja"><table class="cbi-dia">
    <thead><tr><th class="prog" title="A qué hora hay que pasar por el cliente">Programada</th><th class="ret" title="A qué hora se retiró de verdad">Retiró</th><th>Cliente</th><th class="dir">Dirección</th><th class="lleg" title="A qué hora se espera que llegue al depósito">Llega aprox.</th><th class="h">Corte</th><th class="km">Km</th><th class="costo">Costo</th>
      <th class="conf">Confirmación</th><th class="chofer">Chofer</th><th class="paq">Paq.</th><th class="est">Estado</th><th class="mas"></th></tr></thead>
    <tbody>${lista.map(cbiRenglonHtml).join('')}</tbody></table></div>`;
}

function cbiRenglonHtml(c) {
  const cls = c.estado === 'hecha' ? (cbiTarde(c) ? 'hecha tarde' : 'hecha') : c.estado === 'no' ? 'no' : c.estado === 'retirada' ? 'camino' : '';
  const suyas = cbiFichasDe(c.punto_id);
  const contacto = suyas.length === 1 ? cbiContactoHtml(suyas[0], true) : '';
  const donde = c.direccion + (c.localidad ? ' · ' + c.localidad : '');
  let estado;
  if (c.estado === 'hecha') estado = `<button class="btn-chico col-hecho" onclick="cbiEditar(${c.id})" title="${cbiTarde(c) ? 'Llegó tarde · ' : ''}Corregir">✓ En depósito ${esc(c.llegada)}</button>`;
  else if (c.estado === 'no') estado = `<button class="btn-chico peligro" onclick="cbiEditar(${c.id})" title="Corregir">✗ ${esc(c.motivo)}</button>`;
  else if (c.estado === 'retirada') estado = `<button class="btn-chico col-llego" onclick="cbiEnBase(${c.id}, this)">Llegó al depósito</button>`;
  else estado = `<button class="btn-chico col-retiro" onclick="cbiRetiro(${c.id}, this)">Retiró</button><select class="col-motivo" onchange="cbiNoSeHizo(${c.id}, this)" aria-label="No se hizo">
      <option value="">No se hizo</option>${CBI_MOTIVOS.map(m => `<option>${m}</option>`).join('')}</select>`;
  // Lo que hay que ver sí o sí va debajo del cliente; el resto, en ⋯
  const alertas = [
    c.problema && `⚠ El chofer avisó: ${c.problema}`,
    c.confirmacion === 'rechazada' && `✗ Rechazada${String(c.conf_por || '').startsWith('chofer:') ? ' por el chofer' : ''}: ${c.conf_motivo}`,
  ].filter(Boolean);
  const otro = c.ld_chofer && c.ld_chofer !== c.chofer ? `<small class="cbi-otro" title="Según Lightdata, retiró ${esc(c.ld_chofer)}">retiró ${esc(c.ld_chofer)}</small>` : '';
  return `<tr class="cbi-renglon ${cls}" data-id="${c.id}">
    <td class="prog"><b>${esc(c.horario || '—')}</b></td>
    <td class="ret"${Number(c.auto) === 1 ? ' title="Dato de Lightdata"' : ''}>${c.retiro ? esc(c.retiro) + cbiTramo(c) : '—'}</td>
    <td class="cli"><div class="cbi-nombre"><b title="${esc(c.cliente)}">${esc(c.cliente)}</b>${suyas.length > 1 ? `<span class="col-tag" title="Se retira de: ${esc(suyas.map(f => f.nombre).join(', '))}">${suyas.length} clientes</span>` : ''}${contacto}</div><div class="cbi-donde" title="${esc(donde)}">${esc(donde)}</div>
      ${alertas.map(a => `<div class="col-problema" title="${esc(a)}">${esc(a)}</div>`).join('')}</td>
    <td class="corta dir" title="${esc(donde)}">${esc(donde)}</td>
    <td class="lleg">${esc(c.llegada_prog || '—')}</td>
    <td class="h">${esc(cbiCorte(c) || '—')}</td>
    <td class="km">${c.km != null ? esc(c.km) : '—'}</td>
    <td class="costo">${c.costo ? cbiPlata(c.costo) : '—'}</td>
    <td class="conf">${cbiConfHtml(c)}</td>
    <td class="chofer">${cbiElegirChoferHtml(c)}${otro}</td>
    <td class="paq"><input class="col-paq" type="number" min="0" inputmode="numeric" value="${c.paquetes ?? ''}" onchange="cbiGuardar(${c.id}, { paquetes: this.value })" aria-label="Paquetes"></td>
    <td class="est"><div>${estado}</div></td>
    <td class="mas"><button class="icon-btn col-mas" onclick="cbiEditar(${c.id})" title="Ver todo y editar" aria-label="Editar">⋯</button></td>
  </tr>`;
}

// Lo que no entra en el renglón se ve al abrir la colecta (⋯)
function cbiDetalleHtml(c) {
  const lineas = [
    c.vehiculo && esc(CBI_VEHICULOS[c.vehiculo] || c.vehiculo) + (c.km != null ? ` · ${esc(c.km)} km` : ''),
    c.ld_detalle && '📦 ' + esc(c.ld_detalle),
    Number(c.auto) === 1 && '⚡ Retiró, paquetes y llegada vienen de Lightdata',
    c.visto_en && '👁 El chofer la vio en su celular',
  ].filter(Boolean);
  return cbiDeLaFichaHtml(c) + lineas.map(l => `<div class="col-dir">${l}</div>`).join('');
}

// "→ 13:52 (12 min)": del primer al último paquete colectado (Lightdata)
function cbiTramo(c) {
  const a = cbiMin(c.retiro), b = cbiMin(c.ultimo_paq);
  if (a == null || b == null || b <= a) return '';
  return ` → ${esc(c.ultimo_paq)} <small>(${b - a} min)</small>`;
}

// Confirmación: sin confirmar / confirmada / rechazada (la oficina o el chofer)
function cbiConfHtml(c) {
  if (c.estado === 'no') return '';
  const quien = String(c.conf_por || '').startsWith('chofer:') ? 'el chofer' : '';
  const titulo = c.confirmacion === 'rechazada' ? `Rechazada${quien ? ' por ' + quien : ''}: ${c.conf_motivo}` : c.confirmacion === 'confirmada' ? `Confirmada${quien ? ' por ' + quien : ''}` : 'Sin confirmar';
  return `<select class="col-conf ${esc(c.confirmacion || 'sin')}" onchange="cbiConfirmar(${c.id}, this)" title="${esc(titulo)}" aria-label="Confirmación">
    <option value=""${!c.confirmacion ? ' selected' : ''}>Sin confirmar</option>
    <option value="confirmada"${c.confirmacion === 'confirmada' ? ' selected' : ''}>✓ Confirmada</option>
    <option value="rechazada"${c.confirmacion === 'rechazada' ? ' selected' : ''}>✗ Rechazada</option></select>`;
}
async function cbiConfirmar(id, sel) {
  const que = sel.value;
  let motivo = '';
  if (que === 'rechazada') {
    motivo = (prompt('¿Por qué se rechaza? (ej: el cliente no tiene paquetes)') || '').trim();
    if (!motivo) { cbiPintarDia(); return; }
  }
  const res = await api({ action: 'cbis_confirmar', id, que, motivo });
  if (!res.ok) { toast('Error: ' + (res.error || 'No se pudo guardar')); cbiPintarDia(); return; }
  const i = cbiDia.findIndex(x => x.id === id);
  if (i >= 0) cbiDia[i] = res.colecta;
  cbiPintarDia();
}

function cbiFilaHtml(c) {
  const cls = c.estado === 'hecha' ? (cbiTarde(c) ? 'hecha tarde' : 'hecha') : c.estado === 'no' ? 'no' : c.estado === 'retirada' ? 'camino' : '';
  const veh = c.vehiculo ? `<span class="col-tag ${esc(c.vehiculo)}">${esc(CBI_VEHICULOS[c.vehiculo] || c.vehiculo)}</span>` : '';
  let accion;
  const retiro = c.retiro ? `<span class="col-hito">Retiró ${esc(c.retiro)}${cbiTramo(c)}</span>` : '';
  if (c.estado === 'hecha') accion = `${retiro}<button class="btn-chico col-hecho" onclick="cbiEditar(${c.id})" title="Corregir">✓ En depósito ${esc(c.llegada)}</button>`;
  else if (c.estado === 'no') accion = `<button class="btn-chico peligro" onclick="cbiEditar(${c.id})" title="Corregir">✗ ${esc(c.motivo)}</button>`;
  else if (c.estado === 'retirada') accion = `${retiro}<button class="btn-chico col-llego" onclick="cbiEnBase(${c.id}, this)">Llegó al depósito</button>`;
  else accion = `<button class="btn-chico col-retiro" onclick="cbiRetiro(${c.id}, this)">Retiró</button>
      <select class="col-motivo" onchange="cbiNoSeHizo(${c.id}, this)" aria-label="No se hizo">
        <option value="">No se hizo…</option>${CBI_MOTIVOS.map(m => `<option>${m}</option>`).join('')}</select>`;
  return `<div class="col-fila ${cls}${c.confirmacion === 'rechazada' ? ' rechazada' : ''}" data-id="${c.id}">
    <div class="col-hora">${esc(c.horario || '—')}<small>${c.llegada_prog ? 'depósito ' + esc(c.llegada_prog) : ''}</small><small>${cbiCorte(c) ? 'corte ' + esc(cbiCorte(c)) : 'sin corte'}</small></div>
    <div class="col-cli">
      <div><b>${esc(c.cliente)}</b> ${veh}</div>
      <div class="col-dir">${esc(c.direccion)}${c.localidad ? ' · ' + esc(c.localidad) : ''}</div>
      ${cbiDeLaFichaHtml(c)}
      ${c.ld_detalle ? `<div class="col-detalle">📦 ${esc(c.ld_detalle)}</div>` : ''}
      ${c.problema ? `<div class="col-problema">⚠ El chofer avisó: ${esc(c.problema)}</div>` : ''}
      ${c.confirmacion === 'rechazada' ? `<div class="col-problema">✗ Rechazada${String(c.conf_por || '').startsWith('chofer:') ? ' por el chofer' : ''}: ${esc(c.conf_motivo)}</div>` : ''}
      <div class="col-meta">${c.km != null ? esc(c.km) + ' km · ' : ''}${c.costo ? cbiPlata(c.costo) : 'sin costo'}${c.obs ? ' · ' + esc(c.obs) : ''}${c.visto_en ? ` · <span class="col-visto" title="El chofer la vio en su celular">👁 ${new Date(c.visto_en).toLocaleTimeString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', minute: '2-digit', hour12: false })}</span>` : ''}${Number(c.auto) === 1 ? ' · <span class="col-auto" title="Retiró, paquetes y llegada vienen de Lightdata">⚡ Lightdata</span>' : ''}${c.ld_chofer && c.ld_chofer !== c.chofer ? ` · <span class="col-auto" title="Según Lightdata">retiró ${esc(c.ld_chofer)}</span>` : ''}</div>
    </div>
    <div class="col-acc">
      ${cbiConfHtml(c)}
      ${cbiElegirChoferHtml(c)}
      <input class="col-paq" type="number" min="0" inputmode="numeric" placeholder="paq." value="${c.paquetes ?? ''}"
             onchange="cbiGuardar(${c.id}, { paquetes: this.value })" aria-label="Paquetes">
      ${accion}
      <button class="icon-btn col-mas" onclick="cbiEditar(${c.id})" title="Editar" aria-label="Editar">⋯</button>
    </div>
  </div>`;
}

// Guarda un cambio y redibuja con lo que devolvió el servidor
async function cbiGuardar(id, cambios, btn) {
  const listo = btn ? ocupado(btn, '…') : () => {};
  const res = await api(Object.assign({ action: 'cbis_guardar', id }, cambios));
  listo();
  if (!res.ok) { toast('Error: ' + (res.error || 'No se pudo guardar')); cbiPintarDia(); return false; }
  const i = cbiDia.findIndex(c => c.id === id);
  if (i >= 0) cbiDia[i] = res.colecta;
  cbiPintarDia();
  return true;
}

function cbiRetiro(id, btn) { cbiGuardar(id, { estado: 'retirada', retiro: cbiHoraAhora() }, btn); }
function cbiEnBase(id, btn) { cbiGuardar(id, { estado: 'hecha', llegada: cbiHoraAhora() }, btn); }
function cbiNoSeHizo(id, sel) { if (sel.value) cbiGuardar(id, { estado: 'no', motivo: sel.value }); }

// ── VENTANA: editar una colecta ──
function cbiEditar(id) {
  const c = cbiDia.find(x => x.id === id);
  if (!c) return;
  $('modal-col-titulo').textContent = c.cliente;
  $('modal-col-cuerpo').innerHTML = `
    <p class="field-hint" style="margin:-4px 0 12px">${esc(c.direccion)}${c.localidad ? ' · ' + esc(c.localidad) : ''}</p>
    <div class="cbi-detalle">${cbiDetalleHtml(c)}</div>
    <div class="col-form">
      <div class="field"><label>Estado</label>
        <select id="ce-estado" onchange="cbiEstadoEdicion(this.value)">
          ${[['pendiente', 'Por retirar'], ['retirada', 'Retirada, en camino'], ['hecha', 'En el depósito'], ['no', 'No se hizo']].map(([v, t]) => `<option value="${v}"${c.estado === v ? ' selected' : ''}>${t}</option>`).join('')}
        </select></div>
      <div class="field" id="ce-retiro-wrap"${c.estado === 'retirada' || c.estado === 'hecha' ? '' : ' hidden'}><label>Retiró en el cliente</label><input type="time" id="ce-retiro" value="${esc(c.retiro)}"></div>
      <div class="field" id="ce-llegada-wrap"${c.estado === 'hecha' ? '' : ' hidden'}><label>Llegó al depósito</label><input type="time" id="ce-llegada" value="${esc(c.llegada)}"></div>
      <div class="field" id="ce-motivo-wrap"${c.estado === 'no' ? '' : ' hidden'}><label>Motivo</label>
        <select id="ce-motivo">${CBI_MOTIVOS.map(m => `<option${c.motivo === m ? ' selected' : ''}>${m}</option>`).join('')}</select></div>
      <div class="field"><label>Horario de colecta</label><input type="time" id="ce-horario" value="${esc(c.horario)}"></div>
      <div class="field"><label>Llegada estimada al depósito</label><input type="time" id="ce-llegada-prog" value="${esc(c.llegada_prog)}"></div>
      <div class="field"><label>Chofer</label>${cbiCampoChofer('ce-chofer', c.chofer_id, c.punto_id)}</div>
      <div class="field"><label>Paquetes</label><input type="number" min="0" id="ce-paq" value="${c.paquetes ?? ''}"></div>
      <div class="field"><label>Costo <span class="field-hint">(se calcula solo; si lo cambiás queda fijo)</span></label><input type="number" min="0" step="500" id="ce-costo" value="${c.costo || 0}"></div>
      <div class="field col-ancho"><label>Observación</label><input type="text" id="ce-obs" maxlength="300" value="${esc(c.obs)}"></div>
    </div>
    <div class="form-actions col-acciones-modal">
      ${c.estado === 'pendiente' || c.estado === 'no' || Number(c.auto) === 1 ? `<button class="btn-chico peligro" onclick="cbiQuitar(${c.id}, this)">Quitar del día</button>` : ''}
      <span class="col-espacio"></span>
      <button class="btn-chico" onclick="cerrarModal('modal-col')">Cancelar</button>
      <button class="btn-chico primario" onclick="cbiGuardarEdicion(${c.id}, this)">Guardar</button>
    </div>`;
  abrirModal('modal-col');
}

function cbiEstadoEdicion(v) {
  $('ce-motivo-wrap').hidden = v !== 'no';
  $('ce-retiro-wrap').hidden = v !== 'retirada' && v !== 'hecha';
  $('ce-llegada-wrap').hidden = v !== 'hecha';
}

async function cbiGuardarEdicion(id, btn) {
  const c = cbiDia.find(x => x.id === id);
  const estado = $('ce-estado').value;
  const cambios = {
    estado, horario: $('ce-horario').value, llegada_prog: $('ce-llegada-prog').value, chofer_id: $('ce-chofer').value,
    paquetes: $('ce-paq').value, obs: $('ce-obs').value.trim(),
    motivo: estado === 'no' ? $('ce-motivo').value : '',
    retiro: estado === 'retirada' || estado === 'hecha' ? $('ce-retiro').value : '',
    llegada: estado === 'hecha' ? ($('ce-llegada').value || cbiHoraAhora()) : '',
  };
  if (String(c.chofer_id || '') === cambios.chofer_id) delete cambios.chofer_id;
  if (Number($('ce-costo').value) !== (c.costo || 0)) cambios.costo = $('ce-costo').value;
  if (await cbiGuardar(id, cambios, btn)) cerrarModal('modal-col');
}

async function cbiQuitar(id, btn) {
  const c = cbiDia.find(x => x.id === id);
  const aviso = Number(c.auto) === 1
    ? `¿Quitar la colecta de ${c.cliente} de este día?\n\nLa cargó Lightdata: no se vuelve a cargar hoy. Si se cargó acá porque el cliente está mal vinculado, sacale el nombre de Lightdata en "Clientes" (la ✕ al lado del nombre).`
    : `¿Quitar la colecta de ${c.cliente} de este día?`;
  if (!confirm(aviso)) return;
  const listo = ocupado(btn, 'Quitando...');
  const res = await api({ action: 'cbis_quitar', id });
  listo();
  if (!res.ok) return toast('Error: ' + (res.error || 'No se pudo quitar'));
  cerrarModal('modal-col');
  cbiDia = cbiDia.filter(x => x.id !== id);
  cbiPintarDia();
}

// ── VENTANA: agregar una colecta al día ──
function cbiAbrirAgregar() {
  cbiElegido = null;
  $('modal-col-titulo').textContent = 'Agregar colecta · ' + cbiFechaTexto(cbiFecha);
  $('modal-col-cuerpo').innerHTML = `
    <div class="field"><label>Cliente</label>
      <input type="search" id="ca-busca" autocomplete="off" placeholder="Escribí el nombre, la dirección o la localidad…" oninput="cbiSugerir(this.value)"></div>
    <div class="col-sug" id="ca-sug"></div>
    <div class="col-form">
      <div class="field"><label>Chofer</label>${cbiCampoChofer('ca-chofer', null, 0)}</div>
      <div class="field"><label>Horario</label><input type="time" id="ca-horario"></div>
    </div>
    <p class="field-hint">¿No está en la lista? Primero cargalo en Comercial → Clientes.</p>
    <div class="form-actions">
      <button class="btn-chico" onclick="cerrarModal('modal-col')">Cancelar</button>
      <button class="btn-chico primario" onclick="cbiAgregar(this)">Agregar</button>
    </div>`;
  abrirModal('modal-col');
  cbiSugerir('');
  setTimeout(() => $('ca-busca').focus(), 250);
}

function cbiSugerir(q) {
  q = normalizar(q);
  const lista = cbiPuntos.filter(p => p.activo && (!q || normalizar(p.cliente + ' ' + cbiFichasDe(p.id).map(f => f.nombre).join(' ') + ' ' + p.direccion + ' ' + p.localidad).includes(q))).slice(0, 8);
  $('ca-sug').innerHTML = lista.map(p => `<button type="button" onclick="cbiElegir(${p.id})"><b>${esc(p.cliente)}</b><small>${esc(p.direccion)}${p.localidad ? ' · ' + esc(p.localidad) : ''}</small></button>`).join('')
    || '<div class="field-hint" style="padding:8px">No hay clientes con ese nombre.</div>';
}

function cbiElegir(id) {
  cbiElegido = cbiPuntos.find(p => p.id === id);
  $('ca-busca').value = cbiElegido.cliente + ' · ' + cbiElegido.direccion;
  $('ca-sug').innerHTML = '';
  cbiPonerChofer('ca-chofer', cbiElegido.chofer_id);
  $('ca-horario').value = cbiElegido.horario || '';
}

async function cbiAgregar(btn) {
  if (!cbiElegido) return toast('Elegí un cliente de la lista');
  const listo = ocupado(btn, 'Agregando...');
  const res = await api({ action: 'cbis_agregar', fecha: cbiFecha, punto_id: cbiElegido.id, chofer_id: $('ca-chofer').value, horario: $('ca-horario').value });
  listo();
  if (!res.ok) return toast('Error: ' + (res.error || 'No se pudo agregar'));
  cerrarModal('modal-col');
  toast('✓ Colecta agregada');
  cbiCargarDia(true);
}

// ── CLIENTES (de la ficha de Comercial) ──
const cbiColectan = () => cbiFichas.filter(f => f.estado === 'activo' && f.llegada === 'colecta');
// Clientes activos a los que se les colecta en ese lugar (pueden compartirlo)
const cbiFichasDe = puntoId => cbiColectan().filter(f => f.puntos.includes(puntoId));

// El corte vale el de la ficha. El guardado en la colecta queda para los días
// pasados y para los lugares que todavía no están en ninguna ficha.
function cbiCorte(c) {
  const suyas = c.fecha && c.fecha < cbiHoy() ? [] : cbiFichasDe(c.punto_id);
  if (!suyas.length) return c.corte || '';
  return [...new Set(suyas.map(f => f.corte).filter(Boolean))].join(' / ');
}

// A quién llamar por la colecta: el contacto de Colectas, si no el General, si no el primero
function cbiContacto(f) {
  const con = f.contactos.filter(x => x.telefono);
  return con.find(x => x.para === 'Colectas') || con.find(x => x.para === 'General') || con[0];
}
// corto: solo el ☎, para el renglón de la tabla
function cbiContactoHtml(f, corto) {
  const x = cbiContacto(f);
  if (!x) return '';
  let n = x.telefono.replace(/\D/g, '').replace(/^0/, '');
  if (n.length === 10) n = '549' + n;     // 11 1234 5678 → con código de país
  if (corto) return `<a class="cbi-tel" href="https://wa.me/${n}" target="_blank" rel="noopener" title="WhatsApp de ${esc(x.nombre || 'contacto')}: ${esc(x.telefono)}" aria-label="WhatsApp de ${esc(x.nombre || 'contacto')}">☎</a>`;
  return `${esc(x.nombre || 'Contacto')} · <a href="https://wa.me/${n}" target="_blank" rel="noopener" title="Abrir WhatsApp">${esc(x.telefono)}</a>`;
}
// En la fila del día: a quién llamar y, si el lugar es compartido, de quiénes se retira
function cbiDeLaFichaHtml(c) {
  const suyas = cbiFichasDe(c.punto_id);
  if (suyas.length > 1) return `<div class="col-dir">Se retira de: ${suyas.map(f => esc(f.nombre)).join(', ')}</div>`;
  const contacto = suyas.length ? cbiContactoHtml(suyas[0]) : '';
  return contacto ? `<div class="col-dir">☎ ${contacto}</div>` : '';
}

const cbiSinDireccion = p => /^(completar|a confirmar|x|-)?$/i.test(String(p.direccion || '').trim());   // cargado a medias
function cbiFaltaLugar(p) {
  const f = [];
  if (!p.activo) f.push('lugar dado de baja');
  if (cbiSinDireccion(p)) f.push('dirección');
  if (!p.dias) f.push('días');
  if (!p.horario) f.push('horario');
  const ch = cbiChofer(p.chofer_id);
  if (!ch || !ch.activo) f.push('chofer');
  return f;
}

// Abre la ficha en Comercial (id 0: una nueva, ya con ese nombre y con colecta)
async function cbiAbrirFicha(id, nombre) {
  irA('planet-clientes');
  if (comActual) return;                  // había una ficha con cambios sin guardar y eligió quedarse
  await cargarClientes();
  comAbrir(id);
  if (id) return;
  $('cf-nombre').value = nombre || '';
  $('cf-llegada').value = 'colecta';
  comPintarLugares();
}

function cbiPintarPuntos() {
  const q = normalizar($('cbi-busca-punto').value);
  const soloFalta = $('cbi-con-falta').checked;
  const colectan = cbiColectan();
  // Una fila por lugar; el cliente que todavía no tiene ninguno también va
  const filas = [
    ...colectan.filter(f => !cbiPuntos.some(p => f.puntos.includes(p.id))).map(f => ({ fichas: [f], falta: ['lugar de colecta'] })),
    ...cbiPuntos.map(p => ({ p, fichas: cbiFichasDe(p.id) })).filter(x => x.fichas.length).map(x => ({ ...x, falta: cbiFaltaLugar(x.p) })),
  ];
  filas.forEach(x => { if (x.fichas.some(f => !cbiContacto(f))) x.falta.push('contacto'); });
  filas.sort((a, b) => a.fichas[0].nombre.localeCompare(b.fichas[0].nombre, 'es'));
  const incompletas = filas.filter(x => x.falta.length).length;
  $('cbi-puntos-resumen').textContent = `${colectan.length} cliente${colectan.length === 1 ? '' : 's'} con colecta · ${filas.filter(x => x.p).length} lugares · ${incompletas} con algo por completar`;

  const coincide = x => !q || normalizar([...x.fichas.map(f => f.nombre), ...(x.p ? [x.p.cliente, x.p.direccion, x.p.localidad, x.p.lightdata_nombre] : [])].join(' ')).includes(q);
  const lista = filas.filter(x => (!soloFalta || x.falta.length) && coincide(x));
  // Lugares que se siguen colectando pero no salen de ningún cliente con colecta en Comercial
  const sueltos = cbiPuntos.filter(p => p.activo && !cbiFichasDe(p.id).length).map(p => ({ p, fichas: [], falta: [] })).filter(coincide);

  $('cbi-puntos').innerHTML = (lista.length ? cbiTablaLugares(lista) : `<div class="empty-state"><p>${q ? 'Nada con esa búsqueda.' : soloFalta ? 'No falta nada: están todos completos.' : 'Ningún cliente figura con colecta en Comercial.'}</p></div>`)
    + (sueltos.length ? `<h3 class="col-subtitulo">Lugares sin cliente con colecta en Comercial (${sueltos.length})</h3>
      <p class="field-hint">Siguen apareciendo en los días. Si es un cliente, sumale el lugar en su ficha; las logísticas externas a las que les llevamos paquetes van acá.</p>${cbiTablaLugares(sueltos)}` : '');
}

function cbiTablaLugares(filas) {
  return `<div class="col-tabla-wrap"><table class="col-tabla">
    <thead><tr><th>Cliente</th><th>Dirección</th><th>Días</th><th class="col-ocultar">Colecta → depósito</th><th class="col-ocultar">Chofer habitual</th><th class="col-ocultar n">Costo</th><th>Falta</th><th></th></tr></thead>
    <tbody>${filas.map(({ p, fichas, falta }) => {
      const ch = p && cbiChofer(p.chofer_id);
      return `<tr${p ? ` data-punto="${p.id}"` : ''}>
        <td>${fichas.map(f => `<div class="cbi-cliente"><b>${esc(f.nombre)}</b><small>${f.corte ? 'corte ' + esc(f.corte) : 'sin corte'}${cbiContacto(f) ? ' · ' + cbiContactoHtml(f) : ''}</small></div>`).join('') || `<b>${esc(p.cliente)}</b>`}
          ${p ? cbiNombresLd(p).filter(n => !fichas.some(f => normalizar(f.nombre) === normalizar(n))).map(n => `<small class="col-ld-vinculo">⚡ Lightdata: ${esc(n)} <button class="col-ld-quitar" onclick="cbiDesvincularLd(${p.id}, ${jsArg(n)}, this)" title="Desvincular de Lightdata" aria-label="Desvincular de Lightdata">✕</button></small>`).join('') : ''}</td>
        <td>${p ? `${esc(p.direccion)}<small>${esc(p.localidad)}${p.km != null ? ` · ${esc(p.km)} km` : ''}</small>` : '—'}</td>
        <td>${p ? `<span class="col-dias">${CBI_DIAS.map(([d]) => `<span class="${p.dias.includes(d) ? 'si' : ''}">${d}</span>`).join('')}</span>` : '—'}</td>
        <td class="col-ocultar">${p ? esc(p.horario || '—') + (p.llegada ? ' → ' + esc(p.llegada) : '') : '—'}</td>
        <td class="col-ocultar">${ch ? esc(ch.nombre) : '—'}</td>
        <td class="col-ocultar n">${p && p.costo ? cbiPlata(p.costo) : '—'}</td>
        <td><div class="cbi-falta">${falta.map(x => `<span class="etiqueta admin">${esc(x)}</span>`).join('')}</div></td>
        <td><div class="cbi-botones">${p ? `<button class="btn-chico" onclick="cbiEditarPunto(${p.id})">Editar</button>` : ''}
          ${fichas.length === 1 ? `<button class="btn-chico" onclick="cbiAbrirFicha(${fichas[0].id})">Ficha</button>` : ''}</div></td>
      </tr>`;
    }).join('')}</tbody></table></div>`;
}

// Costo sugerido por el cuadro, según km y vehículo del chofer habitual
function cbiTarifa(km, vehiculo) {
  if (km == null || km === '') return null;
  const t = cbiTarifas.filter(x => x.vehiculo === vehiculo && Number(km) <= x.km_hasta).sort((a, b) => a.km_hasta - b.km_hasta)[0];
  return t ? t.monto : null;
}
function cbiSugerirCosto() {
  const ch = cbiChofer(Number($('cp-chofer').value));
  const m = cbiTarifa($('cp-km').value, ch ? ch.vehiculo : 'auto');
  $('cp-costo-hint').textContent = m != null ? `Según el cuadro: ${cbiPlata(m)}` : '';
}

// Lo del lugar y la operación. Nombre, corte y contactos se cambian en la ficha.
function cbiEditarPunto(id) {
  const p = cbiPuntos.find(x => x.id === id);
  if (!p) return;
  const suyas = cbiFichasDe(id);
  $('modal-col-titulo').textContent = suyas.map(f => f.nombre).join(', ') || p.cliente;
  $('modal-col-cuerpo').innerHTML = `
    ${suyas.length ? `<div class="field-hint" style="margin:-4px 0 12px">${suyas.map(f => `<div>${suyas.length > 1 ? `<b>${esc(f.nombre)}</b> · ` : ''}${f.corte ? 'Corte ' + esc(f.corte) : 'Sin corte'} · ${cbiContactoHtml(f) || 'sin contacto'}
      <button class="btn-link" onclick="cerrarModal('modal-col'); cbiAbrirFicha(${f.id})">cambiar en la ficha</button></div>`).join('')}</div>` : ''}
    <div class="col-form">
      <div class="field"><label>Chofer habitual</label>${cbiCampoChofer('cp-chofer', p.chofer_id, 0, 'cbiSugerirCosto')}</div>
      <div class="field"><label>Llegada estimada al depósito</label><input type="time" id="cp-llegada" value="${esc(p.llegada)}"></div>
      <div class="field"><label>Km desde el depósito</label><input type="number" step="0.1" min="0" id="cp-km" value="${p.km ?? ''}" oninput="cbiSugerirCosto()"></div>
      <div class="field"><label>Costo de la colecta <span class="field-hint">(si el chofer la cobra)</span></label>
        <input type="number" step="500" min="0" id="cp-costo" value="${p.costo || 0}"><div class="field-hint" id="cp-costo-hint"></div></div>
      <label class="check-fila col-ancho"><input type="checkbox" id="cp-peaje"${p.peaje ? ' checked' : ''}> Tiene peaje</label>
      <div class="field col-ancho"><label>Dirección * <span class="field-hint">(la misma que se ve en la ficha)</span></label><input type="text" id="cp-direccion" maxlength="150" value="${esc(p.direccion)}"></div>
      <div class="field"><label>Localidad</label><input type="text" id="cp-localidad" maxlength="80" value="${esc(p.localidad)}"></div>
      <div class="field"><label>Horario de colecta</label><input type="time" id="cp-horario" value="${esc(p.horario)}"></div>
      <div class="field col-ancho"><label>Días que colecta</label>
        <div class="col-dias-elegir" id="cp-dias">${CBI_DIAS.map(([d, t]) => `<label><input type="checkbox" value="${d}"${p.dias.includes(d) ? ' checked' : ''}> ${t}</label>`).join('')}</div></div>
      <div class="field col-ancho"><label>Notas del lugar</label><input type="text" id="cp-notas" maxlength="300" value="${esc(p.notas)}" placeholder="Timbre, a quién pedir…"></div>
    </div>
    <div class="form-actions">
      <button class="btn-chico" onclick="cerrarModal('modal-col')">Cancelar</button>
      <button class="btn-chico primario" onclick="cbiGuardarPunto(${id}, this)">Guardar</button>
    </div>`;
  abrirModal('modal-col');
  cbiSugerirCosto();
}

async function cbiGuardarPunto(id, btn) {
  const listo = ocupado(btn, 'Guardando...');
  const res = await api({
    action: 'cbis_punto', id,
    direccion: $('cp-direccion').value.trim(), localidad: $('cp-localidad').value.trim(),
    horario: $('cp-horario').value, llegada: $('cp-llegada').value, chofer_id: $('cp-chofer').value,
    km: $('cp-km').value, costo: $('cp-costo').value, peaje: $('cp-peaje').checked, notas: $('cp-notas').value.trim(),
    dias: [...document.querySelectorAll('#cp-dias input:checked')].map(i => i.value).join(''),
  });
  listo();
  if (!res.ok) return toast('Error: ' + (res.error || 'No se pudo guardar'));
  cerrarModal('modal-col');
  toast('✓ Lugar guardado', { desc: 'También se corrigen los días ya armados, salvo las colectas que alguien haya cambiado.' });
  await cbiCargarDatos();
}

// ── CHOFERES ──
function cbiPintarChoferes() {
  const q = normalizar($('cbi-busca-chofer').value);
  const choferes = cbiChoferes.filter(c => !q || normalizar([c.nombre, c.telefono, c.lightdata_nombre].join(' ')).includes(q));
  $('cbi-choferes').innerHTML = !cbiChoferes.length ? '<div class="empty-state"><p>Todavía no hay choferes cargados.</p></div>'
    : !choferes.length ? '<div class="empty-state"><p>Ningún chofer con esa búsqueda.</p></div>'
    : `<div class="col-tabla-wrap"><table class="col-tabla"><thead><tr><th>Chofer</th><th>Vehículo</th><th>Tipo</th><th class="col-ocultar">Teléfono</th><th>Cobra la colecta</th><th>Acceso al celular</th><th></th></tr></thead>
    <tbody>${choferes.map(c => `<tr class="${c.activo ? '' : 'col-baja'}">
      <td><b>${esc(c.nombre)}</b>${c.activo ? '' : ' <span class="etiqueta">baja</span>'}</td>
      <td><span class="col-tag ${esc(c.vehiculo)}">${esc(CBI_VEHICULOS[c.vehiculo] || c.vehiculo)}</span></td>
      <td>${Number(c.externa) === 1 ? '<span class="etiqueta">Logística externa · la llevamos</span>' : Number(c.externa) === 2 ? '<span class="etiqueta">Logística externa · vienen a buscar</span>' : c.flete ? 'Flete' : 'Propio'}</td>
      <td class="col-ocultar">${esc(c.telefono || '—')}</td>
      <td>${c.cobra_colecta ? 'Sí' : 'No'}</td>
      <td>${Number(c.externa) ? '—' : cbiAccesos[c.id] ? `<span class="col-acceso">${esc(cbiAccesos[c.id])}</span> <button class="btn-chico" onclick="cbiAcceso(${c.id})">Cambiar</button>` : `<button class="btn-chico primario" onclick="cbiAcceso(${c.id})">Crear acceso</button>`}</td>
      <td><button class="btn-chico" onclick="cbiEditarChofer(${c.id})">Editar</button></td></tr>`).join('')}</tbody></table></div>`;
  const kms = [...new Set(cbiTarifas.map(t => t.km_hasta))].sort((a, b) => a - b);
  let antes = 0;
  $('cbi-tarifas').innerHTML = `<div class="col-tabla-wrap"><table class="col-tabla"><thead><tr><th>Distancia</th>${Object.values(CBI_VEHICULOS).map(v => `<th class="n">${v}</th>`).join('')}</tr></thead>
    <tbody>${kms.map(k => {
      const fila = `<tr><td>${antes ? antes + ' a ' + k : 'Hasta ' + k} km</td>${Object.keys(CBI_VEHICULOS).map(v => {
        const t = cbiTarifas.find(x => x.km_hasta === k && x.vehiculo === v);
        return `<td class="n">${t ? cbiPlata(t.monto) : '—'}</td>`;
      }).join('')}</tr>`;
      antes = k;
      return fila;
    }).join('')}</tbody></table></div>`;
}

function cbiEditarChofer(id) {
  const c = cbiChoferes.find(x => x.id === id) || { nombre: '', vehiculo: 'moto', flete: 0, cobra_colecta: 0, externa: 0, telefono: '', lightdata_nombre: '', activo: 1 };
  $('modal-col-titulo').textContent = id ? 'Editar chofer' : 'Nuevo chofer';
  $('modal-col-cuerpo').innerHTML = `
    <div class="col-form">
      <div class="field col-ancho"><label>Nombre y apellido *</label><input type="text" id="cc-nombre" maxlength="80" value="${esc(c.nombre)}"></div>
      <div class="field"><label>Vehículo</label><select id="cc-vehiculo">${Object.entries(CBI_VEHICULOS).map(([v, t]) => `<option value="${v}"${c.vehiculo === v ? ' selected' : ''}>${t}</option>`).join('')}</select></div>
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
      <button class="btn-chico primario" onclick="cbiGuardarChofer(${id || 0}, this)">Guardar</button>
    </div>`;
  abrirModal('modal-col');
}

async function cbiGuardarChofer(id, btn) {
  const listo = ocupado(btn, 'Guardando...');
  const res = await api({
    action: 'cbis_chofer', id: id || undefined, nombre: $('cc-nombre').value.trim(), vehiculo: $('cc-vehiculo').value,
    telefono: $('cc-tel').value.trim(), lightdata_nombre: $('cc-ld').value.trim(), externa: $('cc-externa').value, flete: $('cc-flete').checked, cobra_colecta: $('cc-cobra').checked,
    activo: id ? $('cc-activo').checked : true,
  });
  listo();
  if (!res.ok) return toast('Error: ' + (res.error || 'No se pudo guardar'));
  cerrarModal('modal-col');
  toast('✓ Chofer guardado');
  await cbiCargarDatos();
  cbiPintarChoferes();
}

// ── RESUMEN ──
function cbiAtajoResumen(cual) {
  const hoy = cbiHoy();
  const dow = (new Date(hoy + 'T12:00:00Z').getUTCDay() + 6) % 7;   // 0 = lunes
  let desde, hasta;
  if (cual === 'semana') { desde = cbiSumar(hoy, -dow); hasta = cbiSumar(desde, 5); }
  else if (cual === 'anterior') { desde = cbiSumar(hoy, -dow - 7); hasta = cbiSumar(desde, 5); }
  else { desde = hoy.slice(0, 8) + '01'; hasta = hoy; }
  $('cbi-res-desde').value = desde; $('cbi-res-hasta').value = hasta;
  cbiCargarResumen();
}

async function cbiCargarResumen() {
  const desde = $('cbi-res-desde').value, hasta = $('cbi-res-hasta').value;
  if (!desde || !hasta) return;
  $('cbi-res-tablas').innerHTML = esqueletoHtml(3);
  const res = await api({ action: 'cbis_resumen', desde, hasta });
  if (!res.ok) { $('cbi-res-tablas').innerHTML = `<div class="empty-state"><p>${esc(res.error || 'No se pudo cargar')}</p></div>`; return; }
  cbiResumen = res.colectas.filter(c => c.motivo !== 'Feriado');   // los feriados no cuentan
  cbiPintarResumen();
}

function cbiAgrupar(lista, clave) {
  const g = {};
  lista.forEach(c => {
    const k = clave(c) || '(sin chofer)';
    const x = g[k] || (g[k] = { nombre: k, total: 0, hechas: 0, no: 0, tarde: 0, conHora: 0, paquetes: 0, costo: 0 });
    x.total++;
    if (c.estado === 'hecha') {
      x.hechas++; x.costo += c.costo || 0;
      if (cbiMedible(c)) { x.conHora++; if (cbiTarde(c)) x.tarde++; }
    }
    if (c.estado === 'no') x.no++;
    x.paquetes += c.paquetes || 0;
  });
  return Object.values(g).sort((a, b) => b.total - a.total);
}
const cbiAHorario = x => x.conHora ? Math.round(100 * (x.conHora - x.tarde) / x.conHora) + '%' : '—';

function cbiPintarResumen() {
  const tot = cbiAgrupar(cbiResumen, () => 'total')[0] || { total: 0, hechas: 0, no: 0, tarde: 0, conHora: 0, paquetes: 0, costo: 0 };
  $('cbi-res-stats').innerHTML = [
    [tot.hechas + ' / ' + tot.total, 'colectas hechas', ''], [tot.no, 'no se hicieron', tot.no ? 'no' : ''],
    [tot.paquetes.toLocaleString('es-AR'), 'paquetes', ''], [cbiPlata(tot.costo), 'costo', ''],
    [tot.paquetes ? cbiPlata(tot.costo / tot.paquetes) : '—', 'costo por paquete', ''], [cbiAHorario(tot), 'llegaron a horario', 'ok'],
  ].map(([n, t, cls]) => `<div class="col-stat ${cls}"><b>${n}</b><span>${t}</span></div>`).join('');
  if (!cbiResumen.length) { $('cbi-res-tablas').innerHTML = '<div class="empty-state"><p>No hay colectas en esas fechas.</p></div>'; return; }
  const tabla = (titulo, filas) => `<h3 class="col-subtitulo">${titulo}</h3><div class="col-tabla-wrap"><table class="col-tabla">
    <thead><tr><th></th><th class="n">Colectas</th><th class="n">Hechas</th><th class="n">No se hicieron</th><th class="n col-ocultar">Paquetes</th><th class="n">A horario</th><th class="n">Costo</th></tr></thead>
    <tbody>${filas.map(x => `<tr><td><b>${esc(x.nombre)}</b></td><td class="n">${x.total}</td><td class="n">${x.hechas}</td><td class="n">${x.no || '—'}</td>
      <td class="n col-ocultar">${x.paquetes || '—'}</td><td class="n">${cbiAHorario(x)}</td><td class="n">${x.costo ? cbiPlata(x.costo) : '—'}</td></tr>`).join('')}</tbody></table></div>`;
  const motivos = {};
  cbiResumen.filter(c => c.estado === 'no').forEach(c => { motivos[c.motivo] = (motivos[c.motivo] || 0) + 1; });
  $('cbi-res-tablas').innerHTML = tabla('Por chofer', cbiAgrupar(cbiResumen, c => c.chofer))
    + tabla('Por cliente', cbiAgrupar(cbiResumen, c => c.cliente))
    + (Object.keys(motivos).length ? `<h3 class="col-subtitulo">Por qué no se hicieron</h3><p>${Object.entries(motivos).sort((a, b) => b[1] - a[1]).map(([m, n]) => `${esc(m)}: <b>${n}</b>`).join(' · ')}</p>` : '');
}

function cbiExcel() {
  if (!cbiResumen.length) return toast('No hay colectas en esas fechas');
  const desde = $('cbi-res-desde').value, hasta = $('cbi-res-hasta').value;
  const dd = f => f.split('-').reverse().join('/');
  const enc = ['Fecha', 'Cliente', 'Dirección', 'Localidad', 'Km', 'Corte', 'Colecta', 'Retiró', 'Último paquete', 'Min. en cliente', 'Llegada estimada', 'Llegó al depósito', 'Estado', 'Confirmación', 'Motivo', 'Chofer', 'Vehículo', 'Paquetes', 'Costo', 'Observación'];
  const enCliente = c => { const a = cbiMin(c.retiro), b = cbiMin(c.ultimo_paq); return a != null && b != null && b > a ? b - a : ''; };
  const confTxt = c => c.confirmacion === 'confirmada' ? 'Confirmada' : c.confirmacion === 'rechazada' ? `Rechazada: ${c.conf_motivo}` : '';
  const filas = [
    [{ v: `Colectas del ${dd(desde)} al ${dd(hasta)}`, e: 'titulo' }],
    [],
    enc.map(v => ({ v, e: 'encabezado' })),
    ...cbiResumen.map(c => [dd(c.fecha), c.cliente, c.direccion, c.localidad, c.km ?? '', cbiCorte(c), c.horario, c.retiro, c.ultimo_paq || '', enCliente(c), c.llegada_prog, c.llegada,
      { pendiente: 'Por retirar', retirada: 'En camino', hecha: 'En el depósito', no: 'No se hizo' }[c.estado], confTxt(c), c.motivo, c.chofer, CBI_VEHICULOS[c.vehiculo] || c.vehiculo,
      c.paquetes ?? '', { v: c.costo || 0, e: 'plata' }, c.obs].map(v => (typeof v === 'object' && v !== null ? v : { v, e: 'celda' }))),
  ];
  const total = cbiResumen.filter(c => c.estado === 'hecha').reduce((a, c) => a + (c.costo || 0), 0);
  filas.push([{ v: 'Total', e: 'total' }, ...Array(17).fill({ v: '', e: 'total' }), { v: total, e: 'totalPlata' }, { v: '', e: 'total' }]);
  const blob = crearXlsx({ nombre: 'Colectas', anchos: [11, 22, 28, 16, 6, 7, 8, 8, 9, 8, 9, 9, 11, 18, 14, 22, 11, 9, 11, 30], filas, combinar: ['A1:T1'], horizontal: true });
  descargarArchivo(blob, `Colectas ${desde} a ${hasta}.xlsx`);
}

// ── ACCESO DEL CHOFER AL CELULAR ──
function cbiClaveNueva() {
  const letras = 'abcdefghjkmnpqrstuvwxyz23456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), n => letras[n % letras.length]).join('');
}
function cbiAcceso(id) {
  const c = cbiChoferes.find(x => x.id === id);
  const usuario = cbiAccesos[id] || normalizar(c.nombre).trim().split(/\s+/).slice(0, 2).join('.');
  $('modal-col-titulo').textContent = 'Acceso de ' + c.nombre;
  $('modal-col-cuerpo').innerHTML = `
    <p class="field-hint" style="margin:-4px 0 12px">Con esto el chofer entra al portal desde el celular y ve solo sus colectas del día (sin costos).
      ${cbiAccesos[id] ? 'Si guardás, la clave anterior deja de andar.' : ''}</p>
    <div class="col-form">
      <div class="field"><label>Usuario</label><input type="text" id="ca-usuario" value="${esc(usuario)}" autocomplete="off"></div>
      <div class="field"><label>Clave</label><input type="text" id="ca-clave" value="${cbiClaveNueva()}" autocomplete="off"></div>
    </div>
    <div class="form-actions">
      ${cbiAccesos[id] ? `<button class="btn-chico peligro" onclick="cbiQuitarAcceso(${id}, this)">Quitar acceso</button><span class="col-espacio"></span>` : ''}
      <button class="btn-chico" onclick="cerrarModal('modal-col')">Cancelar</button>
      <button class="btn-chico primario" onclick="cbiGuardarAcceso(${id}, this)">Guardar</button>
    </div>`;
  abrirModal('modal-col');
}
async function cbiGuardarAcceso(id, btn) {
  const usuario = $('ca-usuario').value.trim(), clave = $('ca-clave').value.trim();
  const listo = ocupado(btn, 'Guardando...');
  const res = await api({ action: 'cbis_acceso', chofer_id: id, usuario, password: clave });
  listo();
  if (!res.ok) return toast('Error: ' + (res.error || 'No se pudo crear'));
  cbiAccesos[id] = res.usuario;
  const c = cbiChoferes.find(x => x.id === id);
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
  cbiPintarChoferes();
}
async function cbiQuitarAcceso(id, btn) {
  if (!confirm('¿Quitarle el acceso al celular? Deja de poder entrar.')) return;
  const listo = ocupado(btn, 'Quitando...');
  const res = await api({ action: 'cbis_quitar_acceso', chofer_id: id });
  listo();
  if (!res.ok) return toast('Error: ' + (res.error || 'No se pudo quitar'));
  delete cbiAccesos[id];
  cerrarModal('modal-col');
  cbiPintarChoferes();
}

// ── MAPA ──
// Leaflet + OpenStreetMap (gratis). Se carga recién al abrir la pestaña.
let cbiLeaflet = null;
function cbiCargarLeaflet() {
  if (window.L) return Promise.resolve();   // ya la trajo Colectas
  if (cbiLeaflet) return cbiLeaflet;
  cbiLeaflet = new Promise((ok, mal) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet'; css.href = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css';
    document.head.appendChild(css);
    const js = document.createElement('script');
    js.src = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js';
    js.onload = ok; js.onerror = () => { cbiLeaflet = null; mal(new Error('No se pudo cargar el mapa')); };
    document.head.appendChild(js);
  });
  return cbiLeaflet;
}
const cbiHace = ms => { const m = Math.round((Date.now() - ms) / 60000); return m < 1 ? 'recién' : m < 60 ? `hace ${m} min` : `hace ${Math.floor(m / 60)} h ${m % 60} min`; };
const cbiColorEdad = ms => { const m = (Date.now() - ms) / 60000; return m < 15 ? '#059669' : m < 60 ? '#d97706' : '#94a3b8'; };

async function cbiCargarMapa() {
  try { await cbiCargarLeaflet(); } catch (e) { $('cbi-mapa-lista').innerHTML = `<div class="empty-state"><p>${esc(e.message)}</p></div>`; return; }
  if (!cbiMapa) {
    cbiMapa = L.map('cbi-mapa').setView([-34.55, -58.5], 11);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '&copy; OpenStreetMap' }).addTo(cbiMapa);
    cbiMapaCapa = L.layerGroup().addTo(cbiMapa);
  }
  setTimeout(() => cbiMapa.invalidateSize(), 50);
  const res = await api({ action: 'cbis_mapa' });
  if (!res.ok) { toast('Error: ' + (res.error || 'No se pudo cargar el mapa')); return; }
  // Primero los que traen colectas (los más cerca de llegar arriba), después el resto por último movimiento
  const lista = res.choferes.sort((a, b) => (!!b.trae - !!a.trae) || b.cuando - a.cuando);
  cbiMapaCapa.clearLayers();
  const puntos = [];
  // El depósito (si está configurado) y cuánto le falta a cada chofer que trae colectas
  const dep = String(res.deposito || '').split(',').map(Number);
  const deposito = dep.length === 2 && dep.every(Number.isFinite) ? { lat: dep[0], lng: dep[1] } : null;
  if (deposito) {
    L.marker([deposito.lat, deposito.lng], { icon: L.divIcon({ className: 'col-mapa-deposito', html: '🏠', iconSize: [28, 28] }) })
      .bindTooltip('<b>Depósito</b>', { direction: 'top' }).addTo(cbiMapaCapa);
    puntos.push([deposito.lat, deposito.lng]);
    await cbiCalcularLlegadas(lista.filter(c => c.trae), deposito);
  }
  lista.forEach((c, i) => {
    const color = cbiColorEdad(c.cuando);
    const m = L.circleMarker([c.lat, c.lng], { radius: 9, color: '#fff', weight: 2, fillColor: color, fillOpacity: 1 })
      .bindTooltip(`<b>${esc(c.nombre)}</b><br>${cbiHace(c.cuando)} · ${c.origen === 'portal' ? 'celular' : 'Lightdata: ' + esc(c.que || '')}`, { direction: 'top' })
      .addTo(cbiMapaCapa);
    c._marca = m; c._i = i;
    puntos.push([c.lat, c.lng]);
  });
  window._cbiMapaLista = lista;
  if (puntos.length && !cbiMapa._centrado) { cbiMapa.fitBounds(puntos, { padding: [30, 30], maxZoom: 14 }); cbiMapa._centrado = true; }
  if (deposito) lista.sort((a, b) => (!!b.trae - !!a.trae) || ((a.llegaMin ?? 1e9) - (b.llegaMin ?? 1e9)) || b.cuando - a.cuando);
  $('cbi-mapa-info').textContent = (res.aviso ? res.aviso + ' ' : '') + `${lista.length} chofer${lista.length === 1 ? '' : 'es'} con ubicación · se actualiza cada 2 minutos.`
    + (deposito ? '' : ' Falta cargar la ubicación del depósito para calcular la hora de llegada.');
  $('cbi-mapa-lista').innerHTML = lista.map(c => `
    <button class="col-mapa-item" onclick="cbiIrAChofer(${c._i})">
      <span class="col-mapa-punto" style="background:${cbiColorEdad(c.cuando)}"></span>
      <span><b>${esc(c.nombre)}</b><small>${cbiHace(c.cuando)} · ${c.origen === 'portal' ? '📱 celular' : '📦 ' + esc(c.que || 'escaneo')}${c.chofer_id ? '' : ' · sin ficha'}</small>
        ${c.trae ? `<small class="col-trae">🚚 Trae ${c.trae.paquetes ? c.trae.paquetes + ' paq.' : c.trae.colectas + ' colecta' + (c.trae.colectas === 1 ? '' : 's')} de ${esc(c.trae.clientes.join(', '))}</small>` : ''}
        ${c.llegaMin != null ? `<small class="col-llega">Llega ~${cbiHoraMas(c.llegaMin)} · en ${c.llegaMin} min (${c.llegaKm} km)${c.llegaAprox ? ' aprox.' : ''}</small>` : ''}</span>
    </button>`).join('') || '<div class="empty-state"><p>Todavía no hay ubicaciones de hoy.</p></div>';
}
function cbiIrAChofer(i) {
  const c = window._cbiMapaLista[i];
  cbiMapa.setView([c.lat, c.lng], 15);
  c._marca.openTooltip();
}

// Hora de llegada al depósito: tiempo de manejo desde la última ubicación, con el
// servicio público de rutas de OpenStreetMap (OSRM). Si no contesta, se estima en
// línea recta a 25 km/h. No tiene en cuenta el tránsito: es aproximada.
const cbiHoraMas = min => new Date(Date.now() + min * 60000).toLocaleTimeString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', minute: '2-digit', hour12: false });
async function cbiCalcularLlegadas(choferes, dep) {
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
