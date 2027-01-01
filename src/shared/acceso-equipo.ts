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
  /**
   * Landlock dentro del aislamiento (Linux ≥ 6.12 con python3): señales solo a sus propios procesos, sin sockets abstractos de fuera
   * y sin conectar a puertos de depuración. Sin él, bubblewrap sigue funcionando pero un comando puede actuar fuera por esas vías.
   */
  landlock?: { disponible: boolean; motivo?: string }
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
  /** `noPermitible` (solo en `fuera`): por qué su carpeta no se puede añadir como permitida (HOME, raíz…), o nada si se puede. */
  clasificar(ruta: string): Promise<{ clase: ClaseEscritura; ruta: string; motivo?: string; noPermitible?: string }>
  respaldar(ruta: string, herramienta: string): Promise<void>
  /** Comando envuelto para correr aislado, o null si esta ejecución no aísla. */
  /**
   * `extra`: proyectos de otro grupo que la persona autorizó a modificar en esta ejecución; `ajenos`: los demás, de solo lectura
   * (también sin aislamiento, donde haya bubblewrap).
   */
  aislar(comando: string, extra?: readonly string[], ajenos?: readonly string[]): string | null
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
  for (const rel of CARPETAS_SENSIBLES) {
    if (r === unir(h, rel)) return `es ~/${rel}, con datos privados o credenciales`
    if (dentroDe(unir(h, rel), r)) return `contiene ~/${rel}, con datos privados o credenciales`
  }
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

/**
 * Dentro del proyecto, lo que no es «editar el proyecto» (`rel`: ruta relativa a su raíz, con `/`): la configuración interna de git
 * (`.git/config` y `.git/hooks` ejecutan programas en cada `git status` o `commit`, también en los de solo lectura que pasan sin
 * preguntar, y no salen en ningún diff) y los ajustes y ganchos de Claude Code del proyecto (el Asistente los carga: se daría permisos
 * o ganchos a sí mismo). El gancho `acceso.cjs` (SCRIPT_ACCESO) repite esta regla: si cambias una, cambia la otra.
 */
export function motivoProtegidaEnProyecto(rel: string): string | null {
  const partes = rel.split('/').filter(Boolean)
  if (partes.includes('.git')) return 'configuración interna de git del proyecto (sus ganchos y ajustes ejecutan programas)'
  const i = partes.lastIndexOf('.claude')
  const resto = i >= 0 ? partes.slice(i + 1) : []
  if ((resto.length === 1 && /^settings(\.local)?\.json$/.test(resto[0]!)) || resto[0] === 'hooks') return 'ajustes de Claude Code del proyecto (dan permisos y ganchos al Asistente)'
  return null
}

/** Dónde cae una escritura (ruta ya resuelta). El proyecto gana a todo: un worktree puede vivir en `~/.odesk-agent`. */
export function clasificarEscritura(ruta: string, r: RaicesEscritura): { clase: ClaseEscritura; motivo?: string } {
  const n = normalizarRuta(ruta)
  const raiz = r.proyecto.map(normalizarRuta).find((p) => dentroDe(n, p))
  if (raiz !== undefined) {
    const motivo = motivoProtegidaEnProyecto(n.slice(raiz.length))
    return motivo ? { clase: 'protegida', motivo } : { clase: 'proyecto' }
  }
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

export interface GitProtegido {
  /** Carpetas `.git`: se montan sobre sí mismas para que no se puedan renombrar y sustituir por otra. */
  carpetas: string[]
  /** `config`, `hooks/`… (o el archivo `.git` de un worktree): de solo lectura. */
  soloLectura: string[]
}

export interface OpcionesAislamiento {
  bwrap: string
  /** Carpetas que el comando puede escribir (existentes, resueltas). */
  escribibles: string[]
  /** Carpetas que se ven vacías (existentes). */
  ocultarCarpetas: string[]
  /** Archivos que se ven vacíos (existentes). */
  ocultarArchivos: string[]
  /** Sockets o carpetas que siguen visibles aunque su carpeta esté oculta (agente SSH, Wayland, bloqueos de pnpm en `XDG_RUNTIME_DIR`). */
  conservar?: string[]
  /** Variables para el comando (p. ej. el almacén de pnpm). */
  entorno?: Record<string, string>
  /**
   * Configuración y ganchos de git de los repositorios escribibles: se ven, pero no se cambian. Ejecutan programas en cada `git status`
   * o `commit`, también en los que hace la propia app fuera del aislamiento.
   */
  git?: GitProtegido
  /** Carpetas que NO se escriben aunque caigan dentro de una escribible (proyectos de otro grupo sin confirmar). */
  soloLectura?: string[]
  /** python3 con el que se aplica Landlock (`SCRIPT_LANDLOCK`) antes de ejecutar el comando; sin él, solo bubblewrap. */
  landlock?: string
}

/**
 * Puertos TCP a los que un comando aislado no conecta: depuración de Chrome/Electron (9222), inspector de Node (9229) y el Chromium
 * de Playwright de cada conversación (20000–29999, `mcp/config.ts#puertoNavegador`). Sin contraseña: quien llega ahí ejecuta código fuera.
 */
export const PUERTOS_DEPURACION = '9222,9229,20000-29999'

/**
 * Landlock (lo ejecuta python3 dentro de bubblewrap y luego hace `exec` del comando):
 *  - ABI ≥ 6: señales solo a los procesos de este comando y sus hijos (un `kill -USR1` a un Node de fuera abría su inspector
 *    y, con él, ejecutaba código fuera del aislamiento) y sin conectar a sockets abstractos de fuera (X11, D-Bus…);
 *  - ABI ≥ 4: sin conectar por TCP a `PUERTOS_DEPURACION` (Landlock solo sabe permitir puertos: se permiten todos los demás).
 * Si el núcleo no lo admite, avisa por stderr y ejecuta el comando igualmente (el servicio solo lo usa si lo comprobó antes).
 * argv: `<puertos> <programa> <args…>`.
 */
export const SCRIPT_LANDLOCK = `import ctypes, os, struct, sys
def landlock():
    bloqueados = set()
    for tramo in sys.argv[1].split(','):
        a, _, b = tramo.partition('-')
        bloqueados.update(range(int(a), int(b or a) + 1))
    libc = ctypes.CDLL(None, use_errno=True)
    sc = libc.syscall
    sc.restype = ctypes.c_long
    abi = sc(444, None, 0, 1)
    if abi < 4:
        return 'el núcleo no lo admite'
    attr = struct.pack('QQQ', 0, 2, 3) if abi >= 6 else struct.pack('QQ', 0, 2)
    fd = sc(444, attr, len(attr), 0)
    if fd < 0:
        return 'landlock_create_ruleset, errno %d' % ctypes.get_errno()
    regla = ctypes.create_string_buffer(16)
    for puerto in range(65536):
        if puerto not in bloqueados:
            struct.pack_into('QQ', regla, 0, 2, puerto)
            if sc(445, fd, 2, regla, 0):
                return 'landlock_add_rule, errno %d' % ctypes.get_errno()
    libc.prctl(38, 1, 0, 0, 0)
    if sc(446, fd, 0):
        return 'landlock_restrict_self, errno %d' % ctypes.get_errno()
    os.close(fd)
error = landlock()
if error:
    sys.stderr.write('Odesk: sin Landlock (%s)\\n' % error)
os.execv(sys.argv[2], sys.argv[2:])
`

/** Versión de Landlock del núcleo (`-1` si no lo hay): para comprobarlo una vez. */
export const SCRIPT_ABI_LANDLOCK = "import ctypes; s = ctypes.CDLL(None).syscall; s.restype = ctypes.c_long; print(s(444, None, 0, 1))"

/**
 * Descriptores que bubblewrap lee (vacíos, de `/dev/null`) para los archivos tapados: `--ro-bind /dev/null` daba «Permiso denegado»
 * en vez de un archivo vacío (bwrap monta con `nodev`). Del 3 al 9: zsh solo acepta un dígito en `N</dev/null`.
 */
const FD_VACIO = 3
const MAX_FD_VACIO = 9

/**
 * Comando envuelto en bubblewrap: todo el disco en solo lectura, `escribibles` con escritura, lo sensible tapado, la red y los procesos
 * compartidos (los servidores lanzados con `nohup … &` siguen vivos al acabar). Se entra en la carpeta actual del shell del CLI.
 * Las escribibles que caen dentro de una carpeta oculta (un worktree en `~/.odesk-agent`) se vuelven a montar después de taparla,
 * igual que los sockets de `conservar`. Los archivos tapados se ven vacíos y de solo lectura.
 */
/** `[opción, carpeta]` en orden de montaje: la más profunda manda y, a igualdad, la de solo lectura. */
function montajes(escribibles: readonly string[], soloLectura: readonly string[]): [string, string][] {
  const todos: [string, string][] = [
    ...[...new Set(escribibles.map(normalizarRuta))].map((r): [string, string] => ['--bind', r]),
    ...[...new Set(soloLectura.map(normalizarRuta))].map((r): [string, string] => ['--ro-bind-try', r])
  ]
  return todos.sort((a, b) => a[1].length - b[1].length)
}

/**
 * Sin aislamiento pedido: todo se escribe como siempre salvo `soloLectura` (lo hace valer el núcleo, no una revisión del texto).
 * `escribibles`: las carpetas propias que caigan dentro de una de esas.
 */
export function comandoProtegido(comando: string, o: { bwrap: string; soloLectura: readonly string[]; escribibles: readonly string[] }): string {
  const args = ['--bind', '/', '/', '--dev-bind', '/dev', '/dev', '--proc', '/proc']
  for (const [opcion, r] of montajes(o.escribibles, o.soloLectura)) args.push(opcion, r, r)
  return `${citarShell(o.bwrap)} ${args.map(citarShell).join(' ')} --chdir "$PWD" -- /bin/bash -c ${citarShell(comando)}`
}

export function comandoAislado(comando: string, o: OpcionesAislamiento): string {
  const ordenar = (xs: string[]): string[] => [...new Set(xs.map(normalizarRuta))].sort((a, b) => a.length - b.length)
  const ocultas = ordenar(o.ocultarCarpetas)
  const escribibles = ordenar(o.escribibles)
  const tapada = (r: string): boolean => ocultas.some((h) => dentroDe(r, h))
  // `/dev` del equipo (USB para adb, /dev/kvm, GPU) pero `/dev/shm` propio: si no, se podía escribir ahí como en /tmp.
  const args: string[] = ['--ro-bind', '/', '/', '--dev-bind', '/dev', '/dev', '--tmpfs', '/dev/shm', '--proc', '/proc']
  const monta = montajes(o.escribibles, o.soloLectura ?? [])
  for (const [opcion, r] of monta) if (!tapada(r)) args.push(opcion, r, r)
  // El `.git` de un repositorio protegido no se vuelve a abrir.
  const protegida = (r: string): boolean => monta.filter(([, m]) => dentroDe(r, m)).at(-1)?.[0] === '--ro-bind-try'
  // Siempre tapadas, aunque estén dentro de una escribible (un proyecto en HOME no destapa ~/.ssh).
  for (const h of ocultas) args.push('--tmpfs', h)
  const vacios: number[] = []
  for (const f of ordenar(o.ocultarArchivos)) {
    if (tapada(f)) continue
    const fd = FD_VACIO + vacios.length
    if (fd > MAX_FD_VACIO) args.push('--ro-bind', '/dev/null', f) // sin descriptores libres: al menos no se puede leer
    else {
      vacios.push(fd)
      args.push('--ro-bind-data', String(fd), f)
    }
  }
  for (const e of escribibles) if (tapada(e)) args.push('--bind', e, e)
  for (const c of ordenar(o.conservar ?? [])) if (tapada(c)) args.push('--bind', c, c)
  // `-try`: si desaparece entre que se mira y se lanza, no falla el comando.
  for (const c of ordenar(o.git?.carpetas ?? []).filter((r) => !protegida(r))) args.push('--bind-try', c, c)
  for (const c of ordenar(o.git?.soloLectura ?? [])) args.push('--ro-bind-try', c, c)
  for (const [k, v] of Object.entries(o.entorno ?? {})) args.push('--setenv', k, v)
  args.push('--setenv', 'ODESK_AISLADO', '1')
  const datos = vacios.map((fd) => ` ${fd}</dev/null`).join('')
  const landlock = o.landlock ? `${citarShell(o.landlock)} -I -c ${citarShell(SCRIPT_LANDLOCK)} ${PUERTOS_DEPURACION} ` : ''
  return `${citarShell(o.bwrap)} ${args.map(citarShell).join(' ')} --chdir "$PWD" -- ${landlock}/bin/bash -c ${citarShell(comando)}${datos}`
}

/** Para el prompt de sistema (estable mientras no cambie la configuración). */
export function guiaAcceso(c: ConfigAcceso, aisla: boolean, landlock = false): string {
  const lineas = [
    'Acceso al equipo: puedes leer archivos de cualquier carpeta. Para escribir fuera del proyecto con Edit/Write:',
    c.carpetas.length ? `- Carpetas permitidas (se guarda una copia antes de cambiar nada): ${c.carpetas.join(', ')}.` : '- No hay carpetas permitidas fuera del proyecto.',
    '- Fuera de ellas se pregunta al usuario (en modo autónomo se deniega); en carpetas del sistema o de credenciales hace falta su contraseña.'
  ]
  if (aisla)
    lineas.push(
      '- Tus comandos de Bash corren aislados: solo escriben en el proyecto, las carpetas permitidas, /tmp y las cachés de herramientas; el resto da «Read-only file system» y las carpetas de credenciales se ven vacías. No intentes sortearlo: si hace falta escribir en otro sitio, pídele al usuario que añada la carpeta en Ajustes → «Acceso del Asistente».',
      '- La configuración y los ganchos de git (`.git/config`, `.git/hooks`) son de solo lectura en tus comandos: commit, rama, push y pull funcionan (el aviso «no se pudo escribir .git/config» al crear una rama con seguimiento no es un fallo); para añadir un remoto o cambiar la configuración, dile al usuario el comando.'
    )
  if (aisla && landlock)
    lineas.push(
      '- Cada comando solo puede mandar señales a sus propios procesos: un servidor que lanzaste en un comando anterior no lo puedes parar con kill/pkill (dile al usuario cuál es para que lo pare él, o lánzalo y páralo en el mismo comando, p. ej. con `timeout`). Tampoco conectas a los puertos de depuración 9222, 9229 ni 20000–29999.'
    )
  return lineas.join('\n')
}
