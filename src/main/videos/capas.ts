import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow } from 'electron'
import type { RecursosCapa } from '@shared/videos-capas'
import type { Tema } from '@shared/videos'

/**
 * Pinta las capas HTML en una ventana oculta de Electron (renderizado offscreen, fondo transparente) y las captura como PNG con alfa.
 * Una sola ventana reutilizada y una captura a la vez. Fase 1 (medido): capas fijas + 18 sprites ≈ 2 s; fotograma a fotograma a
 * 2560×1440 ≈ 14 fps (por eso las capas animadas se reducen a sprites cortos que ffmpeg superpone).
 * Detalle medido: una ventana más grande que la pantalla se recorta al tamaño de la pantalla salvo con `setContentSize` tras crearla.
 */
export class PintorCapas {
  private win?: BrowserWindow
  private cola: Promise<unknown> = Promise.resolve()
  private n = 0

  constructor(private readonly dirTrabajo: string) {}

  private enCola<T>(f: () => Promise<T>): Promise<T> {
    const r = this.cola.then(f, f)
    this.cola = r.catch(() => undefined)
    return r
  }

  private ventana(ancho: number, alto: number): BrowserWindow {
    if (!this.win || this.win.isDestroyed()) {
      this.win = new BrowserWindow({
        show: false,
        width: ancho,
        height: alto,
        transparent: true,
        frame: false,
        useContentSize: true,
        enableLargerThanScreen: true,
        skipTaskbar: true,
        webPreferences: { offscreen: true, backgroundThrottling: false, sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: true }
      })
      this.win.webContents.setFrameRate(60)
      this.win.webContents.setMaxListeners(0)
      // Solo archivos locales que escribimos nosotros: nada de navegar a otra parte ni abrir ventanas.
      this.win.webContents.on('will-navigate', (e) => e.preventDefault())
      this.win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    }
    this.win.setContentSize(ancho, alto)
    return this.win
  }

  private async cargar(html: string, ancho: number, alto: number): Promise<BrowserWindow> {
    const w = this.ventana(ancho, alto)
    await mkdir(this.dirTrabajo, { recursive: true })
    const archivo = join(this.dirTrabajo, `capa-${process.pid}-${this.n++ % 4}.html`)
    await writeFile(archivo, html)
    await w.loadFile(archivo)
    await w.webContents.executeJavaScript('window.listo')
    await this.pintado(w)
    return w
  }

  private pintado(w: BrowserWindow): Promise<void> {
    return new Promise((r) => {
      const t = setTimeout(r, 250)
      w.webContents.once('paint', () => {
        clearTimeout(t)
        setTimeout(r, 16)
      })
      w.webContents.invalidate()
    })
  }

  private async capturar(w: BrowserWindow, ancho: number, alto: number): Promise<Buffer> {
    const img = await w.webContents.capturePage()
    const s = img.getSize()
    if (s.width !== ancho || s.height !== alto) throw new Error(`La capa salió de ${s.width}×${s.height} en vez de ${ancho}×${alto}.`)
    return img.toPNG()
  }

  /** Una capa fija como PNG con transparencia. */
  renderizar(html: string, ancho: number, alto: number): Promise<Buffer> {
    return this.enCola(async () => {
      const w = await this.cargar(html, ancho, alto)
      return this.capturar(w, ancho, alto)
    })
  }

  /** Secuencia de `n` fotogramas de una capa animada (`window.tiempo(ms)` fija el instante). */
  secuencia(html: string, lado: number, n: number, fps: number): Promise<Buffer[]> {
    return this.enCola(async () => {
      const w = await this.cargar(html, lado, lado)
      const salida: Buffer[] = []
      for (let i = 0; i < n; i++) {
        await w.webContents.executeJavaScript(`window.tiempo(${(i * 1000) / fps})`)
        await this.pintado(w)
        salida.push(await this.capturar(w, lado, lado))
      }
      return salida
    })
  }

  cerrar(): void {
    if (this.win && !this.win.isDestroyed()) this.win.destroy()
    this.win = undefined
    void rm(this.dirTrabajo, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** Tipografía variable incluida en la app (Inter) para que las capas salgan iguales en todos los equipos. */
export function fuenteIncluida(): string | undefined {
  const base = app?.getAppPath?.() ?? process.cwd()
  for (const r of [join(base, 'node_modules', '@fontsource-variable', 'inter', 'files', 'inter-latin-wght-normal.woff2'), join(process.cwd(), 'node_modules', '@fontsource-variable', 'inter', 'files', 'inter-latin-wght-normal.woff2')])
    if (existsSync(r)) return pathToFileURL(r).href
  return undefined
}

const TIPOS_LOGO: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp' }

export async function recursosDeTema(t: Tema): Promise<RecursosCapa> {
  const fuente = /inter/i.test(t.tipografia.familia) ? fuenteIncluida() : undefined
  let logo: string | undefined
  if (t.logo && existsSync(t.logo)) {
    const tipo = TIPOS_LOGO[extname(t.logo).toLowerCase()]
    if (tipo) logo = `data:${tipo};base64,${(await readFile(t.logo)).toString('base64')}`
  }
  return { ...(fuente ? { fuente } : {}), ...(logo ? { logo } : {}) }
}
