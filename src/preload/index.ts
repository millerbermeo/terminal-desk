import type { AccionIa } from '@shared/control-app'
import type { AvisoExterno, EstadoRemoto } from '@shared/remoto'
import type { AvisoEnVivo } from '@shared/core/en-vivo'
import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { EstadoArranque, TerminalArranque } from '@shared/arranque'
import type { TunelNgrok } from '@shared/ngrok'
import type { DatosCompilacion, EventoCompilaciones } from '@shared/compilaciones'
import type { EventoVideos } from '@shared/videos'
import type { EstadoChrome } from '@shared/chrome'
import type { EventoChat } from '@shared/chat'
import type { CambioArchivo } from '@shared/archivos'
import type { EventoAgente } from '@shared/core/agente'
import type { ResumenUso } from '@shared/core/uso'
import type { EstadoNavegador, OrdenBarra } from '@shared/navegador'
import type { EstadoZoom } from '@shared/zoom'
import { Canales, CanalesArchivos as CA, type ApiCentro, type CambioConexion, type DatosTerminal, type PayloadVentana, type PestanaSuelta, type SalidaTerminal } from '@shared/ipc'

function suscribir<T>(canal: string, cb: (e: T) => void): () => void {
  const handler = (_: unknown, e: T): void => cb(e)
  ipcRenderer.on(canal, handler)
  return () => ipcRenderer.removeListener(canal, handler)
}

const api: ApiCentro = {
  zoom: {
    onCambio: (cb) => suscribir<EstadoZoom>(Canales.zoomCambio, cb)
  },
  archivos: {
    listar: (id, ruta) => ipcRenderer.invoke(CA.listar, id, ruta),
    listarTodos: (id) => ipcRenderer.invoke(CA.listarTodos, id),
    leer: (id, ruta) => ipcRenderer.invoke(CA.leer, id, ruta),
    guardar: (id, ruta, contenido, mtime) => ipcRenderer.invoke(CA.guardar, id, ruta, contenido, mtime),
    crear: (id, ruta, tipo) => ipcRenderer.invoke(CA.crear, id, ruta, tipo),
    renombrar: (id, desde, hasta) => ipcRenderer.invoke(CA.renombrar, id, desde, hasta),
    borrar: (id, ruta) => ipcRenderer.invoke(CA.borrar, id, ruta),
    duplicar: (id, ruta) => ipcRenderer.invoke(CA.duplicar, id, ruta),
    rutaAbsoluta: (id, ruta) => ipcRenderer.invoke(CA.rutaAbsoluta, id, ruta),
    mostrar: (id, ruta) => ipcRenderer.invoke(CA.mostrar, id, ruta),
    abrirVscode: (id) => ipcRenderer.invoke(CA.abrirVscode, id),
    estadoGit: (id) => ipcRenderer.invoke(CA.estadoGit, id),
    buscarTexto: (id, consulta, opciones) => ipcRenderer.invoke(CA.buscarTexto, id, consulta, opciones),
    reemplazarTexto: (id, consulta, opciones, reemplazo, rutas) => ipcRenderer.invoke(CA.reemplazarTexto, id, consulta, opciones, reemplazo, rutas),
    contenidoGit: (id, ruta) => ipcRenderer.invoke(CA.contenidoGit, id, ruta),
    rama: (id) => ipcRenderer.invoke(CA.rama, id),
    leerImagen: (id, ruta) => ipcRenderer.invoke(CA.leerImagen, id, ruta),
    vigilar: (id, carpetas) => ipcRenderer.invoke(CA.vigilar, id, carpetas),
    onCambio: (cb) => suscribir<CambioArchivo>(CA.cambio, cb)
  },
  core: {
    ejecutar: (solicitud) => ipcRenderer.invoke(Canales.coreEjecutar, solicitud),
    cancelar: (id) => ipcRenderer.invoke(Canales.coreCancelar, id),
    lateral: (ejecucionId, prompt, adjuntos) => ipcRenderer.invoke(Canales.coreLateral, ejecucionId, prompt, adjuntos),
    contextoUso: (sesionId) => ipcRenderer.invoke(Canales.coreContextoUso, sesionId),
    rebobinar: (sesionId, mensajeId, soloVer) => ipcRenderer.invoke(Canales.coreRebobinar, sesionId, mensajeId, soloVer),
    responder: (solicitudId, decision) => ipcRenderer.invoke(Canales.coreResponder, solicitudId, decision),
    sudoVerificar: (solicitudId, password) => ipcRenderer.invoke(Canales.coreSudoVerificar, solicitudId, password),
    worktreesListar: (proyectoId) => ipcRenderer.invoke(Canales.coreWorktreesListar, proyectoId),
    worktreeDescartar: (proyectoId, id) => ipcRenderer.invoke(Canales.coreWorktreeDescartar, proyectoId, id),
    worktreePublicar: (proyectoId, id) => ipcRenderer.invoke(Canales.coreWorktreePublicar, proyectoId, id),
    trazasListar: (limite) => ipcRenderer.invoke(Canales.coreTrazasListar, limite),
    trazaObtener: (id) => ipcRenderer.invoke(Canales.coreTrazaObtener, id),
    trazaEliminar: (id) => ipcRenderer.invoke(Canales.coreTrazaEliminar, id),
    evalsSuites: () => ipcRenderer.invoke(Canales.coreEvalsSuites),
    evalsEjecutar: (suiteId, casos) => ipcRenderer.invoke(Canales.coreEvalsEjecutar, suiteId, casos),
    evalsInformes: (suiteId) => ipcRenderer.invoke(Canales.coreEvalsInformes, suiteId),
    modelos: () => ipcRenderer.invoke(Canales.coreModelosListar),
    cuentaEstado: () => ipcRenderer.invoke(Canales.coreCuentaEstado),
    cuentaProveedor: (proveedor) => ipcRenderer.invoke(Canales.coreCuentaProveedor, proveedor),
    cuentaIniciarSesion: (id) => ipcRenderer.invoke(Canales.coreCuentaIniciar, id),
    cuentaCerrarSesion: (id) => ipcRenderer.invoke(Canales.coreCuentaCerrar, id),
    cuentaAgregar: (nombre) => ipcRenderer.invoke(Canales.coreCuentaAgregar, nombre),
    cuentaQuitar: (id) => ipcRenderer.invoke(Canales.coreCuentaQuitar, id),
    cuentaActivar: (id) => ipcRenderer.invoke(Canales.coreCuentaActivar, id),
    cuentaCambioAutomatico: (activo) => ipcRenderer.invoke(Canales.coreCuentaAuto, activo),
    uso: () => ipcRenderer.invoke(Canales.coreUsoObtener),
    usoPlan: () => ipcRenderer.invoke(Canales.coreUsoPlan),
    bitacora: (dias) => ipcRenderer.invoke(Canales.coreBitacora, dias),
    bitacoraCarpeta: () => ipcRenderer.invoke(Canales.coreBitacoraCarpeta),
    onUso: (cb) => suscribir<ResumenUso>(Canales.coreUso, cb),
    adjuntoSubir: (nombre, datos) => ipcRenderer.invoke(Canales.coreAdjuntoSubir, nombre, datos),
    adjuntoLeer: (id) => ipcRenderer.invoke(Canales.coreAdjuntoLeer, id),
    adjuntoEliminar: (id) => ipcRenderer.invoke(Canales.coreAdjuntoEliminar, id),
    comandosListar: (ambito) => ipcRenderer.invoke(Canales.coreComandosListar, ambito),
    comandosEfectivos: (proyectoId) => ipcRenderer.invoke(Canales.coreComandosEfectivos, proyectoId),
    comandosGuardar: (comando, ambito) => ipcRenderer.invoke(Canales.coreComandosGuardar, comando, ambito),
    comandosEliminar: (nombre, ambito) => ipcRenderer.invoke(Canales.coreComandosEliminar, nombre, ambito),
    comandoEjecutar: (proyectoId, nombre, argumentos) => ipcRenderer.invoke(Canales.coreComandoEjecutar, proyectoId, nombre, argumentos),
    permisosListar: (ambito) => ipcRenderer.invoke(Canales.corePermisosListar, ambito),
    permisosAgregar: (regla, ambito) => ipcRenderer.invoke(Canales.corePermisosAgregar, regla, ambito),
    permisosEliminar: (id, ambito) => ipcRenderer.invoke(Canales.corePermisosEliminar, id, ambito),
    sesionesListar: (proyectoId) => ipcRenderer.invoke(Canales.coreSesionesListar, proyectoId),
    sesionObtener: (id) => ipcRenderer.invoke(Canales.coreSesionObtener, id),
    traspasar: (id) => ipcRenderer.invoke(Canales.coreTraspasar, id),
    ramificar: (turnos) => ipcRenderer.invoke(Canales.coreRamificar, turnos),
    programadas: (o) => ipcRenderer.invoke(Canales.coreProgramadas, o),
    sesionTranscripcion: (id, turnos, proyectoId) => ipcRenderer.invoke(Canales.coreSesionTranscripcion, id, turnos, proyectoId),
    sesionBorrar: (id) => ipcRenderer.invoke(Canales.coreSesionBorrar, id),
    navegadorSesion: (id, vaciar) => ipcRenderer.invoke(Canales.coreNavegadorSesion, id, vaciar),
    navegadorSesiones: (accion) => ipcRenderer.invoke(Canales.coreNavegadorSesiones, accion ?? 'estado'),
    memoriaListar: (proyectoId) => ipcRenderer.invoke(Canales.coreMemoriaListar, proyectoId),
    memoriaGuardar: (entrada, proyectoId) => ipcRenderer.invoke(Canales.coreMemoriaGuardar, entrada, proyectoId),
    memoriaEliminar: (id, proyectoId) => ipcRenderer.invoke(Canales.coreMemoriaEliminar, id, proyectoId),
    mcpEstado: () => ipcRenderer.invoke(Canales.coreMcpEstado),
    mcpReiniciar: () => ipcRenderer.invoke(Canales.coreMcpReiniciar),
    onEvento: (cb) => suscribir<EventoAgente>(Canales.coreEvento, cb),
    onExterna: (cb) => suscribir<AvisoExterno>(Canales.coreExterna, cb),
    vivas: () => ipcRenderer.invoke(Canales.coreVivas),
    onVivo: (cb) => suscribir<AvisoEnVivo>(Canales.coreVivo, cb)
  },
  tareas: {
    operar: (op, entrada) => ipcRenderer.invoke(Canales.tareasOperar, op, entrada),
    onCambio: (cb) => suscribir<null>(Canales.tareasCambio, () => cb())
  },
  git: {
    operar: (op, entrada) => ipcRenderer.invoke(Canales.gitOperar, op, entrada),
    vigilar: (proyectoId, activo) => ipcRenderer.invoke(Canales.gitVigilar, proyectoId, activo),
    onCambios: (cb) => {
      const oir = (_e: unknown, proyectoId: string): void => cb(proyectoId)
      ipcRenderer.on(Canales.gitCambios, oir)
      return () => void ipcRenderer.removeListener(Canales.gitCambios, oir)
    }
  },
  historial: {
    operar: (op, entrada) => ipcRenderer.invoke(Canales.historialOperar, op, entrada)
  },
  voz: {
    estado: () => ipcRenderer.invoke(Canales.vozEstado),
    transcribir: (pcm, duracionMs, idioma) => ipcRenderer.invoke(Canales.vozTranscribir, pcm, duracionMs, idioma),
    alPedirDecodificar: (cb) => suscribir<{ id: string; audio: Uint8Array }>(Canales.vozDecodificarPedir, cb),
    responderDecodificar: (id, pcm, error) => ipcRenderer.invoke(Canales.vozDecodificarRespuesta, id, pcm, error)
  },
  notificaciones: {
    mostrar: (n) => ipcRenderer.invoke(Canales.notificacionMostrar, n),
    onClic: (cb) => suscribir<string | undefined>(Canales.notificacionClic, cb)
  },
  ia: {
    onAccion: (cb) => suscribir<AccionIa>(Canales.iaAccion, cb),
    mcpExterno: (op, cliente) => ipcRenderer.invoke(Canales.mcpExterno, op, cliente)
  },
  compilaciones: {
    operar: (op, entrada) => ipcRenderer.invoke(Canales.compilacionesOperar, op, entrada),
    onEvento: (cb) => suscribir<EventoCompilaciones>(Canales.compilacionesEvento, cb),
    onDatos: (cb) => suscribir<DatosCompilacion>(Canales.compilacionesDatos, cb)
  },
  videos: {
    operar: (op, entrada) => ipcRenderer.invoke(Canales.videosOperar, op, entrada),
    onEvento: (cb) => suscribir<EventoVideos>(Canales.videosEvento, cb)
  },
  arranque: {
    operar: (op, entrada) => ipcRenderer.invoke(Canales.arranqueOperar, op, entrada),
    onEstado: (cb) => suscribir<EstadoArranque>(Canales.arranqueEstado, cb),
    onTerminal: (cb) => suscribir<TerminalArranque>(Canales.arranqueTerminal, cb)
  },
  ngrok: {
    operar: (op, entrada) => ipcRenderer.invoke(Canales.ngrokOperar, op, entrada),
    onEstado: (cb) => suscribir<TunelNgrok>(Canales.ngrokEstado, cb)
  },
  credenciales: {
    operar: (op, entrada) => ipcRenderer.invoke(Canales.credencialesOperar, op, entrada)
  },
  equipos: {
    operar: (op, entrada) => ipcRenderer.invoke(Canales.equiposOperar, op, entrada)
  },
  chrome: {
    operar: (op, entrada) => ipcRenderer.invoke(Canales.chromeOperar, op, entrada),
    onEstado: (cb) => suscribir<EstadoChrome>(Canales.chromeEstado, cb)
  },
  notas: {
    operar: async (op, entrada) => {
      const r = (await ipcRenderer.invoke(Canales.notasOperar, op, entrada)) as { ok: true; valor: never } | { ok: false; mensaje: string }
      if (!r.ok) throw new Error(r.mensaje)
      return r.valor
    }
  },
  chat: {
    // Los errores viajan como datos (por IPC un `throw` llega con un prefijo técnico): aquí se vuelven un Error con el mensaje limpio.
    operar: async (op, entrada) => {
      const r = (await ipcRenderer.invoke(Canales.chatOperar, op, entrada)) as { ok: true; valor: never } | { ok: false; mensaje: string }
      if (!r.ok) throw new Error(r.mensaje)
      return r.valor
    },
    onEvento: (cb) => suscribir<EventoChat>(Canales.chatEvento, cb)
  },
  remoto: {
    operar: async (op, entrada) => {
      const r = (await ipcRenderer.invoke(Canales.remotoOperar, op, entrada)) as { ok: true; valor: never } | { ok: false; mensaje: string }
      if (!r.ok) throw new Error(r.mensaje)
      return r.valor
    },
    onEstado: (cb) => suscribir<EstadoRemoto>(Canales.remotoEstado, cb)
  },
  controlPc: {
    estado: () => ipcRenderer.invoke(Canales.controlPcEstado)
  },
  acceso: {
    operar: async (op, entrada) => {
      const r = (await ipcRenderer.invoke(Canales.accesoOperar, op, entrada)) as { ok: true; valor: never } | { ok: false; mensaje: string }
      if (!r.ok) throw new Error(r.mensaje)
      return r.valor
    }
  },
  github: {
    operar: (op, entrada) => ipcRenderer.invoke(Canales.githubOperar, op, entrada)
  },
  api: {
    operar: (op, entrada) => ipcRenderer.invoke(Canales.apiOperar, op, entrada)
  },
  navegador: {
    abrir: (url) => ipcRenderer.invoke(Canales.navegadorAbrir, url),
    accion: (id, accion) => ipcRenderer.invoke(Canales.navegadorAccion, id, accion),
    obtener: (id) => ipcRenderer.invoke(Canales.navegadorObtener, id),
    onEstado: (cb) => suscribir<EstadoNavegador>(Canales.navegadorEstado, cb),
    onOrden: (cb) => suscribir<OrdenBarra>(Canales.navegadorOrden, cb),
    puertos: () => ipcRenderer.invoke(Canales.navegadorPuertos),
    externo: (url) => ipcRenderer.invoke(Canales.navegadorExterno, url)
  },
  sesion: {
    estado: () => ipcRenderer.invoke(Canales.sesionEstado),
    iniciar: (c) => ipcRenderer.invoke(Canales.sesionIniciar, c),
    iniciarConGoogle: (modo) => ipcRenderer.invoke(Canales.sesionGoogle, modo),
    googleDisponible: () => ipcRenderer.invoke(Canales.sesionGoogleDisponible),
    cuenta: (op, entrada) => ipcRenderer.invoke(Canales.sesionCuenta, op, entrada),
    pin: (op, entrada) => ipcRenderer.invoke(Canales.sesionPin, op, entrada),
    fijarServidor: (url) => ipcRenderer.invoke(Canales.sesionServidor, url),
    onPerdida: (cb) => {
      const f = (): void => cb()
      ipcRenderer.on(Canales.sesionPerdida, f)
      return () => ipcRenderer.removeListener(Canales.sesionPerdida, f)
    },
    cerrar: () => ipcRenderer.invoke(Canales.sesionCerrar)
  },
  agentes: {
    listar: () => ipcRenderer.invoke(Canales.agentesListar),
    guardar: (r) => ipcRenderer.invoke(Canales.agentesGuardar, r),
    eliminar: (id) => ipcRenderer.invoke(Canales.agentesEliminar, id),
    activar: (destino, id, activo) => ipcRenderer.invoke(Canales.agentesActivar, destino, id, activo),
    delProyecto: (id) => ipcRenderer.invoke(Canales.agentesCarpeta, id),
    sugerir: (id) => ipcRenderer.invoke(Canales.agentesSugerir, id),
    copiar: (s) => ipcRenderer.invoke(Canales.agentesCopiar, s)
  },
  ventana: {
    separar: (payload, pos) => ipcRenderer.send(Canales.ventanaSeparar, payload, pos),
    tomar: (token) => ipcRenderer.invoke(Canales.ventanaTomar, token),
    devolver: (payload) => ipcRenderer.send(Canales.ventanaDevolver, payload),
    onRecibir: (cb) => suscribir<PayloadVentana>(Canales.ventanaRecibir, cb),
    cerrarHijas: (cierre) => ipcRenderer.send(Canales.ventanaCerrarHijas, cierre),
    onHijaPerdida: (cb) => suscribir<PestanaSuelta & { ventanaId: string }>(Canales.ventanaHijaPerdida, cb)
  },
  proveedores: {
    listar: () => ipcRenderer.invoke(Canales.proveedoresListar),
    guardar: (p) => ipcRenderer.invoke(Canales.proveedoresGuardar, p),
    eliminar: (id) => ipcRenderer.invoke(Canales.proveedoresEliminar, id)
  },
  proyectos: {
    listar: () => ipcRenderer.invoke(Canales.proyectosListar),
    caidos: () => ipcRenderer.invoke(Canales.proyectosCaidos),
    onConexion: (cb) => suscribir<CambioConexion>(Canales.proyectosConexion, cb),
    validarRuta: (ruta) => ipcRenderer.invoke(Canales.proyectosValidarRuta, ruta),
    agregar: (solicitud) => ipcRenderer.invoke(Canales.proyectosAgregar, solicitud),
    elegirCarpetas: () => ipcRenderer.invoke(Canales.proyectosElegirCarpetas),
    sugerirRutas: (prefijo) => ipcRenderer.invoke(Canales.proyectosSugerirRutas, prefijo),
    eliminar: (id) => ipcRenderer.invoke(Canales.proyectosEliminar, id),
    moverAGrupo: (id, grupoId) => ipcRenderer.invoke(Canales.proyectosMoverGrupo, id, grupoId),
    renombrar: (id, nombre) => ipcRenderer.invoke(Canales.proyectosRenombrar, id, nombre),
    fijarMovil: (id, movil) => ipcRenderer.invoke(Canales.proyectosFijarMovil, id, movil === true),
    cambiarCarpeta: (id, ruta, confirmar) => ipcRenderer.invoke(Canales.proyectosCambiarCarpeta, id, ruta, confirmar === true),
    eliminarGrupo: (id) => ipcRenderer.invoke(Canales.grupoEliminar, id),
    cambiarModo: (grupoId, modo) => ipcRenderer.invoke(Canales.proyectosCambiarModo, grupoId, modo)
  },
  registro: {
    enviar: (e) => ipcRenderer.send(Canales.registroEnviar, e)
  },
  ajustes: {
    leer: (clave) => ipcRenderer.invoke(Canales.ajustesLeer, clave),
    fijar: (clave, cambios) => ipcRenderer.invoke(Canales.ajustesFijar, clave, cambios)
  },
  terminal: {
    rutaDeArchivo: (archivo) => {
      try {
        return webUtils.getPathForFile(archivo)
      } catch {
        return ''
      }
    },
    crear: (opciones) => ipcRenderer.invoke(Canales.terminalCrear, opciones),
    adjuntar: (ptyId, cols, rows) => ipcRenderer.invoke(Canales.terminalAdjuntar, ptyId, cols, rows),
    escribir: (id, datos) => ipcRenderer.send(Canales.terminalEscribir, id, datos),
    redimensionar: (id, cols, rows) => ipcRenderer.send(Canales.terminalRedimensionar, id, cols, rows),
    cerrar: (id) => ipcRenderer.send(Canales.terminalCerrar, id),
    enShell: (id) => ipcRenderer.invoke(Canales.terminalEnShell, id),
    ocupada: (id) => ipcRenderer.invoke(Canales.terminalOcupada, id),
    historialComandos: () => ipcRenderer.invoke(Canales.terminalHistorialComandos),
    registrarComando: (comando) => ipcRenderer.send(Canales.terminalRegistrarComando, comando),
    onDatos: (cb) => suscribir<DatosTerminal>(Canales.terminalDatos, cb),
    onSalida: (cb) => suscribir<SalidaTerminal>(Canales.terminalSalida, cb)
  }
}

contextBridge.exposeInMainWorld('api', api)
