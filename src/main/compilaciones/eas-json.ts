import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { PERFIL_TEMPORAL, SUFIJO_RESPALDO } from '@shared/compilaciones'
import { textoEasJson, type EasJson } from '@shared/compilaciones-perfiles'
import type { ProcesoRegistrado } from './procesos'

/**
 * `eas.json` del proyecto mientras dura una compilación: se respalda en `eas.json.appbuild-bak` (como el script `appbuild`), se escribe
 * el perfil temporal y se restaura byte a byte al terminar, fallar o cancelar, comprobando con SHA-256 que quedó idéntico (si alguien lo
 * editó mientras tanto, se conserva su edición y solo se quita el perfil temporal). Un diario en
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
  /** Huella de lo que escribió Odesk: si al restaurar hay otra cosa, alguien lo editó mientras compilaba. */
  temporal?: string
}

/** El `eas.json` de ahora interpretado, o `undefined` si falta o no es un objeto JSON. */
function interpretar(datos: Buffer | undefined): EasJson | undefined {
  try {
    const v = JSON.parse(datos!.toString('utf8')) as unknown
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as EasJson) : undefined
  } catch {
    return undefined
  }
}

const conTemporal = (e: EasJson): boolean => !!e.build && typeof e.build === 'object' && PERFIL_TEMPORAL in e.build

/**
 * Si quedó un respaldo de una ejecución anterior (el script o Odesk murió sin restaurar), lo restaura primero. Devuelve `true` si lo hizo.
 * Solo si `eas.json` sigue con el perfil temporal (o no se puede leer): si ya está bien es que se arregló después, y el respaldo es viejo.
 */
export async function restaurarRespaldoHuerfano(easJson: string): Promise<boolean> {
  const bak = rutaRespaldo(easJson)
  if (!existsSync(bak)) return false
  const actual = interpretar(await readFile(easJson).catch(() => undefined))
  if (actual && !conTemporal(actual)) return false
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
  const t: EasJsonTemporal = { ruta: easJson, respaldo, original, hash: hash(original), temporal: hash(texto) }
  await escribirAtomico(easJson, texto)
  return t
}

/**
 * Restaura el original y verifica el hash; solo entonces borra el respaldo. Si alguien editó `eas.json` mientras compilaba, se conserva
 * su edición sin el perfil temporal (`editado`); si lo dejó ilegible, su versión se guarda al lado y vuelve el original.
 */
export async function restaurar(t: Pick<EasJsonTemporal, 'ruta' | 'respaldo' | 'hash' | 'temporal'> & { original?: Buffer }): Promise<{ hash: string; editado?: boolean }> {
  const actual = await readFile(t.ruta).catch(() => undefined)
  if (actual && t.temporal && ![t.temporal, t.hash].includes(hash(actual))) {
    const editado = interpretar(actual)
    if (editado) {
      if (conTemporal(editado)) {
        const build = { ...(editado.build as Record<string, unknown>) }
        delete build[PERFIL_TEMPORAL]
        await escribirAtomico(t.ruta, textoEasJson({ ...editado, build } as EasJson))
      }
      await rm(t.respaldo, { force: true })
      return { hash: hash(await readFile(t.ruta)), editado: true }
    }
    await writeFile(`${t.ruta}.editado-${Date.now()}`, actual)
  }
  const datos = t.original ?? (existsSync(t.respaldo) ? await readFile(t.respaldo) : undefined)
  if (!datos) {
    // Nada que restaurar: ¿quedó ya como estaba?
    if (actual && hash(actual) === t.hash) return { hash: t.hash }
    throw new Error('Falta el respaldo de eas.json y el archivo no es el original.')
  }
  await escribirAtomico(t.ruta, datos)
  const final = hash(await readFile(t.ruta))
  if (final !== t.hash) throw new Error(`eas.json no quedó idéntico tras restaurarlo (hash ${final.slice(0, 12)} ≠ ${t.hash.slice(0, 12)}). El respaldo sigue en ${t.respaldo}.`)
  await rm(t.respaldo, { force: true })
  return { hash: final }
}

// ───────────────────────────── Diario de compilaciones en curso ─────────────────────────────

export interface EntradaDiario {
  id: string
  proyectoId: string
  inicio: number
  carpetaTrabajo: string
  easJson?: { ruta: string; respaldo: string; hash: string; temporal?: string }
  procesos: ProcesoRegistrado[]
  /** El Odesk que la lleva. Con él vivo, otro Odesk abierto (el instalado y `pnpm dev` comparten carpetas) no la da por interrumpida. */
  dueno?: ProcesoRegistrado
  /** Carpeta de la app, cuando ya empezó (en cola no la ocupa). */
  app?: string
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
