import { ipcMain, session, shell, type BrowserWindow, type IpcMainInvokeEvent, type Session, type WebContents } from 'electron'
import { Canales } from '@shared/ipc'
import { PARTICION_CONTROL_PC } from '@shared/control-pc'
import { teclasDeZoom } from '../zoom'
import { esPaginaDeControl, esRutaControl, origenDe, servirArchivoControl, webviewPermitido, type ServicioControlPc } from './control-pc'

/**
 * Parte de Electron de «Controlar otro PC»: el `<webview>` de la ventana principal con la app de control. Va en la misma ventana (no en
 * otra) y como `<webview>` (no como `WebContentsView`) para que los avisos y modales de Odesk se vean encima.
 */
export class VistaControlPc {
  private preparada = false
  /** Páginas de control montadas: las únicas que pueden pedir la sesión. */
  private readonly invitados = new Set<WebContents>()

  constructor(
    private readonly servicio: ServicioControlPc,
    private readonly preload: string
  ) {}

  /** Canal de la interfaz y los dos de la app de control. */
  registrarIpc(): void {
    ipcMain.handle(Canales.controlPcEstado, () => {
      this.prepararSesion()
      return this.servicio.estado()
    })
    ipcMain.handle(Canales.controlPcInicial, (e) => {
      this.exigirInvitado(e)
      return this.servicio.inicial()
    })
    ipcMain.handle(Canales.controlPcGuardarVinculos, (e, valor: unknown) => {
      this.exigirInvitado(e)
      return this.servicio.guardarVinculos(valor)
    })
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

  /** La ventana principal puede montar ese `<webview>` y ningún otro, con los permisos que se fijan aquí (no los que pida la interfaz). */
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

