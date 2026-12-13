import { homedir } from 'node:os'

/**
 * Modo «Autónomo» del Asistente (suscripción): nadie confirma los comandos, así que se aprueban solos SALVO lo catastrófico o
 * irreversible fuera del proyecto. Las reglas de prefijo del CLI (`Bash(git push --force:*)`) no bastan: cambiar el orden de los
 * argumentos (`git push origin main --force`), encadenar (`cd x && sudo …`) o envolver (`bash -c "…"`) las saltaba.
 * Aquí se analiza la línea entera: cada tramo de una cadena, lo que va dentro de `bash -c`/`eval`, y las opciones en cualquier orden.
 */

/** Separa en palabras respetando comillas simples y dobles (suficiente para decidir; no es un intérprete de shell). */
export function palabras(tramo: string): string[] {
  const r: string[] = []
  let actual = ''
  let comilla: '"' | "'" | null = null
  let hay = false
  for (let i = 0; i < tramo.length; i++) {
    const c = tramo[i]!
    if (comilla) {
      if (c === comilla) comilla = null
      else if (c === '\\' && comilla === '"' && i + 1 < tramo.length) actual += tramo[++i]
      else actual += c
      continue
    }
    if (c === '"' || c === "'") {
      comilla = c
      hay = true
    } else if (/\s/.test(c)) {
      if (hay || actual) r.push(actual)
      actual = ''
      hay = false
    } else {
      actual += c
      hay = true
    }
  }
  if (hay || actual) r.push(actual)
  return r
}

/** Tramos de una línea: `a && b || c; d | e`, subshells `$( … )` y `( … )`, y saltos de línea. */
function tramos(linea: string): string[] {
  const fuera: string[] = []
  let actual = ''
  let comilla: '"' | "'" | null = null
  for (let i = 0; i < linea.length; i++) {
    const c = linea[i]!
    if (comilla) {
      if (c === comilla) comilla = null
      actual += c
      continue
    }
    if (c === '"' || c === "'") {
      comilla = c
      actual += c
      continue
    }
    const dos = linea.slice(i, i + 2)
    if (dos === '${') {
      // `${VAR}` es una variable, no un bloque
      const fin = linea.indexOf('}', i)
      const hasta = fin < 0 ? linea.length : fin + 1
      actual += linea.slice(i, hasta)
      i = hasta - 1
      continue
    }
    if (dos === '&&' || dos === '||' || dos === '$(') {
      fuera.push(actual)
      actual = ''
      i++
      continue
    }
    if (c === ';' || c === '|' || c === '&' || c === '\n' || c === '(' || c === ')' || c === '`' || c === '{' || c === '}') {
      fuera.push(actual)
      actual = ''
      continue
    }
    actual += c
  }
  fuera.push(actual)
  return fuera.map((t) => t.trim()).filter(Boolean)
}

const ENVOLTORIOS = new Set(['env', 'nohup', 'time', 'nice', 'ionice', 'timeout', 'command', 'builtin', 'exec', 'xargs', 'stdbuf', 'unbuffer'])
const PRIVILEGIOS = new Set(['sudo', 'su', 'doas', 'pkexec', 'run0'])
const APAGAR = new Set(['shutdown', 'reboot', 'poweroff', 'halt'])
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish'])
const LANZADORES = new Set(['npx', 'pnpx', 'bunx'])
const GESTORES = new Set(['npm', 'pnpm', 'yarn', 'bun'])
const EJECUTA = new Set(['exec', 'dlx', 'x'])

/** Quita asignaciones (`FOO=1 cmd`) y envoltorios (`env`, `nohup`, `timeout 5`…) para llegar al programa de verdad. */
function programa(p: string[]): string[] {
  let i = 0
  for (;;) {
    while (i < p.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(p[i]!)) i++
    const nombre = (p[i] ?? '').split('/').pop() ?? ''
    // `npx x`, `pnpm exec x`, `yarn dlx x`: el programa de verdad es el de dentro.
    const gestor = LANZADORES.has(nombre) ? 1 : GESTORES.has(nombre) && EJECUTA.has(p[i + 1] ?? '') ? 2 : 0
    if (gestor) {
      i += gestor
      while (i < p.length && p[i]!.startsWith('-')) i++
      continue
    }
    if (!ENVOLTORIOS.has(nombre)) break
    i++
    // opciones y argumentos del envoltorio (`timeout 10`, `nice -n 5`, `env -i`)
    while (i < p.length && (/^-/.test(p[i]!) || /^\d+[smhd]?$/.test(p[i]!))) i++
  }
  return p.slice(i)
}

/** Carpeta personal, normalizada. */
const casa = (): string => normalizar(homedir())

/** Ruta absoluta sin `.`, `..` ni barras repetidas ni finales (sin tocar el disco). */
function normalizar(ruta: string): string {
  const partes: string[] = []
  for (const p of ruta.split('/')) {
    if (!p || p === '.') continue
    if (p === '..') partes.pop()
    else partes.push(p)
  }
  return '/' + partes.join('/')
}

/**
 * Destino de un borrado que no es del proyecto: la raíz, el HOME (también por su ruta absoluta o `~usuario`) o lo que lo contiene,
 * una carpeta del sistema de primer nivel, o hacia arriba fuera del proyecto. Un `/*` o `/.` final cuenta como la carpeta entera.
 */
function destinoCatastrofico(arg: string): boolean {
  if (/^~[A-Za-z0-9._-]*(\/(\*|\.\*?)?)?$/.test(arg)) return true // ~, ~/, ~/*, ~/., ~otra
  if (/^\.\.(\/\.\.)*(\/(\*|\.\*?)?)?$/.test(arg)) return true // fuera del proyecto hacia arriba: .., ../.., ../*
  const conCasa = arg.replace(/^(~|\$HOME|\$\{HOME\})(?=\/|$)/, casa())
  if (!conCasa.startsWith('/')) return false
  const sinComodin = conCasa.replace(/\/\*$/, '/')
  const r = normalizar(sinComodin)
  const h = casa()
  if (r === '/' || /^\/[^/]+$/.test(r)) return true // raíz, /usr, /etc, /home …
  if (r === h || h.startsWith(r + '/')) return true // el HOME o algo que lo contiene
  if (/^\/(home|Users)\/[^/]+$/.test(r)) return true // el HOME de otra persona
  return false
}

/** `rm -r` de todo lo que hay en la carpeta actual (`*`, `.`, `./*`, `.*`). */
const todoLoDeAqui = (arg: string): boolean => /^(\.\/?)?(\*|\.\*?)$|^\.\/\.?\*$/.test(arg)

/** ¿Un `cd` lleva a la raíz, al HOME o a una carpeta del sistema? (`cd` solo va al HOME). */
function cdCatastrofico(p: string[]): boolean | null {
  const q = programa(p)
  if ((q[0] ?? '') !== 'cd') return null
  const destino = q.slice(1).find((a) => !a.startsWith('-'))
  return destino === undefined || destinoCatastrofico(destino)
}

function motivoDe(p: string[], profundidad: number, enCarpetaCatastrofica = false): string | null {
  const q = programa(p)
  const nombre = (q[0] ?? '').split('/').pop() ?? ''
  const args = q.slice(1)
  if (!nombre) return null
  if (PRIVILEGIOS.has(nombre)) return 'se ejecuta con privilegios de administrador (sudo/su)'
  if (APAGAR.has(nombre) || (nombre === 'init' && /^[06]$/.test(args[0] ?? '')) || (nombre === 'systemctl' && /^(poweroff|reboot|halt)$/.test(args[0] ?? ''))) return 'apaga o reinicia el equipo'
  if (/^mkfs(\.|$)/.test(nombre) || nombre === 'fdisk' || nombre === 'parted' || nombre === 'wipefs') return 'formatea o reparticiona un disco'
  if (nombre === 'dd' && args.some((a) => /^of=\/dev\//.test(a))) return 'escribe directamente sobre un dispositivo'
  if (nombre === 'rm' || nombre === 'rmdir' || nombre === 'shred') {
    const opciones = args.filter((a) => a.startsWith('-')).join(' ')
    const recursivo = /(^|\s)-[a-zA-Z]*[rR]|--recursive/.test(opciones) || nombre === 'shred'
    const destinos = args.filter((a) => !a.startsWith('-'))
    if (recursivo && destinos.some(destinoCatastrofico)) return 'borra la raíz, el HOME o una carpeta del sistema'
    if (recursivo && enCarpetaCatastrofica && destinos.some(todoLoDeAqui)) return 'borra todo lo de la raíz, el HOME o una carpeta del sistema (tras un `cd`)'
    if (args.includes('--no-preserve-root')) return 'borra sin proteger la raíz'
  }
  if (nombre === 'find') {
    // Las rutas van antes de la expresión (lo primero que empieza por `-`, `(` o `!`).
    const fin = args.findIndex((a) => /^[-(!]/.test(a))
    const rutas = fin < 0 ? args : args.slice(0, fin)
    const borra = args.includes('-delete') || args.some((a, i) => /^-(exec|execdir|ok|okdir)$/.test(a) && /^(rm|rmdir|shred)$/.test((args[i + 1] ?? '').split('/').pop() ?? ''))
    if (borra && (rutas.some(destinoCatastrofico) || (enCarpetaCatastrofica && (rutas.length === 0 || rutas.includes('.'))))) return 'borra la raíz, el HOME o una carpeta del sistema (find)'
  }
  if ((nombre === 'chmod' || nombre === 'chown') && args.some((a) => /^-[a-zA-Z]*R/.test(a) || a === '--recursive') && args.some((a) => !a.startsWith('-') && destinoCatastrofico(a)))
    return 'cambia permisos de todo el sistema o del HOME'
  if (nombre === 'git') {
    // Opciones globales con valor (`git -C dir push`, `git -c k=v push`): su valor no es el subcomando.
    let sub = 0
    while (sub < args.length && args[sub]!.startsWith('-')) sub += /^(-C|-c|--git-dir|--work-tree|--namespace|--exec-path)$/.test(args[sub]!) ? 2 : 1
    if (args[sub] === 'push') {
      const resto = args.slice(sub + 1)
      if (resto.some((a) => /^--force(-with-lease(=.*)?|-if-includes)?$/.test(a) || a === '-f' || /^-[a-zA-Z]*f[a-zA-Z]*$/.test(a) || a === '--mirror' || (a.startsWith('+') && a.length > 1)))
        return 'reescribe el historial del remoto (push forzado)'
    }
  }
  if ((SHELLS.has(nombre) || nombre === 'eval') && profundidad < 3) {
    const i = args.indexOf('-c')
    const codigo = nombre === 'eval' ? args.join(' ') : i >= 0 ? args[i + 1] : undefined
    if (codigo) return motivoBloqueoAutonomo(codigo, profundidad + 1)
  }
  return null
}

/** Motivo por el que un comando NO se ejecuta solo en modo autónomo (null = se aprueba). */
export function motivoBloqueoAutonomo(linea: string, profundidad = 0): string | null {
  const texto = String(linea ?? '')
  if (/:\s*\(\s*\)\s*\{[^}]*:\s*\|\s*:/.test(texto)) return 'bomba de procesos'
  // Descargar y ejecutar a ciegas: `curl … | sh`, `wget -O- … | bash`.
  if (/\b(curl|wget)\b[^|]*\|\s*(sudo\s+)?(ba|z|da|k)?sh\b/.test(texto)) return 'descarga y ejecuta código de internet sin revisarlo'
  if (/>\s*\/dev\/(sd|nvme|hd|mmcblk|disk)/.test(texto)) return 'escribe directamente sobre un disco'
  // Un `cd` a la raíz o al HOME hace catastrófico un `rm -rf *` posterior en la misma línea.
  let enCarpetaCatastrofica = false
  for (const t of tramos(texto)) {
    const p = palabras(t)
    const cd = cdCatastrofico(p)
    if (cd !== null) enCarpetaCatastrofica = cd
    const m = motivoDe(p, profundidad, enCarpetaCatastrofica)
    if (m) return m
  }
  return null
}

/**
 * Gancho `PreToolUse` de Bash para las terminales ✦ que trabajan sin confirmar (grupos: `--allowedTools Bash`). Allí no hay canal de
 * permisos con la app, así que el propio Claude Code pregunta al gancho. Solo actúa con `ODESK_GUARDIA_AUTONOMA=1` (lo pone la app
 * en esas terminales): si la persona está aprobando cada comando, no se le bloquea nada. Devuelve el JSON de respuesta o nada.
 */
export function respuestaGanchoBash(entrada: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (env.ODESK_GUARDIA_AUTONOMA !== '1') return undefined
  let j: { tool_name?: unknown; tool_input?: { command?: unknown } }
  try {
    j = JSON.parse(entrada) as typeof j
  } catch {
    return undefined
  }
  if (j.tool_name !== 'Bash' || typeof j.tool_input?.command !== 'string') return undefined
  const motivo = motivoBloqueoAutonomo(j.tool_input.command)
  if (!motivo) return undefined
  return JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: `Odesk lo bloquea en modo sin confirmación: ${motivo}. Si de verdad hace falta, explica al usuario qué comando debe ejecutar él.`
    }
  })
}
