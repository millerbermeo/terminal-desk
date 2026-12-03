import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { SUFIJO_RESPALDO } from '@shared/compilaciones'
import type { ProcesoRegistrado } from './procesos'

/**
 * `eas.json` del proyecto mientras dura una compilación: se respalda en `eas.json.appbuild-bak` (como el script `appbuild`), se escribe
 * el perfil temporal y se restaura byte a byte al terminar, fallar o cancelar, comprobando con SHA-256 que quedó idéntico. Un diario en
 * la carpeta de trabajo (`en-curso/<id>.json`) permite recuperarlo si Odesk se cierra de golpe.
 */

export const hash = (datos: Buffer | string): string => createHash('sha256').update(datos).digest('hex')
export const rutaRespaldo = (easJson: string): string => easJson + SUFIJO_RESPALDO

async function escribirAtomico(ruta: string, datos: Buffer | string): Promise<void> {
  const tmp = join(dirname(ruta), `.${randomUUID().slice(0, 8)}.odesk-tmp`)
  await writeFile(tmp, datos)
  try {
    await rename(tmp, ruta)
  } catch (err) {
    await rm(tmp, { force: true })
    throw err
  }
}

export interface EasJsonTemporal {
  ruta: string
  respaldo: string
  original: Buffer
  hash: string
}

/**
 * Si quedó un respaldo de una ejecución anterior (el script o Odesk murió sin restaurar), lo restaura primero. Devuelve `true` si lo hizo.
 */
export async function restaurarRespaldoHuerfano(easJson: string): Promise<boolean> {
  const bak = rutaRespaldo(easJson)
  if (!existsSync(bak)) return false
  const datos = await readFile(bak)
  await escribirAtomico(easJson, datos)
  if (hash(await readFile(easJson)) !== hash(datos)) throw new Error('No se pudo restaurar eas.json desde su respaldo (el contenido no coincide). Revisa eas.json.appbuild-bak a mano.')
  await rm(bak, { force: true })
  return true
}

/** Respalda `eas.json` y escribe la versión con el perfil temporal. */
export async function escribirTemporal(easJson: string, texto: string): Promise<EasJsonTemporal> {
  const original = await readFile(easJson)
  const respaldo = rutaRespaldo(easJson)
  await copyFile(easJson, respaldo)
  const t: EasJsonTemporal = { ruta: easJson, respaldo, original, hash: hash(original) }
  await escribirAtomico(easJson, texto)
  return t
}

/** Restaura el original y verifica el hash; solo entonces borra el respaldo. Devuelve el hash final. */
export async function restaurar(t: Pick<EasJsonTemporal, 'ruta' | 'respaldo' | 'hash'> & { original?: Buffer }): Promise<string> {
  const datos = t.original ?? (existsSync(t.respaldo) ? await readFile(t.respaldo) : undefined)
  if (!datos) {
    // Nada que restaurar: ¿quedó ya como estaba?
    const actual = existsSync(t.ruta) ? hash(await readFile(t.ruta)) : ''
    if (actual === t.hash) return actual
    throw new Error('Falta el respaldo de eas.json y el archivo no es el original.')
  }
  await escribirAtomico(t.ruta, datos)
  const final = hash(await readFile(t.ruta))
  if (final !== t.hash) throw new Error(`eas.json no quedó idéntico tras restaurarlo (hash ${final.slice(0, 12)} ≠ ${t.hash.slice(0, 12)}). El respaldo sigue en ${t.respaldo}.`)
  await rm(t.respaldo, { force: true })
  return final
}

// ───────────────────────────── Diario de compilaciones en curso ─────────────────────────────

export interface EntradaDiario {
  id: string
  proyectoId: string
  inicio: number
  carpetaTrabajo: string
  easJson?: { ruta: string; respaldo: string; hash: string }
  procesos: ProcesoRegistrado[]
}

export class Diario {
  constructor(private readonly carpeta: string) {}

  private ruta(id: string): string {
    return join(this.carpeta, `${id}.json`)
  }

  async guardar(e: EntradaDiario): Promise<void> {
    await mkdir(this.carpeta, { recursive: true })
    await escribirAtomico(this.ruta(e.id), JSON.stringify(e))
  }

  async quitar(id: string): Promise<void> {
    await rm(this.ruta(id), { force: true })
  }

  async todas(): Promise<EntradaDiario[]> {
    const salida: EntradaDiario[] = []
    for (const f of await readdir(this.carpeta).catch(() => [] as string[])) {
      if (!f.endsWith('.json')) continue
      try {
        const e = JSON.parse(await readFile(join(this.carpeta, f), 'utf8')) as EntradaDiario
        if (e && typeof e.id === 'string') salida.push({ ...e, procesos: Array.isArray(e.procesos) ? e.procesos : [] })
      } catch {
        await rm(join(this.carpeta, f), { force: true })
      }
    }
    return salida
  }
}
