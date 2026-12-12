import { randomBytes, timingSafeEqual } from 'node:crypto'
import { linkSync, renameSync, rmSync, statSync } from 'node:fs'
import { chmod, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { connect, createServer, type Server, type Socket } from 'node:net'
import { join } from 'node:path'
import { archivoTokenTareas, carpetaLatidos, LATIDO_MS, rutaSocketTareas, type PeticionTareas, type RespuestaTareas, type VidaApp } from './cliente'
import type { EjecutorOdesk } from '../herramientas-odesk'
import { HERRAMIENTA_HOOK_HISTORIAL, type PeticionHookHistorial } from '../../historial/hook'
import { esMarcaAutonomo } from './marca-autonomo'

const MAX_PETICION = 2_000_000

export interface ServidorTareas {
  ruta: string
  /** Comprueba ya (sin esperar al vigilante) que el socket sigue en su sitio y lo rehace si falta. */
  revisar(): Promise<void>
  cerrar(): Promise<void>
}

export interface OpcionesServidorTareas {
  /** Cada cuánto se renueva el latido y se revisa el socket (por defecto `LATIDO_MS`). */
  vigilanciaMs?: number
}

const ES_WINDOWS = process.platform === 'win32'

/** Servidor escuchando y el inodo de SU archivo de socket (en Windows, tubería con nombre: sin archivo). */
interface Escucha {
  servidor: Server
  ino?: number
}

const inodo = async (ruta: string): Promise<number | undefined> => (await stat(ruta).catch(() => undefined))?.ino

function inodoSync(ruta: string): number | undefined {
  try {
    return statSync(ruta).ino
  } catch {
    return undefined
  }
}

/** Si otro proceso atiende ya en esa ruta (otra instancia de Odesk abierta a la vez). */
function hayOtroEscuchando(ruta: string): Promise<boolean> {
  return new Promise((resolver) => {
    const s = connect(ruta)
    const fin = (v: boolean): void => {
      clearTimeout(t)
      s.destroy()
      resolver(v)
    }
    const t = setTimeout(() => fin(false), 1000)
    s.once('connect', () => fin(true))
    s.once('error', () => fin(false))
  })
}

/** El token vive en un archivo 0600: lo lee el servidor MCP (mismo usuario) para identificarse; otro usuario no puede. */
async function leerOCrearToken(dir: string): Promise<string> {
  const archivo = archivoTokenTareas(dir)
  try {
    const t = (await readFile(archivo, 'utf8')).trim()
    if (t.length >= 32) return t
  } catch {
    /* primer arranque */
  }
  const token = randomBytes(24).toString('hex')
  await mkdir(dir, { recursive: true })
  await writeFile(archivo, token + '\n', { mode: 0o600 })
  return token
}

/** Latidos de instancias que se cerraron de golpe (su proceso ya no existe): restos que no dicen nada. */
async function limpiarLatidosMuertos(carpeta: string): Promise<void> {
  for (const nombre of await readdir(carpeta).catch(() => [] as string[])) {
    const pid = Number(nombre.split('-')[0])
    if (!Number.isInteger(pid) || pid <= 0) continue
    try {
      process.kill(pid, 0)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ESRCH') await rm(join(carpeta, nombre), { force: true }).catch(() => undefined)
    }
  }
}

const igual = (a: string, b: string): boolean => {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

/**
 * Servidor local por el que la IA (a través del servidor MCP) usa las herramientas de la aplicación (tareas, git y GitHub). Solo este
 * proceso escribe los datos y toca los repositorios: las reglas son las mismas que para la interfaz. Todo lo que llega aquí es de la IA.
 */
export async function iniciarServidorTareas(
  dir: string,
  ejecutar: EjecutorOdesk,
  /** Escrituras de Claude Code en una terminal (gancho del plugin): las atiende el historial local. */
  alHistorial?: (p: PeticionHookHistorial, proyectoId: string) => Promise<void>,
  opciones: OpcionesServidorTareas = {}
): Promise<ServidorTareas> {
  const token = await leerOCrearToken(dir)
  const ruta = rutaSocketTareas(dir)
  const latidos = carpetaLatidos(dir)
  const archivoVida = join(latidos, `${process.pid}-${randomBytes(4).toString('hex')}.json`)
  let cerrado = false

  const conexiones = new Set<Socket>()
  const atender = (socket: Socket): void => {
    conexiones.add(socket)
    socket.on('close', () => conexiones.delete(socket))
    let buffer = ''
    socket.setEncoding('utf8')
    socket.on('error', () => socket.destroy())
    socket.on('data', (trozo: string) => {
      buffer += trozo
      if (buffer.length > MAX_PETICION) return void socket.destroy()
      let i: number
      while ((i = buffer.indexOf('\n')) >= 0) {
        const linea = buffer.slice(0, i)
        buffer = buffer.slice(i + 1)
        void responder(linea)
      }
    })
    const responder = async (linea: string): Promise<void> => {
      let id = ''
      try {
        const p = JSON.parse(linea) as Partial<PeticionTareas>
        id = String(p.id ?? '')
        if (typeof p.token !== 'string' || !igual(p.token, token)) return void socket.destroy()
        if (p.herramienta === HERRAMIENTA_HOOK_HISTORIAL) {
          const h = p.entrada as Partial<PeticionHookHistorial> | undefined
          if (alHistorial && p.proyectoId && h && (h.momento === 'antes' || h.momento === 'despues') && typeof h.ruta === 'string' && typeof h.herramienta === 'string') {
            await alHistorial({ momento: h.momento, ruta: h.ruta, herramienta: h.herramienta, ...(typeof h.sesion === 'string' ? { sesion: h.sesion } : {}) }, p.proyectoId).catch(() => undefined)
          }
          if (!socket.destroyed) socket.write(JSON.stringify({ id, texto: 'ok' } satisfies RespuestaTareas) + '\n')
          return
        }
        const r = await ejecutar(String(p.herramienta ?? ''), p.entrada, { proyectoId: p.proyectoId, ...(typeof p.cliente === 'string' ? { cliente: p.cliente.slice(0, 60) } : {}), ...(esMarcaAutonomo(p.autonomo) ? { autonomo: true } : {}) })
        const respuesta: RespuestaTareas = { id, ...r }
        if (!socket.destroyed) socket.write(JSON.stringify(respuesta) + '\n')
      } catch (err) {
        if (!socket.destroyed) socket.write(JSON.stringify({ id, texto: `Petición inválida: ${(err as Error).message}`, error: true }) + '\n')
      }
    }
  }

  /** Escucha en `ruta`. Lo que hubiera en ella (restos de una ejecución anterior u otra instancia) se reemplaza: atiende la última en abrir. */
  const escuchar = async (): Promise<Escucha> => {
    if (!ES_WINDOWS) await rm(ruta, { force: true })
    const servidor = createServer(atender)
    await new Promise<void>((resolver, rechazar) => {
      servidor.once('error', rechazar)
      servidor.listen(ruta, () => {
        servidor.off('error', rechazar)
        resolver()
      })
    })
    if (ES_WINDOWS) return { servidor }
    await chmod(ruta, 0o600).catch(() => undefined)
    return { servidor, ino: await inodo(ruta) }
  }

  /**
   * Deja de escuchar sin llevarse el socket de otra instancia. Al cerrar, Node (libuv) borra el archivo de `ruta` aunque ya no sea
   * el suyo: así una instancia que se cerraba dejaba sin socket a la que seguía abierta («Odesk no está abierto» con la app en
   * marcha). Si el archivo es de otra, se le hace antes un enlace duro y se devuelve a su sitio justo después. Síncrono a propósito:
   * `before-quit` no espera promesas y el proceso puede salir enseguida.
   */
  const soltar = (e: Escucha): Promise<void> => {
    let copia: string | undefined
    if (!ES_WINDOWS) {
      const actualIno = inodoSync(ruta)
      if (actualIno !== undefined && actualIno !== e.ino) {
        copia = `${ruta}.${process.pid}.conservar`
        try {
          rmSync(copia, { force: true })
          linkSync(ruta, copia)
        } catch {
          copia = undefined
        }
      }
    }
    const fin = new Promise<void>((resolver) => e.servidor.close(() => resolver())) // aquí libuv borra `ruta`
    if (copia) {
      try {
        renameSync(copia, ruta)
      } catch {
        rmSync(copia, { force: true })
      }
    }
    return fin
  }

  /** Latido de esta instancia: el cliente lo mira para no decir «Odesk no está abierto» si la app sigue en marcha. */
  const latir = async (): Promise<void> => {
    const vida: VidaApp = { pid: process.pid, latido: Date.now() }
    const tmp = `${archivoVida}.tmp`
    await mkdir(latidos, { recursive: true, mode: 0o700 }) // por si borraron la carpeta con la app abierta
    await writeFile(tmp, JSON.stringify(vida) + '\n', { mode: 0o600 })
    if (cerrado) return void (await rm(tmp, { force: true }))
    await rename(tmp, archivoVida)
  }

  let actual = await escuchar()
  await limpiarLatidosMuertos(latidos)
  await latir().catch(() => undefined)

  /**
   * Vigilante: si el archivo del socket desapareció (lo borró otra instancia al cerrarse, una limpieza, a mano) o es un resto sin
   * nadie detrás, se vuelve a escuchar. Si en la ruta atiende otra instancia viva, se respeta (no se pelean); cuando esa se cierre,
   * su archivo desaparece y esta lo recupera en la siguiente vuelta.
   */
  const revisarSocket = async (): Promise<void> => {
    if (ES_WINDOWS || cerrado) return
    const ino = await inodo(ruta)
    if (ino !== undefined && ino === actual.ino) return
    if (ino !== undefined && (await hayOtroEscuchando(ruta))) return
    if (cerrado) return
    void soltar(actual) // el viejo deja de aceptar; las peticiones en curso terminan igual
    actual = await escuchar()
    if (cerrado) void soltar(actual)
    else console.warn(`Socket de tareas rehecho en ${ruta} (había desaparecido).`)
  }
  let revisando: Promise<void> | undefined
  const revisar = (): Promise<void> =>
    (revisando ??= revisarSocket()
      .catch((err: Error) => console.error('Socket de tareas:', err.message))
      .finally(() => (revisando = undefined)))

  const vigilancia = setInterval(() => {
    void latir().catch(() => undefined)
    void revisar()
  }, opciones.vigilanciaMs ?? LATIDO_MS)
  vigilancia.unref()

  /** Quita el latido de esta instancia (síncrono, como `soltar`); el de otra abierta sigue valiendo. */
  const borrarLatido = (): void => rmSync(archivoVida, { force: true })

  return {
    ruta,
    revisar,
    cerrar: () => {
      cerrado = true
      clearInterval(vigilancia)
      borrarLatido()
      const fin = soltar(actual)
      for (const c of conexiones) c.destroy()
      return fin
    }
  }
}
