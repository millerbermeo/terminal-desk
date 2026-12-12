import { randomUUID, createHash } from 'node:crypto'
import { existsSync, lstatSync, realpathSync } from 'node:fs'
import { appendFile, copyFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import {
  ARCHIVOS_SENSIBLES,
  CACHES_ESCRIBIBLES,
  CARPETAS_SENSIBLES,
  CONFIG_ACCESO_INICIAL,
  MAX_RESPALDO_BYTES,
  aislaEn,
  clasificarEscritura,
  comandoAislado,
  guiaAcceso,
  leerConfigGuardada,
  validarConfigAcceso,
  type AccesoEjecucion,
  type ConfigAcceso,
  type DisponibilidadAislamiento,
  type EstadoAcceso,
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
  if (dentro(real(path.resolve(cwd, ruta)), real(cwd))) return responder()
  preguntar('«' + ruta + '» está fuera de la carpeta del proyecto.')
}

let crudo = ''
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
}

/**
 * «Acceso al equipo»: configuración (`acceso-equipo.json`, personal de la cuenta), copias de respaldo (`respaldos/`), disponibilidad
 * de bubblewrap y lo que cada ejecución del Asistente necesita (`paraEjecucion`).
 */
export class ServicioAcceso {
  private readonly dir: string
  private readonly home: string
  private config: ConfigAcceso | undefined
  private disponibilidad: Promise<DisponibilidadAislamiento & { ruta?: string }> | undefined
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

  /** bubblewrap: solo Linux, y se prueba de verdad (con AppArmor puede estar instalado y no dejar crear espacios de nombres). */
  aislamiento(): Promise<DisponibilidadAislamiento & { ruta?: string }> {
    this.disponibilidad ??= (async () => {
      if (process.platform !== 'linux') return { disponible: false, motivo: 'El aislamiento de comandos solo está disponible en Linux.' }
      const ruta = this.o.bwrap === undefined ? ['/usr/bin/bwrap', '/bin/bwrap', '/usr/local/bin/bwrap'].find((r) => existsSync(r)) : (this.o.bwrap ?? undefined)
      if (!ruta) return { disponible: false, motivo: 'Falta bubblewrap: instálalo con «sudo apt install bubblewrap» (o el gestor de tu distribución).' }
      const error = await new Promise<string | null>((fin) =>
        ejecutarArchivo(ruta, ['--ro-bind', '/', '/', '--dev-bind', '/dev', '/dev', '--proc', '/proc', '--', '/bin/true'], { timeout: 5000 }, (err, _o, stderr) =>
          fin(err ? (stderr.trim() || err.message).slice(0, 300) : null)
        )
      )
      return error ? { disponible: false, motivo: `bubblewrap no funciona en este equipo: ${error}` } : { disponible: true, ruta }
    })()
    return this.disponibilidad
  }

  async estado(): Promise<EstadoAcceso> {
    const config = await this.leer()
    const d = await this.aislamiento()
    const lineas = await this.leerIndice()
    const vivos = lineas.filter((l): l is LineaIndice => 'id' in l && !l.omitido && !l.nuevo)
    return {
      config,
      aislamiento: { disponible: d.disponible, ...(d.motivo ? { motivo: d.motivo } : {}) },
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
  async respaldar(ruta: string, herramienta: string): Promise<void> {
    if (!(await this.leer()).respaldos) return
    const real = resolverReal(ruta)
    await this.enCola(async () => {
      const s = await stat(real).catch(() => null)
      if (s && !s.isFile()) return
      const id = `${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`
      const base: LineaIndice = { id, ruta: real, fecha: new Date().toISOString(), tamano: s?.size ?? 0, nuevo: !s, herramienta }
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
    await this.respaldar(l.ruta, 'restauración')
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
  async paraEjecucion(o: { cwd: string; extras: string[]; autonomia: string; base?: string }): Promise<{ plugin?: string; guia: string; acceso: AccesoEjecucion } | undefined> {
    if (process.env.ODESK_SIN_ACCESO === '1') return undefined
    const config = await this.leer()
    const d = await this.aislamiento()
    const aisla = Boolean(d.disponible && d.ruta && aislaEn(config.aislamiento, o.autonomia))
    const plugin = await materializarPlugin('acceso', archivosAcceso(aisla), o.base ?? join(this.dir, 'sesiones')).catch((err) => {
      console.error('No se pudo preparar el plugin de acceso:', err)
      return undefined
    })
    const proyecto = [o.cwd, ...o.extras].map(resolverReal)
    const temporales = [...new Set([tmpdir(), '/tmp', '/var/tmp', process.env.TMPDIR].filter((t): t is string => Boolean(t)).map(resolverReal))]
    const enHome = (rel: string): string => join(this.home, rel)
    const acceso: AccesoEjecucion = {
      clasificar: async (ruta) => {
        const real = resolverReal(ruta)
        return { ...clasificarEscritura(real, { home: this.home, proyecto, temporales, permitidas: this.actual().carpetas }), ruta: real }
      },
      respaldar: (ruta, herramienta) => this.respaldar(ruta, herramienta),
      aislar: (cmd) => {
        if (!aisla || !d.ruta) return null
        const escribibles = [...proyecto, ...temporales, ...this.actual().carpetas, ...CACHES_ESCRIBIBLES.map(enHome)].filter((r) => existsSync(r))
        return comandoAislado(cmd, {
          bwrap: d.ruta,
          escribibles,
          ocultarCarpetas: CARPETAS_SENSIBLES.map(enHome).filter((r) => tipo(r) === 'carpeta'),
          ocultarArchivos: ARCHIVOS_SENSIBLES.map(enHome).filter((r) => tipo(r) === 'archivo')
        })
      }
    }
    return { ...(plugin ? { plugin } : {}), guia: guiaAcceso(config, aisla), acceso }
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
