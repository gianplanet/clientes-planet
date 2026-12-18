// ── TORRE DE CONTROL: seguimiento de choferes en vivo ─────────────
//
// Un solo lector (la tarea programada del Worker, cada 5 minutos) lee
// "En mano RUT" de Lightdata: una consulta liviana trae a todos los choferes
// del día con sus entregados, no entregados, en camino, batería, etc. Los que
// miran la torre en el portal NO tocan Lightdata: leen lo guardado en la base.
//
// Reglas acordadas para no cargar Lightdata (no quieren carga extra):
//  - nunca más de una lectura cada 5 minutos, aunque alguien apriete "actualizar";
//  - si Lightdata pide esperar ("exceso de solicitudes"), se espera a la próxima;
//  - la ficha de un envío se pide solo cuando pasa a no entregado (12 como mucho
//    por lectura) y los no entregados que ya estaban se repasan de a poco;
//  - de 3 a 8 de la mañana no se lee; el resto del día se lee mientras haya
//    reparto, y se corta tras 2 lecturas sin nadie en la calle (los choferes
//    a veces reparten pasada la medianoche: la jornada termina a las 4).
//
// "Iniciar" y "terminar" ruta de la app no se usan para el estado: los
// choferes los tocan sin criterio. Vale lo que entregan y lo que no.

import { ok, err } from './http.js';
import { texto } from './util.js';
import { cookieLightdata } from './lightdata.js';
import { TIPOS_NOVEDAD } from './torre_novedades.js';
import { dids, seguirPaquetes, repartir, textoMovimiento } from './torre_paquetes.js';

const BASE = 'https://planet.lightdata.com.ar';
const EMPRESA = 12;
const RUTA_EN_MANO = '/modules/hdr_ruteate/enMano_rut/controlador.php';
const RUTA_RUTEATE = '/modules/hdr_ruteate/listado/controlador.php';
const RUTA_FICHA = '/modules/envios/alta/controlador.php';
const RUTA_LISTADO = '/modules/envios/listado/procesar_listado.php';

export const MIN_ENTRE_LECTURAS_MS = 5 * 60000 - 20000;   // el cron es cada 5 min: margen por si se adelanta
export const MAX_FICHAS = 12;          // fichas de no entregados por lectura
const MAX_RUTAS = 8;            // choferes a los que se les mira la ruta por lectura
const REPASO = 3;               // choferes con no entregados viejos que se repasan por lectura
const PAUSA_MS = 1500;          // entre consultas a Lightdata
const MAX_EVENTOS = 400;
// Zonas: listado por fecha de asignación, una página por corrida
const ZONAS_POR_PAGINA = 500;
const ZONAS_MAX_PAGINAS = 8;
const ZONAS_REPETIR_MS = 60 * 60000;   // si aparece un chofer sin zona, se vuelve a mirar como mucho cada 1 hora
const TODOS_LOS_ESTADOS = '0,1,2,3,5,6,7,8,9,10,11,12,13,14,15,16,22,23,30,31';

const ESTADOS_NE = { 6: 'No entregado', 10: 'No entregado 2da visita', 15: 'Rechazado por el comprador' };
// Categorías de Lightdata que no son choferes (misma lista que el motor del informe de flota)
const NO_SON_CHOFERES = [
  'NO VINO FLEX', 'NOVISITADO MAÑANA', 'DD Deposito Deposito', 'Devoluciones Devoluciones', 'Cliente Cliente',
  'Esperando Info', 'Siniestro Perdida / Robo', 'lightdata lightdata', 'NOVISITADO ZONA PELIGROSA',
  'NOVISITADO COMERCIAL', 'NO VINO DIRECTO', 'Nume esperando el ok devolucion', 'Global Global',
  'NO SALE SAIRES', 'NO SALE MMS PACK', 'Moto Moto', 'Mediodia doce 12',
  'CC CHICOS CHICOS', 'AAAAA AAAAA', 'CCCCC CCCCC', 'Fernando Dads',   // asignaciones internas del depósito (Gian, 10/12/2026)
];
export const ACCIONES_ALERTA = ['Llamé al chofer', 'Se reprogramó', 'Se reasignó a otro chofer', 'Le escribí al cliente', 'Falsa alarma', 'Otro'];

// ── Fechas (Argentina, UTC-3) ──
const AR_MS = 3 * 3600000;
const enAR = (ms) => new Date(ms - AR_MS);
export const horaAR = (ms) => enAR(ms).getUTCHours() + enAR(ms).getUTCMinutes() / 60;
// La jornada de reparto termina a las 4: lo de la madrugada es del día anterior
export const jornada = (ms) => enAR(ms - 4 * 3600000).toISOString().slice(0, 10);
const fechaPanel = (f) => `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(2, 4)}`;   // dd/mm/aa
const hhmm = (ms) => enAR(ms).toISOString().slice(11, 16);

// ── Textos ──
export function norm(s) {
  return String(s == null ? '' : s).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}
const limpio = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();

// Lightdata a veces trae la localidad dentro de la dirección, y repetida ("Roma 1257, Marcos Paz,
// Marcos Paz"): se sacan las partes repetidas y la localidad se agrega solo si no está.
export function direccionCompleta(direccion, localidad) {
  const partes = [];
  for (const p of [...String(direccion || '').split(','), String(localidad || '')].map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean)) {
    if (!partes.some((q) => norm(q) === norm(p))) partes.push(p);
  }
  return partes.join(', ');
}
const NO_SON = new Set(NO_SON_CHOFERES.map(norm));
// Además, los nombres armados con una sola letra repetida ("AAAAA AAAAA", "BBBBB BBBBB"…) son cuentas internas
// Y las cuentas "tomorrow" (DGT Diego Tomorrow, JRT jorgeramireztomorrow…): ahí se carga la próxima ruta del chofer
// mientras reparte, para no marearlo; no son choferes en la calle (Gian, 10/12/2026)
export const noEsChofer = (nombre) => NO_SON.has(norm(nombre)) || /^([a-z])\1{3,}( \1{3,})*$/.test(norm(nombre)) || /tomorrow/.test(norm(nombre));
export const tipoDe = (nombre) => (/logistica|mensajeria|punto alas/.test(norm(nombre)) ? 'logistica' : 'chofer');
// "SUR 7 - Z5" → zona "SUR 7" (el sufijo es el nivel de tarifa) y región "SUR"
export function zonaLimpia(z) {
  const zona = limpio(z).replace(/\s*-\s*Z\d+\s*$/i, '').toUpperCase();
  return { zona, region: zona.replace(/\s*\d.*$/, '').trim() || zona };
}
const num = (d, k) => { const n = Number(d[k]); return Number.isFinite(n) ? n : 0; };

// ── Estados de En mano RUT ──
// Cada columna es un estado de Lightdata (cuántos paquetes del chofer hay en ese estado) y se suman al
// total de asignados. 103 y 102 son los totales de entregados y no entregados que arma Lightdata.
const EN_CAMINO = ['2', '11', '12'];   // al destinatario, 2da visita, reprogramado
const EN_PLANTA = ['0', '1'];          // retirado, en planta de procesamiento: el chofer no los puso en camino
const DETALLE = {                      // lo que se muestra en el detalle del chofer
  planta: '1', retirado: '0', camino: '2', camino2: '11', reprogramado: '12', ent: '5', ent2: '9', pickup: '16',
  ne: '6', ne2: '10', rechazado: '15', noVisitado: '13', devolviendo: '3', devuelto: '14', cancelado: '8',
};
const enCaminoDe = (d) => EN_CAMINO.reduce((t, k) => t + num(d, k), 0);
const enPlantaDe = (d) => EN_PLANTA.reduce((t, k) => t + num(d, k), 0);
function estadosDe(d) {
  const o = {};
  for (const [k, col] of Object.entries(DETALLE)) { const n = num(d, col); if (n) o[k] = n; }
  return o;
}
// Estados de un envío en la ruta (Ruteate): los que todavía le faltan visitar
const PENDIENTES_RUTA = new Set([0, 1, 2, 11, 12]);
const ENTREGADOS = new Set([5, 9, 16]);   // entregado, entregado 2da visita, entregado en punto pickup
// Cómo terminó un envío según su ficha: si lo último que pasó es una entrega, quién y a qué hora
export function finalDe(f) {
  const hist = (f && f.historial) || [];
  const ult = hist[hist.length - 1];
  if (!ult || !ENTREGADOS.has(Number(ult.estado))) return null;
  return { final: 'entregado', quien: limpio(ult.quien), hora: String(ult.fecha || '').slice(-5) };
}
const json = (s, d) => { if (s == null || s === '') return d; try { return JSON.parse(s) ?? d; } catch { return d; } };

// ── Foto y observación del no entregado (misma regla que el control del motor) ──
const REVISAR_SI_DICE = /geolocaliz|domicilio incorrecto|direcci[oó]n incorrecta|mal ubicad/i;
function mismoDiaOSiguiente(fecha, ddmm) {
  const f = String(fecha || '');
  if (f.startsWith(ddmm)) return true;
  const [d, m] = ddmm.split('/').map(Number);
  const sig = new Date(Date.UTC(2026, m - 1, d) + 86400000);
  const fd = Number(f.slice(0, 2)), fm = Number(f.slice(3, 5)), hh = Number(f.slice(11, 13));
  return fd === sig.getUTCDate() && fm === sig.getUTCMonth() + 1 && hh < 6;
}
export function clasificar(det, ddmm, chofer) {
  const cad = norm(chofer);
  const hist = det.historial || [], obs = det.Observaciones || [], fotos = det.imagenes || [];
  const neChofer = hist.some((h) => ESTADOS_NE[Number(h.estado)] && norm(h.quien) === cad && mismoDiaOSiguiente(h.fecha, ddmm));
  const obsChofer = obs.filter((o) => norm(o.quien) === cad && mismoDiaOSiguiente(o.fecha, ddmm));
  const textos = obsChofer.map((o) => limpio(o.observacion)).filter(Boolean);
  const hayFoto = fotos.some((f) => f && f.nombre);
  if (textos.length && hayFoto && textos.some((t) => REVISAR_SI_DICE.test(t))) return { cumple: 'revisar', motivo: 'dice mal geolocalizado / domicilio incorrecto', obs: textos.slice(-3) };
  if (neChofer && textos.length && hayFoto) return { cumple: 'si', motivo: '', obs: textos.slice(-3) };
  if (textos.length && hayFoto) return { cumple: 'revisar', motivo: 'el no entregado lo cargó otra persona', obs: textos.slice(-3) };
  const falta = [['foto', hayFoto], ['observación del chofer', textos.length > 0]].filter(([, x]) => !x).map(([n]) => n);
  return { cumple: 'no', motivo: falta.length ? 'falta ' + falta.join(' y ') : 'el no entregado no lo cargó el chofer', obs: textos.slice(-3) };
}
// La "url" que trae la ficha da 404: el panel arma la dirección con /envios/
const urlFoto = (did, nombre) => `https://files.lightdata.app/upload/${EMPRESA}/envios/${encodeURIComponent(did)}/${encodeURIComponent(nombre)}`;

// "09/12/2026 18:12" (hora de Argentina) → ¿es de esa jornada? (lo de la madrugada, hasta las 4, es del día anterior)
function deLaJornada(fechaHora, fecha) {
  const m = String(fechaHora || '').match(/^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{1,2}):(\d{2})/);
  if (!m) return true;   // sin fecha no se puede saber: se toma como del día
  return jornada(Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]) + AR_MS) === fecha;
}
// Lo que importa de la ficha de un no entregado. Si el último no entregado es de otro día (un paquete
// reprogramado que volvió a la ruta), queda como 'anterior': no cuenta para hoy ni genera alerta.
// Lo cargó otra persona ("Sistema" no cuenta: así entran los de las logísticas)
const ajeno = (quien, chofer) => !!limpio(quien) && norm(quien) !== 'sistema' && norm(quien) !== norm(chofer);
// No son no entregados del chofer de hoy: de otro día (o reasignados), o todavía por volver a mirar
export const NE_NO_SUYOS = ['anterior', 'releer'];
export function datosFicha(f, did, fecha, chofer) {
  const hist = (f.historial || []).filter((x) => ESTADOS_NE[Number(x.estado)]);
  const hNe = hist[hist.length - 1] || {};
  const fotos = (f.imagenes || []).filter((i) => i && i.nombre).slice(0, 4).map((i) => urlFoto(did, i.nombre));
  if (hNe.fecha && !deLaJornada(hNe.fecha, fecha)) {
    return { hNe, fotos, cumple: 'anterior', motivo: `no entregado del ${String(hNe.fecha).slice(0, 5)}: vino de otro día`, obs: [] };
  }
  // Reasignado: a la mañana, al volver a asignar paquetes que ya estaban no entregados, el no entregado
  // queda de nuevo a nombre de quien lo asigna (por ejemplo, Facundo Pilotti a las 9). Si lo último lo
  // marcó otra persona y el paquete ya venía no entregado de un día anterior, es de otro día.
  // Si no venía de antes (por ejemplo, lo cargó alguien porque al chofer le falló la app), cuenta para el chofer.
  if (ajeno(hNe.quien, chofer)) {
    const previo = hist.slice(0, -1).reverse().find((h) => h.fecha && !deLaJornada(h.fecha, fecha));
    if (previo) {
      return { hNe, fotos, cumple: 'anterior', motivo: `no entregado del ${String(previo.fecha).slice(0, 5)}: se lo volvieron a asignar (lo marcó ${limpio(hNe.quien)})`, obs: [] };
    }
  }
  return { hNe, fotos, ...clasificar(f, `${fecha.slice(8, 10)}/${fecha.slice(5, 7)}`, chofer) };
}
// ── Acceso a Lightdata (se reemplaza por uno falso en las pruebas) ──
export function fuenteLightdata(env) {
  let cookie = null;
  async function post(ruta, datos) {
    const r = await fetch(BASE + ruta, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'Cookie': cookie, 'X-Requested-With': 'XMLHttpRequest' },
      body: new URLSearchParams(datos).toString(),
    });
    const txt = await r.text();
    if (r.status !== 200 || !txt) return null;
    try { return JSON.parse(txt); } catch { return null; }
  }
  async function pedir(ruta, datos) {
    if (!cookie) cookie = await cookieLightdata(env, false);
    let r = await post(ruta, datos);
    if (!r || r.estadoLogin === false) {   // sesión vencida: se entra de nuevo una vez
      cookie = await cookieLightdata(env, true);
      r = await post(ruta, datos);
    }
    if (!r) throw new Error('Lightdata no contestó');
    return r;
  }
  return {
    enMano: (fecha) => pedir(RUTA_EN_MANO, { operador: 'getData', fecha, empresa: String(EMPRESA), num: '1' }),
    nombres: async () => {
      const r = await pedir(RUTA_RUTEATE, { operador: 'contarAsignaciones', chofer: '0' });
      return Object.fromEntries(Object.values(r.dataNueva || {}).map((d) => [String(d.didChofer), limpio(d.nombre)]));
    },
    ruta: (cid) => pedir(RUTA_RUTEATE, { operador: 'getOrdenesEnvioOperador', cadete: String(cid) }),
    ficha: (did) => pedir(RUTA_FICHA, { operador: 'get', did: String(did) }),
    // Envíos asignados en una fecha (dd/mm/aaaa), de a una página: [{ cid, zona }] y cuántas páginas hay
    asignados: async (fecha, pagina) => {
      const filtros = {
        asignado: '2', nombrecliente: '', nombre: '', cp: '', estado: TODOS_LOS_ESTADOS, logisticaInversa: '2',
        fecha_desde: fecha, fecha_hasta: fecha, zonasdeentrega: '', origen: '', cadete: '', idml: '', tracking_number: '',
        tipo_fecha: '3', domicilio: '0', obs: '2',
      };
      const datos = [['cantxpagina', String(ZONAS_POR_PAGINA)], ['pagina', String(pagina)], ['excel', '0'],
        ...Object.entries(filtros).map(([k, v]) => [`filtros[${k}]`, v]), ['elim', '0']];
      const r = await pedir(RUTA_LISTADO, datos);
      const filas = Array.isArray(r.rows) ? r.rows : Object.values(r.rows || {});
      return { filas: filas.map((f) => ({ cid: String(f.didcadete || ''), zona: f.zona })), paginas: Number(r.totalPaginas) || 1 };
    },
    pausa: () => new Promise((r) => setTimeout(r, PAUSA_MS)),
  };
}

// ── EL LECTOR ──
// Devuelve { leyo, motivo }. `fuente` es el acceso a Lightdata.
// fichas: false = solo En mano RUT (lectura a pedido, que tiene que terminar rápido); los no
// entregados nuevos quedan anotados y se buscan en la próxima lectura programada.
export async function leerTorre(db, fuente, ahora = Date.now(), { fichas = true } = {}) {
  const h = horaAR(ahora);
  if (h >= 3 && h < 8) return { leyo: false, motivo: 'fuera de horario' };
  const fecha = jornada(ahora);
  const dia = await db.prepare('SELECT * FROM torre_dia WHERE fecha = ?').bind(fecha).first();
  if (dia && dia.cortado) return { leyo: false, motivo: 'no queda nadie en la calle' };
  if (dia && ahora - dia.intento < MIN_ENTRE_LECTURAS_MS) return { leyo: false, motivo: 'todavía no pasaron 5 minutos' };
  // Se anota el intento antes de leer: si dos corridas se pisan, la segunda no lee
  await db.prepare('INSERT INTO torre_dia (fecha, intento) VALUES (?, ?) ON CONFLICT(fecha) DO UPDATE SET intento = excluded.intento')
    .bind(fecha, ahora).run();

  const antes = dia || { choferes: '{}', nombres: '{}', revisados: '[]', pendientes: '[]', desde: 0, ultima: 0, vacias: 0 };
  let r, segundos;
  try {
    const t0 = Date.now();
    r = await fuente.enMano(fechaPanel(fecha));
    segundos = Math.round((Date.now() - t0) / 100) / 10;
    if (!r || r.estado === false) throw new Error('Lightdata pidió esperar (exceso de solicitudes)');
  } catch (e) {
    await db.prepare('UPDATE torre_dia SET mensaje = ? WHERE fecha = ?').bind('Lectura fallida: ' + texto(e.message, 150) + '. Se reintenta en 5 minutos.', fecha).run();
    return { leyo: false, motivo: 'falló: ' + e.message };
  }

  // Nombres: de Ruteate, solo si aparece un chofer que no conocemos
  let nombres = json(antes.nombres, {});
  const ids = Object.keys(r.dataChofer || {}).filter((c) => c !== '0');
  if (ids.some((c) => !nombres[c])) {
    try { nombres = { ...nombres, ...(await fuente.nombres()) }; } catch { /* sin nombres nuevos: se muestra el número */ }
  }

  const ant = json(antes.choferes, {});
  // De madrugada Lightdata vacía En mano RUT (todos en 0): no se pisan los números del día
  const sumaAsig = (lista) => lista.reduce((t, c) => t + (Number(c.asig) || 0), 0);
  const asigAhora = ids.filter((cid) => !noEsChofer(nombres[cid] || '')).reduce((t, cid) => t + num(r.dataChofer[cid] || {}, '50'), 0);
  if (asigAhora === 0 && sumaAsig(Object.values(ant)) > 0) {
    await db.prepare('UPDATE torre_dia SET cortado = 1, mensaje = ? WHERE fecha = ?')
      .bind('Lightdata ya cerró el día: quedan los números de la última lectura buena.', fecha).run();
    return { leyo: false, motivo: 'Lightdata ya cerró el día' };
  }
  // Filtro de saltos: si de una lectura a la otra desaparece más de la mitad de los paquetes asignados, se
  // espera a la próxima. Si se repite, era cierto (por ejemplo, desasignaron una tanda) y se toma.
  const filtro = json(antes.filtro, {});
  if (filtro.total > 50 && asigAhora < filtro.total / 2 && !filtro.raro) {
    await db.prepare('UPDATE torre_dia SET filtro = ?, mensaje = ? WHERE fecha = ?')
      .bind(JSON.stringify({ ...filtro, raro: 1 }), `Lectura rara: Lightdata pasó de ${filtro.total} a ${asigAhora} paquetes asignados de golpe. Se espera la próxima lectura para confirmarlo.`, fecha).run();
    return { leyo: false, motivo: 'lectura rara: se espera la próxima' };
  }

  // Memoria por paquete: qué paquetes entraron y salieron de cada chofer (ver torre_paquetes.js)
  const mapaAntes = json(antes.paquetes, {});
  const ahoraDids = dids(r.dataEnvios);
  let viejosSet = null;
  if (ahoraDids.size >= asigAhora * 0.9 && [...ahoraDids].some((d) => !mapaAntes[d])) {
    // Paquetes nuevos: ¿estuvieron en la calle otro día? (el último día con reparto, y los no entregados de la semana)
    const [pd, pn] = await db.batch([
      db.prepare('SELECT paquetes FROM torre_dia WHERE fecha < ? AND ultima > 0 ORDER BY fecha DESC LIMIT 1').bind(fecha),
      db.prepare('SELECT DISTINCT did FROM torre_ne WHERE fecha < ? AND fecha >= ?').bind(fecha, jornada(ahora - 8 * 86400000)),
    ]);
    viejosSet = new Set([...Object.keys(json(pd.results[0] && pd.results[0].paquetes, {})), ...pn.results.map((x) => String(x.did))]);
  }
  // Si la lista de paquetes vino vacía o incompleta (no coincide con los asignados), no se usa: queda la memoria como estaba
  const listaOk = ahoraDids.size > 0 && ahoraDids.size >= asigAhora * 0.9;
  const seg = listaOk ? seguirPaquetes(mapaAntes, r.dataEnvios, ahora, (d) => !!viejosSet && viejosSet.has(d))
    : { mapa: mapaAntes, mov: {}, viejos: {}, hayMemoria: false };
  // Para los que aparecen por primera vez hoy: cómo terminaron el último día con reparto
  let previo = {};
  if (ids.some((cid) => !ant[cid] || !ant[cid].salidas)) {
    const p = await db.prepare('SELECT choferes FROM torre_dia WHERE fecha < ? AND ultima > 0 ORDER BY fecha DESC LIMIT 1').bind(fecha).first();
    previo = json(p && p.choferes, {});
  }
  const primeraLectura = !antes.desde || ahora - antes.desde < 10 * 60000;
  const choferes = {};
  const eventos = [];
  const enLectura = new Set();   // los que vinieron en esta lectura (los demás quedan como estaban)
  for (const cid of ids) {
    const d = r.dataChofer[cid] || {};
    const nombre = nombres[cid] || 'Chofer ' + cid;
    if (noEsChofer(nombre)) continue;
    // Un chofer que Lightdata ya vació (0 asignados) queda con sus últimos números
    if (num(d, '50') === 0 && ant[cid] && ant[cid].asig > 0) { choferes[cid] = ant[cid]; continue; }
    const c = {
      nombre, tipo: tipoDe(nombre),
      asig: num(d, '50'), camino: enCaminoDe(d), planta: enPlantaDe(d), ent: num(d, '103'), ne: num(d, '102'), pend: num(d, '93'),
      est: estadosDe(d),
      inicio: limpio(d['19']), fin: limpio(d['20']), ordenada: limpio(d['51']),
      gps: d['98'] == null ? null : num(d, '98'),
      vel: d['99'] == null ? null : Math.round(num(d, '99') * 10) / 10,
      envios: ((r.dataEnvios || {})[cid] || []).length,
    };
    const a = ant[cid];
    if (!c.asig && !a) continue;
    const mv = seg.mov[cid];
    // Lo que cambió: lo que vino o se fue con paquetes que le pasaron o le sacaron, y lo que hizo él (t)
    const { imp, t } = a ? repartir(a, c, mv) : { imp: {}, t: {} };
    // Filtro de saltos: los entregados no vuelven para atrás. Si bajan sin que le saquen paquetes, se
    // dejan los números de antes y se espera a la próxima lectura; si se repite, se toma.
    if (a && t.ent < 0 && !a.raro) {
      const motivo = `Lightdata le bajó los entregados de ${a.ent} a ${c.ent}`;
      choferes[cid] = { ...a, raro: { en: ahora, motivo } };
      enLectura.add(cid);
      eventos.push([cid, nombre, 'raro', motivo + ': se espera la próxima lectura para confirmarlo']);
      continue;
    }
    if (a && a.raro && t.ent < 0) eventos.push([cid, nombre, 'raro', `se confirmó: Lightdata le bajó los entregados de ${a.ent} a ${c.ent}`]);
    c.ultimo = (a && a.ultimo) || 0;
    c.primer = (a && a.primer) || 0;
    if (a && a.dir) c.dir = a.dir;   // direcciones: se actualizan cuando se lee su ruta
    // Salidas y lo que arrastra de ayer:
    //  - deAyer: si el día anterior terminó con paquetes en camino y hoy arranca con ellos, son de ayer sin cerrar
    //  - salidas: solo cuando pone en camino paquetes de hoy después de no tener ninguno en camino.
    //    Asignarle, cerrarle o marcarle paquetes desde la oficina no es salir a repartir.
    if (a && a.salidas) {
      c.salidas = a.salidas;
      if (a.deAyer) c.deAyer = Math.min(a.deAyer, c.camino);
    } else {
      // Primera vez que se lo ve hoy (o datos de antes de que existieran las salidas)
      c.salidas = [];
      const p = previo[cid];
      if (p && p.camino > 0 && c.camino > 0) c.deAyer = Math.min(p.camino, c.camino);
      // Ya estaba en camino con paquetes de hoy cuando la torre lo vio por primera vez
      if (c.camino - (c.deAyer || 0) > 0) {
        // base: entregados + no entregados que ya tenía al salir (para medir el ritmo de esta salida)
        c.salidas.push({ en: a ? a.primer || antes.desde || ahora : ahora, base: c.ent + c.ne, baseEnt: c.ent, ...(primeraLectura || (a && !a.primer) ? { antes: 1 } : {}) });
      }
    }
    if (!c.deAyer) delete c.deAyer;
    // Lo que le pasaron ya cargado: no entregados de otro día (reasignados) y en camino de otro chofer.
    // No es trabajo suyo de hoy: no cuenta como no entregado suyo ni como salida.
    if (a) {
      c.neTraido = Math.max(0, Math.min(c.ne, (a.neTraido || 0) + imp.ne - Math.max(0, -t.ne)));
      c.caminoTraido = Math.max(0, Math.min(c.camino, (a.caminoTraido || 0) + imp.camino));
    } else if (seg.viejos[cid]) {
      // Primera vez que se lo ve: los no entregados que tiene de paquetes que ya estuvieron en la calle otro día
      c.neTraido = Math.min(c.ne, Math.max(0, seg.viejos[cid] - (c.deAyer || 0)));
    }
    if (!c.neTraido) delete c.neTraido;
    if (!c.caminoTraido) delete c.caminoTraido;
    if (seg.viejos[cid]) c.viejos = seg.viejos[cid];
    if (a) {
      if (t.ent || t.ne || t.camino) c.ultimo = ahora;
      // Trabajó: entregó o marcó un no entregado de lo que tenía en camino. Si no tenía nada en camino, o sube
      // el no entregado sin bajar el en camino, es algo hecho desde la oficina (asignar, cerrar): no es trabajar.
      // Lo que entra o sale con paquetes que le pasan o le sacan tampoco (t ya lo descuenta).
      const trabajo = (a.camino || 0) > 0 && (t.ent > 0 || (t.ne > 0 && t.camino < 0));
      if (!c.primer && trabajo) c.primer = ahora;
      if (t.ent > 0) eventos.push([cid, nombre, 'ent', `entregó ${t.ent}`]);
      if (t.ne > 0) eventos.push([cid, nombre, 'ne', t.ne === 1 ? '1 no entregado' : `${t.ne} no entregados`]);
      const salieron = Math.min(-t.planta, t.camino);
      if (a.planta != null && salieron > 0) eventos.push([cid, nombre, 'ini', `puso ${salieron} ${salieron === 1 ? 'paquete' : 'paquetes'} en camino`]);
      // Paquetes que le pasan o le sacan mientras reparte: queda en la actividad (a la mañana, al cargar, no)
      if (mv && (mv.mas || mv.menos) && (c.salidas.length || a.salidaProv)) eventos.push([cid, nombre, 'asig', textoMovimiento(mv, nombres)]);
      const hoyEnCamino = (x) => (x.camino || 0) - (x.deAyer || 0) - (x.caminoTraido || 0);
      if (a.salidaProv) {
        // Salida en espera desde la lectura anterior: si sigue con paquetes de hoy en camino, se confirma.
        // Si no (Lightdata los puso y los sacó de en camino), no fue una salida.
        if (hoyEnCamino(c) > 0) {
          const { puso, ...s } = a.salidaProv;
          c.salidas = [...c.salidas, s].slice(-5);
          if (!puso) eventos.push([cid, nombre, 'ini', `salió a repartir a las ${hhmm(s.en)} (${c.camino} en camino)`]);
        }
      } else if (hoyEnCamino(a) <= 0 && hoyEnCamino(c) > 0) {
        // Puso en camino paquetes de hoy: la salida se confirma en la próxima lectura (filtro de saltos).
        // baseEnt: entregados que ya tenía al salir (las visitas de la salida se cuentan con eso y con los no entregados de hoy)
        c.salidaProv = { en: ahora, base: (a.ent || 0) + (a.ne || 0), baseEnt: a.ent || 0, ...(a.planta != null && salieron > 0 ? { puso: 1 } : {}) };
      }
      // Primera entrega (o no entregado) de la salida: desde ahí se mide su ritmo (no cuenta el viaje a la zona)
      if (trabajo && c.salidaProv && !c.salidaProv.prim) c.salidaProv = { ...c.salidaProv, prim: ahora };
      const ult = c.salidas[c.salidas.length - 1];
      if (trabajo && !c.salidaProv && ult && !ult.prim) c.salidas = [...c.salidas.slice(0, -1), { ...ult, prim: ahora }];
    }
    choferes[cid] = c;
    enLectura.add(cid);
  }
  // Los que ya no aparecen en En mano RUT siguen en el día con sus últimos números
  for (const [cid, a] of Object.entries(ant)) if (!choferes[cid] && !noEsChofer(a.nombre)) choferes[cid] = a;

  const lista = Object.values(choferes);
  const actuales = [...enLectura].map((cid) => choferes[cid]);
  const enCalle = actuales.some((c) => c.camino > 0);
  const huboCalle = enCalle || !!antes.hubo_calle;
  const huboReparto = actuales.some((c) => c.ent + c.ne > 0);
  const vacias = enCalle ? 0 : (antes.vacias || 0) + 1;
  // Se corta solo si hoy ya hubo gente en la calle (a las 8 puede haber restos del día anterior)
  const cortado = !enCalle && huboCalle && huboReparto && vacias >= 2 ? 1 : 0;

  // Quién sigue a cada chofer en este momento: queda guardado en el día para su resumen
  const { results: asig } = await db.prepare('SELECT cid, usuario FROM torre_asignaciones').all();
  const asignaciones = Object.fromEntries(asig.filter((a) => choferes[a.cid]).map((a) => [a.cid, a.usuario]));
  await db.batch([
    db.prepare(`UPDATE torre_dia SET choferes = ?, nombres = ?, asignaciones = ?, desde = ?, ultima = ?, segundos = ?, vacias = ?, cortado = ?, hubo_calle = ?, mensaje = ?,
                paquetes = ?, filtro = ? WHERE fecha = ?`)
      .bind(JSON.stringify(choferes), JSON.stringify(nombres), JSON.stringify(asignaciones), antes.desde || ahora, ahora, segundos, vacias, cortado, huboCalle ? 1 : 0,
        cortado ? 'No queda nadie en la calle: la torre dejó de leer por hoy.' : '', JSON.stringify(seg.mapa), JSON.stringify({ total: asigAhora }), fecha),
    ...eventos.map(([cid, nombre, tipo, txt]) =>
      db.prepare('INSERT INTO torre_eventos (fecha, cuando, cid, nombre, tipo, texto) VALUES (?, ?, ?, ?, ?, ?)').bind(fecha, ahora, cid, nombre, tipo, txt)),
  ]);

  // ── No entregados: qué envío fue y su ficha ──
  if (!fichas) {
    const subio = Object.keys(choferes).filter((cid) => ant[cid] && choferes[cid].ne > ant[cid].ne);
    const pend = [...new Set([...json(antes.pendientes, []), ...subio])];
    await db.prepare('UPDATE torre_dia SET pendientes = ? WHERE fecha = ?').bind(JSON.stringify(pend), fecha).run();
    return { leyo: true, choferes: lista.length, eventos: eventos.length };
  }
  let fichasUsadas = 0, leidas = {};
  try {
    ({ fichas: fichasUsadas, leidas } = await buscarNoEntregados(db, fuente, { fecha, ahora, ant, choferes, antes, mapa: seg.mapa }));
  } catch (e) {
    await db.prepare('UPDATE torre_dia SET mensaje = ? WHERE fecha = ?').bind('No se pudieron traer fichas de no entregados: ' + texto(e.message, 120), fecha).run();
  }
  try {
    await actualizarDirecciones(db, fuente, { fecha, ahora, choferes, leidas, mapa: seg.mapa });
  } catch (e) {
    console.error('Torre de control: direcciones', e);
  }
  try {
    await avanzarZonas(db, fuente, { fecha, ahora, choferes, antes });
  } catch (e) {
    console.error('Torre de control: zonas', e);
  }
  return { leyo: true, choferes: lista.length, eventos: eventos.length, fichas: fichasUsadas };
}

// Zona de cada chofer: la que más envíos tiene entre los asignados del día. Se lee el listado de
// Lightdata de a una página por corrida; arranca cuando hay choferes con paquetes y se repite solo
// si aparece alguno sin zona (como mucho cada 1 hora).
async function avanzarZonas(db, fuente, { fecha, ahora, choferes, antes }) {
  if (!fuente.asignados) return;
  const zonas = json(antes.zonas, {});
  let job = json(antes.zonas_job, null);
  if (!job) {
    const conPaquetes = Object.keys(choferes).filter((cid) => choferes[cid].asig > 0);
    if (!conPaquetes.length) return;
    const faltan = conPaquetes.some((cid) => !zonas[cid]);
    if (antes.zonas_en && (!faltan || ahora - antes.zonas_en < ZONAS_REPETIR_MS)) return;
    job = { pagina: 1, cuentas: {} };
  }
  await fuente.pausa();
  const r = await fuente.asignados(`${fecha.slice(8, 10)}/${fecha.slice(5, 7)}/${fecha.slice(0, 4)}`, job.pagina);
  for (const f of r.filas) {
    const z = zonaLimpia(f.zona).zona;
    if (!f.cid || !z) continue;
    const c = job.cuentas[f.cid] || (job.cuentas[f.cid] = {});
    c[z] = (c[z] || 0) + 1;
  }
  if (job.pagina < Math.min(r.paginas, ZONAS_MAX_PAGINAS)) {
    job.pagina++;
    await db.prepare('UPDATE torre_dia SET zonas_job = ? WHERE fecha = ?').bind(JSON.stringify(job), fecha).run();
    return;
  }
  for (const [cid, envios] of Object.entries(job.cuentas)) {
    const zona = Object.entries(envios).sort((a, b) => b[1] - a[1])[0][0];
    zonas[cid] = { ...zonaLimpia(zona), envios };
  }
  await db.prepare("UPDATE torre_dia SET zonas = ?, zonas_job = '', zonas_en = ? WHERE fecha = ?").bind(JSON.stringify(zonas), ahora, fecha).run();
}

async function buscarNoEntregados(db, fuente, { fecha, ahora, ant, choferes, antes, mapa = {} }) {
  const subio = Object.keys(choferes).filter((cid) => ant[cid] && choferes[cid].ne > ant[cid].ne);
  const revisados = new Set(json(antes.revisados, []));
  const previos = json(antes.pendientes, []).filter((cid) => choferes[cid]);
  const urgentes = [...new Set([...previos, ...subio])];
  const repaso = Object.keys(choferes).filter((cid) => choferes[cid].ne > 0 && !revisados.has(cid) && !urgentes.includes(cid)).slice(0, REPASO);
  const aMirar = [...urgentes, ...repaso].slice(0, MAX_RUTAS);
  const pendientes = new Set(urgentes.slice(MAX_RUTAS));
  if (!aMirar.length) return { fichas: 0, leidas: {} };

  const { results } = await db.prepare('SELECT did, cid, cumple FROM torre_ne WHERE fecha = ?').bind(fecha).all();
  const conocidos = new Set(results.map((x) => String(x.did)));
  // De otro día ya anotados por chofer: los que le pasaron ya no entregados (neTraido) y todavía no están anotados
  // se anotan como de otro día sin pedir la ficha (se repasa igual al cerrar el día)
  const anteriores = {};
  for (const x of results) if (x.cumple === 'anterior') anteriores[x.cid] = (anteriores[x.cid] || 0) + 1;
  const ddmm = `${fecha.slice(8, 10)}/${fecha.slice(5, 7)}`;
  const desdeHora = antes.ultima ? hhmm(antes.ultima) : '';
  const filas = [];
  let fichas = 0;
  const leidas = {};
  for (const cid of aMirar) {
    await fuente.pausa();
    const ruta = await fuente.ruta(cid);
    leidas[cid] = ruta;
    let quedaron = false;
    for (const [did, e] of Object.entries((ruta && ruta.dataEnvios) || {})) {
      const estado = ESTADOS_NE[Number(e.estado_envio)];
      if (!estado || conocidos.has(String(did))) continue;
      const dir = limpio(e.direccion) || limpio(`${e.calle || ''} ${e.numeracion || ''}`);
      const origen = mapa[String(did)] ? mapa[String(did)][1] : 'h';
      if (origen === 'a' && (choferes[cid].neTraido || 0) > (anteriores[cid] || 0)) {
        anteriores[cid] = (anteriores[cid] || 0) + 1;
        conocidos.add(String(did));
        filas.push(db.prepare(`INSERT OR IGNORE INTO torre_ne (fecha, did, cid, chofer, estado, direccion, localidad, cliente, hora, quien, lat, lon, obs, fotos, cumple, motivo, nuevo, detectado)
                               VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', '', '', '', '[]', '[]', 'anterior', ?, 0, ?)`)
          .bind(fecha, String(did), cid, choferes[cid].nombre, estado, dir, limpio(e.localidad), limpio(e.cliente), 'vino de otro día: se lo asignaron ya no entregado', ahora));
        continue;
      }
      if (fichas >= MAX_FICHAS) { quedaron = true; break; }
      await fuente.pausa();
      const f = (await fuente.ficha(did)) || {};
      fichas++;
      conocidos.add(String(did));
      // Si se lo pasaron hoy desde otro chofer y el no entregado lo marcó ese chofer, es de él
      const antCid = origen !== 'h' && origen !== 'a' && choferes[origen] ? origen : null;
      const ultNe = ((f.historial || []).filter((x) => ESTADOS_NE[Number(x.estado)]).slice(-1)[0]) || {};
      const deQuien = antCid && norm(ultNe.quien) === norm(choferes[antCid].nombre) ? antCid : cid;
      const chofer = choferes[deQuien].nombre;
      const cl = datosFicha(f, String(did), fecha, chofer);
      const hNe = cl.hNe;
      const hora = String(hNe.fecha || '').slice(-5);
      filas.push(db.prepare(`INSERT OR IGNORE INTO torre_ne (fecha, did, cid, chofer, estado, direccion, localidad, cliente, hora, quien, lat, lon, obs, fotos, cumple, motivo, nuevo, detectado)
                             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(fecha, String(did), deQuien, chofer, estado, dir, limpio(e.localidad), limpio(e.cliente), hora, limpio(hNe.quien),
          String(hNe.ilat || ''), String(hNe.ilong || ''), JSON.stringify(cl.obs), JSON.stringify(cl.fotos),
          cl.cumple, cl.motivo, !NE_NO_SUYOS.includes(cl.cumple) && subio.includes(cid) && !!desdeHora && hora >= desdeHora ? 1 : 0, ahora));
    }
    if (quedaron) pendientes.add(cid); else revisados.add(cid);
  }
  filas.push(db.prepare('UPDATE torre_dia SET revisados = ?, pendientes = ? WHERE fecha = ?')
    .bind(JSON.stringify([...revisados]), JSON.stringify([...pendientes]), fecha));
  await db.batch(filas);
  return { fichas, leidas };
}

// ── Direcciones que le faltan a cada chofer ──
// En mano RUT cuenta paquetes; varios pueden ir a la misma dirección. La ruta del chofer (Ruteate)
// trae cada envío con su dirección y estado. Se aprovechan las rutas que ya se leyeron para los no
// entregados y se completa hasta MAX_RUTAS por lectura con los que hace más que no se miran
// (cada chofer, más o menos cada 30-40 minutos).
const DIR_CADA_MS = 30 * 60000;
export function contarDirecciones(ruta, ahora) {
  const todas = new Set(), faltan = new Set();
  let paqFaltan = 0;
  for (const e of Object.values((ruta && ruta.dataEnvios) || {})) {
    const dir = norm(direccionCompleta(limpio(e.direccion) || limpio(`${e.calle || ''} ${e.numeracion || ''}`), e.localidad));
    if (!dir) continue;
    todas.add(dir);
    if (PENDIENTES_RUTA.has(Number(e.estado_envio))) { faltan.add(dir); paqFaltan++; }
  }
  return { total: todas.size, faltan: faltan.size, paq: paqFaltan, en: ahora };
}
async function actualizarDirecciones(db, fuente, { fecha, ahora, choferes, leidas, mapa = {} }) {
  const rutas = { ...leidas };
  const libres = MAX_RUTAS - Object.keys(leidas).length;
  const toca = Object.entries(choferes)
    .filter(([cid, c]) => !leidas[cid] && c.camino + (c.planta || 0) > 0 && (!c.dir || ahora - c.dir.en >= DIR_CADA_MS))
    .sort((a, b) => ((a[1].dir && a[1].dir.en) || 0) - ((b[1].dir && b[1].dir.en) || 0))
    .slice(0, Math.max(0, libres));
  for (const [cid] of toca) {
    await fuente.pausa();
    rutas[cid] = await fuente.ruta(cid);
  }
  for (const [cid, ruta] of Object.entries(rutas)) if (choferes[cid] && ruta) choferes[cid].dir = contarDirecciones(ruta, ahora);
  const leyo = Object.keys(rutas).length > 0;
  const st = await cotejarNoEntregados(db, fecha, rutas, choferes, mapa);
  if (!leyo && !st.length) return;
  await db.batch([
    ...(leyo ? [db.prepare('UPDATE torre_dia SET choferes = ? WHERE fecha = ?').bind(JSON.stringify(choferes), fecha)] : []),
    ...st,
  ]);
}

// Con la ruta del chofer, cómo siguen sus no entregados: si figura entregado, lo entregó él (2da visita).
// Si se lo pasaron a otro chofer, la memoria por paquete dice a quién: se anota que lo tiene ese chofer y,
// cuando se lee la ruta de ese chofer, si lo entregó. Si nadie lo tiene, se mira la ficha al cerrar el día.
async function cotejarNoEntregados(db, fecha, rutas, choferes, mapa = {}) {
  const cids = Object.keys(rutas).filter((cid) => rutas[cid]);
  if (!cids.length && !Object.keys(mapa).length) return [];
  // También los de otro día que le reasignaron: si los entrega en la 2da visita, queda anotado quién
  const { results } = await db.prepare(`SELECT did, cid, final, final_quien, cumple FROM torre_ne WHERE fecha = ? AND cumple != 'releer'
                                        AND final IN ('', 'otro')`).bind(fecha).all();
  const st = [];
  const nombre = (cid) => (choferes[cid] ? choferes[cid].nombre : '');
  for (const n of results) {
    const lo = mapa[n.did];
    const tiene = lo ? lo[0] : n.cid;   // quién lo tiene ahora ('' nadie)
    const e = tiene && rutas[tiene] ? (rutas[tiene].dataEnvios || {})[n.did] : null;
    if (e && ENTREGADOS.has(Number(e.estado_envio))) {
      st.push(db.prepare("UPDATE torre_ne SET final = 'entregado', final_quien = ? WHERE fecha = ? AND did = ?").bind(nombre(tiene), fecha, n.did));
    } else if (tiene && tiene !== n.cid && choferes[tiene]) {
      if (n.final !== 'otro' || n.final_quien !== nombre(tiene)) {
        st.push(db.prepare("UPDATE torre_ne SET final = 'otro', final_quien = ? WHERE fecha = ? AND did = ?").bind(nombre(tiene), fecha, n.did));
      }
    } else if (rutas[n.cid] && !(rutas[n.cid].dataEnvios || {})[n.did] && n.final === '' && n.cumple !== 'anterior') {
      // Ya no está en su ruta y no se sabe quién lo tiene: se ve con la ficha al cerrar el día
      st.push(db.prepare("UPDATE torre_ne SET final = 'mirar' WHERE fecha = ? AND did = ?").bind(fecha, n.did));
    }
  }
  return st;
}

// ── CIERRE DEL DÍA ──
// Cuando ya no queda nadie en la calle (o pasó la jornada), se vuelve a mirar la ficha de los no
// entregados que figuraban incompletos: el chofer a veces sube la foto o la observación después.
// Usa las fichas que le dejó libres la lectura de hoy (entre las dos, nunca más de 12 cada 5 minutos).
// Cuando no queda ninguno por mirar, el día queda cerrado: esos son los números para liquidar.
const CIERRE_DIAS = 7;   // días hacia atrás que todavía se cierran

// Vuelve a mirar una ficha y guarda lo nuevo (revisado: marca de tiempo del cierre, o 0 si no es el cierre)
async function releerFicha(db, fuente, n, revisado) {
  const f = await fuente.ficha(n.did);
  if (!f) return null;   // Lightdata no contestó: sigue en la próxima
  // Ficha sin historial (rara): no se toca lo que había, solo se marca como mirada
  if (!(f.historial || []).length) {
    return db.prepare("UPDATE torre_ne SET revisado = ?, final = CASE WHEN final = 'mirar' THEN 'otro' ELSE final END, cumple = CASE WHEN cumple = 'releer' THEN 'no' ELSE cumple END WHERE fecha = ? AND did = ?")
      .bind(revisado, n.fecha, n.did);
  }
  const cl = datosFicha(f, n.did, n.fecha, n.chofer);
  const hora = cl.cumple === 'anterior' ? n.hora : String(cl.hNe.fecha || '').slice(-5) || n.hora;
  // Cómo terminó: entregado (por él o por otro), o si ya no estaba en su ruta, que lo tiene otro
  const fin = finalDe(f) || { final: n.final === 'mirar' || n.final === 'otro' ? 'otro' : '', quien: '', hora: '' };
  return db.prepare('UPDATE torre_ne SET obs = ?, fotos = ?, cumple = ?, motivo = ?, hora = ?, revisado = ?, final = ?, final_quien = ?, final_hora = ? WHERE fecha = ? AND did = ?')
    .bind(JSON.stringify(cl.obs.length ? cl.obs : json(n.obs, [])), JSON.stringify(cl.fotos.length ? cl.fotos : json(n.fotos, [])),
      cl.cumple, cl.motivo, hora, revisado, fin.final, fin.quien, fin.hora, n.fecha, n.did);
}

export async function cierreTorre(db, fuente, ahora = Date.now(), libres = MAX_FICHAS) {
  const h = horaAR(ahora);
  if (h >= 3 && h < 8) return { cerro: false, motivo: 'fuera de horario' };
  // Primero, los marcados para volver a mirar (por ejemplo, los tomados antes de separar los de otro día)
  if (libres > 0) {
    const { results: rel } = await db.prepare("SELECT fecha, did, chofer, hora, obs, fotos, final FROM torre_ne WHERE cumple = 'releer' OR final = 'mirar' ORDER BY fecha DESC, detectado LIMIT ?")
      .bind(libres).all();
    if (rel.length) {
      const filas = [];
      try {
        for (const n of rel) { await fuente.pausa(); const u = await releerFicha(db, fuente, n, 0); if (!u) break; filas.push(u); }
      } catch (e) { console.error('Torre de control: releer', e); }
      if (filas.length) await db.batch(filas);
      return { cerro: false, motivo: 'releyendo', releidos: filas.length };
    }
  }
  const hoy = jornada(ahora);
  const desde = jornada(ahora - CIERRE_DIAS * 86400000);
  const dia = await db.prepare(`SELECT fecha, cierre_intento FROM torre_dia WHERE cierre != 'cerrado' AND ultima > 0 AND fecha >= ?
                                AND (cortado = 1 OR fecha < ?) ORDER BY fecha LIMIT 1`).bind(desde, hoy).first();
  if (!dia) return { cerro: false, motivo: 'no hay días para cerrar' };
  if (ahora - dia.cierre_intento < MIN_ENTRE_LECTURAS_MS) return { cerro: false, motivo: 'todavía no pasaron 5 minutos' };
  const fecha = dia.fecha;
  await db.prepare("UPDATE torre_dia SET cierre = 'revisando', cierre_intento = ? WHERE fecha = ?").bind(ahora, fecha).run();
  // Todos los del día: incompletos (por si los completó), de otro día (por si lo volvió a visitar) y cómo
  // terminó cada uno (si después lo entregó él u otro chofer, ya no cuenta como no entregado)
  const { results: pend } = await db.prepare(`SELECT fecha, did, chofer, hora, obs, fotos, final FROM torre_ne WHERE fecha = ? AND revisado = 0
                                              ORDER BY (cumple = 'si'), detectado LIMIT ?`).bind(fecha, Math.max(0, libres)).all();
  const filas = [];
  try {
    for (const n of pend) {
      await fuente.pausa();
      const u = await releerFicha(db, fuente, n, ahora);
      if (!u) break;
      filas.push(u);
    }
  } catch (e) {
    console.error('Torre de control: cierre', e);
  }
  if (filas.length) await db.batch(filas);
  const quedan = await db.prepare('SELECT count(*) n FROM torre_ne WHERE fecha = ? AND revisado = 0').bind(fecha).first();
  if (!quedan.n) {
    await db.prepare("UPDATE torre_dia SET cierre = 'cerrado', cierre_en = ? WHERE fecha = ?").bind(ahora, fecha).run();
    return { cerro: true, fecha, revisados: filas.length };
  }
  return { cerro: false, fecha, revisados: filas.length, quedan: quedan.n };
}

// ── ACCIONES DEL PORTAL ──
const EN_LINEA_MS = 3 * 60000;

// Las personas con la torre (los usuarios "pc-…" son máquinas, como la PC que manda los reportes)
async function equipoTorre(db) {
  const { results } = await db.prepare(
    "SELECT u.usuario, u.nombre, v.cuando FROM usuarios u LEFT JOIN torre_vistos v ON v.usuario = lower(u.usuario) WHERE u.torre = 1 AND u.team IN ('planet', 'secciones') AND lower(u.usuario) NOT LIKE 'pc-%' ORDER BY u.nombre"
  ).all();
  const ahora = Date.now();
  return results.map((u) => ({ usuario: String(u.usuario).toLowerCase(), nombre: u.nombre, conectado: !!u.cuando && ahora - u.cuando < EN_LINEA_MS }));
}

function estadoLector(dia, ahora) {
  const h = horaAR(ahora);
  if (h >= 3 && h < 8 && (!dia || !dia.ultima)) return 'La torre empieza a leer a las 8.';
  if (!dia || !dia.ultima) return dia && dia.mensaje ? dia.mensaje : 'Todavía no hubo lecturas hoy.';
  return dia.mensaje || '';
}

// En mano RUT cuenta como no entregados también los paquetes de otro día que volvieron a la ruta
// (siguen en ese estado hasta que el chofer los visita). Los no entregados de hoy: los que se
// identificaron con su ficha, o lo de Lightdata menos los de otro día ya identificados.
// lineas: filas de torre_ne del día (con los de otro día).
export function neCorregidos(c, cid, lineas) {
  const del = lineas.filter((x) => x.cid === cid);
  const otros = del.filter((x) => NE_NO_SUYOS.includes(x.cumple)).length;
  // Los que después se entregaron (él en 2da visita, u otro chofer) ya no cuentan como no entregados suyos
  const hoy = del.filter((x) => !NE_NO_SUYOS.includes(x.cumple) && x.final !== 'entregado').length;
  // neTraido: los que le pasaron ya no entregados (memoria por paquete); se sabe al instante, sin esperar las fichas
  return { ne: Math.max(hoy, (Number(c.ne) || 0) - Math.max(otros, Number(c.neTraido) || 0)), neLightdata: Number(c.ne) || 0 };
}

export async function datosTorre(db, me, p) {
  const ahora = Date.now();
  const hoy = jornada(ahora);
  const fecha = /^\d{4}-\d{2}-\d{2}$/.test(String(p.fecha || '')) ? String(p.fecha) : hoy;
  const yo = String(me.usuario).toLowerCase();
  const [dia, ev, ne, asig, ale, , dias, reps, novs, turnos] = await db.batch([
    // Sin la memoria por paquete (es grande y la pantalla no la usa)
    db.prepare('SELECT choferes, zonas, asignaciones, ultima, desde, segundos, cortado, mensaje, cierre, cierre_en FROM torre_dia WHERE fecha = ?').bind(fecha),
    db.prepare('SELECT * FROM (SELECT cuando, cid, nombre, tipo, texto, id FROM torre_eventos WHERE fecha = ? ORDER BY id DESC LIMIT ?) ORDER BY id').bind(fecha, MAX_EVENTOS),
    db.prepare('SELECT * FROM torre_ne WHERE fecha = ? ORDER BY hora DESC').bind(fecha),   // con los de otro día: se separan abajo
    db.prepare('SELECT cid, usuario FROM torre_asignaciones'),
    db.prepare('SELECT * FROM torre_alertas WHERE fecha = ?').bind(fecha),
    db.prepare('INSERT INTO torre_vistos (usuario, cuando) VALUES (?, ?) ON CONFLICT(usuario) DO UPDATE SET cuando = excluded.cuando').bind(yo, ahora),
    db.prepare('SELECT fecha FROM torre_dia WHERE ultima > 0 ORDER BY fecha DESC LIMIT 60'),
    db.prepare('SELECT cid, estado, pedido_por, pedido_en, enviado_en, detalle FROM torre_reportes WHERE fecha = ?').bind(fecha),
    db.prepare('SELECT id, cid, chofer, tipo, detalle, en_camino, cargo, cargado_en, aviso_estado, aviso_en, aviso_detalle FROM torre_novedades WHERE fecha = ? ORDER BY id').bind(fecha),
    db.prepare('SELECT cid, turno FROM torre_turnos'),
  ]);
  const d = dia.results[0] || null;
  const zonas = json(d && d.zonas, {});
  const fuera = new Set(NE_NO_SUYOS);
  const neHoy = ne.results.filter((x) => !fuera.has(x.cumple));
  const choferes = Object.entries(json(d && d.choferes, {})).map(([id, c]) => ({ id, ...c, ...neCorregidos(c, id, ne.results),
    zona: (zonas[id] && zonas[id].zona) || '', region: (zonas[id] && zonas[id].region) || '' }));
  return ok({
    fecha, hoy, ahora, yo,
    dias: dias.results.map((x) => x.fecha),
    // Día cerrado: ya no queda nadie en la calle, o es un día anterior
    cerrado: !!(d && d.ultima && (d.cortado || fecha < hoy)),
    // Cierre: '' | revisando (se están volviendo a mirar los no entregados incompletos) | cerrado
    cierre: d ? d.cierre || '' : '', cierreEn: d ? d.cierre_en || 0 : 0,
    ultima: d ? d.ultima : 0, desde: d ? d.desde : 0, segundos: d ? d.segundos : 0,
    proxima: d && d.ultima && !d.cortado ? Math.max(0, d.ultima + 5 * 60000 - ahora) : null,
    mensaje: estadoLector(d, ahora),
    choferes,
    eventos: ev.results,
    ne: neHoy.map((x) => ({ ...x, obs: json(x.obs, []), fotos: json(x.fotos, []) })),
    neOtroDia: ne.results.length - neHoy.length,
    // De otro día (reasignados): aparte, con cómo terminaron (por ejemplo, entregado en 2da visita y por quién)
    neAnteriores: ne.results.filter((x) => x.cumple === 'anterior').map((x) => ({ ...x, obs: json(x.obs, []), fotos: json(x.fotos, []) })),
    // Hoy: las de ahora. Un día anterior: las que quedaron guardadas ese día.
    asignaciones: fecha === hoy ? Object.fromEntries(asig.results.map((a) => [a.cid, a.usuario])) : json(d && d.asignaciones, {}),
    alertas: Object.fromEntries(ale.results.map((a) => [a.alerta, a])),
    reportes: Object.fromEntries(reps.results.map((r) => [r.cid, r])),
    novedades: novs.results,
    turnos: Object.fromEntries(turnos.results.map((t) => [t.cid, t.turno])),   // turno fijo de cada chofer
    tiposNovedad: TIPOS_NOVEDAD,
    equipo: await equipoTorre(db),
    acciones: ACCIONES_ALERTA,
  });
}

// Turno fijo de un chofer (Mañana | Mediodía | Tarde); '' = según la hora en que sale
export const TURNOS = ['Mañana', 'Mediodía', 'Tarde'];
export async function turnoTorre(db, me, p) {
  const cid = texto(p.cid, 20), turno = String(p.turno || '');
  if (!/^\d+$/.test(cid)) return err('Falta el chofer');
  if (turno && !TURNOS.includes(turno)) return err('Turno no válido');
  if (!turno) {
    await db.prepare('DELETE FROM torre_turnos WHERE cid = ?').bind(cid).run();
    return ok();
  }
  await db.prepare(`INSERT INTO torre_turnos (cid, nombre, turno, quien, cuando) VALUES (?, ?, ?, ?, ?)
                    ON CONFLICT(cid) DO UPDATE SET nombre = excluded.nombre, turno = excluded.turno, quien = excluded.quien, cuando = excluded.cuando`)
    .bind(cid, texto(p.nombre, 120), turno, String(me.usuario).toLowerCase(), Date.now()).run();
  return ok();
}

// Tomar, soltar o pasar choferes. usuario '' = soltar.
export async function asignarTorre(db, me, p) {
  const cids = (Array.isArray(p.cids) ? p.cids : [p.cids]).map((c) => texto(c, 20)).filter((c) => /^\d+$/.test(c)).slice(0, 300);
  if (!cids.length) return err('Faltan los choferes');
  const usuario = texto(p.usuario, 100).toLowerCase();
  if (usuario && !(await equipoTorre(db)).some((u) => u.usuario === usuario)) return err('Esa persona no tiene la Torre de control');
  const ahora = Date.now();
  await db.batch(cids.map((cid) => (usuario
    ? db.prepare('INSERT INTO torre_asignaciones (cid, usuario, cuando) VALUES (?, ?, ?) ON CONFLICT(cid) DO UPDATE SET usuario = excluded.usuario, cuando = excluded.cuando').bind(cid, usuario, ahora)
    : db.prepare('DELETE FROM torre_asignaciones WHERE cid = ?').bind(cid))));
  return ok();
}

// "Lo estoy viendo", soltar, resolver (con qué se hizo) o reabrir una alerta
export async function alertaTorre(db, me, p) {
  const alerta = texto(p.alerta, 120);
  const que = String(p.que || '');
  if (!alerta) return err('Falta la alerta');
  const fecha = jornada(Date.now()), yo = String(me.usuario).toLowerCase(), ahora = Date.now();
  const fila = await db.prepare('SELECT * FROM torre_alertas WHERE fecha = ? AND alerta = ?').bind(fecha, alerta).first();
  const guardar = (campos) => {
    const v = { tomada_por: '', tomada_en: 0, resuelta_por: '', resuelta_en: 0, accion: '', nota: '', ...(fila || {}), ...campos };
    return db.prepare(`INSERT INTO torre_alertas (fecha, alerta, tomada_por, tomada_en, resuelta_por, resuelta_en, accion, nota) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                       ON CONFLICT(fecha, alerta) DO UPDATE SET tomada_por = excluded.tomada_por, tomada_en = excluded.tomada_en,
                       resuelta_por = excluded.resuelta_por, resuelta_en = excluded.resuelta_en, accion = excluded.accion, nota = excluded.nota`)
      .bind(fecha, alerta, v.tomada_por, v.tomada_en, v.resuelta_por, v.resuelta_en, v.accion, v.nota).run();
  };
  if (que === 'tomar') {
    if (fila && fila.resuelta_por) return err('Esa alerta ya está resuelta');
    if (fila && fila.tomada_por && fila.tomada_por !== yo) return err('Ya la está viendo ' + fila.tomada_por);
    await guardar({ tomada_por: yo, tomada_en: ahora });
  } else if (que === 'soltar') {
    if (!fila || fila.tomada_por !== yo) return err('No la estás viendo vos');
    await guardar({ tomada_por: '', tomada_en: 0 });
  } else if (que === 'resolver') {
    const accion = texto(p.accion, 60);
    if (!ACCIONES_ALERTA.includes(accion)) return err('Elegí qué se hizo');
    if (fila && fila.resuelta_por) return err('Esa alerta ya está resuelta');
    await guardar({ tomada_por: (fila && fila.tomada_por) || yo, tomada_en: (fila && fila.tomada_en) || ahora,
      resuelta_por: yo, resuelta_en: ahora, accion, nota: texto(p.nota, 300) });
  } else if (que === 'reabrir') {
    if (!fila || !fila.resuelta_por) return err('Esa alerta no está resuelta');
    await guardar({ resuelta_por: '', resuelta_en: 0, accion: '', nota: '' });
  } else return err('Acción de alerta no reconocida');
  return ok();
}

// Lectura a pedido (botón del portal). Respeta los 5 minutos: si es muy pronto, no lee.
export async function actualizarTorre(env, ctx) {
  const tarea = leerTorre(env.DB, fuenteLightdata(env), Date.now(), { fichas: false });
  if (ctx && ctx.ejecucion && ctx.ejecucion.waitUntil) { ctx.ejecucion.waitUntil(tarea.catch((e) => console.error('torre', e))); return ok({ lanzada: true }); }
  return ok(await tarea);
}
