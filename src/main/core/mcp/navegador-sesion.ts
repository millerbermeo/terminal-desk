import { createHash } from 'node:crypto'
import { lstat, readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { DIR } from '../../proyectos'

/**
 * Carpeta del navegador de Playwright de cada conversación: `~/.odesk-agent/navegador/<conversación>/`.
 * - `playwright.json`: configuración del servidor (puerto CDP, carpeta de salida…).
 * - `salida/`: capturas, snapshots (.yml), logs de consola, PDFs… Es además el directorio de trabajo del servidor, así que los
 *   archivos con nombre explícito («header.png») también caen aquí y no en la carpeta del proyecto (antes: `<proyecto>/.playwright-mcp`).
 * Vive lo que vive la conversación: se borra con ella y se vacía sola si lleva días sin usarse.
 */
export const DIR_NAVEGADOR = 'navegador'

/** Días sin actividad tras los que se vacía la salida de una conversación que sigue existiendo. */
export const DIAS_SALIDA = 3
/** Días tras los que se borran las configuraciones `--mcp-config` viejas (`mcp/tareas-*.json`). */
const DIAS_CONFIG_MCP = 7
const DIA_MS = 24 * 60 * 60_000
/**
 * Una carpeta sin conversación guardada solo se borra si no se tocó en este tiempo: la conversación nueva no existe en disco hasta
 * terminar su primer turno, y la limpieza periódica no debe llevarse sus capturas mientras trabaja.
 */
const GRACIA_HUERFANA_MS = 6 * 60 * 60_000
/** Cada cuánto se repite la limpieza con la app abierta. */
export const CADA_LIMPIEZA_MS = 6 * 60 * 60_000

/** Nombre de carpeta seguro para la clave (id de conversación o «nucleo-api»). */
export function nombreCarpeta(clave: string): string {
  return /^[A-Za-z0-9_-]{1,100}$/.test(clave) ? clave : createHash('sha1').update(clave).digest('hex').slice(0, 20)
}

export function dirNavegadorSesion(clave: string, dir: string = DIR): string {
  return join(dir, DIR_NAVEGADOR, nombreCarpeta(clave))
}

export function dirSalidaSesion(clave: string, dir: string = DIR): string {
  return join(dirNavegadorSesion(clave, dir), 'salida')
}

/** Borra todo lo del navegador de una conversación (al borrarla). Nunca lanza. */
export async function borrarNavegadorSesion(clave: string, dir: string = DIR): Promise<void> {
  await rm(dirNavegadorSesion(clave, dir), { recursive: true, force: true }).catch(() => undefined)
}

/** Vacía las capturas y demás archivos generados en una conversación (la configuración se queda). Devuelve los bytes liberados. */
export async function vaciarNavegadorSesion(clave: string, dir: string = DIR): Promise<number> {
  const salida = dirSalidaSesion(clave, dir)
  const bytes = await tamano(salida)
  await rm(salida, { recursive: true, force: true }).catch(() => undefined)
  return bytes
}

/** Bytes que ocupa la salida del navegador de una conversación. */
export async function tamanoNavegadorSesion(clave: string, dir: string = DIR): Promise<number> {
  return tamano(dirSalidaSesion(clave, dir))
}

async function tamano(ruta: string): Promise<number> {
  const info = await stat(ruta).catch(() => undefined)
  if (!info) return 0
  if (!info.isDirectory()) return info.size
  let total = 0
  for (const e of await readdir(ruta).catch(() => [] as string[])) total += await tamano(join(ruta, e))
  return total
}

/**
 * Limpieza (al arrancar y cada `CADA_LIMPIEZA_MS`): solo dentro de `navegador/` y de `mcp/` con nombres exactos. Borra las carpetas de
 * conversaciones que ya no existen (tras `GRACIA_HUERFANA_MS` sin tocarse), vacía la salida de las que llevan `DIAS_SALIDA` sin
 * actividad, y quita restos de versiones anteriores (`mcp/playwright-cdp-*.json`) y `mcp/tareas-*.json` viejos. Nunca lanza.
 */
export async function limpiarNavegadores(vivas: Set<string>, dir: string = DIR, ahora: number = Date.now()): Promise<void> {
  const base = join(dir, DIR_NAVEGADOR)
  const conservar = new Set([...vivas].map(nombreCarpeta))
  for (const nombre of await readdir(base).catch(() => [] as string[])) {
    const carpeta = join(base, nombre)
    const infoCarpeta = await lstat(carpeta).catch(() => undefined)
    if (!infoCarpeta?.isDirectory()) continue // solo carpetas reales (ni archivos ni enlaces)
    const salida = join(carpeta, 'salida')
    const info = await stat(salida).catch(() => undefined)
    if (!conservar.has(nombre) && nombre !== nombreCarpeta('nucleo-api')) {
      const ultima = Math.max(infoCarpeta.mtimeMs, info?.mtimeMs ?? 0)
      if (ahora - ultima > GRACIA_HUERFANA_MS) await rm(carpeta, { recursive: true, force: true }).catch(() => undefined)
      continue
    }
    if (info && ahora - info.mtimeMs > DIAS_SALIDA * DIA_MS) await rm(salida, { recursive: true, force: true }).catch(() => undefined)
  }
  const mcp = join(dir, 'mcp')
  for (const nombre of await readdir(mcp).catch(() => [] as string[])) {
    const ruta = join(mcp, nombre)
    if (/^playwright-cdp-\d+\.json$/.test(nombre)) {
      await rm(ruta, { force: true }).catch(() => undefined)
    } else if (/^tareas-[0-9a-f]+\.json$/.test(nombre)) {
      const info = await stat(ruta).catch(() => undefined)
      if (info && ahora - info.mtimeMs > DIAS_CONFIG_MCP * DIA_MS) await rm(ruta, { force: true }).catch(() => undefined)
    }
  }
}
