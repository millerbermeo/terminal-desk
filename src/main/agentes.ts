import { createHash, randomUUID } from 'node:crypto'
import { basename, join } from 'node:path'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import type { BibliotecaAgentes, Recurso } from '@shared/modelos'
import type { DestinoActivacion, ResultadoRecurso } from '@shared/ipc'
import { activosDe, slug } from '@shared/agentes'
import { DIR, esProyectoLocal, leerProyectos } from './proyectos'
import { AJUSTES_CONSUMO, COMANDOS_BLOQUEADOS } from './core/suscripcion'
import { pluginGuardia, tocarCarpeta } from './guardia'
import { cavemanEnAjustes, pluginCavemanLigero } from './caveman'
import { configMcpTareas } from './core/tareas/mcp-config'
import { marcaAutonomo } from './core/tareas/marca-autonomo'
import { leerAjustes } from './ajustes'
import { AUTONOMIA_POR_DEFECTO } from '@shared/ajustes'
import { CREDENCIALES_SIEMPRE_CONFIRMAN } from '@shared/credenciales-herramientas'
import { HERRAMIENTAS_ODESK, SERVIDOR_MCP } from '@shared/herramientas-odesk'
import { planClaudeMd } from './core/claude-md'
import { ErrorServidor, ErrorSesion, esFalloDeConexion, servidor } from './servidor/cliente'
import type { RecursoGuia } from './core/avisos'

const SESIONES = join(DIR, 'sesiones')
const DIAS_RETENCION = 14

interface RecursoApi {
  id: string
  kind: 'agente' | 'skill'
  name: string
  description: string
  content: string
  tools: string[] | null
  model: string | null
  scope: 'compartido' | 'proyecto'
  projectId: string | null
}
interface BibliotecaApi {
  resources: RecursoApi[]
  activations: { resourceId: string; targetType: 'proyecto' | 'grupo'; targetId: string }[]
}

function aRecurso(r: RecursoApi): Recurso {
  return {
    id: r.id,
    tipo: 'skill',
    nombre: r.name,
    descripcion: r.description,
    contenido: r.content,
    ambito: r.scope,
    ...(r.projectId ? { proyectoId: r.projectId } : {})
  }
}

/**
 * Los agentes configurables se quitaron: los subagentes los crea el propio Claude cuando los necesita (`Agent` nativo del CLI). Los
 * que la cuenta ya tenga guardados siguen en el servidor, pero no se leen, no se muestran ni se inyectan.
 */
const esSkill = (r: { tipo?: unknown; kind?: unknown }): boolean => (r.tipo ?? r.kind) === 'skill'

/**
 * Lo de los proyectos y grupos LOCALES (id `local-…`), que el servidor no conoce: activaciones de recursos compartidos y los agentes y
 * skills propios de un proyecto local. Vive en este equipo (`agentes-locales.json`) y se mezcla con la biblioteca de la cuenta al leer.
 */
interface DatosLocales {
  recursos: Recurso[]
  activaciones: BibliotecaAgentes['activaciones']
}
const ARCHIVO_LOCAL = join(DIR, 'agentes-locales.json')
const esLocal = (id: unknown): id is string => typeof id === 'string' && id.startsWith('local-')
let colaLocal: Promise<unknown> = Promise.resolve()
/** Serializa las escrituras de `agentes-locales.json`: dos activaciones seguidas no se pisan. */
const enColaLocal = <T>(f: () => Promise<T>): Promise<T> => {
  const r = colaLocal.then(f, f)
  colaLocal = r.catch(() => undefined)
  return r
}

async function leerLocales(): Promise<DatosLocales> {
  try {
    const j = JSON.parse(await readFile(ARCHIVO_LOCAL, 'utf8')) as Partial<DatosLocales>
    const listas = (m: unknown): Record<string, string[]> =>
      Object.fromEntries(Object.entries((m && typeof m === 'object' ? m : {}) as Record<string, unknown>).map(([k, v]) => [k, Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []]))
    return {
      recursos: Array.isArray(j.recursos) ? j.recursos.filter((r) => r && typeof r.id === 'string' && esLocal(r.id)) : [],
      activaciones: { proyectos: listas(j.activaciones?.proyectos), grupos: listas(j.activaciones?.grupos) }
    }
  } catch {
    return { recursos: [], activaciones: { proyectos: {}, grupos: {} } }
  }
}

async function escribirLocales(d: DatosLocales): Promise<void> {
  await mkdir(DIR, { recursive: true })
  const tmp = `${ARCHIVO_LOCAL}.${process.pid}.tmp`
  await writeFile(tmp, JSON.stringify(d, null, 2), { mode: 0o600 })
  await rename(tmp, ARCHIVO_LOCAL)
}

/** Cambia lo local bajo la cola. */
const cambiarLocales = (f: (d: DatosLocales) => void): Promise<void> =>
  enColaLocal(async () => {
    const d = await leerLocales()
    f(d)
    await escribirLocales(d)
  })

let ultimaBiblioteca: { datos: BibliotecaApi; usuario: string | undefined } | undefined

/** Biblioteca de agentes y skills de la cuenta, desde el servidor (o la última leída, si ahora mismo no responde). */
export async function leerBiblioteca(): Promise<BibliotecaAgentes> {
  let b: BibliotecaApi
  try {
    const usuario = (await servidor.estado()).email // antes de pedir: si la cuenta cambia durante la petición, no se etiqueta con la nueva
    b = await servidor.get<BibliotecaApi>('/agentes')
    ultimaBiblioteca = { datos: b, usuario }
  } catch (err) {
    // Sin conexión se sigue con la última biblioteca leída: si no, el Asistente arrancaría el mensaje SIN sus agentes y skills, y al
    // cambiar el plugin se relanzaría el proceso del CLI (se pierde la caché de toda la conversación).
    if (!esFalloDeConexion(err) || !ultimaBiblioteca || ultimaBiblioteca.usuario !== (await servidor.estado()).email) throw err
    b = ultimaBiblioteca.datos
  }
  const activaciones: BibliotecaAgentes['activaciones'] = { proyectos: {}, grupos: {} }
  for (const a of b.activations) {
    const mapa = a.targetType === 'grupo' ? activaciones.grupos : activaciones.proyectos
    ;(mapa[a.targetId] ??= []).push(a.resourceId)
  }
  const locales = await leerLocales()
  for (const [tipo, mapa] of [['proyectos', locales.activaciones.proyectos], ['grupos', locales.activaciones.grupos]] as const) {
    for (const [id, ids] of Object.entries(mapa)) activaciones[tipo][id] = [...new Set([...(activaciones[tipo][id] ?? []), ...ids])]
  }
  return { recursos: [...b.resources.filter(esSkill).map(aRecurso), ...locales.recursos.filter(esSkill)], activaciones }
}

export async function guardarRecurso(entrada: Recurso): Promise<ResultadoRecurso> {
  const nombre = entrada.nombre.trim()
  const descripcion = entrada.descripcion.trim()
  const contenido = entrada.contenido.trim()
  const nombreSlug = slug(nombre)
  if (!nombre || !nombreSlug) return { ok: false, mensaje: 'Falta el nombre (usa letras o números)' }
  if (!descripcion) return { ok: false, mensaje: 'Falta la descripción: Claude la usa para decidir cuándo aplicarlo' }
  if (!esSkill(entrada)) return { ok: false, mensaje: 'Solo se pueden crear skills: los subagentes los crea Claude cuando los necesita' }
  if (!contenido) return { ok: false, mensaje: 'Faltan las instrucciones de la skill' }

  const proyectos = await leerProyectos()
  if (entrada.ambito === 'proyecto' && !proyectos.proyectos.some((p) => p.id === entrada.proyectoId)) {
    return { ok: false, mensaje: 'Elige el proyecto al que pertenece' }
  }

  const actual = await leerBiblioteca()
  if (actual.recursos.some((r) => r.id !== entrada.id && r.tipo === entrada.tipo && slug(r.nombre) === nombreSlug)) {
    return { ok: false, mensaje: 'Ya existe una skill con ese nombre' }
  }

  // Skill propia de un proyecto local (o ya guardado como local): se queda en este equipo, el servidor no lo conoce.
  if ((entrada.ambito === 'proyecto' && esProyectoLocal(entrada.proyectoId)) || esLocal(entrada.id)) {
    if (entrada.ambito !== 'proyecto') return { ok: false, mensaje: 'Un recurso local solo puede ser de su proyecto' }
    const id = entrada.id && esLocal(entrada.id) ? entrada.id : `local-${randomUUID()}`
    const recurso: Recurso = {
      id,
      tipo: entrada.tipo,
      nombre,
      descripcion,
      contenido,
      ambito: 'proyecto',
      proyectoId: entrada.proyectoId
    }
    await cambiarLocales((d) => {
      d.recursos = [...d.recursos.filter((r) => r.id !== id), recurso]
    })
    return { ok: true, biblioteca: await leerBiblioteca() }
  }

  try {
    await servidor.put('/agentes', {
      ...(entrada.id ? { id: entrada.id } : {}),
      kind: entrada.tipo,
      name: nombre,
      description: descripcion,
      content: contenido,
      scope: entrada.ambito,
      ...(entrada.ambito === 'proyecto' ? { projectId: entrada.proyectoId } : {})
    })
  } catch (err) {
    if (err instanceof ErrorSesion || !(err instanceof ErrorServidor)) throw err
    return { ok: false, mensaje: err.message }
  }
  return { ok: true, biblioteca: await leerBiblioteca() }
}

export async function eliminarRecurso(id: string): Promise<BibliotecaAgentes> {
  if (esLocal(id)) {
    await cambiarLocales((d) => {
      d.recursos = d.recursos.filter((r) => r.id !== id)
    })
    return leerBiblioteca()
  }
  await servidor.delete(`/agentes/${encodeURIComponent(id)}`)
  return leerBiblioteca()
}

export async function activarRecurso(destino: DestinoActivacion, recursoId: string, activo: boolean): Promise<BibliotecaAgentes> {
  const b = await leerBiblioteca()
  const recurso = b.recursos.find((r) => r.id === recursoId)
  if (!recurso || recurso.ambito !== 'compartido') return b // solo los compartidos se activan a mano
  if (esLocal(destino.id)) {
    // Proyecto o grupo local: el servidor no los conoce, la activación se guarda en este equipo.
    await cambiarLocales((d) => {
      const mapa = destino.tipo === 'grupo' ? d.activaciones.grupos : d.activaciones.proyectos
      const ids = new Set(mapa[destino.id] ?? [])
      if (activo) ids.add(recursoId)
      else ids.delete(recursoId)
      if (ids.size) mapa[destino.id] = [...ids]
      else delete mapa[destino.id]
    })
    return leerBiblioteca()
  }
  const cuerpo = { targetType: destino.tipo, targetId: destino.id, resourceId: recursoId }
  if (activo) await servidor.post('/agentes/activaciones', cuerpo)
  else await servidor.delete('/agentes/activaciones', cuerpo)
  return leerBiblioteca()
}

/**
 * Un proyecto o grupo local antiguo (`local-…`) se subió a la cuenta con otro id: sus activaciones y sus agentes/skills propios, que
 * vivían en `agentes-locales.json`, pasan al servidor con el id nuevo. Lo que el servidor rechace se queda en este equipo pero
 * apuntando al id nuevo, para que siga funcionando. Nunca lanza.
 */
export async function migrarRecursosLocales(proyectos: { viejo: string; nuevo: string }[], grupos: { viejo: string; nuevo: string }[] = []): Promise<void> {
  if (proyectos.length === 0 && grupos.length === 0) return
  const nuevoDe = new Map([...proyectos, ...grupos].map((c) => [c.viejo, c.nuevo]))
  const datos = await leerLocales()
  const quedan: Recurso[] = []
  const subidos = new Set<string>()
  for (const r of datos.recursos) {
    const nuevo = r.proyectoId ? nuevoDe.get(r.proyectoId) : undefined
    // Un agente local antiguo no se sube: los agentes configurables se quitaron. Se queda en el archivo, sin usarse.
    if (!nuevo || !esSkill(r)) continue
    try {
      await servidor.put('/agentes', {
        kind: r.tipo,
        name: r.nombre,
        description: r.descripcion,
        content: r.contenido,
        scope: 'proyecto',
        projectId: nuevo
      })
      subidos.add(r.id)
    } catch {
      quedan.push({ ...r, proyectoId: nuevo })
    }
  }
  const activacionesPendientes: { tipo: 'proyectos' | 'grupos'; id: string; recursos: string[] }[] = []
  for (const tipo of ['proyectos', 'grupos'] as const) {
    for (const [viejo, recursos] of Object.entries(datos.activaciones[tipo])) {
      const nuevo = nuevoDe.get(viejo)
      if (!nuevo) continue
      const fallan: string[] = []
      for (const recursoId of recursos) {
        try {
          await servidor.post('/agentes/activaciones', { targetType: tipo === 'grupos' ? 'grupo' : 'proyecto', targetId: nuevo, resourceId: recursoId })
        } catch {
          fallan.push(recursoId)
        }
      }
      activacionesPendientes.push({ tipo, id: viejo, recursos: fallan })
    }
  }
  await cambiarLocales((d) => {
    const cambiados = new Map(quedan.map((r) => [r.id, r]))
    d.recursos = d.recursos.filter((r) => !subidos.has(r.id)).map((r) => cambiados.get(r.id) ?? r)
    for (const a of activacionesPendientes) {
      delete d.activaciones[a.tipo][a.id]
      // Lo que no se pudo subir sigue valiendo aquí con el id nuevo.
      if (a.recursos.length) d.activaciones[a.tipo][nuevoDe.get(a.id)!] = a.recursos
    }
  }).catch((err) => console.warn('No se pudieron mover los agentes locales al proyecto subido:', (err as Error).message))
}

// ---------------------------------------------------------------- plugin por proyecto

const esClaude = (comando: string): boolean => {
  const bin = basename(comando.trim().split(/\s+/)[0] ?? '').toLowerCase()
  return bin === 'claude' || bin === 'claude.exe' || bin === 'claude.cmd'
}

const citar = (ruta: string, plataforma: NodeJS.Platform = process.platform): string =>
  plataforma === 'win32' ? `"${ruta}"` : `'${ruta.replace(/'/g, `'\\''`)}'`

/** Caracteres que `cmd` interpreta aun entre comillas (o que no se pueden escapar con fiabilidad dentro de `cmd /c "…"`). */
const PELIGROSO_EN_CMD = /[&|<>^%"!\r\n]/

/** Herramientas de Claude Code que escriben archivos (las que el historial local quiere ver). */
const HERRAMIENTAS_QUE_ESCRIBEN = 'Write|Edit|MultiEdit|NotebookEdit'

/**
 * Cómo lanza Claude Code el gancho del historial: el mismo programa que el servidor MCP (el propio Electron como Node) en modo
 * `hook-historial`, con el proyecto y la carpeta de datos en el entorno. Usa la sintaxis del shell de cada sistema.
 */
export function comandoGancho(
  mcp: NonNullable<ReturnType<typeof configMcpTareas>>,
  momento: 'pre' | 'post' | 'bash',
  plataforma: NodeJS.Platform = process.platform
): string | undefined {
  const m = Object.values(mcp.mcpServers)[0]
  if (!m) return undefined
  const env = Object.entries(m.env)
  const modo = momento === 'bash' ? ['hook-bash'] : ['hook-historial', momento]
  if (plataforma === 'win32') {
    // Con una ruta que `cmd` interpretaría (p. ej. una carpeta con `&` o `%`) no hay gancho: el vigilante de archivos sigue registrando.
    if ([m.command, ...m.args, ...env.flat()].some((t) => PELIGROSO_EN_CMD.test(t))) return undefined
    const base = [m.command, ...m.args, ...modo].map((t) => citar(t, plataforma)).join(' ')
    return `cmd /c "${env.map(([k, v]) => `set "${k}=${v}"&& `).join('')}${base}"`
  }
  const base = [m.command, ...m.args, ...modo].map((t) => citar(t, plataforma)).join(' ')
  return `${env.map(([k, v]) => `${k}=${citar(v, plataforma)}`).join(' ')} ${base}`
}

/** `hooks/hooks.json` del plugin: avisa a la app antes y después de que Claude Code escriba un archivo del proyecto. */
export function configGanchosHistorial(mcp: NonNullable<ReturnType<typeof configMcpTareas>>): string | undefined {
  const pre = comandoGancho(mcp, 'pre')
  const post = comandoGancho(mcp, 'post')
  if (!pre || !post) return undefined
  const bash = comandoGancho(mcp, 'bash')
  const grupo = (command: string) => [{ matcher: HERRAMIENTAS_QUE_ESCRIBEN, hooks: [{ type: 'command', command, timeout: 10 }] }]
  // La guardia de comandos solo actúa en las terminales sin confirmación (la app les pone ODESK_GUARDIA_AUTONOMA=1).
  const antes = [...grupo(pre), ...(bash ? [{ matcher: 'Bash', hooks: [{ type: 'command', command: bash, timeout: 10 }] }] : [])]
  return JSON.stringify({ description: 'Historial local de versiones de Odesk Code y guardia de comandos', hooks: { PreToolUse: antes, PostToolUse: grupo(post) } }, null, 2) + '\n'
}

/** Los valores van como cadenas JSON (YAML válido): sin problemas con comillas, dos puntos ni saltos de línea. */
const campo = (clave: string, valor: string): string => `${clave}: ${JSON.stringify(valor)}`

function nombresUnicos(recursos: Recurso[]): Map<string, string> {
  const usados = new Set<string>()
  const salida = new Map<string, string>()
  for (const r of recursos) {
    const base = slug(r.nombre) || r.tipo
    let n = base
    for (let i = 2; usados.has(n); i++) n = `${base}-${i}`
    usados.add(n)
    salida.set(r.id, n)
  }
  return salida
}

/**
 * Archivos del plugin de Claude Code (nombre `centro`) con esas skills y, si se pasa, el servidor MCP de tareas con los
 * ganchos del historial. Puro: lo usan `construirPlugin` y los evals con el CLI real.
 */
/** Nombre del plugin de proyecto: el CLI llama a sus herramientas MCP `mcp__plugin_<plugin>_<servidor>__<herramienta>`. */
export const NOMBRE_PLUGIN = 'centro'

/**
 * Herramientas de Odesk que una terminal ✦ en «Autónomo» usa sin que el CLI pregunte: todas menos las de credenciales (leer sus
 * valores o borrarlas se pregunta siempre, como en el Asistente). Lo muy importante lo sigue confirmando Odesk (y el celular).
 */
export const PERMITIDAS_MCP_TERMINAL: readonly string[] = HERRAMIENTAS_ODESK.filter((h) => !CREDENCIALES_SIEMPRE_CONFIRMAN.includes(h.nombre)).map(
  (h) => `mcp__plugin_${NOMBRE_PLUGIN}_${SERVIDOR_MCP}__${h.nombre}`
)

/** Autonomía con la que se abre una terminal ✦: la del Asistente de ese proyecto (por defecto, «Autónomo»). */
async function terminalAutonoma(proyectoId: string): Promise<boolean> {
  const aj = await leerAjustes(proyectoId).catch(() => ({}) as { autonomia?: string })
  return (aj.autonomia ?? AUTONOMIA_POR_DEFECTO) === 'autonomo'
}

export function archivosPlugin(nombreProyecto: string, activos: Recurso[], mcp?: ReturnType<typeof configMcpTareas>): Record<string, string> {
  const skills = activos.filter((r) => r.tipo === 'skill')
  const nombres = nombresUnicos(skills)

  const archivos: Record<string, string> = {
    '.claude-plugin/plugin.json':
      JSON.stringify(
        { name: NOMBRE_PLUGIN, version: '1.0.0', description: `Skills de Odesk Code para ${nombreProyecto}`, author: { name: 'Odesk Code' } },
        null,
        2
      ) + '\n'
  }
  if (mcp) {
    archivos['.mcp.json'] = JSON.stringify(mcp, null, 2) + '\n'
    const ganchos = configGanchosHistorial(mcp)
    if (ganchos) archivos['hooks/hooks.json'] = ganchos
  }
  for (const s of skills) {
    const cabecera = [campo('name', nombres.get(s.id)!), campo('description', s.descripcion)]
    archivos[`skills/${nombres.get(s.id)}/SKILL.md`] = `---\n${cabecera.join('\n')}\n---\n\n${s.contenido}\n`
  }
  return archivos
}

/**
 * Genera (o reutiliza) un plugin de Claude Code con las skills activas del proyecto.
 * La carpeta lleva el hash del contenido: es inmutable, así que varias terminales o cambios de
 * configuración nunca pisan archivos que una sesión en marcha pueda estar leyendo.
 */
async function construirPlugin(proyectoId: string, conMcp = true): Promise<{ dir: string; recursos: RecursosAsistente } | null> {
  const datos = await leerProyectos()
  const proyecto = datos.proyectos.find((p) => p.id === proyectoId)
  if (!proyecto) return null
  // El servidor no garantiza el orden (SELECT sin ORDER BY; cambia, p. ej., al editar un recurso). Sin ordenar, el plugin y la guía
  // del prompt de sistema cambiaban de huella sin que cambiara nada: el CLI se relanzaba y la conversación perdía la caché.
  const activos = activosDe(await leerBiblioteca(), proyecto)
    .map((a) => a.recurso)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  // Además de las skills, el plugin lleva el servidor MCP de tareas: Claude Code ve las tareas del proyecto. Con la marca de «Autónomo»:
  // en una terminal ✦ quien aprueba (o no) es el propio CLI, así que las confirmaciones de Odesk solo saltan para lo muy importante.
  // La marca cambia en cada arranque de la app: el plugin sale en otra carpeta (el hash incluye `.mcp.json`).
  const mcp = conMcp ? configMcpTareas(proyectoId, marcaAutonomo()) : undefined
  if (activos.length === 0 && !mcp) return null
  const archivos = archivosPlugin(proyecto.nombre, activos, mcp)
  const nombres = nombresUnicos(activos)
  const lista = activos.map((r): RecursoGuia => ({ nombre: nombres.get(r.id) ?? r.nombre, descripcion: r.descripcion }))
  const recursos: RecursosAsistente = { skills: lista.length > 0, ...(lista.length ? { lista } : {}) }

  const hash = createHash('sha1').update(JSON.stringify(archivos)).digest('hex').slice(0, 10)
  const dir = join(SESIONES, `${slug(proyecto.id) || 'proyecto'}-${hash}`)
  try {
    await stat(join(dir, '.claude-plugin', 'plugin.json'))
    await tocarCarpeta(dir)
    return { dir, recursos } // ya generado con este mismo contenido
  } catch {
    // hay que generarlo
  }
  await escribirCarpetaPlugin(dir, archivos)
  return { dir, recursos }
}

/**
 * Escribe un plugin entero en un temporal y lo renombra a `dir`. La carpeta va en 0700 y `.mcp.json` en 0600: lleva la marca de
 * «Autónomo» (como el `--mcp-config` del Asistente), que no debe poder leer otro usuario del equipo.
 */
export async function escribirCarpetaPlugin(dir: string, archivos: Record<string, string>): Promise<void> {
  const tmp = `${dir}.tmp-${process.pid}-${randomUUID().slice(0, 6)}`
  await mkdir(tmp, { recursive: true, mode: 0o700 })
  for (const [ruta, texto] of Object.entries(archivos)) {
    const destino = join(tmp, ruta)
    await mkdir(join(destino, '..'), { recursive: true })
    await writeFile(destino, texto, { encoding: 'utf8', ...(ruta === '.mcp.json' ? { mode: 0o600 } : {}) })
  }
  try {
    await rename(tmp, dir)
  } catch {
    await rm(tmp, { recursive: true, force: true }) // otra terminal lo creó a la vez: vale el suyo
  }
}

/** Carpetas de los demás proyectos del mismo grupo (vacío si el proyecto no tiene grupo): dentro de un grupo la IA ve y edita todos. */
export async function carpetasHermanas(proyectoId?: string): Promise<{ nombre: string; ruta: string }[]> {
  if (!proyectoId) return []
  try {
    const { proyectos } = await leerProyectos()
    const yo = proyectos.find((p) => p.id === proyectoId)
    if (!yo?.grupo) return []
    return proyectos.filter((p) => p.grupo === yo.grupo && p.id !== yo.id).map((p) => ({ nombre: p.nombre, ruta: p.ruta }))
  } catch {
    return []
  }
}

/** Los proyectos de este equipo que NO son `proyectoId` ni de su grupo (vacío sin proyecto). */
export async function carpetasAjenas(proyectoId?: string): Promise<{ nombre: string; ruta: string }[]> {
  if (!proyectoId) return []
  try {
    const { proyectos } = await leerProyectos()
    const yo = proyectos.find((p) => p.id === proyectoId)
    if (!yo) return []
    return proyectos.filter((p) => p.id !== yo.id && !(yo.grupo && p.grupo === yo.grupo) && p.ruta).map((p) => ({ nombre: p.nombre, ruta: p.ruta }))
  } catch {
    return []
  }
}

/**
 * Si el proveedor es Claude Code añade `--plugin-dir` con Caveman y, si el proyecto tiene agentes o skills activos, con su plugin.
 * Si el proyecto está en un grupo, añade `--add-dir` con las carpetas de los demás proyectos del grupo.
 * Una terminal normal (o `claude` escrito a mano) no pasa por aquí y no carga nada.
 */
export async function comandoConAgentes(comando: string, proyectoId?: string): Promise<string> {
  if (!esClaude(comando)) return comando
  // Caveman es global: va en toda terminal de Claude Code, con o sin proyecto y con cualquier cuenta (no depende de su ~/.claude).
  // Si los ajustes de la cuenta ya activan Caveman (ganchos de `~/.claude/settings.json`), no se añade: sus ganchos se ejecutarían dos veces.
  const caveman = (await cavemanEnAjustes()) ? undefined : await pluginCavemanLigero()
  // Menos tokens por llamada, como en el Asistente: la guardia reduce y limita las imágenes que lee la IA, y el entorno hace que el CLI
  // compacte el contexto a los ~126 k (en modelos de 1 M no lo haría hasta el 95 %) y recorte las salidas gigantes. En Windows el
  // shell puede ser cmd o PowerShell y no hay una sintaxis común para variables: solo se añade el plugin.
  const guardia = await pluginGuardia()
  const entorno = process.platform === 'win32' ? '' : Object.entries(AJUSTES_CONSUMO).filter(([k]) => process.env[k] === undefined).map(([k, v]) => `${k}=${v} `).join('')
  const conCaveman = (c: string): string => `${entorno}${c}${caveman ? ` --plugin-dir ${citar(caveman)}` : ''}${guardia ? ` --plugin-dir ${citar(guardia)}` : ''}`
  if (!proyectoId) return conCaveman(comando)
  try {
    const dir = (await construirPlugin(proyectoId))?.dir
    const hermanas = await carpetasHermanas(proyectoId)
    const ruta = (await leerProyectos()).proyectos.find((p) => p.id === proyectoId)?.ruta
    // En un grupo, o con el Asistente del proyecto en «Autónomo», la terminal trabaja con libertad: edita, ejecuta, consulta la web y
    // usa las herramientas de Odesk sin pedir permiso (en el proyecto y en los de su grupo). Lo catastrófico lo para la guardia
    // (`ODESK_GUARDIA_AUTONOMA`, gancho de Bash) y `--disallowedTools`; lo muy importante lo confirma Odesk. Solo por autonomía, no en
    // Windows: allí no se puede poner la variable de la guardia.
    const libre = hermanas.length > 0 || (process.platform !== 'win32' && (await terminalAutonoma(proyectoId)))
    const md = ruta ? await argsClaudeMd(ruta, libre && dir ? PERMITIDAS_MCP_TERMINAL : []).catch(() => '') : ''
    const conGrupo = libre
      ? `${process.platform === 'win32' ? '' : 'ODESK_GUARDIA_AUTONOMA=1 '}${comando}${hermanas.length ? ` --add-dir ${hermanas.map((h) => citar(h.ruta)).join(' ')}` : ''} --permission-mode acceptEdits --allowedTools ${['Bash', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'WebFetch', 'WebSearch'].join(' ')} --disallowedTools ${COMANDOS_BLOQUEADOS.map((c) => citar(c)).join(' ')}`
      : comando
    return conCaveman(`${dir ? `${conGrupo} --plugin-dir ${citar(dir)}` : conGrupo}${md}`)
  } catch (err) {
    console.error('No se pudieron preparar los agentes:', err)
    return conCaveman(comando) // mejor abrir Claude sin agentes que no abrirlo
  }
}

/**
 * CLAUDE.md grandes en las terminales ✦: lo mismo que en el Asistente (`core/claude-md.ts`). La exclusión y la guía (varios KB)
 * van en archivos (`--settings <archivo>`, `--append-system-prompt-file`) para no escribir textos largos en el shell, y así la
 * cita es la misma en todos los sistemas. Carpeta inmutable por contenido en `sesiones/`: si el CLAUDE.md cambia, sale otra.
 * Probado con el CLI real sin `--setting-sources` (como arrancan las terminales): el archivo excluido no llega al modelo.
 * `permitir`: reglas `permissions.allow` de una terminal autónoma (las herramientas de Odesk), en el mismo archivo.
 */
export async function argsClaudeMd(ruta: string, permitir: readonly string[] = []): Promise<string> {
  const plan = await planClaudeMd(ruta)
  const guia = plan.excluir.length ? plan.guia : ''
  // Los permisos van en el mismo archivo (el CLI toma un solo `--settings`) y no en la línea de comandos: son ~170 herramientas.
  if (!plan.excluir.length && !permitir.length) return ''
  const ajustes = JSON.stringify({ ...(plan.excluir.length ? { claudeMdExcludes: plan.excluir } : {}), ...(permitir.length ? { permissions: { allow: [...permitir] } } : {}) })
  const hash = createHash('sha1').update(ajustes).update('\0').update(guia).digest('hex').slice(0, 10)
  const dir = join(SESIONES, `claude-md-${hash}`)
  const archAjustes = join(dir, 'ajustes.json')
  const archGuia = join(dir, 'guia.md')
  if (await stat(archAjustes).catch(() => undefined)) {
    await tocarCarpeta(dir)
  } else {
    const tmp = `${dir}.${randomUUID()}.tmp`
    await mkdir(tmp, { recursive: true })
    await writeFile(join(tmp, 'ajustes.json'), ajustes)
    if (guia) await writeFile(join(tmp, 'guia.md'), guia)
    // Otra terminal pudo crearla a la vez: el contenido es idéntico, basta con que exista una.
    await rename(tmp, dir).catch(() => rm(tmp, { recursive: true, force: true }))
  }
  return ` --settings ${citar(archAjustes)}${guia ? ` --append-system-prompt-file ${citar(archGuia)}` : ''}`
}

/** Qué skills propias tiene el proyecto: decide si al Asistente se le ofrece la herramienta `Skill` (`Agent` va siempre). */
export interface RecursosAsistente {
  skills: boolean
  /** Cada skill con su descripción («cuándo usarla»): con ella `guiaRecursos` arma la tabla de decisión del prompt de sistema. */
  lista?: RecursoGuia[]
}

/**
 * Skills que el propio repo trae en `.claude/skills` (el CLI las carga con `--setting-sources project`). Los `.claude/agents` del repo
 * también los carga el CLI y aparecen en la descripción de `Agent`: no necesitan guía aparte.
 */
export async function recursosDeCarpeta(ruta: string): Promise<RecursosAsistente> {
  const entradas = (d: string) => readdir(d, { withFileTypes: true }).catch(() => [])
  const lista: RecursoGuia[] = []
  for (const e of await entradas(join(ruta, '.claude', 'skills'))) {
    if (!e.isDirectory()) continue
    const archivo = join(ruta, '.claude', 'skills', e.name, 'SKILL.md')
    if (!(await stat(archivo).catch(() => undefined))) continue
    const c = await cabeceraDe(archivo)
    lista.push({ nombre: c.name || e.name, descripcion: c.description ?? '' })
  }
  return { skills: lista.length > 0, ...(lista.length ? { lista } : {}) }
}

/** `name` y `description` de la cabecera (frontmatter) de una skill del repo; vacío si no tiene o no se puede leer. */
async function cabeceraDe(archivo: string): Promise<{ name?: string; description?: string }> {
  try {
    const texto = (await readFile(archivo, 'utf8')).slice(0, 8000)
    const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(texto)
    if (!m) return {}
    const valor = (clave: string): string | undefined => {
      const hallada = new RegExp(`^${clave}:[ \\t]*(.*)((?:\\r?\\n(?:[ \\t]+.*|[ \\t]*(?=\\r?\\n[ \\t])))*)`, 'm').exec(m[1]!)
      if (!hallada) return undefined
      // Las descripciones largas suelen ir en varias líneas (`>-`, `|` o sangradas): sin juntarlas, la guía decía «skill: >-».
      const l = [hallada[1]!.trim().replace(/^[>|][+-]?\d*$/, ''), ...hallada[2]!.split('\n').map((x) => x.trim())].filter(Boolean).join(' ')
      if (!l) return undefined
      if (l.startsWith('"')) {
        try {
          return String(JSON.parse(l))
        } catch {
          /* no era JSON: se usa tal cual */
        }
      }
      return l.replace(/^['"]|['"]$/g, '')
    }
    const name = valor('name')
    const description = valor('description')
    return { ...(name ? { name } : {}), ...(description ? { description } : {}) }
  } catch {
    return {}
  }
}

/**
 * Plugin solo con las skills activas (sin MCP ni ganchos: el Asistente ya pasa su propio `--mcp-config`), para `claude -p` del
 * Asistente, y qué skills hay en total (las del plugin más las del `.claude/` del repo). `Skill` pesa en el contexto de todas las
 * llamadas: solo se ofrece si hay alguna.
 */
export async function pluginAgentesAsistente(proyectoId?: string, ruta?: string): Promise<{ dir?: string; recursos: RecursosAsistente }> {
  const repo: RecursosAsistente = ruta ? await recursosDeCarpeta(ruta) : { skills: false }
  if (!proyectoId) return { recursos: repo }
  try {
    const p = await construirPlugin(proyectoId, false)
    if (!p) return { recursos: repo }
    const lista = [...(p.recursos.lista ?? []), ...(repo.lista ?? [])]
    return { dir: p.dir, recursos: { skills: lista.length > 0, ...(lista.length ? { lista } : {}) } }
  } catch (err) {
    console.error('No se pudieron preparar las skills del Asistente:', err)
    return { recursos: repo }
  }
}

/** Borra los plugins generados hace más de DIAS_RETENCION días. */
export async function limpiarSesiones(): Promise<void> {
  try {
    const limite = Date.now() - DIAS_RETENCION * 24 * 3600 * 1000
    for (const nombre of await readdir(SESIONES)) {
      const ruta = join(SESIONES, nombre)
      if ((await stat(ruta)).mtimeMs < limite) await rm(ruta, { recursive: true, force: true })
    }
  } catch {
    // no existe todavía
  }
}
