// ═══ RENDICIONES ═══
// Lo que se le rinde a cada cliente con cobro: efectivo y transferencias que
// recibió Planet, menos lo que Planet le cobra por cada envío según su zona
// (precios sin IVA). Solo entra lo cobrado completo; lo que se debe espera.
// Al marcar "rendido" esos envíos quedan atados a la rendición.

let renDatos = null;          // la rendición en pantalla (nueva o una ya hecha)
let renTarifas = null;        // { clientes, tarifas, zonas }
let renVerTarifasAbierto = false;
const REN_NIVELES = { mismo: 'Mismo partido', cercano: 'Cercano', lejano: 'Lejano', gba3: 'GBA 3' };

function cobVista(v) {
  document.querySelectorAll('#planet-cobros .col-tab').forEach(b => b.classList.toggle('on', b.dataset.v === v));
  document.querySelectorAll('#planet-cobros .col-vista').forEach(s => s.classList.toggle('on', s.id === 'cob-v-' + v));
  if (v === 'rend') renAbrir();
}

async function renAbrir() {
  if (!renTarifas) {
    const t = await api({ action: 'cob_tarifas' });
    if (!t.ok) return renEstado(t.error || 'No se pudieron leer las tarifas', true);
    renTarifas = t;
    Object.assign(cobNombres, t.nombres);
    const elegido = $('ren-cliente').value;
    $('ren-cliente').innerHTML = t.clientes.map(c => `<option value="${esc(c)}">${esc(cobNombre(c))}${(t.inactivos || []).includes(c) ? ' (inactivo)' : ''}</option>`).join('');
    if (t.clientes.includes(elegido)) $('ren-cliente').value = elegido;
  }
  if (!$('ren-desde').value) return renAtajo('ayer');
  renCargar();
}

const renSumarDias = (dia, n) => new Date(Date.parse(dia + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);

function renAtajo(cual) {
  const hoy = cobHoy();
  let desde, hasta;
  if (cual === 'ayer') desde = hasta = renSumarDias(hoy, -1);
  if (cual === 'semana') {                                 // lunes a domingo de la semana pasada
    const dow = (new Date(hoy + 'T12:00:00Z').getUTCDay() + 6) % 7;
    desde = renSumarDias(hoy, -dow - 7); hasta = renSumarDias(desde, 6);
  }
  if (cual === 'mes') { desde = hoy.slice(0, 8) + '01'; hasta = renSumarDias(hoy, -1) < desde ? desde : renSumarDias(hoy, -1); }
  $('ren-desde').value = desde; $('ren-hasta').value = hasta;
  renCargar();
}

function renEstado(texto, alerta) {
  $('ren-estado').textContent = texto || '';
  $('ren-estado').classList.toggle('alerta', !!alerta);
}

async function renCargar(id) {
  const p = id ? { action: 'rendicion', id }
    : { action: 'rendicion', cliente: $('ren-cliente').value, desde: $('ren-desde').value, hasta: $('ren-hasta').value };
  if (!id && (!p.desde || !p.hasta)) return;
  if (!id) $('ren-aclara').textContent = cobTextoEntregas(p.desde, p.hasta);
  renEstado('Cargando…');
  const r = await api(p);
  if (!r.ok) return renEstado(r.error || 'No se pudo cargar', true);
  renEstado('');
  if (id) r.anteriores = renDatos ? renDatos.anteriores : [];
  renDatos = r;
  renPintar();
  if (!id) renTraerVisitas(p);
}

// Busca en Lightdata los no entregados que se visitaron (de a tandas). Una vez
// por cliente y fechas en cada visita a la pantalla; al terminar, recarga.
const renTraidos = {};
async function renTraerVisitas(p) {
  const clave = p.cliente + '|' + p.desde + '|' + p.hasta;
  if (renTraidos[clave]) return;
  renTraidos[clave] = true;
  let revisados = 0;
  for (let vuelta = 0; vuelta < 40; vuelta++) {
    renEstado(`Buscando no entregados visitados en Lightdata… ${revisados ? revisados + ' revisados' : ''}`);
    const r = await api({ action: 'rendicion_traer', cliente: p.cliente, desde: p.desde, hasta: p.hasta, seguir: vuelta > 0 });
    if (!r.ok) { renTraidos[clave] = false; return renEstado(r.error || 'No se pudo leer Lightdata', true); }
    revisados += r.revisados;
    if (!r.faltan) break;
  }
  renEstado('');
  const sigue = renDatos && !renDatos.rendicion && renDatos.cliente === p.cliente && renDatos.desde === p.desde && renDatos.hasta === p.hasta;
  if (revisados && sigue) renCargar();
}

// Cuánto entró de cada forma en un envío
function renPagos(c) {
  if (c.forma === 'efectivo') return { ef: c.monto, tr: 0 };
  if (c.forma === 'transferencia') return { ef: 0, tr: c.monto };
  return { ef: c.pago_efectivo, tr: c.pago_transferencia };
}

function renPintar() {
  const r = renDatos, t = r.totales, hecha = r.rendicion;
  const tile = (label, valor, pie, clase) => `<div class="met-tile${clase ? ' ' + clase : ''}"><div class="met-label">${label}</div>
    <div class="met-valor">${valor}</div><div class="met-pie">${pie || ''}</div></div>`;
  let html = '';
  if (hecha) {
    html += `<div class="ren-aviso ok">Rendición hecha el ${esc(textoFecha(new Date(hecha.hecha_en)))} · ${esc(cobNombre(hecha.cliente))}
      del ${cobDiaTexto(hecha.desde)} al ${cobDiaTexto(hecha.hasta)}
      <button class="btn-chico" onclick="renDatos.rendicion = null; renCargar()">Volver</button></div>`;
  }
  html += `<div class="met-grid">
    ${tile('Efectivo', cobPlata(t.efectivo), 'cobrado por los choferes')}
    ${tile('Transferencias', cobPlata(t.transferencia), t.transferencia_cliente ? `recibió Planet · al vendedor ${cobPlata(t.transferencia_cliente)}` : 'recibió Planet')}
    ${tile('Envíos', '− ' + cobPlata(t.costo), `${cobPlural(t.entregados || 0, 'entregado')} + ${cobPlural(t.visitas || 0, 'visitado sin entregar', 'visitados sin entregar')} · sin IVA`)}
    ${tile(t.neto >= 0 ? 'Neto a rendir' : 'El cliente le debe a Planet', cobPlata(Math.abs(t.neto)), 'efectivo + transferencias − envíos', 'ren-neto')}
  </div>`;

  if (r.sinTarifa && r.sinTarifa.length) {
    html += `<div class="ren-aviso alerta"><b>Envíos sin tarifa:</b> elegí qué nivel lleva cada zona (queda guardado para las próximas).
      ${r.sinTarifa.map(z => `<div class="ren-zona">${esc(z.zona || 'Sin zona en Lightdata')} · ${cobPlural(z.n, 'envío')}
        ${z.zona ? `<select onchange="renGuardarZona(${jsArg(z.zona)}, this.value)"><option value="">Elegir…</option>
          ${Object.entries(REN_NIVELES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>` : ''}</div>`).join('')}</div>`;
  }
  if (!hecha && r.sinPrecio && r.sinPrecio.length) {
    html += `<div class="ren-aviso alerta"><b>Faltan las tarifas de ${esc(cobNombre(r.cliente))}</b> (${esc(r.sinPrecio.map(n => REN_NIVELES[n]).join(', '))}):
      los envíos figuran en $0. ${sesion.role === 'admin' ? 'Cargalas en “Tarifas” antes de rendir.' : 'Las carga un administrador en “Tarifas”.'}</div>`;
  }
  const a = r.antes;
  if (!hecha && a && (a.envios || a.visitas)) {
    const partes = [a.envios ? `${cobPlural(a.envios, 'entrega cobrada', 'entregas cobradas')} (efectivo ${cobPlata(a.efectivo)}${a.transferencia ? `, transferencias ${cobPlata(a.transferencia)}` : ''})` : '',
      a.visitas ? cobPlural(a.visitas, 'visita sin entregar', 'visitas sin entregar') : ''].filter(Boolean).join(' y ');
    html += `<div class="ren-aviso">De días anteriores${a.desde ? ` (desde el ${cobDiaTexto(a.desde)})` : ''} quedan sin rendir ${partes}.
      No suman acá: se rinden eligiendo esos días.</div>`;
  }
  if (r.sinCobrar && r.sinCobrar.length) {
    const falta = r.sinCobrar.reduce((s, c) => s + c.monto, 0);
    html += `<div class="ren-aviso">${cobPlural(r.sinCobrar.length, 'envío')} de esas fechas todavía sin cobrar (${cobPlata(falta)}):
      entran en la rendición cuando se cobren.</div>`;
  }

  const puedeCambiar = !hecha;
  if (r.items.length) {
    html += `<div class="ren-acciones">
      <button class="btn-send" onclick="renExcel()">Bajar Excel</button>
      ${puedeCambiar ? `<button class="btn-send ren-rendir" onclick="renMarcar()" ${r.sinTarifa.length ? 'disabled title="Hay envíos sin tarifa"' : ''}>Marcar rendido</button>` : ''}
      ${hecha && sesion.role === 'admin' ? `<button class="btn-chico" onclick="renAnular(${hecha.id})">Deshacer rendición</button>` : ''}
    </div>
    <div class="col-tabla-wrap"><table class="col-tabla ren-tabla">
      <tr><th>Entregado</th><th>Tracking</th><th>Chofer</th><th>Zona</th><th>Cobrado</th><th>Transferencia a</th><th class="num">Envío</th></tr>
      ${r.items.map(c => {
        const p = renPagos(c);
        const cobrado = [p.ef ? `Efectivo ${cobPlata(p.ef)}` : '', p.tr ? `Transf. ${cobPlata(p.tr)}` : ''].filter(Boolean).join(' + ');
        const transf = !p.tr ? '—' : puedeCambiar
          ? `<select onchange="renTransfA(${c.did}, this.value)"><option value="planet"${c.transf_a !== 'cliente' ? ' selected' : ''}>Planet</option>
              <option value="cliente"${c.transf_a === 'cliente' ? ' selected' : ''}>Vendedor</option></select>`
          : (c.transf_a === 'cliente' ? 'Vendedor' : 'Planet');
        return `<tr><td>${cobDiaTexto(c.dia)}${c.tarde ? ' <span class="cob-tarde">cobrado tarde</span>' : ''}</td>
          <td>${esc(c.tracking)}</td><td>${esc(c.chofer)}</td>
          <td>${esc(c.zona || '—')}<small>${REN_NIVELES[c.nivel] || 'sin tarifa'}</small></td>
          <td>${cobrado}</td><td>${transf}</td><td class="num">${c.nivel ? cobPlata(c.precio) : '—'}</td></tr>`;
      }).join('')}
    </table></div>`;
  } else if (!hecha) {
    html += `<div class="empty-state"><p>No hay cobros para rendir de ${esc(cobNombre(r.cliente))} en esas fechas.</p></div>`;
  }
  const visitas = r.visitas || [];
  if (visitas.length) {
    if (!r.items.length) html += `<div class="ren-acciones"><button class="btn-send" onclick="renExcel()">Bajar Excel</button>
      ${!hecha ? `<button class="btn-send ren-rendir" onclick="renMarcar()" ${r.sinTarifa.length ? 'disabled' : ''}>Marcar rendido</button>` : ''}</div>`;
    html += `<h3 class="ren-titulo">No entregados visitados · ${cobPlural(visitas.filter(v => !v.no_cobrar).length, 'envío')} · ${cobPlata(r.totales.costo_visitas || 0)}</h3>
      <p class="ren-nota">Se cobra la primera visita de un chofer. "No visitado" y lo que estaba en el depósito no aparecen.</p>
      <div class="col-tabla-wrap"><table class="col-tabla ren-tabla">
      <tr><th>Visita</th><th>Tracking</th><th>Chofer</th><th>Estado</th><th>Zona</th><th class="num">Envío</th><th></th></tr>
      ${visitas.map(v => `<tr class="${v.no_cobrar ? 'ren-sacado' : ''}"><td>${cobDiaTexto(v.dia)}${v.tarde ? ' <span class="cob-tarde">de antes</span>' : ''}</td>
        <td>${esc(v.tracking)}</td><td>${esc(v.chofer)}</td><td>${esc(v.estadoTexto || '')}</td>
        <td>${esc(v.zona || '—')}<small>${REN_NIVELES[v.nivel] || 'sin tarifa'}</small></td>
        <td class="num">${v.no_cobrar ? 'no se cobra' : v.nivel ? cobPlata(v.precio) : '—'}</td>
        <td>${hecha ? '' : `<button class="btn-chico" onclick="renNoCobrar(${v.did}, ${v.no_cobrar ? 'false' : 'true'})">${v.no_cobrar ? 'Cobrar' : 'No cobrar'}</button>`}</td></tr>`).join('')}
    </table></div>`;
  }

  if (!hecha && r.anteriores && r.anteriores.length) {
    html += `<h3 class="ren-titulo">Rendiciones anteriores de ${esc(cobNombre(r.cliente))}</h3>
      <div class="col-tabla-wrap"><table class="col-tabla">
      <tr><th>Días</th><th class="num">Envíos</th><th class="num">Neto</th><th>Hecha</th><th></th></tr>
      ${r.anteriores.map(a => `<tr><td>${cobDiaTexto(a.desde)} al ${cobDiaTexto(a.hasta)}</td><td class="num">${a.envios}</td>
        <td class="num">${cobPlata(a.neto)}</td><td>${esc(a.hecha_nombre)}<small>${esc(textoFecha(new Date(a.hecha_en)))}</small></td>
        <td><button class="btn-chico" onclick="renCargar(${a.id})">Ver</button></td></tr>`).join('')}
    </table></div>`;
  }
  $('ren-contenido').innerHTML = html + (renVerTarifasAbierto ? renHtmlTarifas() : '');
}

async function renGuardarZona(zona, nivel) {
  if (!nivel) return;
  const r = await api({ action: 'cob_zona_guardar', zona, nivel });
  if (!r.ok) return toast(r.error || 'No se pudo guardar');
  renTarifas = null;
  await renAbrir();
}

async function renTransfA(did, a) {
  const r = await api({ action: 'cobro_transf_a', did, a });
  if (!r.ok) { toast(r.error || 'No se pudo cambiar'); return renCargar(); }
  renCargar();
}

async function renNoCobrar(did, no) {
  const r = await api({ action: 'cob_visita_no_cobrar', did, no_cobrar: no });
  if (!r.ok) toast(r.error || 'No se pudo cambiar');
  renCargar();
}

async function renMarcar() {
  const r = renDatos, t = r.totales;
  const texto = t.neto >= 0 ? `rendirle ${cobPlata(t.neto)}` : `cobrarle ${cobPlata(-t.neto)}`;
  if (!confirm(`¿Marcar como rendido a ${cobNombre(r.cliente)}?\n\n${cobPlural(t.envios, 'envío')} · hay que ${texto}.\nDespués esos cobros ya no se pueden cambiar.`)) return;
  const res = await api({ action: 'rendicion_marcar', cliente: r.cliente, desde: r.desde, hasta: r.hasta, dids: r.items.map(c => c.did), visitas: (r.visitas || []).map(v => v.did) });
  if (!res.ok) { toast(res.error || 'No se pudo marcar'); return renCargar(); }
  toast('✓ Rendición guardada');
  await renCargar();
  renCargar(res.id);
}

async function renAnular(id) {
  if (!confirm('¿Deshacer esta rendición? Los envíos vuelven a quedar para rendir.')) return;
  const r = await api({ action: 'rendicion_anular', id });
  if (!r.ok) return toast(r.error || 'No se pudo deshacer');
  toast('Rendición deshecha');
  renDatos.rendicion = null;
  renCargar();
}

// ── TARIFAS ──
function renVerTarifas() {
  renVerTarifasAbierto = !renVerTarifasAbierto;
  if (renDatos) renPintar(); else $('ren-contenido').innerHTML = renHtmlTarifas();
}

function renHtmlTarifas() {
  if (!renTarifas) return '';
  const admin = sesion.role === 'admin';
  const precio = (cl, n) => (renTarifas.tarifas.find(t => t.cliente === cl && t.nivel === n) || {}).precio || 0;
  return `<h3 class="ren-titulo">Tarifas por envío (sin IVA)${admin ? '' : ' · solo un administrador las cambia'}</h3>
    <div class="col-tabla-wrap"><table class="col-tabla">
    <tr><th>Cliente</th>${Object.values(REN_NIVELES).map(v => `<th class="num">${v}</th>`).join('')}</tr>
    ${renTarifas.clientes.map(cl => `<tr><td>${esc(cobNombre(cl))}</td>${Object.keys(REN_NIVELES).map(n => `<td class="num">${admin
      ? `<input class="ren-precio" inputmode="decimal" value="${precio(cl, n)}" onchange="renGuardarTarifa(${jsArg(cl)}, '${n}', this.value)">`
      : cobPlata(precio(cl, n))}</td>`).join('')}</tr>`).join('')}
    </table></div>`;
}

async function renGuardarTarifa(cliente, nivel, precio) {
  const r = await api({ action: 'cob_tarifa_guardar', cliente, nivel, precio });
  if (!r.ok) return toast(r.error || 'No se pudo guardar');
  toast('✓ Tarifa guardada');
  renTarifas = null;
  await renAbrir();
}

// ── EXCEL ──
function renExcel() {
  const r = renDatos, t = r.totales, hecha = r.rendicion;
  const cliente = hecha ? hecha.cliente : r.cliente, desde = hecha ? hecha.desde : r.desde, hasta = hecha ? hecha.hasta : r.hasta;
  const C = 7, filas = [], combinar = [];
  const fila = celdas => { filas.push(celdas); return filas.length; };
  const unir = (f, a, b) => combinar.push(`${xlsxColumna(a)}${f}:${xlsxColumna(b)}${f}`);
  const titulo = (txt, e) => unir(fila([{ v: txt, e }, ...Array(C - 1).fill({ e })]), 0, C - 1);
  const total = (txt, monto) => unir(fila([{ v: txt, e: 'total' }, ...Array(5).fill({ e: 'total' }), { v: monto, e: 'totalPlata' }]), 0, 5);

  titulo(`Rendición ${cobNombre(cliente)} · ${cobTextoEntregas(desde, hasta)}`, 'titulo');
  unir(fila([{ v: `${hecha ? 'Rendida el ' + textoFecha(new Date(hecha.hecha_en)) : 'Borrador (todavía sin rendir)'} · Descargado el ${ahoraTexto()} por ${sesion.nombre} · Precios sin IVA`, e: 'sub' }]), 0, C - 1);
  fila([]);
  fila(['Entregado', 'Tracking', 'Destinatario', 'Zona', 'Cobrado', 'Forma', 'Envío'].map(v => ({ v, e: 'encabezado' })));
  for (const c of r.items) {
    const p = renPagos(c);
    const forma = [p.ef ? 'Efectivo' : '', p.tr ? (c.transf_a === 'cliente' ? 'Transf. al vendedor' : 'Transferencia') : ''].filter(Boolean).join(' + ');
    fila([{ v: c.entregado || cobDiaTexto(c.dia), e: 'celda' }, { v: c.tracking, e: 'celda' }, { v: c.destinatario || '', e: 'ajustar' },
      { v: `${c.zona || '—'} (${REN_NIVELES[c.nivel] || 'sin tarifa'})`, e: 'celda' }, { v: c.monto, e: 'plata' },
      { v: forma, e: 'ajustar' }, { v: c.precio || 0, e: 'plata' }]);
  }
  const vis = (r.visitas || []).filter(v => !v.no_cobrar);
  if (vis.length) {
    fila([]);
    titulo(`No entregados visitados (${vis.length}) · se cobra el envío`, 'grupo');
    fila(['Visita', 'Tracking', 'Chofer', 'Zona', 'Estado', '', 'Envío'].map(v => ({ v, e: 'encabezado' })));
    for (const v of vis) {
      fila([{ v: v.fecha || cobDiaTexto(v.dia), e: 'celda' }, { v: v.tracking, e: 'celda' }, { v: v.chofer || '', e: 'ajustar' },
        { v: `${v.zona || '—'} (${REN_NIVELES[v.nivel] || 'sin tarifa'})`, e: 'celda' }, { v: v.estadoTexto || '', e: 'ajustar' }, { e: 'celda' },
        { v: v.precio || 0, e: 'plata' }]);
    }
  }
  fila([]);
  total(`Efectivo cobrado`, t.efectivo);
  total(`Transferencias recibidas por Planet`, t.transferencia);
  if (t.transferencia_cliente) total(`Transferencias al vendedor (no se rinden)`, t.transferencia_cliente);
  total(`Envíos (${t.entregados || 0} entregados + ${t.visitas || 0} visitados sin entregar) · sin IVA`, -t.costo);
  total(t.neto >= 0 ? 'NETO A RENDIR' : `${cobNombre(cliente)} LE DEBE A PLANET`, Math.abs(t.neto));

  const blob = crearXlsx({ nombre: `Rendición ${cobNombreCorto(cliente)}`, pie: `Rendición ${cobNombre(cliente)} · ${cobTextoEntregas(desde, hasta)}`, anchos: [17, 15, 26, 22, 13, 20, 12], filas, combinar, horizontal: true });
  descargarArchivo(blob, `Rendicion ${cobNombreCorto(cliente)} ${desde} al ${hasta}.xlsx`);
  toast('✓ Excel de la rendición descargado');
}

// ═══ GUÍA DE CONTRAREEMBOLSO Y RENDICIONES ═══ (el botón "?" de las pestañas; motor en js/guia.js)
const GUIA_COBROS = [
  { antes: () => cobVista('cobros'), titulo: 'Contrareembolso 💵',
    texto: 'Te mostramos en un minuto cómo controlar la plata que cobran los choferes y cómo rendírsela a cada cliente.' },
  { antes: () => cobVista('cobros'), el: () => document.querySelector('#cob-v-cobros .cob-fechas'), titulo: 'Las fechas',
    texto: 'Se elige el día de ENTREGA. La plata de las entregas de un día se cobra al día siguiente: si hoy cobrás, elegí “Ayer”. La línea de abajo te lo recuerda.' },
  { antes: () => cobVista('cobros'), el: () => $('cob-traer'), titulo: 'Buscar en Lightdata',
    texto: 'Trae las entregas nuevas. Solo entran las Entregado y Entregado 2ª visita de los clientes con contrareembolso (se tildan en su ficha, en Comercial).' },
  { antes: () => cobVista('cobros'), el: () => $('cob-resumen'), titulo: 'Resumen',
    texto: 'Efectivo, transferencias, lo que se debe y lo que falta marcar en esas fechas.' },
  { antes: () => cobVista('cobros'), el: () => document.querySelector('#cob-contenido .cob-chofer') || $('cob-contenido'), titulo: 'Cada chofer',
    texto: 'Sus entregas, con lo pendiente de días anteriores en rojo. En cada envío marcás efectivo, transferencia, mixto o debe. Si es transferencia, elegís si fue a Planet o al vendedor y podés subir la foto del comprobante.' },
  { antes: () => cobVista('cobros'), el: () => $('cob-excels'), titulo: 'Excel',
    texto: '“Excel Todos” pregunta: lo que falta cobrar (la planilla para los choferes, con firma) o todo lo marcado (para controlar, cada envío una vez). También hay uno por cliente.' },
  { antes: () => cobVista('rend'), el: () => document.querySelector('#cob-v-rend .cob-controles'), titulo: 'Rendiciones',
    texto: 'Cuánto le rendís a cada cliente. Elegís el cliente y los días de entrega: ves el efectivo, las transferencias, lo que se le cobra por envío (sin IVA) y el neto.' },
  { antes: () => cobVista('rend'), el: () => $('ren-contenido'), titulo: 'Envíos que se le cobran',
    texto: 'Los entregados y los no entregados con visita (la primera, una sola vez). “No visitado”, lo del depósito y “A retirar” no se cobran. Con “No cobrar” sacás uno a mano.' },
  { antes: () => cobVista('rend'), el: () => document.querySelector('#ren-contenido .ren-rendir') || $('ren-contenido'), titulo: 'Marcar rendido',
    texto: 'Cierra la rendición: esos envíos no vuelven a aparecer. Lo de días anteriores sin rendir aparece en un aviso aparte y no suma.' },
  { antes: () => cobVista('cobros'), el: () => $('cob-guia-btn'), titulo: '¡Listo!',
    texto: 'Si querés ver esta guía de nuevo, tocá este botón.' },
];
function cobGuia() { iniciarGuia(GUIA_COBROS, 'planet_guia_cobros_' + (sesion ? sesion.usuario : '')); }
