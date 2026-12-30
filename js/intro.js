// ═══ INTRO: EL CAMIÓN TRAE EL LOGO ═══
// Sale solo después de poner usuario y contraseña (js/sesion.js), no al recargar.
// El portal carga mientras tanto por detrás. Un toque o cualquier tecla la saltea.
// Entra el camión de Planet por la ruta y frena. Del techo salta el pin y cae clavado;
// el camión arranca y va dejando las letras de PLANET a su paso.
// Al final el agujero del pin se abre y deja ver el portal. Medidas: las de logo-planet (379 x 131).
const INTRO_MS = 3300;
new Image().src = 'isotipo.png';   // que ya esté cuando entra el camión
let _cerrarIntro = null;
function cerrarIntro() { if (_cerrarIntro) _cerrarIntro(); }

function introPlanet() {
  if (SIN_MOVIMIENTO || window.SIN_INTRO) return;   // SIN_INTRO: para las pruebas
  cerrarIntro();
  if (document.activeElement) document.activeElement.blur();   // esconde el teclado del celular
  const LETRAS = [[122, 40], [163, 36], [199, 46], [247, 43], [294, 38], [333, 41]];
  const capa = document.createElement('div');
  capa.className = 'intro';
  capa.innerHTML = `<svg viewBox="0 0 379 131" aria-hidden="true">
    <defs>${LETRAS.map(([x, w], i) => `<clipPath id="in-l${i}"><rect x="${x}" y="36" width="${w}" height="64"/></clipPath>`).join('')}
      <linearGradient id="in-faro"><stop stop-color="#FFE9A8" stop-opacity=".55"/><stop offset="1" stop-color="#FFE9A8" stop-opacity="0"/></linearGradient>
      <clipPath id="in-lema"><rect id="in-lema-r" x="120" y="100" width="0" height="26"/></clipPath></defs>
    <line id="in-ruta" y1="128.5" y2="128.5" stroke="#fff" stroke-width="2" stroke-dasharray="9 8" stroke-linecap="round"/>
    <ellipse id="in-onda" cx="44.5" cy="128.5" fill="none" stroke="#fff" stroke-width="1.6"/>
    <g fill="#fff" fill-rule="evenodd">
      <g id="in-pin"><path id="in-cola" d="M11 55.5C16 67 38 92 44.5 128.5C51 92 73 67 78 55.5L66 55A26 26 0 0 1 23 55Z"/>
        <path d="M7.5 40a37 37 0 1 0 74 0a37 37 0 1 0-74 0ZM18.5 40a26 26 0 1 0 52 0a26 26 0 1 0-52 0Z"/></g>
      <g id="in-a"></g><g id="in-b"></g>
    </g>
    ${LETRAS.map((_, i) => `<g class="in-letra" clip-path="url(#in-l${i})"><image href="logo-planet-blanco.png" width="379" height="131"/></g>`).join('')}
    <g clip-path="url(#in-lema)"><image href="logo-planet-blanco.png" width="379" height="131"/></g>
    <g id="in-humo" fill="#fff"></g>
    <g id="in-camion"><g id="in-caja">
      <path d="M141 -31L196 -20V-2L141 -20Z" fill="url(#in-faro)" id="in-luz"/>
      <rect x="4" y="-21" width="136" height="8" rx="2" fill="#B9BCE0"/>
      <g id="in-tapa"><rect x="8" y="-91" width="84" height="5" rx="2.5" fill="#B9BCE0"/></g>
      <rect x="0" y="-87" width="99" height="69" rx="5" fill="#fff"/>
      <image href="isotipo.png" x="34" y="-80" width="31.5" height="52"/>
      <path d="M103 -18V-62a5 5 0 0 1 5 -5H122a8 8 0 0 1 7.400 5L137 -43.500l3.500 2.500a5 5 0 0 1 2 4V-18Z" fill="#fff"/>
      <path d="M112 -60H121.500a3 3 0 0 1 2.800 1.900L130 -43H112Z" fill="#2D3177"/>
      <rect x="112" y="-37" width="8" height="2.600" rx="1.300" fill="#2D3177"/></g>
      ${[27, 119].map(x => `<g transform="translate(${x} -13)"><circle r="16.500" fill="#2D3177"/><g class="in-rueda"><circle r="10.500" fill="none" stroke="#fff" stroke-width="5"/>
        <path d="M-8 0H8M0 -8V8" stroke="#fff" stroke-width="2.400"/></g></g>`).join('')}</g></svg>`;
  document.body.appendChild(capa);
  const $i = id => capa.querySelector('#in-' + id), svg = capa.firstElementChild, letras = capa.querySelectorAll('.in-letra');
  const tramo = (t, a, b) => Math.min(1, Math.max(0, (t - a) / (b - a)));
  const sale = p => 1 - (1 - p) ** 3, entra = p => p * p * p, mezcla = (a, b, p) => a + (b - a) * p;
  const rebote = p => (p <= 0 ? 0 : p >= 1 ? 1 : 1 + 2.4 * (p - 1) ** 3 + 1.4 * (p - 1) ** 2);
  // Pin chico: de puntito (cerrado) a pin con agujero y punta
  const mini = (x, y, r, k) => {
    const h = r * .7 * k, punta = mezcla(r, 20, k);
    return `<path d="M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z${h > .2 ? `M${x - h} ${y}a${h} ${h} 0 1 0 ${2 * h} 0a${h} ${h} 0 1 0 ${-2 * h} 0Z` : ''}"/>`
      + (k > .05 ? `<path d="M${x - r * .87} ${y + r * .5}Q${x - r * .2} ${y + r * 1.3} ${x} ${y + punta}Q${x + r * .2} ${y + r * 1.3} ${x + r * .87} ${y + r * .5}Q${x} ${y + r * 1.15} ${x - r * .87} ${y + r * .5}Z"/>` : '');
  };

  const ruedas = capa.querySelectorAll('.in-rueda');
  const PARADA = -5, SALE = 1450, VIAJE = 900;                   // la caja queda justo donde va el pin
  function cuadro(t) {
    const caja = svg.getBoundingClientRect(), esc = caja.width / 379;
    const izq = -(caja.left / esc) - 200, der = (innerWidth - caja.left) / esc + 30;
    // El camión: llega frenando, espera que salte el pin y se va acelerando
    const llega = tramo(t, 0, 1000), va = tramo(t, SALE, SALE + VIAJE);
    const x = va > 0 ? mezcla(PARADA, der, va * va) : mezcla(izq, PARADA, sale(llega));
    // Cabecea al frenar, se sacude cuando salta el pin y se tira para atrás al arrancar
    const freno = tramo(t, 780, 1180), cabeceo = Math.sin(freno * Math.PI * 2) * (1 - freno) * 3.6 - Math.sin(Math.PI * tramo(t, SALE, SALE + 420)) * 2.6;
    const brinco = tramo(t, 1090, 1330), hunde = Math.sin(brinco * Math.PI * 2) * (1 - brinco) * 4 + (llega < 1 || va > 0 ? Math.sin(t / 32) * .5 : 0);
    $i('camion').setAttribute('transform', `translate(${x} 128.5)`);
    $i('caja').setAttribute('transform', `translate(0 ${hunde}) rotate(${cabeceo} 73 -13)`);
    ruedas.forEach(g => g.setAttribute('transform', `rotate(${(x - PARADA) / 13 * 57.3})`));
    $i('tapa').setAttribute('transform', `rotate(${105 * sale(tramo(t, 1020, 1160)) * (1 - tramo(t, 1780, 1960))} 91 -88)`);
    $i('camion').style.display = va >= 1 ? 'none' : '';
    // El pin sale de la caja (por detrás), crece en el aire y cae clavado cuando el camión se corre
    const sube = tramo(t, 1090, 1430), baja = tramo(t, 1500, 1760);
    const pie = baja > 0 ? mezcla(38, 128.5, baja * baja) : mezcla(112, 38, sale(sube));
    const tam = mezcla(.5, 1, sale(tramo(t, 1120, 1500)));
    const golpe = tramo(t, 1760, 2080), ap = golpe > 0 && golpe < 1 ? Math.sin(golpe * Math.PI * 3) * (1 - golpe) * .1 : 0;
    $i('pin').setAttribute('transform', `translate(44.5 ${pie}) scale(${tam * (1 + ap)} ${tam * (1 - ap)}) translate(-44.5 -128.5)`);
    $i('pin').style.display = sube > 0 ? '' : 'none';
    const o = tramo(t, 1760, 2250); $i('onda').setAttribute('rx', 60 * sale(o)); $i('onda').setAttribute('ry', 11 * sale(o)); $i('onda').style.opacity = o > 0 ? (1 - o) * .8 : 0;
    // Con el golpe saltan los dos pines chicos
    [['a', 16.2, 92, 8.4, 1780], ['b', 71.2, 99.5, 7.9, 1840]].forEach(([id, fx, fy, fr, t0]) => {
      const v = tramo(t, t0, t0 + 300), g = $i(id); g.style.display = v > 0 ? '' : 'none';
      if (v > 0) g.innerHTML = mini(mezcla(44.5, fx, sale(v)), mezcla(118, fy, sale(v)) - Math.sin(Math.PI * v) * 20, mezcla(3, fr, sale(v)), sale(tramo(t, t0 + 90, t0 + 330)));
    });
    // Humito al frenar y al arrancar
    $i('humo').innerHTML = [[850, PARADA + 14], [930, PARADA + 4], [SALE + 10, PARADA - 2], [SALE + 80, PARADA + 8], [SALE + 160, PARADA + 26]].map(([t0, hx], i) => {
      const p = tramo(t, t0, t0 + 480);
      return p > 0 && p < 1 ? `<circle cx="${hx - 26 * sale(p)}" cy="${122 - 12 * p - (i % 2) * 5}" r="${3 + 8 * sale(p)}" opacity="${.45 * (1 - p)}"/>` : '';
    }).join('');
    const ruta = $i('ruta'); ruta.setAttribute('x1', izq); ruta.setAttribute('x2', der);
    ruta.style.opacity = .4 * (1 - tramo(t, SALE + VIAJE - 150, SALE + VIAJE + 200));
    // Cada letra queda en su lugar cuando le pasa por encima la cola del camión
    letras.forEach((l, i) => {
      const [lx, lw] = LETRAS[i], t0 = SALE + VIAJE * Math.sqrt((lx + lw * .45 - PARADA) / (der - PARADA));
      const p = tramo(t, t0, t0 + 380); l.setAttribute('transform', `translate(0 ${-16 * Math.sin(Math.PI * tramo(p, 0, .667)) - 4 * Math.sin(Math.PI * tramo(p, .667, 1))})`);
      l.style.opacity = p > 0 ? 1 : 0;
    });
    $i('lema-r').setAttribute('width', 256 * sale(tramo(t, 2250, 2620)));
    // El agujero del pin se abre y aparece el portal
    const abre = tramo(t, 2830, INTRO_MS);
    if (abre > 0) {
      const cx = caja.left + 44.5 * esc, cy = caja.top + 40 * esc;
      const r = mezcla(0, Math.hypot(Math.max(cx, innerWidth - cx), Math.max(cy, innerHeight - cy)) + 4, abre * abre);
      capa.style.webkitMaskImage = capa.style.maskImage = `radial-gradient(circle at ${cx}px ${cy}px, transparent ${r}px, #000 ${r + 1.5}px)`;
    }
  }

  let inicio = 0;
  const terminar = () => {
    _cerrarIntro = null;
    clearTimeout(tope);
    document.removeEventListener('keydown', terminar);
    capa.remove();
  };
  const paso = ahora => {
    if (_cerrarIntro !== terminar) return;
    inicio = inicio || ahora;
    if (ahora - inicio >= INTRO_MS) return terminar();
    cuadro(ahora - inicio);
    requestAnimationFrame(paso);
  };
  // Pase lo que pase (pestaña de fondo, celular trabado) no puede quedar tapando el portal
  const tope = setTimeout(terminar, INTRO_MS + 1500);
  _cerrarIntro = terminar;
  capa.addEventListener('click', terminar);
  document.addEventListener('keydown', terminar);
  requestAnimationFrame(paso);
}
