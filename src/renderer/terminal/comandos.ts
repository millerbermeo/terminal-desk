import type { IDecoration, IDisposable, IMarker, Terminal } from '@xterm/xterm'
import { carpetaDeOsc7 } from './rutas'

/**
 * Comandos de una terminal a partir de la integración con el shell (`main/integracion-shell.ts`): secuencias OSC 133 (A inicio del
 * prompt, B fin del prompt, C arranca el comando, D;código terminó) y OSC 7 (carpeta actual). Con eso:
 * - cada comando terminado lleva una marca a la izquierda (verde/roja) y en la barra de desplazamiento, y si falló o tardó, una
 *   etiqueta a la derecha con el código y la duración;
 * - `ir(±1)` salta al comando anterior/siguiente; `ultimo()` da el último terminado con su salida;
 * - `alTerminar` avisa de cada comando terminado (para «Explicar con IA» y las notificaciones).
 * Sin integración (otro shell, un programa a pantalla completa) no hace nada.
 */

export interface ComandoTerminado {
  comando: string
  codigo: number
  ms: number
  salida: string
  cwd?: string
}

interface Comando {
  a: IMarker
  b?: { marca: IMarker; x: number }
  c?: IMarker
  t0?: number
  texto?: string
  fin?: ComandoTerminado
  /** Carpeta al terminar (el OSC 7 llega justo después de D): la de su salida, también tras un `cd x && …`. */
  cwdDespues?: string
  decoraciones: IDecoration[]
}

const MAX_COMANDOS = 500
const MAX_SALIDA = 200_000
/** Desde cuánto se muestra la duración de un comando que salió bien. */
export const MS_ETIQUETA = 2000

/** «850 ms», «12,4 s», «3 min 5 s». */
export function duracion(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0).replace('.', ',')} s`
  const min = Math.floor(ms / 60_000)
  return `${min} min ${Math.round((ms % 60_000) / 1000)} s`
}

export class ComandosTerminal {
  private comandos: Comando[] = []
  private actual: Comando | null = null
  private bajas: IDisposable[] = []
  /** Carpeta actual del shell (OSC 7); sin integración, `undefined`. */
  cwd: string | undefined
  /** ¿El shell envía las marcas? Se activa con la primera. */
  integrado = false

  constructor(
    private t: Terminal,
    private alTerminar: (c: ComandoTerminado) => void = () => undefined,
    private alEmpezar: () => void = () => undefined
  ) {
    this.bajas.push(
      t.parser.registerOscHandler(133, (datos) => {
        this.marca(datos)
        return true
      }),
      t.parser.registerOscHandler(7, (datos) => {
        const c = carpetaDeOsc7(datos)
        if (c) this.cwd = c
        return true
      })
    )
  }

  private enPantallaNormal(): boolean {
    return this.t.buffer.active.type === 'normal'
  }

  private marca(datos: string): void {
    if (!this.enPantallaNormal()) return
    this.integrado = true
    const [tipo, ...resto] = datos.split(';')
    if (tipo === 'A') {
      const ultimo = this.comandos.at(-1)
      if (ultimo && ultimo.cwdDespues === undefined) ultimo.cwdDespues = this.cwd
      // Un prompt sin comando (Intro en vacío, Ctrl+C al escribir) no se guarda: sus marcas no hacen falta.
      if (this.actual && !this.actual.c) this.soltarMarcas(this.actual)
      const a = this.t.registerMarker(0)
      if (!a) return
      this.actual = { a, decoraciones: [] }
    } else if (tipo === 'B' && this.actual) {
      const marca = this.t.registerMarker(0)
      if (marca) this.actual.b = { marca, x: this.t.buffer.active.cursorX }
    } else if (tipo === 'C' && this.actual) {
      this.actual.texto = this.textoComando(this.actual)
      this.actual.c = this.t.registerMarker(0)
      this.actual.t0 = performance.now()
      this.alEmpezar()
    } else if (tipo === 'D') {
      const c = this.actual
      // Un D sin C es el primer prompt o un Intro en vacío: no hubo comando.
      if (!c?.c || c.t0 === undefined) return
      const codigo = Number(resto[0] ?? 0) || 0
      const fin: ComandoTerminado = { comando: c.texto ?? '', codigo, ms: performance.now() - c.t0, salida: this.textoSalida(c.c), ...(this.cwd ? { cwd: this.cwd } : {}) }
      c.fin = fin
      this.actual = null
      this.guardar(c)
      this.decorar(c)
      this.alTerminar(fin)
    }
  }

  /** Lo escrito tras el prompt hasta la línea anterior al cursor (al llegar C, el Intro ya bajó el cursor). */
  private textoComando(c: Comando): string {
    if (!c.b || c.b.marca.isDisposed) return ''
    const buf = this.t.buffer.active
    const hasta = buf.baseY + buf.cursorY
    let texto = ''
    for (let y = c.b.marca.line; y < Math.max(hasta, c.b.marca.line + 1); y++) {
      const l = buf.getLine(y)
      if (!l) break
      if (y > c.b.marca.line && !l.isWrapped) texto += '\n'
      texto += l.translateToString(true, y === c.b.marca.line ? c.b.x : 0)
    }
    return texto.trim()
  }

  /** Salida desde la línea de C hasta la del cursor (donde el shell escribe D). */
  private textoSalida(desde: IMarker | undefined): string {
    if (!desde || desde.isDisposed) return ''
    const buf = this.t.buffer.active
    const hasta = buf.baseY + buf.cursorY
    const lineas: string[] = []
    for (let y = desde.line; y < hasta; y++) {
      const l = buf.getLine(y)
      if (!l) break
      const txt = l.translateToString(true)
      if (l.isWrapped && lineas.length) lineas[lineas.length - 1] += txt
      else lineas.push(txt)
    }
    const s = lineas.join('\n').replace(/\s+$/, '')
    return s.length > MAX_SALIDA ? s.slice(-MAX_SALIDA) : s
  }

  private guardar(c: Comando): void {
    this.comandos.push(c)
    while (this.comandos.length > MAX_COMANDOS) this.soltarMarcas(this.comandos.shift()!)
  }

  private soltarMarcas(c: Comando): void {
    c.decoraciones.forEach((d) => d.dispose())
    c.a.dispose()
    c.b?.marca.dispose()
    c.c?.dispose()
  }

  /**
   * Carpeta en la que hay que resolver una ruta escrita en la línea `y` del buffer: la del comando que la escribió al terminar (tras un
   * `cd` posterior, los errores viejos siguen abriendo su archivo); si es del comando en marcha o no se sabe, la actual.
   */
  cwdEnLinea(y: number): string | undefined {
    if (this.actual && !this.actual.a.isDisposed && this.actual.a.line <= y) return this.cwd
    for (let i = this.comandos.length - 1; i >= 0; i--) {
      const c = this.comandos[i]!
      if (!c.a.isDisposed && c.a.line <= y) return c.cwdDespues ?? this.cwd
    }
    return this.cwd
  }


  private decorar(c: Comando): void {
    const fin = c.fin!
    const ok = fin.codigo === 0
    const color = ok ? 'rgba(52, 211, 153, 0.55)' : '#f87171'
    const barra = this.t.registerDecoration({ marker: c.a, x: 0, width: 1, layer: 'bottom', overviewRulerOptions: { color, position: 'left' } })
    barra?.onRender((el) => {
      el.classList.add('terminal-marca', ok ? 'ok' : 'error')
      el.title = this.descripcion(fin)
    })
    if (barra) c.decoraciones.push(barra)
    if (ok && fin.ms < MS_ETIQUETA) return
    const texto = `${ok ? '✓' : `✗ ${fin.codigo}`} · ${duracion(fin.ms)}`
    const etiqueta = this.t.registerDecoration({ marker: c.a, anchor: 'right', x: 0, width: Math.min(texto.length + 2, this.t.cols), layer: 'top' })
    etiqueta?.onRender((el) => {
      el.classList.add('terminal-etiqueta', ok ? 'ok' : 'error')
      el.textContent = texto
    })
    if (etiqueta) c.decoraciones.push(etiqueta)
  }

  private descripcion(fin: ComandoTerminado): string {
    return `${fin.codigo === 0 ? 'Terminó bien' : `Salió con código ${fin.codigo}`} en ${duracion(fin.ms)}`
  }

  private vivos(): Comando[] {
    return this.comandos.filter((c) => !c.a.isDisposed)
  }

  /** Lleva la vista al comando anterior (−1) o siguiente (+1) respecto a lo que se ve arriba. `false` si no hay a dónde ir. */
  ir(sentido: -1 | 1): boolean {
    const buf = this.t.buffer.active
    const arriba = buf.viewportY
    const lineas = [...this.vivos().map((c) => c.a.line), ...(this.actual && !this.actual.a.isDisposed ? [this.actual.a.line] : [])]
    if (!lineas.length) return false
    const destino = sentido < 0 ? Math.max(...lineas.filter((l) => l < arriba), -1) : Math.min(...lineas.filter((l) => l > arriba), Infinity)
    if (destino === -1) return false
    if (destino === Infinity) this.t.scrollToBottom()
    else this.t.scrollToLine(destino)
    return true
  }

  /** Último comando terminado (con su salida), si lo hay. */
  ultimo(): ComandoTerminado | undefined {
    return this.vivos().at(-1)?.fin
  }

  destruir(): void {
    this.bajas.forEach((b) => b.dispose())
    this.comandos.forEach((c) => c.decoraciones.forEach((d) => d.dispose()))
    this.comandos = []
  }
}
