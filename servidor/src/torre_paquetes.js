// ── MEMORIA POR PAQUETE ─────────────────────────────────────────
//
// En mano RUT trae, además de los números de cada chofer, la lista de sus paquetes (dataEnvios:
// { chofer: [did, did, …] }). Hasta ahora solo se contaban. Con la lista, la torre sabe qué paquetes
// entran y salen de cada chofer entre una lectura y la otra, sin pedirle nada más a Lightdata:
//  - si un paquete que le aparece ya estuvo en la calle otro día ('a': reasignado, 2da visita);
//  - si se lo pasaron desde otro chofer hoy (origen = el chofer que lo tenía);
//  - y así, cuánto de lo que cambia en sus números es asignación de la oficina y cuánto es trabajo suyo.
//
// mapa: { did: [chofer que lo tiene ('' si ya no lo tiene nadie), origen, desde (ms)] }
//   origen: 'h' de hoy | 'a' de otro día | número del chofer que lo tenía antes hoy

export function didsDe(lista) {
  return (Array.isArray(lista) ? lista : Object.values(lista || {}))
    .map((x) => String(x && typeof x === 'object' ? (x.did ?? x.id ?? '') : x ?? ''))
    .filter(Boolean);
}

// Los dids que trae la lectura, sin "Sin asignar" (0)
export function dids(dataEnvios) {
  const s = new Set();
  for (const [cid, lista] of Object.entries(dataEnvios || {})) if (cid !== '0') for (const d of didsDe(lista)) s.add(d);
  return s;
}

// Compara la lista de esta lectura con la memoria. esViejo(did): ¿estuvo en la calle otro día?
// Devuelve el mapa nuevo y, por chofer, lo que entró y salió (mov) y cuántos paquetes de otro día tiene (viejos).
// Si todavía no había memoria (primera lectura del día, o recién publicado), no hay movimientos: no se puede
// saber qué entró y qué ya estaba.
export function seguirPaquetes(mapaAntes, dataEnvios, ahora, esViejo) {
  const antes = mapaAntes || {};
  const hayMemoria = Object.keys(antes).length > 0;
  const mapa = {}, mov = {}, viejos = {};
  const m = (cid) => mov[cid] || (mov[cid] = { mas: 0, menos: 0, deOtroDia: 0, de: {}, a: {} });
  for (const [cid, lista] of Object.entries(dataEnvios || {})) {
    if (cid === '0') continue;
    for (const did of didsDe(lista)) {
      if (mapa[did]) continue;   // repetido en dos choferes: vale el primero
      const p = antes[did];
      if (p && p[0] === cid) mapa[did] = p;
      else {
        const origen = p ? (p[0] || p[1]) : (esViejo(did) ? 'a' : 'h');
        mapa[did] = [cid, origen, ahora];
        if (hayMemoria) {
          const mc = m(cid);
          mc.mas++;
          if (p && p[0]) { mc.de[p[0]] = (mc.de[p[0]] || 0) + 1; const mo = m(p[0]); mo.menos++; mo.a[cid] = (mo.a[cid] || 0) + 1; }
          else if (origen === 'a') mc.deOtroDia++;
        }
      }
      if (mapa[did][1] === 'a') viejos[cid] = (viejos[cid] || 0) + 1;
    }
  }
  // Los que ya no tiene nadie (se los sacaron y quedaron sin asignar): siguen en la memoria del día
  for (const [did, p] of Object.entries(antes)) {
    if (mapa[did]) continue;
    mapa[did] = p[0] ? ['', p[1], ahora] : p;
    if (p[0] && hayMemoria) m(p[0]).menos++;
  }
  return { mapa, mov: hayMemoria ? mov : {}, viejos, hayMemoria };
}

// Separa lo que cambió en los números del chofer: lo que vino con los paquetes que le pasaron (imp), lo que
// se fue con los que le sacaron (exp) y lo que es trabajo suyo (t). Como En mano RUT da cantidades y no el
// estado de cada paquete, se reparte así: los que entran explican primero las subidas (planta, no entregado,
// en camino, entregado) y los que salen, las bajadas. Sin movimientos, todo es trabajo (como antes).
export function repartir(a, c, mv) {
  const t = { planta: (c.planta || 0) - (a.planta || 0), ne: c.ne - (a.ne || 0), camino: c.camino - (a.camino || 0), ent: c.ent - (a.ent || 0) };
  const imp = { planta: 0, ne: 0, camino: 0, ent: 0 }, exp = { planta: 0, ne: 0, camino: 0, ent: 0 };
  let mas = (mv && mv.mas) || 0, menos = (mv && mv.menos) || 0;
  for (const k of ['planta', 'ne', 'camino', 'ent']) { const n = Math.min(Math.max(0, t[k]), mas); imp[k] = n; mas -= n; t[k] -= n; }
  for (const k of ['camino', 'planta', 'ne', 'ent']) { const n = Math.min(Math.max(0, -t[k]), menos); exp[k] = n; menos -= n; t[k] += n; }
  return { imp, exp, t };
}

// "le pasaron 3 paquetes (2 de Juan, 1 de otro día)" / "le sacaron 2 paquetes (a Pedro)"
export function textoMovimiento(mv, nombres) {
  const nom = (cid) => nombres[cid] || 'Chofer ' + cid;
  const plural = (n) => `${n} ${n === 1 ? 'paquete' : 'paquetes'}`;
  const out = [];
  if (mv.mas) {
    const de = [...Object.entries(mv.de).map(([cid, n]) => `${n} de ${nom(cid)}`), ...(mv.deOtroDia ? [`${mv.deOtroDia} de otro día`] : [])];
    out.push(`le pasaron ${plural(mv.mas)}${de.length ? ` (${de.join(', ')})` : ''}`);
  }
  if (mv.menos) {
    const a = Object.entries(mv.a).map(([cid, n]) => `${n} a ${nom(cid)}`);
    out.push(`le sacaron ${plural(mv.menos)}${a.length ? ` (${a.join(', ')})` : ''}`);
  }
  return out.join(' · ');
}
