// (Copia de js/elegir-chofer.js para Colectas bis)
// ═══ COLECTAS BIS · ELEGIR CHOFER ═══
// En vez de un desplegable con todos los choferes: un botón que abre una cajita
// con buscador. Arriba van el chofer habitual del cliente y los que ya tienen
// colectas ese día; escribiendo se filtra, y Enter elige el primero.
//
// Dos usos:
//   · En la fila del día: cbiElegirChoferHtml(c) → al elegir se guarda la colecta.
//   · En un formulario: cbiCampoChofer('ce-chofer', actual, puntoId) → deja el valor
//     en un <input type="hidden" id="ce-chofer"> (se lee igual que un select).

let cbiPick = null;               // { caja, alElegir, lista } de la cajita abierta

const cbiNombreChofer = id => { const ch = cbiChofer(Number(id)); return ch ? ch.nombre + (ch.flete ? ' (flete)' : '') : 'Sin chofer'; };

// Botón de la fila del día
function cbiElegirChoferHtml(c) {
  return `<button type="button" class="col-elegir col-chofer${c.chofer_id ? '' : ' vacio'}" aria-label="Chofer"
    onclick="cbiAbrirElegir(this, { colecta: ${c.id}, punto: ${c.punto_id || 0}, actual: ${c.chofer_id || 0} })">${esc(cbiNombreChofer(c.chofer_id))}</button>`;
}

// Campo de formulario (oculto + botón). despues: nombre de una función a llamar al cambiar.
function cbiCampoChofer(campo, actual, puntoId, despues = '') {
  return `<input type="hidden" id="${campo}" value="${actual || ''}">
    <button type="button" class="col-elegir${actual ? '' : ' vacio'}" id="${campo}-btn"
      onclick="cbiAbrirElegir(this, { campo: '${campo}', punto: ${puntoId || 0}, despues: '${despues}' })">${esc(cbiNombreChofer(actual))}</button>`;
}
function cbiPonerChofer(campo, id) {
  if (!$(campo)) return;
  $(campo).value = id || '';
  const b = $(campo + '-btn');
  b.textContent = cbiNombreChofer(id);
  b.classList.toggle('vacio', !id);
}

function cbiAbrirElegir(btn, o) {
  cbiCerrarElegir();
  const actual = o.campo ? Number($(o.campo).value) || 0 : o.actual;
  const punto = cbiPuntos.find(p => p.id === o.punto);
  const habitual = punto && punto.chofer_id ? punto.chofer_id : 0;
  // Cuántas colectas tiene cada chofer en el día que está en pantalla
  const hoy = {};
  for (const c of cbiDia) if (c.chofer_id && c.estado !== 'no') hoy[c.chofer_id] = (hoy[c.chofer_id] || 0) + 1;
  const disponibles = cbiChoferes.filter(ch => (ch.activo || ch.id === actual) && !Number(ch.externa) || ch.id === actual);

  const caja = document.createElement('div');
  caja.className = 'col-pick';
  caja.innerHTML = `<input type="search" class="col-pick-busca" placeholder="Buscar chofer…" autocomplete="off" aria-label="Buscar chofer"><div class="col-pick-lista" role="listbox"></div>`;
  document.body.appendChild(caja);
  const r = btn.getBoundingClientRect();
  const ancho = Math.max(240, r.width);
  caja.style.width = ancho + 'px';
  caja.style.left = Math.max(8, Math.min(r.left, window.innerWidth - ancho - 8)) + 'px';
  const abajo = window.innerHeight - r.bottom > 300 || r.top < 300;
  if (abajo) caja.style.top = r.bottom + 4 + 'px';
  else caja.style.bottom = window.innerHeight - r.top + 4 + 'px';   // abre hacia arriba, pegada al botón

  const elegir = (id) => {
    cbiCerrarElegir();
    if (Number(id || 0) === Number(actual || 0)) return;
    if (o.colecta) cbiGuardar(o.colecta, { chofer_id: id || '' });
    else { cbiPonerChofer(o.campo, id); if (o.despues && typeof window[o.despues] === 'function') window[o.despues](); }
  };
  cbiPick = { caja, elegir, ids: [] };

  const pintar = () => {
    const q = normalizar(caja.querySelector('input').value.trim());
    const coincide = ch => !q || normalizar(ch.nombre).includes(q);
    const vistos = new Set();
    const grupo = (titulo, lista) => {
      const l = lista.filter(ch => ch && coincide(ch) && !vistos.has(ch.id));
      l.forEach(ch => vistos.add(ch.id));
      return l.length ? `<div class="col-pick-grupo">${titulo}</div>` + l.map(ch => `<button type="button" class="col-pick-op${ch.id === actual ? ' actual' : ''}" data-id="${ch.id}">
          <span>${esc(ch.nombre)}${ch.flete ? ' <small>(flete)</small>' : ''}</span>${hoy[ch.id] ? `<b>${hoy[ch.id]}</b>` : ''}</button>`).join('') : '';
    };
    const conHoy = disponibles.filter(ch => hoy[ch.id]).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    const resto = disponibles.filter(ch => !hoy[ch.id]).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    const html = grupo('Habitual de este cliente', [cbiChofer(habitual)].filter(ch => disponibles.includes(ch)))
      + grupo('Con colectas este día', conHoy) + grupo(q ? 'Otros' : 'Todos', resto);
    const lista = caja.querySelector('.col-pick-lista');
    lista.innerHTML = (html || '<div class="col-pick-vacio">Ningún chofer con ese nombre</div>')
      + (q ? '' : `<button type="button" class="col-pick-op sin${actual ? '' : ' actual'}" data-id="">Sin chofer</button>`);
    cbiPick.ids = [...lista.querySelectorAll('.col-pick-op')].map(b => b.dataset.id);
    lista.querySelectorAll('.col-pick-op').forEach((b, i) => { b.classList.toggle('primero', i === 0 && !!q); b.onclick = () => elegir(b.dataset.id ? Number(b.dataset.id) : 0); });
  };
  const input = caja.querySelector('input');
  input.oninput = pintar;
  input.onkeydown = (e) => {
    if (e.key === 'Escape') cbiCerrarElegir();
    if (e.key === 'Enter' && cbiPick.ids.length) { e.preventDefault(); elegir(cbiPick.ids[0] ? Number(cbiPick.ids[0]) : 0); }
  };
  pintar();
  setTimeout(() => input.focus(), 0);
}

function cbiCerrarElegir() {
  if (cbiPick) { cbiPick.caja.remove(); cbiPick = null; }
}
// Se cierra al tocar afuera o al mover la página
document.addEventListener('mousedown', (e) => { if (cbiPick && !cbiPick.caja.contains(e.target) && !e.target.closest('.col-elegir')) cbiCerrarElegir(); });
window.addEventListener('scroll', (e) => { if (cbiPick && !cbiPick.caja.contains(e.target)) cbiCerrarElegir(); }, true);
window.addEventListener('resize', cbiCerrarElegir);
