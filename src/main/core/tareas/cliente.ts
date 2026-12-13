import { createHash, randomBytes } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { connect } from 'node:net'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import type { ResultadoHerramienta } from '@shared/core/herramientas'

/** Los sockets Unix admiten unos 104-107 caracteres de ruta (según el sistema): con una carpeta de datos más larga se usa una ruta corta. */
const MAX_RUTA_SOCKET = 100

/** Socket local de la app (en Windows, una tubería con nombre): solo el proceso principal escribe las tareas. Cliente y servidor calculan la misma ruta. */
export function rutaSocketTareas(dir: string): string {
  if (process.platform === 'win32') return `\\\\.\\pipe\\odesk-tareas-${userInfo().username}`
  const propia = join(dir, 'tareas.sock')
  if (propia.length <= MAX_RUTA_SOCKET) return propia
  return join('/tmp', `odesk-tareas-${process.getuid?.() ?? 'u'}-${createHash('sha1').update(dir).digest('hex').slice(0, 12)}.sock`)
}
export const archivoTokenTareas = (dir: string): string => join(dir, 'tareas.token')
/**
 * Latidos de las instancias abiertas (`latidos/<pid>-<id>.json` = `{ pid, latido }`): dicen si Odesk está abierto aunque su socket
 * no responda. Uno por instancia: si se cierra una, el de la otra sigue valiendo.
 */
export const carpetaLatidos = (dir: string): string => join(dir, 'latidos')

/** Cada cuánto la app renueva su latido y comprueba que su socket sigue en su sitio (si falta, lo rehace). */
export const LATIDO_MS = 5_000
/** Sin latido durante este tiempo, la app no da señales (cerrada de golpe, colgada o el equipo estuvo suspendido). */
export const LATIDO_CADUCA_MS = 30_000
/** Cuánto reintenta el cliente con la app abierta y el socket sin responder: cubre de sobra una vuelta del vigilante (`LATIDO_MS`). */
export const REINTENTO_MS = 12_000
const PAUSA_REINTENTO_MS = 400

export interface VidaApp {
  pid: number
  latido: number
}

export type EstadoApp = { estado: 'abierta'; pid: number } | { estado: 'sin-senales'; pid: number; segundos: number } | { estado: 'cerrada' }

export const MENSAJE_APP_CERRADA = 'Odesk Code no está abierto: sus herramientas (tareas, proyectos, terminales, servicios…) solo funcionan con la aplicación en marcha.'

const mensajeSinCanal = (pid: number): string =>
  `Odesk Code SÍ está abierto (proceso ${pid}), pero su canal local de herramientas no respondió tras reintentar unos segundos. ` +
  'No le digas a la persona que Odesk está cerrado: es un fallo interno pasajero. Reintenta en un momento; si sigue igual, pídele que reinicie Odesk Code.'

const mensajeSinSenales = (pid: number, segundos: number): string =>
  `Odesk Code sigue en marcha (proceso ${pid}) pero no da señales desde hace ${segundos} s (¿colgado, o el equipo estuvo suspendido?). ` +
  'Reintenta en un momento; si sigue igual, pide a la persona que reinicie Odesk Code.'

const procesoVivo = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM' // existe, pero es de otro usuario
  }
}

const latidoValido = (v: Partial<VidaApp>): v is VidaApp =>
  typeof v.pid === 'number' && Number.isInteger(v.pid) && v.pid > 0 && typeof v.latido === 'number' && procesoVivo(v.pid)

/** Si hay una instancia de Odesk en marcha según los latidos (el socket puede faltar con la app abierta). */
export async function estadoApp(dir: string, ahora = Date.now()): Promise<EstadoApp> {
  const carpeta = carpetaLatidos(dir)
  let nombres: string[]
  try {
    nombres = (await readdir(carpeta)).filter((n) => n.endsWith('.json'))
  } catch {
    return { estado: 'cerrada' }
  }
  let sinSenales: EstadoApp | undefined
  for (const nombre of nombres) {
    let vida: Partial<VidaApp>
    try {
      vida = JSON.parse(await readFile(join(carpeta, nombre), 'utf8')) as Partial<VidaApp>
    } catch {
      continue
    }
    if (!latidoValido(vida)) continue
    const edad = ahora - vida.latido
    if (edad <= LATIDO_CADUCA_MS) return { estado: 'abierta', pid: vida.pid }
    sinSenales ??= { estado: 'sin-senales', pid: vida.pid, segundos: Math.round(edad / 1000) }
  }
  return sinSenales ?? { estado: 'cerrada' }
}

export interface PeticionTareas {
  id: string
  token: string
  herramienta: string
  entrada: unknown
  proyectoId?: string
  /** Nombre del cliente MCP que llama (para la pregunta de confirmación en Odesk). */
  cliente?: string
  /** `ODESK_AUTONOMO` del servidor MCP: la conversación que llama está en «Autónomo» (main la comprueba con `esMarcaAutonomo`). */
  autonomo?: string
}

export type RespuestaTareas = { id: string } & ResultadoHerramienta

/** Resultado de un intento: o la app contestó (bien o mal), o no se llegó a enviar nada (sin token o sin socket). */
type Intento = { tipo: 'respuesta'; resultado: ResultadoHerramienta } | { tipo: 'sin-conexion' }

const dormir = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/**
 * Llama a una herramienta de tareas en la app que está abierta. Es lo que hace el servidor MCP (otro proceso, lanzado por el CLI
 * de Claude): no toca los datos, se los pide a la app. Si no llega a conectar, mira el latido de la app (`estadoApp`): cerrada →
 * lo dice al momento; abierta → reintenta hasta `reintentarMs` (su vigilante rehace el socket si desapareció) y, si aun así no
 * conecta, dice que la app SÍ está abierta. Solo se reintenta lo que no llegó a enviarse: nunca se ejecuta nada dos veces.
 */
export async function llamarTareas(
  dir: string,
  herramienta: string,
  entrada: unknown,
  proyectoId?: string,
  esperaMs = 60_000,
  cliente?: string,
  reintentarMs = REINTENTO_MS,
  autonomo?: string
): Promise<ResultadoHerramienta> {
  const limite = Date.now() + Math.min(reintentarMs, esperaMs)
  for (;;) {
    const r = await intentarLlamada(dir, herramienta, entrada, proyectoId, esperaMs, cliente, autonomo)
    if (r.tipo === 'respuesta') return r.resultado
    const app = await estadoApp(dir)
    if (app.estado === 'cerrada') return { texto: MENSAJE_APP_CERRADA, error: true }
    if (app.estado === 'sin-senales') return { texto: mensajeSinSenales(app.pid, app.segundos), error: true }
    if (Date.now() >= limite) return { texto: mensajeSinCanal(app.pid), error: true }
    await dormir(PAUSA_REINTENTO_MS)
  }
}

async function intentarLlamada(dir: string, herramienta: string, entrada: unknown, proyectoId: string | undefined, esperaMs: number, cliente: string | undefined, autonomo?: string): Promise<Intento> {
  let token: string
  try {
    token = (await readFile(archivoTokenTareas(dir), 'utf8')).trim()
  } catch {
    return { tipo: 'sin-conexion' }
  }
  const id = randomBytes(6).toString('hex')
  return new Promise((resolver) => {
    const socket = connect(rutaSocketTareas(dir))
    let buffer = ''
    let hecho = false
    let conectado = false
    socket.setEncoding('utf8') // decodifica entre trozos: un acento partido en dos no se vuelve «�»
    const terminar = (r: Intento): void => {
      if (hecho) return
      hecho = true
      clearTimeout(timer)
      socket.destroy()
      resolver(r)
    }
    const responder = (resultado: ResultadoHerramienta): void => terminar({ tipo: 'respuesta', resultado })
    const timer = setTimeout(() => responder({ texto: 'Odesk Code no respondió a tiempo.', error: true }), esperaMs)
    socket.on('error', () =>
      conectado
        ? responder({ texto: 'Se cortó la conexión con Odesk Code mientras atendía la petición: comprueba el resultado antes de repetirla.', error: true })
        : terminar({ tipo: 'sin-conexion' })
    )
    socket.on('close', () => (conectado ? responder({ texto: 'Odesk Code cerró la conexión sin responder.', error: true }) : terminar({ tipo: 'sin-conexion' })))
    socket.on('connect', () => {
      conectado = true
      const p: PeticionTareas = { id, token, herramienta, entrada, ...(proyectoId ? { proyectoId } : {}), ...(cliente ? { cliente } : {}), ...(autonomo ? { autonomo } : {}) }
      socket.write(JSON.stringify(p) + '\n')
    })
    socket.on('data', (d: string) => {
      buffer += d
      const i = buffer.indexOf('\n')
      if (i < 0) return
      try {
        const r = JSON.parse(buffer.slice(0, i)) as RespuestaTareas
        if (r.id === id) responder({ texto: String(r.texto ?? ''), ...(r.error ? { error: true } : {}), ...(r.imagen ? { imagen: r.imagen } : {}) })
      } catch {
        responder({ texto: 'Respuesta inválida de Odesk Code.', error: true })
      }
    })
  })
}
