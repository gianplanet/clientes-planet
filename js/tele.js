// ═══ TELE DEL DEPÓSITO ═══
// Pantalla para la tele: quién está descargando (cada uno en un "andén", con su
// reloj), quién viene llegando y cuánto se tarda en promedio. Solo lectura: entra
// con el link que da Colectas → Depósito (?t=clave), sin usuario.
// Pide datos cada 20 s; el reloj corre solo cada segundo.

const TELE_LIMITE_MIN = 20;        // igual que DEP_LIMITE_MIN del portal
const TELE_REFRESCO_MS = 20000;
const TELE_ANDENES = 4;            // lugares que se muestran aunque estén libres

const $t = id => document.getElementById(id);
const escT = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clave = new URLSearchParams(location.search).get('t');
const horaT = ms => new Date(ms).toLocaleTimeString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', minute: '2-digit', hour12: false });
const relojT = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };

let datos = null, desfase = 0, etas = {}, etasCuando = 0;

async function pedir() {
  try {
    const r = await fetch(API, { method: 'POST', body: JSON.stringify({ action: 'tele_datos', t: clave }) });
    const res = await r.json();
    if (!res.ok) {
      document.body.innerHTML = `<div class="pantalla">${escT(res.error || 'No se pudo cargar')}</div>`;
      return false;
    }
    datos = res;
    desfase = Date.now() - res.ahora;
    $t('error').hidden = true;
    await calcularLlegadas();
    pintar();
  } catch {
    $t('error').textContent = 'Sin conexión · reintentando…';
    $t('error').hidden = false;
  }
  return true;
}

// Minutos de manejo hasta el depósito (OSRM; si no contesta, línea recta a 25 km/h). Cada 2 min.
async function calcularLlegadas() {
  const dep = String(datos.deposito || '').split(',').map(Number);
  const con = datos.llegando.filter(l => l.lat != null);
  if (dep.length !== 2 || !con.length || Date.now() - etasCuando < 120000) return;
  etasCuando = Date.now();
  try {
    const coords = con.map(c => `${c.lng},${c.lat}`).concat(`${dep[1]},${dep[0]}`).join(';');
    const j = await (await fetch(`https://router.project-osrm.org/table/v1/driving/${coords}?destinations=${con.length}&annotations=duration`)).json();
    if (j.code !== 'Ok') throw new Error();
    con.forEach((c, i) => { etas[c.chofer_id] = Math.round(j.durations[i][0] / 60); });
  } catch {
    con.forEach(c => {
      const r = Math.PI / 180, x = (dep[1] - c.lng) * r * Math.cos((dep[0] + c.lat) * r / 2), y = (dep[0] - c.lat) * r;
      etas[c.chofer_id] = Math.round(Math.sqrt(x * x + y * y) * 6371 * 1.3 / 25 * 60);
    });
  }
}

function pintar() {
  const d = datos;
  // Andenes: los que descargan (el que entró primero, primero) y el resto libres
  const n = Math.max(TELE_ANDENES, d.descargando.length);
  document.documentElement.style.setProperty('--cols', Math.min(n, 6));
  const ocupados = [...d.descargando].sort((a, b) => a.entro - b.entro).map(x => `<div class="anden" data-entro="${x.entro}">
      <span class="nro">DESCARGANDO</span>
      <div class="n">${escT(x.chofer)}</div>
      <div class="d">${x.paquetes != null ? x.paquetes + ' paq. · ' : ''}entró ${horaT(x.entro)}</div>
      <div class="v">00:00</div><div class="barra"><i></i></div></div>`);
  while (ocupados.length < n) ocupados.push('<div class="anden libre">Libre</div>');
  $t('andenes').innerHTML = ocupados.join('');

  const llegan = [...d.llegando].sort((a, b) => (etas[a.chofer_id] ?? 1e9) - (etas[b.chofer_id] ?? 1e9)).slice(0, 5);
  $t('llegando').innerHTML = llegan.map(l => `<div class="llega">
      <div><div class="n">${escT(l.chofer)}</div><div class="d">${l.paquetes || '?'} paq. · ${escT(l.clientes.join(', '))}</div></div>
      <div class="v">${etas[l.chofer_id] != null ? `${etas[l.chofer_id]} min` : `<small>retiró ${escT(l.desde)}</small>`}</div></div>`).join('')
    || '<div class="vacio">Nadie viene en camino con colectas.</div>';

  const r = d.resumen;
  $t('prom').innerHTML = `<b>${r.promedio != null ? r.promedio + ' min' : '—'}</b><span>Descarga promedio hoy</span>
    <div class="mini"><div><b>${r.salieron}</b> salieron</div><div><b>${r.paquetes}</b> paquetes</div>${r.maxima != null ? `<div><b>${r.maxima}'</b> la más larga</div>` : ''}</div>`;
  tic();
}

function tic() {
  $t('reloj').textContent = horaT(Date.now());
  document.querySelectorAll('.anden[data-entro]').forEach(el => {
    const ms = Date.now() - desfase - Number(el.dataset.entro);
    el.querySelector('.v').textContent = relojT(ms);
    el.querySelector('.barra i').style.width = Math.min(100, ms / (TELE_LIMITE_MIN * 60000) * 100) + '%';
    el.classList.toggle('tarde', ms > TELE_LIMITE_MIN * 60000);
  });
}

// Que la tele no se apague sola (si el navegador lo permite)
async function noApagar() { try { await navigator.wakeLock.request('screen'); } catch { /* no disponible */ } }
document.addEventListener('visibilitychange', () => { if (!document.hidden) noApagar(); });

if (!clave) document.body.innerHTML = '<div class="pantalla">Falta el link de la tele: abrilo desde Colectas → Depósito → "Abrir la tele".</div>';
else {
  pedir().then(sigue => {
    if (!sigue) return;
    setInterval(pedir, TELE_REFRESCO_MS);
    setInterval(tic, 1000);
    noApagar();
    setTimeout(() => location.reload(), 6 * 3600000);   // toma las versiones nuevas del portal
  });
}
