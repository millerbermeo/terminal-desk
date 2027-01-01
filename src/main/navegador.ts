import { lookup } from 'node:dns/promises'
import { app, BrowserWindow, clipboard, Menu, screen, session, shell, WebContentsView, type DownloadItem, type MenuItemConstructorOptions, type WebContents } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { Canales } from '@shared/ipc'
import {
  ALTO_BARRA_NAVEGADOR,
  indiceTrasCerrar,
  MAX_ALTO_BARRA,
  MAX_PESTANAS,
  MIN_ALTO_BARRA,
  moverEnLista,
  nombreDescarga,
  normalizarUrl,
  certificadoAceptable,
  esDireccionLocal,
  guionPaginaError,
  siguienteZoom,
  tamanoQueCabe,
  type AccionNavegador,
  type BusquedaPagina,
  type DescargaNavegador,
  type EstadoNavegador,
  type OrdenBarra,
  type PestanaNavegador
} from '@shared/navegador'

const PARTICION = 'persist:navegador'
const MAX_VENTANAS = 16
/** Mensajes de consola y peticiones de red que se recuerdan por pestaña (para que la IA los consulte). */
const MAX_REGISTROS = 300
/** Pestañas cerradas que se pueden reabrir (Ctrl+Mayús+T) por ventana. */
const MAX_CERRADAS = 25
const MAX_DESCARGAS = 50
const MAX_FAVICON = 100 * 1024

export interface MensajeConsola {
  nivel: 'debug' | 'info' | 'warning' | 'error'
  texto: string
  origen?: string
  cuando: number
}

export interface PeticionRed {
  metodo: string
  url: string
  estado?: number
  tipo: string
  error?: string
  cuando: number
}

/** Una pestaña: su página aislada y lo que ha registrado. */
interface Pestana {
  id: number
  vista: WebContentsView
  consola: MensajeConsola[]
  red: PeticionRed[]
  error?: string
  favicon?: string
  /** Aún no ha cargado nada (pestaña nueva): se ve la página de inicio de la interfaz. */
  vacia: boolean
  busqueda?: BusquedaPagina
}

/**
 * Una ventana del navegador. `vista`, `consola`, `red` y `error` son los de la PESTAÑA ACTIVA: así la IA (`navegador-ia.ts`) y los
 * videos (`videos/origenes/web.ts`) siguen tratando cada ventana como una sola página.
 */
export interface Entrada {
  id: number
  win: BrowserWindow
  readonly vista: WebContentsView
  barra: WebContents
  readonly error?: string
  /** La abrió la IA, o la IA ya la ha manejado: la barra lo indica. */
  ia: boolean
  /** Última acción de la IA en esta ventana (se ve en la barra). */
  accionIA?: string
  readonly consola: MensajeConsola[]
  readonly red: PeticionRed[]
  /** DevTools acoplados a la derecha de la página (solo mientras están abiertos). */
  herramientas?: WebContentsView
  /** Recoloca la página y las herramientas según el tamaño de la ventana. */
  ajustar?: () => void
}

class Ventana implements Entrada {
  pestanas: Pestana[] = []
  activa!: Pestana
  ia: boolean
  accionIA?: string
  herramientas?: WebContentsView
  ajustar?: () => void
  /** Alto real de la cabecera de la interfaz (pestañas, dirección, marcadores, buscar). */
  altoBarra = ALTO_BARRA_NAVEGADOR
  /** La interfaz muestra un panel (historial, descargas, sugerencias) en lugar de la página. */
  panel = false
  /** Direcciones de las pestañas cerradas, la última al final. */
  cerradas: string[] = []
  /** La vista que está ahora dentro de la ventana (la activa, o ninguna si se ve un panel). */
  montada?: WebContentsView
  /** Tamaño de página pedido (la IA): al conocer el alto real de la cabecera se reajusta la ventana para respetarlo. */
  tamanoPedido?: { ancho: number; alto: number }

  constructor(
    readonly id: number,
    readonly win: BrowserWindow,
    ia: boolean
  ) {
    this.ia = ia
  }

  get barra(): WebContents {
    return this.win.webContents
  }
  get vista(): WebContentsView {
    return this.activa.vista
  }
  get consola(): MensajeConsola[] {
    return this.activa.consola
  }
  get red(): PeticionRed[] {
    return this.activa.red
  }
  get error(): string | undefined {
    return this.activa.error
  }
}

export interface OpcionesAbrir {
  /** La abre la IA: no roba el foco y se coloca en cascada para que se vean varias a la vez. */
  ia?: boolean
  /** Tamaño de la página (sin la barra). */
  ancho?: number
  alto?: number
  /** Desde el lanzador: si ya hay una ventana del usuario, se abre como pestaña nueva en ella. */
  enPestana?: boolean
}

interface Descarga {
  info: DescargaNavegador
  item: DownloadItem
}

const anadir = <T>(lista: T[], x: T): void => {
  lista.push(x)
  if (lista.length > MAX_REGISTROS) lista.splice(0, lista.length - MAX_REGISTROS)
}

const protocoloWeb = (url: string): boolean => /^https?:\/\//i.test(url)

/**
 * Navegador integrado para probar lo que se desarrolla: ventanas con pestañas, cada una con la cabecera propia de la aplicación
 * (pestañas, dirección, marcadores, buscar) y, debajo, la página en una vista web aislada (sin acceso a Node ni a la aplicación, con
 * su propia sesión persistente). Solo http y https; sin permisos del sistema.
 */
export class GestorNavegador {
  private readonly ventanas = new Map<number, Ventana>()
  private siguiente = 1
  private siguientePestana = 1
  private siguienteDescarga = 1
  private preparado = false
  private abiertasIA = 0
  private readonly descargas: Descarga[] = []
  private avisoDescargas?: NodeJS.Timeout

  constructor(
    private readonly cargarBarra: (win: BrowserWindow, id: number) => void,
    private readonly icono: string,
    private readonly preload: string
  ) {}

  /** Configura la sesión del navegador. Se hace al abrir la primera ventana: antes de que la aplicación esté lista no hay sesiones. */
  private preparar(): void {
    if (this.preparado) return
    this.preparado = true
    const ses = session.fromPartition(PARTICION)
    // Una página que se está probando no necesita cámara, ubicación ni notificaciones: se deniega todo salvo copiar y pantalla completa.
    const permitido = (p: string): boolean => p === 'clipboard-sanitized-write' || p === 'fullscreen'
    ses.setPermissionRequestHandler((_wc, permiso, respuesta) => respuesta(permitido(permiso)))
    ses.setPermissionCheckHandler((_wc, permiso) => permitido(permiso))
    // Peticiones de red por pestaña (la IA las consulta con navegador_red). La sesión solo la usa el navegador integrado.
    ses.webRequest.onCompleted((d) => {
      const p = this.pestanaDe(d.webContentsId)
      if (p) anadir(p.red, { metodo: d.method, url: d.url, estado: d.statusCode, tipo: d.resourceType, cuando: Date.now() })
    })
    ses.webRequest.onErrorOccurred((d) => {
      const p = this.pestanaDe(d.webContentsId)
      if (p && d.error !== 'net::ERR_ABORTED') anadir(p.red, { metodo: d.method, url: d.url, tipo: d.resourceType, error: d.error.replace(/^net::/, ''), cuando: Date.now() })
    })
    // Descargas: directas a la carpeta de descargas del sistema, sin diálogo, con nombre libre; se siguen en el panel de descargas.
    ses.on('will-download', (_e, item) => this.descargar(item))
    // Servidores locales con https autofirmado: se aceptan solo en esta máquina o red local.
    app.on('certificate-error', (evento, wc, url, _error, _cert, respuesta) => {
      if (!this.pestanaDe(wc.id)) return respuesta(false)
      let host = ''
      try {
        host = new URL(url).hostname
      } catch {
        /* url ilegible: se rechaza */
      }
      evento.preventDefault()
      void certificadoAceptable(host, esDireccionLocal, (h) => lookup(h, { all: true })).then(respuesta)
    })
  }

  private pestanaDe(wcId: number | undefined): Pestana | undefined {
    if (wcId === undefined) return undefined
    for (const e of this.ventanas.values()) for (const p of e.pestanas) if (!p.vista.webContents.isDestroyed() && p.vista.webContents.id === wcId) return p
    return undefined
  }

  abrir(entrada: string, opciones: OpcionesAbrir = {}): number {
    this.preparar()
    const n = normalizarUrl(entrada)
    if ('error' in n) throw new Error(n.error)
    if (opciones.enPestana && !opciones.ia) {
      const destino = this.ventanaUsuario()
      if (destino && destino.pestanas.length < MAX_PESTANAS) {
        this.nuevaPestana(destino, n.url, true)
        if (destino.win.isMinimized()) destino.win.restore()
        destino.win.show()
        destino.win.focus()
        return destino.id
      }
    }
    if (this.ventanas.size >= MAX_VENTANAS) throw new Error(`Hay demasiadas ventanas de navegador abiertas (${MAX_VENTANAS}): cierra alguna.`)
    const id = this.siguiente++
    // Nunca más grande que el monitor donde se abre (quedaría cortada); la del usuario además se abre maximizada.
    const { ancho, alto } = tamanoQueCabe(
      { ancho: opciones.ancho ? Math.round(opciones.ancho) : 1280, alto: opciones.alto ? Math.round(opciones.alto) + ALTO_BARRA_NAVEGADOR : 820 },
      this.areaDeTrabajo()
    )
    const posicion = opciones.ia ? this.enCascada(ancho, alto) : {}
    const win = new BrowserWindow({
      width: ancho,
      height: alto,
      ...posicion,
      useContentSize: true,
      show: false,
      minWidth: 320,
      minHeight: 320,
      title: 'Navegador',
      icon: this.icono,
      backgroundColor: '#0b0c0f',
      autoHideMenuBar: true,
      webPreferences: { preload: this.preload, contextIsolation: true, nodeIntegration: false, sandbox: true }
    })
    const e = new Ventana(id, win, opciones.ia === true)
    if (opciones.ancho || opciones.alto) e.tamanoPedido = { ancho, alto: alto - ALTO_BARRA_NAVEGADOR }
    this.ventanas.set(id, e)

    e.ajustar = (): void => {
      if (win.isDestroyed()) return
      const { width, height } = win.getContentBounds()
      const y = e.altoBarra
      const alto = Math.max(0, height - y)
      const dt = e.herramientas
      // Con las herramientas abiertas ocupan el 40 % del ancho (mínimo 360 px) y la página el resto
      const anchoDt = dt ? Math.min(Math.max(Math.round(width * 0.4), 360), Math.max(0, width - 200)) : 0
      e.montada?.setBounds({ x: 0, y, width: width - anchoDt, height: alto })
      dt?.setBounds({ x: width - anchoDt, y, width: anchoDt, height: alto })
    }
    const ajustar = (): void => e.ajustar?.()
    // En Wayland el gestor de ventanas aplica el tamaño final (maximizar, mostrar) un poco después del evento: se repite al rato
    // para que la página no se quede con el tamaño anterior (cortada o con una franja vacía).
    const ajustarYRepetir = (): void => {
      ajustar()
      setTimeout(ajustar, 150)
    }
    win.on('resize', ajustar)
    win.on('maximize', ajustarYRepetir)
    win.on('unmaximize', ajustarYRepetir)
    win.on('enter-full-screen', ajustarYRepetir)
    win.on('leave-full-screen', ajustarYRepetir)
    win.on('show', ajustarYRepetir)
    win.webContents.on('did-finish-load', ajustarYRepetir)
    // Si la persona cambia el tamaño a mano, ya no se respeta el pedido por la IA.
    win.on('will-resize', () => delete e.tamanoPedido)
    // Botones atrás/adelante del ratón (Windows).
    win.on('app-command', (_ev, cmd) => {
      const wc = e.activa.vista.webContents
      if (cmd === 'browser-backward' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack()
      if (cmd === 'browser-forward' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward()
    })
    win.on('closed', () => {
      this.ventanas.delete(id)
      for (const p of e.pestanas) if (!p.vista.webContents.isDestroyed()) p.vista.webContents.close()
      e.pestanas = []
    })
    this.cargarBarra(win, id)
    this.nuevaPestana(e, n.url, true)
    if (opciones.ia) win.showInactive() // a la vista, pero sin quitarle el teclado al usuario
    else {
      // La del usuario ocupa toda la pantalla (maximize también la muestra); al restaurarla queda del tamaño que cabe.
      win.maximize()
      win.focus()
    }
    return id
  }

  /** Área útil del monitor donde está el puntero (ahí se abre la ventana nueva). */
  private areaDeTrabajo(): Electron.Rectangle {
    try {
      return screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
    } catch {
      return { x: 0, y: 0, width: 3840, height: 2400 } // sin datos del monitor: no se recorta
    }
  }

  /** La ventana del usuario (no de la IA) usada más recientemente. */
  private ventanaUsuario(): Ventana | undefined {
    const enfocada = BrowserWindow.getFocusedWindow()
    const propias = [...this.ventanas.values()].filter((e) => !e.ia && !e.win.isDestroyed())
    return propias.find((e) => e.win === enfocada) ?? propias.at(-1)
  }

  private avisar(e: Ventana): void {
    if (!e.win.isDestroyed() && !e.barra.isDestroyed()) e.barra.send(Canales.navegadorEstado, this.estado(e.id))
  }

  private ordenar(e: Ventana, orden: OrdenBarra): void {
    if (e.win.isDestroyed() || e.barra.isDestroyed()) return
    e.barra.focus()
    e.barra.send(Canales.navegadorOrden, orden)
  }

  /** Crea una pestaña (sin cargar nada si no hay dirección: se ve la página de inicio de la interfaz). */
  private nuevaPestana(e: Ventana, url: string | undefined, activar: boolean, indice?: number): Pestana {
    if (e.pestanas.length >= MAX_PESTANAS) throw new Error(`Esta ventana ya tiene ${MAX_PESTANAS} pestañas: cierra alguna.`)
    const vista = new WebContentsView({ webPreferences: { partition: PARTICION, contextIsolation: true, nodeIntegration: false, sandbox: true } })
    vista.setBackgroundColor('#ffffff')
    const p: Pestana = { id: this.siguientePestana++, vista, consola: [], red: [], vacia: !url }
    const lugar = indice === undefined ? e.pestanas.length : Math.min(Math.max(indice, 0), e.pestanas.length)
    e.pestanas.splice(lugar, 0, p)
    this.conectarPestana(e, p)
    if (activar || !e.activa) this.activar(e, p)
    else this.avisar(e)
    if (url) void vista.webContents.loadURL(url).catch(() => undefined) // los fallos de carga llegan como estado (did-fail-load)
    return p
  }

  private conectarPestana(e: Ventana, p: Pestana): void {
    const wc = p.vista.webContents
    const avisar = (): void => this.avisar(e)
    wc.on('did-start-loading', () => {
      delete p.error
      avisar()
    })
    wc.on('did-stop-loading', avisar)
    wc.on('did-navigate', () => {
      p.vacia = false
      if (e.activa === p) this.montar(e)
      avisar()
    })
    wc.on('did-navigate-in-page', avisar)
    wc.on('page-title-updated', (_ev, titulo) => {
      if (e.activa === p && !e.win.isDestroyed()) e.win.setTitle(`${titulo} · Navegador`)
      avisar()
    })
    wc.on('page-favicon-updated', (_ev, iconos) => void this.favicon(e, p, iconos))
    wc.on('audio-state-changed', avisar)
    wc.on('zoom-changed', (_ev, direccion) => {
      wc.setZoomFactor(siguienteZoom(wc.getZoomFactor(), direccion === 'in' ? 'mas' : 'menos'))
      avisar()
    })
    wc.on('found-in-page', (_ev, r) => {
      if (!p.busqueda) return
      p.busqueda = { ...p.busqueda, actual: r.activeMatchOrdinal, total: r.matches }
      if (r.finalUpdate) avisar()
    })
    wc.on('did-fail-load', (_ev, codigo, descripcion, url, esPrincipal) => {
      if (!esPrincipal || codigo === -3) return // -3: navegación cancelada por otra nueva
      p.error = descripcion.replace(/^ERR_/, '').replace(/_/g, ' ').toLowerCase()
      avisar()
      // Sin esto la pestaña se queda en blanco: se pinta el motivo y «Reintentar» (executeJavaScript espera a que acabe de cargar).
      let local = false
      try {
        local = esDireccionLocal(new URL(url).hostname)
      } catch {
        /* dirección ilegible: aviso genérico */
      }
      if (!wc.isDestroyed()) void wc.executeJavaScript(guionPaginaError(url, p.error, local)).catch(() => undefined)
    })
    // Solo se navega a páginas web: nada de file:, javascript: ni protocolos de la aplicación.
    const bloquear = (ev: Electron.Event, url: string): void => {
      if (!protocoloWeb(url)) ev.preventDefault()
    }
    wc.on('will-navigate', (ev) => bloquear(ev, ev.url))
    wc.on('will-redirect', (ev) => bloquear(ev, ev.url))
    // Ventanas emergentes y enlaces con target=_blank: pestaña nueva (en segundo plano si se pidió así, p. ej. Ctrl+clic).
    wc.setWindowOpenHandler(({ url, disposition }) => {
      if (protocoloWeb(url) && e.pestanas.length < MAX_PESTANAS) {
        const i = e.pestanas.indexOf(p) + 1
        this.nuevaPestana(e, url, disposition !== 'background-tab', i)
      }
      return { action: 'deny' }
    })
    wc.on('console-message', (d) => {
      if (d.message.startsWith('%cElectron Security Warning')) return // aviso de Electron en desarrollo, no de la página
      anadir(p.consola, { nivel: d.level, texto: d.message, ...(d.sourceId ? { origen: `${d.sourceId}:${d.lineNumber}` } : {}), cuando: Date.now() })
    })
    // Atajos de teclado con el foco en la página (la cabecera solo oye el teclado cuando el foco está en ella).
    wc.on('before-input-event', (ev, input) => {
      if (input.type !== 'keyDown') return
      const a = this.atajo(e, input)
      if (!a) return
      ev.preventDefault()
      a()
    })
    wc.on('context-menu', (_ev, params) => this.menuContextual(e, p, params))
    wc.on('render-process-gone', (_ev, d) => {
      p.error = `la página se cerró (${d.reason})`
      avisar()
    })
  }

  /** Atajos de un navegador normal. Devuelve qué hacer, o nada si la tecla es de la página. */
  private atajo(e: Ventana, input: Electron.Input): (() => void) | undefined {
    const mod = input.control || input.meta
    const k = input.key.toLowerCase()
    const hacer = (a: AccionNavegador) => (): void => void this.ejecutar(e, a).catch(() => undefined)
    if (input.key === 'F12' || (k === 'i' && mod && input.shift)) return hacer({ tipo: 'devtools' })
    if (input.key === 'F5') return hacer({ tipo: input.shift ? 'recargar-forzado' : 'recargar' })
    if (input.key === 'Escape' && e.activa.busqueda) return hacer({ tipo: 'buscar-cerrar' })
    if (input.key === 'F3' && e.activa.busqueda) return hacer({ tipo: 'buscar', texto: e.activa.busqueda.texto, atras: input.shift })
    if (input.key === 'F6' || (input.alt && k === 'd')) return () => this.ordenar(e, 'direccion')
    if (input.alt && !mod && input.key === 'ArrowLeft') return hacer({ tipo: 'atras' })
    if (input.alt && !mod && input.key === 'ArrowRight') return hacer({ tipo: 'adelante' })
    if (!mod) return undefined
    if (k === 't' && input.shift) return hacer({ tipo: 'reabrir' })
    if (k === 't') return () => void this.ejecutar(e, { tipo: 'pestana-nueva' }).then(() => this.ordenar(e, 'direccion'), () => undefined)
    if (k === 'w' || input.key === 'F4') return hacer({ tipo: 'pestana-cerrar' })
    if (input.key === 'Tab' || input.key === 'PageDown' || input.key === 'PageUp')
      return hacer({ tipo: 'pestana-siguiente', paso: input.key === 'PageUp' || (input.key === 'Tab' && input.shift) ? -1 : 1 })
    if (/^[1-9]$/.test(input.key) && !input.shift) {
      const n = Number(input.key)
      const p = n === 9 ? e.pestanas.at(-1) : e.pestanas[n - 1]
      return p ? hacer({ tipo: 'pestana-activar', pestana: p.id }) : undefined
    }
    if (k === 'r') return hacer({ tipo: input.shift ? 'recargar-forzado' : 'recargar' })
    if (k === 'l') return () => this.ordenar(e, 'direccion')
    if (k === 'f') return () => this.ordenar(e, 'buscar')
    if (k === 'g' && e.activa.busqueda) return hacer({ tipo: 'buscar', texto: e.activa.busqueda.texto, atras: input.shift })
    if (k === 'h') return () => this.ordenar(e, 'historial')
    if (k === 'j') return () => this.ordenar(e, 'descargas')
    if (k === 'd') return () => this.ordenar(e, 'marcador')
    if (k === 'b' && input.shift) return () => this.ordenar(e, 'marcadores')
    if (k === 'p') return hacer({ tipo: 'imprimir' })
    if (input.key === '+' || input.key === '=') return hacer({ tipo: 'zoom', valor: 'mas' })
    if (input.key === '-') return hacer({ tipo: 'zoom', valor: 'menos' })
    if (input.key === '0') return hacer({ tipo: 'zoom', valor: 'normal' })
    return undefined
  }

  private menuContextual(e: Ventana, p: Pestana, d: Electron.ContextMenuParams): void {
    const wc = p.vista.webContents
    const items: MenuItemConstructorOptions[] = []
    const sep = (): void => void (items.length && items.at(-1)?.type !== 'separator' && items.push({ type: 'separator' }))
    if (d.linkURL && protocoloWeb(d.linkURL)) {
      items.push(
        { label: 'Abrir enlace en una pestaña nueva', click: () => this.nuevaPestana(e, d.linkURL, false, e.pestanas.indexOf(p) + 1) },
        { label: 'Abrir enlace en el navegador del sistema', click: () => void shell.openExternal(d.linkURL) },
        { label: 'Copiar dirección del enlace', click: () => clipboard.writeText(d.linkURL) }
      )
      sep()
    }
    if (d.mediaType === 'image' && protocoloWeb(d.srcURL)) {
      items.push(
        { label: 'Abrir imagen en una pestaña nueva', click: () => this.nuevaPestana(e, d.srcURL, false, e.pestanas.indexOf(p) + 1) },
        { label: 'Copiar imagen', click: () => wc.copyImageAt(d.x, d.y) },
        { label: 'Copiar dirección de la imagen', click: () => clipboard.writeText(d.srcURL) },
        { label: 'Guardar imagen', click: () => wc.downloadURL(d.srcURL) }
      )
      sep()
    }
    if (d.isEditable) {
      items.push(
        { label: 'Deshacer', role: 'undo', enabled: d.editFlags.canUndo },
        { label: 'Rehacer', role: 'redo', enabled: d.editFlags.canRedo },
        { type: 'separator' },
        { label: 'Cortar', role: 'cut', enabled: d.editFlags.canCut },
        { label: 'Copiar', role: 'copy', enabled: d.editFlags.canCopy },
        { label: 'Pegar', role: 'paste', enabled: d.editFlags.canPaste },
        { label: 'Seleccionar todo', role: 'selectAll' }
      )
      sep()
    } else if (d.selectionText.trim()) {
      items.push({ label: 'Copiar', role: 'copy' })
      sep()
    }
    if (!d.linkURL && !d.isEditable && d.mediaType === 'none') {
      items.push(
        { label: 'Atrás', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() },
        { label: 'Adelante', enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() },
        { label: 'Recargar', click: () => wc.reload() },
        { type: 'separator' },
        { label: 'Imprimir…', click: () => wc.print() },
        { label: 'Copiar dirección de la página', click: () => clipboard.writeText(wc.getURL()) }
      )
      sep()
    }
    items.push({
      label: 'Inspeccionar',
      click: () => {
        if (!e.herramientas) this.abrirHerramientas(e)
        wc.inspectElement(d.x, d.y)
      }
    })
    Menu.buildFromTemplate(items).popup({ window: e.win })
  }

  /** Descarga el icono del sitio (con la sesión del navegador) y lo guarda como `data:` para que la interfaz pueda pintarlo. */
  private async favicon(e: Ventana, p: Pestana, iconos: string[]): Promise<void> {
    const url = iconos.find((u) => protocoloWeb(u) || u.startsWith('data:image/'))
    if (!url) return
    if (url.startsWith('data:image/')) {
      if (url.length <= MAX_FAVICON * 1.4) p.favicon = url
      return this.avisar(e)
    }
    try {
      const r = await session.fromPartition(PARTICION).fetch(url, { signal: AbortSignal.timeout(5000) })
      const tipo = (r.headers.get('content-type') ?? '').split(';')[0]!.trim()
      if (!r.ok || !tipo.startsWith('image/')) return
      const datos = Buffer.from(await r.arrayBuffer())
      if (datos.length > MAX_FAVICON || p.vista.webContents.isDestroyed()) return
      p.favicon = `data:${tipo};base64,${datos.toString('base64')}`
      this.avisar(e)
    } catch {
      /* sin icono: la interfaz pinta uno genérico */
    }
  }

  /** Mete en la ventana la vista de la pestaña activa, o la quita si toca ver un panel o la página de inicio. */
  private montar(e: Ventana): void {
    if (e.win.isDestroyed()) return
    const quiere = e.panel || e.activa.vacia ? undefined : e.activa.vista
    if (e.montada === quiere) return e.ajustar?.()
    if (e.montada) e.win.contentView.removeChildView(e.montada)
    e.montada = quiere
    if (quiere) {
      // Por debajo de las herramientas de desarrollo (que se añadieron antes): se vuelven a poner encima.
      e.win.contentView.addChildView(quiere)
      if (e.herramientas) e.win.contentView.addChildView(e.herramientas)
    }
    e.ajustar?.()
  }

  private activar(e: Ventana, p: Pestana): void {
    const anterior = e.activa
    if (anterior === p) return this.montar(e)
    const conHerramientas = !!e.herramientas
    if (conHerramientas) this.cerrarHerramientas(e)
    if (anterior?.busqueda && !anterior.vista.webContents.isDestroyed()) {
      anterior.vista.webContents.stopFindInPage('keepSelection')
      delete anterior.busqueda
    }
    e.activa = p
    this.montar(e)
    if (conHerramientas && !p.vacia) this.abrirHerramientas(e)
    const wc = p.vista.webContents
    if (!e.win.isDestroyed()) e.win.setTitle(p.vacia ? 'Pestaña nueva · Navegador' : `${wc.getTitle() || wc.getURL()} · Navegador`)
    if (!p.vacia && !e.panel && e.win.isFocused()) wc.focus()
    this.avisar(e)
  }

  private cerrarPestana(e: Ventana, p: Pestana): void {
    const i = e.pestanas.indexOf(p)
    if (i < 0) return
    if (e.pestanas.length === 1) return void e.win.close()
    const url = p.vista.webContents.isDestroyed() ? '' : p.vista.webContents.getURL()
    if (protocoloWeb(url)) {
      e.cerradas.push(url)
      if (e.cerradas.length > MAX_CERRADAS) e.cerradas.shift()
    }
    if (e.activa === p) {
      if (e.herramientas) this.cerrarHerramientas(e)
      this.activar(e, e.pestanas[indiceTrasCerrar(e.pestanas.length, i) === i ? i + 1 : i - 1]!)
    }
    e.pestanas.splice(i, 1)
    if (e.montada === p.vista) {
      e.win.contentView.removeChildView(p.vista)
      e.montada = undefined
    }
    if (!p.vista.webContents.isDestroyed()) p.vista.webContents.close()
    this.avisar(e)
  }

  estado(id: number): EstadoNavegador {
    const e = this.ventanas.get(id)
    if (!e || !e.activa || e.activa.vista.webContents.isDestroyed()) return { url: '', titulo: '', cargando: false, puedeAtras: false, puedeAdelante: false }
    const wc = e.activa.vista.webContents
    return {
      url: e.activa.vacia ? '' : wc.getURL(),
      titulo: e.activa.vacia ? 'Pestaña nueva' : wc.getTitle(),
      cargando: wc.isLoading(),
      puedeAtras: wc.navigationHistory.canGoBack(),
      puedeAdelante: wc.navigationHistory.canGoForward(),
      ...(e.activa.error ? { error: e.activa.error } : {}),
      ...(e.ia ? { ia: e.accionIA ?? 'controlada por la IA' } : {}),
      pestanas: e.pestanas.filter((p) => !p.vista.webContents.isDestroyed()).map((p) => this.infoPestana(p)),
      activa: e.activa.id,
      zoom: wc.getZoomFactor(),
      ...(e.activa.busqueda ? { busqueda: e.activa.busqueda } : {}),
      descargas: this.descargas.map((d) => d.info),
      panel: e.panel
    }
  }

  private infoPestana(p: Pestana): PestanaNavegador {
    const wc = p.vista.webContents
    return {
      id: p.id,
      url: p.vacia ? '' : wc.getURL(),
      titulo: p.vacia ? 'Pestaña nueva' : wc.getTitle(),
      cargando: wc.isLoading(),
      ...(p.favicon ? { favicon: p.favicon } : {}),
      ...(wc.isCurrentlyAudible() ? { audio: true } : {}),
      ...(wc.isAudioMuted() ? { silenciada: true } : {}),
      ...(p.error ? { error: p.error } : {})
    }
  }

  /** Coloca las ventanas de la IA escalonadas dentro de la pantalla: con varias abiertas se ven todas. */
  private enCascada(ancho: number, alto: number): { x?: number; y?: number } {
    try {
      const area = screen.getPrimaryDisplay().workArea
      const paso = 36
      const k = this.abiertasIA++ % 8
      return { x: area.x + Math.max(0, Math.min(area.width - ancho, 40 + k * paso)), y: area.y + Math.max(0, Math.min(area.height - alto, 30 + k * paso)) }
    } catch {
      return {}
    }
  }

  /** Ventanas abiertas (para la IA). */
  lista(): Entrada[] {
    return [...this.ventanas.values()].filter((e) => !e.win.isDestroyed() && !!e.activa && !e.activa.vista.webContents.isDestroyed())
  }

  entrada(id: number): Entrada | undefined {
    const e = this.ventanas.get(id)
    return e && !e.win.isDestroyed() && e.activa && !e.activa.vista.webContents.isDestroyed() ? e : undefined
  }

  /** La IA hizo algo en esa ventana: queda marcada y la barra lo muestra en directo. */
  marcarIA(id: number, accion: string): void {
    const e = this.ventanas.get(id)
    if (!e || e.win.isDestroyed()) return
    e.ia = true
    e.accionIA = accion
    // La IA maneja la página: si la ventana mostraba un panel, vuelve a la página.
    if (e.panel) {
      e.panel = false
      this.montar(e)
    }
    this.avisar(e)
  }

  /** Tamaño de la página (sin la cabecera). */
  redimensionar(id: number, ancho: number, alto: number): void {
    const e = this.ventanas.get(id)
    if (!e || e.win.isDestroyed()) throw new Error(`No hay ninguna ventana de navegador con id ${id}.`)
    if (e.win.isMaximized()) e.win.unmaximize()
    if (e.win.isFullScreen()) e.win.setFullScreen(false)
    // Lo que no quepa en el monitor de la ventana se recorta: si no, la página quedaría cortada fuera de la pantalla.
    const cabe = tamanoQueCabe({ ancho, alto: alto + e.altoBarra }, screen.getDisplayMatching(e.win.getBounds()).workArea)
    e.tamanoPedido = { ancho: cabe.ancho, alto: cabe.alto - e.altoBarra }
    e.win.setContentSize(e.tamanoPedido.ancho, e.tamanoPedido.alto + e.altoBarra)
  }

  /** Solo la cabecera de esa ventana puede mandarle órdenes (no cualquier página de la aplicación). */
  private de(id: number, emisor: WebContents): Ventana {
    const e = this.ventanas.get(id)
    if (!e || e.barra.id !== emisor.id) throw new Error('Ventana de navegador no válida.')
    return e
  }

  obtener(id: number, emisor: WebContents): EstadoNavegador {
    this.de(id, emisor)
    return this.estado(id)
  }

  async accion(id: number, a: AccionNavegador, emisor: WebContents): Promise<string | undefined> {
    const e = this.de(id, emisor)
    if (a?.tipo === 'captura') return await this.captura(e)
    await this.ejecutar(e, a)
    return undefined
  }

  /** Imagen de la página activa en JPEG (ligera), o nada si no se está viendo una página. */
  private async captura(e: Ventana): Promise<string | undefined> {
    const v = e.montada
    if (!v || v.webContents.isDestroyed()) return undefined
    try {
      const img = await v.webContents.capturePage()
      return img.isEmpty() ? undefined : `data:image/jpeg;base64,${img.toJPEG(72).toString('base64')}`
    } catch {
      return undefined
    }
  }

  private pestana(e: Ventana, id: unknown): Pestana {
    if (id === undefined) return e.activa
    const p = e.pestanas.find((x) => x.id === id)
    if (!p) throw new Error('Esa pestaña ya no existe.')
    return p
  }

  private async ejecutar(e: Ventana, a: AccionNavegador): Promise<void> {
    if (!a || typeof a !== 'object') throw new Error('Acción de navegador desconocida.')
    const p = e.activa
    const wc = p.vista.webContents
    switch (a.tipo) {
      case 'ir': {
        const n = normalizarUrl(String(a.url))
        if ('error' in n) throw new Error(n.error)
        if (e.panel) e.panel = false
        p.vacia = false
        delete p.error
        this.montar(e)
        await wc.loadURL(n.url).catch(() => undefined) // los fallos de carga llegan como estado (did-fail-load)
        return
      }
      case 'atras':
        if (wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack()
        return
      case 'adelante':
        if (wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward()
        return
      case 'recargar':
        if (!p.vacia) wc.reload()
        return
      case 'recargar-forzado':
        if (!p.vacia) wc.reloadIgnoringCache()
        return
      case 'detener':
        wc.stop()
        return
      case 'devtools':
        if (!p.vacia) this.alternarHerramientas(e)
        return
      case 'externo': {
        const url = wc.getURL()
        if (protocoloWeb(url)) await shell.openExternal(url)
        return
      }
      case 'imprimir':
        if (!p.vacia) wc.print()
        return
      case 'cerrar':
        e.win.close()
        return
      case 'pestana-nueva': {
        const n = a.url ? normalizarUrl(String(a.url)) : undefined
        if (n && 'error' in n) throw new Error(n.error)
        this.nuevaPestana(e, n?.url, a.alFondo !== true)
        return
      }
      case 'pestana-activar':
        return this.activar(e, this.pestana(e, a.pestana))
      case 'pestana-siguiente': {
        const i = e.pestanas.indexOf(p)
        const n = e.pestanas.length
        return this.activar(e, e.pestanas[(i + (a.paso === -1 ? -1 : 1) + n) % n]!)
      }
      case 'pestana-cerrar':
        return this.cerrarPestana(e, this.pestana(e, a.pestana))
      case 'pestana-duplicar': {
        const o = this.pestana(e, a.pestana)
        const url = o.vista.webContents.getURL()
        this.nuevaPestana(e, protocoloWeb(url) ? url : undefined, true, e.pestanas.indexOf(o) + 1)
        return
      }
      case 'pestana-silenciar': {
        const o = this.pestana(e, a.pestana).vista.webContents
        o.setAudioMuted(!o.isAudioMuted())
        return this.avisar(e)
      }
      case 'pestana-mover': {
        const o = this.pestana(e, a.pestana)
        e.pestanas = moverEnLista(e.pestanas, e.pestanas.indexOf(o), Number(a.a) || 0)
        return this.avisar(e)
      }
      case 'reabrir': {
        const url = e.cerradas.pop()
        if (url) this.nuevaPestana(e, url, true)
        return
      }
      case 'zoom':
        if (a.valor !== 'mas' && a.valor !== 'menos' && a.valor !== 'normal') throw new Error('Zoom no válido.')
        wc.setZoomFactor(siguienteZoom(wc.getZoomFactor(), a.valor))
        return this.avisar(e)
      case 'buscar': {
        const texto = String(a.texto ?? '').slice(0, 500)
        if (!texto) {
          wc.stopFindInPage('clearSelection')
          p.busqueda = { texto: '', actual: 0, total: 0 }
          return this.avisar(e)
        }
        const nueva = p.busqueda?.texto !== texto
        p.busqueda = { texto, actual: nueva ? 0 : (p.busqueda?.actual ?? 0), total: nueva ? 0 : (p.busqueda?.total ?? 0) }
        if (!p.vacia) wc.findInPage(texto, { forward: a.atras !== true, findNext: nueva })
        return
      }
      case 'buscar-cerrar':
        if (p.busqueda) {
          wc.stopFindInPage('keepSelection')
          delete p.busqueda
          this.avisar(e)
        }
        return
      case 'panel':
        e.panel = a.visible === true
        this.montar(e)
        if (!e.panel && !p.vacia) wc.focus()
        return this.avisar(e)
      case 'alto': {
        // La cabecera mide en px de CSS; con el zoom de la interfaz aplicado, en la ventana ocupa px × zoom.
        const px = Math.round(Number(a.px) * (e.barra.isDestroyed() ? 1 : e.barra.getZoomFactor()))
        if (!Number.isFinite(px)) return
        const alto = Math.min(Math.max(px, MIN_ALTO_BARRA), MAX_ALTO_BARRA)
        if (alto === e.altoBarra) return
        e.altoBarra = alto
        const t = e.tamanoPedido
        if (t && !e.win.isMaximized() && !e.win.isFullScreen()) e.win.setContentSize(t.ancho, t.alto + alto) // dispara resize → ajustar
        e.ajustar?.()
        return
      }
      case 'descarga':
        return this.operarDescarga(Number(a.descarga), a.op)
      case 'borrar-datos': {
        const ses = session.fromPartition(PARTICION)
        await ses.clearStorageData()
        await ses.clearCache()
        await ses.clearAuthCache()
        return
      }
      default:
        throw new Error('Acción de navegador desconocida.')
    }
  }

  /** Abre o cierra las herramientas de desarrollo acopladas a la derecha de la página (como en un navegador normal). */
  private alternarHerramientas(e: Ventana): void {
    if (e.herramientas) this.cerrarHerramientas(e)
    else this.abrirHerramientas(e)
  }

  private abrirHerramientas(e: Ventana): void {
    const wc = e.activa.vista.webContents
    if (wc.isDestroyed() || e.win.isDestroyed() || e.herramientas) return
    const dt = new WebContentsView()
    e.herramientas = dt
    e.win.contentView.addChildView(dt)
    // Si se cierran desde dentro (o se cierra la página), se desmontan; si ya se desmontaron a mano, no hace nada.
    wc.once('devtools-closed', () => {
      if (e.herramientas === dt) this.cerrarHerramientas(e)
    })
    wc.setDevToolsWebContents(dt.webContents)
    wc.openDevTools()
    e.ajustar?.()
  }

  private cerrarHerramientas(e: Ventana): void {
    const dt = e.herramientas
    if (!dt) return
    delete e.herramientas
    for (const p of e.pestanas) if (!p.vista.webContents.isDestroyed() && p.vista.webContents.isDevToolsOpened()) p.vista.webContents.closeDevTools()
    if (!e.win.isDestroyed()) e.win.contentView.removeChildView(dt)
    if (!dt.webContents.isDestroyed()) dt.webContents.close()
    e.ajustar?.()
  }

  // ── Descargas ──

  private descargar(item: DownloadItem): void {
    const carpeta = app.getPath('downloads')
    const nombre = nombreDescarga(item.getFilename(), (n) => existsSync(join(carpeta, n)) || this.descargas.some((d) => d.info.ruta === join(carpeta, n) && d.info.estado === 'en_curso'))
    const ruta = join(carpeta, nombre)
    item.setSavePath(ruta)
    const d: Descarga = {
      item,
      info: { id: this.siguienteDescarga++, nombre, ruta, url: item.getURL(), recibidos: 0, total: item.getTotalBytes(), estado: 'en_curso', inicio: Date.now() }
    }
    this.descargas.unshift(d)
    // Se olvidan las más viejas ya terminadas (las que siguen en curso nunca).
    while (this.descargas.length > MAX_DESCARGAS) {
      const i = this.descargas.findLastIndex((x) => x.info.estado !== 'en_curso' && x.info.estado !== 'pausada')
      if (i < 0) break
      this.descargas.splice(i, 1)
    }
    item.on('updated', (_e, estado) => {
      d.info.recibidos = item.getReceivedBytes()
      d.info.total = item.getTotalBytes()
      d.info.estado = estado === 'interrupted' ? 'fallida' : item.isPaused() ? 'pausada' : 'en_curso'
      this.avisarDescargas()
    })
    item.once('done', (_e, estado) => {
      d.info.recibidos = item.getReceivedBytes()
      d.info.estado = estado === 'completed' ? 'completada' : estado === 'cancelled' ? 'cancelada' : 'fallida'
      this.avisarDescargas(true)
    })
    this.avisarDescargas(true)
  }

  /** Avisa a todas las ventanas (como mucho cada 300 ms mientras avanzan). */
  private avisarDescargas(ya = false): void {
    if (this.avisoDescargas && !ya) return
    if (this.avisoDescargas) clearTimeout(this.avisoDescargas)
    const enviar = (): void => {
      this.avisoDescargas = undefined
      for (const e of this.ventanas.values()) this.avisar(e)
    }
    if (ya) enviar()
    else this.avisoDescargas = setTimeout(enviar, 300)
  }

  private async operarDescarga(id: number, op: string): Promise<void> {
    const d = this.descargas.find((x) => x.info.id === id)
    if (!d) throw new Error('Esa descarga ya no está en la lista.')
    switch (op) {
      case 'abrir': {
        if (d.info.estado !== 'completada') throw new Error('La descarga aún no ha terminado.')
        if (!existsSync(d.info.ruta)) throw new Error('El archivo ya no está en la carpeta de descargas.')
        const error = await shell.openPath(d.info.ruta)
        if (error) throw new Error(error)
        return
      }
      case 'carpeta':
        if (existsSync(d.info.ruta)) shell.showItemInFolder(d.info.ruta)
        else await shell.openPath(app.getPath('downloads'))
        return
      case 'cancelar':
        if (d.info.estado === 'en_curso' || d.info.estado === 'pausada') d.item.cancel()
        return
      case 'pausar':
        if (d.info.estado === 'en_curso' && !d.item.isPaused()) d.item.pause()
        return this.avisarDescargas(true)
      case 'reanudar':
        if (d.item.canResume()) d.item.resume()
        return this.avisarDescargas(true)
      case 'quitar':
        if (d.info.estado === 'en_curso' || d.info.estado === 'pausada') d.item.cancel()
        this.descargas.splice(this.descargas.indexOf(d), 1)
        return this.avisarDescargas(true)
      default:
        throw new Error('Operación de descarga desconocida.')
    }
  }

  cerrarTodas(): void {
    for (const e of this.ventanas.values()) if (!e.win.isDestroyed()) e.win.close()
  }
}

/** Abre una dirección en el navegador del sistema (solo http y https). */
export async function abrirEnNavegadorDelSistema(entrada: string): Promise<void> {
  const n = normalizarUrl(entrada)
  if ('error' in n) throw new Error(n.error)
  await shell.openExternal(n.url)
}

export const rutaPreload = (): string => join(__dirname, '../preload/index.js')
