import { existsSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { extname, join } from 'node:path'
import { AJUSTES_VIDEOS_POR_DEFECTO, TEMAS_INCLUIDOS, type AjustesVideos, type Tema, type Video } from '@shared/videos'
import { identidad, sigueVivo, type ProcesoRegistrado } from '../compilaciones/procesos'

/**
 * Dónde vive cada cosa (decidido con el usuario):
 * - metadatos (videos con su guion y clips, temas, ajustes) en `~/.odesk-agent/videos/` (personal de la cuenta, pesa poco);
 * - clips y caché en la caché del sistema (`~/.cache/odesk-videos`): `cambiarPerfil` no mueve gigas al cambiar de cuenta;
 * - exportaciones en `~/Vídeos/Odesk Code` o la carpeta de Ajustes.
 * Nunca dentro del repositorio del proyecto.
 */
export interface CarpetasVideos {
  datos: string
  cache: string
  exportacionPorDefecto: string
}

export function carpetasVideos(dirDatos: string, videosSistema: string, casa = homedir()): CarpetasVideos {
  const cache =
    process.platform === 'win32'
      ? join(process.env.LOCALAPPDATA ?? join(casa, 'AppData', 'Local'), 'odesk-videos')
      : process.platform === 'darwin'
        ? join(casa, 'Library', 'Caches', 'odesk-videos')
        : join(process.env.XDG_CACHE_HOME?.startsWith('/') ? process.env.XDG_CACHE_HOME : join(casa, '.cache'), 'odesk-videos')
  return { datos: join(dirDatos, 'videos'), cache, exportacionPorDefecto: join(videosSistema, 'Odesk Code') }
}

const ID = /^[A-Za-z0-9_-]{1,64}$/
export const idValido = (id: string): boolean => ID.test(id)

let escrituras = 0
export async function escribirJson(ruta: string, valor: unknown): Promise<void> {
  const tmp = `${ruta}.${process.pid}.${Date.now()}.${++escrituras}.tmp`
  await writeFile(tmp, JSON.stringify(valor, null, 1))
  await rename(tmp, ruta)
}

/**
 * Lo guardado, o `defecto` si aún no hay nada. Un archivo dañado se aparta (`.danado-<fecha>`) en vez de darlo por vacío: el siguiente
 * guardado borraba los temas propios y los ajustes.
 */
export async function leerJson<T>(ruta: string, defecto: T): Promise<T> {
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

const DUENO = 'dueno.json'
/** Una carpeta de trabajo sin dueño apuntado (de una versión anterior, o de otro Odesk que la acaba de crear) se respeta este tiempo. */
const SIN_DUENO_MS = 24 * 3600_000

export class AlmacenVideos {
  private cola: Promise<unknown> = Promise.resolve()
  private readonly propia = `p${process.pid}-${Date.now().toString(36)}-${(++escrituras).toString(36)}`
  private marcada?: Promise<void>

  constructor(readonly c: CarpetasVideos) {}

  /** Escrituras en serie (dos operaciones no se pisan el mismo JSON). */
  enCola<T>(f: () => Promise<T>): Promise<T> {
    const r = this.cola.then(f, f)
    this.cola = r.catch(() => undefined)
    return r
  }

  private get dirVideos(): string {
    return join(this.c.datos, 'videos')
  }
  /** Carpeta de los clips de un video (originales y normalizados). */
  dirClips(videoId: string): string {
    if (!idValido(videoId)) throw new Error('Id de video no válido.')
    return join(this.c.cache, 'clips', videoId)
  }
  get dirCache(): string {
    return join(this.c.cache, 'cache')
  }
  /**
   * Lo temporal de ESTE Odesk (capas, montajes, grabaciones sin guardar). Cada proceso tiene la suya: con dos abiertos (instalado +
   * `pnpm dev`), arrancar el segundo borraba lo que estaba usando el primero.
   */
  get dirTrabajo(): string {
    return join(this.c.cache, 'trabajo', this.propia)
  }

  /** Crea la carpeta de trabajo con su dueño apuntado (para que otro Odesk no la dé por abandonada). */
  prepararTrabajo(): Promise<void> {
    return (this.marcada ??= (async () => {
      await mkdir(this.dirTrabajo, { recursive: true })
      await this.adoptarTrabajo(this.dirTrabajo)
    })())
  }

  /** Pasa a ser de este proceso: dos Odesk que arrancan a la vez no recuperan la misma. */
  async adoptarTrabajo(dir: string): Promise<void> {
    const yo = await identidad()
    if (yo) await escribirJson(join(dir, DUENO), yo)
  }

  /** Carpetas de trabajo de Odesk que ya no están abiertos. */
  async trabajosAbandonados(): Promise<string[]> {
    const raiz = join(this.c.cache, 'trabajo')
    const salida: string[] = []
    for (const n of await readdir(raiz).catch(() => [] as string[])) {
      const dir = join(raiz, n)
      if (dir === this.dirTrabajo) continue
      const dueno = await readFile(join(dir, DUENO), 'utf8')
        .then((t) => JSON.parse(t) as ProcesoRegistrado)
        .catch(() => undefined)
      if (dueno) {
        if (!(await sigueVivo(dueno))) salida.push(dir)
        continue
      }
      const s = await stat(dir).catch(() => undefined)
      if (s && Date.now() - s.mtimeMs > SIN_DUENO_MS) salida.push(dir)
    }
    return salida
  }
  get dirModelos(): string {
    return join(this.c.cache, 'modelos')
  }

  async listar(): Promise<Video[]> {
    if (!existsSync(this.dirVideos)) return []
    const salida: Video[] = []
    for (const f of await readdir(this.dirVideos)) {
      if (!f.endsWith('.json')) continue
      try {
        salida.push(JSON.parse(await readFile(join(this.dirVideos, f), 'utf8')) as Video)
      } catch {
        // Un JSON roto no impide ver los demás.
      }
    }
    return salida.sort((a, b) => b.actualizado - a.actualizado)
  }

  async obtener(id: string): Promise<Video> {
    if (!idValido(id)) throw new Error('Id de video no válido.')
    let texto: string
    try {
      texto = await readFile(join(this.dirVideos, `${id}.json`), 'utf8')
    } catch {
      throw new Error('Ese video ya no existe.')
    }
    try {
      return JSON.parse(texto) as Video
    } catch {
      throw new Error(`El archivo de ese video está dañado (${join(this.dirVideos, `${id}.json`)}).`)
    }
  }

  guardar(v: Video): Promise<Video> {
    return this.enCola(async () => {
      await mkdir(this.dirVideos, { recursive: true })
      await escribirJson(join(this.dirVideos, `${v.id}.json`), v)
      return v
    })
  }

  /** Cambia un video leyéndolo dentro de la cola (sin perder cambios de otra operación a la vez). */
  modificar(id: string, f: (v: Video) => Video | Promise<Video>): Promise<Video> {
    return this.enCola(async () => {
      const v = await this.obtener(id)
      const n = await f(v)
      n.actualizado = Date.now()
      await escribirJson(join(this.dirVideos, `${id}.json`), n)
      return n
    })
  }

  eliminar(id: string): Promise<void> {
    return this.enCola(async () => {
      await rm(join(this.dirVideos, `${id}.json`), { force: true })
      await rm(this.dirClips(id), { recursive: true, force: true })
    })
  }

  // ── Ajustes ──

  async ajustes(): Promise<AjustesVideos> {
    return { ...AJUSTES_VIDEOS_POR_DEFECTO, ...(await leerJson<Partial<AjustesVideos>>(join(this.c.datos, 'ajustes.json'), {})) }
  }

  fijarAjustes(parcial: Partial<AjustesVideos>): Promise<AjustesVideos> {
    return this.enCola(async () => {
      const actual = await this.ajustes()
      const limpio: Partial<AjustesVideos> = {}
      if (typeof parcial.carpetaExportacion === 'string') limpio.carpetaExportacion = parcial.carpetaExportacion.trim()
      if (typeof parcial.cacheMaxMb === 'number' && Number.isFinite(parcial.cacheMaxMb)) limpio.cacheMaxMb = Math.min(Math.max(Math.round(parcial.cacheMaxMb), 512), 1_048_576)
      if (typeof parcial.envioExternoAceptado === 'boolean') limpio.envioExternoAceptado = parcial.envioExternoAceptado
      if (typeof parcial.respaldoSinConexion === 'boolean') limpio.respaldoSinConexion = parcial.respaldoSinConexion
      if (typeof parcial.kokoroAutomatico === 'boolean') limpio.kokoroAutomatico = parcial.kokoroAutomatico
      if (typeof parcial.azureRegion === 'string' && /^[a-z0-9]{2,30}$/.test(parcial.azureRegion)) limpio.azureRegion = parcial.azureRegion
      if (typeof parcial.descargaMovilMaxMb === 'number' && Number.isFinite(parcial.descargaMovilMaxMb)) limpio.descargaMovilMaxMb = Math.min(Math.max(Math.round(parcial.descargaMovilMaxMb), 10), 4096)
      const n = { ...actual, ...limpio }
      await mkdir(this.c.datos, { recursive: true })
      await escribirJson(join(this.c.datos, 'ajustes.json'), n)
      return n
    })
  }

  async carpetaExportacion(): Promise<string> {
    const a = await this.ajustes()
    return a.carpetaExportacion || this.c.exportacionPorDefecto
  }

  // ── Temas ──

  async temas(): Promise<Tema[]> {
    const propios = await leerJson<Tema[]>(join(this.c.datos, 'temas.json'), [])
    return [...TEMAS_INCLUIDOS.map((t) => ({ ...t, colores: { ...t.colores }, tipografia: { ...t.tipografia } })), ...propios.filter((t) => !TEMAS_INCLUIDOS.some((i) => i.id === t.id))]
  }

  async tema(id: string): Promise<Tema> {
    const t = (await this.temas()).find((x) => x.id === id)
    return t ?? { ...TEMAS_INCLUIDOS[0]!, colores: { ...TEMAS_INCLUIDOS[0]!.colores } }
  }

  guardarTema(t: Tema): Promise<Tema[]> {
    return this.enCola(async () => {
      if (!idValido(t.id)) throw new Error('Id de tema no válido (letras, números, - y _).')
      if (TEMAS_INCLUIDOS.some((i) => i.id === t.id)) throw new Error('Los temas incluidos no se editan: duplica uno con otro id.')
      let logo = t.logo
      // El logo se copia a la carpeta de temas: el tema sigue funcionando aunque se borre el original.
      if (logo && !logo.startsWith(join(this.c.datos, 'temas'))) {
        if (!/\.(png|jpe?g|svg|webp)$/i.test(logo) || !existsSync(logo)) throw new Error('El logo tiene que ser una imagen PNG, JPG, SVG o WebP que exista.')
        await mkdir(join(this.c.datos, 'temas'), { recursive: true })
        const destino = join(this.c.datos, 'temas', `${t.id}-logo${extname(logo).toLowerCase()}`)
        await copyFile(logo, destino)
        logo = destino
      }
      const propios = (await this.temas()).filter((x) => !x.incluido && x.id !== t.id)
      const nuevo: Tema = { id: t.id, nombre: t.nombre.slice(0, 60) || t.id, colores: { ...t.colores }, tipografia: { familia: t.tipografia.familia.slice(0, 40), pesoTitulo: Math.min(900, Math.max(300, Math.round(t.tipografia.pesoTitulo / 100) * 100)) }, ...(logo ? { logo } : {}) }
      await mkdir(this.c.datos, { recursive: true })
      await escribirJson(join(this.c.datos, 'temas.json'), [...propios, nuevo])
      return this.temas()
    })
  }

  eliminarTema(id: string): Promise<Tema[]> {
    return this.enCola(async () => {
      const propios = (await this.temas()).filter((x) => !x.incluido && x.id !== id)
      await mkdir(this.c.datos, { recursive: true })
      await escribirJson(join(this.c.datos, 'temas.json'), propios)
      return this.temas()
    })
  }
}
