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
let tcTurno = 'todos';          // todos (sin los que no tienen reparto hoy) | Mañana | Mediodía | Tarde | Todavía no salió | Sin reparto hoy
let tcAgrupar = 'turno';        // turno | zona (Gian: la zona no va primero)
let tcBuscar = '';              // buscador de chofer por nombre
let tcVerFiltros = false;       // panel de filtros abierto
let tcAleVista = 'abiertas';    // abiertas | curso | resueltas
let tcSoloMias = false;
let tcNeFiltro = 'todos';
let tcPanel = null;             // chofer abierto en el panel
let tcResolviendo = null;       // alerta con el formulario de resolver abierto
let tcAccion = null;
let tcTimer = null, tcReloj = null, tcProxima = null, tcPrimera = true;
let tcNovChofer = '';            // chofer elegido en el formulario de novedades
let tcFecha = '';                // '' = hoy; si no, un día anterior (aaaa-mm-dd)
let tcCerradoVisto = '';        // día cuyo cierre ya se mostró (para pasar solo una vez al Resumen)

const TC_REFRESCO_MS = 30000;

function mostrarBotonTorre() {
  $('torre-btn').hidden = !sesion.torre;
  if (!sesion.torre && $('planet-torre').classList.contains('active')) irA('planet-consultas');
}

function cargarTorre() {
  tcCargar();
  clearInterval(tcTimer);
  tcTimer = setInterval(() => {
    if (!document.hidden && $('planet-torre').classList.contains('active') && tcResolviendo === null && !_guia) tcCargar();
  }, TC_REFRESCO_MS);
  clearInterval(tcReloj);
  tcReloj = setInterval(() => { if (tcProxima != null) { tcProxima = Math.max(0, tcProxima - 1000); tcPintarReloj(); } }, 1000);
}

async function tcCargar() {
  const res = await api(tcFecha ? { action: 'torre_datos', fecha: tcFecha } : { action: 'torre_datos' });
  if (!res.ok) { if (tcPrimera) $('tc-cuerpo').innerHTML = `<div class="tc-vacio">${esc(res.error || 'No se pudo cargar la torre.')}</div>`; return; }
  // Hoy todavía no se leyó nada (antes de las 8): se muestra el resumen del último día
  if (tcPrimera && !tcFecha && !res.ultima && res.dias.length) { tcPrimera = false; tcFecha = res.dias[0]; tcTab = 'res'; return tcCargar(); }
  tcPrimera = false;
  tcD = res;
  // Los no entregados que después se entregaron (él en 2da visita, u otro chofer) van aparte: no cuentan
  tcD.neAnteriores = tcD.neAnteriores || [];
  tcD.neEntregados = tcD.ne.filter(n => n.final === 'entregado');
  tcD.ne = tcD.ne.filter(n => n.final !== 'entregado');
  tcProxima = res.proxima;
  // Cuando termina el reparto, la torre pasa sola al Resumen (una vez por día)
  if (res.cerrado && tcCerradoVisto !== res.fecha) { tcCerradoVisto = res.fecha; tcTab = 'res'; }
  // Al entrar, si no sigo a nadie, se ven todos
  if (tcVer === 'mios' && !tcD.choferes.some(c => tcAsig(c.id) === tcYo())) tcVer = 'todos';
  tcPintar();
  if (tcPanel) tcAbrir(tcPanel, true);
  // La primera vez que entra a la torre (en este dispositivo), la guía arranca sola
  if (!_guia && local.leer(claveGuiaTorre()) !== 1 && $('planet-torre').classList.contains('active')) setTimeout(tcGuia, 600);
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
const tcHora = ms => ms ? new Date(ms).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'America/Argentina/Buenos_Aires' }) : '';
// Desde cuándo no cambia: el último cambio, o si no hubo, cuando salió (o cuando la torre lo vio por primera vez)
const tcRefMov = c => c.ultimo || (c.salidas && c.salidas[0] && c.salidas[0].en) || c.primer || tcD.desde;
function tcMinsSin(c) { const ref = tcRefMov(c); return ref ? Math.max(0, Math.round((tcD.ahora - ref) / 60000)) : 0; }
// Salidas del día: cuando puso en camino paquetes de hoy, o entregó algo. Lo que arrastra en camino de
// ayer (deAyer) no cuenta como salida. Para datos de antes de que existieran las salidas, se estima.
// Lo que le pasaron en camino desde otro chofer (caminoTraido) tampoco es una salida suya
const tcHoyEnCamino = c => c.camino - (c.deAyer || 0) - (c.caminoTraido || 0);
function tcSalidas(c) {
  if (c.salidas && c.salidas.length) return c.salidas;
  if (tcHoyEnCamino(c) > 0) return [{ en: c.primer || tcD.desde, antes: c.primer ? 0 : 1 }];
  return [];
}
// Salió: puso paquetes de hoy en camino (o entregó de lo que tenía en camino). Las logísticas no usan
// "en camino": cuentan como salidas cuando entregan.
const tcSalio = c => tcSalidas(c).length > 0 || !!c.primer || (c.tipo === 'logistica' && c.ent > 0);
const tcHoraAR = (ms = tcD ? tcD.ahora : Date.now()) => { const d = new Date(ms - 3 * 3600000); return d.getUTCHours() + d.getUTCMinutes() / 60; };
// Un chofer puede salir más de una vez (por ejemplo, lo que quedó de ayer a la mañana y su ruta al mediodía).
// El turno, el ritmo y "sin entregas" se miden con la salida en curso (la última).
// Los que tienen turno fijo (se elige en su ficha) van siempre a ese grupo; el resto, por la hora de su última salida.
const TC_TURNOS = [['Mañana', 'salieron antes de las 11'], ['Mediodía', 'turno fijo, o salieron de 11 a 14'], ['Tarde', 'turno fijo, o salieron desde las 14'], ['Logísticas', 'logísticas y mensajerías (no usan en camino)'], ['Reintentos', 'solo tienen no entregados reasignados y los entregan sin ponerlos en camino'], ['Todavía no salió', 'con paquetes, sin salir'], ['Sin reparto hoy', 'solo pendientes de días anteriores']];
const TC_INICIO_TURNO = { Mañana: 0, Mediodía: 11, Tarde: 14 };
const tcTurnoFijo = c => (tcD.turnos || {})[c.id] || '';
const tcUltimaSalida = c => tcSalidas(c).slice(-1)[0] || null;
const tcTurnoDeHora = h => h < 11 ? 'Mañana' : h < 14 ? 'Mediodía' : 'Tarde';
function tcTurnoDe(c) {
  const s = tcUltimaSalida(c);
  // Sin salida y sin nada en camino ni en planta: si igual entrega (no entregados reasignados), es un reintento
  if (!s && !(c.planta > 0) && !(c.camino > 0) && !(c.tipo === 'logistica' && c.ent > 0)) return c.ent > 0 ? 'Reintentos' : 'Sin reparto hoy';
  if (tcTurnoFijo(c)) return tcTurnoFijo(c);
  if (c.tipo === 'logistica') return 'Logísticas';
  if (s) return tcTurnoDeHora(s.antes ? 0 : tcHoraAR(s.en));
  return 'Todavía no salió';
}
// Visitas hechas en la salida en curso (null si esa salida no tiene el dato: se usa el día entero)
// Visitas = entregas desde que salió + no entregados de hoy que marcó desde que salió. No se usa el total de
// no entregados de Lightdata: ahí entran y salen los reasignados de otros días y descuadran la cuenta.
function tcHechasSalida(c) {
  const s = tcUltimaSalida(c);
  if (!s || s.base == null) return null;
  const ent = s.baseEnt != null ? c.ent - s.baseEnt
    : tcD.eventos.filter(e => e.cid === c.id && e.tipo === 'ent' && e.cuando >= s.en).reduce((t, e) => t + (parseInt(String(e.texto).replace(/\D+/g, ''), 10) || 0), 0);
  const ne = tcD.ne.filter(n => n.cid === c.id && (n.detectado || 0) >= s.en).length;
  return Math.max(0, ent + ne);
}
// Con turno fijo al mediodía o a la tarde: si volvió de una salida anterior a su turno, todavía le falta salir
function tcFaltaSuTurno(c) {
  const fijo = tcTurnoFijo(c), desde = TC_INICIO_TURNO[fijo];
  // Solo mientras su turno todavía puede arrancar (mediodía hasta las 14, tarde hasta las 17); después, terminó
  if (!desde || !tcEsHoy() || tcHoraAR() >= desde + 3) return false;
  return !tcSalidas(c).some(s => !s.antes && tcHoraAR(s.en) >= desde - 1);
}
async function tcCambiarTurno(id, turno) {
  const c = tcD.choferes.find(x => x.id === id);
  const r = await api({ action: 'torre_turno', cid: id, turno, nombre: c ? c.nombre : '' });
  if (!r.ok) return toast(r.error || 'No se pudo');
  if (turno) tcD.turnos[id] = turno; else delete tcD.turnos[id];
  toast(turno ? `✓ ${c ? c.nombre : 'El chofer'} queda en el turno ${turno.toLowerCase()}` : '✓ Se ubica por la hora en que sale');
  tcPintar();
  tcAbrir(id, true);
}
// "salió 08:46" · "salió antes de 08:01" · "salió 08:46 y 14:20"
function tcTextoSalida(c) {
  const s = tcSalidas(c);
  return s.length ? 'salió ' + s.map(x => (x.antes ? 'antes de ' : '') + tcHora(x.en)).join(' y ') : '';
}
const tcMinsDesdeSalida = c => { const s = tcSalidas(c); return s.length ? Math.max(0, Math.round((tcD.ahora - s[s.length - 1].en) / 60000)) : 0; };
// Lo que le falta: en camino (1ra, 2da visita y reprogramados) y lo que sigue en planta
const tcFalta = c => c.camino + (c.planta || 0);
const tcPctRuta = c => c.asig ? Math.min(100, Math.round((c.ent + c.ne) / c.asig * 100)) : 0;
const TC_LIMITE_HORA = 21;
// A qué hora termina con el ritmo de esta salida (visitas por hora desde que salió). null si todavía no se puede saber.
// El ritmo se mide desde la primera entrega de la salida (así no cuenta el viaje del depósito a la zona).
// Si la salida no la tiene anotada (datos de antes), se busca la primera entrega en la Actividad.
function tcPrimeraVisita(c, s) {
  if (!s) return c.primer || tcD.desde;
  if (s.prim) return s.prim;
  const ev = tcD.eventos.filter(e => e.cid === c.id && e.cuando >= s.en);
  const e = ev.find(x => x.tipo === 'ent') || ev.find(x => x.tipo === 'ne');
  return e ? e.cuando : s.en;
}
function tcLlegada(c) {
  const falta = tcFalta(c), s = tcUltimaSalida(c), enSalida = tcHechasSalida(c);
  const hechas = enSalida ?? c.ent + c.ne, desde = tcPrimeraVisita(c, s);
  if (!falta || !tcSalio(c) || !desde || hechas < 5 || !tcEsHoy()) return null;
  const horas = Math.max(0.5, (tcD.ahora - desde) / 3600000);
  const ritmo = hechas / horas;
  const eta = tcD.ahora + falta / ritmo * 3600000;
  const limite = Date.parse(`${tcD.fecha}T${String(TC_LIMITE_HORA).padStart(2, '0')}:00:00-03:00`);
  return { eta, ritmo: Math.round(ritmo), tarde: eta > limite };
}
const tcEfect = c => c.ent + c.ne ? Math.round(c.ent / (c.ent + c.ne) * 100) : null;
const tcColorEf = e => e == null ? 'var(--text-muted)' : e >= 90 ? 'var(--success)' : e >= 80 ? 'var(--warning)' : 'var(--danger)';
// El estado sale de lo que entrega: "iniciar" y "terminar" de la app no se usan
function tcEstado(c) {
  // Lo primero: todo tiene que estar en camino. Lo que sigue en planta es que no tocó iniciar ruta.
  if (c.planta > 0) return tcSalio(c) ? ['Con paquetes en planta', 'tc-mal'] : ['No inició ruta', tcHoraAR() >= 10 ? 'tc-mal' : 'tc-info'];
  if (!c.camino) {
    if (!tcSalio(c)) return c.ent > 0 && c.tipo !== 'logistica' ? ['Reintentos', 'tc-info'] : c.ne ? ['Sin reparto hoy', 'tc-info'] : ['Sin salir', 'tc-info'];
    // Volvió de una salida anterior a su turno fijo: todavía le falta salir con su ruta
    if (tcFaltaSuTurno(c)) return [`Volvió · sale ${tcTurnoFijo(c) === 'Tarde' ? 'a la tarde' : 'al mediodía'}`, 'tc-info'];
    return [tcSalidas(c).length > 1 ? `Terminó (${tcSalidas(c).length} salidas)` : 'Terminó', 'tc-ok'];
  }
  if (tcHoyEnCamino(c) <= 0 && c.deAyer && !tcSalio(c)) return ['En camino de ayer', 'tc-ojo'];
  if (!tcSalio(c)) return ['Sin salir', 'tc-info'];
  // Salió (puso paquetes en camino) pero en esta salida todavía no entregó nada
  const hechas = tcHechasSalida(c);
  if (hechas === 0 || (hechas == null && !c.primer && !c.ent)) {
    const n = tcSalidas(c).length > 1 ? ` (${tcSalidas(c).length}ª salida)` : '';
    return tcMinsDesdeSalida(c) >= 90 ? ['Sin entregas hace rato' + n, 'tc-mal'] : ['En camino, sin entregas' + n, 'tc-info'];
  }
  const m = tcMinsSin(c);
  if (m >= 60) return ['Parado hace rato', 'tc-mal'];
  if (m >= 30) return ['Sin movimiento', 'tc-ojo'];
  return ['En ruta', 'tc-info'];
}
const tcGrupoDe = c => c.tipo === 'logistica' ? 'Logísticas y mensajerías' : 'Choferes';
const tcRegionDe = c => c.region || 'Sin zona';
const tcEnZona = c => tcZona === 'todas' || (tcZona.startsWith('R:') && tcRegionDe(c) === tcZona.slice(2)) || (tcZona.startsWith('Z:') && c.zona === tcZona.slice(2));
const tcEnTurno = c => !tcEsHoy() || (tcTurno === 'todos' ? tcTurnoDe(c) !== 'Sin reparto hoy' : tcTurnoDe(c) === tcTurno);
const tcEnVista = c => !(tcVer === 'mios' && tcAsig(c.id) !== tcYo()) && !(tcVer === 'libres' && tcAsig(c.id)) && (tcGrupo === 'todos' || tcGrupoDe(c) === tcGrupo) && tcEnZona(c) && tcEnTurno(c) && (!tcBuscar || normalizar(c.nombre).includes(normalizar(tcBuscar)));
// Regiones en orden (las que tienen más choferes primero; "Sin zona" al final)
function tcRegiones(lista) {
  const n = {};
  lista.forEach(c => { const r = tcRegionDe(c); n[r] = (n[r] || 0) + 1; });
  return Object.keys(n).sort((a, b) => (a === 'Sin zona') - (b === 'Sin zona') || n[b] - n[a] || a.localeCompare(b));
}
function tcPasaFiltro(c) {
  const e = tcEstado(c)[0], ef = tcEfect(c);
  return tcFiltro === 'todos' || (tcFiltro === 'planta' && c.planta > 0) || (tcFiltro === 'tarde' && (tcLlegada(c) || {}).tarde) || (tcFiltro === 'calle' && c.camino > 0) || (tcFiltro === 'alerta' && (['Sin movimiento', 'Parado hace rato'].includes(e) || e.startsWith('Sin entregas hace rato'))) || (tcFiltro === 'bajo' && ef != null && ef < 85);
}
const tcNeDe = id => tcD.ne.filter(n => n.cid === id);
// Lightdata a veces trae la localidad dentro de la dirección y repetida: se dejan las partes una sola vez
function tcDireccion(dir, loc) {
  const partes = [];
  [...String(dir || '').split(','), String(loc || '')].map(x => x.replace(/\s+/g, ' ').trim()).filter(Boolean)
    .forEach(p => { if (!partes.some(q => normalizar(q) === normalizar(p))) partes.push(p); });
  return partes.join(', ');
}
const tcPrimerMov = c => c.primer ? tcHora(c.primer) : '—';

// ── Alertas: se calculan con los datos; el servidor guarda quién la ve y cómo se resolvió ──
function tcAlertas() {
  if (!tcD) return [];
  const L = [], porId = {};
  tcD.choferes.forEach(c => {
    porId[c.id] = c;
    const e = tcEstado(c)[0];
    // Lo primero: todos los paquetes tienen que estar en camino. Lo que sigue en planta es que no tocó iniciar ruta.
    if (c.planta > 0 && tcEsHoy() && (tcSalio(c) || tcHoraAR() >= 10)) L.push({ id: 'planta' + c.id, cid: c.id, nivel: 'alta', orden: 0,
      titulo: `${c.planta} ${c.planta === 1 ? 'paquete' : 'paquetes'} en planta: ${c.nombre}`,
      detalle: `No los puso en camino: no tocó iniciar ruta${c.camino ? ` (tiene ${c.camino} en camino)` : ''}. Llamalo para que inicie la ruta, o avisá a reprogramación si no los lleva.` });
    if (c.deAyer > 0 && tcEsHoy()) L.push({ id: 'ayer' + c.id, cid: c.id, nivel: '', orden: 1,
      titulo: `${c.deAyer} en camino de ayer sin cerrar: ${c.nombre}`,
      detalle: `Terminó el último día con ${c.deAyer} ${c.deAyer === 1 ? 'paquete' : 'paquetes'} en camino y hoy los sigue teniendo. Preguntale si los tiene encima o si hay que cerrarlos.` });
    if (e.startsWith('Sin entregas hace rato')) L.push({ id: 'sinent' + c.id + '-' + (tcSalidas(c).slice(-1)[0] || {}).en, cid: c.id, nivel: 'alta', orden: 2,
      titulo: `Sin entregas hace ${tcMinsDesdeSalida(c)} min: ${c.nombre}`,
      detalle: `Tiene ${tcHoyEnCamino(c)} en camino desde ${tcSalidas(c).slice(-1)[0].antes ? 'antes de ' : ''}las ${tcHora(tcSalidas(c).slice(-1)[0].en)} y ${tcSalidas(c).length > 1 ? 'en esta salida ' : ''}todavía no entregó nada. ¿Está yendo a la zona o no arrancó?` });
    if (e === 'Sin movimiento' || e === 'Parado hace rato') L.push({ id: 'parado' + c.id + '-' + (c.ultimo || 'ini'), cid: c.id, nivel: e === 'Parado hace rato' ? 'alta' : '', orden: 2,
      titulo: `${e}: ${c.nombre}`, detalle: `Hace ${tcMinsSin(c)} min que no entrega ni marca nada. Le quedan ${c.camino} en camino.` });
    const ll = tcLlegada(c);
    if (ll && ll.tarde) L.push({ id: 'tarde' + c.id, cid: c.id, nivel: '', orden: 3,
      titulo: `A este ritmo termina a las ${tcHora(ll.eta)}: ${c.nombre}`,
      detalle: `Le faltan ${tcFalta(c)} paquetes${c.dir ? ` (${c.dir.faltan} direcciones)` : ''} y viene haciendo ${ll.ritmo} visitas por hora. No llega antes de las ${TC_LIMITE_HORA}.` });
    const rep = tcD.reportes[c.id], repListo = rep && (rep.estado === 'enviado' || rep.estado === 'cancelado');
    if (e.startsWith('Terminó') && tcEsHoy() && !repListo && c.tipo !== 'logistica' && tcMinsSin(c) >= 10) L.push({ id: 'fin' + c.id, cid: c.id, nivel: 'info', fin: true, orden: 5,
      titulo: `Terminó: ${c.nombre}`, detalle: `No le quedan paquetes en camino. Entregó ${c.ent} de ${c.asig}${c.ne ? `, ${c.ne} no entregados` : ''}. ` +
        (rep && rep.estado === 'pendiente' ? 'El reporte de fin de ruta está saliendo por WhatsApp.' : rep && rep.estado === 'error' ? `El reporte no salió: ${rep.detalle}.`
          : `El reporte de fin de ruta se le manda solo a las ${tcHora(tcRefMov(c) + TC_ESPERA_REPORTE)} si no vuelve a salir.`) });
  });
  tcD.novedades.forEach(n => L.push({ id: 'nov' + n.id, cid: n.cid, nivel: 'alta', orden: 1,
    titulo: `Novedad: ${n.chofer} — ${n.tipo}`, detalle: `${n.detalle ? n.detalle + ' · ' : ''}${n.en_camino} paquetes en camino · cargó ${tcNombreDe(n.cargo)} a las ${tcHora(n.cargado_en)}${n.aviso_estado === 'enviado' ? ' · ✓ avisado a reprogramadores' : n.aviso_estado === 'pendiente' ? ' · ⏳ aviso saliendo' : ''}` }));
  // No entregados: una sola alerta por chofer con los que les falta foto u observación (o hay que revisar).
  // Los completos no avisan. Vuelve a avisar solo si aparece uno nuevo incompleto.
  const incompletos = {};
  tcD.ne.filter(n => porId[n.cid] && n.cumple !== 'si').forEach(n => (incompletos[n.cid] = incompletos[n.cid] || []).push(n));
  Object.entries(incompletos).forEach(([cid, l]) => {
    const faltan = l.filter(n => n.cumple === 'no'), revisar = l.length - faltan.length;
    const ult = Math.max(...l.map(n => n.detectado || 0));
    const partes = [faltan.length ? `${faltan.length} sin foto u observación` : '', revisar ? `${revisar} para revisar` : ''].filter(Boolean).join(' y ');
    L.push({ id: 'nei' + cid + '-' + ult, cid, nivel: faltan.length ? 'alta' : '', orden: 4, verNe: true,
      titulo: `${l.length === 1 ? '1 no entregado' : l.length + ' no entregados'} ${partes}: ${porId[cid].nombre}`,
      detalle: l.slice(0, 3).map(n => `#${n.did} ${tcDireccion(n.direccion, n.localidad)} (${n.cumple === 'no' ? n.motivo : 'para revisar'})`).join(' · ') + (l.length > 3 ? ` · y ${l.length - 3} más` : '') });
  });
  // Primero paquetes en planta, después novedades, parados, los que no llegan, no entregados y los que terminaron
  return L.map((a, i) => ({ ...a, i, est: tcD.alertas[a.id] || null })).sort((a, b) => (a.orden ?? 9) - (b.orden ?? 9) || a.i - b.i);
}
const tcDeAlerta = a => !tcSoloMias || tcAsig(a.cid) === tcYo();
const tcAbierta = a => !(a.est && a.est.resuelta_por);

// ── Pintar ──
function tcPintar() {
  if (!tcD) return;
  const al = tcAlertas(), abiertas = al.filter(tcAbierta), base = tcD.choferes.filter(tcEnVista);
  const finDia = tcD.choferes.reduce((m, c) => Math.max(m, c.ultimo || 0), 0);
  $('tc-msg').innerHTML = !tcEsHoy() ? `<div class="alert-banner alert-info">Estás viendo el ${esc(tcFechaLinda(tcD.fecha))}. <a href="#" onclick="tcElegirDia(tcD.hoy);return false">Volver a hoy</a></div>`
    : tcD.cerrado ? `<div class="alert-banner alert-info">🏁 Terminó el reparto de hoy${finDia ? ' (último movimiento a las ' + tcHora(finDia) + ')' : ''}. Mirá el <a href="#" onclick="tcIrTab('res');return false">Resumen del día</a>.</div>`
    : tcD.mensaje ? `<div class="alert-banner alert-warning">${esc(tcD.mensaje)}</div>` : '';
  const libres = tcD.choferes.filter(c => !tcAsig(c.id) && c.camino).length;
  $('tc-equipo').innerHTML = `<b style="color:var(--text)">Mirando la torre:</b>` + tcD.equipo.map(p => `
    <span class="tc-persona ${p.usuario === tcYo() ? 'yo' : ''}">${tcAv(p.usuario)} ${esc(p.nombre)}${p.usuario === tcYo() ? ' (vos)' : ''} · ${tcD.choferes.filter(c => tcAsig(c.id) === p.usuario).length}
      ${p.conectado ? '<span class="tc-online" title="Conectado"></span>' : ''}</span>`).join('') +
    `<span class="tc-aviso-libres ${libres ? 'hay' : ''}">${libres ? `⚠ ${libres} en la calle sin nadie que los siga` : 'Todos tienen a alguien'}</span>`;
  const S = k => base.reduce((t, c) => t + (c[k] || 0), 0), ent = S('ent'), ne = S('ne'), act = abiertas.filter(tcDeAlerta).length;
  const planta = S('planta');
  $('tc-stats').innerHTML = [[base.filter(c => c.camino).length, 'En calle'], [ent, 'Entregados', 'var(--success)'], [ne, 'No entregados', 'var(--danger)'],
    [S('camino'), 'En camino'], [planta, 'En planta', planta ? 'var(--danger)' : ''], [(ent + ne ? Math.round(ent / (ent + ne) * 100) : 0) + '%', 'Efectividad'], [act, 'Alertas', act ? 'var(--warning)' : '']]
    .map(k => `<div class="stat-card"><div class="stat-number" style="${k[2] ? 'color:' + k[2] : ''}">${k[0]}</div><div class="stat-label">${k[1]}</div></div>`).join('');
  const mias = abiertas.filter(a => tcAsig(a.cid) === tcYo()).length;
  $('sb-torre').textContent = mias; $('sb-torre').hidden = !mias;
  const tabs = [['seg', 'Seguimiento'], ['ale', 'Alertas', act], ['ne', 'No entregados', tcD.ne.length], ['nov', 'Novedades', tcD.novedades.length], ['act', 'Actividad', tcD.eventos.length], ['res', 'Resumen del día']];
  const dias = [...new Set([tcD.hoy, ...tcD.dias])];
  $('tc-tabs').innerHTML = tabs.map(x => `<button class="client-chip ${tcTab === x[0] ? 'active' : ''}" onclick="tcIrTab('${x[0]}')">${x[1]}${x[2] ? ` <span class="cnt">${x[2]}</span>` : ''}</button>`).join('') +
    `<select class="tc-dia" onchange="tcElegirDia(this.value)" aria-label="Día">${dias.map(f => `<option value="${f}" ${f === tcD.fecha ? 'selected' : ''}>${f === tcD.hoy ? 'Hoy' : esc(tcFechaLinda(f))}</option>`).join('')}</select>`;
  $('planet-torre').classList.toggle('tc-pasado', !tcEsHoy());
  tcPintarReloj();
  if (tcResolviendo !== null && tcTab === 'ale') return;   // no pisar lo que se está escribiendo
  if (tcTab === 'seg' && document.activeElement && document.activeElement.classList.contains('tc-buscar')) { tcPintarLista(); return; }   // no cortar lo que se escribe
  if (tcTab === 'nov' && $('tc-nov-det') && ($('tc-nov-det').value || document.activeElement === $('tc-nov-det'))) return;
  $('tc-cuerpo').innerHTML = { seg: tcVistaSeg, ale: () => tcVistaAle(al), ne: tcVistaNE, nov: tcVistaNov, act: tcVistaAct, res: tcVistaResumen }[tcTab]();
  if (tcTab === 'nov') tcPreviaNov();
}
function tcIrTab(t) { tcTab = t; tcResolviendo = null; tcPintar(); }
function tcElegirDia(f) { tcFecha = f === tcD.hoy ? '' : f; tcCerradoVisto = ''; tcPanel = null; tcCerrar(); tcCargar(); }
const tcEsHoy = () => !tcFecha || tcFecha === tcD.hoy;
const tcFechaLinda = f => { const d = new Date(f + 'T12:00:00'); return d.toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' }); };
function tcPintarReloj() {
  if (!tcD) return;
  const p = tcProxima != null && tcEsHoy() ? Math.round(tcProxima / 1000) : null;
  $('tc-act').textContent = (tcD.ultima ? `Lectura de Lightdata ${tcHora(tcD.ultima)} (${tcD.segundos}s)` : 'Sin lecturas todavía') +
    (p != null ? ` · próxima en ${Math.floor(p / 60)}:${String(p % 60).padStart(2, '0')}` : '');
}

// Controles del seguimiento: a la vista solo "Mis choferes / Todos", los turnos y un buscador. El resto
// (zona, tipo, estado, sin asignar, agrupar) va en "Filtros", y lo que esté puesto se ve como etiqueta con ✕.
const TC_ESTADOS_FILTRO = [['todos', 'Cualquier estado'], ['planta', 'Con paquetes en planta'], ['calle', 'Con paquetes en camino'], ['tarde', 'No llegan antes de las 21'], ['alerta', 'Parados o sin entregas'], ['bajo', 'Efectividad < 85%']];
function tcEtiquetasFiltro() {
  const t = [];
  if (tcVer === 'libres') t.push(['Sin asignar', "tcVer='todos'"]);
  if (tcZona !== 'todas') t.push([(tcZona.startsWith('R:') ? 'Región ' : 'Zona ') + tcZona.slice(2), "tcZona='todas'"]);
  if (tcGrupo !== 'todos') t.push([tcGrupo, "tcGrupo='todos'"]);
  if (tcFiltro !== 'todos') t.push([(TC_ESTADOS_FILTRO.find(x => x[0] === tcFiltro) || [, tcFiltro])[1], "tcFiltro='todos'"]);
  if (['Todavía no salió', 'Sin reparto hoy'].includes(tcTurno)) t.push([tcTurno, "tcTurno='todos'"]);
  if (tcBuscar) t.push([`“${tcBuscar}”`, "tcBuscar=''"]);
  return t;
}
function tcPanelFiltros() {
  const sel = (label, onchange, opciones, valor) => `<label class="tc-filtro"><span>${label}</span><select onchange="${onchange}">${opciones.map(([v, t]) => `<option value="${esc(v)}" ${valor === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
  const zonas = [['todas', 'Todas las zonas']];
  tcRegiones(tcD.choferes).forEach(r => {
    zonas.push(['R:' + r, r === 'Sin zona' ? 'Sin zona' : r + ' (toda la región)']);
    [...new Set(tcD.choferes.filter(c => tcRegionDe(c) === r && c.zona).map(c => c.zona))].sort((a, b) => a.localeCompare(b, 'es', { numeric: true })).forEach(z => zonas.push(['Z:' + z, '   ' + z]));
  });
  return `<div class="tc-filtros">
    ${sel('Zona', 'tcZona=this.value;tcPintar()', zonas, tcZona)}
    ${sel('Estado', 'tcFiltro=this.value;tcPintar()', TC_ESTADOS_FILTRO, tcFiltro)}
    ${tcEsHoy() ? sel('Turno', 'tcTurno=this.value;tcPintar()', [['todos', 'Todos (con reparto hoy)'], ...TC_TURNOS.map(t => [t[0], t[0]])], tcTurno) : ''}
    ${sel('Quién lo sigue', 'tcVer=this.value;tcPintar()', [['mios', 'Mis choferes'], ['todos', 'Todos'], ['libres', 'Sin asignar']], tcVer)}
    ${sel('Tipo', 'tcGrupo=this.value;tcPintar()', [['todos', 'Choferes y logísticas'], ['Choferes', 'Choferes'], ['Logísticas y mensajerías', 'Logísticas y mensajerías']], tcGrupo)}
    ${sel('Agrupar', 'tcAgrupar=this.value;tcPintar()', [['zona', 'Por zona'], ['turno', 'Por turno']], tcAgrupar)}
    <button class="tc-mini" onclick="tcVer='todos';tcZona='todas';tcGrupo='todos';tcFiltro='todos';tcTurno='todos';tcBuscar='';tcPintar()">Limpiar filtros</button></div>`;
}
function tcVistaSeg(soloLista) {
  const n = f => tcD.choferes.filter(c => f(c) && tcEnZona(c) && tcEnTurno(c)).length;
  const vv = [['mios', 'Mis choferes', n(c => tcAsig(c.id) === tcYo())], ['todos', 'Todos', n(() => true)]];
  const porTurno = tcAgrupar === 'turno';
  const salidaDe = c => (tcSalidas(c)[0] || {}).en || Infinity;
  const lista = tcD.choferes.filter(c => tcEnVista(c) && tcPasaFiltro(c)).sort((a, b) => porTurno ? salidaDe(a) - salidaDe(b) || a.nombre.localeCompare(b.nombre)
    : (a.zona || '~').localeCompare(b.zona || '~', 'es', { numeric: true }) || (b.camino > 0) - (a.camino > 0) || a.nombre.localeCompare(b.nombre));
  // Turnos: los que salieron a la mañana, al mediodía, a la tarde, los que no salieron y los que hoy no tienen reparto
  const enTurnos = tcD.choferes.filter(c => !(tcVer === 'mios' && tcAsig(c.id) !== tcYo()) && !(tcVer === 'libres' && tcAsig(c.id)) && tcEnZona(c));
  // Turnos a la vista: Mañana, Mediodía y Tarde (tocar el que está activo lo saca)
  const turnos = TC_TURNOS.slice(0, 3).map(([t, d]) => [t, enTurnos.filter(c => tcTurnoDe(c) === t).length, d]);
  const etiquetas = tcEtiquetasFiltro();
  const controles = `<div class="tc-ctrl tc-ctrl-seg">
      <div class="tc-segm">${vv.map(x => `<button class="${tcVer === x[0] || (x[0] === 'todos' && tcVer === 'libres') ? 'active' : ''}" onclick="tcVer='${x[0]}';tcPintar()">${x[1]} <span class="cnt">${x[2]}</span></button>`).join('')}</div>
      ${tcEsHoy() ? `<div class="tc-segm">${turnos.map(x => `<button class="${tcTurno === x[0] ? 'active' : ''}" title="${x[2]}" onclick="tcTurno=tcTurno==='${x[0]}'?'todos':'${x[0]}';tcPintar()">${x[0]} <span class="cnt">${x[1]}</span></button>`).join('')}</div>` : ''}
      <input class="tc-buscar" type="search" placeholder="Buscar chofer…" value="${esc(tcBuscar)}" oninput="tcBuscar=this.value;tcPintarLista()" aria-label="Buscar chofer">
      <button class="tc-mini ${tcVerFiltros || etiquetas.length ? 'p' : ''}" onclick="tcVerFiltros=!tcVerFiltros;tcPintar()">⚙ Filtros${etiquetas.length ? ` (${etiquetas.length})` : ''}</button></div>
    ${tcVerFiltros ? tcPanelFiltros() : ''}
    ${etiquetas.length ? `<div class="tc-etiquetas">${etiquetas.map(([t, saca]) => `<span class="tc-etiqueta">${esc(t)}<button onclick="${saca};tcPintar()" aria-label="Sacar filtro">✕</button></span>`).join('')}</div>` : ''}`;
  let cuerpo = '';
  (porTurno ? TC_TURNOS.map(t => t[0]) : tcRegiones(lista)).forEach(g => {
    const del = lista.filter(c => (porTurno ? tcTurnoDe(c) : tcRegionDe(c)) === g);
    if (!del.length) return;
    const e = del.reduce((t, c) => t + c.ent, 0), x = del.reduce((t, c) => t + c.ne, 0), ef = e + x ? Math.round(e / (e + x) * 100) : 0;
    const libres = del.filter(c => !tcAsig(c.id)).map(c => c.id);
    const siguen = [...new Set(del.map(c => tcAsig(c.id)).filter(Boolean))];
    cuerpo += `<tr class="tc-grupo"><td colspan="6"><div class="tc-grupo-fila"><b>${porTurno ? esc(g) + ' <span class="tc-sub">· ' + esc((TC_TURNOS.find(t => t[0] === g) || [])[1] || '') + '</span>' : g === 'Sin zona' ? 'Sin zona' : 'Zona ' + esc(g)}</b><span class="tc-sub">${del.length} · efectividad <b style="color:${tcColorEf(ef)}">${ef}%</b> · ${x} no entregados</span>
      ${siguen.length ? `<span class="tc-sub tc-siguen">la siguen ${siguen.map(tcAv).join('')}</span>` : ''}
      ${libres.length ? `<button class="tc-mini p" style="margin-left:auto" onclick='tcAsignar(${jsArg(libres)}, tcYo())'>Tomar los ${libres.length} libres</button>` : ''}</div></td></tr>` + del.map(tcFila).join('');
  });
  if (!lista.length) cuerpo = `<tr><td colspan="6" class="tc-sub" style="text-align:center;padding:28px">${tcVer === 'mios' && !tcBuscar ? 'Todavía no tomaste choferes. Pasá a <b>Todos</b> y tocá <b>Tomar</b>.' : tcD.choferes.length ? 'Ningún chofer con estos filtros.' : 'Todavía no hay choferes leídos hoy.'}</td></tr>`;
  const tabla = `<div class="tc-caja tabla-scroll"><table class="tabla-admin tc-tabla"><tr><th>Chofer</th><th>Ruta</th><th>No entregados</th><th title="Con el ritmo de esta salida">Termina</th><th>Estado</th><th>Lo sigue</th></tr>${cuerpo}</table></div>`;
  if (soloLista) return tabla;
  return `${controles}<div id="tc-lista">${tabla}</div>
    <p class="tc-nota">Todos los paquetes tienen que estar en camino: lo que sigue en planta es que no tocó iniciar ruta. "Termina" sale del ritmo de su salida (visitas por hora). "Hace N min" es el último cambio que vio la torre (lee Lightdata cada 5 min). La zona es donde tiene más envíos asignados hoy.</p>`;
}
// Al buscar se repinta solo la lista (así no se pierde lo que se está escribiendo)
function tcPintarLista() { const l = $('tc-lista'); if (l) l.innerHTML = tcVistaSeg(true); }
// Barra de la ruta: entregados (verde), no entregados (rojo), en camino (azul) y en planta (gris rayado)
function tcBarraRuta(c) {
  const w = x => c.asig ? Math.min(100, x / c.asig * 100) + '%' : '0';
  return `<div class="tc-ruta"><div class="tc-bar tc-bar-ruta"><i style="width:${w(c.ent)};background:var(--success)"></i><i style="width:${w(c.ne)};background:var(--danger)"></i><i style="width:${w(c.camino)}" class="tc-b-camino"></i><i style="width:${w(c.planta || 0)}" class="tc-b-planta"></i></div>
    <b class="tc-pct">${tcPctRuta(c)}%</b></div>`;
}
function tcCeldaLlegada(c) {
  if (!tcFalta(c)) return c.ent + c.ne ? '<span class="tc-sub">terminó</span>' : '—';
  const ll = tcLlegada(c);
  if (!ll) return `<span class="tc-sub" title="Se calcula cuando lleva al menos 5 visitas">—</span>`;
  return `<b style="color:${ll.tarde ? 'var(--danger)' : 'var(--success)'}" title="${ll.ritmo} visitas por hora">${tcHora(ll.eta)}</b>${ll.tarde ? '<div class="tc-sub" style="color:var(--danger)">después de las ' + TC_LIMITE_HORA + '</div>' : ''}`;
}
function tcFila(c) {
  const [e, cl] = tcEstado(c), ef = tcEfect(c), m = tcMinsSin(c), falta = tcFalta(c);
  const faltan = tcNeDe(c.id).filter(n => n.cumple !== 'si').length;
  // Debajo del nombre, corto: zona · salida · turno fijo
  const sub = [c.zona, tcEsHoy() ? tcTextoSalida(c) : '', tcTurnoFijo(c) ? 'turno ' + tcTurnoFijo(c).toLowerCase() : '', c.tipo === 'logistica' ? 'logística' : ''].filter(Boolean).map(esc).join(' · ');
  const resto = [falta ? `<b>${falta}</b> ${falta === 1 ? 'falta' : 'faltan'}` : 'nada pendiente', c.dir && falta ? `${c.dir.faltan} dir.` : '', `${c.ent + c.ne} visitas`].filter(Boolean).join(' · ');
  const mov = c.camino && tcSalio(c) ? (c.ultimo ? `hace ${m} min` : `sin cambios desde ${tcHora(tcRefMov(c))}`) : '';
  const sigue = tcAsig(c.id);
  return `<tr class="tc-fila" onclick='tcAbrir(${jsArg(c.id)})'>
    <td class="tc-c-chofer"><b>${esc(c.nombre)}</b>${c.deAyer ? ` <span class="tc-chip tc-ojo" title="Terminó el último día con estos paquetes en camino y hoy los sigue teniendo">${c.deAyer} de ayer</span>` : ''}${c.raro ? ` <span class="tc-chip tc-ojo" title="${esc(c.raro.motivo)}: se espera la próxima lectura para confirmarlo">⚠ dato raro</span>` : ''}<div class="tc-sub">${sub || c.asig + ' paquetes'}</div></td>
    <td class="tc-c-ruta">${tcBarraRuta(c)}<div class="tc-sub" title="${c.ent} entregados · ${c.camino} en camino${c.dir && falta ? ` · direcciones contadas a las ${tcHora(c.dir.en)}` : ''}">${resto}${c.planta ? ` · <b style="color:var(--danger)">${c.planta} en planta</b>` : ''}</div></td>
    <td><span class="tc-ne-num">${c.ne}</span>${faltan ? ` <span class="tc-chip tc-ojo" title="sin foto u observación, o para revisar">⚠ ${faltan}</span>` : ''}<div class="tc-sub">efect. <b style="color:${tcColorEf(ef)}">${ef == null ? '—' : ef + '%'}</b></div></td>
    <td>${tcCeldaLlegada(c)}</td>
    <td><span class="tc-chip ${cl}">${e}</span>${tcChipNov(c.id)}${tcChipReporte(c.id)}${mov ? `<div class="tc-sub">${mov}</div>` : ''}</td>
    <td>${sigue ? `<span title="Lo sigue ${esc(sigue === tcYo() ? 'vos' : tcNombreDe(sigue))}">${tcAv(sigue)}</span>` : `<button class="tc-mini p" onclick='event.stopPropagation();tcAsignar(${jsArg([c.id])}, tcYo())'>Tomar</button>`}</td></tr>`;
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
    <div style="margin:14px 0 4px">${tcBarraRuta(c)}</div>
    <div class="stats-row" style="margin:8px 0 14px"><div class="stat-card"><div class="stat-number">${tcFalta(c)}</div><div class="stat-label">Le faltan${c.dir && tcFalta(c) ? ` · ${c.dir.faltan} dir.` : ''}</div></div>
      <div class="stat-card"><div class="stat-number">${c.ent + c.ne}</div><div class="stat-label">Visitas</div></div>
      <div class="stat-card"><div class="stat-number" style="color:var(--danger)">${c.ne}</div><div class="stat-label">No entr.</div></div>
      <div class="stat-card"><div class="stat-number" style="color:${tcColorEf(ef)}">${ef == null ? '—' : ef + '%'}</div><div class="stat-label">Efectividad</div></div></div>
    <span class="tc-chip ${cl}">${e}</span>
    ${c.raro ? `<div class="alert-banner alert-warning" style="margin:10px 0 0">⚠ ${esc(c.raro.motivo)} a las ${tcHora(c.raro.en)}. Parece un error de Lightdata: quedan los números de antes hasta confirmarlo en la próxima lectura.</div>` : ''}
    <div class="section-label">Estados de sus ${c.asig} paquetes</div>
    <div class="tc-estados">${tcDetalleEstados(c)}</div>
    <div class="tc-kv"><span>Termina (a este ritmo)</span><span>${(() => { const ll = tcLlegada(c); return ll ? `<b style="color:${ll.tarde ? 'var(--danger)' : 'var(--success)'}">${tcHora(ll.eta)}</b> · ${ll.ritmo} visitas por hora` : tcFalta(c) ? 'se calcula cuando lleva al menos 5 visitas' : 'no le queda nada'; })()}</span>
      ${c.dir ? `<span>Direcciones</span><span>le faltan ${c.dir.faltan} de ${c.dir.total} <span class="tc-sub">(contadas ${tcHora(c.dir.en)})</span></span>` : ''}
      ${tcEsHoy() ? `<span>Salida</span><span>${tcTextoSalida(c) || 'todavía no salió'} <span class="tc-sub">· turno: ${esc(tcTurnoDe(c))}</span></span>` : ''}
      <span>Turno fijo</span><span><select class="tc-pasar" onchange='tcCambiarTurno(${jsArg(id)}, this.value)' aria-label="Turno fijo">${[['', 'Según la hora en que sale'], ['Mañana', 'Mañana'], ['Mediodía', 'Mediodía'], ['Tarde', 'Tarde']].map(([v, t]) => `<option value="${v}" ${tcTurnoFijo(c) === v ? 'selected' : ''}>${t}</option>`).join('')}</select></span>
      ${c.deAyer ? `<span>De ayer</span><span style="color:var(--warning-text)">${c.deAyer} en camino sin cerrar desde el último día</span>` : ''}
      ${c.neTraido || c.caminoTraido ? `<span>Le pasaron</span><span>${[c.neTraido ? `${c.neTraido} no ${c.neTraido === 1 ? 'entregado' : 'entregados'} de otro día` : '', c.caminoTraido ? `${c.caminoTraido} en camino de otro chofer` : ''].filter(Boolean).join(' y ')} <span class="tc-sub">(no cuentan como suyos)</span></span>` : ''}
      <span>Primer movimiento</span><span>${tcPrimerMov(c)}</span>
      <span>Último movimiento</span><span>${c.ultimo ? tcHora(c.ultimo) + ` (hace ${tcMinsSin(c)} min)` : 'sin cambios desde que arrancó la torre'}</span></div>
    ${tcNovDe(id).map(n => `<div class="alert-banner alert-danger" style="margin:12px 0 0"><strong>${esc(n.tipo)}</strong>${n.detalle ? ' — ' + esc(n.detalle) : ''} <span class="tc-sub">(${tcHora(n.cargado_en)})</span></div>`).join('')}
    ${tcEsHoy() ? `<div style="margin:12px 0"><button class="tc-mini" onclick='tcIrNovedad(${jsArg(id)})'>🚨 Cargar novedad</button></div>` : ''}
    <div class="section-label">Reporte de fin de ruta</div>
    <div class="tc-rep-panel">${tcTextoReporte(id)}${tcEsHoy() && c.ent + c.ne > 0 ? `<button class="tc-mini p" onclick='tcVerReporte(${jsArg(id)})'>📤 Ver reporte</button>` : ''}</div>
    <div class="section-label">No entregados (${nes.length} de ${c.ne} con detalle)</div>
    ${nes.length ? nes.map(n => tcTarjetaNE(n)).join('') :'<p class="tc-sub">Todavía sin detalle: la torre trae las fichas de a poco para no cargar Lightdata.</p>'}
    <div class="section-label" style="margin-top:16px">Lo que fue pasando</div>
    ${evs.length ? evs.map(tcEvento).join('') : '<p class="tc-sub">Sin cambios desde que arrancó la torre.</p>'}`;
  if (!refrescar) { $('tc-panel').classList.add('on'); $('tc-fondo').classList.add('on'); }
}
// Cuántos paquetes hay en cada estado de Lightdata (lo que lee la torre de En mano RUT)
const TC_ESTADOS = [['planta', 'En planta', 'var(--danger)'], ['retirado', 'Retirado (en planta)', 'var(--danger)'], ['camino', 'En camino', 'var(--info-text)'],
  ['camino2', 'En camino 2da visita', 'var(--info-text)'], ['reprogramado', 'En camino reprogramado', 'var(--info-text)'], ['ent', 'Entregado', 'var(--success)'],
  ['ent2', 'Entregado 2da visita', 'var(--success)'], ['pickup', 'Entregado en punto pickup', 'var(--success)'], ['ne', 'No entregado', 'var(--danger)'],
  ['ne2', 'No entregado 2da visita', 'var(--danger)'], ['rechazado', 'Rechazado por el comprador', 'var(--danger)'], ['noVisitado', 'No visitado', 'var(--warning-text)'],
  ['devolviendo', 'Devolviendo a planta', 'var(--text-muted)'], ['devuelto', 'Devuelto al cliente', 'var(--text-muted)'], ['cancelado', 'Cancelado', 'var(--text-muted)']];
function tcDetalleEstados(c) {
  const est = c.est || {};
  const l = TC_ESTADOS.filter(([k]) => est[k]);
  if (!l.length) return '<p class="tc-sub">Sin detalle todavía (llega con la próxima lectura).</p>';
  return l.map(([k, t, col]) => `<span class="tc-estado"><b style="color:${col}">${est[k]}</b> ${t}</span>`).join('');
}
function tcCerrar() { tcPanel = null; $('tc-panel').classList.remove('on'); $('tc-fondo').classList.remove('on'); }
const tcColorEv = t => t === 'ne' ? 'var(--danger)' : t === 'ent' ? 'var(--success)' : t === 'raro' ? 'var(--warning)' : t === 'asig' ? 'var(--info-text)' : 'var(--text-muted)';
const tcEvento = ev => `<div class="tc-ev"><span class="h">${tcHora(ev.cuando)}</span><span class="tc-dot" style="background:${tcColorEv(ev.tipo)}"></span>${esc(ev.texto)}</div>`;

function tcChipNE(n) {
  if (n.cumple === 'si') return '<span class="tc-chip tc-ok">Foto y observación OK</span>';
  if (n.cumple === 'revisar') return `<span class="tc-chip tc-ojo">Revisar: ${esc(n.motivo)}</span>`;
  if (n.cumple === 'anterior') return `<span class="tc-chip tc-info">De otro día: ${esc(n.motivo.replace(/^no entregado /, ''))}</span>`;
  return `<span class="tc-chip tc-mal">${esc(n.motivo.charAt(0).toUpperCase() + n.motivo.slice(1))}</span>`;
}
// "Se entregó después: lo entregó Juan Pérez a las 17:40" / "lo entregó él mismo en otra visita"
function tcTextoFinal(n) {
  // Reasignado de otro día que se entregó hoy: entregado en la 2da visita y por quién
  if (n.cumple === 'anterior') return `Entregado en la 2da visita por ${esc(n.final_quien || n.chofer)}${n.final_hora ? ' a las ' + esc(n.final_hora) : ''}`;
  const mismo = !n.final_quien || normalizar(n.final_quien) === normalizar(n.chofer);
  return `Se entregó después${mismo ? ', él mismo en otra visita' : ': lo entregó ' + esc(n.final_quien)}${n.final_hora ? ' a las ' + esc(n.final_hora) : ''}`;
}
function tcTarjetaNE(n, conChofer) {
  const fotos = n.fotos.filter(f => /^https:\/\/files\.lightdata\.app\//.test(f));
  return `<div class="tc-ne">${conChofer ? `<div class="tc-ne-chofer" onclick='tcAbrir(${jsArg(n.cid)})'>${esc(n.chofer)}</div>` : ''}
    <div class="tc-ne-cab"><b>#${esc(n.did)}</b><span>${esc(n.estado)}</span><span class="tc-sub" style="margin-left:auto">${esc(n.hora)}</span></div>
    <div class="tc-sub">${esc(tcDireccion(n.direccion, n.localidad))}${n.cliente ? ' · ' + esc(n.cliente) : ''}</div>
    <div class="tc-ne-obs">${n.obs.length ? n.obs.map(o => '“' + esc(o) + '”').join('<br>') : '<span style="color:var(--danger)">Sin observación del chofer</span>'}</div>
    <div class="tc-fotos">${fotos.length ? fotos.map(f => `<a href="${esc(f)}" target="_blank" rel="noopener"><img src="${esc(f)}" loading="lazy" alt="Foto del no entregado"></a>`).join('') : '<span style="color:var(--danger);font-size:13px">Sin foto</span>'}</div>
    ${n.final === 'entregado' ? `<div class="alert-banner alert-success" style="margin:6px 0">✅ ${tcTextoFinal(n)}: no cuenta como no entregado</div>`
      : n.final === 'otro' ? `<div class="tc-sub" style="margin:6px 0">↪ Ya no está en su ruta: lo tiene ${n.final_quien ? esc(n.final_quien) : 'otro chofer'} y todavía no se entregó</div>` : ''}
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
  if (a.fin && !e.resuelta_por) botones = `<button class="tc-mini p" onclick='tcVerReporte(${jsArg(a.cid)})'>📤 Ver reporte</button>` +
    (!tcD.reportes[a.cid] ? `<button class="tc-mini" onclick='tcNoMandar(${jsArg(a.cid)})' title="No se le manda el reporte automático">No mandarlo</button>` : '') + botones.replace(' p"', '"');
  if (a.verNe && !e.resuelta_por) botones = `<button class="tc-mini" onclick='tcAbrir(${jsArg(a.cid)})'>Ver sus no entregados</button>` + botones;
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
  const mio = n => !tcSoloMias || tcAsig(n.cid) === tcYo();
  const todos = tcD.ne.filter(mio), despues = tcD.neEntregados.filter(mio), otroDia = tcD.neAnteriores.filter(mio);
  const aparte = { despues, otroDia };
  const cnt = k => aparte[k] ? aparte[k].length : todos.filter(n => k === 'todos' || n.cumple === k).length;
  const lista = aparte[tcNeFiltro] || todos.filter(n => tcNeFiltro === 'todos' || n.cumple === tcNeFiltro);
  const total = tcD.choferes.reduce((t, c) => t + c.ne, 0);
  const ayuda = { despues: 'Los entregó el mismo chofer en otra visita, u otro chofer: no cuentan como no entregados', otroDia: 'No entregados de días anteriores que le volvieron a asignar: no se mezclan con los de hoy. Si los entrega en la 2da visita, queda anotado quién.' };
  return `<div class="tc-ctrl">${[['todos', 'Todos'], ['no', 'Sin foto u observación'], ['revisar', 'Para revisar'], ['si', 'OK'], ['despues', 'Se entregaron después'], ['otroDia', 'De otros días (reasignados)']].map(x =>
      `<button class="client-chip ${tcNeFiltro === x[0] ? 'active' : ''}" onclick="tcNeFiltro='${x[0]}';tcPintar()" ${ayuda[x[0]] ? `title="${ayuda[x[0]]}"` : ''}>${x[1]} <span class="cnt">${cnt(x[0])}</span></button>`).join('')}<span class="tc-sep"></span>
    <select onchange="tcSoloMias=this.value==='1';tcPintar()"><option value="0" ${!tcSoloMias ? 'selected' : ''}>De todos</option><option value="1" ${tcSoloMias ? 'selected' : ''}>De mis choferes</option></select>
    <span class="tc-sub">${tcD.ne.length} de ${total} no entregados del día con detalle${tcD.neOtroDia ? ` · <span title="Paquetes reprogramados que volvieron a la ruta y siguen como no entregados de otro día. No cuentan para hoy; al cerrar el día se vuelven a mirar por si el chofer los visitó de nuevo.">${tcD.neOtroDia} de otros días no se cuentan</span>` : ''}</span>
    ${tcD.ne.length || tcD.neEntregados.length || tcD.neAnteriores.length ? '<button class="btn-secondary" onclick="tcExcelNe()" title="Todos los no entregados del día: con foto y observación, incompletos y para revisar">⬇ Excel</button>' : ''}</div>
    ${lista.length ? lista.map(n => tcTarjetaNE(n, true)).join('') : '<div class="tc-vacio">Todavía no hay no entregados con detalle.</div>'}
    <p class="tc-nota">La torre trae la ficha solo de los envíos que pasan a no entregado, y repasa de a poco los que ya estaban, para no cargar Lightdata. La regla de foto y observación es la misma del control de no entregados.</p>`;
}
// Excel de los no entregados del día: cuáles tienen foto y observación y cuáles no (base para liquidar)
function tcExcelNe() {
  const RES = { si: 'Completo', no: 'Incompleto', revisar: 'Para revisar' };
  const zonaDe = cid => { const c = tcD.choferes.find(x => x.id === cid); return c ? c.zona || '' : ''; };
  const lista = [...tcD.ne, ...tcD.neEntregados, ...tcD.neAnteriores].sort((a, b) => a.chofer.localeCompare(b.chofer, 'es') || String(a.hora).localeCompare(String(b.hora)));
  const cuenta = k => tcD.ne.filter(n => n.cumple === k).length;
  const estadoDia = tcD.cierre === 'cerrado' ? 'Día cerrado: números finales.' : tcEsHoy() && !tcD.cerrado ? 'Día en curso: puede cambiar.' : 'Día sin cerrar todavía: puede cambiar.';
  const E = (v, e = 'celda') => ({ v, e });
  const filas = [
    [E(`No entregados · ${tcFechaLinda(tcD.fecha)}`, 'titulo')],
    [E(`${tcD.ne.length} no entregados: ${cuenta('si')} completos, ${cuenta('no')} incompletos, ${cuenta('revisar')} para revisar.${tcD.neEntregados.length ? ` Además ${tcD.neEntregados.length} que se entregaron después (no cuentan).` : ''} ${estadoDia}`, 'sub')],
    [],
    ['Chofer', 'Zona', 'Envío', 'Estado', 'Hora', 'Cliente', 'Dirección', 'Foto', 'Observación del chofer', 'Resultado', 'Qué falta / por qué', 'Cómo terminó', 'Fotos'].map(t => E(t, 'encabezado')),
    ...lista.map(n => [E(n.chofer), E(zonaDe(n.cid)), E(Number(n.did) || n.did), E(n.estado), E(n.hora), E(n.cliente), E(tcDireccion(n.direccion, n.localidad), 'ajustar'),
      E(n.fotos.length ? 'Sí' : 'No'), E(n.obs.join(' / '), 'ajustar'), E(n.cumple === 'anterior' ? 'De otro día' : n.final === 'entregado' ? 'No cuenta' : RES[n.cumple] || n.cumple), E(n.motivo, 'ajustar'),
      E(n.final === 'entregado' ? tcTextoFinal(n) : n.final === 'otro' ? `Lo tiene ${n.final_quien || 'otro chofer'}, sin entregar` : 'Sigue no entregado', 'ajustar'), E(n.fotos.join(' '), 'ajustar')]),
  ];
  descargarArchivo(crearXlsx({ nombre: 'No entregados', pie: `Torre de control · No entregados ${tcD.fecha}`, anchos: [26, 12, 11, 20, 7, 16, 34, 6, 34, 13, 30, 30, 40], filas, combinar: ['A1:M1', 'A2:M2'], horizontal: true }),
    `No entregados ${tcD.fecha}.xlsx`);
}
function tcVistaAct() {
  const l = tcD.eventos.filter(e => !tcSoloMias || tcAsig(e.cid) === tcYo()).slice().reverse();
  return `<div class="tc-ctrl"><select onchange="tcSoloMias=this.value==='1';tcPintar()"><option value="0" ${!tcSoloMias ? 'selected' : ''}>De todos</option><option value="1" ${tcSoloMias ? 'selected' : ''}>De mis choferes</option></select>
    <span class="tc-sub">${l.length} cambios${tcD.desde ? ' desde las ' + tcHora(tcD.desde) : ''}</span></div>
    <div class="tc-caja">${l.length ? l.map(e => `<div class="tc-ev tc-ev-click" onclick='tcAbrir(${jsArg(e.cid)})'><span class="h">${tcHora(e.cuando)}</span><span class="tc-dot" style="background:${tcColorEv(e.tipo)}"></span><b>${esc(e.nombre)}</b>&nbsp;${esc(e.texto)}</div>`).join('') : '<div class="tc-vacio">Todavía no hubo cambios.</div>'}</div>`;
}

// ── Resumen del día ──
function tcResumenDatos() {
  const ch = tcD.choferes.filter(c => c.asig > 0 || c.ent + c.ne > 0);
  const salieron = ch.filter(c => c.ent + c.ne > 0);
  const S = k => ch.reduce((t, c) => t + c[k], 0);
  const ent = S('ent'), ne = S('ne'), ef = ent + ne ? Math.round(ent / (ent + ne) * 100) : 0;
  const primer = salieron.reduce((m, c) => c.primer && (!m || c.primer < m) ? c.primer : m, 0);
  const ultimo = ch.reduce((m, c) => Math.max(m, c.ultimo || 0), 0);
  const incompletos = n => tcD.ne.filter(x => x.cid === n && x.cumple !== 'si').length;
  const porZona = {};
  ch.forEach(c => { const z = c.zona || 'Sin zona'; const o = porZona[z] || (porZona[z] = { zona: z, choferes: 0, ent: 0, ne: 0 }); o.choferes++; o.ent += c.ent; o.ne += c.ne; });
  const zonas = Object.values(porZona).map(z => ({ ...z, ef: z.ent + z.ne ? Math.round(z.ent / (z.ent + z.ne) * 100) : null }))
    .sort((a, b) => (a.zona === 'Sin zona') - (b.zona === 'Sin zona') || a.zona.localeCompare(b.zona, 'es', { numeric: true }));
  const choferes = ch.map(c => ({ c, ef: tcEfect(c), inc: incompletos(c.id) })).sort((a, b) => (b.ef ?? -1) - (a.ef ?? -1) || b.c.ent - a.c.ent);
  const ale = Object.values(tcD.alertas);
  const resueltas = ale.filter(a => a.resuelta_por);
  const conTiempo = resueltas.filter(a => a.tomada_en && a.resuelta_en);
  const prom = conTiempo.length ? Math.round(conTiempo.reduce((t, a) => t + (a.resuelta_en - a.tomada_en), 0) / conTiempo.length / 60000) : null;
  const acciones = {}; resueltas.forEach(a => { acciones[a.accion] = (acciones[a.accion] || 0) + 1; });
  const equipo = tcD.equipo.map(p => ({ p, choferes: ch.filter(c => tcAsig(c.id) === p.usuario).length, resolvio: resueltas.filter(a => a.resuelta_por === p.usuario).length }))
    .filter(x => x.choferes || x.resolvio);
  return { ch, salieron, ent, ne, ef, primer, ultimo, zonas, choferes, ale, resueltas, prom, acciones, equipo,
    conPaquetes: ch.filter(c => c.camino > 0), neIncompletos: tcD.ne.filter(x => x.cumple === 'no').length, neRevisar: tcD.ne.filter(x => x.cumple === 'revisar').length };
}

function tcVistaResumen() {
  const r = tcResumenDatos();
  if (!r.ch.length) return '<div class="tc-vacio">Todavía no hay datos de este día.</div>';
  const enCurso = tcEsHoy() && !tcD.cerrado;
  const stat = (v, t, color) => `<div class="stat-card"><div class="stat-number" style="${color ? 'color:' + color : ''}">${v}</div><div class="stat-label">${t}</div></div>`;
  return `<div class="tc-res-cab"><div><h4>${enCurso ? 'Así viene el día' : 'Cómo fue el día'} · ${esc(tcFechaLinda(tcD.fecha))}</h4>
      <div class="tc-sub">${r.salieron.length} choferes salieron${r.primer ? ' · primer movimiento ' + tcHora(r.primer) : ''}${r.ultimo ? ' · último ' + tcHora(r.ultimo) : ''}${enCurso ? ' · todavía hay reparto, los números siguen cambiando' : ''}</div></div>
      <div class="tc-res-botones"><button class="btn-secondary" onclick="tcExcelResumen()">⬇ Excel por chofer</button>
      <button class="btn-secondary" onclick="tcCopiarResumen()">📋 Copiar para WhatsApp</button></div></div>
    <div class="stats-row">${stat(r.ent, 'Entregados', 'var(--success)')}${stat(r.ne, 'No entregados', 'var(--danger)')}${stat(r.ef + '%', 'Efectividad', tcColorEf(r.ef))}
      ${stat(r.neIncompletos, 'NE sin foto u obs.', r.neIncompletos ? 'var(--danger)' : '')}${stat(r.conPaquetes.length, enCurso ? 'En la calle' : 'Quedaron con paquetes', r.conPaquetes.length && !enCurso ? 'var(--warning)' : '')}</div>
    ${enCurso ? '' : tcAvisoCierre()}
    ${!enCurso && r.conPaquetes.length ? `<div class="alert-banner alert-warning">Terminaron con paquetes en camino: ${r.conPaquetes.map(c => `<b>${esc(c.nombre)}</b> (${c.camino})`).join(', ')}</div>` : ''}
    <div class="section-label">Por chofer <span class="tc-sub">(de mejor a peor efectividad)</span></div>
    <div class="tc-caja tabla-scroll"><table class="tabla-admin tc-tabla"><tr><th>Chofer</th><th>Zona</th><th>Entregados</th><th>No entr.</th><th>Efectividad</th><th>NE incompletos</th><th>Lo siguió</th></tr>
      ${r.choferes.map(({ c, ef, inc }) => `<tr class="tc-fila" onclick='tcAbrir(${jsArg(c.id)})'><td><b>${esc(c.nombre)}</b>${c.camino && !enCurso ? ` <span class="tc-chip tc-ojo">${c.camino} sin cerrar</span>` : ''}</td><td class="tc-sub">${esc(c.zona || '—')}</td>
        <td>${c.ent}</td><td>${c.ne}</td><td><b style="color:${tcColorEf(ef)}">${ef == null ? '—' : ef + '%'}</b></td><td>${inc ? `<span class="tc-chip tc-mal">${inc}</span>` : '—'}</td>
        <td>${tcAsig(c.id) ? tcQuien(tcAsig(c.id)) : '<span class="tc-sub">nadie</span>'}</td></tr>`).join('')}</table></div>
    <div class="section-label">Por zona</div>
    <div class="tc-caja tabla-scroll"><table class="tabla-admin"><tr><th>Zona</th><th>Choferes</th><th>Entregados</th><th>No entregados</th><th>Efectividad</th></tr>
      ${r.zonas.map(z => `<tr><td><b>${esc(z.zona)}</b></td><td>${z.choferes}</td><td>${z.ent}</td><td>${z.ne}</td><td><b style="color:${tcColorEf(z.ef)}">${z.ef == null ? '—' : z.ef + '%'}</b></td></tr>`).join('')}</table></div>
    <div class="section-label">Alertas y equipo</div>
    <div class="stats-row">${stat(r.ale.length, 'Alertas atendidas')}${stat(r.resueltas.length, 'Resueltas')}${stat(r.prom == null ? '—' : r.prom + ' min', 'Tiempo promedio')}
      ${stat(r.resueltas.length ? Math.round((r.acciones['Falsa alarma'] || 0) / r.resueltas.length * 100) + '%' : '—', 'Falsas alarmas')}</div>
    ${Object.keys(r.acciones).length ? `<div class="tc-sub" style="margin:-8px 0 12px">${Object.entries(r.acciones).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${esc(k)}: <b>${v}</b>`).join(' · ')}</div>` : ''}
    ${r.equipo.length ? `<div class="tc-equipo">${r.equipo.map(x => `<span class="tc-persona">${tcAv(x.p.usuario)} ${esc(x.p.nombre)} · ${x.choferes} choferes · ${x.resolvio} alertas resueltas</span>`).join('')}</div>` : ''}
    <p class="tc-nota">Hecho con lo que vio la torre (lecturas de Lightdata cada 5 minutos). Los números finales del día salen del informe de flota.</p>`;
}

// Cierre del día: al terminar, la torre vuelve a mirar los no entregados incompletos (el chofer a
// veces sube la foto o la observación después). Cerrado = números finales, los que sirven para liquidar.
// Excel del resumen: cómo le fue a cada chofer en el día (una fila por chofer, con totales al final)
function tcExcelResumen() {
  const r = tcResumenDatos();
  const estadoDia = tcD.cierre === 'cerrado' ? 'Día cerrado: números finales.' : tcEsHoy() && !tcD.cerrado ? 'Día en curso: los números siguen cambiando.' : 'Día sin cerrar todavía: puede cambiar.';
  const neDe = id => tcD.ne.filter(n => n.cid === id), k = (l, v) => l.filter(n => n.cumple === v).length;
  const E = (v, e = 'celda') => ({ v, e });
  const filas = r.choferes.map(({ c, ef }) => {
    const nes = neDe(c.id);
    return [E(c.nombre), E(c.zona || ''), E(tcEsHoy() || c.salidas ? tcTurnoDe(c) : ''), E(tcSalidas(c).map(s => (s.antes ? 'antes de ' : '') + tcHora(s.en)).join(' y ')),
      E(c.asig), E(c.ent), E(c.ne), E(ef == null ? '—' : ef + '%'), E(k(nes, 'si')), E(k(nes, 'no')), E(k(nes, 'revisar')),
      E(tcD.neEntregados.filter(n => n.cid === c.id).length), E(tcD.neAnteriores.filter(n => n.cid === c.id).length),
      E(tcFalta(c)), E(tcPrimerMov(c) === '—' ? '' : tcPrimerMov(c)), E(c.ultimo ? tcHora(c.ultimo) : ''), E(tcAsig(c.id) ? tcNombreDe(tcAsig(c.id)) : '')];
  });
  const T = i => filas.reduce((t, f) => t + (Number(f[i].v) || 0), 0);
  const tEnt = T(5), tNe = T(6);
  const hoja = [
    [E(`Resumen por chofer · ${tcFechaLinda(tcD.fecha)}`, 'titulo')],
    [E(`${r.salieron.length} choferes salieron · ${tEnt} entregados · ${tNe} no entregados · efectividad ${tEnt + tNe ? Math.round(tEnt / (tEnt + tNe) * 100) : 0}%. ${estadoDia}`, 'sub')],
    [],
    ['Chofer', 'Zona', 'Turno', 'Salidas', 'Asignados', 'Entregados', 'No entregados', 'Efectividad', 'NE con foto y obs.', 'NE incompletos', 'NE para revisar',
      'NE entregados después', 'Reasignados de otro día', 'Le quedaron', 'Primer movimiento', 'Último movimiento', 'Lo siguió'].map(t => E(t, 'encabezado')),
    ...filas,
    [E('Total', 'total'), E('', 'total'), E('', 'total'), E('', 'total'), ...[4, 5, 6].map(i => E(T(i), 'total')), E(tEnt + tNe ? Math.round(tEnt / (tEnt + tNe) * 100) + '%' : '—', 'total'),
      ...[8, 9, 10, 11, 12, 13].map(i => E(T(i), 'total')), E('', 'total'), E('', 'total'), E('', 'total')],
  ];
  descargarArchivo(crearXlsx({ nombre: 'Resumen por chofer', pie: `Torre de control · Resumen ${tcD.fecha}`, anchos: [28, 10, 12, 18, 10, 10, 12, 11, 12, 12, 12, 13, 13, 11, 11, 11, 16],
    filas: hoja, combinar: ['A1:Q1', 'A2:Q2'], horizontal: true }), `Resumen por chofer ${tcD.fecha}.xlsx`);
}
function tcAvisoCierre() {
  const revisados = tcD.ne.filter(x => x.revisado), faltan = tcD.ne.filter(x => x.cumple !== 'si' && !x.revisado).length;
  const completaron = revisados.filter(x => x.cumple === 'si').length;
  if (tcD.cierre === 'cerrado') {
    return `<div class="alert-banner alert-success">✅ <b>Día cerrado</b>${tcD.cierreEn ? ' (' + tcFechaHora(tcD.cierreEn) + ')' : ''}: se volvieron a mirar ${revisados.length} no entregados incompletos${completaron ? ` y ${completaron} ya estaban completos` : ''}. Estos son los números finales.</div>`;
  }
  return `<div class="alert-banner alert-info">⏳ <b>Cerrando el día:</b> la torre vuelve a mirar los no entregados incompletos, de a poco para no cargar Lightdata${faltan ? ` (faltan ${faltan})` : ''}. Hasta que termine, los números de foto y observación pueden cambiar.</div>`;
}
const tcFechaHora = ms => { const d = new Date(ms - 3 * 3600000); return `${d.getUTCDate()}/${d.getUTCMonth() + 1} ${tcHora(ms)}`; };

// Texto para pegar en WhatsApp (negritas con *)
function tcTextoResumen() {
  const r = tcResumenDatos(), enCurso = tcEsHoy() && !tcD.cerrado;
  const L = [`🗼 *Torre de control · ${tcFechaLinda(tcD.fecha)}*${enCurso ? ' (parcial)' : ''}`, '',
    `📦 *${r.ent}* entregados · *${r.ne}* no entregados · efectividad *${r.ef}%*`,
    `🚚 ${r.salieron.length} choferes${r.primer ? ` · de ${tcHora(r.primer)}` : ''}${r.ultimo ? ` a ${tcHora(r.ultimo)}` : ''}`];
  if (r.neIncompletos) L.push(`📸 ${r.neIncompletos} no entregados sin foto u observación`);
  if (!enCurso && r.conPaquetes.length) L.push(`⚠️ Terminaron con paquetes: ${r.conPaquetes.map(c => `${c.nombre} (${c.camino})`).join(', ')}`);
  L.push('', '*Por zona*');
  r.zonas.forEach(z => L.push(`• ${z.zona}: ${z.ef == null ? '—' : z.ef + '%'} (${z.ent} ent. / ${z.ne} no ent.)`));
  const mejores = r.choferes.filter(x => x.ef != null && x.c.ent + x.c.ne >= 10);
  if (mejores.length >= 3) {
    L.push('', '🏆 *Mejores*'); mejores.slice(0, 3).forEach(x => L.push(`• ${x.c.nombre}: ${x.ef}%`));
    L.push('', '📉 *Para revisar*'); mejores.slice(-3).reverse().forEach(x => L.push(`• ${x.c.nombre}: ${x.ef}% (${x.c.ne} no ent.)`));
  }
  if (r.ale.length) L.push('', `🚨 Alertas atendidas: ${r.ale.length}, resueltas ${r.resueltas.length}${r.prom != null ? `, en ${r.prom} min promedio` : ''}`);
  return L.join('\n');
}
async function tcCopiarResumen() {
  const t = tcTextoResumen();
  try { await navigator.clipboard.writeText(t); toast('✓ Resumen copiado', { desc: 'Pegalo en WhatsApp.' }); }
  catch { prompt('Copiá el resumen:', t); }
}

// ── Reporte de fin de ruta para el chofer ──
// Quien lo sigue lo revisa y lo pide; la PC de Planet lo manda por WhatsApp y lo marca.
function tcChipReporte(id) {
  const r = tcD.reportes[id];
  if (!r) return '';
  if (r.estado === 'enviado') return ` <span class="tc-chip tc-ok" title="Reporte enviado a las ${tcHora(r.enviado_en)}">📤</span>`;
  if (r.estado === 'error') return ` <span class="tc-chip tc-mal" title="${esc(r.detalle)}">📤 ✕</span>`;
  if (r.estado === 'cancelado') return '';
  return ' <span class="tc-chip tc-info" title="Esperando que salga">📤 …</span>';
}
function tcTextoReporte(id) {
  const r = tcD.reportes[id];
  if (!r) return '<span class="tc-sub">Todavía no se le mandó.</span>';
  const quien = r.pedido_por === 'automático' ? `automático, a las ${tcHora(r.pedido_en)}` : `pedido por ${tcQuien(r.pedido_por)} a las ${tcHora(r.pedido_en)}`;
  if (r.estado === 'cancelado') return `<span class="tc-sub">No se le manda: lo canceló ${tcQuien(r.pedido_por)} a las ${tcHora(r.pedido_en)}.</span>`;
  if (r.estado === 'enviado') return `<span>✓ Enviado a las ${tcHora(r.enviado_en)} · <span class="tc-sub">${quien}</span></span>`;
  if (r.estado === 'error') return `<span style="color:var(--danger)">No salió: ${esc(r.detalle)}</span> <span class="tc-sub">${quien}</span>`;
  return `<span>⏳ Esperando que lo mande la PC de Planet · <span class="tc-sub">${quien}</span></span>`;
}
async function tcVerReporte(id) {
  let m = $('tc-modal');
  if (!m) {
    m = document.createElement('div');
    m.id = 'tc-modal';
    m.className = 'tc-modal';
    m.innerHTML = `<div class="tc-modal-caja" role="dialog" aria-label="Reporte de fin de ruta"><div class="tc-modal-cab"><b id="tc-modal-tit">Reporte de fin de ruta</b><button class="icon-btn" onclick="tcCerrarReporte()" aria-label="Cerrar">✕</button></div>
      <iframe id="tc-modal-frame" title="Vista previa del reporte" sandbox="allow-same-origin"></iframe><div class="tc-modal-pie" id="tc-modal-pie"></div></div>`;
    m.addEventListener('click', ev => { if (ev.target === m) tcCerrarReporte(); });
    document.body.appendChild(m);
  }
  $('tc-modal-pie').innerHTML = '<span class="tc-sub">Armando el reporte…</span>';
  $('tc-modal-frame').srcdoc = '';
  m.classList.add('on');
  const r = await api({ action: 'torre_reporte', cid: id, que: 'ver' });
  if (!r.ok) { $('tc-modal-pie').innerHTML = `<span style="color:var(--danger)">${esc(r.error || 'No se pudo armar')}</span>`; return; }
  $('tc-modal-tit').textContent = 'Reporte de ' + r.datos.nombre;
  $('tc-modal-frame').srcdoc = r.html;
  const rep = tcD.reportes[id], wa = r.whatsapp;
  const noRecibe = wa && Number(wa.enviar) === 0;
  const aviso = r.datos.camino ? `<div class="tc-modal-aviso">⚠️ Todavía tiene ${r.datos.camino} paquetes en camino. ¿Seguro que terminó?</div>` : '';
  $('tc-modal-pie').innerHTML = aviso + `<div class="tc-wap" id="tc-wap">${tcLineaWhatsapp(id, wa)}</div>` + (rep && rep.estado !== 'error' && rep.estado !== 'cancelado'
    ? `<div>${tcTextoReporte(id)}</div>${rep.estado === 'pendiente' ? `<button class="tc-mini" onclick='tcCancelarReporte(${jsArg(id)})'>Cancelar el envío</button>` : ''}`
    : `<span class="tc-sub">${rep ? tcTextoReporte(id) : 'Le llega al chofer por el WhatsApp de Planet, tal cual se ve acá.'}</span>
       <button class="btn-send" onclick='tcPedirReporte(${jsArg(id)}, this)'${noRecibe ? ' disabled' : ''}>Enviar al chofer</button>`);
}
// El WhatsApp del chofer: lo pasa la PC de Planet desde choferes.csv; si falta, se carga acá
const tcVerTel = t => { const n = String(t || '').replace(/^549/, ''); if (n.length !== 10) return n; return n.startsWith('11') ? `11 ${n.slice(2, 6)}-${n.slice(6)}` : `(${n.slice(0, 3)}) ${n.slice(3, 6)}-${n.slice(6)}`; };
function tcLineaWhatsapp(id, wa) {
  const cargar = txt => `<button class="tc-mini" onclick='tcFormWhatsapp(${jsArg(id)})'>${txt}</button>`;
  if (wa && Number(wa.enviar) === 0) return '🚫 Está marcado para no recibir mensajes (enviar = no en choferes.csv).';
  if (wa && wa.telefono) return `📱 Le llega al <b>${esc(tcVerTel(wa.telefono))}</b>${wa.origen === 'torre' ? ` <span class="tc-sub">· cargado por ${tcQuien(wa.cargo)}</span>` : ''} ${cargar('Cambiar')}`;
  if (wa) return `<span style="color:var(--danger)">📱 No tiene WhatsApp cargado.</span> ${cargar('Cargar WhatsApp')}`;
  return `<span class="tc-sub">📱 Todavía no sé si tiene WhatsApp (la PC de Planet pasa la lista cada 10 minutos).</span> ${cargar('Cargar WhatsApp')}`;
}
function tcFormWhatsapp(id) {
  $('tc-wap').innerHTML = `📱 <input id="tc-wa-num" type="tel" inputmode="tel" placeholder="11 2345-6789" maxlength="24" aria-label="WhatsApp del chofer">
    <button class="tc-mini p" onclick='tcGuardarWhatsapp(${jsArg(id)}, this)'>Guardar</button>
    <button class="tc-mini" onclick='tcVerReporte(${jsArg(id)})'>Cancelar</button>
    <div class="tc-sub">Con característica y sin el 15. Se anota también en la lista de choferes de la PC.</div>`;
  const inp = $('tc-wa-num');
  inp.addEventListener('keydown', ev => { if (ev.key === 'Enter') tcGuardarWhatsapp(id, inp.nextElementSibling); });
  inp.focus();
}
async function tcGuardarWhatsapp(id, btn) {
  btn.disabled = true;
  const r = await api({ action: 'torre_telefono', cid: id, telefono: $('tc-wa-num').value });
  if (!r.ok) { btn.disabled = false; return toast(r.error || 'No se pudo guardar'); }
  toast('✓ WhatsApp guardado', { desc: r.reenviado ? 'El reporte vuelve a salir en unos minutos.' : tcVerTel(r.telefono) });
  await tcCargar();
  tcVerReporte(id);
}
function tcCerrarReporte() { const m = $('tc-modal'); if (m) m.classList.remove('on'); }
async function tcPedirReporte(id, btn) {
  btn.disabled = true;
  const r = await api({ action: 'torre_reporte', cid: id, que: 'pedir' });
  if (!r.ok) { btn.disabled = false; return toast(r.error || 'No se pudo'); }
  toast('✓ Reporte en camino', { desc: 'La PC de Planet lo manda por WhatsApp en unos minutos.' });
  tcCerrarReporte();
  tcCargar();
}
// Reporte de fin de ruta automático: sale solo 40 min después de terminar (lo pone en la cola el servidor)
const TC_ESPERA_REPORTE = 40 * 60000;
async function tcNoMandar(id) {
  const r = await api({ action: 'torre_reporte', cid: id, que: 'cancelar' });
  if (!r.ok) return toast(r.error || 'No se pudo');
  toast('No se le manda el reporte', { desc: 'Si querés, después lo podés mandar a mano desde “Ver reporte”.' });
  tcCargar();
}
async function tcCancelarReporte(id) {
  const r = await api({ action: 'torre_reporte', cid: id, que: 'cancelar' });
  if (!r.ok) return toast(r.error || 'No se pudo');
  toast('Envío cancelado');
  tcCerrarReporte();
  tcCargar();
}

// ── Novedades (auto roto, accidente…) y aviso a reprogramadores ──
const tcNovDe = id => tcD.novedades.filter(n => n.cid === id);
function tcChipNov(id) {
  const n = tcNovDe(id);
  return n.length ? ` <span class="tc-chip tc-mal" title="${esc(n.map(x => x.tipo).join(', '))}">🚨 Novedad</span>` : '';
}
function tcIrNovedad(id) { tcNovChofer = id; tcCerrar(); tcIrTab('nov'); }
function tcVistaNov() {
  const ch = tcD.choferes.slice().sort((a, b) => (b.camino > 0) - (a.camino > 0) || a.nombre.localeCompare(b.nombre));
  if (!tcNovChofer && ch.length) tcNovChofer = ch[0].id;
  const lista = tcD.novedades.slice().reverse();
  const estadoAviso = n => n.aviso_estado === 'enviado' ? `<span class="tc-chip tc-ok" title="${esc(n.aviso_detalle)}">✓ Avisado ${tcHora(n.aviso_en)}</span>`
    : n.aviso_estado === 'pendiente' ? '<span class="tc-chip tc-info">⏳ Saliendo</span>'
    : n.aviso_estado === 'error' ? `<span class="tc-chip tc-mal" title="${esc(n.aviso_detalle)}">No salió</span>` : '<span class="tc-sub">sin aviso</span>';
  return `<div class="tc-nov-grid">
    ${tcEsHoy() ? `<div class="tc-caja tc-nov-form"><div class="section-label" style="margin-top:8px">Cargar novedad</div>
      <div class="field"><label>Chofer</label><select id="tc-nov-ch" onchange="tcNovChofer=this.value;tcPreviaNov()">${ch.map(c => `<option value="${esc(c.id)}" ${c.id === tcNovChofer ? 'selected' : ''}>${esc(c.nombre)}${c.zona ? ' — ' + esc(c.zona) : ''} (${c.camino} en camino)</option>`).join('')}</select></div>
      <div class="field"><label>Qué pasó</label><select id="tc-nov-tipo" onchange="tcPreviaNov()">${tcD.tiposNovedad.map(t => `<option>${esc(t)}</option>`).join('')}</select></div>
      <div class="field"><label>Detalle</label><textarea id="tc-nov-det" rows="3" maxlength="300" oninput="tcPreviaNov()" placeholder="Ej.: quedó en Av. Mitre y Lavalle, espera grúa"></textarea></div>
      <label class="check-fila"><input type="checkbox" id="tc-nov-avisar" checked onchange="tcPreviaNov()"> Avisar al grupo de reprogramadores por WhatsApp</label>
      <div class="tc-wa" id="tc-nov-previa"></div>
      <button class="btn-primary" onclick="tcGuardarNov(this)">Guardar novedad</button></div>` : ''}
    <div class="tc-caja"><div class="section-label" style="margin-top:8px">Novedades del día</div>
      ${lista.length ? `<table class="tabla-admin"><tr><th>Hora</th><th>Chofer</th><th>Qué pasó</th><th>En camino</th><th>Cargó</th><th>Aviso</th></tr>
        ${lista.map(n => `<tr><td>${tcHora(n.cargado_en)}</td><td><a href="#" onclick='tcAbrir(${jsArg(n.cid)});return false'>${esc(n.chofer)}</a></td><td>${esc(n.tipo)}${n.detalle ? `<div class="tc-sub">${esc(n.detalle)}</div>` : ''}</td>
          <td>${n.en_camino}</td><td>${tcQuien(n.cargo)}</td><td>${estadoAviso(n)}</td></tr>`).join('')}</table>`
        : '<div class="tc-vacio" style="padding:30px 10px">Todavía no se cargaron novedades.</div>'}
      <p class="tc-nota">El aviso lo manda la PC de Planet por WhatsApp, con la lista de paquetes que le quedan en camino (se trae de Lightdata en el momento de guardar).</p></div></div>`;
}
function tcPreviaNov() {
  const p = $('tc-nov-previa');
  if (!p) return;
  const c = tcD.choferes.find(x => x.id === $('tc-nov-ch').value);
  if (!c || !$('tc-nov-avisar').checked) { p.textContent = 'Sin aviso: queda anotada en la torre.'; return; }
  const det = $('tc-nov-det').value.trim();
  p.textContent = `🚨 Novedad · ${new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })}\nChofer: ${c.nombre}${c.zona ? ' (' + c.zona + ')' : ''}\n${$('tc-nov-tipo').value}${det ? ' — ' + det : ''}\n\n` +
    (c.camino ? `📦 Le quedan ${c.camino} paquetes en camino para reprogramar:\n• (la lista con las direcciones se agrega al guardar)` : 'No le quedan paquetes en camino.') + `\n\nCargó: ${sesion.nombre}`;
}
async function tcGuardarNov(btn) {
  const tipo = $('tc-nov-tipo').value, detalle = $('tc-nov-det').value.trim();
  if (tipo === 'Otro' && !detalle) return toast('Contá qué pasó en el detalle');
  const listo = ocupado(btn, 'Guardando...');
  const r = await api({ action: 'torre_novedad', cid: $('tc-nov-ch').value, tipo, detalle, avisar: $('tc-nov-avisar').checked });
  listo();
  if (!r.ok) return toast(r.error || 'No se pudo guardar');
  toast('✓ Novedad guardada', { desc: r.mensaje ? 'El aviso sale por WhatsApp en unos minutos.' : 'Quedó anotada en la torre.' });
  $('tc-nov-det').value = '';
  tcCargar();
}

// ── Guía de la Torre de control ──
// Sola la primera vez que la persona entra a la torre (en ese dispositivo); el botón "?" la repite.
const GUIA_TORRE = [
  { titulo: 'Torre de control 🗼', texto: 'Te mostramos en un minuto cómo seguir el reparto en vivo: cómo viene cada chofer, qué alertas hay y qué hacer con cada una.' },
  { el: () => $('tc-act'), titulo: 'Se actualiza sola',
    texto: 'El servidor lee Lightdata cada 5 minutos. Acá ves a qué hora fue la última lectura y cuánto falta para la próxima. No hace falta recargar.' },
  { el: () => $('tc-equipo'), titulo: 'Quién sigue a quién',
    texto: 'Cada persona que mira la torre, cuántos choferes sigue y si está conectada. A la derecha avisa si quedaron choferes en la calle sin nadie que los siga.' },
  { el: () => $('tc-stats'), titulo: 'Los números de lo que ves',
    texto: 'Entregados, no entregados, en camino, efectividad y alertas de los choferes que tenés en pantalla.' },
  { antes: () => tcIrTab('seg'), el: () => document.querySelector('#tc-cuerpo .tc-ctrl'), titulo: 'Tus choferes',
    texto: '“Mis choferes” muestra solo los que seguís; “Todos”, el resto. Mañana, Mediodía y Tarde filtran por turno (tocalo de nuevo para sacarlo). En “Filtros” están la zona, el estado, los sin asignar y agrupar por zona o por turno. Lo que filtres queda arriba con una ✕.' },
  { antes: () => tcIrTab('seg'), el: () => document.querySelector('#tc-cuerpo .tc-grupo'), titulo: 'Por zona',
    texto: 'Los choferes van agrupados por zona, con su efectividad. Con “Tomar los N libres” te quedás con toda la zona.' },
  { antes: () => tcIrTab('seg'), el: () => document.querySelector('#tc-cuerpo .tc-fila'), titulo: 'Cada chofer',
    texto: 'Cuánto lleva de la ruta, cuántos paquetes y direcciones le faltan, visitas, efectividad y a qué hora termina a este ritmo (en rojo si pasa de las 21). Tocalo para ver el detalle de sus estados, o “Tomar” para seguirlo vos.' },
  { antes: () => tcIrTab('ale'), el: () => document.querySelector('#tc-cuerpo .tc-ctrl'), titulo: 'Alertas',
    texto: 'Primero, paquetes en planta (el chofer no tocó iniciar ruta). Después novedades, choferes parados, los que no llegan antes de las 21, no entregados sin foto u observación y choferes que terminaron. Tocá “Lo estoy viendo” para que nadie más lo llame, y “Resolver” anotando qué hiciste.' },
  { antes: () => tcIrTab('ne'), el: () => document.querySelector('#tc-cuerpo .tc-ctrl'), titulo: 'No entregados',
    texto: 'Cada no entregado con la observación del chofer, sus fotos y el punto donde marcó la visita. Si le falta algo, reclamáselo hoy, mientras todavía lo puede cargar.' },
  { antes: () => tcIrTab('nov'), el: () => document.querySelector('.tc-nov-form') || $('tc-cuerpo'), titulo: 'Novedades',
    texto: '¿Se le rompió el auto? Cargalo acá. Con la casilla tildada, el grupo de reprogramadores recibe al toque la lista de paquetes que le quedan. Para probar, destildala.' },
  { antes: () => tcIrTab('res'), el: () => document.querySelector('#tc-cuerpo .tc-res-cab') || $('tc-tabs'), titulo: 'Resumen del día',
    texto: 'Cuando termina el reparto, la torre pasa sola acá: cómo fue el día por zona y por chofer. “Copiar para WhatsApp” lo deja listo para pegar en un grupo. Con el selector de la derecha ves días anteriores.' },
  { antes: () => tcIrTab('seg'), el: () => $('tc-guia-btn'), titulo: '¡Listo!',
    texto: 'Cuando un chofer termina, te aparece una alerta azul para mandarle su reporte por WhatsApp. Si querés ver esta guía de nuevo, tocá este botón.' },
];
const claveGuiaTorre = () => 'planet_guia_torre_' + (sesion ? sesion.usuario : '');
function tcGuia() {
  tcCerrar();
  iniciarGuia(GUIA_TORRE, claveGuiaTorre());
}
