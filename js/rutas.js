// ═══ COLECTAS · RUTAS (por viajes) ═══
// Cada chofer hace el día en viajes: un viaje son las colectas que hace antes de
// volver al depósito a descargar. El sistema arma los viajes juntando las colectas
// con la misma llegada esperada al depósito (la columna LLEGADA de la planilla) y
// las ordena por horario; la oficina solo pasa colectas de un viaje a otro.
// Se guarda en cada colecta: orden (posición en el día) y vuelta (1 = la última
// del viaje). El chofer las ve en ese orden, con "Volvé al depósito" entre viajes.
//
// Horas estimadas: tiempos de manejo del servicio público de rutas de
// OpenStreetMap (OSRM); si no contesta, línea recta × 1,3 a 25 km/h. Sin tránsito.

const RUTA_PARADA_MIN = 10;      // minutos en cada cliente
const RUTA_DESCARGA_MIN = 10;    // minutos en el depósito cuando vuelve a descargar
const RUTA_JUNTAR_MIN = 30;      // llegadas esperadas a menos de 30 min entre sí van en el mismo viaje

let rutaChofer = null;           // chofer elegido (0 = "Sin asignar")
let rutaViajes = [];             // [[colecta, …], …] del chofer elegido
let rutaCambiada = false;
let rutaVerMapa = false;
let rutaMapa = null, rutaCapa = null;
let rutaTiempos = null;          // { clave, dur: [[min]], idx } entre depósito y paradas
let rutaMarcando = null;         // cliente que se está ubicando a mano (el próximo toque en el mapa)

const rutaDeposito = () => {
  const d = String(window.COL_DEPOSITO || '').split(',').map(Number);
  return d.length === 2 && d.every(Number.isFinite) ? { lat: d[0], lng: d[1] } : null;
};
const rutaPunto = c => colPuntos.find(p => p.id === c.punto_id) || {};
const rutaPos = c => { const p = rutaPunto(c); return p.lat != null && p.lng != null ? { lat: Number(p.lat), lng: Number(p.lng) } : null; };
const rutaHora = min => min == null ? '—' : `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(Math.round(min) % 60).padStart(2, '0')}`;
const rutaKm = (a, b) => { const r = Math.PI / 180, x = (b.lng - a.lng) * r * Math.cos((a.lat + b.lat) * r / 2), y = (b.lat - a.lat) * r; return Math.sqrt(x * x + y * y) * 6371; };
// Colectas del día que se rutean (no las que no se hacen ni las rechazadas)
const rutaActivas = () => colDia.filter(c => c.estado !== 'no' && c.confirmacion !== 'rechazada');
const rutaSinAsignar = () => rutaActivas().filter(c => !c.chofer_id);
const rutaDeChofer = id => rutaActivas().filter(c => c.chofer_id === id);
const rutaPlano = () => rutaViajes.flat();

async function colCargarRutas() {
  const res = await api({ action: 'col_dia', fecha: colFecha });
  if (!res.ok) { $('ruta-cuerpo').innerHTML = `<div class="empty-state"><p>${esc(res.error || 'No se pudo cargar')}</p></div>`; return; }
  colDia = res.colectas;
  $('ruta-fecha').textContent = $('col-fecha-txt').textContent;
  const delDia = rutaChoferesDelDia();
  if (rutaChofer === null || (rutaChofer && !colChofer(rutaChofer))) rutaChofer = delDia.length ? delDia[0].id : 0;
  rutaPintarSelector();
  rutaArmar();
}

// Choferes (no logísticas externas) que tienen colectas ese día
function rutaChoferesDelDia() {
  return [...new Set(rutaActivas().filter(c => c.chofer_id).map(c => c.chofer_id))]
    .map(id => colChofer(id)).filter(ch => ch && !Number(ch.externa))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
}

function rutaPintarSelector() {
  const delDia = rutaChoferesDelDia();
  const otros = colChoferes.filter(ch => ch.activo && !Number(ch.externa) && !delDia.some(d => d.id === ch.id));
  $('ruta-chofer').innerHTML = '<option value="" disabled>Elegí un chofer…</option>'
    + `<optgroup label="Con colectas este día">${delDia.map(ch => `<option value="${ch.id}">${esc(ch.nombre)} (${rutaDeChofer(ch.id).length})</option>`).join('')}</optgroup>`
    + (otros.length ? `<optgroup label="Sin colectas">${otros.map(ch => `<option value="${ch.id}">${esc(ch.nombre)}</option>`).join('')}</optgroup>` : '');
  $('ruta-chofer').value = rutaChofer ? String(rutaChofer) : '';
  const n = rutaSinAsignar().length;
  $('ruta-sin').innerHTML = `Sin asignar <b>${n}</b>`;
  $('ruta-sin').classList.toggle('on', rutaChofer === 0);
  $('ruta-sin').classList.toggle('hay', n > 0);
}

function rutaElegir(id) {
  if (rutaCambiada && !confirm('Hay cambios sin guardar. ¿Seguís igual?')) { rutaPintarSelector(); return; }
  rutaChofer = id;
  rutaPintarSelector();
  rutaArmar();
}

// Los viajes guardados (orden > 0, cortados en cada vuelta) o, si no hay, los automáticos
function rutaArmar() {
  rutaCambiada = false;
  if (!rutaChofer) { rutaViajes = []; rutaPintar(); return; }
  const mias = rutaDeChofer(rutaChofer);
  if (mias.some(c => Number(c.orden) > 0)) {
    const ordenadas = [...mias].sort((a, b) => (a.orden || 1e9) - (b.orden || 1e9) || (colMin(a.horario) ?? 1e9) - (colMin(b.horario) ?? 1e9));
    rutaViajes = [[]];
    ordenadas.forEach((c, i) => { rutaViajes[rutaViajes.length - 1].push(c); if (Number(c.vuelta) && i < ordenadas.length - 1) rutaViajes.push([]); });
  } else rutaViajes = rutaViajesAutomaticos(mias);
  rutaPintar();
}

// Viajes automáticos: juntos los que tienen la misma llegada esperada al depósito (o a
// menos de RUTA_JUNTAR_MIN de la primera del viaje). Los que no la tienen van al primer
// viaje que vuelve después de su horario.
function rutaViajesAutomaticos(colectas) {
  const conLlegada = colectas.filter(c => colMin(c.llegada_prog) != null).sort((a, b) => colMin(a.llegada_prog) - colMin(b.llegada_prog));
  const viajes = [], llegadas = [];
  for (const c of conLlegada) {
    const l = colMin(c.llegada_prog);
    if (!llegadas.length || l - llegadas[llegadas.length - 1] > RUTA_JUNTAR_MIN) { llegadas.push(l); viajes.push([]); }
    viajes[viajes.length - 1].push(c);
  }
  for (const c of colectas.filter(c => colMin(c.llegada_prog) == null)) {
    const h = colMin(c.horario) ?? 0;
    const i = llegadas.findIndex(l => l > h);
    if (i >= 0) viajes[i].push(c); else if (viajes.length) viajes[viajes.length - 1].push(c); else viajes.push([c]);
  }
  return viajes.filter(v => v.length).map(rutaOrdenarViaje);
}

// Dentro de un viaje: por horario; con el mismo horario, primero la más cercana a la anterior
function rutaOrdenarViaje(viaje) {
  const quedan = [...viaje].sort((a, b) => (colMin(a.horario) ?? 1e9) - (colMin(b.horario) ?? 1e9));
  const out = [];
  let desde = rutaDeposito();
  while (quedan.length) {
    const h = colMin(quedan[0].horario);
    const mismos = quedan.filter(c => colMin(c.horario) === h);
    mismos.sort((a, b) => (desde && rutaPos(a) ? rutaKm(desde, rutaPos(a)) : 1e9) - (desde && rutaPos(b) ? rutaKm(desde, rutaPos(b)) : 1e9));
    const elegida = mismos[0];
    quedan.splice(quedan.indexOf(elegida), 1);
    out.push(elegida);
    if (rutaPos(elegida)) desde = rutaPos(elegida);
  }
  return out;
}

function rutaRearmar() {
  rutaViajes = rutaViajesAutomaticos(rutaPlano());
  rutaCambiada = true;
  rutaPintar();
  toast('Viajes armados por llegada al depósito: revisalos y guardá');
}

// Pasa una colecta a otro viaje (n = 'nuevo' crea uno al final)
function rutaMoverA(id, n) {
  const c = rutaPlano().find(x => x.id === id);
  const destino = n === 'nuevo' ? null : rutaViajes[Number(n)];
  rutaViajes = rutaViajes.map(v => v.filter(x => x.id !== id));
  if (!destino) rutaViajes.push([c]);
  else {
    const v = rutaViajes[Number(n)], h = colMin(c.horario) ?? 1e9;
    const i = v.findIndex(x => (colMin(x.horario) ?? 1e9) > h);
    v.splice(i < 0 ? v.length : i, 0, c);
  }
  rutaViajes = rutaViajes.filter(v => v.length);
  rutaCambiada = true;
  rutaPintar();
}

// Cambia el orden dentro del viaje (d = -1 sube, 1 baja)
function rutaSubir(v, j, d) {
  const viaje = rutaViajes[v], k = j + d;
  if (k < 0 || k >= viaje.length) return;
  [viaje[j], viaje[k]] = [viaje[k], viaje[j]];
  rutaCambiada = true;
  rutaPintar();
}

// Asigna una colecta a un chofer (o la saca: chofer = '')
async function rutaAsignar(id, chofer, btn) {
  if (rutaCambiada && !confirm('Hay cambios sin guardar en los viajes. Al asignar se pierden. ¿Seguís?')) return;
  const listo = btn ? ocupado(btn, '…') : () => {};
  const res = await api({ action: 'col_guardar', id, chofer_id: chofer || '' });
  listo();
  if (!res.ok) return toast('Error: ' + (res.error || 'No se pudo asignar'));
  const i = colDia.findIndex(x => x.id === id);
  if (i >= 0) colDia[i] = res.colecta;
  const ch = colChofer(Number(chofer));
  toast(ch ? `✓ ${res.colecta.cliente} → ${ch.nombre}` : `✓ ${res.colecta.cliente} quedó sin asignar`);
  rutaPintarSelector();
  rutaArmar();
}

// ── TIEMPOS ──
// Tiempos de manejo entre el depósito y todas las paradas ubicadas (una sola consulta)
async function rutaCargarTiempos() {
  const dep = rutaDeposito();
  const ubicadas = rutaPlano().filter(c => rutaPos(c));
  if (!dep || !ubicadas.length) return null;
  const puntos = [dep, ...ubicadas.map(c => rutaPos(c))];
  const clave = puntos.map(p => `${p.lng.toFixed(5)},${p.lat.toFixed(5)}`).join(';');
  if (rutaTiempos && rutaTiempos.clave === clave) return rutaTiempos;
  const ids = ['dep', ...ubicadas.map(c => c.id)];
  let dur;
  try {
    const ctl = new AbortController(); setTimeout(() => ctl.abort(), 8000);
    const j = await (await fetch(`https://router.project-osrm.org/table/v1/driving/${clave}?annotations=duration`, { signal: ctl.signal })).json();
    if (j.code !== 'Ok') throw new Error(j.code);
    dur = j.durations.map(f => f.map(s => s / 60));
  } catch {
    dur = puntos.map(a => puntos.map(b => rutaKm(a, b) * 1.3 / 25 * 60));
  }
  rutaTiempos = { clave, dur, idx: Object.fromEntries(ids.map((id, i) => [id, i])) };
  return rutaTiempos;
}
const rutaViaje = (t, a, b) => (t && t.idx[a] != null && t.idx[b] != null) ? t.dur[t.idx[a]][t.idx[b]] : null;

// Horas estimadas de cada viaje: llega a la primera a su horario (o, si viene de otro
// viaje, cuando puede), sigue en orden y vuelve al depósito después de la última.
// tarde = vuelve después de la llegada esperada al depósito.
function rutaCalcularViajes(t) {
  let libre = null;                    // a qué hora queda libre en el depósito tras el viaje anterior
  return rutaViajes.map(viaje => {
    let desde = 'dep', reloj = libre, perdido = false;
    const paradas = viaje.map(c => {
      const h = colMin(c.horario);
      const v = rutaPos(c) ? rutaViaje(t, desde, c.id) : null;
      let llega = null;
      if (!perdido) {
        if (reloj == null) llega = h;                          // primera del día: llega a su horario
        else if (v != null) llega = reloj + v;
        if (llega != null && h != null && llega < h) llega = h; // si llega antes, espera
      }
      if (llega == null) perdido = true; else reloj = llega + RUTA_PARADA_MIN;
      if (rutaPos(c)) desde = c.id;
      return { llega, tarde: llega != null && h != null && llega > h + COL_TOLERANCIA_MIN };
    });
    const v = rutaViaje(t, desde, 'dep');
    const vuelve = !perdido && reloj != null && v != null ? reloj + v : null;
    const esperado = Math.min(...viaje.map(c => colMin(c.llegada_prog)).filter(m => m != null));
    libre = vuelve != null ? vuelve + RUTA_DESCARGA_MIN : null;
    return { paradas, vuelve, esperado: Number.isFinite(esperado) ? esperado : null,
      tarde: vuelve != null && Number.isFinite(esperado) && vuelve > esperado + COL_TOLERANCIA_MIN };
  });
}

// ── PANTALLA ──
async function rutaPintar() {
  if (!rutaChofer) return rutaPintarSinAsignar();
  $('ruta-guardar').hidden = false; $('ruta-rearmar').hidden = false;
  $('ruta-guardar').disabled = !rutaCambiada;
  const t = await rutaCargarTiempos();
  const calc = rutaCalcularViajes(t);
  const sinUbicar = rutaPlano().filter(c => !rutaPos(c)).length;
  if (!rutaMarcando) $('ruta-aviso').innerHTML = sinUbicar ? `⚠ ${sinUbicar} cliente${sinUbicar === 1 ? '' : 's'} sin ubicar en el mapa: tocá "📍 Ubicar" para calcular sus horarios.` : '';
  const opcionesViaje = (i) => rutaViajes.map((_, j) => `<option value="${j}"${j === i ? ' selected' : ''}>Viaje ${j + 1}</option>`).join('') + '<option value="nuevo">+ Nuevo viaje</option>';
  $('ruta-cuerpo').innerHTML = rutaViajes.map((viaje, i) => {
    const k = calc[i];
    return `<div class="viaje${k.tarde ? ' tarde' : ''}">
      <div class="viaje-cab">
        <b>Viaje ${i + 1}</b>
        <span>${viaje.length} colecta${viaje.length === 1 ? '' : 's'}</span>
        <span class="viaje-vuelve">${k.vuelve != null ? `vuelve ~${rutaHora(k.vuelve)}` : ''}${k.esperado != null ? ` (esperado ${rutaHora(k.esperado)})` : ''}${k.tarde ? ' ⚠ tarde' : ''}</span>
        ${rutaLinkMaps(viaje)}
      </div>
      ${viaje.map((c, j) => {
        const p = k.paradas[j];
        const icono = c.estado === 'hecha' ? '✓ ' : c.estado === 'retirada' ? '🚚 ' : '';
        return `<div class="viaje-fila${c.estado === 'hecha' ? ' hecha' : ''}">
          <span class="viaje-hora"><span class="viaje-n">${j + 1}</span>${esc(c.horario || '—')}</span>
          <span class="viaje-cli"><b>${icono}${esc(c.cliente)}${c.ld_detalle && c.ld_detalle.includes(' · ') ? ` <small>(${c.ld_detalle.split(' · ').length} clientes)</small>` : ''}</b><small>${esc(c.localidad || c.direccion)}${p.tarde ? ` · <span class="ruta-tarde">llega ~${rutaHora(p.llega)}</span>` : ''}${rutaPos(c) ? '' : ` · <button class="btn-link" onclick="rutaUbicar(${c.punto_id}, this)">📍 Ubicar</button>`}</small></span>
          <span class="viaje-flechas">
            <button class="icon-btn" onclick="rutaSubir(${i}, ${j}, -1)" ${j ? '' : 'disabled'} title="Ir antes" aria-label="Ir antes">▲</button>
            <button class="icon-btn" onclick="rutaSubir(${i}, ${j}, 1)" ${j < viaje.length - 1 ? '' : 'disabled'} title="Ir después" aria-label="Ir después">▼</button>
          </span>
          <select class="viaje-mover" onchange="rutaMoverA(${c.id}, this.value)" aria-label="Viaje">${opcionesViaje(i)}</select>
          ${c.estado === 'pendiente' ? `<button class="icon-btn ruta-sacar" onclick="rutaAsignar(${c.id}, '', this)" title="Sacarle esta colecta (queda sin asignar)" aria-label="Sacar">✕</button>` : '<span class="ruta-sacar"></span>'}
        </div>`;
      }).join('')}
    </div>`;
  }).join('') || '<div class="empty-state"><p>Este chofer no tiene colectas este día.</p></div>';
  $('ruta-cuerpo').insertAdjacentHTML('beforeend', rutaSumarHtml());
  if (rutaVerMapa) rutaPintarMapa();
}

// "+ Sumarle una colecta": las sin asignar y, aparte, las pendientes de otros choferes
function rutaSumarHtml() {
  const porHorario = (a, b) => (colMin(a.horario) ?? 1e9) - (colMin(b.horario) ?? 1e9);
  const sin = rutaSinAsignar().sort(porHorario);
  const otras = rutaActivas().filter(c => c.chofer_id && c.chofer_id !== rutaChofer && c.estado === 'pendiente').sort(porHorario);
  if (!sin.length && !otras.length) return '';
  const op = c => `<option value="${c.id}">${esc(c.horario || '—')} · ${esc(c.cliente)} · ${esc(c.localidad || c.direccion)}${c.chofer_id ? ` (${esc((colChofer(c.chofer_id) || {}).nombre || '')})` : ''}</option>`;
  return `<div class="ruta-sumar">
    <select onchange="if (this.value) rutaAsignar(Number(this.value), rutaChofer)" aria-label="Sumarle una colecta">
      <option value="">+ Sumarle una colecta…</option>
      ${sin.length ? `<optgroup label="Sin asignar">${sin.map(op).join('')}</optgroup>` : ''}
      ${otras.length ? `<optgroup label="De otros choferes (se la pasás)">${otras.map(op).join('')}</optgroup>` : ''}
    </select></div>`;
}

// "Sin asignar": las colectas del día sin chofer, para repartirlas
function rutaPintarSinAsignar() {
  $('ruta-guardar').hidden = true; $('ruta-rearmar').hidden = true;
  const lista = rutaSinAsignar().sort((a, b) => (colMin(a.horario) ?? 1e9) - (colMin(b.horario) ?? 1e9));
  if (!rutaMarcando) $('ruta-aviso').innerHTML = '';
  const opciones = colChoferes.filter(ch => ch.activo && !Number(ch.externa)).map(ch => `<option value="${ch.id}">${esc(ch.nombre)}</option>`).join('');
  $('ruta-cuerpo').innerHTML = lista.length ? `<div class="viaje">${lista.map(c => `<div class="viaje-fila">
      <span class="viaje-hora">${esc(c.horario || '—')}</span>
      <span class="viaje-cli"><b>${esc(c.cliente)}</b><small>${esc(c.localidad || c.direccion)}</small></span>
      <select class="viaje-mover" onchange="if (this.value) rutaAsignar(${c.id}, this.value)" aria-label="Asignar chofer"><option value="">Asignar a…</option>${opciones}</select>
    </div>`).join('')}</div>` : '<div class="empty-state"><p>✓ Todas las colectas del día tienen chofer.</p></div>';
  if (rutaVerMapa) rutaPintarMapa();
}

function rutaMostrarMapa() {
  rutaVerMapa = !rutaVerMapa;
  $('ruta-mapa').hidden = !rutaVerMapa;
  $('ruta-ver-mapa').textContent = rutaVerMapa ? 'Ocultar mapa' : '🗺 Ver en el mapa';
  if (rutaVerMapa) rutaPintarMapa();
}

async function rutaGuardar(btn) {
  const lista = [];
  rutaViajes.forEach((v, i) => v.forEach((c, j) => lista.push({ id: c.id, vuelta: j === v.length - 1 && i < rutaViajes.length - 1 })));
  const listo = ocupado(btn, 'Guardando...');
  const res = await api({ action: 'col_ruta', fecha: colFecha, chofer_id: rutaChofer, lista });
  listo();
  if (!res.ok) return toast('Error: ' + (res.error || 'No se pudo guardar'));
  lista.forEach((x, i) => { const c = colDia.find(k => k.id === x.id); if (c) { c.orden = i + 1; c.vuelta = x.vuelta ? 1 : 0; } });
  rutaCambiada = false;
  rutaPintar();
  toast('✓ Guardado: el chofer ve sus colectas en ese orden');
}

// Recorrido del viaje en Google Maps: sale y vuelve al depósito
function rutaLinkMaps(viaje) {
  const dep = rutaDeposito();
  const pts = viaje.filter(c => c.estado === 'pendiente').map(rutaPos).filter(Boolean);
  if (!dep || !pts.length) return '';
  const d = `${dep.lat},${dep.lng}`;
  const url = `https://www.google.com/maps/dir/?api=1&origin=${d}&destination=${d}&travelmode=driving&waypoints=${encodeURIComponent(pts.slice(0, 9).map(p => `${p.lat},${p.lng}`).join('|'))}`;
  return `<a class="viaje-maps" href="${url}" target="_blank" rel="noopener" title="Abrir este viaje en Google Maps">🗺 Google Maps</a>`;
}

// ── UBICAR CLIENTES ──
// Busca la dirección en OpenStreetMap; solo se acepta si cae en la localidad del cliente
async function rutaUbicar(puntoId, btn) {
  const p = colPuntos.find(x => x.id === puntoId);
  if (!p) return;
  const listo = ocupado(btn, 'Buscando…');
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
    if (!rutaVerMapa) rutaMostrarMapa();
    $('ruta-aviso').innerHTML = `📍 No encontré "${esc(p.direccion)}" en ${esc(p.localidad || 'Buenos Aires')}. Tocá en el mapa dónde está <b>${esc(p.cliente)}</b>. <button class="btn-chico" onclick="rutaMarcando = null; rutaPintar()">Cancelar</button>`;
    return;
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

// ── MAPA (opcional) ──
// Los viajes del chofer elegido numerados; grises las sin asignar y puntitos las de
// otros choferes. Tocando una gris o de otro chofer se le asigna al elegido.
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
  const elegido = rutaChofer ? colChofer(rutaChofer) : null;
  for (const c of rutaActivas()) {
    const pos = rutaPos(c);
    if (!pos || (rutaChofer && c.chofer_id === rutaChofer)) continue;
    const sin = !c.chofer_id;
    const dueño = sin ? 'Sin asignar' : (colChofer(c.chofer_id) || {}).nombre || '';
    const m = L.circleMarker([pos.lat, pos.lng], { radius: sin ? 8 : 5, color: sin ? '#475569' : '#94a3b8', weight: 2, fillColor: sin ? '#cbd5e1' : '#e2e8f0', fillOpacity: 0.9 })
      .bindTooltip(`<b>${esc(c.cliente)}</b> ${esc(c.horario || '')}<br>${esc(dueño)}`).addTo(rutaCapa);
    if (elegido && c.estado === 'pendiente') m.bindPopup(`<b>${esc(c.cliente)}</b> ${esc(c.horario || '')}<br><small>${esc(c.direccion)} · ${esc(dueño)}</small><br>
      <button class="btn-chico primario" style="margin-top:6px" onclick="rutaMapa.closePopup(); rutaAsignar(${c.id}, ${elegido.id})">${sin ? 'Asignar' : 'Pasar'} a ${esc(elegido.nombre)}</button>`);
    if (!rutaChofer && sin) puntos.push([pos.lat, pos.lng]);
  }
  let n = 0;
  rutaViajes.forEach((viaje, v) => {
    const linea = dep ? [[dep.lat, dep.lng]] : [];
    viaje.forEach(c => {
      n++;
      const pos = rutaPos(c);
      if (!pos) return;
      const m = L.marker([pos.lat, pos.lng], { draggable: true, icon: L.divIcon({ className: 'ruta-marca v' + (v % 4) + (c.estado === 'hecha' ? ' hecha' : ''), html: String(n), iconSize: [26, 26] }) })
        .bindTooltip(`<b>Viaje ${v + 1} · ${esc(c.cliente)}</b><br>${esc(c.direccion)}`).addTo(rutaCapa);
      m.on('dragend', () => {
        const p = rutaPunto(c), q = m.getLatLng();
        if (confirm(`¿Guardar la nueva ubicación de ${p.cliente}?`)) rutaGuardarPosicion(p, { lat: q.lat, lng: q.lng });
        else rutaPintarMapa();
      });
      puntos.push([pos.lat, pos.lng]);
      linea.push([pos.lat, pos.lng]);
    });
    if (dep) linea.push([dep.lat, dep.lng]);
    if (linea.length > 2) L.polyline(linea, { color: ['#2563eb', '#059669', '#d97706', '#7c3aed'][v % 4], weight: 3, opacity: 0.7, dashArray: '6 6' }).addTo(rutaCapa);
  });
  if (puntos.length > 1) rutaMapa.fitBounds(puntos, { padding: [30, 30], maxZoom: 14 });
  else if (puntos.length) rutaMapa.setView(puntos[0], 13);
}
