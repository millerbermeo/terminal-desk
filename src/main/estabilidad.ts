import { randomBytes } from 'node:crypto'
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { readdir, readFile, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { identidad, sigueVivo, type ProcesoRegistrado } from './compilaciones/procesos'

/**
 * Motivos por los que se cae la interfaz y recargarla tiene sentido. `killed` también: es lo que da Chromium cuando el sistema mata el
 * proceso por falta de memoria, y sin recargar la ventana se quedaba en blanco. Cerrar una ventana no llega aquí (ya está destruida).
 */
export function motivoRecuperable(reason: string): boolean {
  return reason !== 'clean-exit'
}

/** Evita un bucle de recargas: si la interfaz vuelve a caer enseguida y en bucle, se deja de recargar sola y se avisa. */
export class LimitadorRecargas {
  private marcas = new Map<number, number[]>()

  constructor(
    private readonly max = 3,
    private readonly ventanaMs = 60_000,
    private readonly ahora: () => number = Date.now
  ) {}

  /** ¿Se puede recargar la ventana `id` ahora? Cuenta el intento si sí. */
  permitir(id: number): boolean {
    const t = this.ahora()
    const recientes = (this.marcas.get(id) ?? []).filter((m) => t - m < this.ventanaMs)
    if (recientes.length >= this.max) {
      this.marcas.set(id, recientes)
      return false
    }
    this.marcas.set(id, [...recientes, t])
    return true
  }
}

/** Lo que se necesita de un `WebContents` (así se prueba sin Electron). */
export interface PaginaVigilada {
  id: number
  on(evento: string, fn: (...args: never[]) => void): unknown
  isDestroyed(): boolean
  reload(): void
  forcefullyCrashRenderer(): void
}

export interface OpcionesVigilancia {
  /** ¿Es una ventana de Odesk? Las páginas del navegador integrado también son `WebContents` de tipo «window» y no se vigilan aquí. */
  esInterfaz: (wc: PaginaVigilada) => boolean
  registrar: (e: { level: 'error' | 'warn' | 'info'; kind: string; message: string; context?: Record<string, unknown> }) => void
  /** La ventana sigue colgada: ¿recargarla? */
  preguntarColgada: () => Promise<boolean>
  /** La interfaz se cae una y otra vez y ya no se recarga sola. */
  avisarBucle: () => void
  /** La app se está cerrando: no se recarga nada. */
  saliendo: () => boolean
  recargas?: LimitadorRecargas
  esperaColgadaMs?: number
  esperaRecargaMs?: number
}

/** Vigila las ventanas de la interfaz: se recargan solas si se caen, y se ofrece recargarlas si dejan de responder. */
export class VigilanteInterfaz {
  private readonly recargas: LimitadorRecargas
  /** Ventanas que se están recargando a propósito: su caída es nuestra. */
  private readonly aProposito = new WeakSet<PaginaVigilada>()

  constructor(private readonly o: OpcionesVigilancia) {
    this.recargas = o.recargas ?? new LimitadorRecargas()
  }

  /** `render-process-gone` de la app. */
  caida(wc: PaginaVigilada, d: { reason: string; exitCode: number }): void {
    if (wc.isDestroyed() || !this.o.esInterfaz(wc)) return
    if (this.aProposito.delete(wc)) return this.recargar(wc)
    this.o.registrar({ level: 'error', kind: 'render-process-gone', message: `La interfaz se cerró: ${d.reason}`, context: { reason: d.reason, exitCode: d.exitCode } })
    if (!motivoRecuperable(d.reason) || this.o.saliendo()) return
    if (this.recargas.permitir(wc.id)) this.recargar(wc)
    else this.o.avisarBucle()
  }

  private recargar(wc: PaginaVigilada): void {
    setTimeout(() => !wc.isDestroyed() && !this.o.saliendo() && wc.reload(), this.o.esperaRecargaMs ?? 500)
  }

  /** Engancha los avisos de una ventana recién creada (aún no se sabe si es de la interfaz: se mira al ocurrir cada cosa). */
  vigilar(wc: PaginaVigilada): void {
    let colgada: NodeJS.Timeout | undefined
    let preguntando = false
    wc.on('unresponsive', () => {
      if (!this.o.esInterfaz(wc) || colgada || preguntando) return
      this.o.registrar({ level: 'warn', kind: 'unresponsive', message: 'La ventana dejó de responder' })
      colgada = setTimeout(() => {
        colgada = undefined
        if (wc.isDestroyed() || this.o.saliendo()) return
        preguntando = true
        void this.o
          .preguntarColgada()
          .then((recargar) => {
            this.o.registrar({ level: 'info', kind: 'unresponsive-decision', message: recargar ? 'recargar' : 'esperar' })
            if (recargar) this.recargarColgada(wc)
          })
          .catch(() => undefined)
          .finally(() => (preguntando = false))
      }, this.o.esperaColgadaMs ?? 15_000)
    })
    wc.on('responsive', () => {
      if (!this.o.esInterfaz(wc)) return
      clearTimeout(colgada)
      colgada = undefined
      this.o.registrar({ level: 'info', kind: 'responsive', message: 'La ventana volvió a responder' })
    })
    wc.on('did-fail-load', ((_ev: unknown, codigo: number, descripcion: string, _url: string, principal?: boolean) => {
      // -3: carga cancelada a propósito. La dirección no se anota: en la interfaz siempre es la misma.
      if (codigo === -3 || principal === false || !this.o.esInterfaz(wc)) return
      this.o.registrar({ level: 'error', kind: 'did-fail-load', message: `No se pudo cargar la interfaz: ${descripcion} (${codigo})` })
    }) as (...args: never[]) => void)
  }

  /**
   * Un renderer colgado no atiende `reload()`: se termina su proceso y se carga de nuevo cuando Electron avisa de que cayó (`caida`).
   * Recargar justo después de terminarlo no hace nada (comprobado con Electron 44): la ventana se quedaba en blanco.
   */
  private recargarColgada(wc: PaginaVigilada): void {
    if (wc.isDestroyed()) return
    this.aProposito.add(wc)
    wc.forcefullyCrashRenderer()
  }
}

interface DatosMarca {
  inicio: number
  dueno: ProcesoRegistrado
}

/**
 * Cierre inesperado: cada Odesk abierto deja su propia marca en `<carpeta>/` y la quita al cerrarse bien. Al arrancar, la marca de un
 * proceso que ya no existe es un cierre de golpe. Una sola marca para todos no valía: abrir un segundo Odesk (instalado + `pnpm dev`)
 * anunciaba una caída que no había pasado, y el cierre normal de uno tapaba la caída del otro.
 */
export class MarcaSesion {
  private readonly archivo: string
  private abierta = false

  constructor(
    private readonly carpeta: string,
    private readonly pid = process.pid
  ) {
    this.archivo = join(carpeta, `${pid}-${randomBytes(4).toString('hex')}.json`)
  }

  /** Sesiones que no terminaron bien (cuándo empezó cada una). Se recogen: cada una se anuncia una sola vez. */
  async recogerInesperados(): Promise<{ inicio: number }[]> {
    const salida: { inicio: number }[] = []
    for (const nombre of await readdir(this.carpeta).catch(() => [] as string[])) {
      const ruta = join(this.carpeta, nombre)
      if (!nombre.endsWith('.json') || ruta === this.archivo) continue
      let m: Partial<DatosMarca> | undefined
      try {
        m = JSON.parse(await readFile(ruta, 'utf8')) as Partial<DatosMarca>
      } catch {
        m = undefined // a medias o dañada: se quita sin anunciar nada
      }
      if (m?.dueno && m.dueno.pid !== this.pid && (await vivo(m.dueno))) continue
      // Con dos Odesk arrancando a la vez solo la anuncia el que consigue renombrarla.
      const mia = `${ruta}.${this.pid}.tmp`
      if (!(await rename(ruta, mia).then(() => true, () => false))) continue
      await rm(mia, { force: true }).catch(() => undefined)
      if (typeof m?.inicio === 'number') salida.push({ inicio: m.inicio })
    }
    return salida
  }

  /** Deja la marca de esta sesión. Síncrono en lo que importa: si la app cae un instante después, ya está en el disco. */
  abrir(ahora = Date.now()): void {
    this.abierta = true
    this.escribir({ inicio: ahora, dueno: { pid: this.pid, inicio: '' } })
    void identidad(this.pid).then((yo) => {
      if (yo && this.abierta) this.escribir({ inicio: ahora, dueno: yo })
    }, () => undefined)
  }

  /** Cierre normal (o reinicio a propósito). Síncrono: se llama justo antes de salir. */
  cerrar(): void {
    this.abierta = false
    try {
      rmSync(this.archivo, { force: true })
    } catch {
      // sin disco: como mucho se anunciará un cierre que no lo fue
    }
  }

  private escribir(m: DatosMarca): void {
    try {
      mkdirSync(this.carpeta, { recursive: true })
      // Con un renombrado: otro Odesk que esté arrancando no puede leerla a medias y darla por dañada.
      const tmp = `${this.archivo}.tmp`
      writeFileSync(tmp, JSON.stringify(m), { encoding: 'utf8', mode: 0o600 })
      renameSync(tmp, this.archivo)
    } catch {
      // sin disco: no se podrá detectar, pero la app sigue
    }
  }
}

/** Una marca escrita antes de saber la hora de inicio del proceso solo tiene el PID: basta con que exista. */
async function vivo(p: ProcesoRegistrado): Promise<boolean> {
  if (p.inicio) return sigueVivo(p)
  return (await identidad(p.pid)) !== undefined
}
