import type { AccionIa, ClienteMcpExterno, EstadoMcpExterno } from './control-app'
import type { EstadoControlPc } from './control-pc'
import type { AvisoExterno, EstadoRemoto, NombreOperacionRemoto, OperacionesRemoto } from './remoto'
import type { NombreOperacionAcceso, OperacionesAcceso } from './acceso-equipo'
import type { AvisoEnVivo, InstantaneaEnVivo } from './core/en-vivo'
import type { DecisionHumana, EjecucionIniciada, EventoAgente, InfoServidorMcp, InfoWorktree, ResultadoPublicar, SolicitudAgente } from './core/agente'
import type { InfoSuite, InformeEval, ResultadoEvals } from './core/evals'
import type { ResumenTraza, Traza } from './core/traza'
import type { CambioArchivo, EntradaArchivo, MarcaGit, ResultadoGuardar, ResultadoImagen, ResultadoLeer } from './archivos'
import type { OpcionesBusquedaProyecto, ResultadoBusquedaProyecto, ResultadoReemplazoProyecto } from './busqueda-proyecto'
import type { Adjunto } from './core/adjuntos'
import type { ComandoUsuario } from './core/comandos'
import type { NuevaRegla, ReglaPermiso } from './core/permisos'
import type { ContextoUso, InfoModelo, ResumenUso } from './core/uso'
import type { EstadoCuenta, ProveedorModelo } from './core/cuenta'
import type { NombreOperacionTareas, OperacionesTareas } from './tareas'
import type { NombreOperacionGit, OperacionesGit } from './versiones'
import type { EstadoZoom } from './zoom'
import type { NombreOperacionApi, OperacionesApi } from './api'
import type { EstadoArranque, NombreOperacionArranque, OperacionesArranque, TerminalArranque } from './arranque'
import type { NombreOperacionNgrok, OperacionesNgrok, TunelNgrok } from './ngrok'
import type { DatosCompilacion, EventoCompilaciones, NombreOperacionCompilaciones, OperacionesCompilaciones } from './compilaciones'
import type { EventoVideos, NombreOperacionVideos, OperacionesVideos } from './videos'
import type { EstadoVoz, ResultadoVoz } from './voz'
import type { NombreOperacionCredenciales, OperacionesCredenciales } from './credenciales'
import type { NombreOperacionEquipos, OperacionesEquipos } from './equipos'
import type { NombreOperacionNotas, OperacionesNotas } from './notas'
import type { EstadoChrome, NombreOperacionChrome, OperacionesChrome } from './chrome'
import type { EventoChat, NombreOperacionChat, OperacionesChat } from './chat'
import type { NombreOperacionGitHub, OperacionesGitHub } from './github'
import type { NombreOperacionHistorial, OperacionesHistorial } from './historial'
import type { AccionNavegador, AccionSesionesNavegador, EstadoNavegador, OrdenBarra, ResumenSesionesNavegador, ServidorLocal } from './navegador'
import type { ResumenSesion, SesionGuardada, TurnoGuardado } from './core/sesion'
import type { OperacionProgramadas, TareaProgramada } from './programadas'
import type { EntradaMemoria, NuevaEntradaMemoria } from './core/memoria'
import type { AjustesAsistente } from './ajustes'
import type { SugerenciaRecurso } from './sugerencias-agentes'
import type { EntradaBitacora } from './bitacora-asistente'
import type { BibliotecaAgentes, DatosProyectos, Proveedor, ProveedorEstado, Recurso, TipoRecurso } from './modelos'
import type { CredencialesSesion, EstadoSesion, NombreOperacionCuenta, OperacionesCuenta, ResultadoSesion } from './sesion'
import type { NombreOperacionPin, OperacionesPin } from './pin'

export const Canales = {
  sesionEstado: 'sesion:estado',
  sesionIniciar: 'sesion:iniciar',
  sesionCerrar: 'sesion:cerrar',
  sesionGoogle: 'sesion:google',
  sesionGoogleDisponible: 'sesion:google-disponible',
  sesionServidor: 'sesion:servidor',
  sesionCuenta: 'sesion:cuenta',
  sesionPerdida: 'sesion:perdida',
  sesionPin: 'sesion:pin',
  agentesListar: 'agentes:listar',
  agentesGuardar: 'agentes:guardar',
  agentesEliminar: 'agentes:eliminar',
  agentesActivar: 'agentes:activar',
  agentesCarpeta: 'agentes:carpeta',
  agentesCopiar: 'agentes:copiar',
  agentesSugerir: 'agentes:sugerir',
  proveedoresListar: 'proveedores:listar',
  proveedoresGuardar: 'proveedores:guardar',
  proveedoresEliminar: 'proveedores:eliminar',
  proyectosListar: 'proyectos:listar',
  proyectosCaidos: 'proyectos:caidos',
  proyectosConexion: 'proyectos:conexion',
  proyectosValidarRuta: 'proyectos:validar-ruta',
  proyectosAgregar: 'proyectos:agregar',
  proyectosElegirCarpetas: 'proyectos:elegir-carpetas',
  proyectosSugerirRutas: 'proyectos:sugerir-rutas',
  proyectosEliminar: 'proyectos:eliminar',
  proyectosCambiarCarpeta: 'proyectos:cambiar-carpeta',
  proyectosMoverGrupo: 'proyectos:mover-grupo',
  proyectosRenombrar: 'proyectos:renombrar',
  proyectosFijarMovil: 'proyectos:fijar-movil',
  grupoEliminar: 'grupo:eliminar',
  proyectosCambiarModo: 'proyectos:cambiar-modo',
  terminalCrear: 'terminal:crear',
  terminalEscribir: 'terminal:escribir',
  terminalRedimensionar: 'terminal:redimensionar',
  terminalCerrar: 'terminal:cerrar',
  terminalAdjuntar: 'terminal:adjuntar',
  registroEnviar: 'registro:enviar',
  ajustesLeer: 'ajustes:leer',
  ajustesFijar: 'ajustes:fijar',
  terminalEnShell: 'terminal:en-shell',
  terminalOcupada: 'terminal:ocupada',
  terminalHistorialComandos: 'terminal:historial-comandos',
  terminalRegistrarComando: 'terminal:registrar-comando',
  ventanaSeparar: 'ventana:separar',
  ventanaTomar: 'ventana:tomar',
  ventanaDevolver: 'ventana:devolver',
  ventanaRecibir: 'ventana:recibir',
  ventanaCerrarHijas: 'ventana:cerrar-hijas',
  ventanaHijaPerdida: 'ventana:hija-perdida',
  zoomCambio: 'zoom:cambio',
  coreEjecutar: 'core:ejecutar',
  coreCancelar: 'core:cancelar',
  coreLateral: 'core:lateral',
  coreContextoUso: 'core:contexto-uso',
  coreRebobinar: 'core:rebobinar',
  coreMcpEstado: 'core:mcp-estado',
  coreMcpReiniciar: 'core:mcp-reiniciar',
  coreEvento: 'core:evento',
  coreExterna: 'core:externa',
  /** Ejecuciones del Asistente en vivo (todas: cualquier chat del escritorio y el celular): instantánea y avisos a todas las ventanas. */
  coreVivas: 'core:vivas',
  coreVivo: 'core:vivo',
  coreResponder: 'core:responder',
  coreSudoVerificar: 'core:sudo-verificar',
  coreWorktreesListar: 'core:worktrees-listar',
  coreWorktreeDescartar: 'core:worktree-descartar',
  coreWorktreePublicar: 'core:worktree-publicar',
  coreTrazasListar: 'core:trazas-listar',
  coreTrazaObtener: 'core:traza-obtener',
  coreTrazaEliminar: 'core:traza-eliminar',
  coreEvalsSuites: 'core:evals-suites',
  coreEvalsEjecutar: 'core:evals-ejecutar',
  coreEvalsInformes: 'core:evals-informes',
  coreModelosListar: 'core:modelos-listar',
  coreCuentaEstado: 'core:cuenta-estado',
  coreCuentaProveedor: 'core:cuenta-proveedor',
  coreCuentaIniciar: 'core:cuenta-iniciar',
  coreCuentaCerrar: 'core:cuenta-cerrar',
  tareasOperar: 'tareas:operar',
  gitOperar: 'git:operar',
  gitVigilar: 'git:vigilar',
  gitCambios: 'git:cambios',
  apiOperar: 'api:operar',
  githubOperar: 'github:operar',
  equiposOperar: 'equipos:operar',
  chromeOperar: 'chrome:operar',
  chromeEstado: 'chrome:estado',
  chatOperar: 'chat:operar',
  notasOperar: 'notas:operar',
  /** Control desde el celular: panel de vinculación (QR), celulares vinculados y actividad. */
  remotoOperar: 'remoto:operar',
  /** «Controlar otro PC»: si se puede mostrar la app de control (interfaz) y lo que pide ella desde su `<webview>` (`preload/control-pc.ts`). */
  controlPcEstado: 'control-pc:estado',
  controlPcInicial: 'control-pc:inicial',
  controlPcGuardarVinculos: 'control-pc:guardar-vinculos',
  /** Cada PC remoto puede tener su propia ventana (una por PC): abrirla o traerla al frente, cerrar la suya, y main → app de control: qué cambió. */
  controlPcAbrirVentana: 'control-pc:abrir-ventana',
  controlPcCerrarVentana: 'control-pc:cerrar-ventana',
  controlPcCambio: 'control-pc:cambio',
  /** «Acceso al equipo» del Asistente: carpetas permitidas, aislamiento de comandos y respaldos. */
  accesoOperar: 'acceso:operar',
  /** main → interfaz: cambió el estado del control remoto. */
  remotoEstado: 'remoto:estado',
  /** main → interfaz: lo que el servidor del chat empuja (mensajes, acuses, presencia, llamadas) y el estado de la conexión. */
  chatEvento: 'chat:evento',
  credencialesOperar: 'credenciales:operar',
  arranqueOperar: 'arranque:operar',
  /** Cuentas de ngrok y túneles de los servicios (`OperacionesNgrok`). */
  ngrokOperar: 'ngrok:operar',
  /** main → vista: cambio de estado del túnel de un servicio (abriendo, abierto, reconectando, error, cerrado). */
  ngrokEstado: 'ngrok:estado',
  vozEstado: 'voz:estado',
  vozTranscribir: 'voz:transcribir',
  /** main → ventana principal: decodificar a PCM 16 kHz el audio que dictó un celular; la respuesta vuelve por `vozDecodificarRespuesta`. */
  vozDecodificarPedir: 'voz:decodificar-pedir',
  vozDecodificarRespuesta: 'voz:decodificar-respuesta',
  arranqueEstado: 'arranque:estado',
  /** Compilaciones de apps móviles: operaciones tipadas (`OperacionesCompilaciones`), estado y salida de la terminal de cada una. */
  compilacionesOperar: 'compilaciones:operar',
  compilacionesEvento: 'compilaciones:evento',
  compilacionesDatos: 'compilaciones:datos',
  videosOperar: 'videos:operar',
  videosEvento: 'videos:evento',
  arranqueTerminal: 'arranque:terminal',
  /** main → interfaz: un asistente maneja Odesk por MCP (abrir proyecto, mostrar terminal, mandar mensaje al Asistente…). */
  iaAccion: 'ia:accion',
  notificacionMostrar: 'notificacion:mostrar',
  notificacionClic: 'notificacion:clic',
  mcpExterno: 'mcp:externo',
  historialOperar: 'historial:operar',
  navegadorAbrir: 'navegador:abrir',
  navegadorAccion: 'navegador:accion',
  navegadorObtener: 'navegador:obtener',
  navegadorEstado: 'navegador:estado',
  navegadorOrden: 'navegador:orden',
  navegadorPuertos: 'navegador:puertos',
  navegadorExterno: 'navegador:externo',
  tareasCambio: 'tareas:cambio',
  coreCuentaAgregar: 'core:cuenta-agregar',
  coreCuentaQuitar: 'core:cuenta-quitar',
  coreCuentaActivar: 'core:cuenta-activar',
  coreCuentaAuto: 'core:cuenta-auto',
  coreUsoObtener: 'core:uso-obtener',
  coreUso: 'core:uso',
  coreUsoPlan: 'core:uso-plan',
  coreBitacora: 'core:bitacora',
  coreBitacoraCarpeta: 'core:bitacora-carpeta',
  coreAdjuntoSubir: 'core:adjunto-subir',
  coreAdjuntoLeer: 'core:adjunto-leer',
  coreAdjuntoEliminar: 'core:adjunto-eliminar',
  coreComandosListar: 'core:comandos-listar',
  coreComandosEfectivos: 'core:comandos-efectivos',
  coreComandosGuardar: 'core:comandos-guardar',
  coreComandosEliminar: 'core:comandos-eliminar',
  coreComandoEjecutar: 'core:comando-ejecutar',
  corePermisosListar: 'core:permisos-listar',
  corePermisosAgregar: 'core:permisos-agregar',
  corePermisosEliminar: 'core:permisos-eliminar',
  coreSesionesListar: 'core:sesiones-listar',
  coreSesionObtener: 'core:sesion-obtener',
  coreTraspasar: 'core:traspasar',
  coreRamificar: 'core:ramificar',
  coreProgramadas: 'core:programadas',
  coreSesionTranscripcion: 'core:sesion-transcripcion',
  coreSesionBorrar: 'core:sesion-borrar',
  coreNavegadorSesion: 'core:navegador-sesion',
  coreNavegadorSesiones: 'core:navegador-sesiones',
  coreMemoriaListar: 'core:memoria-listar',
  coreMemoriaGuardar: 'core:memoria-guardar',
  coreMemoriaEliminar: 'core:memoria-eliminar',
  terminalDatos: 'terminal:datos',
  terminalSalida: 'terminal:salida'
} as const

/** Canales del editor de archivos integrado. */
export const CanalesArchivos = {
  listar: 'archivos:listar',
  listarTodos: 'archivos:listar-todos',
  leer: 'archivos:leer',
  guardar: 'archivos:guardar',
  crear: 'archivos:crear',
  renombrar: 'archivos:renombrar',
  borrar: 'archivos:borrar',
  duplicar: 'archivos:duplicar',
  rutaAbsoluta: 'archivos:ruta-absoluta',
  mostrar: 'archivos:mostrar',
  abrirVscode: 'archivos:abrir-vscode',
  estadoGit: 'archivos:estado-git',
  buscarTexto: 'archivos:buscar-texto',
  reemplazarTexto: 'archivos:reemplazar-texto',
  contenidoGit: 'archivos:contenido-git',
  rama: 'archivos:rama',
  leerImagen: 'archivos:leer-imagen',
  vigilar: 'archivos:vigilar',
  cambio: 'archivos:cambio'
} as const

export interface OpcionesTerminal {
  cwd?: string
  proveedorId?: string // si se indica, se ejecuta su comando al abrir
  proyectoId?: string // si es Claude, se le cargan los agentes y skills activos de este proyecto
  cols: number
  rows: number
}

export interface SalidaTerminal {
  id: string
  codigo: number
}

export interface DatosTerminal {
  id: string
  datos: string
  fin: number // posición acumulada de la salida tras este trozo (para no duplicar al adjuntar)
}

export interface HistorialTerminal {
  texto: string
  fin: number // el historial incluye la salida hasta esta posición
  /** El proceso ya no existe (terminó mientras pasaba de una ventana a otra): no hay nada que adjuntar. */
  terminada?: boolean
}

export interface NuevoProyecto {
  nombre: string
  ruta: string // absoluta, relativa al home, o con ~
  /** Es una app móvil (por defecto, no). */
  movil?: boolean
}

export interface SolicitudAgregar {
  /** `compartido` (por defecto): se registra en la cuenta, con `.odesk/project.json` y seguimiento remoto. `local`: solo en este equipo, sin nada de eso. */
  modo?: 'compartido' | 'local'
  grupoId?: string // grupo existente
  grupoNuevo?: string // o nombre de grupo a crear
  proyectos: NuevoProyecto[]
}

export interface ErrorProyecto {
  indice: number
  mensaje: string
}

export interface ValidacionRuta {
  ok: boolean
  ruta: string // ruta absoluta resuelta
  mensaje?: string // motivo si no es válida
}

export type ResultadoProveedor = { ok: true; proveedores: ProveedorEstado[] } | { ok: false; mensaje: string }

/** Lo que puede contener una pestaña de una celda. */
export type TipoCelda = 'terminal' | 'asistente' | 'archivos'

/** Pestaña duplicada dentro de una celda (la original de cada tipo no se guarda aquí). `n` es su número (2, 3, 4) y solo las terminales tienen `ptyId`. */
export interface PestanaExtra {
  id: string
  tipo: TipoCelda
  n: number
  ptyId?: string
}

/** Pestaña que se pasa a una ventana nueva: las terminales siguen vivas (mismo pty). */
export interface PayloadVentana {
  ventanaId: string // id de la pestaña de origen (clave del grupo)
  nombre: string
  modo: 'rejilla' | 'pestanas'
  terminales: { id: string; titulo: string; ptyId?: string; cwd?: string; proveedorId?: string; proyectoId?: string; vista?: TipoCelda; extras?: PestanaExtra[]; extraActiva?: string; sesiones?: Record<string, string> }[]
  /** Solo se separó una celda: título de la ventana (el `nombre` sigue siendo el de la pestaña a la que vuelve). */
  titulo?: string
  /** Posición que tenía la celda en su pestaña: al devolverla vuelve a ese sitio. */
  posicion?: number
  /** Se separó una celda o una pestaña suya (no la pestaña entera): si se cierra su padre en la principal, se cierra con él. */
  hija?: boolean
  /** Solo una pestaña de una celda (Terminal, Asistente o Archivos): vuelve a esa celda, a su sitio. */
  suelta?: PestanaSuelta
  /** Tamaño inicial de la ventana (el que tenía en pantalla); después se ajusta libremente. */
  tam?: { ancho: number; alto: number }
}

/** Pestaña de una celda abierta sola en otra ventana. `pestana`: el tipo si es la original, el id de la duplicada si no. */
export interface PestanaSuelta {
  celda: string
  pestana: string
  tipo: TipoCelda
  n?: number
  tituloCelda: string
}

/** Qué ventanas hijas cerrar porque se cerró su padre en la principal (una pestaña o unas celdas). */
export interface CierreHijas {
  ventanaId?: string
  celdas?: string[]
}

export type ResultadoRecurso = { ok: true; biblioteca: BibliotecaAgentes } | { ok: false; mensaje: string }

/** Agente (`.claude/agents/<clave>`) o skill (`.claude/skills/<clave>/`) que trae la carpeta de un proyecto. */
export interface RecursoCarpeta {
  tipo: TipoRecurso
  clave: string // nombre del archivo (agente) o de la carpeta (skill)
  nombre: string
  descripcion: string
}

export interface SolicitudCopia {
  origenId: string
  destinoId: string
  items: { tipo: TipoRecurso; clave: string }[]
  /** Por defecto lo que ya existe en el destino no se toca. */
  sobrescribir?: boolean
}

export interface ResultadoCopia {
  tipo: TipoRecurso
  clave: string
  estado: 'copiado' | 'existe' | 'error'
  mensaje?: string
}

export interface CambioConexion {
  proyectoIds: string[]
  conectada: boolean
  mensaje: string
}

export interface DestinoActivacion {
  tipo: 'proyecto' | 'grupo'
  id: string
}

/** Si hay errores no se agrega nada (todo o nada). */
export interface ResultadoAgregar {
  datos: DatosProyectos
  errores: ErrorProyecto[]
  /** Ids de carpetas que ya eran un proyecto de la cuenta (traían `.odesk/project.json`): se retomaron en vez de crearse. */
  reanudados?: string[]
  /** Cosas que el usuario debe saber o hacer (p. ej. subir `.odesk/project.json` a git). */
  avisos?: string[]
}

/** API expuesta en window.api por el preload. */
export interface ApiCentro {
  /** Zoom de la interfaz (Ctrl + / − / 0): cada cambio avisa para mostrar el porcentaje. */
  zoom: {
    onCambio(cb: (e: EstadoZoom) => void): () => void
  }
  /** Editor de archivos de un proyecto: todo queda confinado a su carpeta. */
  archivos: {
    /** Contenido de una carpeta (ruta relativa; vacía = raíz): carpetas primero, sin `.git` ni `node_modules`. */
    listar(proyectoId: string, ruta?: string): Promise<EntradaArchivo[]>
    /** Rutas de todos los archivos del proyecto (para el buscador): respeta `.gitignore` si es un repositorio. */
    listarTodos(proyectoId: string): Promise<string[]>
    leer(proyectoId: string, ruta: string): Promise<ResultadoLeer>
    /** Guarda de forma atómica; con `mtimeEsperado` no pisa un archivo que cambió en disco (devuelve `conflicto`). */
    guardar(proyectoId: string, ruta: string, contenido: string, mtimeEsperado?: number): Promise<ResultadoGuardar>
    crear(proyectoId: string, ruta: string, tipo: 'archivo' | 'carpeta'): Promise<void>
    renombrar(proyectoId: string, desde: string, hasta: string): Promise<void>
    /** A la papelera del sistema (recuperable). */
    borrar(proyectoId: string, ruta: string): Promise<void>
    /** Copia el elemento junto al original con un nombre libre; devuelve la ruta nueva. */
    duplicar(proyectoId: string, ruta: string): Promise<string>
    /** Ruta absoluta en disco de un elemento ('' = raíz del proyecto). */
    rutaAbsoluta(proyectoId: string, ruta: string): Promise<string>
    /** Lo muestra en el explorador de archivos del sistema. */
    mostrar(proyectoId: string, ruta: string): Promise<void>
    /** Abre la carpeta del proyecto en una ventana nueva de VS Code (`code`, `code-insiders` o `codium`). */
    abrirVscode(proyectoId: string): Promise<{ ok: boolean; mensaje?: string }>
    estadoGit(proyectoId: string): Promise<Record<string, MarcaGit>>
    /** Busca en todos los archivos de texto del proyecto (respeta `.gitignore`; tope de 2000 coincidencias). */
    buscarTexto(proyectoId: string, consulta: string, opciones: OpcionesBusquedaProyecto): Promise<ResultadoBusquedaProyecto>
    /** Reemplaza en esos archivos y los guarda (cada uno queda en el historial local). */
    reemplazarTexto(proyectoId: string, consulta: string, opciones: OpcionesBusquedaProyecto, reemplazo: string, rutas: string[]): Promise<ResultadoReemplazoProyecto>
    /** Contenido del archivo en `HEAD`; null si no está versionado o no es un repositorio. */
    contenidoGit(proyectoId: string, ruta: string): Promise<string | null>
    /** Rama actual; null si no es un repositorio. */
    rama(proyectoId: string): Promise<string | null>
    /** Imagen como data URL (tope 10 MB) para la vista previa. */
    leerImagen(proyectoId: string, ruta: string): Promise<ResultadoImagen>
    /** Carpetas cuyos cambios en disco se quieren recibir (sustituye a las anteriores de este proyecto en esta ventana). */
    vigilar(proyectoId: string, carpetas: string[]): Promise<void>
    onCambio(cb: (c: CambioArchivo) => void): () => void
  }
  core: {
    /** Lanza el agente. El progreso y el resultado llegan por onEvento. */
    ejecutar(solicitud: SolicitudAgente): Promise<EjecucionIniciada>
    /** Pregunta lateral: se responde ya, en paralelo, con el contexto de la ejecución en marcha, sin interrumpirla (solo suscripción). */
    lateral(ejecucionId: string, prompt: string, adjuntos?: string[]): Promise<EjecucionIniciada>
    /** Uso real del contexto de una conversación (lo informa el CLI; solo mientras su proceso sigue vivo, si no `undefined`). */
    contextoUso(sesionId: string): Promise<ContextoUso | undefined>
    /** Deshace los cambios de archivos que hizo la IA desde un mensaje del usuario (`soloVer`: solo dice cuáles cambiarían). */
    rebobinar(sesionId: string, mensajeId: string, soloVer: boolean): Promise<{ puede: boolean; archivos: string[]; error?: string }>
    /** Responde a una `solicitud_humana` (aprobar/rechazar un plan o un resultado). */
    responder(solicitudId: string, decision: DecisionHumana): Promise<boolean>
    /** Verifica la contraseña de administrador de una solicitud `sudo` y la deja lista para ese comando (no se guarda). */
    sudoVerificar(solicitudId: string, password: string): Promise<{ ok: true } | { ok: false; motivo: 'incorrecta' | 'no-disponible' | 'expirada' }>
    worktreesListar(proyectoId: string): Promise<InfoWorktree[]>
    /** Elimina el worktree y su rama (se pierde lo no integrado): la UI debe confirmarlo. */
    worktreeDescartar(proyectoId: string, id: string): Promise<InfoWorktree[]>
    /** `git push` de la rama; pide confirmación humana por onEvento (solicitud_humana). */
    worktreePublicar(proyectoId: string, id: string): Promise<ResultadoPublicar>
    /** Observabilidad: trazas de ejecuciones (prompts, herramientas, tiempos y tokens), más recientes primero. */
    trazasListar(limite?: number): Promise<ResumenTraza[]>
    trazaObtener(id: string): Promise<Traza | undefined>
    trazaEliminar(id: string): Promise<void>
    /** Evals: suites disponibles, ejecución (puede tardar minutos y consume tokens) e historial de informes. */
    evalsSuites(): Promise<InfoSuite[]>
    evalsEjecutar(suiteId: string, casos?: string[]): Promise<ResultadoEvals>
    evalsInformes(suiteId: string): Promise<InformeEval[]>
    /** Modelos disponibles para la clave (con su ventana de contexto); si la API no responde, los conocidos. */
    modelos(): Promise<InfoModelo[]>
    /** Cuenta con la que se paga el modelo: proveedor elegido (suscripción por defecto) y estado de la sesión. */
    cuentaEstado(): Promise<EstadoCuenta>
    cuentaProveedor(proveedor: ProveedorModelo): Promise<EstadoCuenta>
    /** Abre el navegador para iniciar sesión con la cuenta de Claude (correo, Google o SSO); resuelve al terminar. */
    cuentaIniciarSesion(id?: string): Promise<EstadoCuenta>
    cuentaCerrarSesion(id?: string): Promise<EstadoCuenta>
    /** Crea una cuenta de suscripción (carpeta propia, aislada) y la activa; falta iniciar sesión en ella. */
    cuentaAgregar(nombre: string): Promise<EstadoCuenta>
    cuentaQuitar(id: string): Promise<EstadoCuenta>
    cuentaActivar(id: string): Promise<EstadoCuenta>
    /** Cambiar solo a otra cuenta cuando la activa llega a su límite de uso. */
    cuentaCambioAutomatico(activo: boolean): Promise<EstadoCuenta>
    /** Consumo de esta aplicación hoy y límites de tasa que informa la API. */
    uso(): Promise<ResumenUso>
    /** Consulta ya el uso del plan de suscripción (botón «actualizar»). */
    usoPlan(): Promise<ResumenUso>
    /** Bitácora local del Asistente: consumo por mensaje y fallos de los últimos `dias` días (1–30), lo más reciente primero. */
    bitacora(dias: number): Promise<EntradaBitacora[]>
    /** Abre la carpeta donde se guardan esos registros. */
    bitacoraCarpeta(): Promise<void>
    /** Cambios en el consumo en tiempo real (tras cada llamada al modelo). */
    onUso(cb: (r: ResumenUso) => void): () => void
    /** Valida y guarda un archivo (imagen, PDF o texto) para adjuntarlo a un mensaje; lanza con un motivo claro si no es admisible. */
    adjuntoSubir(nombre: string, datos: Uint8Array): Promise<Adjunto>
    /** Contenido de una imagen adjunta (para mostrar su miniatura). */
    adjuntoLeer(id: string): Promise<{ mime: string; base64: string } | undefined>
    adjuntoEliminar(id: string): Promise<void>
    /** Comandos propios (`/nombre`). `ambito` vacío = globales. */
    comandosListar(ambito?: string): Promise<ComandoUsuario[]>
    /** Los de un proyecto más los globales (el del proyecto manda). */
    comandosEfectivos(proyectoId?: string): Promise<ComandoUsuario[]>
    comandosGuardar(comando: ComandoUsuario, ambito?: string): Promise<ComandoUsuario[]>
    comandosEliminar(nombre: string, ambito?: string): Promise<ComandoUsuario[]>
    /** Ejecuta un comando propio de tipo `ejecutable`; el resultado llega por onEvento (`comando_salida`). */
    comandoEjecutar(proyectoId: string, nombre: string, argumentos: string): Promise<{ ejecucionId: string }>
    /** Reglas de permisos persistentes. `ambito` vacío = globales (valen para todos los proyectos). */
    permisosListar(ambito?: string): Promise<ReglaPermiso[]>
    permisosAgregar(regla: NuevaRegla, ambito?: string): Promise<ReglaPermiso[]>
    permisosEliminar(id: string, ambito?: string): Promise<ReglaPermiso[]>
    /** Historial: conversaciones guardadas (del proyecto, o de todos si se omite), más recientes primero. */
    sesionesListar(proyectoId?: string): Promise<ResumenSesion[]>
    /** Lo que se veía en pantalla en una conversación guardada, para retomarla. */
    sesionObtener(sesionId: string): Promise<SesionGuardada | undefined>
    /** Resume una conversación para empezar otra con ese contexto (lo importante, compactado). */
    traspasar(sesionId: string): Promise<{ resumen: string; titulo: string; conModelo: boolean }>
    /** Resumen (sin modelo, al instante) de los turnos que se llevan a una conversación ramificada. */
    ramificar(turnos: TurnoGuardado[]): Promise<{ resumen: string }>
    /** Tareas programadas del Asistente (`listar` y `eliminar` devuelven la lista; `guardar` y `ejecutar`, la tarea). */
    programadas(o: OperacionProgramadas): Promise<TareaProgramada[] | TareaProgramada>
    /** Guarda lo que se ve en pantalla (turnos terminados) de una conversación. */
    sesionTranscripcion(sesionId: string, turnos: TurnoGuardado[], proyectoId?: string): Promise<void>
    /** Elimina una conversación del historial. */
    sesionBorrar(sesionId: string): Promise<void>
    /** Bytes de capturas/archivos del navegador de Playwright de la conversación; con `vaciar`, los borra y devuelve lo liberado. */
    navegadorSesion(sesionId: string, vaciar?: boolean): Promise<number>
    /** Sesiones (cookies) guardadas del navegador de Playwright de la IA, comunes a todas las conversaciones. */
    navegadorSesiones(accion?: AccionSesionesNavegador): Promise<ResumenSesionesNavegador>
    /** Memoria de largo plazo: proyectoId vacío = global (todos los proyectos). */
    memoriaListar(proyectoId?: string): Promise<EntradaMemoria[]>
    memoriaGuardar(entrada: NuevaEntradaMemoria, proyectoId?: string): Promise<EntradaMemoria[]>
    memoriaEliminar(id: string, proyectoId?: string): Promise<EntradaMemoria[]>
    cancelar(ejecucionId: string): Promise<void>
    mcpEstado(): Promise<InfoServidorMcp[]>
    /** Relee mcp.json y reconecta los servidores. */
    mcpReiniciar(): Promise<InfoServidorMcp[]>
    onEvento(cb: (e: EventoAgente) => void): () => void
    /** Ejecuciones lanzadas desde el celular (sus eventos llegan por `onEvento`) y solicitudes respondidas en otro sitio. */
    onExterna(cb: (a: AvisoExterno) => void): () => void
    /** Todas las ejecuciones en vivo (y las recién terminadas) con sus eventos; `seq` para descartar avisos ya incluidos. */
    vivas(): Promise<InstantaneaEnVivo>
    /** Avisos de esas ejecuciones (altas, eventos, olvidadas), vengan del chat que vengan. */
    onVivo(cb: (a: AvisoEnVivo) => void): () => void
  }
  /** Tareas de proyectos: una sola operación tipada (`OperacionesTareas`); la interfaz actúa como «usuario». */
  tareas: {
    operar<K extends NombreOperacionTareas>(op: K, entrada: OperacionesTareas[K]['entrada']): Promise<OperacionesTareas[K]['salida']>
    /** Algo cambió las tareas (la propia interfaz, o la IA por herramientas o MCP): hay que volver a leer. */
    onCambio(cb: () => void): () => void
  }
  /** Control de versiones con git: una sola operación tipada (`OperacionesGit`); main resuelve la carpeta del proyecto. */
  git: {
    operar<K extends NombreOperacionGit>(op: K, entrada: OperacionesGit[K]['entrada']): Promise<OperacionesGit[K]['salida']>
    /** Vigila (o deja de vigilar) los archivos del proyecto para esta ventana. */
    vigilar(proyectoId: string, activo: boolean): Promise<void>
    onCambios(cb: (proyectoId: string) => void): () => void
  }
  /** Historial local de versiones de los archivos de cada proyecto (independiente de git): consultar, comparar y restaurar. */
  historial: {
    operar<K extends NombreOperacionHistorial>(op: K, entrada: OperacionesHistorial[K]['entrada']): Promise<OperacionesHistorial[K]['salida']>
  }
  /** Dictado por voz: se transcribe en este equipo con Whisper (solo transcripción literal) y la interfaz deja el texto en el campo para editarlo, sin enviarlo. */
  voz: {
    /** Límites y si el modelo ya está descargado. */
    estado(): Promise<EstadoVoz>
    /** `pcm`: audio mono a 16 kHz (`MUESTREO_VOZ`). */
    /** `idioma`: uno de `IDIOMAS_VOZ` (por defecto español; un valor desconocido se ignora). */
    transcribir(pcm: Float32Array, duracionMs: number, idioma?: string): Promise<ResultadoVoz>
    /** Dictado desde el celular: main pide decodificar su audio (m4a…) a PCM mono 16 kHz. Solo lo atiende la ventana principal. */
    alPedirDecodificar(cb: (p: { id: string; audio: Uint8Array }) => void): () => void
    /** Respuesta a `alPedirDecodificar`: el PCM o, si falló, `null` y el motivo. */
    responderDecodificar(id: string, pcm: Float32Array | null, error?: string): Promise<void>
  }
  /** Notificaciones del sistema (el Asistente terminó de responder). Al pulsar una, la ventana vuelve al frente y `onClic` dice de qué chat era. */
  notificaciones: {
    mostrar(n: AvisoSistema): Promise<boolean>
    onClic(cb: (clave: string | undefined) => void): () => void
  }
  /** Un asistente maneja Odesk por MCP: main pide a la interfaz abrir, mostrar o mandar cosas. Y la instalación del MCP «odesk» en clientes externos. */
  ia: {
    onAccion(cb: (a: AccionIa) => void): () => void
    mcpExterno(op: 'estado' | 'instalar' | 'quitar', cliente?: ClienteMcpExterno): Promise<EstadoMcpExterno>
  }
  /** Comandos de arranque de cada proyecto: se lanzan en orden, esperando a que cada uno esté listo, y vigilando los puertos. */
  arranque: {
    operar<K extends NombreOperacionArranque>(op: K, entrada: OperacionesArranque[K]['entrada']): Promise<OperacionesArranque[K]['salida']>
    /** Cambio de estado de un comando (pendiente, arrancando, listo, error, detenido, omitido). */
    onEstado(cb: (e: EstadoArranque) => void): () => void
    /** main abrió la terminal de un comando: hay que mostrarla en la pestaña del proyecto. */
    onTerminal(cb: (t: TerminalArranque) => void): () => void
  }
  /** Exponer servicios con ngrok: cuentas (el token nunca llega aquí), ajuste de cada servicio y sus túneles. */
  ngrok: {
    operar<K extends NombreOperacionNgrok>(op: K, entrada: OperacionesNgrok[K]['entrada']): Promise<OperacionesNgrok[K]['salida']>
    onEstado(cb: (t: TunelNgrok) => void): () => void
  }
  /** Compilaciones de apps móviles (Expo / React Native): main abre la pty de cada una y la interfaz la adjunta (no muere al recargar). */
  compilaciones: {
    operar<K extends NombreOperacionCompilaciones>(op: K, entrada: OperacionesCompilaciones[K]['entrada']): Promise<OperacionesCompilaciones[K]['salida']>
    /** Cambió una compilación (estado, fase, artefacto…), se quitó del historial o cambiaron los ajustes. */
    onEvento(cb: (e: EventoCompilaciones) => void): () => void
    /** Salida de la terminal de una compilación (con `fin` acumulado, como `terminal:datos`). */
    onDatos(cb: (d: DatosCompilacion) => void): () => void
  }
  /** Videos tutoriales: guiones, grabación (Android, web, escritorio, archivo), voz, montaje en cola y exportación. */
  videos: {
    operar<K extends NombreOperacionVideos>(op: K, entrada: OperacionesVideos[K]['entrada']): Promise<OperacionesVideos[K]['salida']>
    /** Cambió un video, un trabajo de generación, la grabación en curso o los ajustes. */
    onEvento(cb: (e: EventoVideos) => void): () => void
  }
  /** Credenciales de prueba de este equipo (por proyecto o grupo): no se sincronizan. */
  credenciales: {
    operar<K extends NombreOperacionCredenciales>(op: K, entrada: OperacionesCredenciales[K]['entrada']): Promise<OperacionesCredenciales[K]['salida']>
  }
  /** Mis equipos: estado de git de cada proyecto en cada PC de la cuenta y proyectos de la cuenta que faltan clonar aquí. */
  equipos: {
    operar<K extends NombreOperacionEquipos>(op: K, entrada: OperacionesEquipos[K]['entrada']): Promise<OperacionesEquipos[K]['salida']>
  }
  /** Chrome real del usuario controlado por la IA (extensión «Odesk Code · Chrome»): emparejar, activar, sitios autorizados. */
  chrome: {
    operar<K extends NombreOperacionChrome>(op: K, entrada: OperacionesChrome[K]['entrada']): Promise<OperacionesChrome[K]['salida']>
    onEstado(cb: (e: EstadoChrome) => void): () => void
  }
  /** Notas personales de la cuenta (las mismas en todos los equipos y en la app móvil). Viven en el servidor. */
  notas: {
    operar<K extends NombreOperacionNotas>(op: K, entrada: OperacionesNotas[K]['entrada']): Promise<OperacionesNotas[K]['salida']>
  }
  /** Chat entre cuentas: contactos, mensajes, archivos, notas de voz y llamadas. El servidor lo guarda; el token nunca llega al renderer. */
  chat: {
    operar<K extends NombreOperacionChat>(op: K, entrada: OperacionesChat[K]['entrada']): Promise<OperacionesChat[K]['salida']>
    onEvento(cb: (e: EventoChat) => void): () => void
  }
  /** Control de este equipo desde el celular (vinculación por QR; todo cifrado de extremo a extremo). */
  remoto: {
    operar<K extends NombreOperacionRemoto>(op: K, entrada: OperacionesRemoto[K]['entrada']): Promise<OperacionesRemoto[K]['salida']>
    onEstado(cb: (e: EstadoRemoto) => void): () => void
  }
  /** «Controlar otro PC»: manejar otro Odesk de la cuenta desde esta ventana. */
  controlPc: {
    estado(): Promise<EstadoControlPc>
  }
  /** Hasta dónde llega el Asistente fuera del proyecto (carpetas con escritura, Bash aislado, copias de respaldo). */
  acceso: {
    operar<K extends NombreOperacionAcceso>(op: K, entrada: OperacionesAcceso[K]['entrada']): Promise<OperacionesAcceso[K]['salida']>
  }
  /** GitHub: cuenta (token cifrado), repositorios, clonar, publicar, pull requests, incidencias y CI. El token nunca llega al renderer. */
  github: {
    operar<K extends NombreOperacionGitHub>(op: K, entrada: OperacionesGitHub[K]['entrada']): Promise<OperacionesGitHub[K]['salida']>
  }
  /** Cliente API integrado (estilo Postman): las peticiones se ejecutan en main, sin CORS y con acceso a localhost. */
  api: {
    operar<K extends NombreOperacionApi>(op: K, entrada: OperacionesApi[K]['entrada']): Promise<OperacionesApi[K]['salida']>
  }
  /** Navegador integrado: una ventana con barra de direcciones y vista web aislada, para probar lo que se desarrolla. */
  navegador: {
    abrir(url: string): Promise<number>
    /** `captura` devuelve la imagen de la página; el resto, nada. */
    accion(id: number, accion: AccionNavegador): Promise<string | undefined>
    obtener(id: number): Promise<EstadoNavegador>
    onEstado(cb: (e: EstadoNavegador) => void): () => void
    /** Atajos pulsados con el foco en la página que necesitan la cabecera (Ctrl+L, Ctrl+F, Ctrl+H…). */
    onOrden(cb: (o: OrdenBarra) => void): () => void
    /** Servidores de desarrollo que están escuchando ahora mismo en esta máquina. */
    puertos(): Promise<ServidorLocal[]>
    /** Abre la dirección en el navegador del sistema. */
    externo(url: string): Promise<void>
  }
  sesion: {
    estado(): Promise<EstadoSesion>
    /** Entra con correo y contraseña; el token se guarda en el proceso principal. */
    iniciar(credenciales: CredencialesSesion): Promise<ResultadoSesion>
    /** Registro, verificación, recuperación y cambio de contraseña, cerrar en todos los equipos. */
    cuenta<K extends NombreOperacionCuenta>(op: K, entrada: OperacionesCuenta[K]['entrada']): Promise<OperacionesCuenta[K]['salida']>
    /** PIN de inicio opcional (4 cifras al abrir la app con la sesión ya iniciada): estado, desbloquear, crear, cambiar, quitar. */
    pin<K extends NombreOperacionPin>(op: K, entrada: OperacionesPin[K]['entrada']): Promise<OperacionesPin[K]['salida']>
    /** Abre el navegador del sistema con el login de Google y espera el resultado (hasta 3 min). */
    iniciarConGoogle(modo?: 'abrir' | 'copiar'): Promise<ResultadoSesion>
    /** ¿Tiene el servidor configurado el acceso con Google? (`false` también si no responde). */
    googleDisponible(): Promise<boolean>
    /** Cambia la dirección del servidor (se guarda en `servidor.json`) y cierra la sesión actual, que era de otro servidor. */
    fijarServidor(url: string): Promise<ResultadoSesion>
    /** El servidor rechazó el token (venció o se revocó): hay que volver al acceso. */
    onPerdida(cb: () => void): () => void
    cerrar(): Promise<EstadoSesion>
  }
  agentes: {
    listar(): Promise<BibliotecaAgentes>
    /** id vacío = crear */
    guardar(recurso: Recurso): Promise<ResultadoRecurso>
    eliminar(id: string): Promise<BibliotecaAgentes>
    /** Activa o desactiva un recurso compartido para un grupo o un proyecto. */
    activar(destino: DestinoActivacion, recursoId: string, activo: boolean): Promise<BibliotecaAgentes>
    /** Agentes y skills que hay en `.claude/` de un proyecto. */
    delProyecto(proyectoId: string): Promise<RecursoCarpeta[]>
    /** Copia agentes y skills de la carpeta de un proyecto a la de otro. */
    copiar(solicitud: SolicitudCopia): Promise<ResultadoCopia[]>
    /** Agentes y skills compartidos que encajan con el stack del proyecto (por sus archivos de dependencias) y aún no están activos. */
    sugerir(proyectoId: string): Promise<SugerenciaRecurso[]>
  }
  ventana: {
    /** Abre una ventana nueva con estas terminales (opcionalmente en la posición de pantalla indicada). */
    separar(payload: PayloadVentana, pos?: { x: number; y: number }): void
    /** En una ventana separada: recoge lo que se le pasó (una sola vez). */
    tomar(token: string): Promise<PayloadVentana | null>
    /** Devuelve las terminales a la ventana principal (como pestaña) y cierra esta ventana sin matar los procesos. */
    devolver(payload: PayloadVentana): void
    /** En la ventana principal: llegan terminales devueltas desde una ventana separada. */
    onRecibir(cb: (payload: PayloadVentana) => void): () => void
    /** Desde la principal: se cerró una pestaña o una celda; sus ventanas hijas se cierran también (y sus procesos terminan). */
    cerrarHijas(cierre: CierreHijas): void
    /** En la principal: una ventana con una pestaña suelta se cerró sin devolverla (se colgó): la pestaña vuelve a su celda vacía. */
    onHijaPerdida(cb: (suelta: PestanaSuelta & { ventanaId: string }) => void): () => void
  }
  proveedores: {
    listar(): Promise<ProveedorEstado[]>
    /** id vacío = crear. */
    guardar(proveedor: Proveedor): Promise<ResultadoProveedor>
    eliminar(id: string): Promise<ProveedorEstado[]>
  }
  proyectos: {
    listar(): Promise<DatosProyectos>
    /** Ids de los proyectos cuya carpeta (montaje de red/SSH) no responde ahora mismo. */
    caidos(): Promise<string[]>
    /** Una carpeta de red se cayó o volvió: la interfaz cierra las ventanas de esos proyectos y no deja abrirlos hasta que vuelva. */
    onConexion(cb: (cambio: CambioConexion) => void): () => void
    validarRuta(ruta: string): Promise<ValidacionRuta>
    agregar(solicitud: SolicitudAgregar): Promise<ResultadoAgregar>
    /** Diálogo nativo para elegir una o varias carpetas; devuelve [] si se cancela. */
    elegirCarpetas(): Promise<string[]>
    /** Carpetas que empiezan por lo escrito (autocompletado de rutas), hasta 30. */
    sugerirRutas(prefijo: string): Promise<string[]>
    eliminar(id: string): Promise<DatosProyectos>
    /** Cambia la carpeta de un proyecto de este equipo (por si te equivocaste al enlazarlo). Con `confirmar`, aunque pida confirmación (id viejo o remoto distinto). */
    cambiarCarpeta(id: string, ruta: string, confirmar?: boolean): Promise<{ datos: DatosProyectos; aviso?: string }>
    /** Pasa un proyecto a otro grupo (`null` = «Sin grupo»). */
    moverAGrupo(id: string, grupoId: string | null): Promise<DatosProyectos>
    /** Cambia el nombre de un proyecto (no se admiten nombres repetidos). */
    renombrar(id: string, nombre: string): Promise<DatosProyectos>
    /** Marca (o desmarca) un proyecto como de app móvil. */
    fijarMovil(id: string, movil: boolean): Promise<DatosProyectos>
    eliminarGrupo(id: string): Promise<DatosProyectos>
    /**
     * Pasa un grupo (o los proyectos «sin grupo», `grupoId = null`) a local (siguen en la cuenta con el id de este equipo y solo
     * este equipo los ve; se suelta su `.odesk/project.json` si no está versionado) o a remoto (los ven todos los equipos; se
     * escribe el enlace). No cambia ids.
     */
    cambiarModo(grupoId: string | null, modo: 'local' | 'remoto'): Promise<{ datos: DatosProyectos; avisos: string[] }>
  }
  /** Anota un suceso técnico (error de la interfaz…) en el registro local y, si hay sesión, en la cuenta. Nunca lanza. */
  registro: {
    enviar(e: { level?: 'error' | 'warn' | 'info'; kind: string; message: string; stack?: string; context?: Record<string, unknown> }): void
  }
  /** Modelo y autonomía del Asistente por proyecto (`global` o su UUID): se sincronizan con la cuenta. */
  ajustes: {
    leer(clave: string): Promise<AjustesAsistente>
    fijar(clave: string, cambios: { modelo?: string | null; autonomia?: string | null; esfuerzo?: string | null }): Promise<AjustesAsistente>
  }
  terminal: {
    crear(opciones: OpcionesTerminal): Promise<string>
    /** Toma el control de un pty existente: devuelve lo ya mostrado (para repintarlo) y desde ahí recibe sus datos. */
    adjuntar(ptyId: string, cols: number, rows: number): Promise<HistorialTerminal>
    escribir(id: string, datos: string): void
    redimensionar(id: string, cols: number, rows: number): void
    cerrar(id: string): void
    /** ¿Está el shell esperando una orden (y no un programa en primer plano)? Base de las sugerencias de historial. */
    enShell(id: string): Promise<boolean>
    /** ¿Hay un programa en primer plano (un servidor, un CLI…)? `false` si el proceso terminó o no se puede saber (Windows). Para avisar antes de cerrarla. */
    ocupada(id: string): Promise<boolean>
    /** Comandos escritos antes en las terminales, del más reciente al más antiguo. */
    historialComandos(): Promise<string[]>
    /** Guarda un comando recién ejecutado para sugerirlo después. */
    registrarComando(comando: string): void
    onDatos(cb: (e: DatosTerminal) => void): () => void
    onSalida(cb: (e: SalidaTerminal) => void): () => void
    /** Ruta en disco de un archivo arrastrado a la terminal (`webUtils.getPathForFile`; vacía si no viene del disco). No es IPC. */
    rutaDeArchivo(archivo: File): string
  }
}

/** Una notificación del sistema. `clave` identifica el chat de origen (la de `useAgente`; sin ella, la pantalla «Asistente»). */
export interface AvisoSistema {
  titulo: string
  cuerpo: string
  clave?: string
}
