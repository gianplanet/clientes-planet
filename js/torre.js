// ═══ TORRE DE CONTROL ═══
// Seguimiento de choferes en vivo. Los datos los trae el servidor de Lightdata
// cada 5 minutos (servidor/src/torre.js); acá solo se piden al servidor cada
// 30 segundos, así mirar la torre no le suma nada a Lightdata.
// Todo lo de este archivo empieza con "tc" para no pisar nombres de otras pantallas.

let tcD = null;                 // lo último que mandó el servidor
let tcTab = 'seg';              // seg | ale | ne | act
let tcVer = 'mios';             // mios | libres | todos
let tcGrupo = 'todos';          // todos | Choferes | Logísticas y mensajerías
let tcZona = 'todas';           // todas | R:<región> | Z:<zona>
let tcFiltro = 'todos';         // todos | calle | alerta | bajo
let tcAleVista = 'abiertas';    // abiertas | curso | resueltas
let tcSoloMias = false;
let tcNeFiltro = 'todos';
let tcPanel = null;             // chofer abierto en el panel
let tcResolviendo = null;       // alerta con el formulario de resolver abierto
let tcAccion = null;
let tcTimer = null, tcReloj = null, tcProxima = null, tcPrimera = true;

const TC_REFRESCO_MS = 30000;

function mostrarBotonTorre() {
  $('torre-btn').hidden = !sesion.torre;
  if (!sesion.torre && $('planet-torre').classList.contains('active')) irA('planet-consultas');
}

function cargarTorre() {
  tcCargar();
  clearInterval(tcTimer);
  tcTimer = setInterval(() => {
    if (!document.hidden && $('planet-torre').classList.contains('active') && tcResolviendo === null) tcCargar();
  }, TC_REFRESCO_MS);
  clearInterval(tcReloj);
  tcReloj = setInterval(() => { if (tcProxima != null) { tcProxima = Math.max(0, tcProxima - 1000); tcPintarReloj(); } }, 1000);
}

async function tcCargar() {
  const res = await api({ action: 'torre_datos' });
  if (!res.ok) { if (tcPrimera) $('tc-cuerpo').innerHTML = `<div class="tc-vacio">${esc(res.error || 'No se pudo cargar la torre.')}</div>`; return; }
  tcPrimera = false;
  tcD = res;
  tcProxima = res.proxima;
  // Al entrar, si no sigo a nadie, se ven todos
  if (tcVer === 'mios' && !tcD.choferes.some(c => tcAsig(c.id) === tcYo())) tcVer = 'todos';
  tcPintar();
  if (tcPanel) tcAbrir(tcPanel, true);
}

async function tcActualizarAhora() {
  const r = await api({ action: 'torre_actualizar' });
  toast(r.ok ? 'Pedido enviado' : (r.error || 'No se pudo'), { desc: 'Si pasaron 5 minutos desde la última lectura, en unos segundos llegan los datos nuevos.' });
  setTimeout(tcCargar, 6000);
}

// ── Ayudas ──
const tcYo = () => String(sesion.usuario).toLowerCase();
const tcAsig = id => tcD.asignaciones[id] || '';
const tcNombreDe = u => { const p = tcD.equipo.find(x => x.usuario === u); return p ? p.nombre : u; };
const tcAv = u => `<span class="tc-av" style="background:${avatarColor(tcNombreDe(u))}">${esc((tcNombreDe(u) || '?')[0])}</span>`;
const tcQuien = u => `<span class="tc-sigue">${tcAv(u)}${u === tcYo() ? 'Vos' : esc(tcNombreDe(u))}</span>`;
const tcHora = ms => ms ? new Date(ms).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Argentina/Buenos_Aires' }) : '';
function tcMinsSin(c) { const ref = c.ultimo || tcD.desde; return ref ? Math.max(0, Math.round((tcD.ahora - ref) / 60000)) : 0; }
const tcEfect = c => c.ent + c.ne ? Math.round(c.ent / (c.ent + c.ne) * 100) : null;
const tcColorEf = e => e == null ? 'var(--text-muted)' : e >= 90 ? 'var(--success)' : e >= 80 ? 'var(--warning)' : 'var(--danger)';
// El estado sale de lo que entrega: "iniciar" y "terminar" de la app no se usan
function tcEstado(c) {
  if (!c.camino) return c.ent + c.ne ? ['Terminó', 'tc-ok'] : ['Sin salir', 'tc-info'];
  const m = tcMinsSin(c);
  if (m >= 60) return ['Parado hace rato', 'tc-mal'];
  if (m >= 30) return ['Sin movimiento', 'tc-ojo'];
  return ['En ruta', 'tc-info'];
}
const tcGrupoDe = c => c.tipo === 'logistica' ? 'Logísticas y mensajerías' : 'Choferes';
const tcRegionDe = c => c.region || 'Sin zona';
const tcEnZona = c => tcZona === 'todas' || (tcZona.startsWith('R:') && tcRegionDe(c) === tcZona.slice(2)) || (tcZona.startsWith('Z:') && c.zona === tcZona.slice(2));
const tcEnVista = c => !(tcVer === 'mios' && tcAsig(c.id) !== tcYo()) && !(tcVer === 'libres' && tcAsig(c.id)) && (tcGrupo === 'todos' || tcGrupoDe(c) === tcGrupo) && tcEnZona(c);
// Regiones en orden (las que tienen más choferes primero; "Sin zona" al final)
function tcRegiones(lista) {
  const n = {};
  lista.forEach(c => { const r = tcRegionDe(c); n[r] = (n[r] || 0) + 1; });
  return Object.keys(n).sort((a, b) => (a === 'Sin zona') - (b === 'Sin zona') || n[b] - n[a] || a.localeCompare(b));
}
function tcPasaFiltro(c) {
  const e = tcEstado(c)[0], ef = tcEfect(c);
  return tcFiltro === 'todos' || (tcFiltro === 'calle' && c.camino > 0) || (tcFiltro === 'alerta' && ['Sin movimiento', 'Parado hace rato'].includes(e)) || (tcFiltro === 'bajo' && ef != null && ef < 85);
}
const tcNeDe = id => tcD.ne.filter(n => n.cid === id);
const tcPrimerMov = c => c.primer ? tcHora(c.primer) : '—';

// ── Alertas: se calculan con los datos; el servidor guarda quién la ve y cómo se resolvió ──
function tcAlertas() {
  if (!tcD) return [];
  const L = [], porId = {};
  tcD.choferes.forEach(c => {
    porId[c.id] = c;
    const e = tcEstado(c)[0];
    if (e === 'Sin movimiento' || e === 'Parado hace rato') L.push({ id: 'parado' + c.id + '-' + (c.ultimo || 'ini'), cid: c.id, nivel: e === 'Parado hace rato' ? 'alta' : '',
      titulo: `${e}: ${c.nombre}`, detalle: `Hace ${tcMinsSin(c)} min que no entrega ni marca nada. Le quedan ${c.camino} en camino.${c.fin ? ' (En la app tocó terminar ruta.)' : ''}` });
    if (c.camino && c.bat != null && c.bat < 20) L.push({ id: 'bat' + c.id, cid: c.id, nivel: c.bat < 10 ? 'alta' : '',
      titulo: `Batería ${c.bat}%: ${c.nombre}`, detalle: c.bat === 0 ? '0% puede ser que el celular no esté informando.' : 'Se puede quedar sin celular en la ruta.' });
  });
  tcD.ne.filter(n => porId[n.cid] && (n.nuevo || n.cumple !== 'si')).forEach(n => L.push({ id: 'ne' + n.did, cid: n.cid, nivel: n.cumple === 'no' ? 'alta' : '', ne: n,
    titulo: `${n.estado}${n.cumple === 'no' ? ' (' + n.motivo + ')' : n.cumple === 'revisar' ? ' para revisar' : ''}: ${n.chofer}`,
    detalle: `#${n.did} · ${n.direccion}${n.localidad ? ', ' + n.localidad : ''} · ${n.hora} · ${n.obs.length ? '“' + n.obs.join(' / ') + '”' : 'sin observación'}` }));
  return L.map(a => ({ ...a, est: tcD.alertas[a.id] || null }));
}
const tcDeAlerta = a => !tcSoloMias || tcAsig(a.cid) === tcYo();
const tcAbierta = a => !(a.est && a.est.resuelta_por);

// ── Pintar ──
function tcPintar() {
  if (!tcD) return;
  const al = tcAlertas(), abiertas = al.filter(tcAbierta), base = tcD.choferes.filter(tcEnVista);
  $('tc-msg').innerHTML = tcD.mensaje ? `<div class="alert-banner alert-warning">${esc(tcD.mensaje)}</div>` : '';
  const libres = tcD.choferes.filter(c => !tcAsig(c.id) && c.camino).length;
  $('tc-equipo').innerHTML = `<b style="color:var(--text)">Mirando la torre:</b>` + tcD.equipo.map(p => `
    <span class="tc-persona ${p.usuario === tcYo() ? 'yo' : ''}">${tcAv(p.usuario)} ${esc(p.nombre)}${p.usuario === tcYo() ? ' (vos)' : ''} · ${tcD.choferes.filter(c => tcAsig(c.id) === p.usuario).length}
      ${p.conectado ? '<span class="tc-online" title="Conectado"></span>' : ''}</span>`).join('') +
    `<span class="tc-aviso-libres ${libres ? 'hay' : ''}">${libres ? `⚠ ${libres} en la calle sin nadie que los siga` : 'Todos tienen a alguien'}</span>`;
  const S = k => base.reduce((t, c) => t + c[k], 0), ent = S('ent'), ne = S('ne'), act = abiertas.filter(tcDeAlerta).length;
  $('tc-stats').innerHTML = [[base.filter(c => c.camino).length, 'En calle'], [ent, 'Entregados', 'var(--success)'], [ne, 'No entregados', 'var(--danger)'],
    [S('camino'), 'En camino'], [(ent + ne ? Math.round(ent / (ent + ne) * 100) : 0) + '%', 'Efectividad'], [act, 'Alertas', act ? 'var(--warning)' : '']]
    .map(k => `<div class="stat-card"><div class="stat-number" style="${k[2] ? 'color:' + k[2] : ''}">${k[0]}</div><div class="stat-label">${k[1]}</div></div>`).join('');
  const mias = abiertas.filter(a => tcAsig(a.cid) === tcYo()).length;
  $('sb-torre').textContent = mias; $('sb-torre').hidden = !mias;
  const tabs = [['seg', 'Seguimiento'], ['ale', 'Alertas', act], ['ne', 'No entregados', tcD.ne.length], ['act', 'Actividad', tcD.eventos.length]];
  $('tc-tabs').innerHTML = tabs.map(x => `<button class="client-chip ${tcTab === x[0] ? 'active' : ''}" onclick="tcIrTab('${x[0]}')">${x[1]}${x[2] ? ` <span class="cnt">${x[2]}</span>` : ''}</button>`).join('');
  tcPintarReloj();
  if (tcResolviendo !== null && tcTab === 'ale') return;   // no pisar lo que se está escribiendo
  $('tc-cuerpo').innerHTML = { seg: tcVistaSeg, ale: () => tcVistaAle(al), ne: tcVistaNE, act: tcVistaAct }[tcTab]();
}
function tcIrTab(t) { tcTab = t; tcResolviendo = null; tcPintar(); }
function tcPintarReloj() {
  if (!tcD) return;
  const p = tcProxima != null ? Math.round(tcProxima / 1000) : null;
  $('tc-act').textContent = (tcD.ultima ? `Lectura de Lightdata ${tcHora(tcD.ultima)} (${tcD.segundos}s)` : 'Sin lecturas todavía') +
    (p != null ? ` · próxima en ${Math.floor(p / 60)}:${String(p % 60).padStart(2, '0')}` : '');
}

function tcVistaSeg() {
  const n = f => tcD.choferes.filter(c => f(c) && tcEnZona(c)).length;
  const vv = [['mios', 'Mis choferes', n(c => tcAsig(c.id) === tcYo())], ['libres', 'Sin asignar', n(c => !tcAsig(c.id))], ['todos', 'Todos', n(() => true)]];
  const lista = tcD.choferes.filter(c => tcEnVista(c) && tcPasaFiltro(c)).sort((a, b) => (a.zona || '~').localeCompare(b.zona || '~', 'es', { numeric: true }) || (b.camino > 0) - (a.camino > 0) || a.nombre.localeCompare(b.nombre));
  let cuerpo = '';
  tcRegiones(lista).forEach(g => {
    const del = lista.filter(c => tcRegionDe(c) === g);
    if (!del.length) return;
    const e = del.reduce((t, c) => t + c.ent, 0), x = del.reduce((t, c) => t + c.ne, 0), ef = e + x ? Math.round(e / (e + x) * 100) : 0;
    const libres = del.filter(c => !tcAsig(c.id)).map(c => c.id);
    const siguen = [...new Set(del.map(c => tcAsig(c.id)).filter(Boolean))];
    cuerpo += `<tr class="tc-grupo"><td colspan="9"><div class="tc-grupo-fila"><b>${g === 'Sin zona' ? 'Sin zona' : 'Zona ' + esc(g)}</b><span class="tc-sub">${del.length} · efectividad <b style="color:${tcColorEf(ef)}">${ef}%</b> · ${x} no entregados</span>
      ${siguen.length ? `<span class="tc-sub tc-siguen">la siguen ${siguen.map(tcAv).join('')}</span>` : ''}
      ${libres.length ? `<button class="tc-mini p" style="margin-left:auto" onclick='tcAsignar(${jsArg(libres)}, tcYo())'>Tomar los ${libres.length} libres</button>` : ''}</div></td></tr>` + del.map(tcFila).join('');
  });
  if (!lista.length) cuerpo = `<tr><td colspan="9" class="tc-sub" style="text-align:center;padding:28px">${tcVer === 'mios' ? 'Todavía no tomaste choferes. Pasá a <b>Todos</b> y tocá <b>Tomar</b>.' : tcD.choferes.length ? 'Ningún chofer en este filtro.' : 'Todavía no hay choferes leídos hoy.'}</td></tr>`;
  return `<div class="tc-ctrl">${vv.map(x => `<button class="client-chip ${tcVer === x[0] ? 'active' : ''}" onclick="tcVer='${x[0]}';tcPintar()">${x[1]} <span class="cnt">${x[2]}</span></button>`).join('')}<span class="tc-sep"></span>
    <select onchange="tcZona=this.value;tcPintar()" aria-label="Zona"><option value="todas">Todas las zonas</option>${tcRegiones(tcD.choferes).map(r => `<optgroup label="${esc(r)}"><option value="R:${esc(r)}" ${tcZona === 'R:' + r ? 'selected' : ''}>${r === 'Sin zona' ? 'Sin zona' : esc(r) + ' (toda)'}</option>${[...new Set(tcD.choferes.filter(c => tcRegionDe(c) === r && c.zona).map(c => c.zona))].sort((a, b) => a.localeCompare(b, 'es', { numeric: true })).map(z => `<option value="Z:${esc(z)}" ${tcZona === 'Z:' + z ? 'selected' : ''}>${esc(z)}</option>`).join('')}</optgroup>`).join('')}</select>
    <select onchange="tcGrupo=this.value;tcPintar()" aria-label="Tipo">${['todos', 'Choferes', 'Logísticas y mensajerías'].map(g => `<option value="${g}" ${tcGrupo === g ? 'selected' : ''}>${g === 'todos' ? 'Choferes y logísticas' : g}</option>`).join('')}</select>
    <select onchange="tcFiltro=this.value;tcPintar()">${[['todos', 'Cualquier estado'], ['calle', 'Con paquetes en camino'], ['alerta', 'Sin movimiento'], ['bajo', 'Efectividad < 85%']].map(x => `<option value="${x[0]}" ${tcFiltro === x[0] ? 'selected' : ''}>${x[1]}</option>`).join('')}</select></div>
    <div class="tc-caja tabla-scroll"><table class="tabla-admin tc-tabla"><tr><th>Chofer</th><th>Avance</th><th>No entr.</th><th>Efectiv.</th><th>Primer mov.</th><th>Últ. movimiento</th><th>Batería</th><th>Estado</th><th>Lo sigue</th></tr>${cuerpo}</table></div>
    <p class="tc-nota">"Último movimiento" es el último cambio que vio la torre (lee Lightdata cada 5 min). No se usan "iniciar" ni "terminar" de la app: cuenta lo que entregan. La zona es donde el chofer tiene más envíos asignados hoy.</p>`;
}
function tcFila(c) {
  const [e, cl] = tcEstado(c), w = x => c.asig ? (x / c.asig * 100) + '%' : '0', ef = tcEfect(c), m = tcMinsSin(c);
  const faltan = tcNeDe(c.id).filter(n => n.cumple !== 'si').length;
  return `<tr class="tc-fila" onclick='tcAbrir(${jsArg(c.id)})'><td><b>${esc(c.nombre)}</b><div class="tc-sub">${c.zona ? esc(c.zona) + ' · ' : ''}${c.envios} envíos${c.tipo === 'logistica' ? ' · logística' : ''}</div></td>
    <td><div class="tc-bar"><i style="width:${w(c.ent)};background:var(--success)"></i><i style="width:${w(c.ne)};background:var(--danger)"></i></div><div class="tc-sub">${c.ent} de ${c.asig} · ${c.camino} en camino</div></td>
    <td class="tc-ne-num">${c.ne}${faltan ? ` <span class="tc-chip tc-ojo" title="sin foto u observación, o para revisar">⚠ ${faltan}</span>` : ''}</td>
    <td><b style="color:${tcColorEf(ef)}">${ef == null ? '—' : ef + '%'}</b></td>
    <td class="tc-sub">${tcPrimerMov(c)}</td>
    <td>${c.camino ? (c.ultimo ? `hace ${m} min` : `<span class="tc-sub">sin cambios desde ${tcHora(tcD.desde)}</span>`) : '—'}</td>
    <td class="tc-bat" style="${c.bat != null && c.bat < 20 ? 'color:var(--danger)' : ''}">${c.bat == null ? '—' : c.bat + '%'}</td>
    <td><span class="tc-chip ${cl}">${e}</span></td>
    <td>${tcAsig(c.id) ? tcQuien(tcAsig(c.id)) : `<button class="tc-mini p" onclick='event.stopPropagation();tcAsignar(${jsArg([c.id])}, tcYo())'>Tomar</button>`}</td></tr>`;
}

async function tcAsignar(ids, usuario) {
  const r = await api({ action: 'torre_asignar', cids: ids, usuario: usuario || '' });
  if (!r.ok) return toast(r.error || 'No se pudo');
  ids.forEach(id => { if (usuario) tcD.asignaciones[id] = usuario; else delete tcD.asignaciones[id]; });
  tcPintar();
  if (tcPanel) tcAbrir(tcPanel, true);
}

// ── Panel del chofer ──
function tcAbrir(id, refrescar) {
  const c = tcD.choferes.find(x => x.id === id);
  if (!c) return;
  tcPanel = id;
  const [e, cl] = tcEstado(c), evs = tcD.eventos.filter(x => x.cid === id).slice().reverse(), nes = tcNeDe(id), ef = tcEfect(c), a = tcAsig(id);
  const otros = tcD.equipo.filter(p => p.usuario !== tcYo() && p.usuario !== a);
  $('tc-panel').innerHTML = `<div class="tc-panel-cab"><div class="topbar-avatar" style="background:${avatarColor(c.nombre)}">${esc(c.nombre[0])}</div>
      <div><h3>${esc(c.nombre)}</h3><div class="tc-sub">${c.zona ? 'Zona ' + esc(c.zona) + ' · ' : ''}${tcGrupoDe(c)} · ${c.envios} envíos asignados</div></div>
      <button class="icon-btn" style="margin-left:auto" onclick="tcCerrar()" aria-label="Cerrar">✕</button></div>
    <div class="tc-equipo" style="margin:14px 0 0">${a ? `<span class="tc-sigue">Lo sigue ${tcAv(a)} <b>${a === tcYo() ? 'vos' : esc(tcNombreDe(a))}</b></span>` : '<span class="tc-libre">Nadie lo está siguiendo</span>'}
      <span class="tc-panel-botones">${a !== tcYo() ? `<button class="tc-mini p" onclick='tcAsignar(${jsArg([id])}, tcYo())'>Tomarlo</button>` : `<button class="tc-mini" onclick='tcAsignar(${jsArg([id])}, "")'>Soltarlo</button>`}
      ${otros.length ? `<select class="tc-pasar" onchange='if(this.value)tcAsignar(${jsArg([id])}, this.value)'><option value="">Pasárselo a…</option>${otros.map(p => `<option value="${esc(p.usuario)}">${esc(p.nombre)}</option>`).join('')}</select>` : ''}</span></div>
    <div class="stats-row" style="margin:14px 0"><div class="stat-card"><div class="stat-number" style="color:var(--success)">${c.ent}</div><div class="stat-label">Entregados</div></div>
      <div class="stat-card"><div class="stat-number" style="color:var(--danger)">${c.ne}</div><div class="stat-label">No entr.</div></div>
      <div class="stat-card"><div class="stat-number">${c.camino}</div><div class="stat-label">En camino</div></div>
      <div class="stat-card"><div class="stat-number" style="color:${tcColorEf(ef)}">${ef == null ? '—' : ef + '%'}</div><div class="stat-label">Efectividad</div></div></div>
    <span class="tc-chip ${cl}">${e}</span>
    <div class="tc-kv"><span>Primer movimiento</span><span>${tcPrimerMov(c)}</span>
      <span>Último movimiento</span><span>${c.ultimo ? tcHora(c.ultimo) + ` (hace ${tcMinsSin(c)} min)` : 'sin cambios desde que arrancó la torre'}</span>
      <span>Batería</span><span>${c.bat == null ? 'sin dato' : c.bat + '%'}</span>
      <span>Velocidad</span><span>${c.vel == null ? 'sin dato' : c.vel}</span>
      <span>Inicio / fin en la app</span><span class="tc-sub">${esc(c.inicio.slice(0, 5) || '—')} / ${esc(c.fin.slice(0, 5) || '—')} (de referencia, no se usa)</span></div>
    <div class="section-label">No entregados (${nes.length} de ${c.ne} con detalle)</div>
    ${nes.length ? nes.map(n => tcTarjetaNE(n)).join('') :'<p class="tc-sub">Todavía sin detalle: la torre trae las fichas de a poco para no cargar Lightdata.</p>'}
    <div class="section-label" style="margin-top:16px">Lo que fue pasando</div>
    ${evs.length ? evs.map(tcEvento).join('') : '<p class="tc-sub">Sin cambios desde que arrancó la torre.</p>'}`;
  if (!refrescar) { $('tc-panel').classList.add('on'); $('tc-fondo').classList.add('on'); }
}
function tcCerrar() { tcPanel = null; $('tc-panel').classList.remove('on'); $('tc-fondo').classList.remove('on'); }
const tcColorEv = t => t === 'ne' ? 'var(--danger)' : t === 'ent' ? 'var(--success)' : 'var(--text-muted)';
const tcEvento = ev => `<div class="tc-ev"><span class="h">${tcHora(ev.cuando)}</span><span class="tc-dot" style="background:${tcColorEv(ev.tipo)}"></span>${esc(ev.texto)}</div>`;

function tcChipNE(n) {
  if (n.cumple === 'si') return '<span class="tc-chip tc-ok">Foto y observación OK</span>';
  if (n.cumple === 'revisar') return `<span class="tc-chip tc-ojo">Revisar: ${esc(n.motivo)}</span>`;
  return `<span class="tc-chip tc-mal">${esc(n.motivo.charAt(0).toUpperCase() + n.motivo.slice(1))}</span>`;
}
function tcTarjetaNE(n, conChofer) {
  const fotos = n.fotos.filter(f => /^https:\/\/files\.lightdata\.app\//.test(f));
  return `<div class="tc-ne">${conChofer ? `<div class="tc-ne-chofer" onclick='tcAbrir(${jsArg(n.cid)})'>${esc(n.chofer)}</div>` : ''}
    <div class="tc-ne-cab"><b>#${esc(n.did)}</b><span>${esc(n.estado)}</span><span class="tc-sub" style="margin-left:auto">${esc(n.hora)}</span></div>
    <div class="tc-sub">${esc(n.direccion)}${n.localidad ? ', ' + esc(n.localidad) : ''}${n.cliente ? ' · ' + esc(n.cliente) : ''}</div>
    <div class="tc-ne-obs">${n.obs.length ? n.obs.map(o => '“' + esc(o) + '”').join('<br>') : '<span style="color:var(--danger)">Sin observación del chofer</span>'}</div>
    <div class="tc-fotos">${fotos.length ? fotos.map(f => `<a href="${esc(f)}" target="_blank" rel="noopener"><img src="${esc(f)}" loading="lazy" alt="Foto del no entregado"></a>`).join('') : '<span style="color:var(--danger);font-size:13px">Sin foto</span>'}</div>
    <div class="tc-ne-pie">${tcChipNE(n)}${Number(n.lat) && Number(n.lon) ? `<a class="tc-sub" href="https://www.google.com/maps?q=${Number(n.lat)},${Number(n.lon)}" target="_blank" rel="noopener">📍 dónde marcó la visita</a>` : ''}
      ${n.quien && normalizar(n.quien) !== normalizar(n.chofer) ? `<span class="tc-sub">· lo cargó ${esc(n.quien)}</span>` : ''}</div></div>`;
}

// ── Alertas ──
function tcVistaAle(al) {
  const base = al.filter(tcDeAlerta);
  const grupo = a => a.est && a.est.resuelta_por ? 'resueltas' : a.est && a.est.tomada_por ? 'curso' : 'abiertas';
  const n = k => base.filter(a => grupo(a) === k).length;
  const lista = base.filter(a => grupo(a) === tcAleVista);
  const chip = (k, t) => `<button class="client-chip ${tcAleVista === k ? 'active' : ''}" onclick="tcAleVista='${k}';tcResolviendo=null;tcPintar()">${t} <span class="cnt">${n(k)}</span></button>`;
  return `<div class="tc-ctrl">${chip('abiertas', 'Sin atender')}${chip('curso', 'Alguien la está viendo')}${chip('resueltas', 'Resueltas')}<span class="tc-sep"></span>
    <select onchange="tcSoloMias=this.value==='1';tcPintar()"><option value="0" ${!tcSoloMias ? 'selected' : ''}>De todos</option><option value="1" ${tcSoloMias ? 'selected' : ''}>De mis choferes</option></select></div>
    ${tcAleVista === 'resueltas' ? tcResumenRes(lista) : ''}
    ${lista.length ? lista.map(tcTarjetaAle).join('') : `<div class="tc-vacio">${tcAleVista === 'abiertas' ? 'Nada sin atender. 👌' : tcAleVista === 'curso' ? 'Nadie tiene alertas en curso.' : 'Todavía no se resolvió ninguna.'}</div>`}
    <p class="tc-nota">"Lo estoy viendo" avisa a los demás que ya te ocupás, así no llaman dos personas al mismo chofer. Al resolver queda quién, qué se hizo y cuánto tardó.</p>`;
}
function tcResumenRes(l) {
  if (!l.length) return '';
  const cnt = {}; l.forEach(a => { cnt[a.est.accion] = (cnt[a.est.accion] || 0) + 1; });
  const conTiempo = l.filter(a => a.est.tomada_en && a.est.resuelta_en);
  const prom = conTiempo.length ? Math.round(conTiempo.reduce((t, a) => t + (a.est.resuelta_en - a.est.tomada_en), 0) / conTiempo.length / 60000) : 0;
  const falsas = cnt['Falsa alarma'] || 0;
  return `<div class="stats-row"><div class="stat-card"><div class="stat-number">${l.length}</div><div class="stat-label">Resueltas</div></div>
    <div class="stat-card"><div class="stat-number">${prom} min</div><div class="stat-label">Tiempo promedio</div></div>
    <div class="stat-card"><div class="stat-number" style="${falsas / l.length > .3 ? 'color:var(--warning)' : ''}">${Math.round(falsas / l.length * 100)}%</div><div class="stat-label">Falsas alarmas</div></div></div>
    <div class="tc-sub" style="margin:-8px 0 12px">${Object.entries(cnt).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${esc(k)}: <b>${v}</b>`).join(' · ')}</div>`;
}
function tcTarjetaAle(a) {
  const s = tcAsig(a.cid), e = a.est || {}, k = jsArg(a.id);
  let estado = '', botones = '';
  if (e.resuelta_por) estado = `<div class="tc-sub" style="margin-top:6px">✓ Resuelta por ${tcQuien(e.resuelta_por)} a las ${tcHora(e.resuelta_en)} · <b>${esc(e.accion)}</b>${e.nota ? ` — “${esc(e.nota)}”` : ''}</div>`;
  else if (e.tomada_por) {
    estado = `<div class="tc-viendo">👀 ${tcQuien(e.tomada_por)} la está viendo desde las ${tcHora(e.tomada_en)}</div>`;
    botones = `<button class="tc-mini p" onclick='tcAbrirResolver(${k})'>Resolver</button>${e.tomada_por === tcYo() ? `<button class="tc-mini" onclick='tcAlerta(${k}, "soltar")'>Soltar</button>` : ''}`;
  } else botones = `<button class="tc-mini" onclick='tcAlerta(${k}, "tomar")'>👀 Lo estoy viendo</button><button class="tc-mini p" onclick='tcAbrirResolver(${k})'>Resolver</button>`;
  const fotos = a.ne ? a.ne.fotos.filter(f => /^https:\/\/files\.lightdata\.app\//.test(f)) : [];
  const form = tcResolviendo === a.id ? `<div class="tc-resolver"><div class="tc-sub" style="margin-bottom:6px">¿Qué se hizo?</div>
      <div class="client-filter" style="margin-bottom:8px">${tcD.acciones.map(x => `<button class="client-chip" style="font-size:12px;padding:4px 10px" onclick='tcElegir(this, ${jsArg(x)})'>${esc(x)}</button>`).join('')}</div>
      <input id="tc-nota" maxlength="300" placeholder="Nota (opcional): ej. dice que en 20 min retoma">
      <div class="tc-resolver-pie"><button class="tc-mini p" onclick='tcConfirmar(${k})'>Confirmar</button><button class="tc-mini" onclick="tcResolviendo=null;tcPintar()">Cancelar</button><span id="tc-res-err"></span></div></div>` : '';
  return `<div class="tc-alerta ${a.nivel} ${e.resuelta_por ? 'res' : ''}"><div class="tc-alerta-txt"><b>${esc(a.titulo)}</b><div class="tc-sub">${esc(a.detalle)}</div>
      ${fotos.length ? `<div class="tc-fotos">${fotos.map(f => `<a href="${esc(f)}" target="_blank" rel="noopener"><img src="${esc(f)}" loading="lazy" alt="Foto" style="width:80px;height:60px"></a>`).join('')}</div>` : ''}${estado}</div>
    <span class="h">${s ? 'sigue ' + tcQuien(s) : '<span style="color:var(--warning-text)">sin asignar</span>'}</span><span class="tc-alerta-botones">${botones}</span><div style="flex-basis:100%">${form}</div></div>`;
}
async function tcAlerta(id, que, extra) {
  const r = await api(Object.assign({ action: 'torre_alerta', alerta: id, que }, extra || {}));
  if (!r.ok) { toast(r.error || 'No se pudo'); return tcCargar(); }
  tcResolviendo = null;
  await tcCargar();
}
function tcAbrirResolver(id) { tcResolviendo = id; tcAccion = null; $('tc-cuerpo').innerHTML = tcVistaAle(tcAlertas()); }
function tcElegir(b, x) { tcAccion = x; b.parentNode.querySelectorAll('button').forEach(e => e.classList.toggle('active', e === b)); }
function tcConfirmar(id) {
  if (!tcAccion) { $('tc-res-err').textContent = 'Elegí qué se hizo'; return; }
  tcAlerta(id, 'resolver', { accion: tcAccion, nota: $('tc-nota').value.trim() });
}

// ── No entregados y actividad ──
function tcVistaNE() {
  const todos = tcD.ne.filter(n => !tcSoloMias || tcAsig(n.cid) === tcYo());
  const cnt = k => todos.filter(n => k === 'todos' || n.cumple === k).length;
  const lista = todos.filter(n => tcNeFiltro === 'todos' || n.cumple === tcNeFiltro);
  const total = tcD.choferes.reduce((t, c) => t + c.ne, 0);
  return `<div class="tc-ctrl">${[['todos', 'Todos'], ['no', 'Sin foto u observación'], ['revisar', 'Para revisar'], ['si', 'OK']].map(x =>
      `<button class="client-chip ${tcNeFiltro === x[0] ? 'active' : ''}" onclick="tcNeFiltro='${x[0]}';tcPintar()">${x[1]} <span class="cnt">${cnt(x[0])}</span></button>`).join('')}<span class="tc-sep"></span>
    <select onchange="tcSoloMias=this.value==='1';tcPintar()"><option value="0" ${!tcSoloMias ? 'selected' : ''}>De todos</option><option value="1" ${tcSoloMias ? 'selected' : ''}>De mis choferes</option></select>
    <span class="tc-sub">${tcD.ne.length} de ${total} no entregados del día con detalle</span></div>
    ${lista.length ? lista.map(n => tcTarjetaNE(n, true)).join('') : '<div class="tc-vacio">Todavía no hay no entregados con detalle.</div>'}
    <p class="tc-nota">La torre trae la ficha solo de los envíos que pasan a no entregado, y repasa de a poco los que ya estaban, para no cargar Lightdata. La regla de foto y observación es la misma del control de no entregados.</p>`;
}
function tcVistaAct() {
  const l = tcD.eventos.filter(e => !tcSoloMias || tcAsig(e.cid) === tcYo()).slice().reverse();
  return `<div class="tc-ctrl"><select onchange="tcSoloMias=this.value==='1';tcPintar()"><option value="0" ${!tcSoloMias ? 'selected' : ''}>De todos</option><option value="1" ${tcSoloMias ? 'selected' : ''}>De mis choferes</option></select>
    <span class="tc-sub">${l.length} cambios${tcD.desde ? ' desde las ' + tcHora(tcD.desde) : ''}</span></div>
    <div class="tc-caja">${l.length ? l.map(e => `<div class="tc-ev tc-ev-click" onclick='tcAbrir(${jsArg(e.cid)})'><span class="h">${tcHora(e.cuando)}</span><span class="tc-dot" style="background:${tcColorEv(e.tipo)}"></span><b>${esc(e.nombre)}</b>&nbsp;${esc(e.texto)}</div>`).join('') : '<div class="tc-vacio">Todavía no hubo cambios.</div>'}</div>`;
}
