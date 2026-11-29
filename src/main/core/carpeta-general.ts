import { cp, mkdir, readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DIR } from '../proyectos'
import { ejecutarArchivo } from '../plataforma'

/**
 * Carpeta de trabajo del Asistente cuando la conversación no es de ningún proyecto (chat general).
 *
 * Antes era `process.cwd()`, que en la app es HOME. Con `--setting-sources project`, el CLI tomaba `~/.claude/settings.json` como
 * ajustes «del proyecto» (plugins activados —Caveman entero, con 22 skills y ganchos duplicados—, permisos y modelo del usuario),
 * cargaba `~/.claude/CLAUDE.md` y mandaba el `git status` de HOME. Medido con el CLI real: 8.264 → 5.136 tokens por llamada.
 * La carpeta es un repositorio git vacío propio (si no, el CLI sube hasta el repositorio de HOME, si lo hay). El resto del disco
 * sigue accesible por ruta absoluta con los permisos de siempre (probado). NO se añade HOME con `--add-dir`: el CLI también carga
 * los ajustes de las carpetas añadidas y volvía todo lo de arriba (medido: 7.014 tokens).
 */
export const CARPETA_GENERAL = join(DIR, 'general')

let preparada: Promise<string> | undefined

/** Crea la carpeta (y su repositorio vacío) una vez por arranque. Nunca lanza: sin git, sigue sin repositorio. */
export function prepararCarpetaGeneral(): Promise<string> {
  preparada ??= (async () => {
    await mkdir(CARPETA_GENERAL, { recursive: true })
    if (!(await stat(join(CARPETA_GENERAL, '.git')).then(() => true, () => false))) {
      await new Promise<void>((res) => {
        const hijo = ejecutarArchivo('git', ['init', '-q'], { cwd: CARPETA_GENERAL, timeout: 10_000 }, () => res())
        if (!hijo) res()
      })
    }
    return CARPETA_GENERAL
  })().catch(() => CARPETA_GENERAL)
  return preparada
}

/** Nombre de la carpeta en la que el CLI guarda las sesiones de `cwd` (`<config>/projects/<nombre>/`). */
export const carpetaSesionesCli = (cwd: string): string => cwd.replace(/[^a-zA-Z0-9]/g, '-')

/**
 * El CLI busca la sesión a reanudar en la carpeta de sesiones de `cwd`. Las conversaciones generales anteriores a la carpeta propia
 * están en la de HOME (u otra): se copia (no se mueve) su archivo a la de `cwd` para que `--resume` la encuentre. Devuelve si quedó.
 */
export async function traerSesionACarpeta(sesion: string, raizConfig: string, cwd: string): Promise<boolean> {
  if (!/^[\w-]+$/.test(sesion)) return false
  const proyectos = join(raizConfig, 'projects')
  const destino = join(proyectos, carpetaSesionesCli(cwd))
  const existe = (r: string): Promise<boolean> => stat(r).then(() => true, () => false)
  if (await existe(join(destino, `${sesion}.jsonl`))) return true
  let carpetas: string[]
  try {
    carpetas = await readdir(proyectos)
  } catch {
    return false
  }
  // Primero la de HOME (donde estaban todas las generales), luego cualquier otra.
  const home = carpetaSesionesCli(homedir())
  for (const nombre of [home, ...carpetas.filter((c) => c !== home)]) {
    const origen = join(proyectos, nombre)
    if (nombre === carpetaSesionesCli(cwd) || !(await existe(join(origen, `${sesion}.jsonl`)))) continue
    await mkdir(destino, { recursive: true })
    await cp(join(origen, `${sesion}.jsonl`), join(destino, `${sesion}.jsonl`))
    if (await existe(join(origen, sesion))) await cp(join(origen, sesion), join(destino, sesion), { recursive: true })
    return true
  }
  return false
}
