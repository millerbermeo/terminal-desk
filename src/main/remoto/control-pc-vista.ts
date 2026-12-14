import { ipcMain, session, shell, type BrowserWindow, type IpcMainInvokeEvent, type Session, type WebContents } from 'electron'
import { Canales } from '@shared/ipc'
import { PARTICION_CONTROL_PC, type CambioControlPc } from '@shared/control-pc'
import { teclasDeZoom } from '../zoom'
import { esPaginaDeControl, esRutaControl, origenDe, servirArchivoControl, webviewPermitido, type ServicioControlPc } from './control-pc'

/**
 * Parte de Electron de «Controlar otro PC»: el `<webview>` con la app de control, en la ventana principal y en las ventanas dedicadas a un
 * PC (una por PC: pedir la de uno que ya la tiene la trae al frente). Como `<webview>` (no como `WebContentsView`) para que los avisos y
 * modales de Odesk se vean encima. Todas son del mismo controlador ante el servidor, que las distingue por la `instancia` de cada página.
 */
export class VistaControlPc {
  private preparada = false
  /** Páginas de control montadas: las únicas que pueden pedir la sesión. */
  private readonly invitados = new Set<WebContents>()
  /** PC → su ventana dedicada. */
  private readonly ventanas = new Map<string, BrowserWindow>()

  constructor(
    private readonly servicio: ServicioControlPc,
    private readonly preload: string,
    /** Crea la ventana de un PC (la interfaz de Odesk con solo la vista de control). */
    private readonly crearVentana: (titulo: string) => BrowserWindow
  ) {}

  /** Canal de la interfaz y los de la app de control. */
  registrarIpc(): void {
    ipcMain.handle(Canales.controlPcEstado, (e) => {
      this.prepararSesion()
      return this.servicio.estado(this.equipoDe(e.sender))
    })
    ipcMain.handle(Canales.controlPcInicial, (e) => {
      this.exigirInvitado(e)
      const propia = this.equipoDe(e.sender.hostWebContents)
      return this.servicio.inicial({ ...(propia ? { propia } : {}), abiertas: () => [...this.ventanas.keys()] })
    })
    ipcMain.handle(Canales.controlPcGuardarVinculos, async (e, valor: unknown) => {
      this.exigirInvitado(e)
      if (await this.servicio.guardarVinculos(valor)) this.avisar({ vinculos: valor as string | null }, e.sender)
    })
    ipcMain.handle(Canales.controlPcAbrirVentana, (e, equipoId: unknown) => {
      this.exigirInvitado(e)
      this.abrirVentana(equipoId)
    })
    ipcMain.handle(Canales.controlPcCerrarVentana, (e) => {
      this.exigirInvitado(e)
      const propia = this.equipoDe(e.sender.hostWebContents)
      if (propia) this.ventanas.get(propia)?.close()
    })
  }

  /** PC al que está dedicada la ventana con esa interfaz (`undefined`: la principal). */
  private equipoDe(interfaz: WebContents | null): string | undefined {
    for (const [id, win] of this.ventanas) if (!win.isDestroyed() && win.webContents === interfaz) return id
    return undefined
  }

  private abrirVentana(equipoId: unknown): void {
    const equipo = this.servicio.vinculado(equipoId)
    if (!equipo) throw new Error('Ese PC no está vinculado')
    const id = equipoId as string
    const abierta = this.ventanas.get(id)
    if (abierta && !abierta.isDestroyed()) {
      if (abierta.isMinimized()) abierta.restore()
      abierta.show()
      return abierta.focus()
    }
    const win = this.crearVentana(`${equipo.nombre} · Odesk Code`)
    this.ventanas.set(id, win)
    this.permitirEn(win)
    win.on('closed', () => {
      if (this.ventanas.get(id) !== win) return
      this.ventanas.delete(id)
      this.avisar({ ventanas: [...this.ventanas.keys()] })
    })
    this.avisar({ ventanas: [...this.ventanas.keys()] })
  }

  /** Sin sesión o con otra cuenta, las ventanas de los PCs no pueden seguir abiertas. */
  cerrarVentanas(): void {
    for (const win of [...this.ventanas.values()]) if (!win.isDestroyed()) win.destroy()
  }

  private avisar(cambio: CambioControlPc, menos?: WebContents): void {
    for (const wc of this.invitados) if (wc !== menos && !wc.isDestroyed() && esPaginaDeControl(wc.getURL(), this.servicio.servidor)) wc.send(Canales.controlPcCambio, cambio)
  }

  /** Solo la página de control, en su marco principal y en el origen del servidor. */
  private exigirInvitado(e: IpcMainInvokeEvent): void {
    if (!this.invitados.has(e.sender) || e.senderFrame !== e.sender.mainFrame || !esPaginaDeControl(e.senderFrame?.url ?? '', this.servicio.servidor)) throw new Error('No permitido')
  }

  private prepararSesion(): void {
    if (this.preparada) return
    this.preparada = true
    const ses = session.fromPartition(PARTICION_CONTROL_PC)
    // `/control/…` sale del disco; el resto del servidor (la API) va por la red; a cualquier otro sitio, nada.
    for (const esquema of ['https', 'http']) ses.protocol.handle(esquema, (req) => this.atender(ses, req))
    const propia = (url: string | undefined): boolean => !!url && origenDe(url) === origenDe(this.servicio.servidor)
    // Micrófono (dictado) y copiar al portapapeles; nada más.
    const permitido = (permiso: string, medios?: readonly string[]): boolean => permiso === 'clipboard-sanitized-write' || (permiso === 'media' && !medios?.includes('video'))
    ses.setPermissionRequestHandler((_wc, permiso, respuesta, d) => respuesta(propia(d.requestingUrl) && permitido(permiso, 'mediaTypes' in d ? d.mediaTypes : undefined)))
    ses.setPermissionCheckHandler((_wc, permiso, origen, d) => propia(origen) && permitido(permiso, d.mediaType ? [d.mediaType] : undefined))
  }

  private async atender(ses: Session, req: Request): Promise<Response> {
    const u = new URL(req.url)
    if (u.origin !== origenDe(this.servicio.servidor)) return new Response(null, { status: 403 })
    if (!esRutaControl(u.pathname)) return ses.fetch(req, { bypassCustomProtocolHandlers: true })
    if (req.method !== 'GET' && req.method !== 'HEAD') return new Response(null, { status: 405 })
    const r = await servirArchivoControl(this.servicio.carpeta, u.pathname)
    return new Response(req.method === 'HEAD' ? null : (r.cuerpo ?? null), { status: r.estado, headers: r.cabeceras })
  }

  /** Esa ventana (la principal o la de un PC) puede montar ese `<webview>` y ningún otro, con los permisos que se fijan aquí (no los que pida la interfaz). */
  permitirEn(win: BrowserWindow): void {
    const wc = win.webContents
    wc.on('will-attach-webview', (evento, preferencias, params) => {
      if (!webviewPermitido(params, this.servicio.servidor)) return evento.preventDefault()
      Object.assign(preferencias, { preload: this.preload, sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: false, webSecurity: true, allowRunningInsecureContent: false, webviewTag: false })
    })
    wc.on('did-attach-webview', (_e, invitado) => this.vigilar(invitado, wc))
  }

  private vigilar(invitado: WebContents, ventana: WebContents): void {
    this.invitados.add(invitado)
    invitado.once('destroyed', () => this.invitados.delete(invitado))
    const bloquear = (e: { preventDefault(): void; url: string }): void => {
      if (!esPaginaDeControl(e.url, this.servicio.servidor)) e.preventDefault()
    }
    invitado.on('will-navigate', bloquear)
    invitado.on('will-redirect', bloquear)
    invitado.on('will-frame-navigate', (e) => {
      if (!e.isMainFrame) e.preventDefault() // la app de control no usa marcos
    })
    invitado.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//.test(url)) void shell.openExternal(url)
      return { action: 'deny' }
    })
    teclasDeZoom(invitado, ventana)
  }

  /** Al entrar otra cuenta en este equipo: fuera las preferencias que guardó la app de control. */
  async borrarDatos(): Promise<void> {
    await session.fromPartition(PARTICION_CONTROL_PC).clearStorageData()
  }
}

