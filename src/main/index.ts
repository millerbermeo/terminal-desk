import { Menu, app, BrowserWindow, clipboard, desktopCapturer, dialog, ipcMain, net, Notification, powerMonitor, session, shell, webContents, type WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
import { homedir, hostname } from 'node:os'
import { basename, join, resolve } from 'node:path'
import icono from '../../resources/icon.png?asset'
import type { Proveedor, Recurso } from '@shared/modelos'
import type { AccionNavegador } from '@shared/navegador'
import { Canales, type CambioConexion, type HistorialTerminal, type DestinoActivacion, type OpcionesTerminal, type PayloadVentana, type CierreHijas, type PestanaSuelta, type SolicitudAgregar, type SolicitudCopia } from '@shared/ipc'
import { registrarIpcArchivos } from './archivos-ipc'
import type { GestorArchivos } from './archivos'
import { crearModulosRemotos } from './remoto/modulos'
import { ejecutarOperacionTareas } from './core/tareas/operaciones'
import type { OperacionProgramadas } from '@shared/programadas'
import { ServicioHistorial } from './historial/servicio'
import { ejecutarOperacionHistorial } from './historial/operaciones'
import { Nucleo, registrarIpcCore } from './core'
import { GestorTerminales } from './terminales'
import { eliminarProveedor, enCola as enColaProveedores, guardarProveedor, listarProveedores, obtenerProveedor } from './proveedores'
import { comprobarAhora, exigirConexion, MonitorConexion, mensajeSinConexion, rutaCaida } from './montajes'
import { copiarEntreProyectos, listarRecursosDeProyecto } from './copiar-recursos'
import { sugerirRecursos } from './sugerencias-agentes'
import { activarRecurso, comandoConAgentes, eliminarRecurso, guardarRecurso, leerBiblioteca, limpiarSesiones, migrarRecursosLocales } from './agentes'
import { resolverPerfil } from './migracion'
import { mantenerCavemanActualizado } from './caveman'
import { mantenerNavegadorPlaywright } from './playwright'
import { relanzarApp } from './relanzar'
import { CADA_LIMPIEZA_MS } from './core/mcp/navegador-sesion'
import { instalarZoom } from './zoom'
import { repararWorktrees } from './core/git/reparar'
import { ejecutarOperacionGitHub } from './github/operaciones'
import { ServicioEquipos, ejecutarOperacionEquipos, type DepsEquipos } from './servidor/equipos'
import { ServicioNotas, ejecutarOperacionNotas } from './servidor/notas'
import { ConexionChat } from './chat/conexion'
import { ServicioChat, ejecutarOperacionChat } from './chat/servicio'
import { CifradoChat } from './chat/e2e/cifrado'
import { MediosLlamada } from './chat/medios'
import { Repositorio } from './core/git/repositorio'
import { importarProyectosLocales } from './servidor/importar'
import { iniciarSesionGoogle } from './servidor/google'
import { ErrorServidor, ErrorSesion, servidor } from './servidor/cliente'
import { PinLocal } from './pin'
import { VigilanteGit } from './git-vigilante'
import type { NombreOperacionPin, ResultadoPin } from '@shared/pin'
import { DecodificadorPorVentana, ServicioVoz, crearMotorWhisper, crearMotorFalso } from './voz'
import { servidorPorDefecto } from './servidor/por-defecto'
import { cifradorDelSistema } from './cifrador'
import { type CredencialesSesion, type EstadoSesion, type NombreOperacionCuenta, type ResultadoBoveda, type ResultadoPaso, type ResultadoSesion } from '@shared/sesion'
import { cambiarPerfil, type ResultadoPerfil } from './perfiles'
import { Boveda } from './servidor/boveda'
import { seccionesSecretas } from './servidor/secretos'
import { pasadaUnica } from './servidor/pasadas'
import { FuenteArchivos, FuenteTareas, SincronizadorCuenta } from './servidor/sync-cuenta'
import { DIR, MIGRACION_DATOS, rutasLocales, agregarProyectos, carpetaDeProyecto, cambiarCarpetaProyecto, cambiarModo, enlazarCarpetaExistente, fijarEquipoActual, migrarProyectosLocales, crearGrupo, eliminarGrupo, eliminarProyecto, moverProyectoAGrupo, renombrarGrupo, renombrarProyecto, fijarMovilProyecto, leerProyectos, proyectosSinCarpeta, sugerirRutas, validarRuta } from './proyectos'
import { configurarMcpTareas } from './core/tareas/mcp-config'
import { ejecutarOperacionGit } from './core/git/operaciones'
import { appendFile, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { AlmacenJson } from './core/memory/almacen'
import { ServicioApi } from './api/servicio'
import { ejecutarOperacionApi } from './api/operaciones'
import { abrirEnNavegadorDelSistema, GestorNavegador, rutaPreload } from './navegador'
import { NavegadorIA } from './navegador-ia'
import { ChromeIA } from './chrome-ia'
import { PuenteChrome } from './chrome/puente'
import { carpetaNativa, destinosNativos, instalarHostNativo, publicarSecreto, retirarSecreto } from './chrome/nativo'
import { carpetaExtension, ejecutarOperacionChrome, estadoChrome, fijarNavegadoresNativos } from './chrome/servicio'
import { IDS_EXTENSION_CHROME, type NombreOperacionChrome } from '@shared/chrome'
import { MovilIA } from './movil'
import { esPaginaDeLaApp } from './navegacion'
import { cerrarProceso, destinoLocal, duenoDePuerto, puertoAbierto, servidoresLocales } from './puertos'
import { ArranqueNube } from './arranque/nube'
import { ejecutarOperacionArranque } from './arranque/operaciones'
import { ControlApp, type MetaTerminal } from './control-app'
import { existsSync } from 'node:fs'
import type { NombreOperacionArranque, OperacionesArranque } from '@shared/arranque'
import { estadoMcpExterno, instalarMcpExterno, refrescarMcpExterno } from './mcp-externo'
import type { ClienteMcpExterno } from '@shared/control-app'
import { ServicioArranque } from './arranque/servicio'
import { AjustesNgrok } from './ngrok/ajustes'
import { AlmacenCuentasNgrok } from './ngrok/cuentas'
import { motorSdk } from './ngrok/motor'
import { ejecutarOperacionNgrok } from './ngrok/operaciones'
import { ServicioNgrok } from './ngrok/servicio'
import { crearModuloCompilaciones } from './compilaciones/modulo'
import { ControlCompilacionesIA } from './compilaciones/ia'
import { ServicioVideos } from './videos/servicio'
import { ControlVideosIA } from './videos/ia'
import { HistorialComandos } from './historial-comandos'
import { Registro } from './registro'
import { MarcaSesion, VigilanteInterfaz } from './estabilidad'
import { credencialesDe, ejecutarOperacionCredenciales } from './credenciales'
import { fijarAjustes, leerAjustes } from './ajustes'
import { toDataURL as qrADataUrl } from 'qrcode'
import { ServicioRemoto } from './remoto/servicio'
import { PreguntasOdesk } from './preguntas-odesk'
import { carpetaControlPc, ServicioControlPc } from './remoto/control-pc'
import { VistaControlPc } from './remoto/control-pc-vista'
import { ServicioAcceso, ejecutarOperacionAcceso } from './acceso-equipo'
import { busAsistente } from './remoto/bus'
import { EspejoCelular } from './remoto/espejo'
import { verificarPassword } from './autenticacion'
import { verificarSudo } from './core/hitl/sudo'
import { ejecutarHerramientaApp } from './core/herramientas-odesk'
import type { NombreOperacionRemoto } from '@shared/remoto'
import { iniciarServidorTareas, type ServidorTareas } from './core/tareas/servidor'

// Contraseñas, token y chat nunca por http a otra máquina: en la app instalada no se puede desactivar (solo en desarrollo).
if (app.isPackaged) delete process.env.ODESK_PERMITIR_HTTP
// Wayland: auto-detectar X11/Wayland. Debe ir antes de app.ready.
app.commandLine.appendSwitch('ozone-platform-hint', 'auto')
// En Wayland, Chromium con Vulkan falla ("'--ozone-platform=wayland' is not compatible with Vulkan"); la app no lo necesita.
if (process.platform === 'linux') app.commandLine.appendSwitch('disable-features', 'Vulkan')
// Nombre de la app: «Odesk Code». Aquí se conserva el interno «Odesk Agent» a propósito: de él cuelgan la carpeta del perfil de Electron
// y la entrada del llavero de `safeStorage` (sesión, token de GitHub, bóveda); cambiarlo cerraría todas las sesiones.
app.setName('Odesk Agent')
// Perfil de Electron (localStorage del renderer): carpeta fija con el nombre actual; si solo existe la de un nombre anterior, se mueve.
app.setPath('userData', resolverPerfil(app.getPath('appData'), 'Odesk Agent'))
// Linux: enlaza la ventana con odesk-agent.desktop (nombre e icono en el dock/menú de aplicaciones)
app.setDesktopName('odesk-agent.desktop')
// Sin menú de Electron: aunque está oculto, sus atajos seguían activos y Ctrl+W o Ctrl+Q cerraban Odesk con todas las terminales
// (Ctrl+R lo recargaba). En macOS se deja, porque ahí copiar y pegar dependen del menú.
if (process.platform !== 'darwin') Menu.setApplicationMenu(null)

let principal: BrowserWindow | null = null

// Una sola instancia: abrir Odesk otra vez (dock, menú, `odesk`) muestra la ventana que ya está abierta. Con dos a la vez, la que se
// cerraba se llevaba el socket de tareas de la otra y la IA decía «Odesk no está abierto» con la app en marcha. `pnpm dev` (servidor
// de Vite) queda fuera a propósito: se usa a la vez que la instalada, y el socket aguanta ese caso (`core/tareas/servidor.ts`).
const instanciaPrincipal = !!process.env.ELECTRON_RENDERER_URL || app.requestSingleInstanceLock()
if (!instanciaPrincipal) {
  console.log('Odesk Code ya está abierto: se muestra esa ventana y esta copia se cierra.')
  app.exit(0) // sin `before-quit`: esta copia no debe cerrar ni marcar nada de la que sigue abierta
}
app.on('second-instance', () => {
  const w = principal
  if (!w || w.isDestroyed()) return
  if (w.isMinimized()) w.restore()
  w.show()
  w.focus()
})

// Cliente API: los datos (colecciones, entornos con tokens, historial) viven en ~/.odesk-agent/api/ con permisos 0600.
const servicioApi = new ServicioApi(new AlmacenJson(join(DIR, 'api'), 0o600), async (nombre, datos) => {
  const ventana = BrowserWindow.getFocusedWindow() ?? principal
  const opciones = { title: 'Guardar respuesta', defaultPath: join(homedir(), nombre) }
  const r = ventana ? await dialog.showSaveDialog(ventana, opciones) : await dialog.showSaveDialog(opciones)
  if (r.canceled || !r.filePath) return undefined
  await writeFile(r.filePath, datos)
  return r.filePath
})

// Navegador integrado: cada ventana carga la interfaz con ?navegador=<id> (su barra de direcciones).
/** Las ventanas con `window.api` solo muestran la interfaz: un archivo o enlace soltado encima (o un enlace sin `target`) no las lleva fuera. */
const paginasDeLaApp = new WeakSet<Electron.WebContents>() // las que vigila `VigilanteInterfaz`
function soloPaginasDeLaApp(wc: Electron.WebContents): void {
  paginasDeLaApp.add(wc)
  const destino = { urlDev: process.env.ELECTRON_RENDERER_URL, indexHtml: join(__dirname, '../renderer/index.html') }
  wc.on('will-navigate', (e) => {
    if (!esPaginaDeLaApp(e.url, destino)) e.preventDefault()
  })
}

const navegador = new GestorNavegador(
  (win, id) => {
    soloPaginasDeLaApp(win.webContents)
    instalarZoom(win.webContents, { teclas: false })
    if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}?navegador=${id}`)
    else void win.loadFile(join(__dirname, '../renderer/index.html'), { query: { navegador: String(id) } })
  },
  icono,
  rutaPreload()
)

// Cada terminal envía su salida a la ventana que la tiene (puede cambiar al separar una pestaña).
const duenos = new Map<string, number>() // id del pty -> id del webContents
const pendientes = new Map<string, PayloadVentana>() // token -> contenido de una ventana separada
// Ventanas separadas (por webContents) → de qué pestaña de la principal vienen. «hija» = se separó una celda o una pestaña suya:
// se cierra si se cierra su padre. Una pestaña suelta que se cierra sin devolverse (se colgó) se avisa a la principal.
const hijas = new Map<number, { ventanaId: string; hija: boolean; suelta?: PestanaSuelta }>()
const devueltas = new Set<number>() // ya devolvieron sus terminales: su cierre no es una pérdida
const porPadre = new Set<number>() // se cierran porque se cerró su padre: lo que manden al cerrarse no vuelve

const enviarA = (ptyId: string, canal: string, carga: unknown): void => {
  const id = duenos.get(ptyId)
  const wc = id === undefined ? undefined : webContents.fromId(id)
  if (wc && !wc.isDestroyed()) wc.send(canal, carga)
}

const historialComandos = new HistorialComandos(join(DIR, 'historial-comandos.json'))

// Registro técnico: errores, cierres de la interfaz, ventanas colgadas… Se anota en ~/.odesk-agent/logs y se sube a la cuenta para analizarlo.
const marcaSesion = new MarcaSesion(join(DIR, 'logs', 'sesiones'))
/** PIN de inicio opcional: cada arranque empieza bloqueado (se crea aquí, antes de que nada pueda cambiar de perfil). */
const pinLocal = new PinLocal(DIR)
const registro = new Registro({
  archivo: join(DIR, 'logs', 'app.log'),
  carpetaPendientes: join(DIR, 'logs', 'pendientes'),
  plataforma: process.platform,
  version: app.getVersion(),
  casa: homedir(),
  contexto: () => ({
    electron: process.versions.electron,
    memoriaMb: Math.round(process.memoryUsage().rss / 1048576),
    ventanas: BrowserWindow.getAllWindows().length,
    minutosAbierta: Math.round(process.uptime() / 60)
  }),
  subir: async (entradas) => {
    const equipo = await equipos.equipo().catch(() => undefined)
    if (cambiandoCuenta) throw new Error('Cambiando de cuenta') // el token ya puede ser el de la otra cuenta
    await servidor.post('/logs', {
      ...(equipo?.id ? { deviceId: equipo.id } : {}),
      entries: entradas.map((e) => ({ level: e.level, source: e.source, kind: e.kind, message: e.message, ...(e.stack ? { stack: e.stack } : {}), appVersion: app.getVersion(), platform: process.platform, ...(e.context ? { context: e.context } : {}), at: e.at }))
    })
  },
  rechazado: (err) => err instanceof ErrorServidor && (err.estado === 400 || err.estado === 413 || err.estado === 422)
})
process.on('uncaughtException', (err) => registro.registrar({ level: 'error', source: 'main', kind: 'uncaughtException', message: err?.message ?? String(err), stack: err?.stack }))
process.on('unhandledRejection', (r) => registro.registrar({ level: 'error', source: 'main', kind: 'unhandledRejection', message: r instanceof Error ? r.message : String(r), ...(r instanceof Error ? { stack: r.stack } : {}) }))
app.on('child-process-gone', (_e, d) => {
  if (d.reason === 'clean-exit') return
  registro.registrar({ level: 'error', source: d.type === 'GPU' ? 'gpu' : 'proceso', kind: 'child-process-gone', message: `${d.type}: ${d.reason}`, context: { exitCode: d.exitCode, reason: d.reason } })
  // Si cae el proceso de gráficos (p. ej. en Wayland) las ventanas pueden quedarse en blanco aunque la interfaz siga viva: se fuerza el repintado
  // (sin recargar: así no se cierran las terminales). Todas las páginas, no solo las de cada ventana: las pestañas del navegador
  // integrado son vistas aparte y se quedaban en blanco.
  if (d.type === 'GPU') {
    for (const retardo of [500, 2500]) setTimeout(() => webContents.getAllWebContents().forEach((wc) => !wc.isDestroyed() && wc.invalidate()), retardo)
  }
})
/** Interfaz caída (crash, sin memoria…) o colgada: se anota y se recarga, con tope para no entrar en bucle. */
let saliendo = false
const vigilante = new VigilanteInterfaz({
  esInterfaz: (wc) => paginasDeLaApp.has(wc as Electron.WebContents),
  registrar: (e) => registro.registrar({ source: 'renderer', ...e }),
  saliendo: () => saliendo,
  preguntarColgada: async () =>
    (await dialog.showMessageBox({ type: 'warning', title: 'Odesk Code', message: 'La ventana no responde.', detail: 'Puedes esperar un poco más o recargarla (las terminales de esa ventana se cerrarán).', buttons: ['Esperar', 'Recargar'], defaultId: 0, cancelId: 0 })).response === 1,
  avisarBucle: () =>
    void dialog.showMessageBox({ type: 'error', title: 'Odesk Code', message: 'La interfaz se sigue cerrando sola.', detail: 'Se dejó de recargar automáticamente. Cierra y vuelve a abrir la aplicación; el detalle quedó en el registro (~/.odesk-agent/logs/app.log).' })
})
app.on('render-process-gone', (_e, wc, d) => vigilante.caida(wc, d))
app.on('web-contents-created', (_e, wc) => vigilante.vigilar(wc))
// Salida de las terminales en lotes: node-pty entrega muchos trozos pequeños (un build o un CLI pueden ser miles por segundo) y cada
// mensaje IPC despierta a la ventana. Se agrupa lo que llega en 5 ms (imperceptible al teclear) en un solo mensaje con el `fin` del
// último trozo. Antes de dar el historial (`terminal:adjuntar`) o avisar de la salida se vacía el lote, para no duplicar ni perder nada.
const LOTE_TERMINAL_MS = 5
const lotesTerminal = new Map<string, { datos: string[]; fin: number }>()
let temporizadorLotes: ReturnType<typeof setTimeout> | null = null
const vaciarLote = (id: string): void => {
  const lote = lotesTerminal.get(id)
  if (!lote) return
  lotesTerminal.delete(id)
  enviarA(id, Canales.terminalDatos, { id, datos: lote.datos.length === 1 ? lote.datos[0] : lote.datos.join(''), fin: lote.fin })
}
const vaciarLotes = (): void => {
  temporizadorLotes = null
  for (const id of [...lotesTerminal.keys()]) vaciarLote(id)
}
const terminales = new GestorTerminales({
  onDatos: (id, datos, fin) => {
    const lote = lotesTerminal.get(id)
    if (lote) {
      lote.datos.push(datos)
      lote.fin = fin
    } else lotesTerminal.set(id, { datos: [datos], fin })
    temporizadorLotes ??= setTimeout(vaciarLotes, LOTE_TERMINAL_MS)
    arranque.alDatos(id, datos)
  },
  onSalida: (id, codigo) => {
    vaciarLote(id)
    enviarA(id, Canales.terminalSalida, { id, codigo })
    duenos.delete(id)
    metaTerminales.delete(id)
    arranque.alSalir(id)
  },
  // Cerrada a propósito (panel, IA, ventana que se cierra…): no llega `onSalida`, así que se suelta aquí lo que se guardaba de ella.
  onCerrada: (id) => {
    lotesTerminal.delete(id)
    duenos.delete(id)
    metaTerminales.delete(id)
  }
}, { integracion: join(DIR, 'shell') })

/** Comandos de arranque de cada proyecto: las terminales las abre main y la interfaz las adjunta a la pestaña del proyecto (`arranque:terminal`). */
/** Notificaciones del sistema a la vista (ver `notificacion:mostrar`). */
const avisosVivos = new Set<Notification>()
const avisarPrincipal = (canal: string, carga: unknown): void => {
  if (principal && !principal.isDestroyed()) principal.webContents.send(canal, carga)
}
/**
 * Exponer servicios con ngrok: las cuentas (token cifrado, viajan por la bóveda) y lo que elige cada servicio (solo este equipo).
 * El túnel se abre cuando el servicio queda listo y se cierra cuando se detiene (`alEstadoArranque`).
 */
const cuentasNgrok = new AlmacenCuentasNgrok(join(DIR, 'ngrok', 'cuentas.json'), cifradorDelSistema())
const ngrok = new ServicioNgrok({
  motor: motorSdk(app.getVersion()),
  cuentas: cuentasNgrok,
  ajustes: new AjustesNgrok(join(DIR, 'ngrok', 'servicios.json')),
  servicio: async (proyectoId, comandoId) => {
    const c = (await arranque.listar(proyectoId)).find((x) => x.id === comandoId)
    if (!c) return undefined
    const estado = arranque.estadosDe(proyectoId).find((x) => x.comandoId === comandoId)?.estado
    return { nombre: c.nombre, ...(c.puerto !== undefined ? { puerto: c.puerto } : {}), ...(estado ? { estado } : {}) }
  },
  destinoDe: (p) => destinoLocal(p),
  alEstado: (t) => avisarPrincipal(Canales.ngrokEstado, t)
})
const arranque = new ServicioArranque({
  almacen: new ArranqueNube(join(DIR, 'arranque')),
  proyectos: async () => (await leerProyectos()).proyectos.map((p) => ({ id: p.id, nombre: p.nombre, ruta: p.ruta })),
  terminales: {
    crear: ({ cwd, cols, rows }) => {
      if (cwd) exigirConexion(cwd) // montaje de red caído: no se lanza nada ahí
      const id = terminales.crear({ cwd, cols, rows })
      if (principal && !principal.isDestroyed()) duenos.set(id, principal.webContents.id)
      return id
    },
    escribir: (id, datos) => terminales.escribir(id, datos),
    cerrar: (id) => {
      terminales.cerrar(id)
      duenos.delete(id)
    },
    enShell: (id) => terminales.enShell(id),
    pid: (id) => terminales.pid(id)
  },
  puertoAbierto: (p) => puertoAbierto(p),
  duenoDePuerto: (p) => duenoDePuerto(p),
  cerrarProceso: (pid) => cerrarProceso(pid),
  alEstado: (e) => {
    avisarPrincipal(Canales.arranqueEstado, e)
    ngrok.alEstadoArranque(e)
  },
  alTerminal: (t) => avisarPrincipal(Canales.arranqueTerminal, t)
})

/** Aviso del sistema; al pulsarlo, la ventana principal vuelve al frente. */
function mostrarNotificacion(titulo: string, cuerpo: string): boolean {
  if (!Notification.isSupported()) return false
  const aviso = new Notification({ title: titulo.slice(0, 120), body: cuerpo.slice(0, 300), icon: icono })
  avisosVivos.add(aviso)
  const soltar = (): void => void avisosVivos.delete(aviso)
  aviso.on('close', soltar)
  aviso.on('failed', soltar)
  aviso.on('click', () => {
    soltar()
    if (principal && !principal.isDestroyed()) {
      if (principal.isMinimized()) principal.restore()
      principal.show()
      principal.focus()
    }
  })
  setTimeout(soltar, 10 * 60_000).unref()
  aviso.show()
  return true
}

/**
 * Compilaciones de apps móviles (`main/compilaciones/`): la pty de cada compilación la abre main y no depende de ninguna ventana (recargar
 * o cerrar la ventana no la mata); la interfaz la adjunta con `compilaciones:operar adjuntar`. Artefactos y trabajo fuera de ~/.odesk-agent.
 */
const compilaciones = crearModuloCompilaciones({
  dirDatos: DIR,
  proyecto: async (id) => {
    const p = (await leerProyectos()).proyectos.find((x) => x.id === id)
    if (!p) throw new Error('El proyecto ya no existe.')
    exigirConexion(p.ruta)
    return { ruta: p.ruta, nombre: p.nombre }
  },
  proyectos: async () => (await leerProyectos()).proyectos.map((p) => ({ id: p.id, nombre: p.nombre, ruta: p.ruta })),
  alEvento: (e) => avisarPrincipal(Canales.compilacionesEvento, e),
  alDatos: (d) => avisarPrincipal(Canales.compilacionesDatos, d),
  notificar: (titulo, cuerpo) => {
    mostrarNotificacion(titulo, cuerpo)
    servicioRemoto.avisarCelulares(`${titulo}: ${cuerpo}`)
  },
  redactar: (sistema, entrada) => nucleo.redactarBreve(sistema, entrada),
  papelera: (ruta) => shell.trashItem(ruta),
  cifrador: cifradorDelSistema(),
  dialogos: {
    elegirCarpeta: async (para) => {
      const opciones: Electron.OpenDialogOptions = { title: para === 'trabajo' ? 'Carpeta de trabajo de las compilaciones (en disco)' : 'Carpeta de artefactos', properties: ['openDirectory', 'createDirectory'] }
      const r = principal ? await dialog.showOpenDialog(principal, opciones) : await dialog.showOpenDialog(opciones)
      return r.canceled || !r.filePaths[0] ? null : r.filePaths[0]
    },
    elegirKeystore: async () => {
      const opciones: Electron.OpenDialogOptions = { title: 'Keystore de Android', properties: ['openFile'], filters: [{ name: 'Keystore', extensions: ['jks', 'keystore', 'p12'] }, { name: 'Todos', extensions: ['*'] }] }
      const r = principal ? await dialog.showOpenDialog(principal, opciones) : await dialog.showOpenDialog(opciones)
      return r.canceled || !r.filePaths[0] ? null : r.filePaths[0]
    },
    mostrar: (ruta) => shell.showItemInFolder(ruta)
  }
})

// Núcleo de agentes (Fase 1): sin aprobador, solo herramientas de lectura. La Fase 4 añade confirmación humana.
const nucleo = new Nucleo()
// Los fallos del Asistente también van al registro técnico (app.log y, con sesión, al servidor): contexto sin el contenido del chat
nucleo.alFallo = (f) => registro.registrar({ level: 'error', source: 'asistente', kind: f.causa, message: f.error, context: { conversacion: f.conversacion } })
// La IA (herramientas navegador_* del servidor MCP «odesk») maneja las mismas ventanas del navegador integrado, a la vista del usuario.
nucleo.conectarNavegador(new NavegadorIA(navegador))
// Igual con los teléfonos Android conectados por USB (herramientas movil_*, con adb); capturas y registros quedan como evidencia.
const movilIA = new MovilIA(join(DIR, 'evidencias', 'movil'))
nucleo.conectarMovil(movilIA)
// «Acceso al equipo»: dónde escribe el Asistente fuera del proyecto (con copia de respaldo) y sus comandos aislados con bubblewrap.
const servicioAcceso = new ServicioAcceso({ dir: DIR })
nucleo.conectarAcceso(servicioAcceso)
const elegirCarpetaAcceso = async (): Promise<string | null> => {
  const opciones: Electron.OpenDialogOptions = { title: 'Carpeta donde el Asistente puede escribir', properties: ['openDirectory', 'createDirectory'] }
  const r = principal ? await dialog.showOpenDialog(principal, opciones) : await dialog.showOpenDialog(opciones)
  return r.canceled || !r.filePaths[0] ? null : r.filePaths[0]
}

/**
 * Videos tutoriales (`main/videos/`): grabación (Android, navegador integrado, escritorio, archivo), voz, montaje con ffmpeg y exportación.
 * Clips y caché en ~/.cache/odesk-videos, exportaciones en ~/Vídeos/Odesk Code, guiones y ajustes en ~/.odesk-agent/videos.
 */
const videos = new ServicioVideos({
  dirDatos: DIR,
  videosSistema: app.getPath('videos'),
  alEvento: (e) => avisarPrincipal(Canales.videosEvento, e),
  notificar: (titulo, cuerpo) => {
    mostrarNotificacion(titulo, cuerpo)
    servicioRemoto.avisarCelulares(`${titulo}: ${cuerpo}`)
  },
  registrar: (nivel, tipo, mensaje) => registro.registrar({ level: nivel, source: 'videos', kind: tipo, message: mensaje }),
  cifrador: cifradorDelSistema(),
  navegador: () => navegador,
  observarMovil: (cb) => movilIA.observar(cb),
  // Solo los valores (para taparlos y rechazarlos en el guion); nunca se guardan.
  credenciales: async (proyectoId) =>
    (await credencialesDe(proyectoId)).flatMap((c) => c.campos.filter((f) => f.valor.trim().length >= 3).map((f) => ({ nombre: `${c.nombre}.${f.clave}`, valor: f.valor }))),
  proyectoExiste: async (proyectoId) => (await leerProyectos()).proyectos.some((p) => p.id === proyectoId),
  ventanaPropia: (fuenteId) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.getMediaSourceId() === fuenteId),
  // Sin KOKORO_URL, la voz Kokoro se instala y se pone al día sola en este equipo (sin Docker). En desarrollo, al usarla.
  kokoroLocal: app.isPackaged || process.env.ODESK_KOKORO_AUTOMATICO === '1' ? 'al-arrancar' : 'al-usar',
  dialogos: {
    elegirCarpeta: async (titulo) => {
      const opciones: Electron.OpenDialogOptions = { title: titulo, properties: ['openDirectory', 'createDirectory'] }
      const r = principal ? await dialog.showOpenDialog(principal, opciones) : await dialog.showOpenDialog(opciones)
      return r.canceled || !r.filePaths[0] ? null : r.filePaths[0]
    },
    elegirArchivo: async (titulo, filtros) => {
      const opciones: Electron.OpenDialogOptions = { title: titulo, properties: ['openFile'], filters: filtros }
      const r = principal ? await dialog.showOpenDialog(principal, opciones) : await dialog.showOpenDialog(opciones)
      return r.canceled || !r.filePaths[0] ? null : r.filePaths[0]
    },
    mostrar: (ruta) => shell.showItemInFolder(ruta),
    abrir: async (ruta) => {
      const error = await shell.openPath(ruta)
      if (error) throw new Error(error)
    },
    papelera: (ruta) => shell.trashItem(ruta)
  }
})

/**
 * El Chrome real del usuario (herramientas chrome_*): la extensión «Odesk Code · Chrome» se conecta al puente local. Cada sitio nuevo se
 * autoriza aquí y lo delicado se confirma (ver `chrome-ia.ts`). `chrome.json` es personal de la cuenta (tokens y sitios autorizados).
 */
const puenteChrome = new PuenteChrome({ archivo: join(DIR, 'chrome.json') })
const carpetaChrome = carpetaExtension({ empaquetada: app.isPackaged, recursos: process.resourcesPath, rutaApp: app.getAppPath() })
let avisoChrome: NodeJS.Timeout | undefined

/**
 * Emparejamiento automático (ver `chrome/nativo.ts`): registra el host nativo en los navegadores del equipo y publica el puerto y el
 * secreto de esta ejecución. `ODESK_CHROME_NATIVO=0` lo apaga (solo queda el código de 6 cifras).
 */
async function prepararChromeNativo(): Promise<void> {
  if (process.env.ODESK_CHROME_NATIVO === '0' || puenteChrome.puerto === null) return
  try {
    const carpeta = carpetaNativa()
    await publicarSecreto(carpeta, puenteChrome.puerto, puenteChrome.activarNativo())
    fijarNavegadoresNativos(await instalarHostNativo({ carpeta, ids: IDS_EXTENSION_CHROME, destinos: destinosNativos() }))
    puenteChrome.alCambio?.()
  } catch (err) {
    registro.registrar({ level: 'warn', source: 'main', kind: 'chrome-nativo', message: (err as Error).message })
  }
}
puenteChrome.alCambio = () => {
  // Agrupa ráfagas (cada pestaña que carga avisa): un aviso cada 150 ms como mucho.
  if (avisoChrome) return
  avisoChrome = setTimeout(() => {
    avisoChrome = undefined
    void estadoChrome(puenteChrome, carpetaChrome).then((e) => avisarPrincipal(Canales.chromeEstado, e))
  }, 150)
}
nucleo.conectarChrome(
  new ChromeIA({
    puente: puenteChrome,
    confirmar: (pregunta, cliente) => confirmarEnOdesk(pregunta, cliente),
    preguntarSitio: async (origen, cliente) => {
      const r = await preguntarEnOdesk({
        mensaje: `${cliente ? `«${cliente}»` : 'Un asistente'} quiere usar ${origen} en tu Chrome`,
        detalle: `Podrá leer lo que muestra esa web (con tu sesión iniciada) y actuar en ella en las pestañas del grupo «Odesk». Lo que lea se envía al modelo de IA.\n\nPuedes quitar el permiso en Proveedores de IA → Chrome.`,
        botones: ['No permitir', 'Permitir en esta sesión', 'Permitir siempre']
      })
      return r === 2 ? 'siempre' : r === 1 ? 'sesion' : 'no'
    }
  })
)

/** Cierra las terminales de una ventana (se recargó o se cerró). */
function cerrarDe(webContentsId: number): void {
  for (const [pty, dueno] of [...duenos]) {
    if (dueno !== webContentsId) continue
    terminales.cerrar(pty)
    duenos.delete(pty)
    arranque.alSalir(pty)
  }
}

/** Sin `token` ni `controlPc`, la principal. `token`: terminales separadas. `controlPc`: un PC remoto (la abre `VistaControlPc`). */
function crearVentana(opciones: { token?: string; controlPc?: boolean; x?: number; y?: number; titulo?: string; ancho?: number; alto?: number } = {}): BrowserWindow {
  const esPrincipal = !opciones.token && !opciones.controlPc
  const win = new BrowserWindow({
    width: esPrincipal ? 1280 : (opciones.ancho ?? 1000),
    height: esPrincipal ? 800 : (opciones.alto ?? 700),
    resizable: true, // las separadas también se agrandan, achican y maximizan
    ...(esPrincipal ? {} : { minWidth: 420, minHeight: 280 }),
    ...(opciones.x !== undefined && opciones.y !== undefined ? { x: opciones.x, y: opciones.y } : {}),
    title: opciones.titulo ?? 'Odesk Code',
    icon: icono,
    backgroundColor: '#0f1115',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: esPrincipal || !!opciones.controlPc // solo para «Controlar otro PC»: `VistaControlPc` rechaza cualquier otro `<webview>`
    }
  })
  if (esPrincipal) controlPc.permitirEn(win)
  const wcId = win.webContents.id

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  soloPaginasDeLaApp(win.webContents)
  instalarZoom(win.webContents) // Ctrl + / Ctrl − / Ctrl 0 en la ventana principal y en las separadas

  // Recarga de la página: los ptys del renderer anterior quedan huérfanos.
  let cargas = 0 // la primera navegación es la carga inicial, no una recarga
  win.webContents.on('did-start-navigation', (_e, _url, enLugar, enPrincipal) => {
    if (!enPrincipal || enLugar) return
    if (cargas++ === 0) return
    cerrarDe(wcId)
    // Una ventana separada que se recarga sin haber devuelto nada (se colgó): ya no tiene lo que traía. Se cierra y, si era una
    // pestaña suelta, esa pestaña vuelve a su celda (su terminal murió con ella).
    if (hijas.has(wcId) && !devueltas.has(wcId) && !porPadre.has(wcId)) setImmediate(() => !win.isDestroyed() && win.close())
  })
  win.on('closed', () => {
    cerrarDe(wcId)
    const hija = hijas.get(wcId)
    hijas.delete(wcId)
    if (hija?.suelta && !devueltas.has(wcId) && !porPadre.has(wcId) && principal && !principal.isDestroyed() && win !== principal) {
      principal.webContents.send(Canales.ventanaHijaPerdida, { ...hija.suelta, ventanaId: hija.ventanaId })
    }
    devueltas.delete(wcId)
    porPadre.delete(wcId)
    if (win === principal) {
      principal = null
      app.quit() // al cerrar la ventana principal se cierra todo
    }
  })

  const query: Record<string, string> | undefined = opciones.token ? { ventana: opciones.token } : opciones.controlPc ? { 'control-pc': '1' } : undefined
  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL + (query ? `?${new URLSearchParams(query)}` : ''))
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'), query ? { query } : undefined)
  }
  return win
}

// ---------------------------------------------------------------- datos de la cuenta en la nube

/** Memoria, permisos, preferencias, proveedores y MCP (sin claves), tareas sin proyecto y columnas del tablero. */
const syncCuenta = new SincronizadorCuenta(servidor, join(DIR, 'sync-cuenta.json'), [
  new FuenteArchivos(
    DIR,
    (id) => {
      if (id === 'preferencias.json') nucleo.preferencias.olvidarCache()
    },
    async (cambios) => {
      if (!principal || principal.isDestroyed()) return undefined // sin ventana no se puede preguntar: no es un rechazo
      const r = await preguntarEnOdesk({
        mensaje: 'Otro equipo o el servidor de tu cuenta quiere añadir o cambiar comandos que se ejecutarían en este equipo.',
        detalle: cambios.slice(0, 15).join('\n') + (cambios.length > 15 ? `\n… y ${cambios.length - 15} más` : '') + '\n\nAplícalos solo si los reconoces.',
        botones: ['Rechazar', 'Aplicar']
      })
      return r === 1
    },
    () => void sincronizarCuenta(true)
  ),
  new FuenteTareas(nucleo.tareas)
])
/** Claves (proveedores, MCP, cliente API, GitHub), cifradas en este equipo. */
const boveda = new Boveda(servidor, join(DIR, 'boveda-clave.json'), join(DIR, 'boveda-estado.json'), cifradorDelSistema(), seccionesSecretas(DIR, nucleo.tokenGitHub, undefined, { proveedores: enColaProveedores, api: (d) => servicioApi.reemplazar(d) }, { ngrok: cuentasNgrok }))

/** Estado de git de cada proyecto en cada PC de la cuenta, y proyectos de la cuenta que faltan clonar aquí. */
const depsEquipos: DepsEquipos = {
  servidor,
  archivo: join(DIR, 'equipo.json'),
  nombreSistema: hostname() || 'Este equipo',
  proyectos: async () => (await leerProyectos()).proyectos.filter((p) => !p.local).map((p) => ({ id: p.id, ruta: p.ruta, nombre: p.nombre })),
  repositorio: (ruta) => new Repositorio(ruta, nucleo.github.credencialesPara),
  pendientes: proyectosSinCarpeta,
  clonarProyecto: (e) => nucleo.github.clonarProyecto(e),
  enlazarCarpeta: (e) => enlazarCarpetaExistente(e),
  alClonar: async (id) => void (await nucleo.hidratar(id))
}
const equipos = new ServicioEquipos(depsEquipos)
/** Notas personales de la cuenta (viven en el servidor: las mismas en todos los equipos y en la app móvil). */
const servicioNotas = new ServicioNotas(servidor)
// Los proyectos locales son de la cuenta pero atados a este equipo: `proyectos.ts` necesita su id para pedirlos y crearlos.
fijarEquipoActual(async () => (await equipos.equipo()).id)

/** Sube los proyectos locales antiguos (`local-…`) a la cuenta atados a este equipo y lleva su tablero y conversaciones al id nuevo. */
async function migrarLocalesAntiguos(): Promise<void> {
  const r = await migrarProyectosLocales()
  await nucleo.reasignarProyectos(r.proyectos, r.grupos)
  await migrarRecursosLocales(r.proyectos, r.grupos)
  for (const p of r.proyectos) void nucleo.hidratar(p.nuevo).catch(() => undefined) // sube lo que había aquí
}
// Cada petición con sesión dice desde qué equipo se hace: el servidor lo muestra en «Dispositivos conectados».
void equipos
  .equipo()
  .then((yo) => servidor.identificarEquipo({ id: yo.id, nombre: yo.nombre, plataforma: process.platform, version: app.getVersion() }))
  .catch(() => undefined)
/** Eventos de los módulos hacia los celulares que miran este equipo (`emitir` se fija al crear el control remoto, más abajo). */
const ganchoRemoto: { emitir?: (canal: 'chat' | 'modulo', datos: unknown) => void } = {}
/** Servicios que crea `registrarIpc` y también usa el control remoto. */
let gestorArchivosRemoto: GestorArchivos | undefined
let programadasRemoto: { operar(o: OperacionProgramadas): Promise<unknown> } | undefined
// Chat entre cuentas: un WebSocket con el servidor (se abre al haber sesión) y las operaciones que pide la interfaz.
const conexionChat = new ConexionChat({
  url: () => servidor.url,
  token: () => servidor.tokenActual(),
  // Los mensajes y las señales de llamada llegan cifrados: `ServicioChat` los abre (en orden) antes de pasarlos a la interfaz.
  alEvento: (e) =>
    servicioChat.recibirEvento(e, (abierto) => {
      avisarPrincipal(Canales.chatEvento, abierto)
      ganchoRemoto.emitir?.('chat', abierto)
    })
})
// Cifrado de extremo a extremo del chat: claves privadas en el llavero del sistema, respaldo (cifrado con la frase) en el servidor.
const cifradoChat = new CifradoChat({
  servidor,
  archivo: join(DIR, 'chat-cifrado.json'),
  cifrador: cifradorDelSistema(),
  alCambio: () => {
    avisarPrincipal(Canales.chatEvento, { t: 'cifrado.cambio' })
    ganchoRemoto.emitir?.('chat', { t: 'cifrado.cambio' })
  }
})
// Compartir pantalla (selector propio con miniaturas) y grabaciones de llamadas en ~/Vídeos/Odesk Code.
const mediosLlamada = new MediosLlamada({
  listarFuentes: () => desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 480, height: 270 }, fetchWindowIcons: true }),
  carpetaGrabaciones: () => join(app.getPath('videos'), 'Odesk Code'),
  wayland: process.platform === 'linux' && (process.env.XDG_SESSION_TYPE === 'wayland' || !!process.env.WAYLAND_DISPLAY),
  // Grabando, la ventana sigue dibujando la llamada aunque esté minimizada o detrás de otra.
  alGrabar: (hay) => principal && !principal.isDestroyed() && principal.webContents.setBackgroundThrottling(!hay)
})
const servicioChat = new ServicioChat(servidor, {
  conexion: conexionChat,
  cifrado: cifradoChat,
  medios: mediosLlamada,
  mostrarEnCarpeta: (ruta) => shell.showItemInFolder(ruta),
  guardarArchivo: async (nombre, datos) => {
    const opciones = { title: 'Guardar archivo', defaultPath: join(app.getPath('downloads'), nombre) }
    const r = principal && !principal.isDestroyed() ? await dialog.showSaveDialog(principal, opciones) : await dialog.showSaveDialog(opciones)
    if (r.canceled || !r.filePath) return false
    await writeFile(r.filePath, datos)
    return true
  }
})

/**
 * Historial local de versiones de los archivos de cada proyecto (independiente de git). Cada versión lleva quién (usuario de GitHub, cuenta)
 * y desde qué equipo. Funciona sin conexión: solo necesita saber qué carpeta tiene cada proyecto en este equipo.
 */
const historial = new ServicioHistorial({
  dir: join(DIR, 'historial'),
  identidad: async () => {
    const [sesion, github, yo] = await Promise.all([servidor.estado().catch(() => undefined), nucleo.tokenGitHub.leer().catch(() => undefined), equipos.equipo().catch(() => undefined)])
    return { ...(github?.usuario ? { usuario: github.usuario } : {}), ...(sesion?.email ? { cuenta: sesion.email } : {}), ...(yo ? { equipoId: yo.id, equipo: yo.nombre } : {}) }
  }
})
depsEquipos.historial = (proyectoId) => historial.resumen(proyectoId)

/**
 * Control de la propia app desde cualquier asistente (Asistente de Odesk, Claude Code en terminales ✦, clientes MCP externos) por el
 * servidor MCP «odesk». Lo que cierra, para, quita o restaura se pregunta aquí, en un diálogo de Odesk, venga de donde venga.
 */
const metaTerminales = new Map<string, MetaTerminal>()
/** Lo que decide si un celular puede contestar las confirmaciones (se fija al crear `servicioRemoto`, más abajo). */
let remotoContesta = (): boolean => false
/**
 * Confirmaciones de Odesk: un diálogo nativo (una pregunta a la vez) que también se contesta desde un celular vinculado (con la
 * contraseña del equipo). La primera respuesta gana y cierra la otra. Devuelve el índice del botón; 0 (el primero, el que niega)
 * si se cierra el diálogo, o sin ventana ni celulares.
 */
const preguntasOdesk = new PreguntasOdesk({
  hayRemoto: () => remotoContesta(),
  mostrar: async (o, signal) => {
    // Solo en desarrollo (pruebas e2e): la respuesta sale de un archivo y la pregunta se anota, porque un diálogo nativo no se pulsa por CDP.
    const e2e = !app.isPackaged ? process.env.ODESK_E2E_CONFIRMAR : undefined
    if (e2e) {
      await appendFile(`${e2e}.log`, JSON.stringify({ pregunta: o.detalle, mensaje: o.mensaje, botones: o.botones }) + '\n')
      // «permitir» = el último botón (una vez); «sesion» = «Permitir en esta sesión» si el diálogo lo ofrece.
      const resp = (await readFile(e2e, 'utf8').catch(() => '')).trim()
      const sesion = o.botones.indexOf('Permitir en esta sesión')
      return resp === 'permitir' ? o.botones.length - 1 : resp === 'sesion' && sesion > 0 ? sesion : 0
    }
    const v = principal
    if (!v || v.isDestroyed()) return undefined
    if (v.isMinimized()) v.restore()
    v.flashFrame(true)
    try {
      const r = await dialog.showMessageBox(v, { type: 'warning', title: 'Odesk Code · Confirmar', message: o.mensaje, detail: o.detalle, buttons: o.botones, defaultId: 0, cancelId: 0, noLink: true, signal })
      return r.response
    } finally {
      if (!v.isDestroyed()) v.flashFrame(false)
    }
  }
})
function preguntarEnOdesk(o: { mensaje: string; detalle: string; botones: string[] }): Promise<number> {
  return preguntasOdesk.preguntar(o)
}
/**
 * Aprobaciones «Permitir en esta sesión»: `cliente|clase` (p. ej. «claude-code|terminal_cerrar»). Solo en memoria: se olvidan al cerrar
 * Odesk. Solo se ofrece cuando quien pregunta da una `clase`; lo que no la da (gastar créditos, borrar archivos, JS en Chrome…) se
 * pregunta siempre.
 */
const permitidosEnSesion = new Set<string>()
const confirmarEnOdesk = async (pregunta: string, cliente?: string, clase?: string): Promise<boolean> => {
  const clave = clase ? `${cliente ?? ''}|${clase}` : undefined
  if (clave && permitidosEnSesion.has(clave)) return true
  // «Permitir» (una vez) va el último: las pruebas e2e eligen el último botón y no deben dejar nada recordado.
  const botones = clave ? ['Rechazar', 'Permitir en esta sesión', 'Permitir'] : ['Rechazar', 'Permitir']
  const r = await preguntarEnOdesk({ mensaje: `${cliente ? `«${cliente}»` : 'Un asistente'} quiere hacer esto en Odesk:`, detalle: pregunta, botones })
  if (clave && r === 1) permitidosEnSesion.add(clave)
  return r >= 1
}
const operarArranque = <K extends NombreOperacionArranque>(op: K, entrada: OperacionesArranque[K]['entrada']): Promise<OperacionesArranque[K]['salida']> =>
  ejecutarOperacionArranque(arranque, op, entrada)
const controlApp = new ControlApp({
  proyectos: () => leerProyectos(),
  pendientes: () => proyectosSinCarpeta(),
  quitarProyecto: async (id) => {
    await eliminarProyecto(id)
    await nucleo.tareas.desvincular({ proyectoId: id })
  },
  clonar: ({ proyectoId, carpetaPadre }) => equipos.clonarPendiente({ proyectoId, carpetaPadre: carpetaPadre ?? (existsSync(join(homedir(), 'dev')) ? join(homedir(), 'dev') : homedir()) }),
  terminales: {
    vivas: () => terminales.ids(),
    meta: (id) => metaTerminales.get(id),
    historial: (id) => terminales.historialDe(id).texto,
    enShell: (id) => terminales.enShell(id),
    escribir: (id, datos) => terminales.escribir(id, datos),
    cerrar: (id) => terminales.cerrar(id),
    crear: async ({ cwd, proyectoId, claude, titulo }) => {
      if (cwd && !(await comprobarAhora(cwd))) throw new Error(mensajeSinConexion(cwd))
      const prov = claude ? await obtenerProveedor('claude') : undefined
      if (claude && !prov) throw new Error('No hay un proveedor «claude» configurado en Odesk.')
      const comando = prov ? await comandoConAgentes(prov.comando, proyectoId) : undefined
      const id = terminales.crear({ cwd, cols: 120, rows: 32 }, prov && { comando: comando!, env: prov.env })
      metaTerminales.set(id, { proyectoId, titulo, claude, ia: true, creada: Date.now() })
      if (principal && !principal.isDestroyed()) duenos.set(id, principal.webContents.id)
      return id
    }
  },
  arranque: {
    listar: (proyectoId) => operarArranque('listar', { proyectoId }),
    estados: (proyectoId) => operarArranque('estados', { proyectoId }),
    revisar: (proyectoId, ids) => operarArranque('revisar', { proyectoId, ...(ids ? { ids } : {}) }),
    arrancar: (proyectoId, ids) => operarArranque('arrancar', { proyectoId, ...(ids ? { ids } : {}) }),
    detener: (proyectoId, ids) => operarArranque('detener', { proyectoId, ...(ids ? { ids } : {}) })
  },
  sesiones: { listar: (proyectoId) => nucleo.sesiones.listar(proyectoId), transcripcion: (id) => nucleo.sesiones.transcripcion(id) },
  ajustes: { leer: (clave) => leerAjustes(clave), fijar: (clave, cambios) => fijarAjustes(clave, cambios) },
  cuentas: { estado: () => nucleo.cuentaEstado(), activar: (id) => nucleo.cuentaActivar(id) },
  consumo: () => nucleo.medidor.resumen(),
  historial: (op, entrada) => ejecutarOperacionHistorial(historial, op, entrada),
  interfaz: (a) => avisarPrincipal(Canales.iaAccion, a),
  proyectosEdicion: {
    renombrar: (id, nombre) => renombrarProyecto(id, nombre),
    moverGrupo: (id, grupoId) => moverProyectoAGrupo(id, grupoId),
    crearGrupo: async (nombre) => ({ id: (await crearGrupo(nombre)).id }),
    renombrarGrupo: (id, nombre) => renombrarGrupo(id, nombre),
    eliminarGrupo: (id) => eliminarGrupo(id),
    agregar: async ({ ruta, nombre, grupoId, modo }) => {
      const r = await agregarProyectos({ modo: modo ?? 'compartido', ...(grupoId ? { grupoId } : {}), proyectos: [{ nombre, ruta }] })
      const absoluta = resolve(ruta.replace(/^~(?=$|[\\/])/, homedir()))
      const p = r.datos.proyectos.find((x) => resolve(x.ruta) === absoluta)
      return { proyectos: p ? [{ id: p.id, nombre: p.nombre }] : [], errores: [...r.errores.map((x) => x.mensaje), ...(r.avisos ?? [])] }
    }
  },
  arranqueConfig: {
    guardar: (proyectoId, comando) => operarArranque('guardar', { proyectoId, comando }),
    eliminar: (proyectoId, id) => operarArranque('eliminar', { proyectoId, id })
  },
  comandos: {
    listar: (ambito) => nucleo.comandos.listar(ambito),
    guardar: (c, ambito) => nucleo.comandos.guardar(c, ambito),
    eliminar: (nombre, ambito) => nucleo.comandos.eliminar(nombre, ambito)
  },
  agentes: { biblioteca: () => leerBiblioteca(), activar: (destino, id, activo) => activarRecurso(destino, id, activo) },
  equipos: (op, entrada) => ejecutarOperacionEquipos(equipos, depsEquipos, op, entrada),
  api: (op, entrada) => ejecutarOperacionApi(servicioApi, op, entrada),
  chat: async (op, entrada) => {
    const r = await ejecutarOperacionChat(servicioChat, op, entrada)
    if (!r.ok) throw new Error(r.mensaje)
    return r.valor
  },
  notificar: (titulo, cuerpo) => mostrarNotificacion(titulo, cuerpo)
})
nucleo.conectarApp(controlApp, confirmarEnOdesk)
// Compilaciones de apps móviles desde cualquier asistente (EAS nube, limpiar y borrar se confirman aquí con los tamaños reales).
nucleo.conectarCompilaciones(new ControlCompilacionesIA(compilaciones, (pregunta, cliente) => confirmarEnOdesk(pregunta, cliente), (a) => avisarPrincipal(Canales.iaAccion, a)))
nucleo.conectarVideos(new ControlVideosIA(videos, (pregunta, cliente) => confirmarEnOdesk(pregunta, cliente)))

/**
 * Control de este equipo desde el celular (app móvil vinculada por QR). Apagado por defecto; todo lo que viaja va cifrado de
 * extremo a extremo y cada aprobación desde el celular pide la contraseña del usuario del sistema. Ver `remoto/servicio.ts`.
 */
const servicioRemoto = new ServicioRemoto({
  archivo: join(DIR, 'remoto.json'),
  cifrador: cifradorDelSistema(),
  equipo: async () => {
    const yo = await equipos.equipo()
    return { id: yo.id, nombre: yo.nombre }
  },
  plataforma: process.platform,
  version: app.getVersion(),
  servidor: {
    url: () => servidor.url,
    token: () => servidor.tokenActual(),
    get: (ruta) => servidor.get(ruta),
    delete: (ruta) => servidor.delete(ruta)
  },
  nucleo: {
    ejecutar: (sol, alEvento) => nucleo.ejecutar(sol, alEvento),
    cancelar: (id) => nucleo.cancelar(id),
    responder: (id, d) => nucleo.responder(id, d),
    sesiones: {
      listar: (p) => nucleo.sesiones.listar(p),
      transcripcion: (id) => nucleo.sesiones.transcripcion(id),
      guardarTranscripcion: (id, turnos, p) => nucleo.sesiones.guardarTranscripcion(id, turnos, p)
    },
    modelos: async () => (await nucleo.modelos()) as readonly { id: string }[],
    registrarArchivoTocado: (p, ev) => nucleo.registrarArchivoTocado(p, ev),
    comandos: (p) => nucleo.comandos.efectivos(p),
    ejecutarComando: (p, nombre, args, alEvento) => nucleo.ejecutarComando(p, nombre, args, alEvento),
    preguntarLateral: (id, prompt, alEvento, adjuntos) => nucleo.preguntarLateral(id, prompt, alEvento, adjuntos),
    rebobinar: (sesionId, mensajeId, soloVer) => nucleo.rebobinar(sesionId, mensajeId, soloVer),
    adjuntos: { guardar: (nombre, datos) => nucleo.adjuntos.guardar(nombre, datos), obtener: (id) => nucleo.adjuntos.obtener(id) },
    ejecutarOdesk: (nombre, entrada, ctx) => nucleo.ejecutarHerramienta(nombre, entrada, ctx)
  },
  // El escritorio guarda el grupo en `grupo`; el control remoto lo usa como `grupoId` (chat de grupo, lista de proyectos).
  proyectos: async () => (await leerProyectos()).proyectos.map((p) => ({ id: p.id, nombre: p.nombre, ruta: p.ruta, ...(p.grupo ? { grupoId: p.grupo } : {}) })),
  ajustes: (clave) => leerAjustes(clave),
  control: () => controlApp,
  ejecutarHerramienta: (control, nombre, entrada, ctx, confirmar) => ejecutarHerramientaApp(control, nombre, entrada, ctx, confirmar),
  verificarPassword: (pw) => verificarPassword(pw),
  verificarSudo: (id, pw) => verificarSudo(id, pw),
  generarQr: (texto) => qrADataUrl(texto, { errorCorrectionLevel: 'M', margin: 1, width: 320 }),
  alCambio: (e) => avisarPrincipal(Canales.remotoEstado, e),
  // Los mismos servicios que atienden a la interfaz: el celular hace lo mismo que esta ventana (política en `@shared/remoto-modulos`).
  modulos: (modulo, op, entrada) => modulosRemotos(modulo, op, entrada),
  preguntas: preguntasOdesk
})
remotoContesta = () => servicioRemoto.puedeContestar()
/** Lo contrario: controlar otro Odesk de la cuenta desde esta ventana, o desde una propia por PC («Controlar otro PC»). Ver `remoto/control-pc.ts`. */
const controlPc = new VistaControlPc(
  new ServicioControlPc({
    archivo: join(DIR, 'control-pc.json'),
    cifrador: cifradorDelSistema(),
    carpeta: carpetaControlPc({ empaquetada: app.isPackaged, recursos: process.resourcesPath, rutaApp: app.getAppPath() }),
    servidor: { url: () => servidor.url, token: () => servidor.tokenActual(), estado: () => servidor.estado() },
    equipo: async () => {
      const yo = await equipos.equipo()
      return { id: yo.id, nombre: yo.nombre }
    },
    plataforma: process.platform,
    version: app.getVersion()
  }),
  join(__dirname, '../preload/control-pc.js'),
  (titulo) => crearVentana({ controlPc: true, titulo, ancho: 1200, alto: 800 })
)
ganchoRemoto.emitir = (canal, datos) => servicioRemoto.emitirModulo(canal, datos)
// Dictado: el del escritorio llega ya en PCM; el del celular llega comprimido y lo decodifica la ventana principal (Web Audio).
const decodificadorVoz = new DecodificadorPorVentana((id, audio) => {
  if (!principal || principal.isDestroyed()) return false
  principal.webContents.send(Canales.vozDecodificarPedir, { id, audio })
  return true
})
const voz = new ServicioVoz(process.env.ODESK_VOZ_MOTOR_FALSO === '1' ? crearMotorFalso() : crearMotorWhisper(join(DIR, 'modelos')), (audio) => decodificadorVoz.decodificar(audio))
const modulosRemotos = crearModulosRemotos({
  nucleo,
  tareas: (op, e) => ejecutarOperacionTareas(nucleo.tareas, op, e),
  git: (op, e) => ejecutarOperacionGit(carpetaDeProyecto, op, e, nucleo.github.credencialesPara),
  github: (op, e) => ejecutarOperacionGitHub(nucleo.github, op, e),
  api: (op, e) => ejecutarOperacionApi(servicioApi, op, e),
  // El chat devuelve `{ok, valor}` (en el escritorio lo desenvuelve el preload): aquí también, para que el celular reciba el valor.
  chat: async (op, e) => {
    const r = await ejecutarOperacionChat(servicioChat, op, e)
    if (!r.ok) throw new Error(r.mensaje)
    return r.valor
  },
  equipos: (op, e) => ejecutarOperacionEquipos(equipos, depsEquipos, op, e),
  historial: (op, e) => ejecutarOperacionHistorial(historial, op, e),
  arranque: (op, e) => ejecutarOperacionArranque(arranque, op as never, e as never),
  ngrok: (op, e) => ejecutarOperacionNgrok(ngrok, op as never, e as never),
  compilaciones: async (op, e) => {
    if (op !== 'descargar') return compilaciones.operar(op as never, e as never)
    // El artefacto al celular (APK, IPA…), con el tope de Ajustes → «Descarga al celular».
    const id = typeof e.id === 'string' ? e.id : ''
    const ruta = await compilaciones.servicio.rutaArtefacto(id)
    const tope = (await compilaciones.operar('ajustes', {})).descargaMovilMaxMb * 1024 * 1024
    const { size } = await stat(ruta)
    if (size > tope) throw new Error(`El artefacto ocupa ${Math.round(size / 1048576)} MB y el tope de descarga al celular es ${Math.round(tope / 1048576)} MB (Compilaciones → Ajustes).`)
    return { datos: new Uint8Array(await readFile(ruta)), nombre: basename(ruta), tipo: ruta.endsWith('.apk') ? 'application/vnd.android.package-archive' : 'application/octet-stream', bytes: size, limite: tope }
  },
  videos: (op, e) => videos.operar(op as never, e as never),
  credenciales: (op, e) => ejecutarOperacionCredenciales(op as 'listar' | 'guardar' | 'eliminar', e as never),
  chrome: (op, e) => ejecutarOperacionChrome(puenteChrome, { carpeta: carpetaChrome, abrirCarpeta: async () => '' }, op as NombreOperacionChrome, e),
  cuenta: (op, e) => operarCuenta(op as NombreOperacionCuenta, e),
  acceso: async (op, e) => {
    const r = await ejecutarOperacionAcceso(servicioAcceso, {}, op, e)
    if (!r.ok) throw new Error(r.mensaje)
    return r.valor
  },
  archivos: () => gestorArchivosRemoto,
  programadas: () => programadasRemoto,
  remoto: { estado: () => servicioRemoto.estado(), revocar: (id) => servicioRemoto.revocar(id), nuevoQr: (minutos) => servicioRemoto.nuevoQr(minutos) },
  proyectos: {
    listar: () => leerProyectos(),
    validarRuta: (ruta) => validarRuta(ruta),
    sugerirRutas: (prefijo) => sugerirRutas(prefijo),
    agregar: (sol) => agregarYHidratar(sol as unknown as SolicitudAgregar),
    eliminar: (id) => quitarProyecto(id),
    moverGrupo: (id, grupoId) => moverProyectoAGrupo(id, grupoId),
    renombrar: (id, nombre) => renombrarProyecto(id, nombre),
    cambiarCarpeta: (id, ruta, confirmar) => cambiarCarpeta(id, ruta, confirmar),
    eliminarGrupo: (id) => quitarGrupo(id),
    cambiarModo: (grupoId, modo) => cambiarModoGrupo(grupoId, modo)
  },
  agentes: {
    listar: () => leerBiblioteca(),
    guardar: (r) => guardarRecurso(r),
    eliminar: (id) => eliminarRecurso(id),
    activar: (d, id, activo) => activarRecurso(d, id, activo),
    sugerir: (id) => sugerirRecursos(id),
    carpeta: (id) => listarRecursosDeProyecto(id),
    copiar: (s) => copiarEntreProyectos(s)
  },
  proveedores: { listar: () => listarProveedores(), guardar: (p) => guardarProveedor(p), eliminar: (id) => eliminarProveedor(id) },
  ajustes: { leer: (clave) => leerAjustes(clave), fijar: (clave, cambios) => fijarAjustes(clave, cambios as never) },
  mcpExterno: { estado: () => estadoMcpExterno(), instalar: (cliente, instalar) => instalarMcpExterno(cliente as ClienteMcpExterno, instalar) },
  puertos: () => servidoresLocales(),
  voz: { estado: () => voz.estado(), transcribirAudio: (audio, idioma) => voz.transcribirAudio(audio, idioma) }
})
nucleo.alEscribirIA = (momento, proyectoId, ruta, meta) => {
  const hecho = momento === 'antes' ? historial.antesDeEscribir(proyectoId, ruta) : historial.despuesDeEscribir(proyectoId, ruta, 'ia', meta)
  void hecho.catch(() => undefined)
}
async function sincronizarHistorial(): Promise<void> {
  try {
    // Un proyecto en un montaje de red caído se deja fuera: vigilar su carpeta colgaría el proceso. Vuelve solo cuando responde.
    await historial.sincronizarProyectos(Object.entries(await rutasLocales.todas()).filter(([, ruta]) => !rutaCaida(ruta)).map(([id, ruta]) => ({ id, ruta })))
  } catch (err) {
    console.warn('No se pudo preparar el historial local:', (err as Error).message)
  }
}
// Un proyecto recién agregado o clonado ya tiene historial: sin esto fallaba con «no está en este equipo» hasta la siguiente ronda (15 s).
rutasLocales.alCambiar = () => void sincronizarHistorial()

/** Proyectos en carpetas montadas por red (SSH…): si el montaje se cae se cierran sus terminales y no se abren hasta que vuelva. */
const monitorConexion = new MonitorConexion(
  async () => (await leerProyectos()).proyectos.map((p) => ({ id: p.id, ruta: p.ruta })),
  ({ proyectoIds, ruta, conectada }) => {
    if (!conectada) {
      for (const [ptyId, m] of metaTerminales) {
        if (m.proyectoId && proyectoIds.includes(m.proyectoId)) {
          terminales.cerrar(ptyId)
          duenos.delete(ptyId)
          metaTerminales.delete(ptyId)
        }
      }
    } else void sincronizarHistorial()
    const cambio: CambioConexion = {
      proyectoIds,
      conectada,
      mensaje: conectada ? `Se recuperó la conexión con ${ruta}.` : mensajeSinConexion(ruta)
    }
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(Canales.proyectosConexion, cambio)
  }
)

let bucleCuenta: NodeJS.Timeout | undefined
const CADA_MS = 30_000

/** Hay un cambio o un inicio de sesión en marcha: no se sincroniza hasta tener los datos locales de la cuenta que entra. */
let cambiandoCuenta = false

/**
 * Una pasada: datos de la cuenta (crean proveedores y servidores MCP), sus claves, y los cambios de los proyectos. Nunca lanza. Si ya hay
 * una en marcha (el bucle, el botón «Sincronizar» y el cierre pueden coincidir; con muchos proyectos una pasada supera los 30 s) se
 * espera a esa: dos a la vez subirían la bóveda sobre la misma versión y bajarían dos veces lo mismo. Con `completa` se espera a una
 * que empiece después de esta llamada (`pasadaUnica`).
 */
function sincronizarCuenta(completa = false): Promise<{ ok: boolean; mensaje: string }> {
  return pasadasCuenta.pasar(completa)
}
const pasadasCuenta = pasadaUnica(pasadaCuenta)

async function pasadaCuenta(): Promise<{ ok: boolean; mensaje: string }> {
  // Mientras se cambia de cuenta el token ya es el nuevo pero los datos locales aún son de la anterior: subirlos mezclaría las dos
  // cuentas. Se mira aquí (no al pedirla): una pasada encolada puede empezar justo cuando ya se está cambiando.
  if (cambiandoCuenta) return { ok: false, mensaje: 'Cambiando de cuenta…' }
  try {
    const r = await syncCuenta.sincronizar()
    const b = await boveda.sincronizar()
    await nucleo.sync.vaciar() // lo que esperaba para subirse (tareas, conversaciones…)
    await equipos.informar(true).catch((err) => console.warn('No se pudo informar el estado de git:', (err as Error).message)) // rama y commit de este equipo
    const p = await nucleo.hidratarTodos(true) // y lo que cambió en los proyectos desde otros equipos
    const bajados = r.bajados + b.bajadas + p.tareas + p.chats + p.trazas
    return { ok: true, mensaje: `Sincronizado: ${r.subidos + b.subidas} subido(s), ${bajados} bajado(s), ${r.borrados + p.borrados} borrado(s).` }
  } catch (err) {
    if (!(err instanceof ErrorSesion)) console.warn('No se pudo sincronizar la cuenta:', (err as Error).message)
    return { ok: false, mensaje: err instanceof ErrorServidor ? err.message : 'No se pudo sincronizar.' }
  }
}

function iniciarBucleCuenta(): void {
  detenerBucleCuenta()
  conexionChat.iniciar()
  servicioRemoto.iniciar()
  void sincronizarCuenta()
  bucleCuenta = setInterval(() => {
    void sincronizarCuenta()
    // Control desde el celular: si la conexión se paró por la sesión, se reanuda (los cortes de red los reintenta ella sola).
    servicioRemoto.mantener()
  }, CADA_MS)
  bucleCuenta.unref()
}

/**
 * Control desde el celular y chat: al volver de suspensión, desbloquear la pantalla o recuperar la red, su conexión se comprueba y, si
 * murió, se reabre ya (sin esperar a que el latido lo descubra ni a la pausa de reintento).
 */
function vigilarRedYSuspension(): void {
  const reconectarYa = (): void => {
    servicioRemoto.reconectarYa()
    conexionChat.reconectarYa()
  }
  powerMonitor.on('resume', reconectarYa)
  powerMonitor.on('unlock-screen', reconectarYa)
  let enLinea = net.isOnline()
  setInterval(() => {
    const ahora = net.isOnline()
    if (ahora && !enLinea) reconectarYa()
    enLinea = ahora
  }, 3000).unref()
}

function detenerBucleCuenta(): void {
  conexionChat.detener()
  servicioRemoto.detener()
  // Nada descifrado de esta cuenta se queda en memoria (otra cuenta puede entrar en el mismo proceso).
  servicioChat.olvidar()
  if (bucleCuenta) clearInterval(bucleCuenta)
  bucleCuenta = undefined
}

async function conBoveda(fn: () => Promise<unknown>): Promise<ResultadoBoveda> {
  try {
    await fn()
    return { ok: true, estado: await boveda.estado() }
  } catch (err) {
    if (err instanceof ErrorServidor) return { ok: false, mensaje: err.message }
    throw err
  }
}

/** Error del servidor -> resultado para la interfaz (con la marca de «cuenta sin activar»). Lo demás se propaga. */
function falloSesion(err: unknown): { ok: false; mensaje: string; verificacionPendiente?: boolean } {
  if (err instanceof ErrorServidor) return { ok: false, mensaje: err.message, ...(err.codigo === 'VERIFICACION_PENDIENTE' ? { verificacionPendiente: true } : {}) }
  throw err
}

/**
 * Deja en la carpeta de datos los de la cuenta `id` (`cambiarPerfil`). Si eran de otra, se borra también lo del navegador integrado
 * (cookies, historial) y lo guardado por la interfaz, y hay que reiniciar. Si no se puede, la app se queda sin sesión abierta (la
 * guardada no se toca): con la sesión de una cuenta y los datos de otra se subirían los de una a la otra.
 */
async function dejarPerfilDe(id: string, antesDeMover?: () => Promise<unknown>): Promise<ResultadoPerfil | 'error'> {
  try {
    // El registro técnico deja de escribir mientras se mueven los datos: lo pendiente de una cuenta no puede acabar en la carpeta de la
    // otra ni subirse con su sesión.
    const r = await cambiarPerfil(DIR, id, async () => {
      await antesDeMover?.()
      await registro.pausar()
    })
    if (r !== 'cambiado') return r
    await session.fromPartition('persist:navegador').clearStorageData().catch(() => undefined)
    await controlPc.borrarDatos().catch(() => undefined)
    await session.defaultSession.clearStorageData({ storages: ['localstorage', 'indexdb'] }).catch(() => undefined)
    return r
  } catch (err) {
    registro.reanudar()
    registro.registrar({ level: 'error', source: 'main', kind: 'perfil-cuenta', message: (err as Error).message })
    servidor.apartar()
    return 'error'
  }
}

/**
 * Tras abrir sesión: deja en `~/.odesk-agent` los datos locales de ESA cuenta (si eran de otra, se apartan y la app se reinicia para
 * no usar nada cacheado), importa los proyectos del formato antiguo y baja el contexto de los proyectos de este equipo.
 * `conCredenciales`: se entró con contraseña, código o Google (no pasando a una cuenta guardada): desbloquea el PIN de inicio.
 */
async function conSesion(entrar: () => Promise<EstadoSesion>, conCredenciales = true): Promise<ResultadoSesion> {
  // Primero se para la sincronización (y se espera a la pasada en marcha) para no mezclar datos de dos cuentas. También sin sesión
  // abierta: si la anterior venció, su bucle sigue vivo y una pasada podía colarse entre el token nuevo y el cambio de perfil.
  cambiandoCuenta = true
  detenerBucleCuenta()
  await pasadasCuenta.terminar()
  let estado: EstadoSesion
  try {
    estado = await entrar()
  } catch (err) {
    cambiandoCuenta = false
    if ((await servidor.estado().catch(() => undefined))?.activa) iniciarBucleCuenta() // no cambió nada: sigue la de antes
    return falloSesion(err)
  }
  // `relanzarApp` sale sin pasar por `before-quit`: la compilación y la grabación en marcha se cierran antes de apartar sus datos.
  // También se quita la marca de sesión: ese reinicio no es un cierre inesperado.
  const cerrarTrabajos = async (): Promise<void> => {
    await Promise.all([compilaciones.cerrar(15_000), videos.cerrar()]).catch(() => undefined)
    marcaSesion.cerrar()
  }
  const perfil = estado.usuarioId ? await dejarPerfilDe(estado.usuarioId, cerrarTrabajos) : 'igual'
  if (perfil === 'error') {
    cambiandoCuenta = false
    marcaSesion.abrir()
    servidor.alPerderSesion?.()
    return { ok: false, mensaje: 'No se pudieron preparar en este equipo los datos de esa cuenta (¿disco lleno o sin permisos?). Vuelve a intentarlo; no se ha perdido nada.' }
  }
  // El PIN es de cada cuenta: se abre ya con los datos de la nueva en la carpeta.
  if (conCredenciales) await pinLocal.abrir().catch(() => undefined)
  if (perfil === 'cambiado') {
    terminales.cerrarTodas()
    await pinLocal.recordarAlReiniciar().catch(() => undefined)
    setTimeout(relanzarApp, 200)
    return { ok: true, estado }
  }
  cambiandoCuenta = false
  controlPc.cerrarVentanas() // las páginas abiertas llevan la sesión anterior
  await importarProyectosLocales().catch((err) => console.error('No se pudieron importar los proyectos locales:', err))
  await migrarLocalesAntiguos().catch((err) => console.error('No se pudieron subir los proyectos locales antiguos:', err))
  void nucleo.hidratarTodos()
  iniciarBucleCuenta()
  return { ok: true, estado }
}

async function paso(fn: () => Promise<{ mensaje?: string } | void>, exito: string): Promise<ResultadoPaso> {
  try {
    const r = await fn()
    return { ok: true, mensaje: (r && r.mensaje) || exito }
  } catch (err) {
    return falloSesion(err)
  }
}

/** Ventanas ocultadas al bloquear con el PIN (terminales separadas, navegador, control de otro PC): vuelven al desbloquear. */
const ocultasPorBloqueo = new Set<BrowserWindow>()
function ocultarSecundarias(): void {
  for (const w of BrowserWindow.getAllWindows()) {
    if (w === principal || w.isDestroyed() || !w.isVisible()) continue
    ocultasPorBloqueo.add(w)
    w.hide()
  }
}
function mostrarSecundarias(): void {
  for (const w of ocultasPorBloqueo) if (!w.isDestroyed()) w.showInactive()
  ocultasPorBloqueo.clear()
}

/** «Cerrar sesión» en este equipo (también tras agotar los intentos del PIN). */
function cerrarSesionAqui(): Promise<EstadoSesion> {
  detenerBucleCuenta()
  controlPc.cerrarVentanas()
  void pinLocal.cerrar()
  mostrarSecundarias()
  return servidor.cerrar()
}

/** PIN de inicio (canal `sesion:pin`). Agotar los intentos cierra la sesión: se vuelve a entrar con la contraseña de la cuenta. */
async function operarPin(op: NombreOperacionPin, e: Record<string, unknown>): Promise<unknown> {
  let r: ResultadoPin
  switch (op) {
    case 'estado':
      return pinLocal.estado()
    case 'desbloquear':
      r = await pinLocal.desbloquear(e.pin)
      if (r.ok) mostrarSecundarias()
      break
    case 'bloquear':
      r = await pinLocal.bloquear()
      if (r.ok) ocultarSecundarias()
      break
    case 'crear':
      r = await pinLocal.crear(e.pin)
      break
    case 'cambiar':
      r = await pinLocal.cambiar(e.actual, e.nuevo)
      break
    case 'quitar':
      r = await pinLocal.quitar(e.actual)
      break
    default:
      throw new Error('Operación de PIN desconocida')
  }
  if (r.ok || !r.agotado) return r
  registro.registrar({ level: 'warn', source: 'main', kind: 'pin-agotado', message: 'Demasiados intentos con el PIN de inicio: se cerró la sesión' })
  return { ...r, sesion: await cerrarSesionAqui() }
}

/** Operaciones de cuenta (canal `sesion:cuenta`). */
async function operarCuenta(op: NombreOperacionCuenta, e: Record<string, unknown>): Promise<unknown> {
  const t = (k: string): string => String(e[k] ?? '')
  switch (op) {
    case 'registrar':
      return paso(() => servidor.registrar(t('email'), t('password')), 'Te enviamos un código a tu correo.')
    case 'verificar':
      return conSesion(() => servidor.verificar(t('email'), t('code'), t('password')))
    case 'reenviar':
      return paso(() => servidor.reenviarVerificacion(t('email')), 'Te enviamos un código nuevo.')
    case 'olvido':
      return paso(() => servidor.olvidePassword(t('email')), 'Si hay una cuenta con ese correo, te enviamos un código.')
    case 'restablecer':
      return conSesion(() => servidor.restablecer(t('email'), t('code'), t('password')))
    case 'cambiarPassword':
      return paso(() => servidor.cambiarPassword(t('nueva')), 'Contraseña cambiada. Se cerró la sesión en tus otros equipos.')
    case 'cerrarTodas':
      detenerBucleCuenta()
      try {
        const estado = await servidor.cerrarTodas()
        controlPc.cerrarVentanas()
        void pinLocal.cerrar()
        return { ok: true as const, estado }
      } catch (err) {
        iniciarBucleCuenta() // no se cerró en ningún sitio: todo sigue como estaba
        return falloSesion(err)
      }
    case 'cuentasGuardadas':
      return servidor.cuentasGuardadas()
    case 'cambiarCuenta':
      return conSesion(() => servidor.cambiarA(t('email')), false) // sin contraseña: si esa cuenta tiene PIN y la app estaba bloqueada, se pedirá
    case 'quitarCuenta': {
      const activa = (await servidor.cuentasGuardadas()).find((c) => c.email.toLowerCase() === t('email').toLowerCase())?.activa
      if (activa) {
        detenerBucleCuenta()
        controlPc.cerrarVentanas()
        void pinLocal.cerrar()
      }
      await servidor.quitarGuardada(t('email'))
      return { ok: true as const }
    }
    case 'dispositivos':
      return servidor.dispositivos()
    case 'cerrarDispositivo': {
      const id = t('id')
      if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error('Dispositivo no válido')
      return servidor.cerrarDispositivo(id).then(() => ({ ok: true as const }))
    }
    case 'cerrarOtros':
      return servidor.cerrarOtros()
    case 'sincronizar':
      return sincronizarCuenta(true)
    case 'bovedaEstado':
      return conBoveda(async () => undefined)
    case 'bovedaCrear':
      return conBoveda(() => boveda.crear(t('frase')))
    case 'bovedaDesbloquear':
      return conBoveda(() => boveda.desbloquear(t('frase')))
    case 'bovedaCambiarFrase':
      return conBoveda(() => boveda.cambiarFrase(t('actual'), t('nueva')))
    case 'bovedaBloquear':
      return conBoveda(() => boveda.bloquear())
    case 'bovedaReiniciar':
      return conBoveda(() => boveda.reiniciar())
    default:
      throw new Error(`Operación de cuenta desconocida: ${String(op)}`)
  }
}

// --- Proyectos: lo mismo desde la interfaz (IPC) y desde el celular (control remoto) ---

async function agregarYHidratar(sol: SolicitudAgregar) {
  const r = await agregarProyectos(sol)
  // Carpetas que ya eran un proyecto de la cuenta (otra computadora): se baja su tablero y conversaciones en segundo plano.
  for (const id of r.reanudados ?? []) void nucleo.hidratar(id).catch((err) => console.warn('No se pudo bajar el contexto del proyecto:', (err as Error).message))
  return r
}

async function quitarProyecto(id: string) {
  const datos = await eliminarProyecto(id)
  await nucleo.tareas.desvincular({ proyectoId: id }) // sus tareas no se pierden: quedan sueltas
  return datos
}

async function cambiarCarpeta(id: string, ruta: string, confirmar: boolean) {
  const r = await cambiarCarpetaProyecto({ proyectoId: id, ruta, ...(confirmar ? { confirmar: true } : {}) })
  return { datos: await leerProyectos(), ...(r.aviso ? { aviso: r.aviso } : {}) }
}

async function quitarGrupo(id: string): Promise<Awaited<ReturnType<typeof eliminarGrupo>>> {
  const datos = await eliminarGrupo(id)
  await nucleo.tareas.desvincular({ grupoId: id })
  return datos
}

async function cambiarModoGrupo(grupoId: string | null, modo: string) {
  if (modo !== 'local' && modo !== 'remoto') throw new Error('Modo desconocido.')
  await migrarLocalesAntiguos() // lo antiguo (`local-…`) se sube antes, con sus tareas, conversaciones y agentes
  const r = await cambiarModo(grupoId, modo)
  // Hoy los ids no cambian; si cambió alguno (antiguo que no se pudo subir antes), su tablero y conversaciones lo siguen.
  await nucleo.reasignarProyectos(r.proyectos, r.grupo)
  return { datos: r.datos, avisos: r.avisos }
}

function registrarIpc(): void {
  programadasRemoto = registrarIpcCore(nucleo).programadas
  // Lo lanzado desde el celular se ve en vivo en la ventana principal (y una solicitud respondida en otro sitio sale del modal).
  const espejo = new EspejoCelular((s) => {
    if (principal && !principal.isDestroyed()) principal.webContents.send(s.canal === 'evento' ? Canales.coreEvento : Canales.coreExterna, s.datos)
  })
  busAsistente.oir((a) => espejo.alBus(a))
  gestorArchivosRemoto = registrarIpcArchivos(historial)
  ipcMain.handle(Canales.gitOperar, (_e, op: string, entrada: unknown) => ejecutarOperacionGit(carpetaDeProyecto, op, entrada, nucleo.github.credencialesPara))
  const vigilanteGit = new VigilanteGit(carpetaDeProyecto, (id, proyectoId) => {
    const wc = webContents.fromId(id)
    if (wc && !wc.isDestroyed()) wc.send(Canales.gitCambios, proyectoId)
  })
  const vigiladasGit = new WeakSet<WebContents>()
  ipcMain.handle(Canales.gitVigilar, async (e, proyectoId: unknown, activo: unknown) => {
    const wc = e.sender
    if (!activo) return vigilanteGit.soltar(wc.id, String(proyectoId))
    if (!vigiladasGit.has(wc)) {
      vigiladasGit.add(wc)
      const id = wc.id
      wc.once('destroyed', () => vigilanteGit.soltarVentana(id))
      wc.on('did-start-navigation', (_ev, _url, enLugar, enPrincipal) => enPrincipal && !enLugar && vigilanteGit.soltarVentana(id))
    }
    await vigilanteGit.vigilar(wc.id, String(proyectoId))
  })
  ipcMain.handle(Canales.githubOperar, (_e, op: string, entrada: unknown) => ejecutarOperacionGitHub(nucleo.github, op, entrada))
  ipcMain.handle(Canales.mcpExterno, (_e, op: string, cliente?: string) => {
    if (op === 'estado') return estadoMcpExterno()
    if ((op === 'instalar' || op === 'quitar') && typeof cliente === 'string') return instalarMcpExterno(cliente as ClienteMcpExterno, op === 'instalar')
    throw new Error('Operación no válida')
  })
  ipcMain.handle(Canales.historialOperar, (_e, op: string, entrada: unknown) => ejecutarOperacionHistorial(historial, op, entrada))
  ipcMain.handle(Canales.vozEstado, () => voz.estado())
  ipcMain.handle(Canales.vozTranscribir, (_e, pcm: unknown, duracionMs: unknown, idioma: unknown) => voz.transcribir(pcm, Number(duracionMs) || 0, idioma))
  // Solo la ventana principal recibe las peticiones de decodificar: una respuesta de otra ventana se ignora.
  ipcMain.handle(Canales.vozDecodificarRespuesta, (e, id: unknown, pcm: unknown, error: unknown) => {
    if (principal && !principal.isDestroyed() && e.sender.id === principal.webContents.id) decodificadorVoz.responder(id, pcm, error)
  })
  ipcMain.handle(Canales.arranqueOperar, (_e, op: string, entrada: unknown) => ejecutarOperacionArranque(arranque, op as never, entrada as never))
  ipcMain.handle(Canales.ngrokOperar, (_e, op: string, entrada: unknown) => ejecutarOperacionNgrok(ngrok, op as never, entrada as never))
  ipcMain.handle(Canales.compilacionesOperar, (_e, op: string, entrada: unknown) => compilaciones.operar(op as never, entrada as never))
  ipcMain.handle(Canales.videosOperar, (_e, op: string, entrada: unknown) => videos.operar(op as never, entrada as never))
  // Notificación del sistema pedida por la interfaz (el Asistente terminó). Al pulsarla, la ventana que la pidió vuelve al frente y se le
  // dice de qué chat era. Se guarda la referencia: sin ella el recolector de basura se la lleva y el clic no llega.
  ipcMain.handle(Canales.notificacionMostrar, (e, n: { titulo?: unknown; cuerpo?: unknown; clave?: unknown }) => {
    if (!Notification.isSupported()) return false
    const emisor = e.sender
    const aviso = new Notification({ title: String(n?.titulo ?? 'Odesk Code').slice(0, 120), body: String(n?.cuerpo ?? '').slice(0, 300), icon: icono })
    const clave = typeof n?.clave === 'string' ? n.clave.slice(0, 300) : undefined
    avisosVivos.add(aviso)
    const soltar = (): void => void avisosVivos.delete(aviso)
    aviso.on('close', soltar)
    aviso.on('failed', soltar)
    aviso.on('click', () => {
      soltar()
      if (emisor.isDestroyed()) return
      const w = BrowserWindow.fromWebContents(emisor)
      if (w && !w.isDestroyed()) {
        if (w.isMinimized()) w.restore()
        w.show()
        w.focus()
      }
      emisor.send(Canales.notificacionClic, clave)
    })
    setTimeout(soltar, 10 * 60_000).unref() // algunos escritorios no avisan del cierre
    aviso.show()
    return true
  })
  ipcMain.handle(Canales.credencialesOperar, (_e, op: 'listar' | 'guardar' | 'eliminar', entrada: unknown) => ejecutarOperacionCredenciales(op, entrada as never))
  ipcMain.handle(Canales.chatOperar, (_e, op: string, entrada: unknown) => ejecutarOperacionChat(servicioChat, op, entrada))
  ipcMain.handle(Canales.notasOperar, (_e, op: string, entrada: unknown) => ejecutarOperacionNotas(servicioNotas, op, entrada))
  ipcMain.handle(Canales.remotoOperar, async (_e, op: NombreOperacionRemoto, entrada: { activo?: unknown; vinculoId?: unknown; minutos?: unknown }) => {
    try {
      const e = entrada ?? {}
      switch (op) {
        case 'estado':
          return { ok: true, valor: servicioRemoto.estado() }
        case 'activar':
          return { ok: true, valor: await servicioRemoto.activar(e.activo === true) }
        case 'nuevoQr':
          return { ok: true, valor: await servicioRemoto.nuevoQr(e.minutos) }
        case 'cancelarQr':
          return { ok: true, valor: servicioRemoto.cancelarQr() }
        case 'revocar':
          if (typeof e.vinculoId !== 'string' || !/^[0-9a-f-]{36}$/i.test(e.vinculoId)) return { ok: false, mensaje: 'Vínculo no válido.' }
          return { ok: true, valor: await servicioRemoto.revocar(e.vinculoId) }
        default:
          return { ok: false, mensaje: 'Operación desconocida.' }
      }
    } catch (err) {
      return { ok: false, mensaje: (err as Error).message || 'No se pudo completar.' }
    }
  })
  controlPc.registrarIpc()
  ipcMain.handle(Canales.accesoOperar, (_e, op: string, entrada: unknown) => ejecutarOperacionAcceso(servicioAcceso, { elegirCarpeta: elegirCarpetaAcceso }, op, entrada))
  ipcMain.handle(Canales.equiposOperar, (_e, op: string, entrada: unknown) => ejecutarOperacionEquipos(equipos, depsEquipos, op, entrada))
  ipcMain.handle(Canales.chromeOperar, (_e, op: NombreOperacionChrome, entrada: unknown) =>
    ejecutarOperacionChrome(puenteChrome, { carpeta: carpetaChrome, abrirCarpeta: (ruta) => shell.openPath(ruta), abrirUrl: (url) => shell.openExternal(url) }, op, entrada)
  )
  ipcMain.handle(Canales.apiOperar, (_e, op: string, entrada: unknown) => ejecutarOperacionApi(servicioApi, op, entrada))
  ipcMain.handle(Canales.navegadorAbrir, (_e, url: string) => navegador.abrir(String(url), { enPestana: true }))
  ipcMain.handle(Canales.navegadorAccion, (e, id: number, accion: AccionNavegador) => navegador.accion(Number(id), accion, e.sender))
  ipcMain.handle(Canales.navegadorObtener, (e, id: number) => navegador.obtener(Number(id), e.sender))
  ipcMain.handle(Canales.navegadorPuertos, () => servidoresLocales())
  ipcMain.handle(Canales.navegadorExterno, (_e, url: string) => abrirEnNavegadorDelSistema(String(url)))
  ipcMain.handle(Canales.sesionEstado, () => servidor.estado())
  ipcMain.handle(Canales.sesionIniciar, (_e, c: CredencialesSesion) =>
    conSesion(() => servidor.iniciar(String(c?.email ?? ''), String(c?.password ?? '')))
  )
  ipcMain.handle(Canales.sesionGoogleDisponible, () => servidor.googleDisponible().catch(() => false))
  // 'copiar': el enlace va al portapapeles para pegarlo en el navegador que se quiera (el de esta misma computadora: la redirección vuelve a 127.0.0.1).
  ipcMain.handle(Canales.sesionGoogle, (_e, modo?: string) =>
    conSesion(() => iniciarSesionGoogle(servidor, modo === 'copiar' ? (url) => clipboard.writeText(url) : (url) => shell.openExternal(url)))
  )
  ipcMain.handle(Canales.sesionCuenta, (_e, op: NombreOperacionCuenta, entrada: Record<string, unknown>) => operarCuenta(op, entrada ?? {}))
  ipcMain.handle(Canales.sesionServidor, async (_e, url: string): Promise<ResultadoSesion> => {
    try {
      return { ok: true, estado: await servidor.fijarUrl(String(url ?? '')) }
    } catch (err) {
      if (err instanceof ErrorServidor) return { ok: false, mensaje: err.message }
      throw err
    }
  })
  ipcMain.handle(Canales.sesionCerrar, () => cerrarSesionAqui())
  ipcMain.handle(Canales.sesionPin, (_e, op: NombreOperacionPin, entrada: Record<string, unknown>) => operarPin(op, entrada ?? {}))
  ipcMain.handle(Canales.proyectosListar, () => leerProyectos())
  ipcMain.handle(Canales.proyectosCaidos, async () => (await leerProyectos()).proyectos.filter((p) => rutaCaida(p.ruta)).map((p) => p.id))
  ipcMain.handle(Canales.proyectosValidarRuta, (_e, ruta: string) => validarRuta(ruta))
  ipcMain.handle(Canales.proyectosAgregar, (_e, sol: SolicitudAgregar) => agregarYHidratar(sol))
  ipcMain.handle(Canales.proyectosElegirCarpetas, async (e) => {
    const ventana = BrowserWindow.fromWebContents(e.sender)
    const opciones = { title: 'Abrir carpeta', defaultPath: homedir(), properties: ['openDirectory', 'multiSelections', 'createDirectory'] as ('openDirectory' | 'multiSelections' | 'createDirectory')[] }
    const r = ventana ? await dialog.showOpenDialog(ventana, opciones) : await dialog.showOpenDialog(opciones)
    return r.canceled ? [] : r.filePaths
  })
  ipcMain.handle(Canales.proyectosSugerirRutas, (_e, prefijo: string) => sugerirRutas(String(prefijo ?? '')))
  ipcMain.handle(Canales.proyectosEliminar, (_e, id: string) => quitarProyecto(id))
  ipcMain.handle(Canales.proyectosMoverGrupo, (_e, id: string, grupoId: string | null) => moverProyectoAGrupo(String(id), grupoId ? String(grupoId) : null))
  ipcMain.handle(Canales.proyectosRenombrar, (_e, id: string, nombre: string) => renombrarProyecto(String(id), String(nombre ?? '')))
  ipcMain.handle(Canales.proyectosFijarMovil, (_e, id: string, movil: boolean) => fijarMovilProyecto(String(id), movil === true))
  ipcMain.handle(Canales.proyectosCambiarCarpeta, (_e, id: string, ruta: string, confirmar?: boolean) => cambiarCarpeta(String(id), String(ruta ?? ''), confirmar === true))
  ipcMain.handle(Canales.grupoEliminar, (_e, id: string) => quitarGrupo(id))
  ipcMain.handle(Canales.proyectosCambiarModo, (_e, grupoId: string | null, modo: string) => cambiarModoGrupo(grupoId ? String(grupoId) : null, modo))
  ipcMain.handle(Canales.agentesListar, () => leerBiblioteca())
  ipcMain.handle(Canales.agentesGuardar, (_e, r: Recurso) => guardarRecurso(r))
  ipcMain.handle(Canales.agentesEliminar, (_e, id: string) => eliminarRecurso(id))
  ipcMain.handle(Canales.agentesActivar, (_e, d: DestinoActivacion, id: string, activo: boolean) => activarRecurso(d, id, activo))
  ipcMain.handle(Canales.agentesSugerir, (_e, id: string) => sugerirRecursos(String(id)))
  ipcMain.handle(Canales.agentesCarpeta, (_e, id: string) => listarRecursosDeProyecto(String(id)))
  ipcMain.handle(Canales.agentesCopiar, (_e, s: SolicitudCopia) =>
    copiarEntreProyectos({ origenId: String(s?.origenId), destinoId: String(s?.destinoId), items: Array.isArray(s?.items) ? s.items.map((i) => ({ tipo: i.tipo, clave: String(i.clave) })) : [], sobrescribir: s?.sobrescribir === true })
  )
  ipcMain.handle(Canales.proveedoresListar, () => listarProveedores())
  ipcMain.handle(Canales.proveedoresGuardar, (_e, p: Proveedor) => guardarProveedor(p))
  ipcMain.handle(Canales.proveedoresEliminar, (_e, id: string) => eliminarProveedor(id))
  ipcMain.handle(Canales.terminalCrear, async (e, op: OpcionesTerminal) => {
    // Carpeta en un montaje de red caído: no se crea la terminal (hacer chdir a ella dejaría colgado el proceso).
    if (op.cwd && !(await comprobarAhora(op.cwd))) throw new Error(mensajeSinConexion(op.cwd))
    // El renderer solo envía el id: el comando se resuelve aquí, desde la config guardada.
    const prov = op.proveedorId ? await obtenerProveedor(op.proveedorId) : undefined
    // Con Claude Code se le cargan los agentes y skills activos del proyecto; una terminal normal no los lleva.
    const comando = prov ? await comandoConAgentes(prov.comando, op.proyectoId) : undefined
    const id = terminales.crear(op, prov && { comando: comando!, env: prov.env })
    duenos.set(id, e.sender.id)
    metaTerminales.set(id, { ...(op.proyectoId ? { proyectoId: op.proyectoId } : {}), ...(prov && /(^|[\\/\s])claude(\s|$)/.test(prov.comando) ? { claude: true } : {}), creada: Date.now() })
    return id
  })
  // La ventana que adjunta pasa a ser la dueña; se le devuelve lo ya mostrado para repintarlo.
  ipcMain.handle(Canales.terminalAdjuntar, (e, id: string, cols: number, rows: number): HistorialTerminal => {
    // Terminó mientras pasaba de una ventana a otra (su aviso de salida fue a la anterior): se dice, en vez de adjuntar algo muerto.
    if (!terminales.viva(id)) return { texto: '', fin: 0, terminada: true }
    vaciarLote(id) // lo pendiente sale ya al dueño anterior; el nuevo lo recibe dentro del historial (mismo `fin`)
    duenos.set(id, e.sender.id)
    terminales.redimensionar(id, cols, rows)
    return terminales.historialDe(id)
  })
  ipcMain.on(Canales.ventanaSeparar, (_e, payload: PayloadVentana, pos?: { x: number; y: number }) => {
    const token = randomUUID()
    pendientes.set(token, payload)
    // Del tamaño que tenía en pantalla (con margen para la barra), dentro de lo razonable; luego se ajusta libremente.
    const tam = payload.tam
    const win = crearVentana({
      token,
      titulo: `${payload.titulo ?? payload.nombre} · Odesk Code`,
      ...(pos ? { x: Math.round(pos.x - 120), y: Math.round(pos.y - 20) } : {}),
      ...(tam ? { ancho: Math.round(Math.min(Math.max(tam.ancho + 24, 480), 1800)), alto: Math.round(Math.min(Math.max(tam.alto + 70, 340), 1200)) } : {})
    })
    hijas.set(win.webContents.id, { ventanaId: payload.ventanaId, hija: !!payload.hija, ...(payload.suelta ? { suelta: payload.suelta } : {}) })
  })
  // Se cerró una pestaña o una celda en la principal: sus ventanas hijas se cierran con ella (y sus procesos terminan, como en la principal).
  ipcMain.on(Canales.ventanaCerrarHijas, (e, cierre: CierreHijas) => {
    if (!principal || principal.isDestroyed() || e.sender.id !== principal.webContents.id) return
    for (const [wcId, h] of hijas) {
      const cae = h.hija && ((cierre.ventanaId !== undefined && h.ventanaId === cierre.ventanaId) || (!!h.suelta && !!cierre.celdas?.includes(h.suelta.celda)))
      if (!cae) continue
      porPadre.add(wcId)
      BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.id === wcId)?.close()
    }
  })
  // Devolver: los ptys pasan a ser de la ventana principal (así cerrar la separada no los mata),
  // se avisa a la principal para que los adjunte como pestaña y se cierra la ventana separada.
  ipcMain.on(Canales.ventanaDevolver, (e, payload: PayloadVentana) => {
    const origen = BrowserWindow.fromWebContents(e.sender)
    if (porPadre.has(e.sender.id)) return void origen?.close() // su padre ya no está: se cierra con sus procesos
    devueltas.add(e.sender.id)
    if (principal && !principal.isDestroyed()) {
      for (const t of payload.terminales) {
        if (t.ptyId) duenos.set(t.ptyId, principal.webContents.id)
        // las terminales duplicadas de la celda también: si no, cerrar la ventana separada las mataría
        for (const x of t.extras ?? []) if (x.ptyId) duenos.set(x.ptyId, principal.webContents.id)
      }
      principal.webContents.send(Canales.ventanaRecibir, payload)
      if (principal.isMinimized()) principal.restore()
      principal.focus()
    }
    origen?.close()
  })
  ipcMain.handle(Canales.ventanaTomar, (_e, token: string) => {
    const payload = pendientes.get(token) ?? null
    pendientes.delete(token)
    return payload
  })
  ipcMain.on(Canales.terminalEscribir, (_e, id: string, datos: string) => terminales.escribir(id, datos))
  ipcMain.on(Canales.terminalRedimensionar, (_e, id: string, cols: number, rows: number) =>
    terminales.redimensionar(id, cols, rows)
  )
  ipcMain.on(Canales.terminalCerrar, (_e, id: string) => {
    terminales.cerrar(id)
    arranque.alSalir(id)
  })
  ipcMain.on(Canales.registroEnviar, (_e, e: { level?: unknown; kind?: unknown; message?: unknown; stack?: unknown; context?: unknown }) => {
    if (!e || typeof e !== 'object') return
    const nivel = e.level === 'warn' || e.level === 'info' ? e.level : 'error'
    registro.registrar({
      level: nivel,
      source: 'renderer',
      kind: typeof e.kind === 'string' ? e.kind : 'error',
      message: e.message,
      ...(typeof e.stack === 'string' ? { stack: e.stack } : {}),
      ...(e.context && typeof e.context === 'object' ? { context: e.context as Record<string, unknown> } : {})
    })
  })
  ipcMain.handle(Canales.ajustesLeer, (_e, clave: string) => leerAjustes(clave))
  ipcMain.handle(Canales.ajustesFijar, (_e, clave: string, cambios: { modelo?: string | null; autonomia?: string | null; esfuerzo?: string | null }) => fijarAjustes(clave, cambios ?? {}))
  ipcMain.handle(Canales.terminalEnShell, (_e, id: string) => terminales.enShell(String(id)))
  ipcMain.handle(Canales.terminalOcupada, (_e, id: string) => terminales.ocupada(String(id)))
  ipcMain.handle(Canales.terminalHistorialComandos, () => historialComandos.lista())
  ipcMain.on(Canales.terminalRegistrarComando, (_e, comando: string) => void historialComandos.agregar(comando))
}

let servidorTareas: ServidorTareas | undefined

app.whenReady().then(async () => {
  if (!instanciaPrincipal) return
  // Servidor por defecto (entorno o `servidor-por-defecto.txt` del instalador); `servidor.json` y ODESK_API_URL mandan sobre él. Sin ninguno, la app lo pide.
  const porDefecto = servidorPorDefecto({ rutaApp: app.getAppPath() })
  if (porDefecto) servidor.usarPorDefecto(porDefecto)
  servidor.configurar(join(DIR, 'sesion.json'), cifradorDelSistema(), join(DIR, 'servidor.json'))
  // Si los datos de la carpeta no son de la cuenta de la sesión guardada (un cambio de cuenta que se cortó, o se cerró la sesión de una
  // y quedó activa otra), se ponen los suyos antes de que nada los lea o los sincronice.
  const cuentaGuardada = await servidor.idDeSesion()
  if (cuentaGuardada && (await dejarPerfilDe(cuentaGuardada)) === 'cambiado') return relanzarApp()
  void puenteChrome.iniciar().then(() => {
    if (puenteChrome.error) registro.registrar({ level: 'warn', source: 'main', kind: 'chrome-puente', message: puenteChrome.error })
    void prepararChromeNativo()
  })
  marcaSesion.abrir()
  // Compilaciones interrumpidas por un cierre de golpe: restaurar eas.json, matar sus procesos y limpiar su carpeta de trabajo.
  void compilaciones.arrancar().catch((err: Error) => registro.registrar({ level: 'error', source: 'main', kind: 'compilaciones-arranque', message: err.message }))
  void videos.arrancar().catch((err: Error) => registro.registrar({ level: 'error', source: 'main', kind: 'videos-arranque', message: err.message }))
  void registro.iniciar().then(async () => {
    void rm(join(DIR, 'logs', 'sesion.json'), { force: true }).catch(() => undefined) // la marca única de versiones anteriores
    for (const anterior of await marcaSesion.recogerInesperados()) registro.registrar({ level: 'warn', source: 'main', kind: 'cierre-inesperado', message: 'La sesión anterior no terminó bien (se cerró de golpe, se colgó o hubo que matarla)', context: { minutosDesdeEseInicio: Math.round((Date.now() - anterior.inicio) / 60000) } })
    registro.registrar({ level: 'info', source: 'main', kind: 'app-inicio', message: `Odesk Code ${app.getVersion()} iniciado` })
  })
  servidor.alPerderSesion = () => {
    void pinLocal.cerrar()
    mostrarSecundarias()
    controlPc.cerrarVentanas()
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(Canales.sesionPerdida)
  }
  // Con sesión ya iniciada, se baja el contexto (tablero, conversaciones) de los proyectos de este equipo.
  void servidor
    .estado()
    .then((e) => {
      if (!e.activa) return
      void nucleo.hidratarTodos()
      iniciarBucleCuenta()
    })
    .catch(() => undefined)
  configurarMcpTareas({ raizApp: app.getAppPath(), dirDatos: DIR })
  vigilarRedYSuspension()
  // Se movieron los datos desde ~/.centro-proyectos: los worktrees de los agentes guardan rutas absolutas y hay que rehacerlas.
  if (MIGRACION_DATOS.migrado) void leerProyectos().then((d) => repararWorktrees(DIR, d.proyectos)).catch(() => undefined)
  // Socket local para que la IA (servidor MCP, en otro proceso) use las tareas; solo este proceso las escribe.
  void sincronizarHistorial()
  setInterval(() => void sincronizarHistorial(), 15_000).unref() // proyectos nuevos o quitados
  monitorConexion.iniciar()
  void refrescarMcpExterno() // los clientes externos que ya lo tenían apuntan a las rutas de esta versión de la app
  void iniciarServidorTareas(DIR, nucleo.ejecutarHerramienta, async (p, proyectoId) => {
    // Claude Code escribió (o va a escribir) un archivo en una terminal: el gancho del plugin avisa por aquí.
    await (p.momento === 'antes'
      ? historial.antesDeEscribir(proyectoId, p.ruta)
      : historial.despuesDeEscribir(proyectoId, p.ruta, 'ia', { herramienta: p.herramienta, ...(p.sesion ? { ejecucionId: p.sesion } : {}) }))
  })
    .then((s) => (servidorTareas = s))
    .catch((err) => console.error('Servidor de tareas no iniciado:', err))
  registrarIpc()
  // `getDisplayMedia` de la interfaz: solo la fuente elegida en el selector de la llamada, y solo para las ventanas de la app.
  session.defaultSession.setDisplayMediaRequestHandler((peticion, responder) => {
    const desdeLaApp = !!peticion.frame && BrowserWindow.getAllWindows().some((w) => !w.isDestroyed() && w.webContents.mainFrame === peticion.frame)
    const r = desdeLaApp ? mediosLlamada.responderCaptura() : null
    responder(r ? ({ video: r.video } as Electron.Streams) : null)
  })
  // Al rato: las terminales que se reabren al arrancar reutilizan carpetas viejas y así ya les pusieron la fecha de hoy.
  setTimeout(() => void limpiarSesiones(), 5 * 60_000).unref()
  mantenerCavemanActualizado()
  mantenerNavegadorPlaywright()
  // Capturas y demás archivos de Playwright de conversaciones borradas o sin uso hace días: al arrancar (sin frenarlo) y cada 6 h.
  setTimeout(() => void nucleo.limpiarNavegadores(), 20_000).unref()
  setInterval(() => void nucleo.limpiarNavegadores(), CADA_LIMPIEZA_MS).unref()
  void nucleo.iniciarMcp()
  void nucleo.adjuntos.limpiar().catch(() => undefined) // adjuntos de más de 30 días
  principal = crearVentana()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) principal = crearVentana()
  })
})

app.on('window-all-closed', () => {
  terminales.cerrarTodas()
  app.quit()
})

// Antes de salir se envía lo que aún esté esperando para subirse al servidor (máximo 3 s: sin red no se retiene el cierre).
let sincronizadoAlSalir = false
app.on('before-quit', (e) => {
  saliendo = true
  terminales.cerrarTodas()
  if (!sincronizadoAlSalir) {
    e.preventDefault()
    sincronizadoAlSalir = true
    detenerBucleCuenta()
    // Las compilaciones en marcha se cancelan y se espera a que restauren eas.json y limpien (máx. 15 s).
    void Promise.all([Promise.race([Promise.all([nucleo.sync.vaciar(), sincronizarCuenta(true)]), new Promise((r) => setTimeout(r, 3000))]), compilaciones.cerrar(15_000), videos.cerrar()])
      .catch(() => undefined)
      .finally(() => app.quit())
    return
  }
  void servidorTareas?.cerrar()
  void mediosLlamada.cerrarTodo()
  void nucleo.detener()
  marcaSesion.cerrar()
  registro.detener()
})
app.on('will-quit', () => {
  if (puenteChrome.puerto !== null) retirarSecreto(carpetaNativa(), puenteChrome.puerto)
  void puenteChrome.detener()
  arranque.cerrar()
  void ngrok.cerrarTodo()
  terminales.cerrarTodas()
  historial.detener()
})

for (const senal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.on(senal, () => {
    terminales.cerrarTodas()
    app.quit()
  })
}
