import { createWriteStream, type WriteStream } from 'node:fs'
import { mkdir, open } from 'node:fs/promises'
import { dirname } from 'node:path'
import * as pty from 'node-pty'
import { taparValores } from '@shared/compilaciones'
import { redactarSecretos } from '../core/guardrails/secretos'
import { buscarEnPath, prepararComando } from '../plataforma'

/** Lo que se guarda en memoria de cada compilación (como el historial de `GestorTerminales`); el log completo va a disco. */
export const LIMITE_MEMORIA = 512 * 1024

const RETENER_MS = 100

/** Cuántos caracteres del final de `texto` son el comienzo de algún secreto (0 = ninguno). */
export function inicioDeSecreto(texto: string, secretos: readonly string[]): number {
  let max = 0
  for (const s of secretos) {
    for (let n = Math.min(s.length - 1, texto.length); n > max; n--) if (texto[texto.length - n] === s[0] && texto.endsWith(s.slice(0, n))) max = n
  }
  return max
}

export interface PasoPty {
  /** Texto que se muestra antes de lanzarlo («› Instalando dependencias…»). */
  titulo: string
  bin: string
  args: string[]
  cwd: string
  env: NodeJS.ProcessEnv
}

export interface CallbacksTerminal {
  onDatos(datos: string, fin: number): void
}

/**
 * La terminal de una compilación: una pty por paso (eas, npm, gradlew…), todas volcando en el mismo historial y el mismo log. La abre
 * main y la interfaz solo la adjunta, así recargar o cerrar la ventana no la mata. Los programas se lanzan directos (sin shell), con
 * `prepararComando` de `plataforma.ts` (en Windows resuelve los `.cmd`).
 */
export class TerminalCompilacion {
  private trozos: string[] = []
  private largo = 0
  private fin = 0
  private log: WriteStream | undefined
  private actual: pty.IPty | undefined
  private cols = 120
  private rows = 30
  private secretos: string[] = []
  private finLinea = true
  /** Final de la salida que puede ser el principio de un secreto partido en dos trozos: espera un poco al siguiente. */
  private retenido = ''
  private soltar: NodeJS.Timeout | undefined

  constructor(
    private readonly rutaLog: string,
    private readonly cb: CallbacksTerminal
  ) {}

  async abrir(secretos: string[]): Promise<void> {
    this.secretos = secretos.filter((s) => s.length >= 6)
    await mkdir(dirname(this.rutaLog), { recursive: true })
    this.log = createWriteStream(this.rutaLog, { flags: 'a', mode: 0o600 })
  }

  /** Añade secretos que se conocen más tarde (contraseñas del keystore). */
  tapar(valores: string[]): void {
    this.secretos.push(...valores.filter((s) => s.length >= 6))
  }

  get pid(): number | undefined {
    return this.actual?.pid
  }

  get viva(): boolean {
    return !!this.actual
  }

  /** Escribe una línea propia de Odesk (en cian) en la terminal y en el log. */
  linea(texto: string, tono: 'info' | 'ok' | 'error' = 'info'): void {
    this.vaciarRetenido()
    const color = tono === 'ok' ? '32' : tono === 'error' ? '31' : '36'
    this.emitir(`${this.finLinea ? '' : '\r\n'}\x1b[${color}m› ${texto}\x1b[0m\r\n`)
  }

  private recibir(datos: string): void {
    clearTimeout(this.soltar)
    const texto = this.retenido + datos
    const n = inicioDeSecreto(texto, this.secretos)
    this.retenido = n ? texto.slice(-n) : ''
    if (texto.length > n) this.emitir(n ? texto.slice(0, -n) : texto)
    if (n) this.soltar = setTimeout(() => this.vaciarRetenido(), RETENER_MS)
  }

  private vaciarRetenido(): void {
    clearTimeout(this.soltar)
    const t = this.retenido
    this.retenido = ''
    if (t) this.emitir(t)
  }

  private emitir(bruto: string): void {
    // Los valores secretos conocidos (variables KEY/SECRET/TOKEN/PASSWORD, contraseñas del keystore) y, además, las credenciales con
    // forma conocida que redactan las trazas (tokens de GitHub, claves de AWS, JWT, URLs con usuario:contraseña…).
    const datos = redactarSecretos(taparValores(bruto, this.secretos))
    if (datos) this.finLinea = datos.endsWith('\n')
    this.trozos.push(datos)
    this.largo += datos.length
    this.fin += datos.length
    while (this.largo > LIMITE_MEMORIA && this.trozos.length > 1) this.largo -= this.trozos.shift()!.length
    this.log?.write(datos)
    this.cb.onDatos(datos, this.fin)
  }

  /** Lanza un paso y espera a que termine. Devuelve el código de salida. */
  correr(paso: PasoPty): Promise<number> {
    if (this.actual) return Promise.reject(new Error('Ya hay un paso en marcha en esta compilación.'))
    this.linea(paso.titulo)
    // Ruta absoluta con el PATH de la compilación (el del shell de login): la pty no hereda el de la app.
    const bin = process.platform === 'win32' || /[\\/]/.test(paso.bin) ? paso.bin : (buscarEnPath(paso.bin, paso.env) ?? paso.bin)
    const c = prepararComando(bin, paso.args, paso.env)
    return new Promise<number>((resolver, rechazar) => {
      let proc: pty.IPty
      try {
        proc = pty.spawn(c.archivo, c.args, {
          name: 'xterm-256color',
          cols: this.cols,
          rows: this.rows,
          cwd: paso.cwd,
          env: { ...paso.env, ...c.env, TERM: 'xterm-256color', COLORTERM: 'truecolor', FORCE_COLOR: '1' } as Record<string, string>
        })
      } catch (err) {
        rechazar(new Error(`No se pudo lanzar ${paso.bin}: ${(err as Error).message}`))
        return
      }
      this.actual = proc
      proc.onData((d) => this.recibir(d))
      proc.onExit(({ exitCode }) => {
        this.vaciarRetenido()
        if (this.actual === proc) this.actual = undefined
        resolver(exitCode)
      })
    })
  }

  escribir(datos: string): void {
    this.actual?.write(datos)
  }

  redimensionar(cols: number, rows: number): void {
    if (cols < 2 || rows < 1) return
    this.cols = Math.min(cols, 500)
    this.rows = Math.min(rows, 300)
    try {
      this.actual?.resize(this.cols, this.rows)
    } catch {
      // ya terminó
    }
  }

  historial(): { texto: string; fin: number } {
    return { texto: this.trozos.join(''), fin: this.fin }
  }

  /** Cierra el log (esperando a que se escriba todo). La pty ya terminó o la mató `matarArbol`. */
  cerrar(): Promise<void> {
    const log = this.log
    this.log = undefined
    return new Promise((r) => (log ? log.end(r) : r()))
  }
}

/** Últimos `max` bytes del log en disco (para adjuntar una compilación que ya no está en memoria). */
export async function finalDelArchivo(ruta: string, max = LIMITE_MEMORIA): Promise<string> {
  const f = await open(ruta, 'r').catch(() => undefined)
  if (!f) return ''
  try {
    const { size } = await f.stat()
    const largo = Math.min(size, max)
    const buf = Buffer.alloc(largo)
    await f.read(buf, 0, largo, size - largo)
    return buf.toString('utf8')
  } finally {
    await f.close()
  }
}
