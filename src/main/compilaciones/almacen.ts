import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  AJUSTES_POR_DEFECTO,
  ID_ENTORNO,
  MEMORIA_JVM,
  type AjustesCompilaciones,
  type Compilacion,
  type ConfigCompilacion,
  type Entorno
} from '@shared/compilaciones'

/** Cifrado de los secretos (contraseñas de keystore) con el llavero del sistema (`safeStorage`, como el resto de Odesk). */
export interface CifradorSecretos {
  disponible(): boolean
  cifrar(texto: string): string
  descifrar(cifrado: string): string
}

export interface KeystoreGuardado {
  id: string
  nombre: string
  ruta: string
  alias: string
  /** Cifradas con `safeStorage`; nunca en claro en disco. */
  claveAlmacen?: string
  claveLlave?: string
}

interface DatosProyecto {
  /** App elegida la última vez (monorepos). */
  app?: string
  /** Última configuración por app. */
  ultima?: Record<string, ConfigCompilacion>
  /** Entornos propios por app (los de serie se completan en `entornosDe`). */
  entornos?: Record<string, Entorno[]>
}

const MAX_HISTORIAL = 500

/**
 * Configuración, historial, preferencias por proyecto y keystores del módulo, en `~/.odesk-agent/compilaciones/` (personal de la
 * cuenta; pesa poco). Los artefactos y las carpetas de trabajo NO van aquí: `cambiarPerfil` movería gigas al cambiar de cuenta.
 * Escrituras en cola (`enCola`) y atómicas (archivo temporal + rename).
 */
export class AlmacenCompilaciones {
  private cola: Promise<unknown> = Promise.resolve()
  private historialCache: { version: string; lista: Compilacion[] } | undefined

  constructor(
    private readonly dir: string,
    private readonly porDefecto: { carpetaArtefactos: string; carpetaTrabajo: string },
    private readonly cifrador?: CifradorSecretos
  ) {}

  private enCola<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.cola.then(fn, fn)
    this.cola = p.catch(() => undefined)
    return p
  }

  /**
   * Lo guardado, o `defecto` si aún no hay nada. Un archivo dañado se aparta (`<nombre>.danado-<fecha>`) en vez de pisarlo al guardar, y
   * si no se puede leer por otra causa se lanza: darlo por vacío borraba los keystores con sus contraseñas en el siguiente guardado.
   */
  private async leer<T>(nombre: string, defecto: T): Promise<T> {
    const ruta = join(this.dir, nombre)
    let texto: string
    try {
      texto = await readFile(ruta, 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return defecto
      throw err
    }
    try {
      return JSON.parse(texto) as T
    } catch {
      await rename(ruta, `${ruta}.danado-${Date.now()}`).catch(() => undefined)
      return defecto
    }
  }

  private async escribir(nombre: string, datos: unknown): Promise<void> {
    await mkdir(this.dir, { recursive: true })
    const tmp = join(this.dir, `.${nombre}.${randomUUID().slice(0, 8)}.tmp`)
    await writeFile(tmp, JSON.stringify(datos, null, 1), { mode: 0o600 })
    await rename(tmp, join(this.dir, nombre))
  }

  // ── Ajustes ──

  async ajustes(): Promise<AjustesCompilaciones> {
    const g = await this.leer<Partial<AjustesCompilaciones>>('ajustes.json', {})
    return normalizarAjustes(g, this.porDefecto)
  }

  guardarAjustes(cambios: Partial<AjustesCompilaciones>): Promise<AjustesCompilaciones> {
    return this.enCola(async () => {
      const actual = await this.ajustes()
      const nuevo = normalizarAjustes({ ...actual, ...cambios, gradle: { ...actual.gradle, ...(cambios.gradle ?? {}) }, rutas: { ...actual.rutas, ...(cambios.rutas ?? {}) } }, this.porDefecto)
      await this.escribir('ajustes.json', nuevo)
      return nuevo
    })
  }

  // ── Historial ──

  /** Se vuelve a leer si cambió en disco: otro Odesk abierto escribe en el mismo archivo. */
  async historial(): Promise<Compilacion[]> {
    const s = await stat(join(this.dir, 'historial.json'), { bigint: true }).catch(() => undefined)
    const version = s ? `${s.ino}:${s.mtimeNs}` : ''
    if (this.historialCache?.version !== version) this.historialCache = { version, lista: (await this.leer<Compilacion[]>('historial.json', [])).filter((c) => c && typeof c.id === 'string') }
    return this.historialCache.lista
  }

  /** Inserta o reemplaza (por id) y recorta a las 500 más recientes. */
  guardarCompilacion(c: Compilacion): Promise<void> {
    return this.enCola(async () => {
      const lista = [...(await this.historial())]
      const i = lista.findIndex((x) => x.id === c.id)
      const limpia: Compilacion = { ...c }
      delete limpia.ptyViva
      if (i >= 0) lista[i] = limpia
      else lista.unshift(limpia)
      await this.escribir('historial.json', lista.sort((a, b) => b.creada - a.creada).slice(0, MAX_HISTORIAL))
    })
  }

  quitarCompilaciones(ids: readonly string[]): Promise<void> {
    return this.enCola(async () => {
      await this.escribir('historial.json', (await this.historial()).filter((c) => !ids.includes(c.id)))
    })
  }

  // ── Por proyecto ──

  private async proyectos(): Promise<Record<string, DatosProyecto>> {
    return this.leer<Record<string, DatosProyecto>>('proyectos.json', {})
  }

  async datosProyecto(proyectoId: string): Promise<DatosProyecto> {
    return (await this.proyectos())[proyectoId] ?? {}
  }

  private cambiarProyecto(proyectoId: string, fn: (d: DatosProyecto) => DatosProyecto): Promise<DatosProyecto> {
    return this.enCola(async () => {
      const todo = await this.proyectos()
      todo[proyectoId] = fn(todo[proyectoId] ?? {})
      await this.escribir('proyectos.json', todo)
      return todo[proyectoId]!
    })
  }

  recordarUltima(c: ConfigCompilacion): Promise<DatosProyecto> {
    return this.cambiarProyecto(c.proyectoId, (d) => ({ ...d, app: c.app, ultima: { ...(d.ultima ?? {}), [c.app]: c } }))
  }

  recordarApp(proyectoId: string, app: string): Promise<DatosProyecto> {
    return this.cambiarProyecto(proyectoId, (d) => ({ ...d, app }))
  }

  async entornosPropios(proyectoId: string, app: string): Promise<Entorno[]> {
    return (await this.datosProyecto(proyectoId)).entornos?.[app] ?? []
  }

  guardarEntorno(proyectoId: string, app: string, e: Entorno): Promise<Entorno[]> {
    if (!ID_ENTORNO.test(e.id)) return Promise.reject(new Error('El id del entorno solo admite minúsculas, números, - y _ (p. ej. staging).'))
    const nombre = String(e.nombre ?? '').trim().slice(0, 40) || e.id
    const limpio: Entorno = { id: e.id, nombre, ...(e.perfilBase ? { perfilBase: String(e.perfilBase).slice(0, 64) } : {}) }
    return this.cambiarProyecto(proyectoId, (d) => {
      const lista = (d.entornos?.[app] ?? []).filter((x) => x.id !== e.id)
      return { ...d, entornos: { ...(d.entornos ?? {}), [app]: [...lista, limpio] } }
    }).then((d) => d.entornos?.[app] ?? [])
  }

  eliminarEntorno(proyectoId: string, app: string, id: string): Promise<Entorno[]> {
    return this.cambiarProyecto(proyectoId, (d) => ({ ...d, entornos: { ...(d.entornos ?? {}), [app]: (d.entornos?.[app] ?? []).filter((x) => x.id !== id) } })).then((d) => d.entornos?.[app] ?? [])
  }

  // ── Keystores ──

  async keystores(): Promise<KeystoreGuardado[]> {
    return (await this.leer<KeystoreGuardado[]>('keystores.json', [])).filter((k) => k && typeof k.id === 'string')
  }

  guardarKeystore(k: { id?: string; nombre: string; ruta: string; alias: string; claveAlmacen?: string; claveLlave?: string }): Promise<KeystoreGuardado[]> {
    return this.enCola(async () => {
      if ((k.claveAlmacen || k.claveLlave) && !this.cifrador?.disponible())
        throw new Error('Este equipo no tiene un llavero seguro (gnome-keyring, kwallet, llavero de macOS o Windows): no puedo guardar contraseñas cifradas.')
      const lista = await this.keystores()
      const previo = lista.find((x) => x.id === k.id)
      const nuevo: KeystoreGuardado = {
        id: previo?.id ?? randomUUID(),
        nombre: k.nombre.trim().slice(0, 60) || 'Keystore',
        ruta: k.ruta,
        alias: k.alias.trim().slice(0, 120),
        ...(k.claveAlmacen ? { claveAlmacen: this.cifrador!.cifrar(k.claveAlmacen) } : previo?.claveAlmacen ? { claveAlmacen: previo.claveAlmacen } : {}),
        ...(k.claveLlave ? { claveLlave: this.cifrador!.cifrar(k.claveLlave) } : previo?.claveLlave ? { claveLlave: previo.claveLlave } : {})
      }
      const salida = [...lista.filter((x) => x.id !== nuevo.id), nuevo]
      await this.escribir('keystores.json', salida)
      return salida
    })
  }

  eliminarKeystore(id: string): Promise<KeystoreGuardado[]> {
    return this.enCola(async () => {
      const salida = (await this.keystores()).filter((k) => k.id !== id)
      await this.escribir('keystores.json', salida)
      return salida
    })
  }

  /** Contraseñas en claro, solo para pasarlas a Gradle por variables de entorno. */
  async clavesKeystore(id: string): Promise<{ keystore: KeystoreGuardado; almacen: string; llave: string } | undefined> {
    const k = (await this.keystores()).find((x) => x.id === id)
    if (!k) return undefined
    const des = (c?: string): string => (c && this.cifrador?.disponible() ? this.cifrador.descifrar(c) : '')
    const almacen = des(k.claveAlmacen)
    return { keystore: k, almacen, llave: des(k.claveLlave) || almacen }
  }
}

const entero = (v: unknown, min: number, max: number, defecto: number): number => {
  const n = Math.trunc(Number(v))
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : defecto
}

export function normalizarAjustes(g: Partial<AjustesCompilaciones>, porDefecto: { carpetaArtefactos: string; carpetaTrabajo: string }): AjustesCompilaciones {
  const d = AJUSTES_POR_DEFECTO
  const gradle = (g.gradle ?? {}) as Partial<AjustesCompilaciones['gradle']>
  const ruta = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 1024) : undefined)
  const rutas = g.rutas ?? {}
  return {
    carpetaArtefactos: ruta(g.carpetaArtefactos) ?? porDefecto.carpetaArtefactos,
    carpetaTrabajo: ruta(g.carpetaTrabajo) ?? porDefecto.carpetaTrabajo,
    retencionPorGrupo: entero(g.retencionPorGrupo, 1, 100, d.retencionPorGrupo),
    retencionTotalGb: entero(g.retencionTotalGb, 1, 4096, d.retencionTotalGb),
    retencionModo: g.retencionModo === 'borrar' ? 'borrar' : 'papelera',
    discoMinimoGb: entero(g.discoMinimoGb, 1, 2048, d.discoMinimoGb),
    ramMinimaGb: entero(g.ramMinimaGb, 1, 512, d.ramMinimaGb),
    avisoDiscoGb: entero(g.avisoDiscoGb, 1, 4096, d.avisoDiscoGb),
    paralelas: entero(g.paralelas, 1, 4, d.paralelas),
    gradle: {
      xmx: typeof gradle.xmx === 'string' && MEMORIA_JVM.test(gradle.xmx) ? gradle.xmx : d.gradle.xmx,
      metaspace: typeof gradle.metaspace === 'string' && MEMORIA_JVM.test(gradle.metaspace) ? gradle.metaspace : d.gradle.metaspace,
      workers: gradle.workers === null || gradle.workers === undefined ? null : entero(gradle.workers, 1, 64, 2),
      daemon: gradle.daemon === true
    },
    rutas: Object.fromEntries((['node', 'eas', 'java', 'androidSdk'] as const).flatMap((k) => (ruta(rutas[k]) ? [[k, ruta(rutas[k])!]] : []))),
    limpiezaProgramada: g.limpiezaProgramada === 'diaria' || g.limpiezaProgramada === 'semanal' ? g.limpiezaProgramada : 'nunca',
    ...(typeof g.ultimaLimpieza === 'number' ? { ultimaLimpieza: g.ultimaLimpieza } : {}),
    descargaMovilMaxMb: entero(g.descargaMovilMaxMb, 1, 2048, d.descargaMovilMaxMb)
  }
}
