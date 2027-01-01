import { readFile, stat } from 'node:fs/promises'
import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { sinValoresCredencial } from '@shared/credenciales-herramientas'
import type { EventoAgente, PreguntaUsuario } from '@shared/core/agente'
import type { LlamadaHerramienta } from '@shared/core/herramientas'
import type { NuevaRegla, ReglaPermiso } from '@shared/core/permisos'
import type { ModoAutonomia } from '@shared/core/permisos'
import { motivoBloqueoAutonomo } from '../guardrails/autonomo'
import { esDestructiva } from '../guardrails/destructivo'
import { esBashSoloLectura } from '../guardrails/solo-lectura'
import { detectarSecretos, type Hallazgo } from '../guardrails/secretos'
import { grepSensible, motivoBashSensible, rutaSensible } from '../guardrails/acceso-sensible'
import { motivoTokenGit } from '../guardrails/git-token'
import { avisoSecretos } from './aprobador'
import type { PuertaHumana, SolicitudHumana } from '../orchestrator/puerta'
import { decidir, reglaDe } from '../permisos/reglas'
import type { PeticionPermiso, RespuestaPermiso } from '../suscripcion'
import { armarSudo, olvidarSolicitudSudo, registrarSolicitudSudo, reescribirSudo, sinSudo, tomarPasswordSudo, usaSudo } from './sudo'
import { PREFIJO_MCP } from '@shared/herramientas-odesk'
import type { AccesoEjecucion } from '@shared/acceso-equipo'

export interface DepsPermisoCli {
  puerta: PuertaHumana
  ejecucionId: string
  alEvento: (e: EventoAgente) => void
  senal?: AbortSignal
  /** Guardrails: motivo por el que se bloquea la llamada, o null. */
  validar: (l: LlamadaHerramienta) => Promise<string | null>
  reglas: () => Promise<readonly ReglaPermiso[]>
  guardarRegla: (r: NuevaRegla) => Promise<void>
  /** En «autónomo» nadie confirma: los comandos se aprueban solos salvo los catastróficos (`motivoBloqueoAutonomo`), que se deniegan. */
  autonomia?: ModoAutonomia
  /**
   * Acceso a credenciales ya autorizado en esta conversación: con la contraseña verificada una vez, el resto de accesos de la misma
   * conversación no la vuelven a pedir. Vive solo en memoria (cerrar la app lo olvida). Sin esto, se pide cada vez.
   */
  credenciales?: { autorizadas: () => boolean; autorizar: () => void }
  /**
   * «Acceso al equipo» (`main/acceso-equipo.ts`): dónde puede escribir el Asistente fuera del proyecto (con copia de respaldo previa) y
   * cómo se aísla cada comando. Sin esto, todo sigue como antes.
   */
  acceso?: AccesoEjecucion
  /**
   * Proyectos de este equipo de OTRO grupo (solo en el Asistente de un proyecto). Modificarlos exige confirmar con la contraseña
   * del equipo, aunque ya se haya escrito para otra cosa. `propias`: las carpetas del proyecto y de su grupo.
   */
  ajenos?: { proyectos: readonly ProyectoAjeno[]; propias: readonly string[] }
  /** Carpeta donde el CLI ejecuta los comandos (para mirar si la configuración de git que enseñarían lleva un token). */
  cwd?: string
}

export interface ProyectoAjeno {
  nombre: string
  ruta: string
}

/** Ruta real, aunque el archivo aún no exista (se resuelve el primer antecesor que sí). */
function rutaReal(ruta: string): string {
  try {
    return realpathSync(ruta)
  } catch {
    const padre = dirname(ruta)
    return padre === ruta ? ruta : join(rutaReal(padre), relative(padre, ruta))
  }
}

const contiene = (raiz: string, ruta: string): boolean => ruta === raiz || ruta.startsWith(raiz.endsWith(sep) ? raiz : raiz + sep)

/** El proyecto de otro grupo al que pertenece `ruta`; si hay carpetas anidadas, manda la más profunda. */
function duenoAjeno(ruta: string, ajenos: NonNullable<DepsPermisoCli['ajenos']>): ProyectoAjeno | null {
  const real = rutaReal(resolve(ruta))
  const propia = Math.max(0, ...ajenos.propias.map(rutaReal).filter((r) => contiene(r, real)).map((r) => r.length))
  let mejor: ProyectoAjeno | null = null
  let largo = propia
  for (const p of ajenos.proyectos) {
    const raiz = rutaReal(p.ruta)
    if (raiz.length > largo && contiene(raiz, real)) [mejor, largo] = [{ nombre: p.nombre, ruta: raiz }, raiz.length]
  }
  return mejor
}

/**
 * Proyectos de otro grupo que nombra un comando: rutas absolutas, `~`, variables asignadas en el mismo comando o del entorno, y rutas
 * relativas a la carpeta en la que deja cada `cd`. Es una revisión del texto (pregunta antes de ejecutar), no una caja: lo que de verdad
 * impide escribir es el montaje de solo lectura (`acceso.aislar`), que solo hay en Linux.
 */
function ajenosEnComando(comando: string, cwd: string, ajenos: NonNullable<DepsPermisoCli['ajenos']>): ProyectoAjeno[] {
  const casa = homedir()
  const vistos = new Map<string, ProyectoAjeno>()
  const apuntar = (p: ProyectoAjeno | null): void => void (p && vistos.set(p.ruta, p))
  const variables = new Map([['HOME', casa]])
  let actual = cwd
  const expandir = (t: string): string =>
    t
      .replace(/\$\(pwd\)|`pwd`/g, () => actual)
      .replace(/\$\{(\w+)\}|\$(\w+)/g, (todo, a: string | undefined, b: string | undefined) => {
        const n = (a ?? b)!
        return n === 'PWD' ? actual : (variables.get(n) ?? process.env[n] ?? todo)
      })
      .replace(/(^|[\s='"])~(?=\/|$)/g, (_t, antes: string) => antes + casa)
  for (const tramo of comando.replace(/\$\(pwd\)|`pwd`/g, '$PWD').split(/&&|\|\||[;|&\n()]/)) {
    const palabras = tramo.split(/[\s'"`<>]+/).filter(Boolean)
    for (const palabra of palabras) {
      const asignada = /^(\w+)=(.*)$/.exec(palabra)
      const t = expandir(asignada ? asignada[2]! : palabra.replace(/^--?[\w-]+=/, ''))
      if (asignada) variables.set(asignada[1]!, t)
      if (t) apuntar(duenoAjeno(resolve(actual, t), ajenos))
    }
    // Rutas con espacios, entre comillas.
    const texto = expandir(tramo)
    for (const p of ajenos.proyectos) if (new RegExp(`${p.ruta.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w.-])`).test(texto)) apuntar(duenoAjeno(p.ruta, ajenos))
    if (palabras[0] === 'cd' || palabras[0] === 'pushd') actual = resolve(actual, expandir(palabras.slice(1).find((x) => !x.startsWith('-')) ?? casa))
  }
  return [...vistos.values()]
}

const MAX_DETALLE = 1500
const recortar = (t: string): string => (t.length > MAX_DETALLE ? t.slice(0, MAX_DETALLE) + '\n[… recortado]' : t)
const META_SHELL = /[;&|`$()<>\n\\]/

const texto = (v: unknown): string => (typeof v === 'string' ? v : '')

/** Preguntas de `AskUserQuestion` en el formato de la app. */
function leerPreguntas(entrada: Record<string, unknown>): PreguntaUsuario[] {
  const qs = Array.isArray(entrada.questions) ? (entrada.questions as Record<string, unknown>[]) : []
  return qs
    .filter((q) => texto(q.question))
    .map((q) => ({
      pregunta: texto(q.question),
      ...(texto(q.header) ? { encabezado: texto(q.header) } : {}),
      opciones: (Array.isArray(q.options) ? (q.options as Record<string, unknown>[]) : [])
        .filter((o) => texto(o.label))
        .map((o) => ({ etiqueta: texto(o.label), ...(texto(o.description) ? { descripcion: texto(o.description) } : {}) })),
      ...(q.multiSelect === true ? { multiple: true } : {})
    }))
}

/** Herramienta del CLI -> llamada con el vocabulario de la app (guardrails, reglas y detección de lo destructivo). */
function traducir(p: PeticionPermiso): { llamada: LlamadaHerramienta; descripcion: string; simple: boolean } {
  const e = p.entrada
  const id = 'cli'
  switch (p.herramienta) {
    case 'Bash': {
      const linea = texto(e.command).trim()
      const [comando = '', ...args] = linea.split(/\s+/)
      return { llamada: { id, nombre: 'ejecutar_comando', entrada: { comando, args } }, descripcion: `$ ${linea}`, simple: !META_SHELL.test(linea) && !/['"]/.test(linea) }
    }
    case 'Write':
      return { llamada: { id, nombre: 'escribir_archivo', entrada: { ruta: texto(e.file_path), contenido: texto(e.content) } }, descripcion: `Escribir ${texto(e.file_path)}\n\n${recortar(texto(e.content))}`, simple: true }
    case 'Edit':
      return {
        llamada: { id, nombre: 'escribir_archivo', entrada: { ruta: texto(e.file_path), contenido: texto(e.new_string) } },
        descripcion: `Editar ${texto(e.file_path)}\n\n- ${recortar(texto(e.old_string)).replace(/\n/g, '\n- ')}\n+ ${recortar(texto(e.new_string)).replace(/\n/g, '\n+ ')}`,
        simple: true
      }
    case 'MultiEdit':
    case 'NotebookEdit':
      return { llamada: { id, nombre: 'escribir_archivo', entrada: { ruta: texto(e.file_path) || texto(e.notebook_path), contenido: '' } }, descripcion: `${p.herramienta} ${texto(e.file_path) || texto(e.notebook_path)}\n\n${recortar(JSON.stringify(e, null, 2))}`, simple: true }
    default:
      // (La confirmación queda en la conversación: una credencial que se guarda se muestra sin sus valores.)
      return { llamada: { id, nombre: p.herramienta, entrada: e }, descripcion: `${p.herramienta}\n${recortar(JSON.stringify(sinValoresCredencial(p.herramienta, e), null, 2))}`, simple: true }
  }
}

/** Motivo destructivo de un `Bash` (en un comando compuesto, cualquier tramo cuenta). */
function razonDestructiva(llamada: LlamadaHerramienta, linea: string | null, simple: boolean): string | null {
  return (
    esDestructiva(llamada.nombre, llamada.entrada) ??
    (linea !== null && !simple
      ? linea.split(/&&|\|\||[;|\n]/).map((t) => t.trim().split(/\s+/)).map(([comando = '', ...args]) => esDestructiva('ejecutar_comando', { comando, args })).find(Boolean) ?? null
      : null)
  )
}

const MAX_LECTURA_SECRETOS = 2 * 1024 * 1024

/** Credenciales de un archivo que el CLI quiere leer (las mismas reglas que el gancho). Ilegible, enorme o binario: ninguna. */
async function secretosDeArchivo(ruta: string): Promise<Hallazgo[]> {
  try {
    if (!ruta || !isAbsolute(ruta) || (await stat(ruta)).size > MAX_LECTURA_SECRETOS) return []
    const datos = await readFile(ruta)
    if (datos.subarray(0, 8000).includes(0)) return []
    return detectarSecretos(datos.toString('utf8'))
  } catch {
    return []
  }
}

/**
 * Acceso a credenciales o variables de entorno (archivo `.env`, claves, secretos de producción, `credenciales_obtener`…): se permite
 * solo si una persona escribe la contraseña del equipo en el modal (en cualquier modo de autonomía; sin nadie delante, como en las
 * tareas programadas, la solicitud se deniega sola). La contraseña se verifica en main (`core:sudo-verificar`, mismo registro que
 * `sudo`) y se descarta en cuanto se comprueba: no se guarda ni se usa para nada más.
 */
export async function pedirContrasena(
  d: DepsPermisoCli,
  alSolicitar: (id: string, s: SolicitudHumana) => void,
  o: { herramienta: string; contenido: string; motivo: string; escritura?: boolean }
): Promise<RespuestaPermiso> {
  const evento = (m: string): void => d.alEvento({ ejecucionId: d.ejecucionId, agente: 'asistente', profundidad: 0, tipo: 'guardrail', herramienta: o.herramienta, motivo: m } as EventoAgente)
  // Escribir en una carpeta protegida se autoriza cada vez (no vale la autorización de credenciales de la conversación).
  if (o.escritura) return pedirContrasenaEscritura(d, o, evento)
  if (d.credenciales?.autorizadas()) {
    evento(`acceso a credenciales permitido (ya autorizado en esta conversación): ${o.motivo}`)
    return { permitir: true }
  }
  const negado = `El usuario no autorizó este acceso a credenciales (${o.motivo}). No lo intentes por otra vía (cat, grep, sed, otro comando…); si necesitas un dato que no sea secreto, pídeselo al usuario.`
  let sid = ''
  try {
    const dec = await d.puerta.solicitar(
      {
        clase: 'accion',
        contenido: o.contenido,
        detalle: `El asistente quiere acceder a credenciales o variables de entorno: ${o.motivo}. Lo que lea se envía al modelo.`,
        herramienta: o.herramienta,
        sudo: true,
        credenciales: true
      },
      (id, sol) => {
        sid = id
        registrarSolicitudSudo(id)
        alSolicitar(id, sol)
      },
      d.senal
    )
    // Aprobado sin contraseña verificada (otra ventana, una respuesta forjada): no vale.
    const verificada = sid ? tomarPasswordSudo(sid) !== undefined : false
    if (!dec.aprobado || !verificada) {
      evento(`acceso a credenciales denegado: ${o.motivo}`)
      return { permitir: false, mensaje: dec.comentario ? `${negado} Comentario del usuario: ${dec.comentario}` : negado }
    }
    d.credenciales?.autorizar()
    evento(`acceso a credenciales autorizado con la contraseña del equipo: ${o.motivo}`)
    return { permitir: true }
  } finally {
    if (sid) olvidarSolicitudSudo(sid)
  }
}

async function pedirContrasenaEscritura(d: DepsPermisoCli, o: { herramienta: string; contenido: string; motivo: string }, evento: (m: string) => void): Promise<RespuestaPermiso> {
  const alSolicitar = (solicitudId: string, s: SolicitudHumana): void =>
    d.alEvento({ ejecucionId: d.ejecucionId, agente: 'asistente', profundidad: 0, tipo: 'solicitud_humana', solicitudId, ...s } as EventoAgente)
  let sid = ''
  try {
    const dec = await d.puerta.solicitar(
      { clase: 'accion', contenido: o.contenido, detalle: o.motivo, herramienta: o.herramienta, sudo: true, credenciales: true, escritura: true },
      (id, sol) => {
        sid = id
        registrarSolicitudSudo(id)
        alSolicitar(id, sol)
      },
      d.senal
    )
    const verificada = sid ? tomarPasswordSudo(sid) !== undefined : false
    if (!dec.aprobado || !verificada) {
      evento(`escritura denegada: ${o.motivo}`)
      return { permitir: false, mensaje: `El usuario no autorizó escribir ahí (${o.motivo}). No lo intentes por otra vía; explícale qué cambio hace falta y que lo haga él.` }
    }
    evento(`escritura autorizada con la contraseña del equipo: ${o.motivo}`)
    return { permitir: true }
  } finally {
    if (sid) olvidarSolicitudSudo(sid)
  }
}

/** «¿Seguro que deseas modificar el proyecto X?» + contraseña del equipo (aquí y desde el celular). Sin nadie delante, se deniega. */
async function confirmarAjeno(d: DepsPermisoCli, p: ProyectoAjeno, herramienta: string, contenido: string): Promise<RespuestaPermiso> {
  const evento = (m: string): void => d.alEvento({ ejecucionId: d.ejecucionId, agente: 'asistente', profundidad: 0, tipo: 'guardrail', herramienta, motivo: m } as EventoAgente)
  const pregunta = `¿Seguro que deseas modificar el proyecto «${p.nombre}»? Es de otro grupo.`
  let sid = ''
  try {
    const dec = await d.puerta.solicitar(
      { clase: 'accion', contenido: `${pregunta}\n\n${contenido}`, detalle: pregunta, herramienta, sudo: true, credenciales: true, escritura: true, proyectoAjeno: p.nombre },
      (id, sol) => {
        sid = id
        registrarSolicitudSudo(id)
        d.alEvento({ ejecucionId: d.ejecucionId, agente: 'asistente', profundidad: 0, tipo: 'solicitud_humana', solicitudId: id, ...sol } as EventoAgente)
      },
      d.senal
    )
    const verificada = sid ? tomarPasswordSudo(sid) !== undefined : false
    if (!dec.aprobado || !verificada) {
      evento(`cambio denegado en el proyecto de otro grupo «${p.nombre}»`)
      return { permitir: false, mensaje: `El usuario no autorizó modificar el proyecto «${p.nombre}». No lo intentes por otra vía; explícale qué cambio hace falta.` }
    }
    evento(`cambios en el proyecto de otro grupo «${p.nombre}» autorizados con la contraseña del equipo`)
    return { permitir: true }
  } finally {
    if (sid) olvidarSolicitudSudo(sid)
  }
}

/** Una confirmación por proyecto y por ejecución (las llamadas en paralelo comparten la misma); si se niega, se vuelve a preguntar. */
function crearPuertaAjenos(d: DepsPermisoCli): { abiertos: Set<string>; pedir: (p: ProyectoAjeno, herramienta: string, contenido: string) => Promise<RespuestaPermiso> } {
  const abiertos = new Set<string>()
  const pedidas = new Map<string, Promise<RespuestaPermiso>>()
  return {
    abiertos,
    pedir: (p, herramienta, contenido) => {
      let r = pedidas.get(p.ruta)
      if (!r) {
        r = confirmarAjeno(d, p, herramienta, contenido).then((res) => {
          if (res.permitir) abiertos.add(p.ruta)
          else pedidas.delete(p.ruta)
          return res
        })
        pedidas.set(p.ruta, r)
      }
      return r
    }
  }
}

const EDICIONES = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])

/**
 * `Edit`/`Write` con «Acceso al equipo»: el gancho `acceso.cjs` manda aquí toda escritura fuera de la carpeta de trabajo.
 *  - proyecto (y su grupo, adjuntos) o temporales: como dentro del proyecto (en «Preguntar», la confirmación de siempre);
 *  - carpetas permitidas: respaldo y adelante (en «Preguntar», tras confirmar);
 *  - fuera: en «autónomo» se deniega; si no, se pregunta cada vez (sin «recordar» ni reglas) y se respalda;
 *  - sistema o credenciales: contraseña del equipo cada vez (en «autónomo», denegado).
 * Devuelve `null` si hay que seguir con el flujo normal.
 */
async function decidirEdicion(p: PeticionPermiso, d: DepsPermisoCli & { acceso: AccesoEjecucion }, alSolicitar: (id: string, s: SolicitudHumana) => void): Promise<RespuestaPermiso | null> {
  const ruta = texto(p.entrada.file_path) || texto(p.entrada.notebook_path)
  if (!ruta) return { permitir: false, mensaje: 'Falta la ruta del archivo.' }
  if (!isAbsolute(ruta)) return null // relativa a la carpeta de trabajo: la decide el CLI como siempre
  const { clase, ruta: real, motivo, noPermitible } = await d.acceso.clasificar(ruta)
  const evento = (m: string): void => d.alEvento({ ejecucionId: d.ejecucionId, agente: 'asistente', profundidad: 0, tipo: 'guardrail', herramienta: p.herramienta, motivo: m } as EventoAgente)
  const respaldarYSeguir = async (): Promise<RespuestaPermiso> => {
    try {
      await d.acceso.respaldar(real, p.herramienta)
    } catch (err) {
      return { permitir: false, mensaje: `No se pudo guardar la copia de respaldo de «${real}» antes de cambiarlo (${(err as Error).message}); no se cambia.` }
    }
    return { permitir: true }
  }
  if (clase === 'proyecto' || clase === 'temporal') return d.autonomia === 'preguntar' || !d.autonomia ? null : { permitir: true }
  if (clase === 'protegida') {
    if (d.autonomia === 'autonomo') {
      evento(`escritura bloqueada en modo autónomo: «${real}» es ${motivo}`)
      return { permitir: false, mensaje: `Bloqueado en modo autónomo: «${real}» es ${motivo}. No lo intentes de otra forma; explícale al usuario qué cambio hace falta.` }
    }
    const r = await pedirContrasena(d, alSolicitar, { herramienta: p.herramienta, contenido: `${p.herramienta} «${real}»`, motivo: `«${real}» es ${motivo}`, escritura: true })
    return r.permitir ? respaldarYSeguir() : r
  }
  if (clase === 'permitida' && d.autonomia && d.autonomia !== 'preguntar') return respaldarYSeguir()
  if (clase === 'fuera' && d.autonomia === 'autonomo') {
    evento(`escritura fuera de las carpetas permitidas: «${real}»`)
    return {
      permitir: false,
      mensaje: noPermitible
        ? `«${real}» está fuera del proyecto y de las carpetas permitidas, y su carpeta no se puede permitir (${noPermitible}): en modo autónomo no se escribe ahí. No lo intentes de otra forma; explícale al usuario qué cambio hace falta para que lo haga él.`
        : `«${real}» está fuera del proyecto y de las carpetas permitidas: en modo autónomo no se escribe ahí. Si hace falta, pídele al usuario que añada la carpeta en Ajustes → «Acceso del Asistente».`
    }
  }
  const dec = await d.puerta.solicitar(
    {
      clase: 'accion',
      contenido: `${p.herramienta} «${real}»`,
      detalle: clase === 'permitida' ? `El asistente quiere cambiar un archivo de una carpeta permitida (se guarda una copia antes).` : `El asistente quiere cambiar un archivo FUERA del proyecto y de las carpetas permitidas (se guarda una copia antes).`,
      herramienta: p.herramienta,
      // Se pregunta cada vez: «No volver a preguntar» no haría nada aquí.
      sinRecordar: true
    },
    alSolicitar,
    d.senal
  )
  if (!dec.aprobado) return { permitir: false, mensaje: dec.comentario ? `El usuario lo rechazó: ${dec.comentario}` : 'El usuario rechazó este cambio.' }
  return respaldarYSeguir()
}

/**
 * Lectura de un archivo sensible por su nombre (`.env`, claves…) o con posibles credenciales dentro: su contenido iría al modelo.
 * Pide la contraseña del equipo. Si no es sensible por nombre y al revisarlo aquí ya no tiene credenciales, se deja leer.
 */
async function leerConSecretos(p: PeticionPermiso, d: DepsPermisoCli, alSolicitar: (id: string, s: SolicitudHumana) => void): Promise<RespuestaPermiso> {
  const ruta = texto(p.entrada.file_path)
  const porNombre = rutaSensible(ruta)
  const hallazgos = await secretosDeArchivo(ruta)
  if (!porNombre && !hallazgos.length) return { permitir: true }
  return pedirContrasena(d, alSolicitar, {
    herramienta: 'Read',
    contenido: hallazgos.length ? avisoSecretos(`«${ruta}»`, hallazgos, 'el asistente no recibe el archivo y sigue sin él.') : `Leer «${ruta}»`,
    motivo: `leer «${ruta}»${porNombre ? ' (archivo de credenciales)' : ' (contiene posibles credenciales)'}`
  })
}

/**
 * Responde a lo que el CLI de suscripción no puede decidir solo (`--permission-prompt-tool stdio`): las preguntas con opciones
 * (`AskUserQuestion`) y los permisos para escribir, ejecutar o usar herramientas. Mismas garantías que en modo API: los guardrails y
 * las reglas de denegación van primero, lo destructivo siempre se pregunta y nunca se recuerda.
 */
export function crearPermisoCli(d: DepsPermisoCli): (p: PeticionPermiso) => Promise<RespuestaPermiso> {
  const puerta = crearPuertaAjenos(d)
  const decision = crearDecision(d, puerta)
  if (!d.acceso) return decision
  const acceso = d.acceso
  // Un comando aprobado se ejecuta aislado (si esta ejecución aísla). Los de `sudo` no: ya los confirmó la persona con su contraseña
  // y el ayudante de `sudo -A` vive en una carpeta que el aislamiento no deja ver.
  return async (p) => {
    const r = await decision(p)
    if (!r.permitir || p.herramienta !== 'Bash' || usaSudo(texto(p.entrada.command))) return r
    const entrada = r.entrada ?? p.entrada
    const cmd = texto(entrada.command)
    const cerrados = d.ajenos?.proyectos.map((x) => rutaReal(x.ruta)).filter((x) => !puerta.abiertos.has(x))
    const aislado = cmd ? acceso.aislar(cmd, [...puerta.abiertos], cerrados) : null
    return aislado ? { permitir: true, entrada: { ...entrada, command: aislado } } : r
  }
}

function crearDecision(d: DepsPermisoCli, ajenos: ReturnType<typeof crearPuertaAjenos>): (p: PeticionPermiso) => Promise<RespuestaPermiso> {
  const recordadas = new Set<string>()
  const alSolicitar = (solicitudId: string, s: SolicitudHumana): void =>
    d.alEvento({ ejecucionId: d.ejecucionId, agente: 'asistente', profundidad: 0, tipo: 'solicitud_humana', solicitudId, ...s } as EventoAgente)

  return async (p) => {
    try {
      if (p.herramienta === 'AskUserQuestion') {
        const preguntas = leerPreguntas(p.entrada)
        if (!preguntas.length) return { permitir: true }
        // En «Autónomo» nadie va a contestar: esperar pararía la tarea. El modelo decide y sigue (y lo dice en su respuesta).
        if (d.autonomia === 'autonomo') {
          return {
            permitir: false,
            mensaje:
              'Modo autónomo: no hay nadie para contestar y la tarea no debe pararse. Decide tú: elige la opción recomendada o, si no la hay, la más segura y fácil de deshacer; sigue trabajando y, al terminar, di qué decidiste y por qué para que la persona pueda cambiarlo.'
          }
        }
        const dec = await d.puerta.solicitar({ clase: 'pregunta', contenido: preguntas.map((q) => q.pregunta).join('\n'), preguntas }, alSolicitar, d.senal)
        if (!dec.aprobado) return { permitir: false, mensaje: dec.comentario ? `El usuario no quiso responder: ${dec.comentario}` : 'El usuario no quiso responder las preguntas.' }
        return { permitir: true, entrada: { ...p.entrada, answers: dec.respuestas ?? {} } }
      }

      // `Read`/`Grep` solo llegan aquí si el gancho de la guardia vio un archivo sensible («ask»): lo demás el CLI lo lee sin preguntar.
      if (p.herramienta === 'Read') return await leerConSecretos(p, d, alSolicitar)
      if (p.herramienta === 'Grep') {
        const motivo = grepSensible(p.entrada)
        return motivo ? await pedirContrasena(d, alSolicitar, { herramienta: 'Grep', contenido: `Grep ${JSON.stringify(p.entrada)}`, motivo }) : { permitir: true }
      }
      if (p.herramienta === `${PREFIJO_MCP}credenciales_obtener`) {
        const nombre = texto(p.entrada.nombre) || 'credencial'
        return await pedirContrasena(d, alSolicitar, { herramienta: p.herramienta, contenido: `Obtener los valores de la credencial «${nombre}»`, motivo: `obtener los valores de «${nombre}»` })
      }

      // Proyecto de otro grupo: primero la confirmación con contraseña, en cualquier modo de autonomía.
      if (d.ajenos && EDICIONES.has(p.herramienta)) {
        const ruta = texto(p.entrada.file_path) || texto(p.entrada.notebook_path)
        const ajeno = ruta ? duenoAjeno(resolve(d.cwd ?? '/', ruta), d.ajenos) : null
        if (ajeno) {
          const { llamada, simple } = traducir(p)
          const bloqueoAjeno = await d.validar(llamada)
          if (bloqueoAjeno) return { permitir: false, mensaje: `Bloqueado: ${bloqueoAjeno}` }
          if (simple && decidir(await d.reglas(), llamada) === 'denegar') return { permitir: false, mensaje: 'Una regla de permisos de este proyecto lo deniega.' }
          const r = await ajenos.pedir(ajeno, p.herramienta, `${p.herramienta} «${ruta}»`)
          if (!r.permitir) return r
          const c = d.acceso ? await d.acceso.clasificar(resolve(d.cwd ?? '/', ruta)) : null
          if (c && c.clase !== 'protegida') {
            try {
              await d.acceso!.respaldar(c.ruta, p.herramienta)
            } catch (err) {
              return { permitir: false, mensaje: `No se pudo guardar la copia de respaldo de «${c.ruta}» antes de cambiarlo (${(err as Error).message}); no se cambia.` }
            }
            return { permitir: true }
          }
          if (!c) return { permitir: true }
          // Además protegido: sigue el flujo normal, que pide su propia confirmación.
        }
      }
      if (d.ajenos && p.herramienta === 'Bash' && !esBashSoloLectura(texto(p.entrada.command))) {
        for (const ajeno of ajenosEnComando(texto(p.entrada.command), d.cwd ?? '/', d.ajenos)) {
          const r = await ajenos.pedir(ajeno, 'Bash', `$ ${texto(p.entrada.command)}`)
          if (!r.permitir) return r
        }
      }

      if (d.acceso && EDICIONES.has(p.herramienta)) {
        const r = await decidirEdicion(p, { ...d, acceso: d.acceso }, alSolicitar)
        if (r) return r
      }

      const { llamada, descripcion, simple } = traducir(p)
      const bloqueo = await d.validar(llamada)
      if (bloqueo) return { permitir: false, mensaje: `Bloqueado: ${bloqueo}` }
      const regla = simple ? decidir(await d.reglas(), llamada) : null
      if (regla === 'denegar') return { permitir: false, mensaje: 'Una regla de permisos de este proyecto lo deniega.' }
      // Comando que lee credenciales o variables de entorno: contraseña del equipo, aunque sea de solo lectura o esté en «autónomo».
      // Con `sudo` va por su propio modal, que ya pide la contraseña.
      const cmdBash = p.herramienta === 'Bash' && !usaSudo(texto(p.entrada.command)) ? texto(p.entrada.command) : ''
      const motivoSensible = cmdBash ? (motivoBashSensible(cmdBash) ?? (d.cwd ? await motivoTokenGit(cmdBash, d.cwd) : null)) : null
      if (motivoSensible) {
        if (d.autonomia === 'autonomo') {
          const bloqueoAuto = motivoBloqueoAutonomo(texto(p.entrada.command))
          if (bloqueoAuto) return { permitir: false, mensaje: `Bloqueado en modo autónomo: ${bloqueoAuto}. No lo intentes de otra forma.` }
        }
        const r = await pedirContrasena(d, alSolicitar, { herramienta: 'Bash', contenido: descripcion, motivo: motivoSensible })
        if (!r.permitir) return r
        const razonCmd = razonDestructiva(llamada, texto(p.entrada.command), simple)
        if (!razonCmd) return r
        // Además destructivo: la contraseña no sustituye a la confirmación de lo destructivo (sigue abajo).
      }
      // `sudo`: el CLI no tiene terminal donde pedir la contraseña. Se pide en el modal (en cualquier modo de autonomía: hace
      // falta una persona) y el comando se reescribe a `sudo -A` con el ayudante de la app (`./sudo.ts`).
      if (p.herramienta === 'Bash' && process.platform !== 'win32' && usaSudo(texto(p.entrada.command))) {
        const linea = texto(p.entrada.command).trim()
        const interior = sinSudo(linea)
        if (d.autonomia === 'autonomo') {
          const motivo = motivoBloqueoAutonomo(interior)
          if (motivo) {
            d.alEvento({ ejecucionId: d.ejecucionId, agente: 'asistente', profundidad: 0, tipo: 'guardrail', herramienta: 'Bash', motivo } as EventoAgente)
            return { permitir: false, mensaje: `Bloqueado en modo autónomo: ${motivo}. No lo intentes de otra forma.` }
          }
        }
        const [c = '', ...a] = interior.split(/\s+/)
        const razon = razonDestructiva({ id: 'cli', nombre: 'ejecutar_comando', entrada: { comando: c, args: a } }, interior, !META_SHELL.test(interior) && !/['"]/.test(interior))
        let sid = ''
        try {
          const dec = await d.puerta.solicitar(
            {
              clase: 'accion',
              contenido: descripcion,
              detalle: `El asistente necesita permisos de administrador (sudo) para este comando${razon ? ` — ACCIÓN DESTRUCTIVA: ${razon}` : ''}`,
              herramienta: 'Bash',
              sudo: true,
              ...(razon ? { destructivo: true } : {})
            },
            (id, s) => {
              sid = id
              registrarSolicitudSudo(id)
              alSolicitar(id, s)
            },
            d.senal
          )
          const password = sid ? tomarPasswordSudo(sid) : undefined
          if (!dec.aprobado) return { permitir: false, mensaje: dec.comentario ? `El usuario denegó los permisos de administrador: ${dec.comentario}` : 'El usuario denegó los permisos de administrador (sudo). No lo intentes de otra forma.' }
          if (!password) return { permitir: false, mensaje: 'No se recibió la contraseña de administrador.' }
          const { askpass, token } = await armarSudo(password, d.senal)
          return { permitir: true, entrada: { ...p.entrada, command: reescribirSudo(linea, askpass, token) } }
        } finally {
          if (sid) olvidarSolicitudSudo(sid)
        }
      }
      if (d.autonomia === 'autonomo' && p.herramienta === 'Bash') {
        const motivo = motivoBloqueoAutonomo(texto(p.entrada.command))
        if (!motivo) return { permitir: true }
        d.alEvento({ ejecucionId: d.ejecucionId, agente: 'asistente', profundidad: 0, tipo: 'guardrail', herramienta: 'Bash', motivo } as EventoAgente)
        return {
          permitir: false,
          mensaje: `Bloqueado en modo autónomo: ${motivo}. No lo intentes de otra forma; si de verdad hace falta, explícale al usuario qué comando debe ejecutar él y por qué.`
        }
      }
      const razon = razonDestructiva(llamada, p.herramienta === 'Bash' ? texto(p.entrada.command) : null, simple)
      if (!razon && regla === 'permitir') return { permitir: true }
      // Un `Bash` que solo lee (grep, ls, git log, sed -n…) vale lo mismo que Read/Grep, que ya se permiten siempre: no se pregunta.
      if (!razon && p.herramienta === 'Bash' && esBashSoloLectura(texto(p.entrada.command))) return { permitir: true }
      if (!razon && recordadas.has(p.herramienta)) return { permitir: true }

      const oferta = !razon && simple ? reglaDe(llamada) : null
      const dec = await d.puerta.solicitar(
        {
          clase: 'accion',
          contenido: descripcion,
          detalle: `El asistente quiere usar «${p.herramienta}»${razon ? ` — ACCIÓN DESTRUCTIVA: ${razon}` : ''}`,
          herramienta: p.herramienta,
          ...(razon ? { destructivo: true } : {}),
          ...(oferta ? { puedeSiempre: true } : {})
        },
        alSolicitar,
        d.senal
      )
      if (!dec.aprobado) return { permitir: false, mensaje: dec.comentario ? `El usuario lo rechazó: ${dec.comentario}` : 'El usuario rechazó esta acción.' }
      if (dec.recordar && !razon) recordadas.add(p.herramienta)
      if (dec.siempre && oferta) await d.guardarRegla(oferta).catch(() => undefined)
      return { permitir: true }
    } catch {
      return { permitir: false, mensaje: 'Cancelado.' }
    }
  }
}
