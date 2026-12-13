import { execFile } from 'node:child_process'
import { readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { detectarSecretos } from './secretos'

/**
 * `git remote -v` y `git config --list` son de solo lectura y pasan sin preguntar, pero si la dirección de un remoto lleva dentro un
 * token (`https://usuario:token@…`) lo enseñan entero, y lo que se lee va al modelo. Se mira la configuración de ese repositorio antes
 * de ejecutar el comando: solo si hay algo que enseñar se pide la contraseña del equipo (`hitl/permiso-cli.ts`).
 */

const HASTA_FIN = '[^;&|\\n]*'
const GIT = `\\bgit\\b${HASTA_FIN}`
/** Comandos que imprimen la dirección de los remotos. */
const REMOTOS = new RegExp(`${GIT}\\bremote\\b${HASTA_FIN}(\\s-v\\b|\\s--verbose\\b|\\bshow\\b|\\bget-url\\b)|${GIT}\\bls-remote\\b`)
/** Comandos que imprimen la configuración (entera, o una clave que puede llevar una dirección o una cabecera con credenciales). */
const CONFIG = new RegExp(
  `${GIT}\\bconfig\\b${HASTA_FIN}(\\s(-l|--list|list|--get-regexp|--get-urlmatch|get-urlmatch)\\b|\\s["']?(remote|url|http|submodule|credential)\\.[^\\s"']+["']?\\s*($|[;&|)\\n"'>]))|${GIT}\\bvar\\s+-l\\b`,
  'i'
)
/** El archivo de configuración leído a mano (`cat .git/config`, `grep -r url .git`). */
const ARCHIVO = /(^|[\s'"=/])(\.git\/(modules\/\S*)?config(\.worktree)?|\.git\/?|\.gitconfig|\.config\/git\/config)(?=$|[\s'";&|)])/m
const CARPETA = /(?:\bgit\b[^;&|\n]*?\s-C\s*|\bcd\s+|--git-dir[= ])("[^"]+"|'[^']+'|[^\s;&|)]+)/g

/** Carpetas cuya configuración enseñaría el comando (tal como se escribieron), o `null` si no enseña ninguna. */
export function carpetasConfigGit(comando: string): string[] | null {
  if (!REMOTOS.test(comando) && !CONFIG.test(comando) && !ARCHIVO.test(comando)) return null
  return ['.', ...[...comando.matchAll(CARPETA)].map((m) => m[1]!.replace(/^(["'])(.*)\1$/, '$2'))]
}

const esCredencial = (usuarioInfo: string): boolean => {
  const i = usuarioInfo.indexOf(':')
  if (i >= 0) return usuarioInfo.length > i + 1
  return detectarSecretos(usuarioInfo).length > 0 || /^[A-Za-z0-9_-]{20,}$/.test(usuarioInfo) // `https://<token>@host`
}

/** ¿Hay una credencial en esta salida de `git config --list`? */
export function configConToken(config: string): boolean {
  for (const m of config.matchAll(/\b[a-z][a-z0-9+.-]{1,20}:\/\/([^/@\s]+)@/gi)) if (esCredencial(m[1]!)) return true
  return /\bauthorization:\s*(basic|bearer|token)\s+\S{4,}/i.test(config)
}

const leerConfig = (carpeta: string): Promise<string> =>
  new Promise((fin) =>
    execFile('git', ['-C', carpeta, 'config', '--list'], { timeout: 3000, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, (_err, salida) => fin(String(salida ?? '')))
  )

/** Por qué el comando enseñaría un token guardado en la configuración de git, o `null` si no lo hace. */
export async function motivoTokenGit(comando: string, cwd: string): Promise<string | null> {
  const escritas = carpetasConfigGit(comando)
  if (!escritas) return null
  const carpetas = new Set<string>()
  for (const c of escritas) {
    // Una ruta con variables o comodines (`for d in */; do git -C $d …`) no se puede resolver: se miran también las de dentro.
    if (/[$`*?]/.test(c.replace(/^\$(HOME|\{HOME\})(?=\/|$)/, ''))) {
      for (const d of await readdir(cwd, { withFileTypes: true }).catch(() => [])) if (d.isDirectory() && d.name !== 'node_modules' && carpetas.size < 40) carpetas.add(join(cwd, d.name))
      continue
    }
    const r = c.replace(/^(~|\$HOME|\$\{HOME\})(?=\/|$)/, homedir())
    carpetas.add(isAbsolute(r) ? r : resolve(cwd, r))
  }
  for (const c of carpetas) if (configConToken(await leerConfig(c))) return 'muestra la configuración de git, que lleva dentro un token o una contraseña (en la dirección de un remoto)'
  return null
}
