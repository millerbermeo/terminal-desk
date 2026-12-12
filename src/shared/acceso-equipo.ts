/**
 * «Acceso al equipo»: hasta dónde llega el Asistente (suscripción) fuera de la carpeta del proyecto, sin darle todo el equipo.
 *  - **Leer** puede en cualquier sitio (lo sensible ya pide la contraseña del equipo: `acceso-sensible.ts`).
 *  - **Escribir** con `Edit`/`Write`: libre en el proyecto (y su grupo); en las carpetas que elija la persona, con copia de respaldo
 *    previa; fuera de ellas, se pregunta cada vez (en «autónomo», se deniega); en carpetas de credenciales o del sistema, contraseña.
 *  - **Bash aislado** (Linux, bubblewrap): el comando ve todo el disco en solo lectura salvo el proyecto, las carpetas permitidas,
 *    los temporales y las cachés de herramientas; las carpetas de credenciales quedan vacías dentro.
 * Lógica pura (sin `node:*`): la usan main, el renderer y las pruebas. Las rutas que llegan aquí ya vienen resueltas (`realpath`).
 */

export type ModoAislamiento = 'apagado' | 'autonomo' | 'siempre'

export interface ConfigAcceso {
  /** Carpetas (absolutas) donde el Asistente puede escribir fuera del proyecto, con respaldo previo de lo que cambie. */
  carpetas: string[]
  /** Cuándo los comandos de `Bash` corren aislados: nunca, solo en modo «Autónomo» o siempre. */
  aislamiento: ModoAislamiento
  /** Copia de cada archivo de fuera del proyecto antes de que el Asistente lo cambie. */
  respaldos: boolean
}

export const CONFIG_ACCESO_INICIAL: ConfigAcceso = { carpetas: [], aislamiento: 'autonomo', respaldos: true }

export const MAX_CARPETAS_ACCESO = 20
/** Archivos más grandes no se copian (se avisa en el índice). */
export const MAX_RESPALDO_BYTES = 10 * 1024 * 1024

export interface DisponibilidadAislamiento {
  disponible: boolean
  /** Por qué no (otro sistema, falta bubblewrap, el kernel no deja crear espacios de nombres…). */
  motivo?: string
}

export interface ResumenRespaldos {
  total: number
  bytes: number
}

export interface EstadoAcceso {
  config: ConfigAcceso
  aislamiento: DisponibilidadAislamiento
  /** Si el aislamiento está pedido pero no se puede aplicar: los comandos corren como siempre. */
  aislamientoActivo: { autonomo: boolean; resto: boolean }
  respaldos: ResumenRespaldos
  carpetaRespaldos: string
}

export interface RespaldoAcceso {
  id: string
  /** Ruta original del archivo. */
  ruta: string
  fecha: string
  tamano: number
  /** El archivo no existía: restaurar lo quita. */
  nuevo: boolean
  /** Demasiado grande para copiarlo: queda anotado, no se puede restaurar. */
  omitido?: boolean
  herramienta: string
  /** Fecha en que se restauró, si se hizo. */
  restaurado?: string
}

export interface OperacionesAcceso {
  estado: { entrada: Record<string, never>; salida: EstadoAcceso }
  guardar: { entrada: { config: ConfigAcceso }; salida: EstadoAcceso }
  elegirCarpeta: { entrada: Record<string, never>; salida: string | null }
  respaldos: { entrada: { limite?: number }; salida: RespaldoAcceso[] }
  restaurar: { entrada: { id: string }; salida: { ruta: string; quitado: boolean } }
}
export type NombreOperacionAcceso = keyof OperacionesAcceso

/** Dónde cae una escritura del Asistente. */
export type ClaseEscritura = 'proyecto' | 'temporal' | 'permitida' | 'protegida' | 'fuera'

/** Lo que la ejecución en curso necesita del servicio (permiso-cli.ts). */
export interface AccesoEjecucion {
  clasificar(ruta: string): Promise<{ clase: ClaseEscritura; ruta: string; motivo?: string }>
  respaldar(ruta: string, herramienta: string): Promise<void>
  /** Comando envuelto para correr aislado, o null si esta ejecución no aísla. */
  aislar(comando: string): string | null
}

/** Carpetas de HOME con credenciales o datos privados: no se escriben, y dentro del aislamiento se ven vacías. */
export const CARPETAS_SENSIBLES = [
  '.ssh',
  '.gnupg',
  '.aws',
  '.azure',
  '.kube',
  '.password-store',
  '.pki',
  '.config/gcloud',
  '.config/gh',
  '.config/google-chrome',
  '.config/chromium',
  '.config/BraveSoftware',
  '.config/microsoft-edge',
  '.mozilla',
  '.local/share/keyrings',
  '.odesk-agent',
  '.claude'
]

/** Archivos de HOME con credenciales: dentro del aislamiento se ven vacíos. `.npmrc` no: lo necesitan las instalaciones privadas. */
export const ARCHIVOS_SENSIBLES = ['.netrc', '.git-credentials', '.pypirc', '.docker/config.json', '.claude.json']

/** Cachés de herramientas que un comando aislado sí puede escribir (instalar dependencias, compilar). */
export const CACHES_ESCRIBIBLES = [
  '.cache',
  '.npm',
  '.local/share/pnpm',
  '.pnpm-store',
  '.yarn',
  '.bun',
  '.cargo/registry',
  '.cargo/git',
  '.gradle',
  '.m2',
  'go/pkg/mod',
  '.expo'
]

/** Carpetas del sistema: ni se eligen como permitidas ni se escriben. */
const SISTEMA = ['/bin', '/boot', '/dev', '/etc', '/lib', '/lib32', '/lib64', '/libx32', '/proc', '/root', '/run', '/sbin', '/snap', '/sys', '/usr', '/var/lib', '/var/run', '/var/log']
const SISTEMA_WINDOWS = ['c:/windows', 'c:/program files', 'c:/program files (x86)', 'c:/programdata']

/** Normaliza separadores, `.` y `..` y quita la barra final. No resuelve enlaces (eso lo hace main). */
export function normalizarRuta(ruta: string): string {
  const r = ruta.replace(/\\/g, '/')
  const unidad = /^[a-zA-Z]:/.test(r) ? r.slice(0, 2).toLowerCase() : ''
  const resto = unidad ? r.slice(2) : r
  const partes: string[] = []
  for (const p of resto.split('/')) {
    if (!p || p === '.') continue
    if (p === '..') partes.pop()
    else partes.push(p)
  }
  return `${unidad}/${partes.join('/')}`
}

const esAbsoluta = (r: string): boolean => r.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(r)
const comparable = (r: string): string => (/^[a-z]:/.test(r) ? r.toLowerCase() : r)

/** `ruta` es `raiz` o está dentro. Ambas normalizadas con `normalizarRuta`. */
export function dentroDe(ruta: string, raiz: string): boolean {
  const a = comparable(ruta)
  const b = comparable(raiz)
  if (b === '/') return a.startsWith('/')
  return a === b || a.startsWith(b + '/')
}

const unir = (home: string, rel: string): string => normalizarRuta(`${home}/${rel}`)

/** Motivo por el que una ruta es de credenciales o del sistema (no se escribe ni se elige), o null. */
export function motivoProtegida(ruta: string, home: string): string | null {
  const r = normalizarRuta(ruta)
  for (const rel of CARPETAS_SENSIBLES) if (dentroDe(r, unir(home, rel))) return `carpeta privada o de credenciales (~/${rel})`
  for (const rel of ARCHIVOS_SENSIBLES) if (r === unir(home, rel)) return `archivo de credenciales (~/${rel})`
  for (const s of SISTEMA) if (dentroDe(r, s)) return `carpeta del sistema (${s})`
  for (const s of SISTEMA_WINDOWS) if (dentroDe(comparable(r), s)) return `carpeta del sistema (${s})`
  return null
}

/** Por qué una carpeta no se puede permitir (raíz, HOME o algo que la contiene, sistema, credenciales), o null si vale. */
export function motivoCarpetaNoValida(carpeta: string, home: string): string | null {
  if (!esAbsoluta(carpeta)) return 'tiene que ser una ruta absoluta'
  const r = normalizarRuta(carpeta)
  const h = normalizarRuta(home)
  if (r === '/' || /^[a-z]:\/$/.test(r)) return 'es la raíz del disco: daría acceso a todo el equipo'
  if (dentroDe(h, r)) return 'es tu carpeta personal o la contiene: elige carpetas concretas'
  for (const rel of CARPETAS_SENSIBLES) if (dentroDe(unir(h, rel), r)) return `contiene ~/${rel}, con datos privados o credenciales`
  return motivoProtegida(r, h)
}

/** Valida lo que llega de la interfaz o del celular. Lanza con un mensaje claro si algo no vale. */
export function validarConfigAcceso(entrada: unknown, home: string): ConfigAcceso {
  if (!entrada || typeof entrada !== 'object') throw new Error('Configuración de acceso no válida.')
  const e = entrada as Record<string, unknown>
  if (!Array.isArray(e.carpetas) || e.carpetas.some((c) => typeof c !== 'string' || !c.trim() || c.length > 4096)) throw new Error('La lista de carpetas no es válida.')
  const aislamiento = e.aislamiento
  if (aislamiento !== 'apagado' && aislamiento !== 'autonomo' && aislamiento !== 'siempre') throw new Error('Modo de aislamiento no válido.')
  if (typeof e.respaldos !== 'boolean') throw new Error('Falta indicar si se hacen copias de respaldo.')
  const carpetas: string[] = []
  for (const c of e.carpetas as string[]) {
    const motivo = motivoCarpetaNoValida(c.trim(), home)
    if (motivo) throw new Error(`«${c}» no se puede permitir: ${motivo}.`)
    const n = normalizarRuta(c.trim())
    // Sin repetidas ni anidadas: si ya está una que la contiene, sobra; si esta contiene otras, las sustituye.
    if (carpetas.some((x) => dentroDe(n, x))) continue
    for (let i = carpetas.length - 1; i >= 0; i--) if (dentroDe(carpetas[i], n)) carpetas.splice(i, 1)
    carpetas.push(n)
  }
  if (carpetas.length > MAX_CARPETAS_ACCESO) throw new Error(`Como mucho ${MAX_CARPETAS_ACCESO} carpetas.`)
  return { carpetas, aislamiento, respaldos: e.respaldos }
}

/** Configuración guardada (tolerante: lo que no se entienda vuelve al valor inicial). */
export function leerConfigGuardada(datos: unknown, home: string): ConfigAcceso {
  try {
    return validarConfigAcceso({ ...CONFIG_ACCESO_INICIAL, ...(datos && typeof datos === 'object' ? datos : {}) }, home)
  } catch {
    return { ...CONFIG_ACCESO_INICIAL }
  }
}

export interface RaicesEscritura {
  home: string
  /** Carpeta de trabajo y las del grupo o adjuntos de la ejecución. */
  proyecto: string[]
  temporales: string[]
  permitidas: string[]
}

/** Dónde cae una escritura (ruta ya resuelta). El proyecto gana a todo: un worktree puede vivir en `~/.odesk-agent`. */
export function clasificarEscritura(ruta: string, r: RaicesEscritura): { clase: ClaseEscritura; motivo?: string } {
  const n = normalizarRuta(ruta)
  if (r.proyecto.some((p) => dentroDe(n, normalizarRuta(p)))) return { clase: 'proyecto' }
  const motivo = motivoProtegida(n, r.home)
  if (motivo) return { clase: 'protegida', motivo }
  if (r.permitidas.some((p) => dentroDe(n, normalizarRuta(p)))) return { clase: 'permitida' }
  if (r.temporales.some((t) => dentroDe(n, normalizarRuta(t)))) return { clase: 'temporal' }
  return { clase: 'fuera' }
}

/** ¿Aísla esta ejecución sus comandos? */
export const aislaEn = (modo: ModoAislamiento, autonomia: string): boolean => modo === 'siempre' || (modo === 'autonomo' && autonomia === 'autonomo')

/** Cita para `sh`/`bash` entre comillas simples. */
export const citarShell = (t: string): string => `'${t.replace(/'/g, `'\\''`)}'`

export interface OpcionesAislamiento {
  bwrap: string
  /** Carpetas que el comando puede escribir (existentes, resueltas). */
  escribibles: string[]
  /** Carpetas que se ven vacías (existentes). */
  ocultarCarpetas: string[]
  /** Archivos que se ven vacíos (existentes). */
  ocultarArchivos: string[]
}

/**
 * Comando envuelto en bubblewrap: todo el disco en solo lectura, `escribibles` con escritura, lo sensible tapado, la red y los procesos
 * compartidos (los servidores lanzados con `nohup … &` siguen vivos al acabar). Se entra en la carpeta actual del shell del CLI.
 * Las escribibles que caen dentro de una carpeta oculta (un worktree en `~/.odesk-agent`) se vuelven a montar después de taparla.
 */
export function comandoAislado(comando: string, o: OpcionesAislamiento): string {
  const ordenar = (xs: string[]): string[] => [...new Set(xs.map(normalizarRuta))].sort((a, b) => a.length - b.length)
  const ocultas = ordenar(o.ocultarCarpetas)
  const escribibles = ordenar(o.escribibles)
  const tapada = (r: string): boolean => ocultas.some((h) => dentroDe(r, h))
  const args: string[] = ['--ro-bind', '/', '/', '--dev-bind', '/dev', '/dev', '--proc', '/proc']
  for (const e of escribibles) if (!tapada(e)) args.push('--bind', e, e)
  // Siempre tapadas, aunque estén dentro de una escribible (un proyecto en HOME no destapa ~/.ssh).
  for (const h of ocultas) args.push('--tmpfs', h)
  for (const f of ordenar(o.ocultarArchivos)) if (!tapada(f)) args.push('--ro-bind', '/dev/null', f)
  for (const e of escribibles) if (tapada(e)) args.push('--bind', e, e)
  args.push('--setenv', 'ODESK_AISLADO', '1')
  return `${citarShell(o.bwrap)} ${args.map(citarShell).join(' ')} --chdir "$PWD" -- /bin/bash -c ${citarShell(comando)}`
}

/** Para el prompt de sistema (estable mientras no cambie la configuración). */
export function guiaAcceso(c: ConfigAcceso, aisla: boolean): string {
  const lineas = [
    'Acceso al equipo: puedes leer archivos de cualquier carpeta. Para escribir fuera del proyecto con Edit/Write:',
    c.carpetas.length ? `- Carpetas permitidas (se guarda una copia antes de cambiar nada): ${c.carpetas.join(', ')}.` : '- No hay carpetas permitidas fuera del proyecto.',
    '- Fuera de ellas se pregunta al usuario (en modo autónomo se deniega); en carpetas del sistema o de credenciales hace falta su contraseña.'
  ]
  if (aisla)
    lineas.push(
      '- Tus comandos de Bash corren aislados: solo escriben en el proyecto, las carpetas permitidas, /tmp y las cachés de herramientas; el resto da «Read-only file system» y las carpetas de credenciales se ven vacías. No intentes sortearlo: si hace falta escribir en otro sitio, pídele al usuario que añada la carpeta en «Acceso al equipo».'
    )
  return lineas.join('\n')
}
