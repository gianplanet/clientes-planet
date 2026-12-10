// ═══ COLECTAS · ELEGIR CHOFER ═══
// En vez de un desplegable con todos los choferes: un botón que abre una cajita
// con buscador. Arriba van el chofer habitual del cliente y los que ya tienen
// colectas ese día; escribiendo se filtra, y Enter elige el primero.
//
// Dos usos:
//   · En la fila del día: colElegirChoferHtml(c) → al elegir se guarda la colecta.
//   · En un formulario: colCampoChofer('ce-chofer', actual, puntoId) → deja el valor
//     en un <input type="hidden" id="ce-chofer"> (se lee igual que un select).

let colPick = null;               // { caja, alElegir, lista } de la cajita abierta

const colNombreChofer = id => { const ch = colChofer(Number(id)); return ch ? ch.nombre + (ch.flete ? ' (flete)' : '') : 'Sin chofer'; };

// Botón de la fila del día
function colElegirChoferHtml(c) {
  return `<button type="button" class="col-elegir col-chofer${c.chofer_id ? '' : ' vacio'}" aria-label="Chofer"
    onclick="colAbrirElegir(this, { colecta: ${c.id}, punto: ${c.punto_id || 0}, actual: ${c.chofer_id || 0} })">${esc(colNombreChofer(c.chofer_id))}</button>`;
}

// Campo de formulario (oculto + botón). despues: nombre de una función a llamar al cambiar.
function colCampoChofer(campo, actual, puntoId, despues = '') {
  return `<input type="hidden" id="${campo}" value="${actual || ''}">
    <button type="button" class="col-elegir${actual ? '' : ' vacio'}" id="${campo}-btn"
      onclick="colAbrirElegir(this, { campo: '${campo}', punto: ${puntoId || 0}, despues: '${despues}' })">${esc(colNombreChofer(actual))}</button>`;
}
function colPonerChofer(campo, id) {
  if (!$(campo)) return;
  $(campo).value = id || '';
  const b = $(campo + '-btn');
  b.textContent = colNombreChofer(id);
  b.classList.toggle('vacio', !id);
}

function colAbrirElegir(btn, o) {
  colCerrarElegir();
  const actual = o.campo ? Number($(o.campo).value) || 0 : o.actual;
  const punto = colPuntos.find(p => p.id === o.punto);
  const habitual = punto && punto.chofer_id ? punto.chofer_id : 0;
  // Cuántas colectas tiene cada chofer en el día que está en pantalla
  const hoy = {};
  for (const c of colDia) if (c.chofer_id && c.estado !== 'no') hoy[c.chofer_id] = (hoy[c.chofer_id] || 0) + 1;
  const disponibles = colChoferes.filter(ch => (ch.activo || ch.id === actual) && !Number(ch.externa) || ch.id === actual);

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
    colCerrarElegir();
    if (Number(id || 0) === Number(actual || 0)) return;
    if (o.colecta) colGuardar(o.colecta, { chofer_id: id || '' });
    else { colPonerChofer(o.campo, id); if (o.despues && typeof window[o.despues] === 'function') window[o.despues](); }
  };
  colPick = { caja, elegir, ids: [] };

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
    const html = grupo('Habitual de este cliente', [colChofer(habitual)].filter(ch => disponibles.includes(ch)))
      + grupo('Con colectas este día', conHoy) + grupo(q ? 'Otros' : 'Todos', resto);
    const lista = caja.querySelector('.col-pick-lista');
    lista.innerHTML = (html || '<div class="col-pick-vacio">Ningún chofer con ese nombre</div>')
      + (q ? '' : `<button type="button" class="col-pick-op sin${actual ? '' : ' actual'}" data-id="">Sin chofer</button>`);
    colPick.ids = [...lista.querySelectorAll('.col-pick-op')].map(b => b.dataset.id);
    lista.querySelectorAll('.col-pick-op').forEach((b, i) => { b.classList.toggle('primero', i === 0 && !!q); b.onclick = () => elegir(b.dataset.id ? Number(b.dataset.id) : 0); });
  };
  const input = caja.querySelector('input');
  input.oninput = pintar;
  input.onkeydown = (e) => {
    if (e.key === 'Escape') colCerrarElegir();
    if (e.key === 'Enter' && colPick.ids.length) { e.preventDefault(); elegir(colPick.ids[0] ? Number(colPick.ids[0]) : 0); }
  };
  pintar();
  setTimeout(() => input.focus(), 0);
}

function colCerrarElegir() {
  if (colPick) { colPick.caja.remove(); colPick = null; }
}
// Se cierra al tocar afuera o al mover la página
document.addEventListener('mousedown', (e) => { if (colPick && !colPick.caja.contains(e.target) && !e.target.closest('.col-elegir')) colCerrarElegir(); });
window.addEventListener('scroll', (e) => { if (colPick && !colPick.caja.contains(e.target)) colCerrarElegir(); }, true);
window.addEventListener('resize', colCerrarElegir);
