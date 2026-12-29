// ═══ MÓDULOS: la barra lateral de Planet y la página inicial ═══
// Tres módulos (Operaciones, Administración y Comercial) con sus submódulos.
// Los permisos los pone cada botón con `hidden`: acá solo se esconde el módulo
// que se quedó sin nada para mostrar.

const claveModulos = () => 'modulos_abiertos_' + (sesion ? sesion.usuario : '');
const claveBarra = () => 'barra_angosta_' + (sesion ? sesion.usuario : '');
const modulos = () => [...document.querySelectorAll('.sidebar .mod')];
const enCelular = () => matchMedia('(max-width: 700px)').matches;

// Qué módulos se ven y cuánto pendiente suma cada uno (el globito aparece con el módulo cerrado)
function acomodarModulos() {
  modulos().forEach(m => {
    const items = [...m.querySelectorAll('.sidebar-item')].filter(b => getComputedStyle(b).display !== 'none');
    // Solo se escribe si cambió: el vigilante de abajo mira esta misma barra y no terminaría nunca
    if (m.hidden !== !items.length) m.hidden = !items.length;
    const total = items.reduce((t, b) => {
      const g = b.querySelector('.sidebar-badge');
      return t + (g && !g.hidden ? parseInt(g.textContent, 10) || 0 : 0);
    }, 0);
    const globito = m.querySelector('.mod-badge');
    if (globito.textContent !== String(total)) globito.textContent = total;
    if (globito.hidden !== !total) globito.hidden = !total;
  });
}

function abrirOCerrarModulo(m, cerrado) {
  m.classList.toggle('cerrado', cerrado);
  m.querySelector('.mod-cab').setAttribute('aria-expanded', String(!cerrado));
}

// Al entrar: cada uno encuentra la barra como la dejó. La primera vez, los módulos
// cerrados; al de "Solo secciones", que tiene pocas, se le muestran abiertos.
function prepararModulos() {
  const abiertos = local.leer(claveModulos());
  modulos().forEach(m => abrirOCerrarModulo(m, abiertos ? !abiertos.includes(m.dataset.modulo) : !soloSecciones()));
  angostarBarra(!!local.leer(claveBarra()));
  acomodarModulos();
  acomodarIndicadores();
}

const guardarModulos = () => local.guardar(claveModulos(), modulos().filter(x => !x.classList.contains('cerrado')).map(x => x.dataset.modulo));

function tocarModulo(cab) {
  const m = cab.closest('.mod');
  // En el celular los módulos son una fila: se ve abajo lo del que se toca
  if (enCelular()) { modulos().forEach(x => x.classList.toggle('elegido', x === m)); return; }
  // Con la barra achicada, tocar un ícono la despliega con ese módulo abierto
  if (document.querySelector('.sidebar').classList.contains('angosta')) {
    plegarBarra();
    abrirOCerrarModulo(m, false);
  } else abrirOCerrarModulo(m, !m.classList.contains('cerrado'));
  guardarModulos();
  acomodarIndicadores();
}

// ── La barra entera se achica a solo íconos y se vuelve a desplegar ──
function angostarBarra(si) {
  document.querySelector('.sidebar').classList.toggle('angosta', si);
  const b = $('barra-boton');
  b.title = si ? 'Desplegar el menú' : 'Achicar el menú';
  b.setAttribute('aria-label', b.title);
  b.setAttribute('aria-expanded', String(!si));
}
function plegarBarra() {
  const si = !document.querySelector('.sidebar').classList.contains('angosta');
  angostarBarra(si);
  local.guardar(claveBarra(), si);
  acomodarIndicadores();
}

// Al ir a una sección, su módulo queda abierto y marcado
function marcarModuloDe(btn) {
  const suyo = btn.closest('.mod');
  modulos().forEach(m => m.classList.toggle('elegido', m === suyo));
  if (suyo) abrirOCerrarModulo(suyo, false);
}

// Los globitos y los permisos cambian desde cada sección: se mira la barra en vez de avisar desde todas
new MutationObserver(acomodarModulos).observe(document.querySelector('.sidebar'),
  { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden'] });

// ── PÁGINA INICIAL ──
function pintarInicio() {
  $('inicio-nombre').textContent = sesion.nombre || '';
  const hoy = new Date().toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' });
  $('inicio-fecha').textContent = hoy[0].toUpperCase() + hoy.slice(1);
}
