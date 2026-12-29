// ═══ COMERCIAL: FICHA ÚNICA DE CLIENTES ═══
// Cada cliente se carga una sola vez acá y llega a Consultas, Usuarios y Colectas.
// Lista con buscador; al tocar uno (o "Nuevo cliente") se abre su ficha.
// Todo lo de este archivo empieza con "com".

const COM_LLEGADAS = {
  colecta: 'Le hacemos colecta', traen: 'Lo traen ellos', moovex: 'Moovex', working: 'Working',
  externa: 'Logística externa: le llevamos', sin: 'No le hacemos colecta',
};
const COM_DIAS = [['L', 'Lun'], ['M', 'Mar'], ['X', 'Mié'], ['J', 'Jue'], ['V', 'Vie'], ['S', 'Sáb']];
const COM_PARA = ['General', 'Colectas', 'Pagos', 'Reclamos'];

let comFichas = [], comPuntos = [];
let comActual = null;            // copia de la ficha abierta, con lo que se va cambiando
let comInicial = '';             // cómo estaba al abrirla, para avisar si se sale sin guardar

function mostrarBotonComercial() {
  $('admin-clientes-btn').hidden = !sesion.comercial;
  if (!sesion.comercial && $('planet-clientes').classList.contains('active')) irA(soloSecciones() ? 'planet-inicio' : 'planet-consultas');
}

async function cargarClientes() {
  if (!comActual) comMostrarFicha(false);
  if (!comFichas.length) $('clients-list').innerHTML = esqueletoHtml(3);
  const res = await api({ action: 'com_fichas' });
  if (!res.ok) { $('clients-list').innerHTML = '<div class="empty-state"><p>No se pudieron cargar los clientes</p></div>'; return; }
  comFichas = (res.fichas || []).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  comPuntos = res.puntos || [];
  comPintar();
}

// Qué le falta a una ficha para que las demás áreas puedan trabajar
function comFalta(c) {
  if (c.estado !== 'activo') return [];
  const f = [];
  if (!c.contactos.some(x => x.telefono || x.email)) f.push('contacto');
  if (!c.llegada) f.push('cómo llega');
  if (c.llegada === 'colecta' && !c.puntos.length) f.push('lugar de colecta');
  return f;
}

function comPintar() {
  const q = normalizar($('com-busca').value), filtro = $('com-filtro').value;
  const pasa = c => (!filtro ? c.estado === 'activo' : filtro === 'todos' ? true : filtro === 'inactivo' ? c.estado !== 'activo'
    : filtro === 'falta' ? comFalta(c).length : c.estado === 'activo' && c.llegada === filtro)
    && (!q || normalizar([c.nombre, c.cuit, ...c.contactos.map(x => x.nombre + ' ' + x.telefono + ' ' + x.email)].join(' ')).includes(q));
  const lista = comFichas.filter(pasa);
  const activos = comFichas.filter(c => c.estado === 'activo');
  const incompletos = activos.filter(c => comFalta(c).length).length;
  $('com-resumen').textContent = `${activos.length} activo${activos.length === 1 ? '' : 's'} · ${comFichas.length - activos.length} inactivo${comFichas.length - activos.length === 1 ? '' : 's'} · ${incompletos} con datos por completar`;
  $('clients-list').innerHTML = !lista.length
    ? `<div class="empty-state"><p>${comFichas.length ? 'Ningún cliente coincide' : 'Todavía no hay clientes cargados'}</p></div>`
    : `<div class="com-lista">${lista.map(c => {
      const falta = comFalta(c), contacto = c.contactos[0];
      return `<button class="com-fila" onclick="comAbrir(${c.id})">
        <span class="com-nombre">${esc(c.nombre)}</span>
        <span class="com-dato">${c.llegada ? esc(COM_LLEGADAS[c.llegada] || c.llegada) : '—'}</span>
        <span class="com-dato">${contacto ? esc([contacto.nombre, contacto.telefono || contacto.email].filter(Boolean).join(' · ')) : 'Sin contacto'}</span>
        <span class="etiqueta ${c.estado !== 'activo' ? 'com-baja' : falta.length ? 'admin' : 'cliente'}">${c.estado !== 'activo' ? 'Inactivo' : falta.length ? 'Falta ' + esc(falta.join(', ')) : 'Completo'}</span>
      </button>`;
    }).join('')}</div>`;
}

// ── LA FICHA ──
function comMostrarFicha(si) {
  $('com-vista-lista').hidden = si;
  $('com-ficha').hidden = !si;
  if (!si) { $('com-ficha').innerHTML = ''; comActual = null; }
}

function comAbrir(id) {
  const c = comFichas.find(x => x.id === id);
  comActual = c ? JSON.parse(JSON.stringify(c)) : { nombre: '', estado: 'activo', llegada: '', corte: '', cuit: '', contrareembolso: 0, notas: '', contactos: [], puntos: [] };
  if (!comActual.contactos.length) comActual.contactos.push({ para: 'General' });
  comActual.nuevos = [];
  comPintarFicha();
  comInicial = JSON.stringify(comLeer());
  comMostrarFicha(true);
  window.scrollTo(0, 0);
  if (!c) $('cf-nombre').focus();
}

function comVolver() {
  if (JSON.stringify(comLeer()) !== comInicial && !confirm('Hay cambios sin guardar. ¿Salir igual?')) return;
  comMostrarFicha(false);
  comPintar();
}

const comOpciones = (pares, actual) => pares.map(([v, t]) => `<option value="${esc(v)}"${v === actual ? ' selected' : ''}>${esc(t)}</option>`).join('');

function comPintarFicha() {
  const c = comActual;
  $('com-ficha').innerHTML = `
    <button class="btn-chico" onclick="comVolver()">← Volver a Clientes</button>
    <div class="admin-form com-form">
      <h3>${c.id ? esc(c.nombre) : 'Nuevo cliente'}</h3>
      <div class="admin-grid">
        <div class="field"><label>Nombre * <span class="field-hint">(como figura en Lightdata)</span></label><input type="text" id="cf-nombre" maxlength="80" value="${esc(c.nombre)}"></div>
        <div class="field"><label>Estado</label><select id="cf-estado">${comOpciones([['activo', 'Activo'], ['inactivo', 'Inactivo']], c.estado)}</select></div>
        <div class="field"><label>CUIT <span class="field-hint">(opcional)</span></label><input type="text" id="cf-cuit" maxlength="20" value="${esc(c.cuit)}"></div>
        <div class="field"><label>Horario de corte</label><input type="text" id="cf-corte" maxlength="40" value="${esc(c.corte)}" placeholder="13:00"></div>
      </div>

      <h4>Contactos</h4>
      <div id="cf-contactos"></div>
      <button class="btn-chico" onclick="comSumarContacto()">+ Agregar contacto</button>

      <h4>¿Cómo nos llega la mercadería?</h4>
      <select id="cf-llegada" aria-label="Cómo nos llega la mercadería" onchange="comPintarLugares()">${comOpciones([['', '-- Elegir --'], ...Object.entries(COM_LLEGADAS)], c.llegada)}</select>
      <div id="cf-lugares"></div>

      <h4>Otros datos</h4>
      <label class="check-fila"><input type="checkbox" id="cf-contrareembolso"${Number(c.contrareembolso) ? ' checked' : ''}> Trabaja con <b>contrareembolso</b> <span class="field-hint">(sus entregas aparecen en Contrareembolso; las tarifas se cargan ahí, en Rendiciones)</span></label>
      <div class="field"><label>Notas</label><input type="text" id="cf-notas" maxlength="1000" value="${esc(c.notas)}"></div>

      <div class="admin-botones">
        ${c.id && sesion.role === 'admin' ? `<button class="btn-chico peligro com-eliminar" onclick="eliminarCliente(${c.id}, ${jsArg(c.nombre)})">Eliminar</button>` : ''}
        <button class="btn-secondary" onclick="comVolver()">Cancelar</button>
        <button class="btn-send" id="cf-guardar" onclick="comGuardar(this)">Guardar cliente</button>
      </div>
    </div>`;
  comPintarContactos();
  comPintarLugares();
}

function comPintarContactos() {
  $('cf-contactos').innerHTML = comActual.contactos.map((x, i) => `
    <div class="com-contacto">
      <input type="text" data-k="nombre" maxlength="100" placeholder="Nombre" aria-label="Nombre del contacto" value="${esc(x.nombre || '')}">
      <input type="text" data-k="telefono" maxlength="60" placeholder="WhatsApp" aria-label="WhatsApp" value="${esc(x.telefono || '')}">
      <input type="email" data-k="email" maxlength="150" placeholder="Email" aria-label="Email" value="${esc(x.email || '')}">
      <select data-k="para" aria-label="Para qué es">${comOpciones(COM_PARA.map(p => [p, p]), x.para || 'General')}</select>
      <button class="btn-chico" onclick="comSacarContacto(${i})" title="Sacar contacto" aria-label="Sacar contacto">✕</button>
    </div>`).join('');
}
function comLeerContactos() {
  return [...document.querySelectorAll('#cf-contactos .com-contacto')].map(f =>
    Object.fromEntries([...f.querySelectorAll('[data-k]')].map(i => [i.dataset.k, i.value.trim()])));
}
function comSumarContacto() {
  comActual.contactos = comLeerContactos().concat({ para: 'General' });
  comPintarContactos();
  document.querySelector('#cf-contactos .com-contacto:last-child input').focus();
}
function comSacarContacto(i) {
  comActual.contactos = comLeerContactos().filter((_, n) => n !== i);
  comPintarContactos();
}

// Dónde se le colecta: lugares ya cargados (puede compartirlos con otro cliente) y nuevos
function comPintarLugares() {
  if ($('cf-llegada').value !== 'colecta') { $('cf-lugares').innerHTML = ''; return; }
  const diasDe = d => COM_DIAS.filter(([l]) => String(d).includes(l)).map(([, t]) => t).join(', ');
  const otros = pid => comFichas.filter(f => f.id !== comActual.id && f.puntos.includes(pid)).map(f => f.nombre);
  const suyos = comActual.puntos.map(id => comPuntos.find(p => p.id === id)).filter(Boolean);
  const libres = comPuntos.filter(p => p.activo && !comActual.puntos.includes(p.id)).sort((a, b) => a.cliente.localeCompare(b.cliente, 'es'));
  $('cf-lugares').innerHTML = `
    ${suyos.map(p => `<div class="com-lugar">
      <div><b>${esc(p.direccion)}${p.localidad ? ', ' + esc(p.localidad) : ''}</b>${p.activo ? '' : ' <span class="etiqueta com-baja">inactivo</span>'}
        <small>${esc([p.horario, diasDe(p.dias)].filter(Boolean).join(' · ') || 'Sin días cargados')}${p.con_chofer ? '' : ' · falta chofer (Operaciones)'}${otros(p.id).length ? ' · lo comparte con ' + esc(otros(p.id).join(', ')) : ''}</small></div>
      <button class="btn-chico" onclick="comSacarLugar(${p.id})">Sacar</button></div>`).join('')}
    ${comActual.nuevos.map((n, i) => `<div class="com-lugar com-nuevo">
      <div class="admin-grid">
        <div class="field"><label>Dirección *</label><input type="text" data-k="direccion" maxlength="150" value="${esc(n.direccion || '')}"></div>
        <div class="field"><label>Localidad</label><input type="text" data-k="localidad" maxlength="80" value="${esc(n.localidad || '')}"></div>
        <div class="field"><label>Horario de colecta</label><input type="time" data-k="horario" value="${esc(n.horario || '')}"></div>
        <div class="field"><label>Días</label><div class="col-dias-elegir">${COM_DIAS.map(([d, t]) => `<label><input type="checkbox" value="${d}"${(n.dias || '').includes(d) ? ' checked' : ''}> ${t}</label>`).join('')}</div></div>
      </div>
      <button class="btn-chico" onclick="comSacarNuevo(${i})">Sacar</button></div>`).join('')}
    <div class="com-sumar">
      <button class="btn-chico" onclick="comLugarNuevo()">+ Lugar nuevo</button>
      <select aria-label="Sumar un lugar ya cargado" onchange="comSumarLugar(Number(this.value))">
        <option value="">o elegí uno ya cargado…</option>${libres.map(p => `<option value="${p.id}">${esc(p.cliente)} · ${esc(p.direccion)}</option>`).join('')}</select>
    </div>
    <p class="field-hint">Los lugares nuevos aparecen en Colectas. El chofer y el costo los completa Operaciones.</p>`;
}
function comLeerNuevos() {
  return [...document.querySelectorAll('#cf-lugares .com-nuevo')].map(f => ({
    ...Object.fromEntries([...f.querySelectorAll('[data-k]')].map(i => [i.dataset.k, i.value.trim()])),
    dias: [...f.querySelectorAll('.col-dias-elegir input:checked')].map(i => i.value).join(''),
  }));
}
function comLugares(cambiar) { comActual.nuevos = comLeerNuevos(); cambiar(); comPintarLugares(); }
function comSacarLugar(id) { comLugares(() => { comActual.puntos = comActual.puntos.filter(p => p !== id); }); }
function comSumarLugar(id) { if (id) comLugares(() => { comActual.puntos.push(id); }); }
function comLugarNuevo() { comLugares(() => { comActual.nuevos.push({ dias: 'LMXJV' }); }); }
function comSacarNuevo(i) { comLugares(() => { comActual.nuevos.splice(i, 1); }); }

function comLeer() {
  return {
    id: comActual.id, nombre: $('cf-nombre').value.trim(), estado: $('cf-estado').value, cuit: $('cf-cuit').value.trim(),
    corte: $('cf-corte').value.trim(), llegada: $('cf-llegada').value, contrareembolso: $('cf-contrareembolso').checked,
    notas: $('cf-notas').value.trim(), contactos: comLeerContactos(), puntos: comActual.puntos, puntos_nuevos: comLeerNuevos(),
  };
}

async function comGuardar(btn) {
  const datos = comLeer(), antes = comFichas.find(c => c.id === datos.id);
  if (!datos.nombre) { sacudir($('cf-nombre')); return toast('Completá el nombre del cliente'); }
  if (datos.puntos_nuevos.some(n => !n.direccion)) return toast('Completá la dirección del lugar de colecta');
  const renombrado = antes && antes.nombre !== datos.nombre;
  if (renombrado && !confirm(`¿Cambiar el nombre de "${antes.nombre}" a "${datos.nombre}"?\n\nSe cambia también en sus consultas, sus usuarios y Colectas.`)) return;
  const listo = ocupado(btn, 'Guardando...');
  const res = await api({ action: 'com_guardar', ...datos });
  listo();
  if (!res.ok) return toast('Error: ' + (res.error || 'No se pudo guardar'));
  toast('✓ Cliente guardado');
  comMostrarFicha(false);
  await comActualizarTodo(renombrado);
}

// La lista de acá y la que usan Consultas y Usuarios
async function comActualizarTodo(consultasTambien) {
  renTarifas = null;   // Rendiciones vuelve a pedir sus clientes
  await cargarClientes();
  if (!esPlanet()) return;
  _clientesCargados = false;
  await cargarClientesRegistrados();
  if (consultasTambien) cargarTodo();
}

async function eliminarCliente(id, nombre) {
  if (!confirm(`¿Eliminar el cliente "${nombre}"? Esta acción no se puede deshacer.\n\nSi solo dejaron de trabajar, conviene pasarlo a Inactivo.`)) return;
  const res = await api({ action: 'eliminar_cliente', id });
  if (!res.ok) return toast('Error: ' + (res.error || 'No se pudo eliminar'));
  toast('✓ Cliente eliminado');
  comMostrarFicha(false);
  comActualizarTodo();
}
