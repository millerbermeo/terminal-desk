import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, rename, rm, stat, utimes } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'

/**
 * Caché de voz, capas y tramos por huella del contenido: cambiar un texto solo regenera su voz y su tramo. La fecha de modificación
 * marca el último uso (se «toca» al reutilizar), y al pasar del tope se borra lo usado hace más tiempo. Probado en
 * `tests/videos-cache.test.ts`.
 */

/** JSON estable (claves ordenadas): el mismo contenido da siempre la misma huella. */
export function jsonEstable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(jsonEstable).join(',')}]`
  if (v && typeof v === 'object')
    return `{${Object.keys(v as Record<string, unknown>)
      .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${jsonEstable((v as Record<string, unknown>)[k])}`)
      .join(',')}}`
  return JSON.stringify(v)
}

export const huella = (v: unknown): string => createHash('sha256').update(jsonEstable(v)).digest('hex').slice(0, 32)

export interface ArchivoCache {
  ruta: string
  bytes: number
  usado: number
}

/** Qué borrar para quedar bajo `maxBytes`: lo usado hace más tiempo primero, nunca lo protegido (en uso por un trabajo). */
export function elegirParaBorrar(archivos: readonly ArchivoCache[], maxBytes: number, protegidos: ReadonlySet<string> = new Set()): string[] {
  let total = archivos.reduce((n, a) => n + a.bytes, 0)
  if (total <= maxBytes) return []
  const salida: string[] = []
  for (const a of [...archivos].sort((x, y) => x.usado - y.usado)) {
    if (total <= maxBytes) break
    if (protegidos.has(a.ruta)) continue
    salida.push(a.ruta)
    total -= a.bytes
  }
  return salida
}

async function recorrer(dir: string, salida: ArchivoCache[]): Promise<void> {
  if (!existsSync(dir)) return
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const r = join(dir, e.name)
    if (e.isDirectory()) await recorrer(r, salida)
    else if (e.isFile()) {
      const s = await stat(r).catch(() => undefined)
      if (s) salida.push({ ruta: r, bytes: s.size, usado: s.mtimeMs })
    }
  }
}

let parciales = 0
/**
 * Escribe un archivo en un parcial con nombre propio y lo renombra al terminar: un fallo, una cancelación o un cierre a mitad no dejan
 * un archivo a medias que después pase por bueno, y dos a la vez (vista previa + montaje, o dos Odesk) no se pisan el parcial.
 */
export async function escribirEntero(ruta: string, f: (parcial: string) => Promise<unknown>): Promise<void> {
  await mkdir(dirname(ruta), { recursive: true })
  const parcial = `${ruta}.${process.pid}-${++parciales}.parcial${extname(ruta)}`
  try {
    await f(parcial)
    await rename(parcial, ruta)
  } catch (e) {
    await rm(parcial, { force: true }).catch(() => undefined)
    throw e
  }
}

export class CacheVideos {
  /** Rutas que un trabajo en marcha está usando: la limpieza no las toca. */
  readonly enUso = new Set<string>()

  constructor(readonly dir: string) {}

  ruta(tipo: 'voz' | 'capas' | 'tramos' | 'previas', clave: string, ext: string): string {
    return join(this.dir, tipo, clave.slice(0, 2), `${clave}${ext}`)
  }

  /** ¿Existe ya? Si existe, la marca como recién usada. */
  async tomar(ruta: string): Promise<boolean> {
    if (!existsSync(ruta)) return false
    const ahora = new Date()
    await utimes(ruta, ahora, ahora).catch(() => undefined)
    return true
  }

  async archivos(): Promise<ArchivoCache[]> {
    const lista: ArchivoCache[] = []
    await recorrer(this.dir, lista)
    return lista
  }

  async tamano(): Promise<number> {
    return (await this.archivos()).reduce((n, a) => n + a.bytes, 0)
  }

  async limpiar(maxBytes: number): Promise<{ borrados: number; bytes: number }> {
    const lista = await this.archivos()
    const borrar = elegirParaBorrar(lista, maxBytes, this.enUso)
    let bytes = 0
    for (const r of borrar) {
      bytes += lista.find((a) => a.ruta === r)?.bytes ?? 0
      await rm(r, { force: true }).catch(() => undefined)
    }
    return { borrados: borrar.length, bytes }
  }

  /** «Vaciar caché»: todo menos lo que use un trabajo en marcha. */
  async vaciar(): Promise<void> {
    if (!this.enUso.size) {
      await rm(this.dir, { recursive: true, force: true })
      return
    }
    for (const a of await this.archivos()) if (!this.enUso.has(a.ruta)) await rm(a.ruta, { force: true }).catch(() => undefined)
  }
}
