// Tabla de acciones del API: qué hace cada una y quién puede usarla.
//
// Niveles de acceso:
//   publica → sin sesión (login, logout)
//   sesion  → cualquiera con sesión, también los de "solo Cobros" o "solo Colectas"
//   usuario → cualquier usuario con sesión, menos los de un solo módulo
//   planet  → solo el equipo de Planet
//   admin   → solo admins de Planet
//   cobros  → los de "solo Cobros" y la gente de Planet con el permiso (ver auth.js)
//   colectas → los de "solo Colectas" y la gente de Planet con el permiso
//   torre   → gente de Planet o de "Solo secciones" con el permiso de Torre de control
//   devoluciones → gente de Planet o de "Solo secciones" con el permiso de Devoluciones
//   comercial → admins y quien tenga el permiso de Comercial (ficha de clientes)
//   recorridos → quien tenga Colectas o Torre de control (recorridos GPS de los choferes)

import { depositoDia, marcarEntro, marcarSalio, borrarDescarga, claveTele, datosTele } from './colectas_deposito.js';
import { ok, err, authErr } from './http.js';
import { login, logout, usuarioDeSesion, esPlanet, esAdmin, tieneCobros, tieneColectas, tieneTorre, tieneDevoluciones, tieneComercial, soloUnModulo, soloCobros, soloColectas, soloSecciones, soloChofer } from './auth.js';
import { listarConsultas, ultimoCambio, nuevaConsulta, responder, cambiarEstado } from './consultas.js';
import { metricas } from './metricas.js';
import { listarNotas, guardarNota, borrarNota } from './notas.js';
import {
  listarUsuarios, crearUsuario, editarUsuario, eliminarUsuario,
  listarClientes, crearCliente, editarCliente, eliminarCliente,
} from './admin.js';
import { fichas, guardarFicha } from './clientes.js';
import { subirImagen } from './imagenes.js';
import { guardarSuscripcion, borrarSuscripcion, avisarA } from './push.js';
import { listarCobros, traerCobros, marcarCobro, subirComprobante, quitarComprobante } from './cobros.js';
import { verRendicion, traerVisitas, marcarRendicion, anularRendicion, transferenciaA, visitaNoCobrar, listarTarifas, guardarTarifa, guardarZona } from './rendiciones.js';
import {
  datosColectas, guardarChofer, guardarPunto, verDia, agregarColecta, quitarColecta, guardarColecta, resumenColectas, filaNueva,
  confirmarColecta, guardarRuta, ubicarPunto,
} from './colectas.js';
import { datosBis, guardarLugar } from './colectas_bis.js';
import { traerDeLightdata } from './colectas_lightdata.js';
import { lightdataColectas, ubicacionesLightdata, envioParaDevolucion } from './lightdata.js';
import { datosTorre, asignarTorre, alertaTorre, actualizarTorre, turnoTorre } from './torre.js';
import { reporteTorre, colaReportes, marcarReporte, telefonoTorre, telefonosHoy, telefonosLista } from './torre_reporte.js';
import { listaDevoluciones, escanearDevolucion, reintentarDevolucion, guardarDevolucion, quitarDevolucion } from './devoluciones.js';
import { recibirPuntos, recorrido } from './gps.js';
import { cargarNovedad, colaNovedades, marcarNovedad } from './torre_novedades.js';
import { miDia, marcar, guardarUbicacion, crearAcceso, quitarAcceso, accesosDeChoferes, avisarCambio, mapaChoferes } from './colectas_chofer.js';

// Lo que se manda al cargar y en cada actualización: consultas + (para Planet)
// sus post-its, así se sincronizan si los edita desde otra computadora
async function paquete(db, me, p) {
  const datos = await listarConsultas(db, me, p);
  if (esPlanet(me)) datos.notas = await listarNotas(db, me);
  return datos;
}

function datosUsuario(u) {
  return { usuario: u.usuario, nombre: u.nombre, team: u.team, cliente: u.cliente, role: u.role, cobros: tieneCobros(u), colectas: tieneColectas(u), torre: tieneTorre(u), devoluciones: tieneDevoluciones(u), comercial: tieneComercial(u), chofer: soloChofer(u) };
}

const ACCIONES = {
  login: {
    acceso: 'publica',
    fn: async ({ db, p, ctx }) => {
      const r = await login(db, p, ctx);
      if (r.error) return r.error;
      // Quien es de un solo módulo (Cobros o Colectas) no recibe consultas
      const datos = soloUnModulo(r.user) ? {} : await paquete(db, r.user, {});
      return ok({ token: r.token, user: datosUsuario(r.user), ...datos });
    },
  },
  logout: { acceso: 'publica', fn: ({ db, p }) => logout(db, p) },
  // Los permisos pueden cambiar con la sesión ya abierta: el portal los vuelve a pedir al abrir
  yo: { acceso: 'sesion', fn: ({ me }) => ok({ user: datosUsuario(me) }) },

  consultas: { acceso: 'usuario', fn: async ({ db, me, p }) => ok(await paquete(db, me, p)) },
  novedades: { acceso: 'usuario', fn: async ({ db, me }) => ok({ ultimo: await ultimoCambio(db, me) }) },
  nueva_consulta: { acceso: 'usuario', fn: ({ db, me, p, ctx, env }) => nuevaConsulta(db, me, p, ctx, env) },
  responder: { acceso: 'usuario', fn: ({ db, me, p, ctx, env }) => responder(db, me, p, ctx, env) },
  subir_imagen: { acceso: 'usuario', fn: ({ env, p, ctx }) => subirImagen(env, p, ctx.origen) },

  cambiar_estado: { acceso: 'planet', fn: ({ db, me, p, ctx, env }) => cambiarEstado(db, me, p, ctx, env) },

  // Avisos al teléfono: la clave pública es la que necesita el navegador para suscribirse
  push_clave: { acceso: 'avisos', fn: ({ env }) => ok({ clave: env.VAPID_PUBLICA || '' }) },
  push_alta: { acceso: 'avisos', fn: ({ db, me, p }) => guardarSuscripcion(db, me, p) },
  push_baja: { acceso: 'avisos', fn: ({ db, me, p }) => borrarSuscripcion(db, me, p) },
  push_prueba: {
    acceso: 'avisos',
    fn: async ({ env, me }) => {
      const r = await avisarA(env, [me.usuario], {
        titulo: 'Prueba de avisos', cuerpo: 'Si ves esto, los avisos funcionan en este dispositivo.',
      });
      return r.enviados ? ok(r) : err('No se pudo mandar el aviso de prueba. Activalo de nuevo en este dispositivo.');
    },
  },
  clientes: { acceso: 'planet', fn: ({ db }) => listarClientes(db) },
  notas: { acceso: 'planet', fn: async ({ db, me }) => ok({ notas: await listarNotas(db, me) }) },
  nota_guardar: { acceso: 'planet', fn: ({ db, me, p }) => guardarNota(db, me, p) },
  nota_borrar: { acceso: 'planet', fn: ({ db, me, p }) => borrarNota(db, me, p) },

  // Cobros contra entrega
  cobros: { acceso: 'cobros', fn: ({ db, env, p }) => listarCobros(db, env, p) },
  cobros_traer: { acceso: 'cobros', fn: ({ db, env, p }) => traerCobros(db, env, p) },
  cobro_marcar: { acceso: 'cobros', fn: ({ db, me, p }) => marcarCobro(db, me, p) },
  cobro_comprobante: { acceso: 'cobros', fn: ({ db, env, p, ctx }) => subirComprobante(db, env, p, ctx.origen) },
  cobro_comprobante_quitar: { acceso: 'cobros', fn: ({ db, p }) => quitarComprobante(db, p) },
  // Rendiciones a los clientes con cobro (anular y cambiar tarifas: solo admin, se revisa adentro)
  rendicion: { acceso: 'cobros', fn: ({ db, env, p }) => verRendicion(db, env, p) },
  rendicion_traer: { acceso: 'cobros', fn: ({ db, env, p }) => traerVisitas(db, env, p) },
  rendicion_marcar: { acceso: 'cobros', fn: ({ db, env, me, p }) => marcarRendicion(db, env, me, p) },
  rendicion_anular: { acceso: 'cobros', fn: ({ db, me, p }) => anularRendicion(db, me, p) },
  cobro_transf_a: { acceso: 'cobros', fn: ({ db, p }) => transferenciaA(db, p) },
  cob_visita_no_cobrar: { acceso: 'cobros', fn: ({ db, p }) => visitaNoCobrar(db, p) },
  cob_tarifas: { acceso: 'cobros', fn: ({ db }) => listarTarifas(db) },
  cob_tarifa_guardar: { acceso: 'cobros', fn: ({ db, me, p }) => guardarTarifa(db, me, p) },
  cob_zona_guardar: { acceso: 'cobros', fn: ({ db, p }) => guardarZona(db, p) },

  // Colectas
  col_datos: {
    acceso: 'colectas',
    fn: async ({ db, env }) => {
      const r = await datosColectas(db);
      return r.ok ? { ...r, accesos: await accesosDeChoferes(db), deposito: env.DEPOSITO || '' } : r;
    },
  },
  col_dia: { acceso: 'colectas', fn: ({ db, me, p }) => verDia(db, me, p) },
  // Agregar, quitar o cambiar una colecta le avisa al chofer (si tiene perfil)
  col_agregar: {
    acceso: 'colectas',
    fn: async ({ db, env, me, p }) => {
      const r = await agregarColecta(db, me, p);
      if (r.ok) await avisarCambio(env, null, await db.prepare('SELECT * FROM col_colectas WHERE id = ?').bind(r.id).first());
      return r;
    },
  },
  col_quitar: {
    acceso: 'colectas',
    fn: async ({ db, env, me, p }) => {
      const antes = await db.prepare('SELECT * FROM col_colectas WHERE id = ?').bind(Number(p.id) || 0).first();
      const r = await quitarColecta(db, me, p);
      if (r.ok && antes) await avisarCambio(env, antes, null);
      return r;
    },
  },
  col_guardar: {
    acceso: 'colectas',
    fn: async ({ db, env, me, p }) => {
      const antes = await db.prepare('SELECT * FROM col_colectas WHERE id = ?').bind(Number(p.id) || 0).first();
      const r = await guardarColecta(db, me, p);
      if (r.ok && antes) await avisarCambio(env, antes, r.colecta);
      return r;
    },
  },
  col_punto: { acceso: 'colectas', fn: ({ db, me, p }) => guardarPunto(db, me, p) },
  col_chofer: { acceso: 'colectas', fn: ({ db, p }) => guardarChofer(db, p) },
  col_resumen: { acceso: 'colectas', fn: ({ db, p }) => resumenColectas(db, p) },
  col_acceso: { acceso: 'colectas', fn: ({ db, p }) => crearAcceso(db, p) },
  col_quitar_acceso: { acceso: 'colectas', fn: ({ db, p }) => quitarAcceso(db, p) },
  col_mapa: { acceso: 'colectas', fn: ({ db, env }) => mapaChoferes(db, env, () => ubicacionesLightdata(env)) },
  col_confirmar: { acceso: 'colectas', fn: ({ db, me, p }) => confirmarColecta(db, me, p) },
  col_ruta: { acceso: 'colectas', fn: ({ db, p }) => guardarRuta(db, p) },
  col_ubicar_punto: { acceso: 'colectas', fn: ({ db, p }) => ubicarPunto(db, p) },
  // Depósito: quién entra a descargar y cuándo sale; la tele lo muestra con un link sin sesión
  col_deposito: { acceso: 'colectas', fn: ({ db, env }) => depositoDia(db, env) },
  col_entro: { acceso: 'colectas', fn: ({ db, me, p }) => marcarEntro(db, me, p) },
  col_salio: { acceso: 'colectas', fn: ({ db, me, p }) => marcarSalio(db, me, p) },
  col_descarga_borrar: { acceso: 'colectas', fn: ({ db, p }) => borrarDescarga(db, p) },
  col_tele: { acceso: 'colectas', fn: ({ db, p }) => claveTele(db, p) },
  tele_datos: { acceso: 'publica', fn: ({ db, env, p }) => datosTele(db, env, p) },

  // Perfil del chofer
  chf_dia: { acceso: 'chofer', fn: ({ db, env, me, p }) => miDia(db, env, me, p) },
  chf_marcar: { acceso: 'chofer', fn: ({ db, env, me, p }) => marcar(db, env, me, p) },
  chf_ubicacion: { acceso: 'chofer', fn: ({ db, me, p }) => guardarUbicacion(db, me, p) },
  // GPS de la app de Android: puntos en tandas, y el resumen de su día
  chf_gps: { acceso: 'chofer', fn: ({ db, me, p }) => recibirPuntos(db, me, p) },
  chf_recorrido: { acceso: 'chofer', fn: ({ db, env, me, p }) => recorrido(db, env, me.col_chofer_id, p.fecha) },
  // Recorrido de un chofer (oficina de Colectas y Torre de control)
  gps_recorrido: { acceso: 'recorridos', fn: ({ db, env, p }) => recorrido(db, env, p.chofer_id, p.fecha) },
  // Completa retiro, paquetes y En planta desde el Informe de Colecta (de a pasos)
  col_lightdata: {
    acceso: 'colectas',
    fn: async ({ db, env, me, p }) => {
      if (p.paso !== 'planta' && !Number(p.desde)) {
        const dia = await verDia(db, me, p);   // que el día esté armado antes de completarlo
        if (!dia.ok) return dia;
      }
      const fecha = String(p.fecha || '');
      return traerDeLightdata(db, await lightdataColectas(env), p, (punto) => filaNueva(db, fecha, punto, 'lightdata'));
    },
  },

  // Torre de control (los datos los trae el lector programado: ver torre.js)
  torre_datos: { acceso: 'torre', fn: ({ db, me, p }) => datosTorre(db, me, p) },
  torre_asignar: { acceso: 'torre', fn: ({ db, me, p }) => asignarTorre(db, me, p) },
  torre_turno: { acceso: 'torre', fn: ({ db, me, p }) => turnoTorre(db, me, p) },
  torre_alerta: { acceso: 'torre', fn: ({ db, me, p }) => alertaTorre(db, me, p) },
  // Lectura a pedido: respeta los 5 minutos entre lecturas (no le carga nada extra a Lightdata)
  torre_actualizar: { acceso: 'torre', fn: ({ env, ctx }) => actualizarTorre(env, ctx) },
  // Reporte de fin de ruta: verlo, pedirlo o cancelarlo; la PC que manda lee la cola y lo marca
  torre_reporte: { acceso: 'torre', fn: ({ db, env, me, p }) => reporteTorre(db, env, me, p) },
  torre_reportes_cola: { acceso: 'torre', fn: ({ db }) => colaReportes(db) },
  torre_reporte_marcar: { acceso: 'torre', fn: ({ db, p }) => marcarReporte(db, p) },
  torre_telefono: { acceso: 'torre', fn: ({ db, me, p }) => telefonoTorre(db, me, p) },
  torre_telefonos_hoy: { acceso: 'torre', fn: ({ db }) => telefonosHoy(db) },
  torre_telefonos_lista: { acceso: 'torre', fn: ({ db, p }) => telefonosLista(db, p) },
  // Novedades (auto roto, accidente…) y su aviso al grupo de reprogramadores, que manda la PC
  torre_novedad: { acceso: 'torre', fn: ({ db, env, me, p }) => cargarNovedad(db, env, me, p) },
  torre_novedades_cola: { acceso: 'torre', fn: ({ db }) => colaNovedades(db) },
  torre_novedad_marcar: { acceso: 'torre', fn: ({ db, p }) => marcarNovedad(db, p) },

  // Devoluciones al cliente: Lightdata se consulta solo al escanear o reintentar
  dev_dia: { acceso: 'devoluciones', fn: ({ db, p }) => listaDevoluciones(db, p) },
  dev_escanear: { acceso: 'devoluciones', fn: ({ db, env, me, p }) => escanearDevolucion(db, me, p, (leido, cliente) => envioParaDevolucion(env, leido, cliente)) },
  dev_reintentar: { acceso: 'devoluciones', fn: ({ db, env, p }) => reintentarDevolucion(db, p, (leido, cliente) => envioParaDevolucion(env, leido, cliente)) },
  dev_guardar: { acceso: 'devoluciones', fn: ({ db, p }) => guardarDevolucion(db, p) },
  dev_quitar: { acceso: 'devoluciones', fn: ({ db, p }) => quitarDevolucion(db, p) },

  // Comercial: la ficha única de cada cliente
  com_fichas: { acceso: 'comercial', fn: ({ db }) => fichas(db) },
  com_guardar: { acceso: 'comercial', fn: ({ db, me, p }) => guardarFicha(db, me, p) },

  metricas: { acceso: 'admin', fn: ({ db, p }) => metricas(db, p) },
  usuarios: { acceso: 'admin', fn: ({ db }) => listarUsuarios(db) },
  crear_usuario: { acceso: 'admin', fn: ({ db, p }) => crearUsuario(db, p) },
  editar_usuario: { acceso: 'admin', fn: ({ db, me, p }) => editarUsuario(db, me, p) },
  eliminar_usuario: { acceso: 'admin', fn: ({ db, me, p }) => eliminarUsuario(db, me, p) },
  crear_cliente: { acceso: 'admin', fn: ({ db, p }) => crearCliente(db, p) },
  editar_cliente: { acceso: 'admin', fn: ({ db, p }) => editarCliente(db, p) },
  eliminar_cliente: { acceso: 'admin', fn: ({ db, p }) => eliminarCliente(db, p) },
};

// Colectas bis (en prueba): las mismas acciones que Colectas, solo para admins.
// Lo que cambia tiene su propia función; agregar, quitar y guardar no le avisan al chofer.
for (const n of ['dia', 'chofer', 'resumen', 'acceso', 'quitar_acceso', 'mapa', 'confirmar', 'ruta', 'ubicar_punto',
  'deposito', 'entro', 'salio', 'descarga_borrar', 'tele', 'lightdata']) {
  ACCIONES['cbis_' + n] = { acceso: 'admin', fn: ACCIONES['col_' + n].fn };
}
Object.assign(ACCIONES, {
  cbis_datos: { acceso: 'admin', fn: async (c) => datosBis(c.db, await ACCIONES.col_datos.fn(c)) },
  cbis_punto: { acceso: 'admin', fn: ({ db, me, p }) => guardarLugar(db, me, p) },
  cbis_agregar: { acceso: 'admin', fn: ({ db, me, p }) => agregarColecta(db, me, p) },
  cbis_quitar: { acceso: 'admin', fn: ({ db, me, p }) => quitarColecta(db, me, p) },
  cbis_guardar: { acceso: 'admin', fn: ({ db, me, p }) => guardarColecta(db, me, p) },
});

const PERMITIDO = {
  sesion: () => true,
  usuario: (u) => !soloUnModulo(u),   // los de "solo Cobros" o "solo Colectas" no tocan consultas, avisos ni fotos
  planet: esPlanet,
  admin: esAdmin,
  cobros: tieneCobros,
  colectas: tieneColectas,
  torre: tieneTorre,
  devoluciones: tieneDevoluciones,
  comercial: tieneComercial,
  recorridos: (u) => tieneColectas(u) || tieneTorre(u),
  chofer: soloChofer,
  avisos: (u) => !soloCobros(u) && !soloColectas(u) && !soloSecciones(u),   // clientes, Planet y choferes
};

export async function ejecutar(action, p, env, ctx) {
  const accion = ACCIONES[action];
  if (!accion) return err('Acción no reconocida: ' + action);
  const db = env.DB;

  let me = null;
  if (accion.acceso !== 'publica') {
    me = await usuarioDeSesion(db, p.token);
    if (!me) return authErr();
    if (!PERMITIDO[accion.acceso](me)) return err('No tenés permiso para esta acción');
    me.token = String(p.token);
  }
  return accion.fn({ db, env, me, p, ctx });
}
