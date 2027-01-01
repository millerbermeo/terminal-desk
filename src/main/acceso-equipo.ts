import { randomUUID, createHash } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { appendFile, chmod, copyFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import {
  ARCHIVOS_SENSIBLES,
  CACHES_ESCRIBIBLES,
  CARPETAS_SENSIBLES,
  CONFIG_ACCESO_INICIAL,
  MAX_RESPALDO_BYTES,
  SCRIPT_ABI_LANDLOCK,
  aislaEn,
  clasificarEscritura,
  comandoAislado, comandoProtegido,
  guiaAcceso,
  leerConfigGuardada,
  motivoCarpetaNoValida,
  validarConfigAcceso,
  type AccesoEjecucion,
  type ConfigAcceso,
  type DisponibilidadAislamiento,
  type EstadoAcceso,
  type GitProtegido,
  type RespaldoAcceso
} from '@shared/acceso-equipo'
import { comando, materializarPlugin } from './guardia'
import { ejecutarArchivo } from './plataforma'

/**
 * Gancho `PreToolUse` del plugin «odesk-acceso» (CommonJS, sin dependencias):
 *  - `Edit`/`Write`/`MultiEdit`/`NotebookEdit` fuera de la carpeta de trabajo → «ask», para que la decisión (y la copia de respaldo)
 *    la tome `permiso-cli.ts` con la configuración de «Acceso al equipo». Dentro de la carpeta no interviene.
 *  - `Bash` (solo si la ejecución aísla) → «ask» siempre: así ningún comando se salta el envoltorio de bubblewrap, ni siquiera los
 *    que el `.claude/settings.json` del proyecto permite.
 * Falla cerrado: ante cualquier error, o sin `node`, contesta «ask».
 */
export const SCRIPT_ACCESO = `'use strict'
const fs = require('fs')
const path = require('path')

function responder(obj) {
  if (obj) process.stdout.write(JSON.stringify(obj))
  process.exit(0)
}
function preguntar(motivo) {
  responder({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: 'Odesk: ' + motivo } })
}
// Ruta real del antepasado que existe + lo que falta (un enlace simbólico dentro del proyecto no lleva fuera sin que se note).
function real(r) {
  let actual = path.resolve(r)
  const resto = []
  for (;;) {
    try {
      return path.join(fs.realpathSync.native(actual), ...resto.reverse())
    } catch (e) {
      const padre = path.dirname(actual)
      if (padre === actual) return path.resolve(r)
      resto.push(path.basename(actual))
      actual = padre
    }
  }
}
const dentro = (r, raiz) => {
  const rel = path.relative(raiz, r)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

function principal(ev) {
  if (ev.tool_name === 'Bash') return preguntar('el comando se ejecuta aislado.')
  const e = ev.tool_input || {}
  const ruta = typeof e.file_path === 'string' ? e.file_path : typeof e.notebook_path === 'string' ? e.notebook_path : ''
  if (!ruta) return preguntar('edición sin ruta.')
  const cwd = ev.cwd || process.cwd()
  const destino = real(path.resolve(cwd, ruta))
  const raiz = real(cwd)
  if (!dentro(destino, raiz)) return preguntar('«' + ruta + '» está fuera de la carpeta del proyecto.')
  // Misma regla que motivoProtegidaEnProyecto (shared/acceso-equipo.ts): git interno y ajustes/ganchos de Claude Code.
  const partes = path.relative(raiz, destino).split(path.sep).filter(Boolean)
  const i = partes.lastIndexOf('.claude')
  const resto = i >= 0 ? partes.slice(i + 1) : []
  if (partes.includes('.git') || (resto.length === 1 && /^settings(\\.local)?\\.json$/.test(resto[0])) || resto[0] === 'hooks')
    return preguntar('«' + ruta + '» es configuración de git o de Claude Code del proyecto.')
  responder()
}

let crudo = ''
process.stdin.setEncoding('utf8') // un trozo puede acabar a mitad de un carácter (una ruta con acentos salía con «�»)
process.stdin.on('data', (d) => (crudo += d))
process.stdin.on('end', () => {
  try {
    principal(JSON.parse(crudo))
  } catch (e) {
    preguntar('no se pudo revisar la ruta.')
  }
})
`

const SIN_NODE = JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: 'Odesk: no hay node para revisar la ruta.' } })
/** Igual que los de la guardia, pero sin `node` pregunta en vez de dejar pasar. */
const comandoAcceso = (): string => comando('acceso.cjs').replace('command -v node >/dev/null 2>&1 || exit 0;', `command -v node >/dev/null 2>&1 || { printf '%s' '${SIN_NODE}'; exit 0; };`)

/** Archivos del plugin. Con `bash`, el gancho también obliga a pasar cada comando por el permiso de la app (para aislarlo). */
export function archivosAcceso(bash: boolean): Record<string, string> {
  const gancho = [{ type: 'command', command: comandoAcceso(), timeout: 10 }]
  return {
    '.claude-plugin/plugin.json':
      JSON.stringify({ name: 'odesk-acceso', version: '1.0.0', description: 'Limita dónde escribe el Asistente fuera del proyecto y aísla sus comandos', author: { name: 'Odesk Code' } }, null, 2) + '\n',
    'hooks/hooks.json':
      JSON.stringify(
        { description: 'Acceso al equipo de Odesk Code', hooks: { PreToolUse: [{ matcher: 'Edit|Write|MultiEdit|NotebookEdit', hooks: gancho }, ...(bash ? [{ matcher: 'Bash', hooks: gancho }] : [])] } },
        null,
        2
      ) + '\n',
    'hooks/acceso.cjs': SCRIPT_ACCESO
  }
}

/** Carpeta o archivo real (un enlace simbólico no se tapa: bubblewrap fallaría al montar encima). */
function tipo(ruta: string): 'carpeta' | 'archivo' | null {
  try {
    const s = lstatSync(ruta)
    return s.isDirectory() ? 'carpeta' : s.isFile() ? 'archivo' : null
  } catch {
    return null
  }
}

/**
 * Carpeta de sesión del usuario (`XDG_RUNTIME_DIR`, `/run/user/<uid>`): dentro del aislamiento se ve vacía y escribible (tmpfs propio).
 * Tiene el bus de D-Bus y el socket de systemd (`systemd-run --user` ejecutaba cualquier cosa FUERA del aislamiento), el llavero, el
 * agente de GPG… y pnpm guarda ahí sus bloqueos (de solo lectura, `pnpm install` fallaba con «Read-only file system»). Siguen visibles
 * el agente SSH (git por SSH) y Wayland (apps con ventana).
 */
export function carpetaDeSesion(env: NodeJS.ProcessEnv = process.env): { carpeta: string | null; conservar: string[] } {
  const uid = typeof process.getuid === 'function' ? process.getuid() : null
  const dato = env.XDG_RUNTIME_DIR || (uid !== null ? `/run/user/${uid}` : '')
  const carpeta = dato && isAbsolute(dato) && tipo(dato) === 'carpeta' ? resolverReal(dato) : null
  if (!carpeta) return { carpeta: null, conservar: [] }
  const wayland = env.WAYLAND_DISPLAY ? (isAbsolute(env.WAYLAND_DISPLAY) ? env.WAYLAND_DISPLAY : join(carpeta, env.WAYLAND_DISPLAY)) : ''
  // Bloqueos de pnpm (`pnpm-store-operation-locks-<uid>`, `pnpm-dir-locks-<uid>`): compartidos con los pnpm de fuera, que usan el mismo almacén.
  let pnpm: string[] = []
  try {
    pnpm = readdirSync(carpeta)
      .filter((n) => n.startsWith('pnpm-') && n.includes('lock'))
      .map((n) => join(carpeta, n))
      .filter((r) => tipo(r) === 'carpeta')
  } catch {
    /* sin permiso para listar: sin bloqueos compartidos */
  }
  const conservar = [env.SSH_AUTH_SOCK ?? '', wayland, ...pnpm].filter((r) => r && isAbsolute(r) && existsSync(r)).map(resolverReal)
  return { carpeta, conservar }
}

const MAX_REPOS = 60

/**
 * Lo de git que un comando aislado no puede cambiar en estas carpetas y hasta dos niveles por debajo (una carpeta con varios repositorios
 * dentro), con sus submódulos. Un repositorio creado por el propio comando queda protegido a partir del siguiente.
 */
export function gitProtegido(raices: readonly string[]): GitProtegido {
  const r: GitProtegido = { carpetas: [], soloLectura: [] }
  const vistas = new Set<string>()
  const proteger = (git: string): void => {
    for (const n of ['config', 'config.worktree', 'hooks']) if (tipo(join(git, n))) r.soloLectura.push(join(git, n))
  }
  /** `.git/modules/<nombre>`: el nombre de un submódulo puede llevar barras. */
  const submodulos = (carpeta: string, nivel: number): void => {
    for (const d of subcarpetas(carpeta)) {
      if (tipo(join(carpeta, d, 'config')) === 'archivo') {
        proteger(join(carpeta, d))
        submodulos(join(carpeta, d, 'modules'), 0)
      } else if (nivel < 3) submodulos(join(carpeta, d), nivel + 1)
    }
  }
  const mirar = (carpeta: string, nivel: number): void => {
    if (vistas.has(carpeta) || r.carpetas.length >= MAX_REPOS) return
    vistas.add(carpeta)
    const git = join(carpeta, '.git')
    const que = tipo(git)
    if (que === 'archivo') r.soloLectura.push(git) // worktree o submódulo: dice dónde está su repositorio
    else if (que === 'carpeta') {
      r.carpetas.push(git)
      proteger(git)
      submodulos(join(git, 'modules'), 0)
    }
    if (nivel < 2) for (const d of subcarpetas(carpeta)) if (d !== 'node_modules' && !d.startsWith('.')) mirar(join(carpeta, d), nivel + 1)
  }
  for (const raiz of raices) mirar(raiz, 0)
  return r
}

/** Subcarpetas reales (sin enlaces). */
function subcarpetas(ruta: string): string[] {
  try {
    return readdirSync(ruta, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
  } catch {
    return []
  }
}

/**
 * Variables para los comandos aislados. Dentro, el proyecto es un montaje aparte y no admite enlaces duros con el almacén global
 * de pnpm: pnpm creaba otro en `node_modules/.pnpm-store` y lo descargaba todo de nuevo. Con `pnpm_config_store_dir` usa el de
 * siempre (`~/.local/share/pnpm/store`, escribible) copiando en vez de enlazar. No se toca si ya está elegido en el entorno o en la
 * configuración global de pnpm o npm.
 */
export function entornoAislado(home: string, env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  if (['pnpm_config_store_dir', 'PNPM_CONFIG_STORE_DIR', 'npm_config_store_dir', 'NPM_CONFIG_STORE_DIR'].some((k) => env[k])) return {}
  const almacen = join(home, '.local', 'share', 'pnpm', 'store')
  if (tipo(almacen) !== 'carpeta') return {}
  for (const rc of [join(env.XDG_CONFIG_HOME && isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : join(home, '.config'), 'pnpm', 'rc'), join(home, '.npmrc')]) {
    try {
      if (/^\s*store-dir\s*=/im.test(readFileSync(rc, 'utf8'))) return {}
    } catch {
      /* no existe */
    }
  }
  return { pnpm_config_store_dir: almacen }
}

/** Ruta real del antepasado que existe + el resto (para archivos que aún no existen). */
export function resolverReal(ruta: string): string {
  let actual = resolve(ruta)
  const resto: string[] = []
  for (;;) {
    try {
      return join(realpathSync.native(actual), ...resto.reverse())
    } catch {
      const padre = dirname(actual)
      if (padre === actual) return resolve(ruta)
      resto.push(basename(actual))
      actual = padre
    }
  }
}

interface LineaIndice {
  id: string
  ruta: string
  fecha: string
  tamano: number
  nuevo: boolean
  omitido?: boolean
  herramienta: string
  sha?: string
  /** Permisos que tenía (las copias se guardan en 0600). */
  modo?: number
}
type Linea = LineaIndice | { restaurado: string; fecha: string }

const DIAS_RESPALDO = 30
const MAX_TOTAL_RESPALDOS = 500 * 1024 * 1024

export interface OpcionesServicioAcceso {
  /** Carpeta de datos (`~/.odesk-agent`). */
  dir: string
  home?: string
  /** Para las pruebas: ruta de bwrap o `null` para simular que no está. */
  bwrap?: string | null
  /** Para las pruebas: ruta de python3 (para Landlock) o `null` para simular que no está. */
  python?: string | null
}

/** Lo que se comprueba una vez: bubblewrap y, dentro, Landlock con python3. */
type Disponibilidad = DisponibilidadAislamiento & { ruta?: string; python?: string }

/**
 * «Acceso al equipo»: configuración (`acceso-equipo.json`, personal de la cuenta), copias de respaldo (`respaldos/`), disponibilidad
 * de bubblewrap y lo que cada ejecución del Asistente necesita (`paraEjecucion`).
 */
export class ServicioAcceso {
  private readonly dir: string
  private readonly home: string
  private config: ConfigAcceso | undefined
  private disponibilidad: Promise<Disponibilidad> | undefined
  private cola: Promise<unknown> = Promise.resolve()
  private ultimaLimpieza = 0

  constructor(private readonly o: OpcionesServicioAcceso) {
    this.dir = o.dir
    this.home = resolverReal(o.home ?? homedir())
  }

  private get archivoConfig(): string {
    return join(this.dir, 'acceso-equipo.json')
  }
  get carpetaRespaldos(): string {
    return join(this.dir, 'respaldos')
  }
  private get indice(): string {
    return join(this.carpetaRespaldos, 'indice.jsonl')
  }

  private enCola<T>(f: () => Promise<T>): Promise<T> {
    const r = this.cola.then(f, f)
    this.cola = r.catch(() => undefined)
    return r
  }

  async leer(): Promise<ConfigAcceso> {
    if (this.config) return this.config
    let datos: unknown = CONFIG_ACCESO_INICIAL
    try {
      datos = JSON.parse(await readFile(this.archivoConfig, 'utf8'))
    } catch {
      /* primera vez: valores iniciales */
    }
    this.config = leerConfigGuardada(datos, this.home)
    return this.config
  }

  /** Lo último leído (síncrono, para envolver comandos); antes de leer, los valores iniciales sin carpetas. */
  private actual(): ConfigAcceso {
    return this.config ?? CONFIG_ACCESO_INICIAL
  }

  async guardar(entrada: unknown): Promise<EstadoAcceso> {
    const base = validarConfigAcceso(entrada, this.home)
    // Rutas reales: un enlace a una carpeta prohibida no vale. Se vuelve a validar con ellas.
    const carpetas: string[] = []
    for (const c of base.carpetas) {
      const s = await stat(c).catch(() => null)
      if (!s?.isDirectory()) throw new Error(`«${c}» no existe o no es una carpeta.`)
      carpetas.push(realpathSync.native(c))
    }
    const config = validarConfigAcceso({ ...base, carpetas }, this.home)
    await this.enCola(async () => {
      await mkdir(this.dir, { recursive: true })
      const tmp = `${this.archivoConfig}.${randomUUID().slice(0, 6)}.tmp`
      await writeFile(tmp, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 })
      await rename(tmp, this.archivoConfig)
    })
    this.config = config
    return this.estado()
  }

  /**
   * bubblewrap: solo Linux, y se prueba de verdad (con AppArmor puede estar instalado y no dejar crear espacios de nombres).
   * Landlock se mira dentro del propio aislamiento con python3: ABI ≥ 6 cubre señales, sockets abstractos y puertos; 4 y 5, solo puertos.
   */
  aislamiento(): Promise<Disponibilidad> {
    if (this.disponibilidad) return this.disponibilidad
    let cortada = false // por el tope de tiempo o una señal: no dice nada de bubblewrap
    const comprobacion = (async (): Promise<Disponibilidad> => {
      if (process.platform !== 'linux') return { disponible: false, motivo: 'El aislamiento de comandos solo está disponible en Linux.' }
      const ruta = this.o.bwrap === undefined ? ['/usr/bin/bwrap', '/bin/bwrap', '/usr/local/bin/bwrap'].find((r) => existsSync(r)) : (this.o.bwrap ?? undefined)
      if (!ruta) return { disponible: false, motivo: 'Falta bubblewrap: instálalo con «sudo apt install bubblewrap» (o el gestor de tu distribución).' }
      const base = ['--ro-bind', '/', '/', '--dev-bind', '/dev', '/dev', '--proc', '/proc', '--']
      const correr = (args: string[]): Promise<{ error: string | null; salida: string }> =>
        new Promise((fin) =>
          ejecutarArchivo(ruta, [...base, ...args], { timeout: 5000 }, (err, salida, stderr) => {
            cortada ||= Boolean(err?.killed || err?.signal)
            fin({ error: err ? (String(stderr).trim() || err.message).slice(0, 300) : null, salida: String(salida) })
          })
        )
      const { error } = await correr(['/bin/true'])
      if (error) return { disponible: false, motivo: `bubblewrap no funciona en este equipo: ${error}` }
      const python = this.o.python === undefined ? ['/usr/bin/python3', '/bin/python3', '/usr/local/bin/python3'].find((r) => existsSync(r)) : (this.o.python ?? undefined)
      if (!python) return { disponible: true, ruta, landlock: { disponible: false, motivo: 'falta python3' } }
      const r = await correr([python, '-I', '-c', SCRIPT_ABI_LANDLOCK])
      const abi = r.error ? -1 : Number.parseInt(r.salida.trim(), 10)
      if (!(abi >= 4)) return { disponible: true, ruta, landlock: { disponible: false, motivo: 'el núcleo no tiene Landlock con red (Linux 6.7 o posterior)' } }
      if (abi < 6) return { disponible: true, ruta, python, landlock: { disponible: false, motivo: 'solo protege los puertos de depuración: las señales necesitan Linux 6.12 o posterior' } }
      return { disponible: true, ruta, python, landlock: { disponible: true } }
    })()
    this.disponibilidad = comprobacion
    // Con el equipo saturado al arrancar, un solo tope agotado dejaba «Autónomo» sin aislamiento hasta cerrar Odesk: se vuelve a mirar.
    void comprobacion.finally(() => {
      if (cortada && this.disponibilidad === comprobacion) this.disponibilidad = undefined
    })
    return comprobacion
  }

  async estado(): Promise<EstadoAcceso> {
    const config = await this.leer()
    const d = await this.aislamiento()
    const lineas = await this.leerIndice()
    const vivos = lineas.filter((l): l is LineaIndice => 'id' in l && !l.omitido && !l.nuevo)
    return {
      config,
      aislamiento: { disponible: d.disponible, ...(d.motivo ? { motivo: d.motivo } : {}), ...(d.landlock ? { landlock: d.landlock } : {}) },
      aislamientoActivo: { autonomo: d.disponible && aislaEn(config.aislamiento, 'autonomo'), resto: d.disponible && aislaEn(config.aislamiento, 'preguntar') },
      respaldos: { total: lineas.filter((l) => 'id' in l).length, bytes: vivos.reduce((s, l) => s + l.tamano, 0) },
      carpetaRespaldos: this.carpetaRespaldos
    }
  }

  private async leerIndice(): Promise<Linea[]> {
    try {
      return (await readFile(this.indice, 'utf8'))
        .split('\n')
        .filter(Boolean)
        .flatMap((l) => {
          try {
            return [JSON.parse(l) as Linea]
          } catch {
            return []
          }
        })
    } catch {
      return []
    }
  }

  async respaldos(limite = 200): Promise<RespaldoAcceso[]> {
    const lineas = await this.leerIndice()
    const restaurados = new Map<string, string>()
    for (const l of lineas) if ('restaurado' in l) restaurados.set(l.restaurado, l.fecha)
    return lineas
      .filter((l): l is LineaIndice => 'id' in l)
      .reverse()
      .slice(0, Math.max(1, Math.min(1000, limite)))
      .map((l) => ({
        id: l.id,
        ruta: l.ruta,
        fecha: l.fecha,
        tamano: l.tamano,
        nuevo: l.nuevo,
        herramienta: l.herramienta,
        ...(l.omitido ? { omitido: true } : {}),
        ...(restaurados.has(l.id) ? { restaurado: restaurados.get(l.id) } : {})
      }))
  }

  private archivoRespaldo(id: string): string {
    return join(this.carpetaRespaldos, 'archivos', id)
  }

  /** Copia el archivo tal como está ahora (o anota que no existía). Si el último respaldo de esa ruta es idéntico, no repite. */
  async respaldar(ruta: string, herramienta: string, siempre = false): Promise<void> {
    if (!siempre && !(await this.leer()).respaldos) return
    const real = resolverReal(ruta)
    await this.enCola(async () => {
      const s = await stat(real).catch(() => null)
      if (s && !s.isFile()) return
      const id = `${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`
      const base: LineaIndice = { id, ruta: real, fecha: new Date().toISOString(), tamano: s?.size ?? 0, nuevo: !s, herramienta, ...(s ? { modo: s.mode & 0o777 } : {}) }
      if (s && s.size > MAX_RESPALDO_BYTES) base.omitido = true
      else if (s) {
        const datos = await readFile(real)
        base.sha = createHash('sha256').update(datos).digest('hex')
        const previo = (await this.leerIndice()).filter((l): l is LineaIndice => 'id' in l && l.ruta === real).pop()
        if (previo?.sha === base.sha) return
        await mkdir(join(this.carpetaRespaldos, 'archivos'), { recursive: true, mode: 0o700 })
        await writeFile(this.archivoRespaldo(id), datos, { mode: 0o600 })
      } else {
        const previo = (await this.leerIndice()).filter((l): l is LineaIndice => 'id' in l && l.ruta === real).pop()
        if (previo?.nuevo) return
      }
      await mkdir(this.carpetaRespaldos, { recursive: true, mode: 0o700 })
      await appendFile(this.indice, JSON.stringify(base) + '\n', { mode: 0o600 })
    })
    if (Date.now() - this.ultimaLimpieza > 3600_000) void this.limpiar().catch(() => undefined)
  }

  /** Devuelve el archivo a como estaba (si no existía, lo quita). Antes respalda lo actual, así también se puede deshacer. */
  async restaurar(id: string): Promise<{ ruta: string; quitado: boolean }> {
    if (typeof id !== 'string' || !/^[a-z0-9]+-[a-f0-9]{8}$/.test(id)) throw new Error('Respaldo no válido.')
    const l = (await this.leerIndice()).find((x): x is LineaIndice => 'id' in x && x.id === id)
    if (!l) throw new Error('Ese respaldo ya no existe.')
    if (l.omitido) throw new Error('Ese archivo era demasiado grande y no se copió.')
    if (!isAbsolute(l.ruta)) throw new Error('Respaldo no válido.')
    await this.respaldar(l.ruta, 'restauración', true) // aunque las copias estén apagadas: si no, lo actual se perdía
    const quitado = await this.enCola(async () => {
      let quitado = false
      if (l.nuevo) {
        const s = await stat(l.ruta).catch(() => null)
        if (s?.isFile()) {
          await rm(l.ruta)
          quitado = true
        }
      } else {
        await mkdir(dirname(l.ruta), { recursive: true })
        const tmp = `${l.ruta}.odesk-${randomUUID().slice(0, 6)}.tmp`
        await copyFile(this.archivoRespaldo(id), tmp)
        // La copia está en 0600: sin esto, un guion dejaba de ser ejecutable y una configuración, legible para los demás.
        const modo = l.modo ?? (await stat(l.ruta).then((s) => s.mode & 0o777, () => undefined))
        if (modo !== undefined) await chmod(tmp, modo)
        await rename(tmp, l.ruta)
      }
      await appendFile(this.indice, JSON.stringify({ restaurado: id, fecha: new Date().toISOString() }) + '\n', { mode: 0o600 })
      return quitado
    })
    return { ruta: l.ruta, quitado }
  }

  /** Conserva 30 días y como mucho 500 MB (quita lo más viejo). */
  async limpiar(ahora = Date.now()): Promise<void> {
    this.ultimaLimpieza = ahora
    await this.enCola(async () => {
      const lineas = await this.leerIndice()
      const quedan: Linea[] = []
      let total = 0
      const borrar: string[] = []
      for (const l of [...lineas].reverse()) {
        if (!('id' in l)) {
          quedan.push(l)
          continue
        }
        const viejo = ahora - Date.parse(l.fecha) > DIAS_RESPALDO * 86400_000
        const tam = l.omitido || l.nuevo ? 0 : l.tamano
        if (viejo || total + tam > MAX_TOTAL_RESPALDOS) {
          borrar.push(l.id)
          continue
        }
        total += tam
        quedan.push(l)
      }
      if (!borrar.length) return
      for (const id of borrar) await rm(this.archivoRespaldo(id), { force: true })
      const ids = new Set(quedan.filter((l): l is LineaIndice => 'id' in l).map((l) => l.id))
      const texto = quedan.reverse().filter((l) => 'id' in l || ids.has(l.restaurado)).map((l) => JSON.stringify(l) + '\n').join('')
      const tmp = `${this.indice}.${randomUUID().slice(0, 6)}.tmp`
      await writeFile(tmp, texto, { mode: 0o600 })
      await rename(tmp, this.indice)
    })
  }

  /**
   * Lo que necesita una ejecución del Asistente: plugin del gancho, texto para el prompt de sistema y el `AccesoEjecucion` para
   * `permiso-cli.ts`. `ODESK_SIN_ACCESO=1` lo apaga (como antes de existir).
   */
  async paraEjecucion(o: { cwd: string; extras: string[]; autonomia: string; base?: string; hayAjenos?: boolean }): Promise<{ plugin?: string; guia: string; acceso: AccesoEjecucion } | undefined> {
    if (process.env.ODESK_SIN_ACCESO === '1') return undefined
    const config = await this.leer()
    const d = await this.aislamiento()
    const aisla = Boolean(d.disponible && d.ruta && aislaEn(config.aislamiento, o.autonomia))
    const plugin = await materializarPlugin('acceso', archivosAcceso(aisla || Boolean(o.hayAjenos)), o.base ?? join(this.dir, 'sesiones')).catch((err) => {
      console.error('No se pudo preparar el plugin de acceso:', err)
      return undefined
    })
    const proyecto = [o.cwd, ...o.extras].map(resolverReal)
    const temporales = [...new Set([tmpdir(), '/tmp', '/var/tmp', process.env.TMPDIR].filter((t): t is string => Boolean(t)).map(resolverReal))]
    const enHome = (rel: string): string => join(this.home, rel)
    const acceso: AccesoEjecucion = {
      clasificar: async (ruta) => {
        const real = resolverReal(ruta)
        const c = clasificarEscritura(real, { home: this.home, proyecto, temporales, permitidas: this.actual().carpetas })
        // Fuera: ¿se podría permitir su carpeta? (un archivo suelto de HOME, como ~/.bashrc, no: no tiene sentido sugerirlo)
        const noPermitible = c.clase === 'fuera' ? motivoCarpetaNoValida(dirname(real), this.home) : null
        return { ...c, ruta: real, ...(noPermitible ? { noPermitible } : {}) }
      },
      respaldar: (ruta, herramienta) => this.respaldar(ruta, herramienta),
      aislar: (cmd, extra = [], ajenos = []) => {
        if (!d.disponible || !d.ruta) return null
        const soloLectura = ajenos.map(resolverReal).filter((r) => existsSync(r))
        if (!aisla) return soloLectura.length ? comandoProtegido(cmd, { bwrap: d.ruta, soloLectura, escribibles: [...proyecto, ...extra].filter((r) => existsSync(r)) }) : null
        const escribibles = [...proyecto, ...extra, ...temporales, ...this.actual().carpetas, ...CACHES_ESCRIBIBLES.map(enHome)].filter((r) => existsSync(r))
        const { carpeta, conservar } = carpetaDeSesion()
        return comandoAislado(cmd, {
          bwrap: d.ruta,
          escribibles,
          ocultarCarpetas: [...CARPETAS_SENSIBLES.map(enHome), ...(carpeta ? [carpeta] : [])].filter((r) => tipo(r) === 'carpeta'),
          ocultarArchivos: ARCHIVOS_SENSIBLES.map(enHome).filter((r) => tipo(r) === 'archivo'),
          conservar,
          soloLectura,
          git: gitProtegido([...proyecto, ...extra, ...this.actual().carpetas]),
          entorno: entornoAislado(this.home),
          ...(d.python ? { landlock: d.python } : {})
        })
      }
    }
    return { ...(plugin ? { plugin } : {}), guia: guiaAcceso(config, aisla, Boolean(d.landlock?.disponible)), acceso }
  }
}

export type ResultadoAcceso = { ok: true; valor: unknown } | { ok: false; mensaje: string }

/** Canal `acceso:operar` (y módulo remoto `acceso`): valida la entrada y nunca lanza. */
export async function ejecutarOperacionAcceso(
  s: ServicioAcceso,
  deps: { elegirCarpeta?: () => Promise<string | null> },
  op: unknown,
  entrada: unknown
): Promise<ResultadoAcceso> {
  const e = (entrada !== null && typeof entrada === 'object' ? entrada : {}) as Record<string, unknown>
  try {
    switch (op) {
      case 'estado':
        return { ok: true, valor: await s.estado() }
      case 'guardar':
        return { ok: true, valor: await s.guardar(e.config) }
      case 'elegirCarpeta':
        if (!deps.elegirCarpeta) return { ok: false, mensaje: 'Elegir una carpeta solo se puede en el propio equipo.' }
        return { ok: true, valor: await deps.elegirCarpeta() }
      case 'respaldos':
        return { ok: true, valor: await s.respaldos(typeof e.limite === 'number' ? e.limite : undefined) }
      case 'restaurar':
        return { ok: true, valor: await s.restaurar(String(e.id ?? '')) }
      default:
        return { ok: false, mensaje: `Operación de acceso desconocida: ${String(op)}` }
    }
  } catch (err) {
    return { ok: false, mensaje: (err as Error).message || 'No se pudo completar.' }
  }
}
