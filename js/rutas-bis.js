// (Copia de js/rutas.js para Colectas bis)
// ═══ COLECTAS BIS · RUTAS (por viajes) ═══
// Cada chofer hace el día en viajes: un viaje son las colectas que hace antes de
// volver al depósito a descargar. El sistema arma los viajes juntando las colectas
// con la misma llegada esperada al depósito (la columna LLEGADA de la planilla) y
// las ordena por horario; la oficina solo pasa colectas de un viaje a otro.
// Se guarda en cada colecta: orden (posición en el día) y vuelta (1 = la última
// del viaje). El chofer las ve en ese orden, con "Volvé al depósito" entre viajes.
//
// Horas estimadas: tiempos de manejo del servicio público de rutas de
// OpenStreetMap (OSRM); si no contesta, línea recta × 1,3 a 25 km/h. Sin tránsito.

const RBI_PARADA_MIN = 10;      // minutos en cada cliente
const RBI_DESCARGA_MIN = 10;    // minutos en el depósito cuando vuelve a descargar
const RBI_JUNTAR_MIN = 30;      // llegadas esperadas a menos de 30 min entre sí van en el mismo viaje

let rbiChofer = null;           // chofer elegido (0 = "Sin asignar")
let rbiViajes = [];             // [[colecta, …], …] del chofer elegido
let rbiCambiada = false;
let rbiVerMapa = false;
let rbiMapa = null, rbiCapa = null;
let rbiTiempos = null;          // { clave, dur: [[min]], idx } entre depósito y paradas
let rbiMarcando = null;         // cliente que se está ubicando a mano (el próximo toque en el mapa)

const rbiDeposito = () => {
  const d = String(window.CBI_DEPOSITO || '').split(',').map(Number);
  return d.length === 2 && d.every(Number.isFinite) ? { lat: d[0], lng: d[1] } : null;
};
const rbiPunto = c => cbiPuntos.find(p => p.id === c.punto_id) || {};
const rbiPos = c => { const p = rbiPunto(c); return p.lat != null && p.lng != null ? { lat: Number(p.lat), lng: Number(p.lng) } : null; };
const rbiHora = min => min == null ? '—' : `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(Math.round(min) % 60).padStart(2, '0')}`;
const rbiKm = (a, b) => { const r = Math.PI / 180, x = (b.lng - a.lng) * r * Math.cos((a.lat + b.lat) * r / 2), y = (b.lat - a.lat) * r; return Math.sqrt(x * x + y * y) * 6371; };
// Colectas del día que se rutean (no las que no se hacen ni las rechazadas)
const rbiActivas = () => cbiDia.filter(c => c.estado !== 'no' && c.confirmacion !== 'rechazada');
const rbiSinAsignar = () => rbiActivas().filter(c => !c.chofer_id);
const rbiDeChofer = id => rbiActivas().filter(c => c.chofer_id === id);
const rbiPlano = () => rbiViajes.flat();

async function cbiCargarRutas() {
  const res = await api({ action: 'cbis_dia', fecha: cbiFecha });
  if (!res.ok) { $('rbi-cuerpo').innerHTML = `<div class="empty-state"><p>${esc(res.error || 'No se pudo cargar')}</p></div>`; return; }
  cbiDia = res.colectas;
  $('rbi-fecha').textContent = $('cbi-fecha-txt').textContent;
  const delDia = rbiChoferesDelDia();
  if (rbiChofer === null || (rbiChofer && !cbiChofer(rbiChofer))) rbiChofer = delDia.length ? delDia[0].id : 0;
  rbiPintarSelector();
  rbiArmar();
}

// Choferes (no logísticas externas) que tienen colectas ese día
function rbiChoferesDelDia() {
  return [...new Set(rbiActivas().filter(c => c.chofer_id).map(c => c.chofer_id))]
    .map(id => cbiChofer(id)).filter(ch => ch && !Number(ch.externa))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
}

function rbiPintarSelector() {
  const delDia = rbiChoferesDelDia();
  const otros = cbiChoferes.filter(ch => ch.activo && !Number(ch.externa) && !delDia.some(d => d.id === ch.id));
  $('rbi-chofer').innerHTML = '<option value="" disabled>Elegí un chofer…</option>'
    + `<optgroup label="Con colectas este día">${delDia.map(ch => `<option value="${ch.id}">${esc(ch.nombre)} (${rbiDeChofer(ch.id).length})</option>`).join('')}</optgroup>`
    + (otros.length ? `<optgroup label="Sin colectas">${otros.map(ch => `<option value="${ch.id}">${esc(ch.nombre)}</option>`).join('')}</optgroup>` : '');
  $('rbi-chofer').value = rbiChofer ? String(rbiChofer) : '';
  const n = rbiSinAsignar().length;
  $('rbi-sin').innerHTML = `Sin asignar <b>${n}</b>`;
  $('rbi-sin').classList.toggle('on', rbiChofer === 0);
  $('rbi-sin').classList.toggle('hay', n > 0);
}

function rbiElegir(id) {
  if (rbiCambiada && !confirm('Hay cambios sin guardar. ¿Seguís igual?')) { rbiPintarSelector(); return; }
  rbiChofer = id;
  rbiPintarSelector();
  rbiArmar();
}

// Los viajes guardados (orden > 0, cortados en cada vuelta) o, si no hay, los automáticos
function rbiArmar() {
  rbiCambiada = false;
  if (!rbiChofer) { rbiViajes = []; rbiPintar(); return; }
  const mias = rbiDeChofer(rbiChofer);
  if (mias.some(c => Number(c.orden) > 0)) {
    const ordenadas = [...mias].sort((a, b) => (a.orden || 1e9) - (b.orden || 1e9) || (cbiMin(a.horario) ?? 1e9) - (cbiMin(b.horario) ?? 1e9));
    rbiViajes = [[]];
    ordenadas.forEach((c, i) => { rbiViajes[rbiViajes.length - 1].push(c); if (Number(c.vuelta) && i < ordenadas.length - 1) rbiViajes.push([]); });
  } else rbiViajes = rbiViajesAutomaticos(mias);
  rbiPintar();
}

// Viajes automáticos: juntos los que tienen la misma llegada esperada al depósito (o a
// menos de RBI_JUNTAR_MIN de la primera del viaje). Los que no la tienen van al primer
// viaje que vuelve después de su horario.
function rbiViajesAutomaticos(colectas) {
  const conLlegada = colectas.filter(c => cbiMin(c.llegada_prog) != null).sort((a, b) => cbiMin(a.llegada_prog) - cbiMin(b.llegada_prog));
  const viajes = [], llegadas = [];
  for (const c of conLlegada) {
    const l = cbiMin(c.llegada_prog);
    if (!llegadas.length || l - llegadas[llegadas.length - 1] > RBI_JUNTAR_MIN) { llegadas.push(l); viajes.push([]); }
    viajes[viajes.length - 1].push(c);
  }
  for (const c of colectas.filter(c => cbiMin(c.llegada_prog) == null)) {
    const h = cbiMin(c.horario) ?? 0;
    const i = llegadas.findIndex(l => l > h);
    if (i >= 0) viajes[i].push(c); else if (viajes.length) viajes[viajes.length - 1].push(c); else viajes.push([c]);
  }
  return viajes.filter(v => v.length).map(rbiOrdenarViaje);
}

// Dentro de un viaje: por horario; con el mismo horario, primero la más cercana a la anterior
function rbiOrdenarViaje(viaje) {
  const quedan = [...viaje].sort((a, b) => (cbiMin(a.horario) ?? 1e9) - (cbiMin(b.horario) ?? 1e9));
  const out = [];
  let desde = rbiDeposito();
  while (quedan.length) {
    const h = cbiMin(quedan[0].horario);
    const mismos = quedan.filter(c => cbiMin(c.horario) === h);
    mismos.sort((a, b) => (desde && rbiPos(a) ? rbiKm(desde, rbiPos(a)) : 1e9) - (desde && rbiPos(b) ? rbiKm(desde, rbiPos(b)) : 1e9));
    const elegida = mismos[0];
    quedan.splice(quedan.indexOf(elegida), 1);
    out.push(elegida);
    if (rbiPos(elegida)) desde = rbiPos(elegida);
  }
  return out;
}

function rbiRearmar() {
  rbiViajes = rbiViajesAutomaticos(rbiPlano());
  rbiCambiada = true;
  rbiPintar();
  toast('Viajes armados por llegada al depósito: revisalos y guardá');
}

// Pasa una colecta a otro viaje (n = 'nuevo' crea uno al final)
function rbiMoverA(id, n) {
  const c = rbiPlano().find(x => x.id === id);
  const destino = n === 'nuevo' ? null : rbiViajes[Number(n)];
  rbiViajes = rbiViajes.map(v => v.filter(x => x.id !== id));
  if (!destino) rbiViajes.push([c]);
  else {
    const v = rbiViajes[Number(n)], h = cbiMin(c.horario) ?? 1e9;
    const i = v.findIndex(x => (cbiMin(x.horario) ?? 1e9) > h);
    v.splice(i < 0 ? v.length : i, 0, c);
  }
  rbiViajes = rbiViajes.filter(v => v.length);
  rbiCambiada = true;
  rbiPintar();
}

// Cambia el orden dentro del viaje (d = -1 sube, 1 baja)
function rbiSubir(v, j, d) {
  const viaje = rbiViajes[v], k = j + d;
  if (k < 0 || k >= viaje.length) return;
  [viaje[j], viaje[k]] = [viaje[k], viaje[j]];
  rbiCambiada = true;
  rbiPintar();
}

// Asigna una colecta a un chofer (o la saca: chofer = '')
async function rbiAsignar(id, chofer, btn) {
  if (rbiCambiada && !confirm('Hay cambios sin guardar en los viajes. Al asignar se pierden. ¿Seguís?')) return;
  const listo = btn ? ocupado(btn, '…') : () => {};
  const res = await api({ action: 'cbis_guardar', id, chofer_id: chofer || '' });
  listo();
  if (!res.ok) return toast('Error: ' + (res.error || 'No se pudo asignar'));
  const i = cbiDia.findIndex(x => x.id === id);
  if (i >= 0) cbiDia[i] = res.colecta;
  const ch = cbiChofer(Number(chofer));
  toast(ch ? `✓ ${res.colecta.cliente} → ${ch.nombre}` : `✓ ${res.colecta.cliente} quedó sin asignar`);
  rbiPintarSelector();
  rbiArmar();
}

// ── TIEMPOS ──
// Tiempos de manejo entre el depósito y todas las paradas ubicadas (una sola consulta)
async function rbiCargarTiempos() {
  const dep = rbiDeposito();
  const ubicadas = rbiPlano().filter(c => rbiPos(c));
  if (!dep || !ubicadas.length) return null;
  const puntos = [dep, ...ubicadas.map(c => rbiPos(c))];
  const clave = puntos.map(p => `${p.lng.toFixed(5)},${p.lat.toFixed(5)}`).join(';');
  if (rbiTiempos && rbiTiempos.clave === clave) return rbiTiempos;
  const ids = ['dep', ...ubicadas.map(c => c.id)];
  let dur;
  try {
    const ctl = new AbortController(); setTimeout(() => ctl.abort(), 8000);
    const j = await (await fetch(`https://router.project-osrm.org/table/v1/driving/${clave}?annotations=duration`, { signal: ctl.signal })).json();
    if (j.code !== 'Ok') throw new Error(j.code);
    dur = j.durations.map(f => f.map(s => s / 60));
  } catch {
    dur = puntos.map(a => puntos.map(b => rbiKm(a, b) * 1.3 / 25 * 60));
  }
  rbiTiempos = { clave, dur, idx: Object.fromEntries(ids.map((id, i) => [id, i])) };
  return rbiTiempos;
}
const rbiViaje = (t, a, b) => (t && t.idx[a] != null && t.idx[b] != null) ? t.dur[t.idx[a]][t.idx[b]] : null;

// Horas estimadas de cada viaje: llega a la primera a su horario (o, si viene de otro
// viaje, cuando puede), sigue en orden y vuelve al depósito después de la última.
// tarde = vuelve después de la llegada esperada al depósito.
function rbiCalcularViajes(t) {
  let libre = null;                    // a qué hora queda libre en el depósito tras el viaje anterior
  return rbiViajes.map(viaje => {
    let desde = 'dep', reloj = libre, perdido = false;
    const paradas = viaje.map(c => {
      const h = cbiMin(c.horario);
      const v = rbiPos(c) ? rbiViaje(t, desde, c.id) : null;
      let llega = null;
      if (!perdido) {
        if (reloj == null) llega = h;                          // primera del día: llega a su horario
        else if (v != null) llega = reloj + v;
        if (llega != null && h != null && llega < h) llega = h; // si llega antes, espera
      }
      if (llega == null) perdido = true; else reloj = llega + RBI_PARADA_MIN;
      if (rbiPos(c)) desde = c.id;
      return { llega, tarde: llega != null && h != null && llega > h + CBI_TOLERANCIA_MIN };
    });
    const v = rbiViaje(t, desde, 'dep');
    const vuelve = !perdido && reloj != null && v != null ? reloj + v : null;
    const esperado = Math.min(...viaje.map(c => cbiMin(c.llegada_prog)).filter(m => m != null));
    libre = vuelve != null ? vuelve + RBI_DESCARGA_MIN : null;
    return { paradas, vuelve, esperado: Number.isFinite(esperado) ? esperado : null,
      tarde: vuelve != null && Number.isFinite(esperado) && vuelve > esperado + CBI_TOLERANCIA_MIN };
  });
}

// ── PANTALLA ──
async function rbiPintar() {
  if (!rbiChofer) return rbiPintarSinAsignar();
  $('rbi-guardar').hidden = false; $('rbi-rearmar').hidden = false;
  $('rbi-guardar').disabled = !rbiCambiada;
  const t = await rbiCargarTiempos();
  const calc = rbiCalcularViajes(t);
  const sinUbicar = rbiPlano().filter(c => !rbiPos(c)).length;
  if (!rbiMarcando) $('rbi-aviso').innerHTML = sinUbicar ? `⚠ ${sinUbicar} cliente${sinUbicar === 1 ? '' : 's'} sin ubicar en el mapa: tocá "📍 Ubicar" para calcular sus horarios.` : '';
  const opcionesViaje = (i) => rbiViajes.map((_, j) => `<option value="${j}"${j === i ? ' selected' : ''}>Viaje ${j + 1}</option>`).join('') + '<option value="nuevo">+ Nuevo viaje</option>';
  $('rbi-cuerpo').innerHTML = rbiViajes.map((viaje, i) => {
    const k = calc[i];
    return `<div class="viaje${k.tarde ? ' tarde' : ''}">
      <div class="viaje-cab">
        <b>Viaje ${i + 1}</b>
        <span>${viaje.length} colecta${viaje.length === 1 ? '' : 's'}</span>
        <span class="viaje-vuelve">${k.vuelve != null ? `vuelve ~${rbiHora(k.vuelve)}` : ''}${k.esperado != null ? ` (esperado ${rbiHora(k.esperado)})` : ''}${k.tarde ? ' ⚠ tarde' : ''}</span>
        ${rbiLinkMaps(viaje)}
      </div>
      ${viaje.map((c, j) => {
        const p = k.paradas[j];
        const icono = c.estado === 'hecha' ? '✓ ' : c.estado === 'retirada' ? '🚚 ' : '';
        return `<div class="viaje-fila${c.estado === 'hecha' ? ' hecha' : ''}">
          <span class="viaje-hora"><span class="viaje-n">${j + 1}</span>${esc(c.horario || '—')}</span>
          <span class="viaje-cli"><b>${icono}${esc(c.cliente)}${c.ld_detalle && c.ld_detalle.includes(' · ') ? ` <small>(${c.ld_detalle.split(' · ').length} clientes)</small>` : ''}</b><small>${esc(c.localidad || c.direccion)}${p.tarde ? ` · <span class="ruta-tarde">llega ~${rbiHora(p.llega)}</span>` : ''}${rbiPos(c) ? '' : ` · <button class="btn-link" onclick="rbiUbicar(${c.punto_id}, this)">📍 Ubicar</button>`}</small></span>
          <span class="viaje-flechas">
            <button class="icon-btn" onclick="rbiSubir(${i}, ${j}, -1)" ${j ? '' : 'disabled'} title="Ir antes" aria-label="Ir antes">▲</button>
            <button class="icon-btn" onclick="rbiSubir(${i}, ${j}, 1)" ${j < viaje.length - 1 ? '' : 'disabled'} title="Ir después" aria-label="Ir después">▼</button>
          </span>
          <select class="viaje-mover" onchange="rbiMoverA(${c.id}, this.value)" aria-label="Viaje">${opcionesViaje(i)}</select>
          ${c.estado === 'pendiente' ? `<button class="icon-btn ruta-sacar" onclick="rbiAsignar(${c.id}, '', this)" title="Sacarle esta colecta (queda sin asignar)" aria-label="Sacar">✕</button>` : '<span class="ruta-sacar"></span>'}
        </div>`;
      }).join('')}
    </div>`;
  }).join('') || '<div class="empty-state"><p>Este chofer no tiene colectas este día.</p></div>';
  $('rbi-cuerpo').insertAdjacentHTML('beforeend', rbiSumarHtml());
  if (rbiVerMapa) rbiPintarMapa();
}

// "+ Sumarle una colecta": las sin asignar y, aparte, las pendientes de otros choferes
function rbiSumarHtml() {
  const porHorario = (a, b) => (cbiMin(a.horario) ?? 1e9) - (cbiMin(b.horario) ?? 1e9);
  const sin = rbiSinAsignar().sort(porHorario);
  const otras = rbiActivas().filter(c => c.chofer_id && c.chofer_id !== rbiChofer && c.estado === 'pendiente').sort(porHorario);
  if (!sin.length && !otras.length) return '';
  const op = c => `<option value="${c.id}">${esc(c.horario || '—')} · ${esc(c.cliente)} · ${esc(c.localidad || c.direccion)}${c.chofer_id ? ` (${esc((cbiChofer(c.chofer_id) || {}).nombre || '')})` : ''}</option>`;
  return `<div class="ruta-sumar">
    <select onchange="if (this.value) rbiAsignar(Number(this.value), rbiChofer)" aria-label="Sumarle una colecta">
      <option value="">+ Sumarle una colecta…</option>
      ${sin.length ? `<optgroup label="Sin asignar">${sin.map(op).join('')}</optgroup>` : ''}
      ${otras.length ? `<optgroup label="De otros choferes (se la pasás)">${otras.map(op).join('')}</optgroup>` : ''}
    </select></div>`;
}

// "Sin asignar": las colectas del día sin chofer, para repartirlas
function rbiPintarSinAsignar() {
  $('rbi-guardar').hidden = true; $('rbi-rearmar').hidden = true;
  const lista = rbiSinAsignar().sort((a, b) => (cbiMin(a.horario) ?? 1e9) - (cbiMin(b.horario) ?? 1e9));
  if (!rbiMarcando) $('rbi-aviso').innerHTML = '';
  const opciones = cbiChoferes.filter(ch => ch.activo && !Number(ch.externa)).map(ch => `<option value="${ch.id}">${esc(ch.nombre)}</option>`).join('');
  $('rbi-cuerpo').innerHTML = lista.length ? `<div class="viaje">${lista.map(c => `<div class="viaje-fila">
      <span class="viaje-hora">${esc(c.horario || '—')}</span>
      <span class="viaje-cli"><b>${esc(c.cliente)}</b><small>${esc(c.localidad || c.direccion)}</small></span>
      <select class="viaje-mover" onchange="if (this.value) rbiAsignar(${c.id}, this.value)" aria-label="Asignar chofer"><option value="">Asignar a…</option>${opciones}</select>
    </div>`).join('')}</div>` : '<div class="empty-state"><p>✓ Todas las colectas del día tienen chofer.</p></div>';
  if (rbiVerMapa) rbiPintarMapa();
}

function rbiMostrarMapa() {
  rbiVerMapa = !rbiVerMapa;
  $('rbi-mapa').hidden = !rbiVerMapa;
  $('rbi-ver-mapa').textContent = rbiVerMapa ? 'Ocultar mapa' : '🗺 Ver en el mapa';
  if (rbiVerMapa) rbiPintarMapa();
}

async function rbiGuardar(btn) {
  const lista = [];
  rbiViajes.forEach((v, i) => v.forEach((c, j) => lista.push({ id: c.id, vuelta: j === v.length - 1 && i < rbiViajes.length - 1 })));
  const listo = ocupado(btn, 'Guardando...');
  const res = await api({ action: 'cbis_ruta', fecha: cbiFecha, chofer_id: rbiChofer, lista });
  listo();
  if (!res.ok) return toast('Error: ' + (res.error || 'No se pudo guardar'));
  lista.forEach((x, i) => { const c = cbiDia.find(k => k.id === x.id); if (c) { c.orden = i + 1; c.vuelta = x.vuelta ? 1 : 0; } });
  rbiCambiada = false;
  rbiPintar();
  toast('✓ Guardado: el chofer ve sus colectas en ese orden');
}

// Recorrido del viaje en Google Maps: sale y vuelve al depósito
function rbiLinkMaps(viaje) {
  const dep = rbiDeposito();
  const pts = viaje.filter(c => c.estado === 'pendiente').map(rbiPos).filter(Boolean);
  if (!dep || !pts.length) return '';
  const d = `${dep.lat},${dep.lng}`;
  const url = `https://www.google.com/maps/dir/?api=1&origin=${d}&destination=${d}&travelmode=driving&waypoints=${encodeURIComponent(pts.slice(0, 9).map(p => `${p.lat},${p.lng}`).join('|'))}`;
  return `<a class="viaje-maps" href="${url}" target="_blank" rel="noopener" title="Abrir este viaje en Google Maps">🗺 Google Maps</a>`;
}

// ── UBICAR CLIENTES ──
// Busca la dirección en OpenStreetMap; solo se acepta si cae en la localidad del cliente
async function rbiUbicar(puntoId, btn) {
  const p = cbiPuntos.find(x => x.id === puntoId);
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
    rbiMarcando = p;
    if (!rbiVerMapa) rbiMostrarMapa();
    $('rbi-aviso').innerHTML = `📍 No encontré "${esc(p.direccion)}" en ${esc(p.localidad || 'Buenos Aires')}. Tocá en el mapa dónde está <b>${esc(p.cliente)}</b>. <button class="btn-chico" onclick="rbiMarcando = null; rbiPintar()">Cancelar</button>`;
    return;
  }
  await rbiGuardarPosicion(p, pos);
}
async function rbiGuardarPosicion(p, pos) {
  const res = await api({ action: 'cbis_ubicar_punto', id: p.id, lat: pos.lat, lng: pos.lng });
  if (!res.ok) return toast('Error: ' + (res.error || 'No se pudo guardar'));
  p.lat = pos.lat; p.lng = pos.lng;
  rbiTiempos = null;
  toast(`✓ ${p.cliente} ubicado en el mapa`);
  rbiPintar();
}

// ── MAPA (opcional) ──
// Los viajes del chofer elegido numerados; grises las sin asignar y puntitos las de
// otros choferes. Tocando una gris o de otro chofer se le asigna al elegido.
async function rbiPintarMapa() {
  try { await cbiCargarLeaflet(); } catch { return; }
  if (!rbiMapa) {
    rbiMapa = L.map('rbi-mapa').setView([-34.55, -58.5], 11);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '&copy; OpenStreetMap' }).addTo(rbiMapa);
    rbiCapa = L.layerGroup().addTo(rbiMapa);
    rbiMapa.on('click', (e) => {
      if (!rbiMarcando) return;
      const p = rbiMarcando;
      rbiMarcando = null;
      rbiGuardarPosicion(p, { lat: e.latlng.lat, lng: e.latlng.lng });
    });
  }
  setTimeout(() => rbiMapa.invalidateSize(), 50);
  rbiCapa.clearLayers();
  const dep = rbiDeposito();
  const puntos = [];
  if (dep) {
    L.marker([dep.lat, dep.lng], { icon: L.divIcon({ className: 'col-mapa-deposito', html: '🏠', iconSize: [28, 28] }) }).bindTooltip('Depósito').addTo(rbiCapa);
    puntos.push([dep.lat, dep.lng]);
  }
  const elegido = rbiChofer ? cbiChofer(rbiChofer) : null;
  for (const c of rbiActivas()) {
    const pos = rbiPos(c);
    if (!pos || (rbiChofer && c.chofer_id === rbiChofer)) continue;
    const sin = !c.chofer_id;
    const dueño = sin ? 'Sin asignar' : (cbiChofer(c.chofer_id) || {}).nombre || '';
    const m = L.circleMarker([pos.lat, pos.lng], { radius: sin ? 8 : 5, color: sin ? '#475569' : '#94a3b8', weight: 2, fillColor: sin ? '#cbd5e1' : '#e2e8f0', fillOpacity: 0.9 })
      .bindTooltip(`<b>${esc(c.cliente)}</b> ${esc(c.horario || '')}<br>${esc(dueño)}`).addTo(rbiCapa);
    if (elegido && c.estado === 'pendiente') m.bindPopup(`<b>${esc(c.cliente)}</b> ${esc(c.horario || '')}<br><small>${esc(c.direccion)} · ${esc(dueño)}</small><br>
      <button class="btn-chico primario" style="margin-top:6px" onclick="rbiMapa.closePopup(); rbiAsignar(${c.id}, ${elegido.id})">${sin ? 'Asignar' : 'Pasar'} a ${esc(elegido.nombre)}</button>`);
    if (!rbiChofer && sin) puntos.push([pos.lat, pos.lng]);
  }
  let n = 0;
  rbiViajes.forEach((viaje, v) => {
    const linea = dep ? [[dep.lat, dep.lng]] : [];
    viaje.forEach(c => {
      n++;
      const pos = rbiPos(c);
      if (!pos) return;
      const m = L.marker([pos.lat, pos.lng], { draggable: true, icon: L.divIcon({ className: 'ruta-marca v' + (v % 4) + (c.estado === 'hecha' ? ' hecha' : ''), html: String(n), iconSize: [26, 26] }) })
        .bindTooltip(`<b>Viaje ${v + 1} · ${esc(c.cliente)}</b><br>${esc(c.direccion)}`).addTo(rbiCapa);
      m.on('dragend', () => {
        const p = rbiPunto(c), q = m.getLatLng();
        if (confirm(`¿Guardar la nueva ubicación de ${p.cliente}?`)) rbiGuardarPosicion(p, { lat: q.lat, lng: q.lng });
        else rbiPintarMapa();
      });
      puntos.push([pos.lat, pos.lng]);
      linea.push([pos.lat, pos.lng]);
    });
    if (dep) linea.push([dep.lat, dep.lng]);
    if (linea.length > 2) L.polyline(linea, { color: ['#023BA5', '#059669', '#d97706', '#7c3aed'][v % 4], weight: 3, opacity: 0.7, dashArray: '6 6' }).addTo(rbiCapa);
  });
  if (puntos.length > 1) rbiMapa.fitBounds(puntos, { padding: [30, 30], maxZoom: 14 });
  else if (puntos.length) rbiMapa.setView(puntos[0], 13);
}
