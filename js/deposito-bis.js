// (Copia de js/deposito.js para Colectas bis)
// ═══ COLECTAS BIS · DEPÓSITO ═══
// El encargado de colectas marca "Entró" cuando un chofer llega a descargar y
// "Salió" cuando se va. Mientras tanto corre un reloj. Al entrar, sus colectas
// retiradas pasan a "En el depósito". Lo mismo se ve en la tele (tele.html).

const DBI_LIMITE_MIN = 20;          // más de esto descargando: en rojo (igual en la tele)
const DBI_REFRESCO_MS = 30000;

let dbiDatos = null;
let dbiTimer = null, dbiTic = null;

const dbiReloj = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
const dbiHora = ms => new Date(ms).toLocaleTimeString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', minute: '2-digit', hour12: false });

function cbiAbrirDeposito() {
  dbiCargar();
  clearInterval(dbiTimer); clearInterval(dbiTic);
  dbiTimer = setInterval(() => { if (!document.hidden && cbiVistaActual === 'deposito') dbiCargar(true); }, DBI_REFRESCO_MS);
  dbiTic = setInterval(dbiTicTac, 1000);
}
function cbiCerrarDeposito() { clearInterval(dbiTimer); clearInterval(dbiTic); }

async function dbiCargar(callado) {
  if (!callado && !dbiDatos) $('dbi-cuerpo').innerHTML = esqueletoHtml(3);
  const res = await api({ action: 'cbis_deposito' });
  if (!res.ok) { if (!callado) $('dbi-cuerpo').innerHTML = `<div class="empty-state"><p>${esc(res.error || 'No se pudo cargar')}</p></div>`; return; }
  dbiDatos = res;
  const dep = String(res.deposito || '').split(',').map(Number);
  const conPos = res.llegando.filter(l => l.lat != null);
  if (dep.length === 2 && conPos.length) await cbiCalcularLlegadas(conPos, { lat: dep[0], lng: dep[1] });
  dbiPintar();
}

function dbiPintar() {
  const d = dbiDatos, r = d.resumen;
  $('dbi-cuerpo').innerHTML = `
    <div class="dep-cifras">
      <div><b>${d.llegando.length}</b><span>Llegando</span></div>
      <div><b>${d.descargando.length}</b><span>Descargando</span></div>
      <div><b>${r.promedio != null ? r.promedio + ' min' : '—'}</b><span>Descarga promedio</span></div>
      <div><b>${r.paquetes}</b><span>Paquetes hoy</span></div>
    </div>

    <h3 class="dep-t">Descargando ahora</h3>
    ${d.descargando.map(x => `<div class="dep-card" data-entro="${x.entro}">
        <div><b>${esc(x.chofer)}</b><small>${x.paquetes != null ? x.paquetes + ' paq. · ' : ''}${esc(x.clientes || 'sin colectas cargadas')} · entró ${dbiHora(x.entro)}</small></div>
        <div class="dep-reloj">${dbiReloj(d.ahora - x.entro)}</div>
        <div class="dep-acc"><button class="dep-btn salio" onclick="dbiSalio(${x.id}, this)">Salió</button>
          <button class="btn-link" onclick="dbiBorrar(${x.id}, ${jsArg(x.chofer)})">fue un error</button></div>
      </div>`).join('') || '<p class="field-hint">Nadie descargando.</p>'}

    <h3 class="dep-t">Llegando</h3>
    ${d.llegando.sort((a, b) => (a.llegaMin ?? 1e9) - (b.llegaMin ?? 1e9)).map(l => `<div class="dep-card">
        <div><b>${esc(l.chofer)}</b><small>${l.paquetes || '?'} paq. · ${esc(l.clientes.join(', '))} · ${l.llegaMin != null ? `<span class="dep-eta">llega en ~${l.llegaMin} min</span>` : `retiró ${esc(l.desde)}`}</small></div>
        <div></div>
        <div class="dep-acc"><button class="dep-btn entro" onclick="dbiEntro(${l.chofer_id}, this)">Entró</button></div>
      </div>`).join('') || '<p class="field-hint">Nadie viene en camino con colectas.</p>'}
    <div class="dep-otro">
      <span class="field-hint">¿Entró alguien que no está en la lista?</span>
      ${cbiCampoChofer('dbi-otro-chofer', null, 0)}
      <button class="btn-chico" onclick="if ($('dbi-otro-chofer').value) dbiEntro(Number($('dbi-otro-chofer').value), this)">Entró</button>
    </div>

    <h3 class="dep-t">Salieron hoy</h3>
    ${d.salieron.map(x => { const min = Math.round((x.salio - x.entro) / 60000); return `<div class="dep-card salio">
        <div><b>${esc(x.chofer)}</b><small>${x.paquetes != null ? x.paquetes + ' paq. · ' : ''}${dbiHora(x.entro)} → ${dbiHora(x.salio)}</small></div>
        <div class="dep-dur${min > DBI_LIMITE_MIN ? ' tarde' : ''}">${min} min</div><div></div>
      </div>`; }).join('') || '<p class="field-hint">Todavía no salió nadie.</p>'}`;
  dbiTicTac();
}

// El reloj de los que descargan, cada segundo (sin pedir nada al servidor)
function dbiTicTac() {
  if (!dbiDatos) return;
  const desfase = Date.now() - dbiDatos.ahora;    // por si la hora de la compu no coincide con el servidor
  document.querySelectorAll('#dbi-cuerpo .dep-card[data-entro]').forEach(el => {
    const ms = Date.now() - desfase - Number(el.dataset.entro);
    const r = el.querySelector('.dep-reloj');
    r.textContent = dbiReloj(ms);
    r.classList.toggle('tarde', ms > DBI_LIMITE_MIN * 60000);
  });
}

async function dbiEntro(choferId, btn) {
  const listo = ocupado(btn, '…');
  const res = await api({ action: 'cbis_entro', chofer_id: choferId });
  listo();
  if (!res.ok) return toast('Error: ' + (res.error || 'No se pudo guardar'));
  toast(`✓ Entró · ${res.colectas} colecta${res.colectas === 1 ? '' : 's'} en el depósito`);
  dbiCargar(true);
}
async function dbiSalio(id, btn) {
  const listo = ocupado(btn, '…');
  const res = await api({ action: 'cbis_salio', id });
  listo();
  if (!res.ok) return toast('Error: ' + (res.error || 'No se pudo guardar'));
  toast('✓ Salió');
  dbiCargar(true);
}
async function dbiBorrar(id, chofer) {
  if (!confirm(`¿Borrar la entrada de ${chofer}? Sus colectas quedan "En el depósito"; si no correspondía, corregilas desde el Día.`)) return;
  const res = await api({ action: 'cbis_descarga_borrar', id });
  if (!res.ok) return toast('Error: ' + (res.error || 'No se pudo borrar'));
  dbiCargar(true);
}

// ── LINK DE LA TELE ──
async function dbiTele(que) {
  if (que === 'nueva' && !confirm('¿Cambiar el link de la tele? El link viejo deja de andar: hay que abrir el nuevo en la tele.')) return;
  const res = await api({ action: 'cbis_tele', nueva: que === 'nueva' });
  if (!res.ok) return toast('Error: ' + (res.error || 'No se pudo'));
  const url = new URL('tele.html', location.href);
  url.search = '?t=' + res.clave + (typeof API_LOCAL === 'string' && API_LOCAL ? '&api=' + encodeURIComponent(API_LOCAL) : '');
  if (que === 'abrir') window.open(url.href, '_blank', 'noopener');
  else { try { await navigator.clipboard.writeText(url.href); toast('✓ Link de la tele copiado'); } catch { prompt('Link de la tele:', url.href); } }
}
