import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { WebContents } from 'electron'
import { PRESETS_WEB, type EventoClip, type PresetWeb } from '@shared/videos'
import { listaConcat } from '@shared/videos-ffmpeg'
import { unirEventos } from '@shared/videos-eventos'
import type { GestorNavegador } from '../../navegador'
import { RegistroSensible, type OrigenGrabacion, type ResultadoGrabacion } from './tipo'

const BINDING = '__odeskVideoEvento'
/** En la página: clics y escritura en campos de contraseña → al equipo, con la hora del reloj del sistema (el mismo que el de main). */
const SCRIPT = `(() => {
  if (window.__odeskVideoActivo) return; window.__odeskVideoActivo = true;
  const enviar = (o) => { try { window.${BINDING}(JSON.stringify(o)) } catch {} };
  addEventListener('pointerdown', (e) => enviar({ t: 'clic', x: e.clientX / innerWidth, y: e.clientY / innerHeight, ms: Date.now() }), true);
  addEventListener('focusin', (e) => { const el = e.target; if (el && el.type === 'password') enviar({ t: 'sensible-inicio', ms: Date.now() }) }, true);
  addEventListener('focusout', (e) => { const el = e.target; if (el && el.type === 'password') enviar({ t: 'sensible-fin', ms: Date.now() }) }, true);
})()`

interface Marco {
  archivo: string
  ms: number
  /** No se pudo escribir (disco lleno): el anterior dura hasta el siguiente bueno. */
  perdido?: boolean
}

/**
 * Graba una página del navegador integrado de Odesk (cualquier URL) con `Page.startScreencast` del depurador de Chromium (el mismo
 * que usan las herramientas `navegador_*`). Tamaño de ventana configurable (escritorio, tablet o celular con emulación táctil).
 * El screencast solo emite cuando la página cambia: cada fotograma lleva su hora y luego se pasa a fotogramas constantes.
 */
export class OrigenWeb implements OrigenGrabacion {
  readonly tipo = 'web' as const
  private wc?: WebContents
  private dir = '.'
  private inicio = 0
  private marcos: Marco[] = []
  private n = 0
  private escrituras: Promise<unknown>[] = []
  private readonly lista: EventoClip[] = []
  private readonly sensibles = new RegistroSensible()
  private scriptId?: string
  private oyente?: (e: Electron.Event, metodo: string, params: Record<string, unknown>) => void
  private conectadoAqui = false
  private preset: PresetWeb
  private parando = false
  /** La página dejó de mandar imagen antes de «Detener»: cuándo y por qué. */
  private corte?: { ms: number; motivo: string }
  alCambio?: () => void

  constructor(
    private readonly navegador: GestorNavegador,
    private readonly o: { url: string; preset?: PresetWeb; ancho?: number; alto?: number; navegadorId?: number }
  ) {
    this.preset = o.preset ?? 'escritorio'
  }

  private cdp<T = unknown>(metodo: string, params: Record<string, unknown> = {}): Promise<T> {
    return this.wc!.debugger.sendCommand(metodo, params) as Promise<T>
  }

  async iniciar(dir: string): Promise<{ descripcion: string }> {
    this.dir = dir
    const p = PRESETS_WEB[this.preset]
    const ancho = Math.round(this.o.ancho ?? p.ancho)
    const alto = Math.round(this.o.alto ?? p.alto)
    if (!/^https?:\/\//i.test(this.o.url) && this.o.navegadorId === undefined) throw new Error('La URL tiene que empezar por http:// o https://.')
    const id = this.o.navegadorId ?? this.navegador.abrir(this.o.url, { ia: true, ancho, alto })
    const e = this.navegador.entrada(id)
    if (!e) throw new Error('Esa ventana del navegador ya no existe.')
    this.navegador.redimensionar(id, ancho, alto)
    this.wc = e.vista.webContents
    if (!this.wc.debugger.isAttached()) {
      this.wc.debugger.attach('1.3')
      this.conectadoAqui = true
    }
    await this.cdp('Page.enable')
    await this.cdp('Runtime.enable')
    await this.cdp('Emulation.setDeviceMetricsOverride', { width: ancho, height: alto, deviceScaleFactor: p.escala, mobile: p.movil })
    if (p.movil) await this.cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
    await this.cdp('Runtime.addBinding', { name: BINDING })
    this.scriptId = (await this.cdp<{ identifier: string }>('Page.addScriptToEvaluateOnNewDocument', { source: SCRIPT })).identifier
    await this.cdp('Runtime.evaluate', { expression: SCRIPT }).catch(() => undefined)
    this.oyente = (_e, metodo, params) => {
      if (metodo === 'Page.screencastFrame') this.fotograma(params as { data: string; sessionId: number; metadata: { timestamp: number } })
      else if (metodo === 'Runtime.bindingCalled' && params.name === BINDING) this.evento(String(params.payload))
    }
    this.wc.debugger.on('message', this.oyente)
    // Sin esto, al cerrar la pestaña la interfaz seguía diciendo «Grabando» y el clip acababa con una imagen congelada.
    this.wc.once('destroyed', () => this.cortar('se cerró la página que se estaba grabando'))
    this.wc.debugger.once('detach', () => this.cortar('el navegador dejó de enviar la imagen'))
    if (this.o.navegadorId === undefined && this.wc.getURL() !== this.o.url) await this.wc.loadURL(this.o.url).catch(() => undefined)
    await this.cdp('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: ancho * p.escala, maxHeight: alto * p.escala, everyNthFrame: 1 })
    return { descripcion: `${p.nombre.split(' (')[0]} · ${ancho}×${alto}` }
  }

  private cortar(motivo: string): void {
    if (this.parando || this.corte) return
    this.corte = { ms: Date.now(), motivo }
    this.alCambio?.()
  }

  problema(): string | undefined {
    return this.corte && `La grabación se cortó: ${this.corte.motivo}. Pulsa «Detener» para conservar lo grabado hasta ese momento.`
  }

  private fotograma(f: { data: string; sessionId: number; metadata: { timestamp: number } }): void {
    void this.cdp('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => undefined)
    const ms = Math.round(f.metadata.timestamp * 1000)
    if (!this.inicio) this.inicio = ms
    const archivo = join(this.dir, `f${String(this.n++).padStart(6, '0')}.jpg`)
    const marco: Marco = { archivo, ms }
    this.marcos.push(marco)
    this.escrituras.push(writeFile(archivo, Buffer.from(f.data, 'base64')).catch(() => void (marco.perdido = true)))
  }

  private evento(carga: string): void {
    let o: { t?: string; x?: number; y?: number; ms?: number }
    try {
      o = JSON.parse(carga) as typeof o
    } catch {
      return
    }
    if (!this.inicio || typeof o.ms !== 'number') return
    const ms = Math.max(0, o.ms - this.inicio)
    const n = (v: unknown): number | undefined => (typeof v === 'number' && v >= 0 && v <= 1 ? v : undefined)
    if (o.t === 'clic' && n(o.x) !== undefined && n(o.y) !== undefined) this.lista.push({ tipo: 'clic', ms, x: n(o.x)!, y: n(o.y)!, fuente: 'manual' })
    else if (o.t === 'sensible-inicio') this.sensibles.abrir(ms)
    else if (o.t === 'sensible-fin') this.sensibles.cerrar(ms, 'campo de contraseña')
  }

  marcar(etiqueta?: string, x?: number, y?: number): void {
    if (!this.inicio) return
    this.lista.push({ tipo: 'marcador', ms: Math.max(0, Date.now() - this.inicio), ...(etiqueta ? { etiqueta: etiqueta.slice(0, 120) } : {}), ...(x !== undefined && y !== undefined ? { x, y } : {}), fuente: 'manual' })
  }

  eventos(): EventoClip[] {
    return this.lista
  }

  private async parar(): Promise<number> {
    this.parando = true
    const fin = this.corte?.ms ?? Date.now()
    if (!this.wc || this.wc.isDestroyed()) return fin
    await this.cdp('Page.stopScreencast').catch(() => undefined)
    if (this.oyente) this.wc.debugger.removeListener('message', this.oyente)
    if (this.scriptId) await this.cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier: this.scriptId }).catch(() => undefined)
    await this.cdp('Runtime.removeBinding', { name: BINDING }).catch(() => undefined)
    await this.cdp('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
    await this.cdp('Emulation.setTouchEmulationEnabled', { enabled: false }).catch(() => undefined)
    if (this.conectadoAqui && this.wc.debugger.isAttached()) this.wc.debugger.detach()
    return fin
  }

  async detener(): Promise<ResultadoGrabacion> {
    const url = this.wc && !this.wc.isDestroyed() ? this.wc.getURL() : this.o.url
    const fin = await this.parar()
    await Promise.all(this.escrituras)
    if (!this.marcos.length) throw new Error('El navegador no envió ningún fotograma (¿la ventana estaba minimizada?).')
    const marcos = this.marcos.filter((m) => !m.perdido)
    if (!marcos.length) throw new Error('No se pudo escribir la grabación en el disco (¿queda espacio?).')
    const perdidos = this.marcos.length - marcos.length
    // El primero que quedó empieza donde empezó la grabación: los toques van contados desde ahí.
    marcos[0] = { ...marcos[0]!, ms: this.inicio }
    const durs = marcos.map((m, i) => ({ ruta: m.archivo, duracionS: Math.max(1 / 120, ((marcos[i + 1]?.ms ?? fin) - m.ms) / 1000) }))
    const lista = join(this.dir, 'fotogramas.txt')
    await writeFile(lista, listaConcat(durs))
    this.sensibles.cerrarTodo(fin - this.inicio, 'campo de contraseña')
    let host = url
    try {
      host = new URL(url).host
    } catch {
      // URL rara: se deja tal cual
    }
    return {
      archivos: [lista],
      listaConcat: lista,
      nombre: `${host} · ${new Date().toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })}`,
      marco: this.preset === 'celular' ? 'celular' : 'navegador',
      rotulo: url,
      eventos: unirEventos(this.lista),
      sensibles: this.sensibles.lista,
      avisos: [
        ...(this.corte ? [`La grabación se cortó a mitad: ${this.corte.motivo}. El clip solo tiene lo grabado hasta entonces.`] : []),
        ...(perdidos ? [`${perdidos} fotogramas no se pudieron escribir en el disco (¿queda espacio?).`] : [])
      ]
    }
  }

  async descartar(): Promise<void> {
    await this.parar()
    await Promise.all(this.escrituras).catch(() => undefined)
  }
}
