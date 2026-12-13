import { basename } from 'node:path'

const BINARIOS: Record<string, string> = {
  rm: 'elimina archivos',
  rmdir: 'elimina directorios',
  shred: 'destruye archivos',
  dd: 'escribe bytes sobre archivos o dispositivos',
  mkfs: 'formatea un dispositivo',
  mv: 'mueve o sobrescribe archivos',
  chmod: 'cambia permisos',
  chown: 'cambia propietarios',
  kill: 'termina procesos',
  killall: 'termina procesos',
  pkill: 'termina procesos',
  sudo: 'se ejecuta con privilegios de administrador',
  su: 'cambia de usuario',
  curl: 'accede a la red',
  wget: 'accede a la red',
  ssh: 'accede a otra máquina',
  scp: 'copia archivos a otra máquina',
  rsync: 'sincroniza archivos (puede borrar en destino)'
}

const PUBLICAR = new Set(['publish', 'deploy', 'unpublish'])
const LANZADORES = new Set(['npx', 'pnpx', 'bunx'])
const GESTORES = new Set(['npm', 'pnpm', 'yarn', 'bun'])
/** Subcomandos del gestor de paquetes que ejecutan cualquier programa. */
export const EJECUTA = new Set(['exec', 'dlx', 'x'])

function destructivoGit(args: readonly string[]): string | null {
  // `git -c clave=valor` y similares permiten ejecutar programas arbitrarios (core.pager, alias con «!»…).
  if (args.some((a) => a === '-c' || a.startsWith('--exec-path') || a.startsWith('--config-env') || a === '--upload-pack')) return 'cambia la configuración de git en línea (puede ejecutar programas)'
  // Opciones globales antes del subcomando (`git -C sub push`, `git --no-pager push`, `git --git-dir .git reset --hard`).
  let i = 0
  while (i < args.length && args[i]!.startsWith('-')) i += /^(-C|--git-dir|--work-tree|--namespace)$/.test(args[i]!) ? 2 : 1
  const [sub = '', ...resto] = args.slice(i)
  switch (sub) {
    case 'push':
      return 'sube cambios a un repositorio remoto (push)'
    case 'reset':
      return resto.includes('--hard') ? 'descarta cambios locales (reset --hard)' : null
    case 'clean':
      return 'borra archivos sin seguimiento'
    case 'rebase':
    case 'filter-branch':
      return 'reescribe el historial'
    case 'checkout':
    case 'restore':
      // `git checkout .` (o una ruta) descarta igual que `git checkout -- .`; cambiar de rama no.
      return resto.includes('--') || resto.includes('-f') || resto.includes('--force') || resto.includes('.') || sub === 'restore' ? 'descarta cambios en archivos' : null
    case 'switch':
      return resto.some((a) => a === '-f' || a === '--force' || a === '--discard-changes') ? 'descarta cambios en archivos' : null
    case 'branch':
      return resto.some((a) => /^-[dD]$|^--delete$/.test(a)) ? 'elimina ramas' : null
    case 'stash':
      return resto[0] === 'drop' || resto[0] === 'clear' ? 'descarta cambios guardados' : null
    case 'tag':
      return resto.some((a) => a === '-d') ? 'elimina etiquetas' : null
    case 'worktree':
      return resto[0] === 'remove' ? 'elimina un worktree' : null
    default:
      return null
  }
}

/** Herramientas de la aplicación que publican fuera de la máquina: siempre piden confirmación y nunca se recuerdan ni se permiten por regla. */
const PUBLICAN: Record<string, string> = {
  git_enviar: 'sube commits a un repositorio remoto (push)',
  github_crear_repo: 'crea un repositorio en GitHub',
  github_crear_pr: 'publica un pull request en GitHub',
  github_crear_issue: 'publica una incidencia en GitHub',
  github_comentar: 'publica un comentario en GitHub'
}

/** Herramientas de la aplicación que borran algo que no se recupera: mismo trato (confirmación siempre, también en «Autónomo»). */
const BORRAN: Record<string, string> = {
  credenciales_eliminar: 'elimina una credencial de prueba guardada en este equipo'
}

/** Nombre de una herramienta de la app tal como la llama el CLI (`mcp__odesk__x`) o el núcleo (`x`). */
const sinPrefijoOdesk = (h: string): string => (h.startsWith('mcp__odesk__') ? h.slice('mcp__odesk__'.length) : h)

/** Motivo por el que una llamada es destructiva o sale de la máquina (siempre exige confirmación explícita). */
export function esDestructiva(herramienta: string, entrada: Record<string, unknown>): string | null {
  if (Object.hasOwn(PUBLICAN, herramienta)) return PUBLICAN[herramienta]!
  const propia = sinPrefijoOdesk(herramienta)
  if (Object.hasOwn(BORRAN, propia)) return BORRAN[propia]!
  if (herramienta === 'ejecutar_comando') {
    const bin = basename(String(entrada.comando ?? ''))
    const args = Array.isArray(entrada.args) ? entrada.args.map(String) : []
    // `npx rm …`, `pnpm exec rm …`, `yarn dlx …`: cuenta el programa de dentro (una regla `pnpm *` no debe taparlo).
    const salto = LANZADORES.has(bin) ? 0 : GESTORES.has(bin) && EJECUTA.has(args[0] ?? '') ? 1 : -1
    if (salto >= 0) {
      const resto = args.slice(salto)
      const k = resto.findIndex((a) => !a.startsWith('-'))
      if (k >= 0) return esDestructiva('ejecutar_comando', { comando: resto[k], args: resto.slice(k + 1) })
    }
    if (bin === 'git') return destructivoGit(args)
    if (/^mkfs(\.|$)/.test(bin)) return BINARIOS.mkfs!
    if (['npm', 'pnpm', 'yarn', 'cargo', 'docker'].includes(bin) && args.some((a) => PUBLICAR.has(a) || a === 'push')) return 'publica artefactos'
    return BINARIOS[bin] ?? null
  }
  if (herramienta.startsWith('mcp__') && /delete|remove|drop|destroy|truncate|push|publish|kill|reset/i.test(herramienta)) {
    return 'herramienta externa potencialmente destructiva'
  }
  return null
}
