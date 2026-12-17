import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as esperar } from 'node:timers/promises'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { VOZ_POR_DEFECTO } from '../src/shared/videos'
import { identidad } from '../src/main/compilaciones/procesos'
import { configKokoro, VozKokoro } from '../src/main/videos/voz/kokoro'
import { KokoroLocal, KokoroNoListo, motivoSinSoporte, VERSION_KOKORO_LOCAL, type Avance, type InstaladorKokoro, type LanzadorKokoro } from '../src/main/videos/voz/kokoro-local'
import { duracionWav } from '../src/main/videos/voz/proveedor'

/**
 * La voz Kokoro que instala y arranca Odesk (`kokoro-local.ts`) sin descargar nada: el instalador escribe unos archivos y el
 * «servidor» es un Node que imita a Kokoro-FastAPI (salud, voces, síntesis con clave) y se cierra al cerrarse su entrada.
 * La instalación de verdad (uv + Kokoro-FastAPI + modelo) se probó a mano: ver docs/videos.md.
 */
const SERVIDOR_FALSO = `
const http = require('node:http')
const [puerto, clave, modo] = process.argv.slice(-3)
if (modo === 'muere') process.exit(3)
process.stdin.on('end', () => process.exit(0))
process.stdin.resume()
function wav(ms) {
  const n = Math.round(24000 * ms / 1000), b = Buffer.alloc(44 + n * 2)
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(24000, 24); b.writeUInt32LE(48000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34)
  b.write('data', 36); b.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(8000 * Math.sin(2 * Math.PI * 440 * i / 24000)), 44 + i * 2)
  return b
}
http.createServer((q, r) => {
  if (q.url === '/health') { r.writeHead(200, { 'content-type': 'application/json' }); return r.end('{"status":"healthy"}') }
  if (q.headers.authorization !== 'Bearer ' + clave) { r.writeHead(401); return r.end('{"detail":{"message":"Invalid API key"}}') }
  if (q.url === '/v1/audio/voices') { r.writeHead(200, { 'content-type': 'application/json' }); return r.end('{"voices":["em_alex","ef_dora"]}') }
  if (q.url === '/v1/audio/speech') {
    let cuerpo = ''
    q.on('data', (d) => (cuerpo += d))
    q.on('end', () => { r.writeHead(200, { 'content-type': 'audio/wav' }); r.end(wav(600)) })
    return
  }
  r.writeHead(404); r.end()
}).listen(Number(puerto), '127.0.0.1')
`

let dir: string
const procesos: ChildProcess[] = []
const gestores: KokoroLocal[] = []

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'odesk-kokoro-local-'))
})
afterEach(async () => {
  for (const g of gestores.splice(0)) await g.cerrar()
  for (const p of procesos.splice(0)) if (p.exitCode === null) p.kill('SIGKILL')
  rmSync(dir, { recursive: true, force: true })
})

/** Un instalador falso: escribe la «instalación» paso a paso; `fallar` hace que falle, `espera` lo deja colgado hasta soltarlo. */
function instaladorFalso(o: { fallar?: string; espera?: Promise<void> } = {}): InstaladorKokoro & { llamadas: number } {
  const i = {
    llamadas: 0,
    async instalar(carpeta: string, avance: Avance, signal: AbortSignal): Promise<void> {
      i.llamadas++
      avance('Descargando el instalador de Python (uv)', 0.01)
      signal.throwIfAborted()
      if (o.espera) await Promise.race([o.espera, new Promise((_, x) => signal.addEventListener('abort', () => x(signal.reason), { once: true }))])
      if (o.fallar) throw new Error(o.fallar)
      mkdirSync(join(carpeta, 'app', '.venv'), { recursive: true })
      writeFileSync(join(carpeta, 'app', '.venv', 'python'), 'x'.repeat(5000))
      avance('Terminando', 0.98)
    }
  }
  return i
}

function lanzadorFalso(modo: 'bien' | 'muere' = 'bien'): LanzadorKokoro & { lanzados: number } {
  const l = {
    lanzados: 0,
    lanzar(_dir: string, puerto: number, clave: string): ChildProcess {
      l.lanzados++
      const p = spawn(process.execPath, ['-e', SERVIDOR_FALSO, String(puerto), clave, modo], { stdio: ['pipe', 'pipe', 'pipe'] })
      procesos.push(p)
      return p
    }
  }
  return l
}

function gestor(o: Partial<ConstructorParameters<typeof KokoroLocal>[0]> = {}): KokoroLocal {
  const g = new KokoroLocal({ dir: join(dir, 'kokoro'), automatico: async () => true, instalador: instaladorFalso(), lanzador: lanzadorFalso(), plataforma: 'linux-x64', libreNecesario: 1, ...o })
  gestores.push(g)
  return g
}

async function hasta(cond: () => boolean, ms = 3000): Promise<void> {
  const fin = Date.now() + ms
  while (!cond()) {
    if (Date.now() > fin) throw new Error('No llegó a tiempo.')
    await esperar(10)
  }
}

async function instalada(g: KokoroLocal): Promise<void> {
  await g.instalar()
  expect((await g.estado()).fase).toBe('instalada')
}

describe('voz Kokoro de este equipo: sistemas', () => {
  it('se puede en Linux, Mac con Apple Silicon y Windows x64; no en Mac Intel ni Windows ARM', () => {
    for (const p of ['linux-x64', 'linux-arm64', 'darwin-arm64', 'win32-x64']) expect(motivoSinSoporte(p)).toBeUndefined()
    expect(motivoSinSoporte('darwin-x64')).toMatch(/Mac con procesador Intel.*KOKORO_URL/)
    expect(motivoSinSoporte('win32-arm64')).toMatch(/Windows sobre ARM/)
    expect(motivoSinSoporte('freebsd-x64')).toMatch(/freebsd-x64/)
  })

  it('sin soporte: estado «no-disponible» y la voz lo dice al narrar', async () => {
    const g = gestor({ plataforma: 'darwin-x64' })
    expect((await g.estado()).fase).toBe('no-disponible')
    await expect(g.asegurar()).rejects.toThrow(/Mac con procesador Intel/)
    const voz = new VozKokoro({ config: () => configKokoro({}), local: g })
    expect(await voz.disponible('em_alex')).toEqual({ ok: false, motivo: expect.stringMatching(/Intel/) })
  })
})

describe('voz Kokoro de este equipo: instalación', () => {
  it('sin instalar y automática: narrar la empieza y avisa con el avance, sin reintentar ni dar audio', async () => {
    let soltar!: () => void
    const espera = new Promise<void>((r) => (soltar = r))
    const inst = instaladorFalso({ espera })
    const g = gestor({ instalador: inst })
    expect((await g.estado()).fase).toBe('sin-instalar')
    const e = await g.asegurar().catch((x: Error) => x)
    expect(e).toBeInstanceOf(KokoroNoListo)
    expect((e as Error).message).toMatch(/se está instalando en este equipo \(Preparando, 0 %\).*vuelve a generar.*no se generó sin voz/)
    await hasta(() => inst.llamadas === 1)
    const durante = await g.estado()
    expect(durante).toMatchObject({ fase: 'instalando', paso: 'Descargando el instalador de Python (uv)', progreso: 0.01 })
    expect(existsSync(join(dir, 'kokoro', 'instalando.json'))).toBe(true)
    // Pedirla otra vez no lanza otra instalación, y ya dice en qué paso va.
    await expect(g.asegurar()).rejects.toThrow(/\(Descargando el instalador de Python \(uv\), 1 %\)/)
    soltar()
    await g.instalar()
    expect(inst.llamadas).toBe(1)
    const fin = await g.estado()
    expect(fin.fase).toBe('instalada')
    expect(fin.bytes).toBeGreaterThanOrEqual(5000)
    expect(existsSync(join(dir, 'kokoro', 'instalando.json'))).toBe(false)
    expect(JSON.parse(readFileSync(join(dir, 'kokoro', VERSION_KOKORO_LOCAL, 'listo.json'), 'utf8')).version).toBe(VERSION_KOKORO_LOCAL)
  })

  it('quitada (no automática): no se instala sola y dice dónde instalarla', async () => {
    const inst = instaladorFalso()
    const g = gestor({ instalador: inst, automatico: async () => false })
    await g.alArrancar()
    await expect(g.asegurar()).rejects.toThrow(/no está instalada en este equipo\. Instálala en Videos → Ajustes → Voz/)
    expect(inst.llamadas).toBe(0)
    expect((await g.estado()).automatico).toBe(false)
  })

  it('al arrancar: instala si es automática', async () => {
    const inst = instaladorFalso()
    const g = gestor({ instalador: inst })
    await g.alArrancar()
    await g.instalar()
    expect(inst.llamadas).toBe(1)
    expect((await g.estado()).fase).toBe('instalada')
  })

  it('si falla: estado «error» con el motivo, aviso, y al narrar se reintenta diciendo que falló', async () => {
    const avisos: string[] = []
    const inst = instaladorFalso({ fallar: 'uv sync falló (código 2): sin red' })
    const g = gestor({ instalador: inst, notificar: (t, c) => avisos.push(`${t}: ${c}`) })
    await g.instalar()
    expect(await g.estado()).toMatchObject({ fase: 'error', motivo: expect.stringMatching(/No se pudo instalar la voz Kokoro: uv sync falló \(código 2\): sin red/) })
    expect(avisos.join('\n')).toMatch(/No se pudo instalar la voz Kokoro.*Reintentar/)
    expect(existsSync(join(dir, 'kokoro', 'instalando.json'))).toBe(false)
    const e = await g.asegurar().catch((x: Error) => x)
    expect((e as Error).message).toMatch(/La instalación anterior falló \(uv sync falló \(código 2\): sin red\); se reintenta ahora/)
    await g.instalar()
    expect(inst.llamadas).toBe(2)
  })

  it('sin espacio en disco: no empieza y dice cuánto hace falta', async () => {
    const inst = instaladorFalso()
    const g = gestor({ instalador: inst, libreNecesario: 1e18 })
    await g.instalar()
    expect((await g.estado()).motivo).toMatch(/hacen falta unos .* GB libres .* y hay .* GB/)
    expect(inst.llamadas).toBe(0)
  })

  it('cancelar la corta sin marcarla como error (se retoma otra vez)', async () => {
    const inst = instaladorFalso({ espera: new Promise(() => undefined) })
    const g = gestor({ instalador: inst })
    const p = g.instalar()
    await esperar(50)
    g.cancelar()
    await p
    expect((await g.estado()).fase).toBe('sin-instalar')
    expect(existsSync(join(dir, 'kokoro', 'instalando.json'))).toBe(false)
  })

  it('otro Odesk abierto la está instalando: se espera a él y no se instala dos veces', async () => {
    const otro = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
    procesos.push(otro)
    await esperar(200)
    const dueno = await identidad(otro.pid)
    expect(dueno).toBeDefined()
    mkdirSync(join(dir, 'kokoro'), { recursive: true })
    writeFileSync(join(dir, 'kokoro', 'instalando.json'), JSON.stringify({ dueno, version: VERSION_KOKORO_LOCAL, paso: 'Descargando Kokoro-FastAPI', progreso: 0.05 }))
    const inst = instaladorFalso()
    const g = gestor({ instalador: inst })
    expect(await g.estado()).toMatchObject({ fase: 'instalando', otroOdesk: true, paso: 'Descargando Kokoro-FastAPI', progreso: 0.05 })
    const p = g.instalar()
    await esperar(300)
    expect(inst.llamadas).toBe(0)
    // El otro termina bien: deja `listo.json` y suelta el bloqueo.
    mkdirSync(join(dir, 'kokoro', VERSION_KOKORO_LOCAL), { recursive: true })
    writeFileSync(join(dir, 'kokoro', VERSION_KOKORO_LOCAL, 'listo.json'), '{}')
    rmSync(join(dir, 'kokoro', 'instalando.json'))
    await p
    expect(inst.llamadas).toBe(0)
    expect((await g.estado()).fase).toBe('instalada')
  }, 15_000)

  it('el bloqueo de un Odesk que ya se cerró se recoge', async () => {
    mkdirSync(join(dir, 'kokoro'), { recursive: true })
    writeFileSync(join(dir, 'kokoro', 'instalando.json'), JSON.stringify({ dueno: { pid: 2 ** 22 + 7, inicio: '1' }, version: VERSION_KOKORO_LOCAL }))
    const inst = instaladorFalso()
    const g = gestor({ instalador: inst })
    expect((await g.estado()).fase).toBe('sin-instalar')
    await instalada(g)
    expect(inst.llamadas).toBe(1)
  })

  it('al actualizar Odesk: se borra la versión anterior, salvo si la usa otro Odesk abierto', async () => {
    const vieja = join(dir, 'kokoro', 'fastapi-0.9.0-uv-0.9.0-r1')
    const usada = join(dir, 'kokoro', 'fastapi-0.9.5-uv-0.9.0-r1')
    mkdirSync(vieja, { recursive: true })
    mkdirSync(join(usada, 'en-uso'), { recursive: true })
    writeFileSync(join(usada, 'en-uso', `${process.ppid}.json`), JSON.stringify(await identidad(process.ppid)))
    const g = gestor()
    await instalada(g)
    expect(existsSync(vieja)).toBe(false)
    expect(existsSync(usada)).toBe(true)
    expect(existsSync(join(dir, 'kokoro', VERSION_KOKORO_LOCAL, 'listo.json'))).toBe(true)
  })

  it('quitar borra la instalación', async () => {
    const g = gestor()
    await instalada(g)
    await g.asegurar()
    g.soltar()
    await g.quitar()
    expect(existsSync(join(dir, 'kokoro'))).toBe(false)
    expect((await g.estado()).fase).toBe('sin-instalar')
  })
})

describe('voz Kokoro de este equipo: servidor', () => {
  it('se arranca al usarla, solo en 127.0.0.1 con clave propia, y se apaga sola tras un rato sin uso', async () => {
    const lz = lanzadorFalso()
    const g = gestor({ lanzador: lz, inactividadMs: 300 })
    await instalada(g)
    const { url, clave } = await g.asegurar()
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
    expect(clave).toMatch(/^[0-9a-f]{48}$/)
    expect(await g.estado()).toMatchObject({ fase: 'en-marcha', url })
    expect(existsSync(join(dir, 'kokoro', VERSION_KOKORO_LOCAL, 'en-uso', `${process.pid}.json`))).toBe(true)
    // Mientras se usa no se apaga.
    await esperar(500)
    expect((await fetch(`${url}/health`)).ok).toBe(true)
    // Dos usos a la vez: un solo servidor.
    expect((await g.asegurar()).url).toBe(url)
    g.soltar()
    g.soltar()
    expect(lz.lanzados).toBe(1)
    // Consultar el estado (Ajustes lo hace cada 5 s) no cuenta como uso ni retrasa el apagado.
    const voz = new VozKokoro({ config: () => configKokoro({}), local: g })
    expect(g.enMarcha()).toEqual({ url, clave })
    expect(await voz.estado()).toMatchObject({ responde: true, local: { fase: 'en-marcha' } })
    for (let i = 0; i < 10; i++) {
      await voz.estado()
      await esperar(100)
    }
    expect((await g.estado()).fase).toBe('instalada')
    expect(g.enMarcha()).toBeUndefined()
    await expect(fetch(`${url}/health`)).rejects.toThrow()
    expect(existsSync(join(dir, 'kokoro', VERSION_KOKORO_LOCAL, 'en-uso', `${process.pid}.json`))).toBe(false)
  })

  it('si se cae, el siguiente uso lo vuelve a arrancar', async () => {
    const lz = lanzadorFalso()
    const g = gestor({ lanzador: lz })
    await instalada(g)
    const a = await g.asegurar()
    g.soltar()
    procesos.at(-1)?.kill('SIGKILL')
    await esperar(200)
    const b = await g.asegurar()
    g.soltar()
    expect(lz.lanzados).toBe(2)
    expect((await fetch(`${b.url}/health`)).ok).toBe(true)
    expect(b.clave).not.toBe(a.clave)
  })

  it('si no arranca: lo intenta dos veces y da un error claro', async () => {
    const lz = lanzadorFalso('muere')
    const g = gestor({ lanzador: lz, esperaArranqueMs: 5000 })
    await instalada(g)
    await expect(g.asegurar()).rejects.toThrow(/No arrancó la voz Kokoro de este equipo: se cerró al arrancar \(código 3\)/)
    expect(lz.lanzados).toBe(2)
  })

  it('al cerrar Odesk se para', async () => {
    const g = gestor()
    await instalada(g)
    const { url } = await g.asegurar()
    const p = procesos.at(-1)
    await g.cerrar()
    expect(p?.exitCode !== null || p?.signalCode !== null).toBe(true)
    await expect(fetch(`${url}/health`)).rejects.toThrow()
  })
})

describe('VozKokoro con la voz de este equipo (sin KOKORO_URL)', () => {
  it('narra con Alex arrancando el servidor y luego lo suelta', async () => {
    const g = gestor({ inactividadMs: 60_000 })
    await instalada(g)
    const voz = new VozKokoro({ config: () => configKokoro({}), local: g, pausasMs: [0] })
    expect(voz.externo).toBe(false)
    expect(await voz.disponible('em_alex')).toEqual({ ok: true })
    const salida = join(dir, 'alex.wav')
    await voz.sintetizar('Hola, ¿qué tal? Son 15 pasos.', VOZ_POR_DEFECTO, salida)
    expect(duracionWav(readFileSync(salida))).toBe(600)
    const e = await voz.estado()
    expect(e).toMatchObject({ responde: true, externo: false, local: { fase: 'en-marcha' } })
    expect(e.motivo).toBeUndefined()
  })

  it('sin instalar: el error de la instalación sale tal cual, sin tres intentos', async () => {
    const inst = instaladorFalso({ espera: new Promise(() => undefined) })
    const g = gestor({ instalador: inst })
    const voz = new VozKokoro({ config: () => configKokoro({}), local: g, pausasMs: [0] })
    await expect(voz.sintetizar('Hola', VOZ_POR_DEFECTO, join(dir, 'x.wav'))).rejects.toThrow(/se está instalando en este equipo/)
    const e = await voz.estado()
    expect(e).toMatchObject({ responde: false, local: { fase: 'instalando' } })
    await hasta(() => inst.llamadas === 1)
  })

  it('servidor que se cae a mitad: se rearranca en el siguiente intento', async () => {
    const lz = lanzadorFalso()
    const g = gestor({ lanzador: lz })
    await instalada(g)
    await g.asegurar()
    g.soltar()
    procesos.at(-1)?.kill('SIGKILL')
    await esperar(100)
    const voz = new VozKokoro({ config: () => configKokoro({}), local: g, pausasMs: [0] })
    await voz.sintetizar('Hola', { ...VOZ_POR_DEFECTO, voz: 'ef_dora' }, join(dir, 'dora.wav'))
    expect(lz.lanzados).toBe(2)
  })

  it('con KOKORO_URL no se usa la de este equipo', async () => {
    const g = gestor()
    const voz = new VozKokoro({ config: () => configKokoro({ KOKORO_URL: 'http://127.0.0.1:9' }), local: g, pausasMs: [0] })
    const e = await voz.estado()
    expect(e.local).toBeUndefined()
    expect(e.url).toBe('http://127.0.0.1:9')
    await expect(voz.sintetizar('Hola', VOZ_POR_DEFECTO, join(dir, 'y.wav'))).rejects.toThrow(/el servicio Kokoro \(http:\/\/127\.0\.0\.1:9\) falló 3 veces/)
    expect((await g.estado()).fase).toBe('sin-instalar')
  })
})
