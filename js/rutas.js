// ═══ COLECTAS · RUTAS ═══
// La ruta de cada chofer en el día: en qué orden hace sus colectas y cuándo
// vuelve al depósito a descargar. El sistema la sugiere (cercanía, horarios y
// la llegada estimada al depósito de cada cliente) y la oficina la ajusta:
// sube o baja paradas y marca las vueltas. El chofer la ve en ese orden.
//
// Tiempos de manejo: servicio público de rutas de OpenStreetMap (OSRM); si no
// contesta, línea recta × 1,3 a 25 km/h. No tiene en cuenta el tránsito.

const RUTA_PARADA_MIN = 10;      // minutos en cada cliente
const RUTA_DESCARGA_MIN = 10;    // minutos en el depósito cuando vuelve a descargar
const RUTA_VENTANA_MIN = 60;     // al sugerir, entre colectas con horario parecido elige la más cercana

let rutaChofer = null;           // chofer elegido
let rutaLista = [];              // [{ c (colecta), vuelta }] en el orden del recorrido
let rutaCambiada = false;
let rutaMapa = null, rutaCapa = null;
let rutaTiempos = null;
let rutaMarcando = null;         // cliente que se está ubicando a mano (el próximo toque en el mapa)          // { clave, dur: [[seg]] } entre depósito (0) y paradas

const rutaDeposito = () => {
  const d = String(window.COL_DEPOSITO || '').split(',').map(Number);
  return d.length === 2 && d.every(Number.isFinite) ? { lat: d[0], lng: d[1] } : null;
};
const rutaPunto = c => colPuntos.find(p => p.id === c.punto_id) || {};
const rutaPos = c => { const p = rutaPunto(c); return p.lat != null && p.lng != null ? { lat: Number(p.lat), lng: Number(p.lng) } : null; };
const rutaHora = min => min == null ? '—' : `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(Math.round(min) % 60).padStart(2, '0')}`;

async function colCargarRutas() {
  const res = await api({ action: 'col_dia', fecha: colFecha });
  if (!res.ok) { $('ruta-lista').innerHTML = `<div class="empty-state"><p>${esc(res.error || 'No se pudo cargar')}</p></div>`; return; }
  colDia = res.colectas;
  const choferes = [...new Set(colDia.filter(c => c.chofer_id && c.estado !== 'no').map(c => c.chofer_id))]
    .map(id => colChofer(id)).filter(ch => ch && !Number(ch.externa))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  $('ruta-fecha').textContent = $('col-fecha-txt').textContent;
  if (!choferes.some(ch => ch.id === rutaChofer)) rutaChofer = choferes.length ? choferes[0].id : null;
  $('ruta-choferes').innerHTML = choferes.map(ch => {
    const n = colDia.filter(c => c.chofer_id === ch.id && c.estado !== 'no').length;
    return `<button class="client-chip${ch.id === rutaChofer ? ' active' : ''}" onclick="rutaElegir(${ch.id})">${esc(ch.nombre)} <span class="col-chip-n">${n}</span></button>`;
  }).join('') || '<span class="field-hint">Nadie tiene colectas asignadas este día.</span>';
  rutaArmarLista();
}

function rutaElegir(id) {
  if (rutaCambiada && !confirm('Hay cambios sin guardar en esta ruta. ¿Seguís igual?')) return;
  rutaChofer = id;
  colCargarRutas();
}

// La ruta guardada (orden > 0) o, si no hay, por horario
function rutaArmarLista() {
  rutaCambiada = false;
  const mias = colDia.filter(c => c.chofer_id === rutaChofer && c.estado !== 'no' && c.confirmacion !== 'rechazada')
    .sort((a, b) => (a.orden || 1e9) - (b.orden || 1e9) || String(a.horario || '99').localeCompare(String(b.horario || '99')));
  rutaLista = mias.map(c => ({ c, vuelta: !!Number(c.vuelta) }));
  rutaPintar();
}

// Tiempos de manejo entre el depósito y todas las paradas ubicadas (una sola consulta)
async function rutaCargarTiempos() {
  const dep = rutaDeposito();
  const ubicadas = rutaLista.filter(x => rutaPos(x.c));
  if (!dep || !ubicadas.length) return null;
  const puntos = [dep, ...ubicadas.map(x => rutaPos(x.c))];
  const clave = puntos.map(p => `${p.lng.toFixed(5)},${p.lat.toFixed(5)}`).join(';');
  if (rutaTiempos && rutaTiempos.clave === clave) return rutaTiempos;
  const ids = [null, ...ubicadas.map(x => x.c.id)];
  let dur;
  try {
    const ctl = new AbortController(); setTimeout(() => ctl.abort(), 8000);
    const j = await (await fetch(`https://router.project-osrm.org/table/v1/driving/${clave}?annotations=duration`, { signal: ctl.signal })).json();
    if (j.code !== 'Ok') throw new Error(j.code);
    dur = j.durations.map(f => f.map(s => s / 60));
  } catch {
    const km = (a, b) => { const r = Math.PI / 180, x = (b.lng - a.lng) * r * Math.cos((a.lat + b.lat) * r / 2), y = (b.lat - a.lat) * r; return Math.sqrt(x * x + y * y) * 6371; };
    dur = puntos.map(a => puntos.map(b => km(a, b) * 1.3 / 25 * 60));
  }
  rutaTiempos = { clave, dur, idx: Object.fromEntries(ids.map((id, i) => [id ?? 'dep', i])) };
  return rutaTiempos;
}
const rutaViaje = (t, a, b) => (t && t.idx[a ?? 'dep'] != null && t.idx[b ?? 'dep'] != null) ? t.dur[t.idx[a ?? 'dep']][t.idx[b ?? 'dep']] : null;

// Horarios estimados de la ruta: llegada a cada parada y al depósito en cada vuelta
function rutaCalcular(t) {
  let reloj = null, desde = null, llevando = [];
  const out = [];
  const ahora = colFecha === colHoy() ? colMin(colHoraAhora()) : null;
  rutaLista.forEach((x, i) => {
    const c = x.c, horario = colMin(c.horario);
    const viaje = rutaPos(c) ? rutaViaje(t, desde, c.id) : null;
    let llega = reloj == null ? (horario ?? (ahora != null && viaje != null ? ahora + viaje : null))
      : (viaje != null ? reloj + viaje : null);
    if (llega != null && horario != null && llega < horario) llega = horario;   // si llega antes, espera al horario
    reloj = llega != null ? llega + RUTA_PARADA_MIN : reloj;
    if (rutaPos(c)) desde = c.id;
    llevando.push(c);
    const ultima = i === rutaLista.length - 1;
    let vuelta = null;
    if (x.vuelta || ultima) {
      const v = desde != null ? rutaViaje(t, desde, null) : null;
      const llegaDep = reloj != null && v != null ? reloj + v : null;
      const objetivo = Math.min(...llevando.map(k => colMin(k.llegada_prog)).filter(m => m != null));
      vuelta = { llega: llegaDep, tarde: llegaDep != null && Number.isFinite(objetivo) && llegaDep > objetivo + COL_TOLERANCIA_MIN, objetivo: Number.isFinite(objetivo) ? objetivo : null };
      reloj = llegaDep != null ? llegaDep + RUTA_DESCARGA_MIN : reloj;
      desde = null; llevando = [];
    }
    out.push({ llega, tarde: llega != null && horario != null && llega > horario + COL_TOLERANCIA_MIN, vuelta });
  });
  return out;
}

async function rutaPintar() {
  if (!rutaChofer) { $('ruta-lista').innerHTML = ''; $('ruta-acciones').hidden = true; rutaPintarMapa(); return; }
  $('ruta-acciones').hidden = false;
  $('ruta-guardar').disabled = !rutaCambiada;
  const t = await rutaCargarTiempos();
  const calc = rutaCalcular(t);
  const sinUbicar = rutaLista.filter(x => !rutaPos(x.c)).length;
  if (!rutaMarcando) $('ruta-aviso').innerHTML = !rutaDeposito() ? '⚠ Falta cargar la ubicación del depósito.'
    : sinUbicar ? `⚠ ${sinUbicar} cliente${sinUbicar === 1 ? '' : 's'} sin ubicar en el mapa: tocá "📍 Ubicar" para buscarlo por su dirección, o arrastrá el punto en el mapa para corregirlo.` : '';
  $('ruta-lista').innerHTML = rutaLista.map((x, i) => {
    const c = x.c, k = calc[i], pos = rutaPos(c);
    const hecha = c.estado === 'hecha' ? '✓ ' : c.estado === 'retirada' ? '🚚 ' : '';
    return `<div class="ruta-parada${c.estado === 'hecha' ? ' hecha' : ''}">
      <span class="ruta-num">${i + 1}</span>
      <div class="ruta-info"><b>${hecha}${esc(c.cliente)}</b> <small>${esc(c.horario || 'sin horario')}</small>
        <div class="col-dir">${esc(c.direccion)}${c.localidad ? ' · ' + esc(c.localidad) : ''}${pos ? '' : ` · <button class="btn-chico" onclick="rutaUbicar(${c.punto_id}, this)">📍 Ubicar</button>`}</div>
        <div class="col-meta">${k.llega != null ? `<span class="${k.tarde ? 'ruta-tarde' : ''}">Llega ~${rutaHora(k.llega)}${k.tarde ? ' (tarde)' : ''}</span>` : 'Sin hora estimada'}${c.paquetes != null ? ` · ${c.paquetes} paq.` : ''}${c.confirmacion === 'confirmada' ? ' · ✓ confirmada' : ''}</div>
      </div>
      <div class="ruta-botones">
        <button class="icon-btn" onclick="rutaMover(${i}, -1)" ${i ? '' : 'disabled'} title="Subir" aria-label="Subir">▲</button>
        <button class="icon-btn" onclick="rutaMover(${i}, 1)" ${i < rutaLista.length - 1 ? '' : 'disabled'} title="Bajar" aria-label="Bajar">▼</button>
      </div>
    </div>
    ${k.vuelta ? `<div class="ruta-vuelta${k.vuelta.tarde ? ' tarde' : ''}">🏠 ${i === rutaLista.length - 1 ? 'Termina en el depósito' : 'Vuelve al depósito a descargar'}${k.vuelta.llega != null ? ` · llega ~${rutaHora(k.vuelta.llega)}` : ''}${k.vuelta.objetivo != null ? ` (esperado ${rutaHora(k.vuelta.objetivo)})` : ''}${k.vuelta.tarde ? ' ⚠ tarde' : ''}
        ${i < rutaLista.length - 1 ? `<button class="btn-chico" onclick="rutaVuelta(${i}, false)">Quitar vuelta</button>` : ''}</div>`
      : i < rutaLista.length - 1 ? `<button class="ruta-agregar-vuelta" onclick="rutaVuelta(${i}, true)">+ vuelve al depósito acá</button>` : ''}`;
  }).join('') || '<div class="empty-state"><p>Este chofer no tiene colectas este día.</p></div>';
  $('ruta-gmaps').innerHTML = rutaLinksMaps();
  rutaPintarMapa();
}

function rutaMover(i, d) {
  const j = i + d;
  if (j < 0 || j >= rutaLista.length) return;
  [rutaLista[i], rutaLista[j]] = [rutaLista[j], rutaLista[i]];
  rutaCambiada = true;
  rutaPintar();
}
function rutaVuelta(i, si) { rutaLista[i].vuelta = si; rutaCambiada = true; rutaPintar(); }

// Sugerencia: sale del depósito; entre las colectas de horario más temprano (dentro de
// RUTA_VENTANA_MIN) va a la más cercana. Vuelve a descargar cuando seguir haría llegar
// tarde al depósito lo que ya lleva (según la llegada estimada de cada cliente).
async function rutaSugerir() {
  const t = await rutaCargarTiempos();
  const ubicadas = rutaLista.filter(x => rutaPos(x.c) && x.c.estado === 'pendiente');
  const fijas = rutaLista.filter(x => x.c.estado !== 'pendiente');       // ya retiradas o en el depósito: van primero
  const sinUbicar = rutaLista.filter(x => !rutaPos(x.c) && x.c.estado === 'pendiente');
  const quedan = [...ubicadas];
  const orden = [];
  let desde = null, reloj = null;
  while (quedan.length) {
    const porHorario = [...quedan].sort((a, b) => (colMin(a.c.horario) ?? 1e9) - (colMin(b.c.horario) ?? 1e9));
    const primera = porHorario[0], temprano = colMin(primera.c.horario) ?? 1e9;
    const pool = quedan.filter(x => (colMin(x.c.horario) ?? 1e9) <= temprano + RUTA_VENTANA_MIN)
      .sort((a, b) => (rutaViaje(t, desde, a.c.id) ?? 1e9) - (rutaViaje(t, desde, b.c.id) ?? 1e9));
    // Pasar antes por otra solo si igual se llega a horario a la más temprana
    const llegaA = (x, reloj) => { const v = rutaViaje(t, desde, x.c.id); const h = colMin(x.c.horario); const l = (reloj ?? h ?? 0) + (reloj == null ? 0 : v ?? 0); return h != null && l < h ? h : l; };
    const elegida = pool.find(x => {
      if (x === primera) return true;
      const sale = llegaA(x, reloj) + RUTA_PARADA_MIN;
      const v = rutaViaje(t, x.c.id, primera.c.id);
      return v != null && sale + v <= temprano + COL_TOLERANCIA_MIN;
    }) || primera;
    reloj = llegaA(elegida, reloj) + RUTA_PARADA_MIN;
    quedan.splice(quedan.indexOf(elegida), 1);
    orden.push({ c: elegida.c, vuelta: false });
    desde = elegida.c.id;
  }
  // Las sin ubicar entran según su horario (antes de la primera ubicada que es más tarde)
  for (const x of sinUbicar.sort((a, b) => (colMin(a.c.horario) ?? 1e9) - (colMin(b.c.horario) ?? 1e9))) {
    const h = colMin(x.c.horario) ?? 1e9;
    const i = orden.findIndex(o => (colMin(o.c.horario) ?? 1e9) > h);
    orden.splice(i < 0 ? orden.length : i, 0, { c: x.c, vuelta: false });
  }
  rutaLista = [...fijas.map(x => ({ c: x.c, vuelta: false })), ...orden];
  // Vueltas: después de cada parada se prueba sumar la siguiente. Si volviendo recién
  // después de esa, lo que lleva llega tarde al depósito, vuelve antes (acá).
  for (let i = 0; i < rutaLista.length - 1; i++) {
    const siguiente = rutaLista[i + 1], antes = siguiente.vuelta;
    siguiente.vuelta = true;
    const tarde = rutaCalcular(t)[i + 1].vuelta.tarde;
    siguiente.vuelta = antes;
    if (!tarde) continue;
    rutaLista[i].vuelta = true;
    if (rutaCalcular(t)[i].vuelta.tarde) rutaLista[i].vuelta = false;   // ya llega tarde igual: no sirve volver
  }
  rutaCambiada = true;
  rutaPintar();
  toast('Ruta sugerida: revisala y guardala');
}

async function rutaGuardar(btn) {
  const listo = ocupado(btn, 'Guardando...');
  const res = await api({ action: 'col_ruta', fecha: colFecha, chofer_id: rutaChofer, lista: rutaLista.map(x => ({ id: x.c.id, vuelta: x.vuelta })) });
  listo();
  if (!res.ok) return toast('Error: ' + (res.error || 'No se pudo guardar'));
  rutaLista.forEach((x, i) => { x.c.orden = i + 1; x.c.vuelta = x.vuelta ? 1 : 0; });
  rutaCambiada = false;
  rutaPintar();
  toast('✓ Ruta guardada: el chofer la ve en ese orden');
}

// Recorrido en Google Maps, un link por tramo (del depósito hasta la próxima vuelta)
function rutaLinksMaps() {
  const dep = rutaDeposito();
  if (!dep) return '';
  const tramos = [[]];
  rutaLista.forEach((x, i) => { const p = rutaPos(x.c); if (p && x.c.estado === 'pendiente') tramos[tramos.length - 1].push(p); if (x.vuelta && i < rutaLista.length - 1) tramos.push([]); });
  const d = `${dep.lat},${dep.lng}`;
  return tramos.filter(t => t.length).map((t, i, todos) => {
    const url = `https://www.google.com/maps/dir/?api=1&origin=${d}&destination=${d}&travelmode=driving&waypoints=${encodeURIComponent(t.slice(0, 9).map(p => `${p.lat},${p.lng}`).join('|'))}`;
    return `<a class="btn-chico" href="${url}" target="_blank" rel="noopener">🗺 ${todos.length > 1 ? `Tramo ${i + 1}` : 'Ver ruta'} en Google Maps</a>`;
  }).join(' ');
}

// Busca la dirección del cliente en OpenStreetMap y la guarda
async function rutaUbicar(puntoId, btn) {
  const p = colPuntos.find(x => x.id === puntoId);
  if (!p) return;
  const listo = ocupado(btn, 'Buscando…');
  // Solo se acepta si cae en la localidad del cliente: mejor sin ubicar que en otro lado
  const calle = String(p.direccion).replace(/^(\D+\d+).*$/, '$1');
  const loc = normalizar(p.localidad || ''), caba = loc === 'caba';
  const donde = caba ? 'Ciudad Autónoma de Buenos Aires' : p.localidad ? `${p.localidad}, Buenos Aires` : 'Buenos Aires';
  let pos = null;
  try {
    const r = await (await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=3&countrycodes=ar&viewbox=-59.2,-34.3,-58.0,-35.0&bounded=1&q=${encodeURIComponent(`${calle}, ${donde}, Argentina`)}`)).json();
    const bien = r.find(x => { const dn = normalizar(x.display_name); return !loc || (caba ? dn.includes('comuna') : dn.includes(loc)); });
    if (bien) pos = { lat: Number(bien.lat), lng: Number(bien.lon) };
  } catch { /* sin conexión con el buscador */ }
  listo();
  if (!pos) {
    // Queda en "modo marcar": el próximo toque en el mapa es la ubicación de este cliente
    rutaMarcando = p;
    $('ruta-aviso').innerHTML = `📍 Tocá en el mapa dónde está <b>${esc(p.cliente)}</b> (${esc(p.direccion)}). <button class="btn-chico" onclick="rutaMarcando = null; rutaPintar()">Cancelar</button>`;
    return toast(`No encontré "${p.direccion}" en ${p.localidad || 'Buenos Aires'}`, { desc: 'Marcalo tocando el lugar en el mapa, o revisá cómo está escrita la dirección en "Clientes de colecta".' });
  }
  await rutaGuardarPosicion(p, pos);
}
async function rutaGuardarPosicion(p, pos) {
  const res = await api({ action: 'col_ubicar_punto', id: p.id, lat: pos.lat, lng: pos.lng });
  if (!res.ok) return toast('Error: ' + (res.error || 'No se pudo guardar'));
  p.lat = pos.lat; p.lng = pos.lng;
  rutaTiempos = null;
  toast(`✓ ${p.cliente} ubicado en el mapa`);
  rutaPintar();
}

async function rutaPintarMapa() {
  try { await colCargarLeaflet(); } catch { return; }
  if (!rutaMapa) {
    rutaMapa = L.map('ruta-mapa').setView([-34.55, -58.5], 11);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '&copy; OpenStreetMap' }).addTo(rutaMapa);
    rutaCapa = L.layerGroup().addTo(rutaMapa);
    rutaMapa.on('click', (e) => {
      if (!rutaMarcando) return;
      const p = rutaMarcando;
      rutaMarcando = null;
      rutaGuardarPosicion(p, { lat: e.latlng.lat, lng: e.latlng.lng });
    });
  }
  setTimeout(() => rutaMapa.invalidateSize(), 50);
  rutaCapa.clearLayers();
  const dep = rutaDeposito();
  const puntos = [];
  if (dep) {
    L.marker([dep.lat, dep.lng], { icon: L.divIcon({ className: 'col-mapa-deposito', html: '🏠', iconSize: [28, 28] }) }).bindTooltip('Depósito').addTo(rutaCapa);
    puntos.push([dep.lat, dep.lng]);
  }
  let linea = dep ? [[dep.lat, dep.lng]] : [];
  rutaLista.forEach((x, i) => {
    const pos = rutaPos(x.c);
    if (!pos) return;
    const m = L.marker([pos.lat, pos.lng], { draggable: true, icon: L.divIcon({ className: 'ruta-marca' + (x.c.estado === 'hecha' ? ' hecha' : ''), html: String(i + 1), iconSize: [26, 26] }) })
      .bindTooltip(`<b>${i + 1}. ${esc(x.c.cliente)}</b><br>${esc(x.c.direccion)}`).addTo(rutaCapa);
    m.on('dragend', () => {
      const p = rutaPunto(x.c), q = m.getLatLng();
      if (confirm(`¿Guardar la nueva ubicación de ${p.cliente}?`)) rutaGuardarPosicion(p, { lat: q.lat, lng: q.lng });
      else rutaPintarMapa();
    });
    puntos.push([pos.lat, pos.lng]);
    linea.push([pos.lat, pos.lng]);
    if (x.vuelta && dep) linea.push([dep.lat, dep.lng]);
  });
  if (dep && linea.length > 1) linea.push([dep.lat, dep.lng]);
  if (linea.length > 1) L.polyline(linea, { color: '#2563eb', weight: 3, opacity: 0.7, dashArray: '6 6' }).addTo(rutaCapa);
  if (puntos.length > 1) rutaMapa.fitBounds(puntos, { padding: [30, 30], maxZoom: 14 });
  else if (puntos.length) rutaMapa.setView(puntos[0], 13);
}
