import { spawn, type ChildProcess } from 'node:child_process'
import { createWriteStream, type WriteStream } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { BrowserWindow, desktopCapturer, globalShortcut, screen } from 'electron'
import type { EventoClip, FuenteEscritorio, OrigenesDisponibles } from '@shared/videos'
import { unirEventos } from '@shared/videos-eventos'
import { buscarEnPath } from '../../plataforma'
import type { OrigenGrabacion, ResultadoGrabacion } from './tipo'

export const ATAJO_MARCADOR = 'CommandOrControl+Alt+M'
/** En Wayland: la fuente se elige en el portal del sistema al empezar. */
export const FUENTE_PORTAL = 'portal'

export function sistemaEscritorio(): OrigenesDisponibles['escritorio']['sistema'] {
  if (process.platform === 'win32') return 'windows'
  if (process.platform === 'darwin') return 'macos'
  if (process.platform === 'linux') return process.env.XDG_SESSION_TYPE === 'wayland' || process.env.WAYLAND_DISPLAY ? 'wayland' : 'x11'
  return 'otro'
}

/** Cómo se registran los clics en cada sistema (sin dependencias nativas nuevas). */
export function clicsEscritorio(): Pick<OrigenesDisponibles['escritorio'], 'clics' | 'nota'> {
  const s = sistemaEscritorio()
  if (s === 'windows') return { clics: 'automaticos' }
  if (s === 'x11') return buscarEnPath('xinput') ? { clics: 'automaticos' } : { clics: 'solo-marcadores', nota: 'Instala xinput (paquete x11-xserver-utils / xorg-xinput) para registrar los clics solos.' }
  if (s === 'wayland') return { clics: 'solo-marcadores', nota: 'Wayland no deja a ninguna app leer los clics de otras: pulsa Ctrl+Alt+M donde haces clic para marcarlo. Cada grabación pide permiso al sistema.' }
  return { clics: 'solo-marcadores', nota: 'macOS no deja leer los clics sin permisos de accesibilidad: pulsa ⌘⌥M donde haces clic para marcarlo.' }
}

export async function fuentesEscritorio(miniaturas: boolean): Promise<FuenteEscritorio[]> {
  const f = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: miniaturas ? { width: 320, height: 180 } : { width: 0, height: 0 }, fetchWindowIcons: false })
  return f.map((x) => ({ id: x.id, nombre: x.name, tipo: x.id.startsWith('screen:') ? 'pantalla' : 'ventana', ...(miniaturas && !x.thumbnail.isEmpty() ? { miniatura: x.thumbnail.toDataURL() } : {}) }))
}

/** Página de la ventana oculta que graba: `MediaRecorder` sobre la fuente elegida; main recoge los trozos cada segundo. */
const PAGINA = `<!doctype html><html><body><script>
let rec, trozos = [], error = '';
window.empezar = async (id, fps) => {
  const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: id, maxFrameRate: fps, minFrameRate: fps } } });
  const t = s.getVideoTracks()[0]; const ajustes = t.getSettings();
  const tipo = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((x) => MediaRecorder.isTypeSupported(x));
  rec = new MediaRecorder(s, { mimeType: tipo, videoBitsPerSecond: 16000000 });
  rec.ondataavailable = async (e) => { if (e.data.size) trozos.push(new Uint8Array(await e.data.arrayBuffer())) };
  rec.onerror = (e) => { error = String(e.error || e) };
  t.onended = () => { error = error || 'La fuente dejó de estar disponible (¿se cerró la ventana?).' };
  rec.start(1000);
  return { ancho: ajustes.width, alto: ajustes.height, inicio: Date.now() };
};
window.tomar = () => { const t = trozos; trozos = []; return { t, error } };
window.parar = () => new Promise((r) => { if (!rec || rec.state === 'inactive') return r(true); rec.onstop = () => setTimeout(() => r(true), 50); rec.requestData(); rec.stop(); rec.stream.getTracks().forEach((x) => x.stop()) });
</script></body></html>`

/**
 * Graba la pantalla completa o una ventana con `desktopCapturer` (Linux X11 y Wayland —portal del sistema, permiso por grabación—,
 * Windows y macOS). Clics: Windows con `GetAsyncKeyState` (PowerShell, sin dependencias), X11 con `xinput test-xi2`, y en Wayland y
 * macOS marcadores con Ctrl/⌘+Alt+M en la posición del cursor (ninguno de los dos deja leer clics globales sin permisos especiales).
 */
export class OrigenEscritorio implements OrigenGrabacion {
  readonly tipo = 'escritorio' as const
  private win?: BrowserWindow
  private dir = '.'
  private salida?: WriteStream
  private archivo = ''
  private inicio = 0
  private sondeo?: NodeJS.Timeout
  private clics?: ChildProcess
  private readonly lista: EventoClip[] = []
  private limites?: Electron.Rectangle
  private nombre = ''
  private error = ''
  private atajo = false
  private pantalla = false
  alCambio?: () => void

  constructor(
    private readonly fuenteId: string,
    /** Ventanas de Odesk por id de fuente (`getMediaSourceId`): de ellas sí se conocen los límites. */
    private readonly ventanaPropia: (fuenteId: string) => BrowserWindow | undefined
  ) {}

  async iniciar(dir: string): Promise<{ descripcion: string }> {
    this.dir = dir
    // En Wayland cada listado abre el selector del portal del sistema: la persona elige ahí (y da permiso) al empezar.
    const portal = this.fuenteId === FUENTE_PORTAL
    const fuentes = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } })
    const f = portal ? fuentes[0] : fuentes.find((x) => x.id === this.fuenteId)
    if (portal && !f) throw new Error('No se eligió ninguna pantalla ni ventana en el aviso del sistema (o se denegó el permiso).')
    if (!f) throw new Error('Esa pantalla o ventana ya no está disponible: vuelve a elegirla.')
    this.nombre = f.name
    this.pantalla = f.id.startsWith('screen:')
    if (f.id.startsWith('screen:')) {
      const d = screen.getAllDisplays().find((x) => String(x.id) === f.display_id) ?? (fuentes.filter((x) => x.id.startsWith('screen:')).length === 1 ? screen.getPrimaryDisplay() : undefined)
      if (d) this.limites = d.bounds
    } else this.limites = this.ventanaPropia(f.id)?.getBounds()

    this.win = new BrowserWindow({ show: false, width: 200, height: 200, skipTaskbar: true, webPreferences: { partition: 'odesk-videos-captura', sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } })
    this.win.webContents.on('will-navigate', (e) => e.preventDefault())
    await this.win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(PAGINA)}`)
    this.archivo = join(dir, 'escritorio.webm')
    this.salida = createWriteStream(this.archivo)
    this.salida.on('error', (e) => this.fallo(`No se pudo escribir la grabación en el disco: ${e.message}`))
    const r = (await this.win.webContents.executeJavaScript(`window.empezar(${JSON.stringify(f.id)}, 30)`, true)) as { ancho: number; alto: number; inicio: number }
    this.inicio = r.inicio
    this.sondeo = setInterval(() => void this.recoger(), 1000)
    this.escucharClics()
    try {
      this.atajo = globalShortcut.register(ATAJO_MARCADOR, () => this.marcarCursor())
    } catch {
      this.atajo = false
    }
    return { descripcion: `${f.id.startsWith('screen:') ? 'Pantalla' : 'Ventana'} «${f.name}» · ${r.ancho}×${r.alto}` }
  }

  private fallo(motivo: string): void {
    if (this.error) return
    this.error = motivo
    this.alCambio?.()
  }

  /** La ventana que se grababa se cerró (o el disco se llenó): se ve sin esperar a «Detener». */
  problema(): string | undefined {
    return this.error ? `${this.error} Pulsa «Detener» para conservar lo grabado hasta ese momento.` : undefined
  }

  private async recoger(): Promise<void> {
    if (!this.win || this.win.isDestroyed()) return
    const r = (await this.win.webContents.executeJavaScript('window.tomar()').catch(() => ({ t: [], error: '' }))) as { t: Uint8Array[]; error: string }
    for (const t of r.t) this.salida?.write(Buffer.from(t))
    if (r.error) this.fallo(r.error)
  }

  private normalizar(p: Electron.Point): { x: number; y: number } | undefined {
    const l = this.limites
    if (!l) return undefined
    const x = (p.x - l.x) / l.width
    const y = (p.y - l.y) / l.height
    return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : undefined
  }

  private clic(ms: number): void {
    const p = this.normalizar(screen.getCursorScreenPoint())
    this.lista.push({ tipo: 'clic', ms: Math.max(0, ms - this.inicio), ...(p ?? {}), fuente: 'manual' })
  }

  private marcarCursor(): void {
    const p = this.normalizar(screen.getCursorScreenPoint())
    this.marcar('clic', p?.x, p?.y)
  }

  private escucharClics(): void {
    const s = sistemaEscritorio()
    if (s === 'windows') {
      const ps = `$t='using System;using System.Runtime.InteropServices;public static class K{[DllImport("user32.dll")]public static extern short GetAsyncKeyState(int v);}';Add-Type -TypeDefinition $t;$a=0;while($true){$b=[K]::GetAsyncKeyState(1) -band 0x8000;if($b -and -not $a){[Console]::Out.WriteLine([DateTimeOffset]::Now.ToUnixTimeMilliseconds());[Console]::Out.Flush()};$a=$b;Start-Sleep -Milliseconds 8}`
      this.clics = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
      this.clics.on('error', () => undefined)
      createInterface({ input: this.clics.stdout! }).on('line', (l) => {
        const ms = Number(l.trim())
        if (Number.isFinite(ms)) this.clic(ms)
      })
    } else if (s === 'x11') {
      const xinput = buscarEnPath('xinput')
      if (!xinput) return
      this.clics = spawn(xinput, ['test-xi2', '--root'], { stdio: ['ignore', 'pipe', 'ignore'] })
      this.clics.on('error', () => undefined)
      let enPulsacion = false
      createInterface({ input: this.clics.stdout! }).on('line', (l) => {
        if (/EVENT type 15 \(RawButtonPress\)/.test(l)) enPulsacion = true
        else if (enPulsacion && /^\s*detail:\s*1\b/.test(l)) {
          enPulsacion = false
          this.clic(Date.now())
        } else if (/^EVENT type/.test(l)) enPulsacion = false
      })
    }
  }

  marcar(etiqueta?: string, x?: number, y?: number): void {
    if (!this.inicio) return
    this.lista.push({ tipo: etiqueta === 'clic' && x !== undefined ? 'clic' : 'marcador', ms: Math.max(0, Date.now() - this.inicio), ...(etiqueta && etiqueta !== 'clic' ? { etiqueta: etiqueta.slice(0, 120) } : {}), ...(x !== undefined && y !== undefined ? { x, y } : {}), fuente: 'manual' })
  }

  eventos(): EventoClip[] {
    return this.lista
  }

  private async parar(): Promise<void> {
    if (this.sondeo) clearInterval(this.sondeo)
    if (this.atajo) globalShortcut.unregister(ATAJO_MARCADOR)
    this.clics?.kill()
    if (this.win && !this.win.isDestroyed()) {
      // Con tope: si la ventana oculta se colgó, «Detener» no puede quedarse esperando (lo recogido cada segundo ya está en el disco).
      await Promise.race([
        this.win.webContents
          .executeJavaScript('window.parar()')
          .catch(() => undefined)
          .then(() => this.recoger()),
        new Promise((r) => setTimeout(r, 8000))
      ])
      this.win.destroy()
    }
    await new Promise<void>((r) => (this.salida ? this.salida.end(() => r()) : r()))
  }

  async detener(): Promise<ResultadoGrabacion> {
    await this.parar()
    if (this.error && !this.lista.length) await writeFile(join(this.dir, 'error.txt'), this.error).catch(() => undefined)
    const avisos = this.error ? [this.error] : []
    if (!this.limites && this.lista.some((e) => e.tipo === 'clic')) avisos.push('No se conocen los límites de esa ventana: los clics se guardan sin posición (no se resaltan).')
    return {
      archivos: [this.archivo],
      nombre: `${this.nombre.slice(0, 50)} · ${new Date().toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })}`,
      marco: this.pantalla ? 'ninguno' : 'ventana',
      rotulo: this.nombre,
      eventos: unirEventos(this.lista),
      sensibles: [],
      avisos,
      revisarNegro: true
    }
  }

  async descartar(): Promise<void> {
    await this.parar()
  }
}
