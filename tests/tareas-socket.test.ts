import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { carpetaLatidos, estadoApp, LATIDO_CADUCA_MS, llamarTareas, MENSAJE_APP_CERRADA, rutaSocketTareas } from '../src/main/core/tareas/cliente'
import { iniciarServidorTareas, type ServidorTareas } from '../src/main/core/tareas/servidor'

/**
 * El socket local entre el servidor MCP y la app. Caso real que lo motivó: con dos Odesk abiertos, el que se cerraba borraba el
 * socket del otro y la IA decía «Odesk no está abierto» con la app en marcha, durante horas.
 */

const VIGILANCIA_MS = 60
let dir: string
const abiertos: ServidorTareas[] = []

/** Una «instancia de Odesk»: responde con su nombre, para saber cuál atendió. */
async function instancia(nombre: string): Promise<ServidorTareas> {
  const s = await iniciarServidorTareas(dir, async (herramienta) => ({ texto: `${nombre}:${herramienta}` }), undefined, { vigilanciaMs: VIGILANCIA_MS })
  abiertos.push(s)
  return s
}

const llamar = (reintentarMs?: number) => llamarTareas(dir, 'listar_tareas', {}, undefined, 60_000, undefined, reintentarMs)
const esperar = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
/** Escribe a mano el latido de una «instancia». */
async function latido(contenido: string, nombre = 'prueba.json'): Promise<void> {
  await mkdir(carpetaLatidos(dir), { recursive: true })
  await writeFile(join(carpetaLatidos(dir), nombre), contenido)
}
const latidosEnDisco = async (): Promise<string[]> => (await readdir(carpetaLatidos(dir)).catch(() => [] as string[])).filter((n) => n.endsWith('.json'))
/** Un pid que seguro ya no existe. */
const pidMuerto = (): number => spawnSync(process.execPath, ['-e', '']).pid!

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'odesk-socket-'))
})

afterEach(async () => {
  for (const s of abiertos.splice(0)) await s.cerrar()
  await rm(dir, { recursive: true, force: true })
})

describe('socket de tareas con varias instancias', () => {
  it('si se cierra una instancia, no se lleva el socket de la que sigue abierta', async () => {
    const a = await instancia('A')
    const b = await instancia('B') // la última en abrir atiende
    expect((await llamar(0)).texto).toBe('B:listar_tareas')

    await a.cerrar() // antes: libuv borraba aquí el archivo de B
    expect(existsSync(rutaSocketTareas(dir))).toBe(true)
    expect((await llamar(0)).texto).toBe('B:listar_tareas')
    expect(b.ruta).toBe(rutaSocketTareas(dir))
  })

  it('si se cierra la que atendía, la otra recupera el socket sola y el cliente ni se entera', async () => {
    await instancia('A')
    const b = await instancia('B')
    await b.cerrar() // borra su socket (es suyo): A sigue abierta sin él
    const r = await llamar() // reintenta mientras el vigilante de A lo rehace
    expect(r.error).toBeUndefined()
    expect(r.texto).toBe('A:listar_tareas')
  })

  it('dos instancias vivas no se pelean por la ruta', async () => {
    await instancia('A')
    await instancia('B')
    const ino = (await stat(rutaSocketTareas(dir))).ino
    await esperar(VIGILANCIA_MS * 5)
    expect((await stat(rutaSocketTareas(dir))).ino).toBe(ino)
    expect((await llamar(0)).texto).toBe('B:listar_tareas')
  })
})

describe('vigilante del socket', () => {
  it('si borran el archivo del socket con la app abierta, se rehace y la llamada funciona', async () => {
    await instancia('A')
    await rm(rutaSocketTareas(dir))
    const r = await llamar()
    expect(r).toEqual({ texto: 'A:listar_tareas' })
  })

  it('un resto sin nadie detrás se reemplaza; otro proceso que sí escucha se respeta hasta que se va', async () => {
    const a = await instancia('A')
    const ruta = rutaSocketTareas(dir)
    await rm(ruta)
    await writeFile(ruta, '') // resto: existe pero nadie atiende
    await a.revisar()
    expect((await llamar(0)).texto).toBe('A:listar_tareas')

    // Otro proceso ocupa la ruta (p. ej. `pnpm dev` a la vez): A no se la quita…
    await rm(ruta)
    const otro = createServer((c) => c.end())
    await new Promise<void>((r) => otro.listen(ruta, () => r()))
    const inoOtro = (await stat(ruta)).ino
    await a.revisar()
    expect((await stat(ruta)).ino).toBe(inoOtro)
    // …y cuando se cierra (y con él su archivo), A la recupera.
    await new Promise<void>((r) => otro.close(() => r()))
    await a.revisar()
    expect((await llamar(0)).texto).toBe('A:listar_tareas')
  })
})

describe('mensajes al no conectar', () => {
  it('sin app: «no está abierto», al momento y sin reintentar', async () => {
    const t = Date.now()
    expect(await llamar()).toEqual({ texto: MENSAJE_APP_CERRADA, error: true })
    expect(Date.now() - t).toBeLessThan(1000)
  })

  it('tras cerrar la app de verdad: «no está abierto» al momento (el latido se va con ella)', async () => {
    const a = await instancia('A')
    expect((await estadoApp(dir)).estado).toBe('abierta')
    await a.cerrar()
    abiertos.splice(0)
    expect(await latidosEnDisco()).toEqual([])
    const t = Date.now()
    expect((await llamar()).texto).toBe(MENSAJE_APP_CERRADA)
    expect(Date.now() - t).toBeLessThan(1000)
  })

  it('cerrada de golpe (latido de un proceso que ya no existe): «no está abierto»', async () => {
    await latido(JSON.stringify({ pid: pidMuerto(), latido: Date.now() }))
    expect((await llamar()).texto).toBe(MENSAJE_APP_CERRADA)
  })

  it('abierta pero sin socket tras reintentar: dice que SÍ está abierta, nunca que está cerrada', async () => {
    await writeFile(join(dir, 'tareas.token'), 'x'.repeat(48) + '\n')
    await latido(JSON.stringify({ pid: process.pid, latido: Date.now() }))
    const t = Date.now()
    const r = await llamar(600)
    expect(Date.now() - t).toBeGreaterThanOrEqual(600)
    expect(r.error).toBe(true)
    expect(r.texto).toMatch(/SÍ está abierto \(proceso \d+\)/)
    expect(r.texto).not.toMatch(/no está abierto/)
  })

  it('proceso vivo sin latido reciente: dice que no da señales, no que está cerrada', async () => {
    await latido(JSON.stringify({ pid: process.pid, latido: Date.now() - LATIDO_CADUCA_MS - 5000 }))
    const r = await llamar()
    expect(r.texto).toMatch(/sigue en marcha .* no da señales desde hace \d+ s/)
    expect(r.texto).not.toMatch(/no está abierto/)
  })

  it('un latido roto o con pid inválido cuenta como cerrada', async () => {
    for (const contenido of ['{', JSON.stringify({ pid: 0, latido: Date.now() }), JSON.stringify({ pid: -1, latido: Date.now() }), JSON.stringify({ pid: 'x' })]) {
      await latido(contenido)
      expect((await estadoApp(dir)).estado).toBe('cerrada')
    }
  })

  it('el latido se renueva solo mientras la app está abierta', async () => {
    await instancia('A')
    const [archivo] = await latidosEnDisco()
    const leer = async (): Promise<{ pid: number; latido: number }> => JSON.parse(await readFile(join(carpetaLatidos(dir), archivo!), 'utf8'))
    const primero = await leer()
    expect(primero.pid).toBe(process.pid)
    await esperar(VIGILANCIA_MS * 3)
    expect((await leer()).latido).toBeGreaterThan(primero.latido)
  })

  it('al abrir se limpian los latidos de instancias que murieron de golpe; los de otras vivas se quedan', async () => {
    const muerto = pidMuerto()
    await latido(JSON.stringify({ pid: muerto, latido: Date.now() }), `${muerto}-dead.json`)
    await latido(JSON.stringify({ pid: process.pid, latido: Date.now() }), `${process.pid}-otra.json`)
    await instancia('A')
    const nombres = await latidosEnDisco()
    expect(nombres).not.toContain(`${muerto}-dead.json`)
    expect(nombres).toContain(`${process.pid}-otra.json`)
    expect(nombres).toHaveLength(2)
  })
})
