/**
 * Módulos del escritorio que un celular vinculado puede operar con el método remoto `operar`: son las MISMAS operaciones que usa
 * la interfaz del PC (tareas, git, GitHub, cliente API, chat, archivos…), así la app móvil puede hacer lo mismo que el escritorio.
 * Lista cerrada: un módulo o una operación que no esté aquí se rechaza (`metodo`).
 *
 * Niveles (el PC los aplica; el celular solo ve `confirmar` y pide la contraseña con su modal común):
 * - `libre`: leer y lo que la persona hace a diario sin riesgo para el equipo.
 * - `desbloqueo`: da acceso a secretos o ejecuta lo que se escriba (archivos, cliente API, credenciales, comandos guardados,
 *   navegador…). Pide la contraseña del PC una vez y ese celular queda desbloqueado `DESBLOQUEO_TERMINALES_MS` (15 min), el mismo
 *   desbloqueo que escribir en una terminal.
 * - `contrasena`: borra, descarta, publica o cierra. Pide la contraseña del PC cada vez, con un aviso de lo que va a pasar.
 */

import { esArchivoSensible } from './github'

type E = Record<string, unknown>
export type Politica = { nivel: 'libre' } | { nivel: 'desbloqueo' } | { nivel: 'contrasena'; aviso: string | ((e: E) => string) }
type Regla = Politica | ((e: E) => Politica)

const L: Politica = { nivel: 'libre' }
const D: Politica = { nivel: 'desbloqueo' }
const C = (aviso: string | ((e: E) => string)): Politica => ({ nivel: 'contrasena', aviso })
/** Ver el contenido de un archivo con credenciales por su nombre va desbloqueado; el resto, libre. */
const verArchivo = (e: E): Politica => (esArchivoSensible(s(e.ruta).replace(/\\/g, '/')) ? D : L)
const s = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? String(v) : '')

export const MODULOS_REMOTOS: Readonly<Record<string, Readonly<Record<string, Regla>>>> = {
  /** Tablero de tareas (autor «usuario», como en la interfaz; la IA no puede borrar, la persona sí). */
  tareas: {
    listar: L, paraAsistente: L, obtener: L, crear: L, crearVarias: L, editar: L, estado: L, mover: L, comentar: L, item: L,
    dependencias: L, referencia: L, actividad: L, resumen: L, siguiente: L, estados: L, guardarEstados: L,
    eliminar: C((e) => (/^#?\d+$/.test(s(e.tarea)) ? `Borrar la tarea #${s(e.tarea).replace('#', '')} del tablero.` : 'Borrar esta tarea del tablero (con sus comentarios y su historial).'))
  },
  /** Versiones (git) de un proyecto: el PC resuelve la carpeta por el id del proyecto. */
  git: {
    estado: L, iniciar: L, diff: verArchivo, preparar: L, despreparar: L, secretosPreparados: L, historial: L, detalleCommit: L, ramas: L,
    crearRama: L, cambiarRama: L, fusionar: L, fusionPrevia: L, fusionArchivo: L, fusionAplicar: L, revertir: L, continuar: L,
    remotos: L, agregarRemoto: L, obtener: L, etiquetas: L, crearEtiqueta: L, stashes: L, guardarStash: L, aplicarStash: L,
    identidad: L, fijarIdentidad: L,
    commit: (e) => (e.permitirSecretos === true ? C('Confirmar un commit que contiene credenciales (contraseñas, tokens o claves).') : L),
    descartar: C((e) => `Descartar los cambios sin guardar de ${Array.isArray(e.rutas) && e.rutas.length ? e.rutas.map(s).slice(0, 5).join(', ') : 'los archivos elegidos'} (se pierden).`),
    eliminarRama: C((e) => `Borrar la rama «${s(e.nombre)}».`),
    abortar: C('Abortar la operación en curso (fusión, rebase…): se pierde lo resuelto.'),
    traer: C('Traer y fusionar los cambios del remoto en la rama actual.'),
    enviar: C('Enviar (push) los commits de la rama actual al remoto.'),
    enviarEtiqueta: C((e) => `Publicar la etiqueta «${s(e.nombre)}» en el remoto.`),
    eliminarEtiqueta: C((e) => `Borrar la etiqueta «${s(e.nombre)}».`),
    eliminarStash: C('Borrar un cambio guardado (stash).')
  },
  /** Cuenta de GitHub conectada en el PC: perfil, repos, PRs, incidencias y CI. Lo que publica en tu nombre pide la contraseña. */
  github: {
    estado: L, conectar: L, configurarOauth: L, dispositivoIniciar: L, dispositivoEsperar: L, dispositivoCancelar: L, cambiarCuenta: L,
    repos: L, cuenta: L, orgs: L, actividad: L, reposLocales: L, clonar: L, prs: L, prActual: L, traerPr: L, issues: L, ci: L,
    desconectar: C('Desconectar la cuenta de GitHub de este equipo.'),
    quitarCuenta: C('Quitar esa cuenta de GitHub de este equipo.'),
    crearRepo: C((e) => `Crear el repositorio «${s(e.nombre)}» en GitHub.`),
    crearPr: C((e) => `Abrir en GitHub el pull request «${s(e.titulo)}».`),
    fusionarPr: C((e) => `Fusionar en GitHub el pull request #${s(e.numero)}.`),
    crearIssue: C((e) => `Abrir en GitHub la incidencia «${s(e.titulo)}».`),
    comentar: C('Publicar un comentario en GitHub en tu nombre.')
  },
  /** Cliente API (colecciones, entornos con sus variables, peticiones desde el PC): guarda tokens, así que va desbloqueado. */
  api: {
    datos: D, enviar: D, cancelar: L, curl: D, guardarPeticion: D, guardarColeccion: D, guardarEntorno: D, fijarEntorno: D,
    eliminarPeticion: C('Borrar esa petición guardada.'),
    eliminarColeccion: C('Borrar la colección y sus peticiones.'),
    eliminarEntorno: C('Borrar ese entorno y sus variables.'),
    limpiarHistorial: C('Vaciar el historial de peticiones.')
  },
  /** Chat entre cuentas (el PC cifra y descifra: al celular le llega en claro por el canal cifrado). Sin llamadas ni grabaciones. */
  chat: {
    estado: L, perfil: L, guardarPerfil: L, contactos: L, solicitar: L, responder: L, bloquear: L, desbloquear: L, conversaciones: L,
    abrirConversacion: L, mensajes: L, enviarTexto: L, enviarArchivo: L, leido: L, editar: L, eliminar: L, reaccionar: L, ajustes: L,
    buscar: L, noLeidos: L, descargar: L, cifrado: L, cifradoCrear: L, cifradoDesbloquear: L, cifradoContacto: L, cifradoAceptarClave: L,
    cifradoVerificar: L,
    // Solo «escribiendo»: la señalización de llamadas no sale del PC.
    tiempoReal: (e) => ((e.orden as E | undefined)?.t === 'escribiendo' ? L : C('Orden de tiempo real no permitida desde el celular.')),
    eliminarContacto: C('Quitar a ese contacto.'),
    vaciar: C('Vaciar la conversación (para ti).'),
    cifradoRestablecer: C('Crear claves de cifrado nuevas: lo cifrado con las anteriores dejará de poder leerse.'),
    cifradoCambiarFrase: C('Cambiar la frase de seguridad del cifrado.')
  },
  /** Mis equipos: lo que hay en cada PC de la cuenta y los proyectos que faltan aquí. */
  equipos: {
    listar: L, resumen: L, renombrar: L, pendientes: L, clonarPendiente: L, enlazarPendiente: L, diagnosticoPendientes: L,
    olvidar: C('Olvidar ese equipo de la cuenta.'),
    quitarPendiente: C('Quitar de la cuenta ese proyecto sin carpeta.')
  },
  /** Historial local de versiones de archivos (independiente de git). */
  historial: {
    estado: L, ajustar: L, archivos: L, versiones: L, leer: L, comparar: L,
    restaurar: C((e) => `Restaurar ${s(e.ruta)} a una versión anterior (el estado actual se guarda antes).`),
    olvidar: C('Borrar el historial local de ese archivo.')
  },
  /** Comandos de arranque (servicios). Guardar uno es poder ejecutar cualquier comando: va desbloqueado. */
  arranque: {
    listar: L, estados: L, mover: L, revisar: L, arrancar: L, autoarrancar: L, guardar: D,
    detener: C('Detener servicios de arranque.'),
    eliminar: C('Borrar ese comando de arranque de la cuenta.')
  },
  /**
   * Exponer servicios con ngrok. Publicar un puerto del PC en internet pide la contraseña cada vez; guardar una cuenta (un token)
   * va desbloqueado; ver y cortar, libre.
   */
  ngrok: {
    cuentas: L, ajustes: L, tuneles: L, probarCuenta: L, cerrar: L, guardarCuenta: D,
    ajustar: (e) => (e.ajuste && typeof e.ajuste === 'object' && (e.ajuste as E).exponer === true ? C('Publicar en internet el puerto de ese servicio con ngrok cada vez que arranque.') : L),
    abrir: C('Publicar en internet el puerto de ese servicio con ngrok.'),
    eliminarCuenta: C('Quitar esa cuenta de ngrok de este equipo (se cierran sus túneles).')
  },
  /** Compilaciones de apps móviles: ver y seguir es libre; lanzar, cancelar o instalar ejecuta en el PC (desbloqueo); borrar pide contraseña. */
  compilaciones: {
    estado: L, historial: L, opciones: L, resumen: L, log: L, entornos: L, dispositivos: L, diagnostico: L, almacenamiento: L,
    previaLimpieza: L, ajustes: L, keystores: L, fijar: L, notas: L,
    // Las variables de un entorno pueden llevar claves: van desbloqueadas, como el cliente API.
    variables: D,
    iniciar: D, recompilar: D, cancelar: D, instalar: D, descargar: D,
    limpiar: C((e) => `Limpiar en el PC: ${Array.isArray(e.categorias) ? e.categorias.map(s).join(', ') : 'cachés'} (${e.modo === 'papelera' ? 'a la papelera' : 'se borra definitivamente'}).`),
    borrar: C((e) => `Borrar ${Array.isArray(e.ids) ? e.ids.length : 1} artefacto(s) compilado(s) del PC.`),
    quitarDelHistorial: C('Quitar esas compilaciones del historial.')
  },
  /** Videos tutoriales: desde el celular se ve la lista y el estado, se monta o cancela y se baja la exportación («Abrir con…»). Sin editor. */
  videos: {
    listar: L, obtener: L, estado: L, exportaciones: L, ajustes: L, temas: L,
    montar: D, cancelar: D, descargar: D,
    quitarExportacion: C((e) => `Quitar esa exportación del video${e.borrarArchivo ? ' y borrar el archivo MP4 del PC' : ''}.`),
    eliminar: C('Borrar ese video: su guion y los clips grabados (los MP4 exportados se quedan en su carpeta).')
  },
  /** Credenciales de prueba (usuarios y contraseñas de las apps en desarrollo). */
  credenciales: { listar: D, guardar: D, eliminar: C('Borrar esa credencial de prueba.') },
  /** Biblioteca de agentes y skills de Claude Code y su activación por grupo o proyecto. */
  agentes: {
    listar: L, guardar: L, activar: L, sugerir: L, carpeta: L, copiar: L,
    eliminar: C('Borrar ese agente o skill de la biblioteca.')
  },
  /** Proveedores de IA para las terminales (las variables de entorno llegan tapadas). */
  proveedores: { listar: L, guardar: D, eliminar: C('Borrar ese proveedor de IA.') },
  /** El núcleo del Asistente: modelos, cuentas de suscripción, consumo, memoria, trazas, evals, permisos, comandos «/», programadas… */
  ia: {
    modelos: L, uso: L, usoPlan: L, bitacora: L,
    cuentaEstado: L, cuentaProveedor: L, cuentaIniciar: L, cuentaAgregar: L, cuentaActivar: L, cuentaAuto: L,
    cuentaCerrar: C('Cerrar la sesión de esa cuenta de suscripción en este equipo.'),
    cuentaQuitar: C('Quitar esa cuenta de suscripción de este equipo.'),
    mcpEstado: L, mcpReiniciar: L,
    memoriaListar: L, memoriaGuardar: L, memoriaEliminar: C('Borrar esa nota de la memoria del Asistente.'),
    trazasListar: L, trazaObtener: L, trazaEliminar: C('Borrar esa traza.'),
    evalsSuites: L, evalsEjecutar: L, evalsInformes: L,
    permisosListar: L, permisosEliminar: L, permisosAgregar: D,
    comandosListar: L, comandosEfectivos: L, comandosGuardar: D, comandosEliminar: C((e) => `Borrar el comando «/${s(e.nombre)}».`),
    programadasListar: L, programadasEjecutar: L, programadasDetener: L, programadasGuardar: D, programadasEliminar: C('Borrar esa tarea programada.'),
    worktreesListar: L,
    worktreeDescartar: C('Descartar la rama aislada (worktree) y sus cambios.'),
    worktreePublicar: C('Integrar en el proyecto los cambios de esa rama aislada.'),
    sesionesListar: L, traspasar: L, contextoUso: L, navegadorSesion: L, navegadorSesiones: D,
    sesionBorrar: C('Borrar esa conversación del Asistente.'),
    ajustesLeer: L,
    ajustesFijar: (e) => (e.autonomia === 'autonomo' ? C('Poner el Asistente en modo «Autónomo» (ejecuta comandos y edita sin preguntar).') : L)
  },
  /** Explorador y editor de archivos de cada proyecto (confinado a su carpeta). Escribir y leer secretos va desbloqueado. */
  archivos: {
    listar: L, listarTodos: L, estadoGit: L, abrirVscode: L, mostrar: L, rama: L,
    // Buscar devuelve trozos de cualquier archivo (también de los que tienen credenciales): como leer uno sensible, va desbloqueado.
    buscarTexto: D, contenidoGit: verArchivo,
    reemplazarTexto: C((e) => `Reemplazar «${s(e.consulta)}» por «${s(e.reemplazo)}» en ${Array.isArray(e.rutas) ? e.rutas.length : 0} archivo(s).`),
    leer: verArchivo,
    guardar: D, crear: D, renombrar: D, duplicar: D,
    borrar: C((e) => `Mover ${s(e.ruta)} a la papelera.`)
  },
  /** Configurar proyectos y grupos (como el panel del escritorio). */
  proyectos: {
    listar: L, validarRuta: L, sugerirRutas: L, agregar: L, moverGrupo: L, renombrar: L, cambiarCarpeta: L, cambiarModo: L,
    eliminar: C('Quitar el proyecto de este equipo (la carpeta no se borra).'),
    eliminarGrupo: C('Borrar el grupo de la cuenta (sus proyectos quedan sin grupo).')
  },
  /** Panel «Control desde el celular» del PC. */
  remoto: {
    estado: L,
    revocar: C('Desvincular ese celular: dejará de poder controlar este equipo.'),
    nuevoQr: C('Generar un código para vincular otro celular a este equipo.')
  },
  /** Cuenta del PC (sesiones abiertas, bóveda de secretos, cuentas guardadas en el equipo). */
  cuenta: {
    dispositivos: L, sincronizar: L, cuentasGuardadas: L, bovedaEstado: L, bovedaDesbloquear: L, bovedaCrear: L, bovedaBloquear: L,
    cerrarDispositivo: C('Cerrar la sesión de ese dispositivo.'),
    cerrarOtros: C('Cerrar la sesión en todos los demás dispositivos.'),
    bovedaCambiarFrase: C('Cambiar la frase de la bóveda de secretos.'),
    bovedaReiniciar: C('Reiniciar la bóveda: se borran los secretos sincronizados.')
  },
  /** «Acceso al equipo» del Asistente: ver es libre; cambiar dónde escribe o restaurar un archivo, con contraseña. */
  acceso: {
    estado: L, respaldos: L,
    guardar: C('Cambiar hasta dónde llega el Asistente en este equipo (carpetas con escritura, aislamiento y respaldos).'),
    restaurar: C('Devolver un archivo a su copia de respaldo (lo actual también se respalda).')
  },
  /** «Controlar Odesk desde otros asistentes» (Claude Code, Claude Desktop, Cursor, VS Code). */
  mcpExterno: { estado: L, instalar: L, quitar: L },
  /** Chrome real del usuario (extensión emparejada). */
  chrome: {
    estado: L, activar: L, emparejar: L, cancelarEmparejar: L,
    olvidar: C('Olvidar la extensión de Chrome emparejada.'),
    quitarSitio: L
  },
  /** Navegador integrado del PC: servidores locales detectados (las acciones van por las herramientas `navegador_*`). */
  navegador: { puertos: L },
  /** Dictado por voz del chat del celular: se transcribe en el PC (Whisper local) y el texto vuelve al campo, sin enviarse. */
  voz: { estado: L, transcribir: L }
}

/** Política de una operación (`undefined` = no permitida desde el celular). */
export function politicaRemota(modulo: string, op: string, entrada: E): Politica | undefined {
  const m = Object.hasOwn(MODULOS_REMOTOS, modulo) ? MODULOS_REMOTOS[modulo] : undefined
  const r = m && Object.hasOwn(m, op) ? m[op] : undefined
  if (!r) return undefined
  return typeof r === 'function' ? r(entrada) : r
}

export function avisoPolitica(p: Politica, entrada: E): string {
  return p.nivel === 'contrasena' ? (typeof p.aviso === 'function' ? p.aviso(entrada) : p.aviso) : ''
}

/** Herramientas `navegador_*` del MCP `odesk` que el celular puede usar (con desbloqueo: la página puede tener sesiones abiertas). */
export const NAVEGADOR_REMOTO: ReadonlySet<string> = new Set([
  'navegador_abrir', 'navegador_ventanas', 'navegador_ir', 'navegador_instantanea', 'navegador_clic', 'navegador_escribir',
  'navegador_tecla', 'navegador_seleccionar', 'navegador_desplazar', 'navegador_captura', 'navegador_consola', 'navegador_red',
  'navegador_cerrar', 'navegador_tamano', 'navegador_esperar', 'navegador_pasar_raton'
])
