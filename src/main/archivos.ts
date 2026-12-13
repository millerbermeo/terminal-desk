import { randomBytes } from 'node:crypto'
import { watch, type FSWatcher } from 'node:fs'
import { chmod, cp, mkdir, open, readdir, readFile, realpath, rename, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, relative, sep } from 'node:path'
import { createContext, runInContext } from 'node:vm'
import { LIMITES_EDITOR, type CambioArchivo, type EntradaArchivo, type MarcaGit, type ResultadoGuardar, type ResultadoImagen, type ResultadoLeer } from '@shared/archivos'
import {
  TOPES_BUSQUEDA,
  buscarEnTexto,
  crearPatron,
  filtroRutas,
  reemplazarEnTexto,
  type CoincidenciaTexto,
  type OpcionesBusquedaProyecto,
  type ResultadoBusquedaProyecto,
  type ResultadoReemplazoProyecto
} from '@shared/busqueda-proyecto'
import { git } from './core/git/git'
import { rutaSegura } from './core/tools/integradas/ruta'

const IGNORADOS = new Set(['.git', 'node_modules', '.DS_Store'])
const MAX_VIGILADAS = 200
const MAX_BUSQUEDA = 50_000

const aPosix = (p: string): string => p.split(sep).join('/')

const TIPOS_IMAGEN: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.bmp': 'image/bmp', '.ico': 'image/x-icon', '.avif': 'image/avif', '.svg': 'image/svg+xml'
}
const MAX_IMAGEN = 10 * 1024 * 1024

const DEMASIADO = new Error('La expresión regular tarda demasiado: hazla más sencilla')
/**
 * Ejecuta con un tope (por archivo y en total) lo que usa la expresión regular que escribió la persona. Una como `(a+)+$` no termina
 * nunca y, como corre en el proceso principal, dejaba congelada toda la app; `vm` es lo único que puede cortarla desde fuera.
 */
function topeDeTiempo(porArchivo = 1_000, total = 15_000): <T>(f: () => T) => T {
  let queda = total
  return <T>(f: () => T): T => {
    const inicio = performance.now()
    let salida: { valor: T } | undefined
    const contexto = createContext({ f: () => void (salida = { valor: f() }) })
    try {
      runInContext('f()', contexto, { timeout: Math.max(1, Math.ceil(Math.min(porArchivo, queda))) })
    } catch (e) {
      throw (e as { code?: string }).code === 'ERR_SCRIPT_EXECUTION_TIMEOUT' ? DEMASIADO : e
    } finally {
      queda -= performance.now() - inicio
    }
    return salida!.valor
  }
}

/** Texto UTF-8 de un archivo para buscar en él, o null si es binario, grande o no es UTF-8. */
async function textoParaBuscar(abs: string): Promise<string | null> {
  const s = await stat(abs).catch(() => undefined)
  if (!s?.isFile() || s.size > TOPES_BUSQUEDA.bytesArchivo) return null
  const datos = await readFile(abs).catch(() => null)
  if (!datos || datos.subarray(0, 8000).includes(0)) return null
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(datos)
  } catch {
    return null
  }
}

/** Si el archivo empieza por la marca BOM de UTF-8 (`TextDecoder` la quita al leer: hay que volver a ponerla al guardar). */
async function empiezaConBom(abs: string): Promise<boolean> {
  const f = await open(abs, 'r').catch(() => null)
  if (!f) return false
  try {
    const b = Buffer.alloc(3)
    const { bytesRead } = await f.read(b, 0, 3, 0)
    return bytesRead === 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf
  } finally {
    await f.close()
  }
}

/** Rutas en las que el editor no escribe nunca (la aplicación no es la herramienta adecuada). */
function protegida(ruta: string): string | null {
  const segs = ruta.split(/[\\/]/)
  if (segs.includes('.git')) return 'los metadatos de git'
  if (segs.includes('node_modules')) return 'las dependencias instaladas (node_modules)'
  return null
}

export interface OpcionesGestor {
  /** Raíz de un proyecto por su id. */
  raiz: (proyectoId: string) => Promise<string>
  /** Manda un archivo o carpeta a la papelera del sistema. */
  papelera: (rutaAbsoluta: string) => Promise<void>
  /** Historial local: se avisa antes y después de cada cambio que hace el editor (los errores del historial nunca impiden guardar). */
  historial?: {
    antes: (proyectoId: string, ruta: string) => Promise<unknown>
    despues: (proyectoId: string, ruta: string) => Promise<unknown>
  }
}

/**
 * Operaciones de archivos del editor integrado. Todas son relativas a la raíz de un proyecto y quedan confinadas a ella
 * (se rechazan `..`, rutas absolutas y enlaces simbólicos que escapen), igual que las herramientas del agente.
 */
export class GestorArchivos {
  constructor(private readonly o: OpcionesGestor) {}

  private async anotar(momento: 'antes' | 'despues', proyectoId: string, ruta: string): Promise<void> {
    try {
      await this.o.historial?.[momento](proyectoId, ruta)
    } catch {
      // el historial es un extra: si falla, el editor sigue funcionando
    }
  }

  private async abs(proyectoId: string, ruta: string): Promise<{ raiz: string; abs: string }> {
    const raiz = await this.o.raiz(proyectoId)
    return { raiz, abs: await rutaSegura(raiz, ruta || '.') }
  }

  async listar(proyectoId: string, ruta = ''): Promise<EntradaArchivo[]> {
    const { raiz, abs } = await this.abs(proyectoId, ruta)
    const items = await readdir(abs, { withFileTypes: true })
    const entradas = await Promise.all(
      items
        .filter((i) => !IGNORADOS.has(i.name))
        .map(async (i): Promise<EntradaArchivo> => {
          const rel = aPosix(relative(raiz, join(abs, i.name)))
          if (i.isDirectory()) return { nombre: i.name, ruta: rel, tipo: 'carpeta' }
          if (i.isSymbolicLink()) return { nombre: i.name, ruta: rel, tipo: 'enlace' }
          const bytes = await stat(join(abs, i.name)).then((s) => s.size, () => undefined)
          return { nombre: i.name, ruta: rel, tipo: 'archivo', ...(bytes !== undefined ? { bytes } : {}) }
        })
    )
    return entradas.sort((a, b) => (a.tipo === 'carpeta') === (b.tipo === 'carpeta') ? a.nombre.localeCompare(b.nombre, undefined, { numeric: true, sensitivity: 'base' }) : a.tipo === 'carpeta' ? -1 : 1)
  }

  /**
   * Rutas relativas de todos los archivos del proyecto, para el buscador. En un repositorio usa git (versionados y nuevos, sin los
   * ignorados); si no, recorre las carpetas sin entrar en `.git` ni `node_modules`.
   */
  async listarTodos(proyectoId: string): Promise<string[]> {
    const { raiz } = await this.abs(proyectoId, '')
    const r = await git(raiz, ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { timeoutMs: 15_000 })
    if (r.ok && !r.desbordado) {
      return [...new Set(r.stdout.split('\0').filter(Boolean))].slice(0, MAX_BUSQUEDA)
    }
    const salida: string[] = []
    const pendientes = ['']
    while (pendientes.length > 0 && salida.length < MAX_BUSQUEDA) {
      const carpeta = pendientes.pop()!
      const items = await readdir(join(raiz, carpeta), { withFileTypes: true }).catch(() => [])
      for (const i of items) {
        if (IGNORADOS.has(i.name)) continue
        const rel = carpeta ? `${carpeta}/${i.name}` : i.name
        if (i.isDirectory()) pendientes.push(rel)
        else if (i.isFile()) salida.push(rel)
      }
    }
    return salida
  }

  async leer(proyectoId: string, ruta: string): Promise<ResultadoLeer> {
    const { abs } = await this.abs(proyectoId, ruta)
    const s = await stat(abs).catch(() => undefined)
    if (!s) return { ok: false, motivo: 'no-existe' }
    if (!s.isFile()) return { ok: false, motivo: 'no-es-archivo' }
    if (s.size > LIMITES_EDITOR.lecturaBytes) return { ok: false, motivo: 'demasiado-grande', bytes: s.size }
    const datos = await readFile(abs)
    if (datos.subarray(0, 8000).includes(0)) return { ok: false, motivo: 'binario', bytes: s.size }
    try {
      return { ok: true, contenido: new TextDecoder('utf-8', { fatal: true }).decode(datos), mtimeMs: s.mtimeMs, bytes: s.size }
    } catch {
      return { ok: false, motivo: 'no-utf8', bytes: s.size }
    }
  }

  /**
   * Guarda de forma atómica (archivo temporal + rename). Si se indica `mtimeEsperado` y el archivo cambió en disco desde entonces
   * (otro programa, o el agente), no lo pisa: devuelve `conflicto`.
   */
  async guardar(proyectoId: string, ruta: string, contenido: string, mtimeEsperado?: number): Promise<ResultadoGuardar> {
    const motivo = protegida(ruta)
    if (motivo) return { ok: false, motivo: 'protegido', mensaje: `No se edita en ${motivo}` }
    if (Buffer.byteLength(contenido) > LIMITES_EDITOR.escrituraBytes) return { ok: false, motivo: 'demasiado-grande' }
    const { abs } = await this.abs(proyectoId, ruta)
    const actual = await stat(abs).catch(() => undefined)
    if (actual && mtimeEsperado !== undefined && actual.mtimeMs > mtimeEsperado + 1) return { ok: false, motivo: 'conflicto', mtimeMs: actual.mtimeMs }
    if (actual && !actual.isFile()) return { ok: false, motivo: 'no-existe', mensaje: 'No es un archivo' }
    await this.anotar('antes', proyectoId, ruta) // por si el archivo cambió fuera de la app y aún no se había visto
    // Un enlace simbólico se escribe en su destino (`rutaSegura` ya comprobó que está dentro del proyecto): el `rename` sobre
    // el enlace lo sustituía por un archivo normal y el destino se quedaba sin el cambio.
    const destino = actual ? await realpath(abs) : abs
    const texto = actual && !contenido.startsWith('\uFEFF') && (await empiezaConBom(destino)) ? `\uFEFF${contenido}` : contenido
    await mkdir(dirname(destino), { recursive: true })
    const tmp = join(dirname(destino), `.${basename(destino)}.${process.pid}-${randomBytes(3).toString('hex')}.tmp`)
    await writeFile(tmp, texto, 'utf8')
    if (actual) await chmod(tmp, actual.mode & 0o777).catch(() => undefined) // conserva los permisos (p. ej. ejecutable)
    await rename(tmp, destino)
    await this.anotar('despues', proyectoId, ruta)
    return { ok: true, mtimeMs: (await stat(destino)).mtimeMs }
  }

  async crear(proyectoId: string, ruta: string, tipo: 'archivo' | 'carpeta'): Promise<void> {
    const motivo = protegida(ruta)
    if (motivo) throw new Error(`No se crea nada en ${motivo}`)
    if (!ruta.trim() || /[\\/]$/.test(ruta)) throw new Error('Nombre no válido')
    const { abs } = await this.abs(proyectoId, ruta)
    if (await stat(abs).then(() => true, () => false)) throw new Error(`«${basename(abs)}» ya existe`)
    if (tipo === 'carpeta') await mkdir(abs, { recursive: true })
    else {
      await mkdir(dirname(abs), { recursive: true })
      await writeFile(abs, '', { flag: 'wx' })
      await this.anotar('despues', proyectoId, ruta)
    }
  }

  async renombrar(proyectoId: string, desde: string, hasta: string): Promise<void> {
    const motivo = protegida(desde) ?? protegida(hasta)
    if (motivo) throw new Error(`No se modifica ${motivo}`)
    if (!desde.trim() || !hasta.trim()) throw new Error('Nombre no válido')
    const a = await this.abs(proyectoId, desde)
    const b = await this.abs(proyectoId, hasta)
    if (a.abs === a.raiz) throw new Error('No se puede renombrar la raíz del proyecto')
    if (await stat(b.abs).then(() => true, () => false)) throw new Error(`«${basename(b.abs)}» ya existe`)
    await this.anotar('antes', proyectoId, desde)
    await mkdir(dirname(b.abs), { recursive: true })
    await rename(a.abs, b.abs)
    await this.anotar('despues', proyectoId, desde) // el archivo ya no está ahí
    await this.anotar('despues', proyectoId, hasta)
  }

  /** Copia un archivo o carpeta junto al original con nombre libre («a copia.ts», «a copia 2.ts»…). Devuelve la ruta nueva. */
  async duplicar(proyectoId: string, ruta: string): Promise<string> {
    const motivo = protegida(ruta)
    if (motivo) throw new Error(`No se copia ${motivo}`)
    const { raiz, abs } = await this.abs(proyectoId, ruta)
    if (abs === raiz) throw new Error('No se puede duplicar la raíz del proyecto')
    const s = await stat(abs).catch(() => undefined)
    if (!s) throw new Error('El elemento ya no existe')
    const ext = s.isDirectory() ? '' : extname(abs)
    const nombre = basename(abs, ext)
    let destino = ''
    for (let n = 1; n < 1000; n++) {
      const candidato = join(dirname(abs), `${nombre} copia${n > 1 ? ` ${n}` : ''}${ext}`)
      if (!(await stat(candidato).then(() => true, () => false))) {
        destino = candidato
        break
      }
    }
    if (!destino) throw new Error('No se encontró un nombre libre para la copia')
    await cp(abs, destino, { recursive: true, errorOnExist: true, force: false, filter: (origen) => !IGNORADOS.has(basename(origen)) })
    const rel = aPosix(relative(raiz, destino))
    if (!s.isDirectory()) await this.anotar('despues', proyectoId, rel)
    return rel
  }

  /** Ruta absoluta (ya validada) de un elemento del proyecto; '' = raíz. */
  async rutaAbsoluta(proyectoId: string, ruta: string): Promise<string> {
    return (await this.abs(proyectoId, ruta)).abs
  }

  /** Manda a la papelera (recuperable). */
  async borrar(proyectoId: string, ruta: string): Promise<void> {
    const motivo = protegida(ruta)
    if (motivo) throw new Error(`No se borra en ${motivo}`)
    const { raiz, abs } = await this.abs(proyectoId, ruta)
    if (abs === raiz) throw new Error('No se puede borrar la raíz del proyecto')
    await this.anotar('antes', proyectoId, ruta)
    await this.o.papelera(abs)
    await this.anotar('despues', proyectoId, ruta)
  }

  /** Busca un texto en todos los archivos del proyecto (respeta `.gitignore`; solo texto ≤1 MB). */
  async buscarTexto(proyectoId: string, consulta: string, opciones: OpcionesBusquedaProyecto = {}): Promise<ResultadoBusquedaProyecto> {
    const patron = crearPatron(consulta, opciones)
    if (!(patron instanceof RegExp)) return { archivos: [], total: 0, truncado: false, error: patron.error }
    const { raiz } = await this.abs(proyectoId, '')
    const pasa = filtroRutas(opciones.incluir, opciones.excluir)
    const rutas = (await this.listarTodos(proyectoId)).filter((r) => !protegida(r) && pasa(r)).sort((a, b) => a.localeCompare(b))
    const archivos: ResultadoBusquedaProyecto['archivos'] = []
    let total = 0
    let truncado = false
    const conTope = opciones.regex ? topeDeTiempo() : undefined
    for (let i = 0; i < rutas.length && !truncado; i += 16) {
      const lote = rutas.slice(i, i + 16)
      const textos = await Promise.all(lote.map((r) => rutaSegura(raiz, r).then(textoParaBuscar, () => null)))
      for (let j = 0; j < lote.length; j++) {
        const texto = textos[j]
        if (texto == null) continue
        const quedan = TOPES_BUSQUEDA.coincidencias - total
        const buscar = (): CoincidenciaTexto[] => buscarEnTexto(texto, patron, Math.min(TOPES_BUSQUEDA.porArchivo, quedan))
        let coincidencias: CoincidenciaTexto[]
        try {
          coincidencias = conTope ? conTope(buscar) : buscar()
        } catch (err) {
          if (err !== DEMASIADO) throw err
          return { archivos, total, truncado: true, error: `${DEMASIADO.message} (en «${lote[j]!}»).` }
        }
        if (coincidencias.length === 0) continue
        archivos.push({ ruta: lote[j]!, coincidencias })
        total += coincidencias.length
        if (total >= TOPES_BUSQUEDA.coincidencias) {
          truncado = true
          break
        }
      }
    }
    return { archivos, total, truncado }
  }

  /** Reemplaza en los archivos indicados (cada guardado queda en el historial local). */
  async reemplazarTexto(proyectoId: string, consulta: string, opciones: OpcionesBusquedaProyecto, reemplazo: string, rutas: readonly string[]): Promise<ResultadoReemplazoProyecto> {
    const patron = crearPatron(consulta, opciones)
    if (!(patron instanceof RegExp)) throw new Error(patron.error)
    const { raiz } = await this.abs(proyectoId, '')
    const res: ResultadoReemplazoProyecto = { archivos: 0, reemplazos: 0, errores: [] }
    const conTope = opciones.regex ? topeDeTiempo() : undefined
    for (const ruta of [...new Set(rutas)]) {
      try {
        const texto = await textoParaBuscar(await rutaSegura(raiz, ruta))
        if (texto == null) throw new Error('No es un archivo de texto editable')
        const cambiar = (): { texto: string; cuenta: number } => reemplazarEnTexto(texto, patron, reemplazo, Boolean(opciones.regex))
        const r = conTope ? conTope(cambiar) : cambiar()
        if (r.cuenta === 0) continue
        const g = await this.guardar(proyectoId, ruta, r.texto)
        if (!g.ok) throw new Error(g.mensaje ?? g.motivo)
        res.archivos++
        res.reemplazos += r.cuenta
      } catch (e) {
        res.errores.push({ ruta, mensaje: (e as Error).message })
      }
    }
    return res
  }

  /** Contenido del archivo en `HEAD` (para el diff y las marcas del margen); null si no es un repositorio o no está versionado. */
  async contenidoGit(proyectoId: string, ruta: string): Promise<string | null> {
    const { raiz, abs } = await this.abs(proyectoId, ruta)
    const rel = aPosix(relative(raiz, abs))
    const r = await git(raiz, ['show', `HEAD:./${rel}`], { timeoutMs: 10_000 })
    if (!r.ok || r.desbordado) return null
    return r.stdout.length > LIMITES_EDITOR.lecturaBytes || r.stdout.includes('\0') ? null : r.stdout
  }

  /** Rama actual (o el commit corto si está desacoplado); null si no es un repositorio. */
  async rama(proyectoId: string): Promise<string | null> {
    const raiz = await this.o.raiz(proyectoId)
    const r = await git(raiz, ['rev-parse', '--abbrev-ref', 'HEAD'], { timeoutMs: 5_000 })
    if (!r.ok) return null
    const nombre = r.stdout.trim()
    if (nombre !== 'HEAD') return nombre || null
    const c = await git(raiz, ['rev-parse', '--short', 'HEAD'], { timeoutMs: 5_000 })
    return c.ok ? `(${c.stdout.trim()})` : null
  }

  /** Imagen como data URL para la vista previa (tope 10 MB). */
  async leerImagen(proyectoId: string, ruta: string): Promise<ResultadoImagen> {
    const tipo = TIPOS_IMAGEN[extname(ruta).toLowerCase()]
    if (!tipo) return { ok: false, motivo: 'no-es-imagen' }
    const { abs } = await this.abs(proyectoId, ruta)
    const s = await stat(abs).catch(() => undefined)
    if (!s?.isFile()) return { ok: false, motivo: 'no-existe' }
    if (s.size > MAX_IMAGEN) return { ok: false, motivo: 'demasiado-grande' }
    return { ok: true, url: `data:${tipo};base64,${(await readFile(abs)).toString('base64')}`, bytes: s.size }
  }

  /** Marcas de git por ruta relativa (las carpetas sin seguimiento llevan la marca de la carpeta). Vacío si no es un repositorio. */
  async estadoGit(proyectoId: string): Promise<Record<string, MarcaGit>> {
    const raiz = await this.o.raiz(proyectoId)
    // `--porcelain` da las rutas desde la raíz del repositorio: en un proyecto que es una subcarpeta («paquete/») se quita ese
    // prefijo y se deja fuera lo que no es del proyecto (`-- .`).
    const pre = await git(raiz, ['rev-parse', '--show-prefix'], { timeoutMs: 5_000 })
    if (!pre.ok) return {}
    const prefijo = pre.stdout.trim()
    const r = await git(raiz, ['status', '--porcelain=v1', '-z', '--untracked-files=normal', '--', '.'], { timeoutMs: 15_000 })
    if (!r.ok) return {}
    const marcas: Record<string, MarcaGit> = {}
    const partes = r.stdout.split('\0')
    for (let i = 0; i < partes.length; i++) {
      const p = partes[i]!
      if (p.length < 4) continue
      const xy = p.slice(0, 2)
      let ruta = p.slice(3).replace(/\/$/, '')
      if (xy[0] === 'R' || xy[0] === 'C') i++ // en renombrados la ruta anterior viene en la entrada siguiente
      if (prefijo) {
        if (!ruta.startsWith(prefijo)) continue
        ruta = ruta.slice(prefijo.length)
      }
      marcas[ruta] = xy === '??' ? 'U' : /U|AA|DD/.test(xy) ? 'C' : xy.includes('D') ? 'D' : xy.includes('R') ? 'R' : xy.includes('A') ? 'A' : 'M'
    }
    return marcas
  }
}

/**
 * Vigila carpetas (no recursivo: solo las que el editor tiene desplegadas o con archivos abiertos) y avisa de los cambios con un
 * pequeño retardo para agrupar ráfagas. Los archivos temporales de los guardados atómicos no generan avisos.
 */
export class Vigilante {
  private readonly vigilancias = new Map<number, Map<string, { w: FSWatcher; t?: NodeJS.Timeout }>>()

  constructor(private readonly raiz: (proyectoId: string) => Promise<string>) {}

  /** Sustituye el conjunto de carpetas vigiladas de un propietario (una ventana). */
  async establecer(propietario: number, proyectoId: string, carpetas: readonly string[], alCambio: (c: CambioArchivo) => void): Promise<void> {
    const mapa = this.vigilancias.get(propietario) ?? new Map()
    this.vigilancias.set(propietario, mapa)
    const raiz = await this.raiz(proyectoId)
    const quiero = new Set(carpetas.slice(0, MAX_VIGILADAS).map((c) => `${proyectoId}\0${c}`))
    for (const [clave, v] of [...mapa]) {
      if (!clave.startsWith(`${proyectoId}\0`) || quiero.has(clave)) continue
      v.w.close()
      clearTimeout(v.t)
      mapa.delete(clave)
    }
    for (const clave of quiero) {
      if (mapa.has(clave)) continue
      const carpeta = clave.slice(proyectoId.length + 1)
      try {
        const abs = await rutaSegura(raiz, carpeta || '.')
        // Un aviso por ráfaga con TODOS los nombres: con solo el último, los demás archivos abiertos de la carpeta que
        // cambiaron a la vez (un `git checkout`, la IA escribiendo varios) no se recargaban.
        const entrada: { nombres: Set<string>; w: FSWatcher; t?: NodeJS.Timeout } = { nombres: new Set(), w: watch(abs, { persistent: false }, (_ev, nombre) => {
          const n = nombre?.toString()
          if (n && /^\..*\.tmp$/.test(n)) return
          if (n) entrada.nombres.add(n)
          clearTimeout(entrada.t)
          entrada.t = setTimeout(() => {
            const nombres = [...entrada.nombres]
            entrada.nombres.clear()
            alCambio({ proyectoId, carpeta, ...(nombres.length > 0 ? { nombres } : {}) })
          }, 150)
        }) }
        entrada.w.on('error', () => {
          entrada.w.close()
          mapa.delete(clave)
        })
        mapa.set(clave, entrada)
      } catch {
        /* la carpeta ya no existe o no se puede vigilar */
      }
    }
  }

  cerrar(propietario: number): void {
    for (const v of this.vigilancias.get(propietario)?.values() ?? []) {
      v.w.close()
      clearTimeout(v.t)
    }
    this.vigilancias.delete(propietario)
  }
}
