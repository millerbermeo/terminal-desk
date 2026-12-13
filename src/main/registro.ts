import { randomBytes } from 'node:crypto'
import { appendFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { identidad, sigueVivo, type ProcesoRegistrado } from './compilaciones/procesos'
import { claveDeDuplicado, contextoSeguro, MAX_MENSAJE, MAX_STACK, sanear, type EntradaRegistro } from '@shared/registro'

const MAX_ARCHIVO = 2 * 1024 * 1024 // al pasar de 2 MB se rota a `.1` (solo se guarda uno)
const MAX_PENDIENTES = 200
const LOTE = 50
const VENTANA_DUPLICADOS_MS = 10_000
const MAX_REPETIDOS = 3 // el mismo error más de 3 veces en la ventana se cuenta, no se repite

export interface OpcionesRegistro {
  /** Archivo de texto donde se anota todo (con rotación). */
  archivo: string
  /**
   * Cola de lo aún no subido: sobrevive a un cierre de la app. Un archivo por cada Odesk abierto (con uno solo para todos se pisaban y
   * subían dos veces lo mismo); al arrancar se adoptan los de los que ya no existen, y el `<carpeta>.json` de versiones anteriores.
   */
  carpetaPendientes: string
  /** Envía un lote a la cuenta; debe lanzar si no se pudo (sin sesión, sin red…). */
  subir: (entradas: EntradaRegistro[]) => Promise<void>
  /** ¿El servidor rechazó el contenido (no es cuestión de reintentar)? Ese suceso se descarta para que no frene a los demás. */
  rechazado?: (err: unknown) => boolean
  version: string
  plataforma: string
  /** Carpeta personal (para quitarla de rutas y mensajes). */
  casa?: string
  /** Contexto común a todos los registros (versión de Electron, memoria…). */
  contexto?: () => Record<string, unknown>
  ahora?: () => number
  /** Cada cuánto se reintenta subir (ms). */
  cadaMs?: number
  /** Espera tras un error antes de subirlo (ms): agrupa ráfagas. */
  esperaErrorMs?: number
}

/**
 * Registro técnico del escritorio: escribe cada suceso en un archivo local (rotado) y lo sube por lotes a la cuenta para poder analizarlo.
 * Nunca lanza ni bloquea la app: si no hay sesión o red, se queda en cola (acotada) y se reintenta.
 */
export class Registro {
  private cola: EntradaRegistro[] = []
  private ultimos = new Map<string, { desde: number; n: number; sinContar: number; ultima: EntradaRegistro }>()
  private temporizador?: NodeJS.Timeout
  private subiendo = false
  private pausado = false
  private porGuardar = false
  private escritura: Promise<void> = Promise.resolve()
  private readonly archivoCola: string
  private dueno?: Promise<ProcesoRegistrado | undefined>
  private readonly ahora: () => number

  constructor(private readonly o: OpcionesRegistro) {
    this.ahora = o.ahora ?? Date.now
    this.archivoCola = join(o.carpetaPendientes, `${process.pid}-${randomBytes(4).toString('hex')}.json`)
  }

  /** Recupera lo que otras veces quedó sin subir (por si la app se cerró antes) y arranca el reintento periódico. */
  async iniciar(): Promise<void> {
    this.dueno ??= identidad().catch(() => undefined)
    const adoptadas: string[] = []
    const previas = await this.adoptar(adoptadas).catch(() => [] as EntradaRegistro[])
    if (previas.length) {
      // Lo anotado mientras se leía va detrás: es más reciente.
      this.cola = [...previas, ...this.cola].slice(-MAX_PENDIENTES)
      this.guardarCola()
      await this.escritura
    }
    for (const ruta of adoptadas) await rm(ruta, { force: true }).catch(() => undefined) // ya están en la cola propia
    this.temporizador = setInterval(() => void this.vaciar(), this.o.cadaMs ?? 60_000)
    this.temporizador.unref?.()
    if (this.cola.length) void this.vaciar()
  }

  /** Colas de Odesk que ya no están abiertos, de la más antigua a la más reciente. */
  private async adoptar(adoptadas: string[]): Promise<EntradaRegistro[]> {
    const carpeta = this.o.carpetaPendientes
    const rutas = (await readdir(carpeta).catch(() => [] as string[])).filter((n) => n.endsWith('.json')).map((n) => join(carpeta, n))
    const salida: EntradaRegistro[] = []
    await mkdir(carpeta, { recursive: true })
    for (const ruta of [`${carpeta}.json`, ...rutas]) {
      if (ruta === this.archivoCola) continue
      const leida = await leerCola(ruta)
      if (leida?.dueno && leida.dueno.pid !== process.pid && (await sigueVivo(leida.dueno))) continue
      // Con dos Odesk arrancando a la vez solo la adopta el que consigue renombrarla.
      const mia = this.archivoCola.replace(/\.json$/, `.${adoptadas.length}.json`)
      if (!(await rename(ruta, mia).then(() => true, () => false))) continue
      salida.push(...((await leerCola(mia))?.entradas ?? []))
      adoptadas.push(mia)
    }
    return salida.sort((a, b) => a.at - b.at)
  }

  detener(): void {
    if (this.temporizador) clearInterval(this.temporizador)
  }

  /**
   * Deja de escribir y de subir, y espera a lo que estuviera a medias: se van a mover los datos de la cuenta. Sin esto, lo pendiente de una
   * cuenta se escribía en la carpeta de la otra y se subía con su sesión. Lo que se anote entretanto se queda en memoria.
   */
  async pausar(): Promise<void> {
    this.pausado = true
    await this.escritura
  }

  reanudar(): void {
    this.pausado = false
    if (this.cola.length) this.guardarCola()
  }

  /** Anota un suceso. Devuelve enseguida; el resto ocurre en segundo plano. */
  registrar(e: { level: EntradaRegistro['level']; source: string; kind: string; message: unknown; stack?: unknown; context?: Record<string, unknown> }): void {
    try {
      const t = this.ahora()
      const entrada: EntradaRegistro = {
        level: e.level,
        source: sanear(e.source, 32),
        kind: sanear(e.kind, 64),
        message: sanear(e.message, MAX_MENSAJE, this.o.casa),
        ...(e.stack ? { stack: sanear(e.stack, MAX_STACK, this.o.casa) } : {}),
        context: contextoSeguro({ ...this.o.contexto?.(), ...e.context }, this.o.casa),
        at: t
      }
      const clave = claveDeDuplicado(entrada)
      const previo = this.ultimos.get(clave)
      if (previo && t - previo.desde < VENTANA_DUPLICADOS_MS) {
        previo.n++
        if (previo.n > MAX_REPETIDOS) {
          this.contarRepetido(previo)
          return // ráfaga: se cuenta, no se repite
        }
        previo.ultima = entrada
      } else {
        if (previo?.sinContar) entrada.context = { ...entrada.context, repetidosAntes: previo.sinContar }
        if (this.ultimos.size >= 200) this.ultimos.clear()
        this.ultimos.set(clave, { desde: t, n: 1, sinContar: 0, ultima: entrada })
      }
      this.anotarEnArchivo(entrada)
      this.cola.push(entrada)
      if (this.cola.length > MAX_PENDIENTES) this.cola.splice(0, this.cola.length - MAX_PENDIENTES)
      this.guardarCola()
      this.programar(e.level === 'error' ? (this.o.esperaErrorMs ?? 5000) : (this.o.cadaMs ?? 60_000))
    } catch {
      // el registro nunca debe romper la app
    }
  }

  /** Cuántas veces más pasó: en el último suceso igual si aún no se subió; si ya se subió, lo lleva el siguiente. */
  private contarRepetido(previo: { sinContar: number; ultima: EntradaRegistro }): void {
    const { ultima } = previo
    if (this.cola.includes(ultima) && !this.enviando.has(ultima)) ultima.context = { ...ultima.context, repetidos: Number(ultima.context?.repetidos ?? 0) + 1 }
    else previo.sinContar++
  }

  private programar(ms: number): void {
    const t = setTimeout(() => void this.vaciar(), ms)
    t.unref?.()
  }

  private anotarEnArchivo(e: EntradaRegistro): void {
    const linea = `${new Date(e.at).toISOString()} ${e.level.toUpperCase()} [${e.source}/${e.kind}] ${e.message.replace(/\n/g, ' ⏎ ')}${e.stack ? `\n${e.stack}` : ''}\n`
    this.escritura = this.escritura.then(async () => {
      if (this.pausado) return
      try {
        await mkdir(dirname(this.o.archivo), { recursive: true })
        const tam = await stat(this.o.archivo).then((s) => s.size, () => 0)
        if (tam > MAX_ARCHIVO) {
          await rm(`${this.o.archivo}.1`, { force: true })
          await rename(this.o.archivo, `${this.o.archivo}.1`)
        }
        await appendFile(this.o.archivo, linea, { encoding: 'utf8', mode: 0o600 })
      } catch {
        // sin disco: queda la cola en memoria
      }
    })
  }

  /** Escribe la cola tal como esté cuando le toque: una ráfaga no encola una copia entera por cada suceso. */
  private guardarCola(): void {
    if (this.porGuardar) return
    this.porGuardar = true
    this.escritura = this.escritura.then(async () => {
      this.porGuardar = false
      if (this.pausado) return
      try {
        if (this.cola.length === 0) return await rm(this.archivoCola, { force: true })
        const dueno = await (this.dueno ??= identidad().catch(() => undefined))
        const tmp = `${this.archivoCola}.tmp`
        await mkdir(this.o.carpetaPendientes, { recursive: true })
        await writeFile(tmp, JSON.stringify({ ...(dueno ? { dueno } : {}), entradas: this.cola }), { encoding: 'utf8', mode: 0o600 })
        await rename(tmp, this.archivoCola)
      } catch {
        // idem
      }
    })
  }

  private enviando = new Set<EntradaRegistro>()

  /** Sube lo pendiente por lotes; lo que falle se queda para el próximo intento. */
  async vaciar(): Promise<void> {
    if (this.subiendo || this.pausado || this.cola.length === 0) return
    this.subiendo = true
    try {
      while (this.cola.length > 0 && !this.pausado) await this.subirLote(this.cola.slice(0, LOTE))
    } catch {
      // sin sesión o sin red: se reintenta en el próximo ciclo
    } finally {
      this.subiendo = false
    }
  }

  /**
   * Sube un lote y lo quita de la cola (por identidad: mientras se sube, la cola pudo recortarse por delante). Si el servidor lo rechaza
   * por su contenido, se parte hasta dar con el suceso malo y se descarta solo ese: antes uno solo dejaba todo lo demás sin subir.
   */
  private async subirLote(lote: EntradaRegistro[]): Promise<void> {
    this.enviando = new Set(lote)
    try {
      await this.o.subir(lote)
    } catch (err) {
      if (!this.o.rechazado?.(err)) throw err
      if (lote.length > 1) {
        const mitad = Math.ceil(lote.length / 2)
        await this.subirLote(lote.slice(0, mitad))
        return await this.subirLote(lote.slice(mitad))
      }
    } finally {
      this.enviando.clear()
    }
    const hechas = new Set(lote)
    this.cola = this.cola.filter((e) => !hechas.has(e))
    this.guardarCola()
  }

  /** Para pruebas y diagnóstico. */
  pendientes(): number {
    return this.cola.length
  }

  /** Espera a que se terminen de escribir los archivos. */
  async asentar(): Promise<void> {
    await this.escritura
  }
}

/** Cola guardada: `{dueno, entradas}`, o la lista sola de versiones anteriores. */
async function leerCola(ruta: string): Promise<{ dueno?: ProcesoRegistrado; entradas: EntradaRegistro[] } | undefined> {
  try {
    const d = JSON.parse(await readFile(ruta, 'utf8')) as EntradaRegistro[] | { dueno?: ProcesoRegistrado; entradas?: EntradaRegistro[] }
    const lista = Array.isArray(d) ? d : d.entradas
    const entradas = (Array.isArray(lista) ? lista : []).filter((e) => e && typeof e.message === 'string' && typeof e.at === 'number')
    // Lo guardado por una versión anterior pudo quedar un poco por encima de lo que admite el servidor.
    for (const e of entradas) {
      e.message = sanear(e.message, MAX_MENSAJE)
      if (e.stack) e.stack = sanear(e.stack, MAX_STACK)
    }
    return { ...(!Array.isArray(d) && d.dueno ? { dueno: d.dueno } : {}), entradas }
  } catch {
    return undefined
  }
}
