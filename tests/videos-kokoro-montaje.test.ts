import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EventoVideos, Guion, Trabajo, Video } from '../src/shared/videos'
import { direccionApagada, KokoroFalso } from './kokoro-falso'

vi.mock('electron', () => ({ app: undefined, BrowserWindow: class {}, desktopCapturer: {}, globalShortcut: {}, screen: {} }))
const { ServicioVideos } = await import('../src/main/videos/servicio')
const { rutaFfmpeg } = await import('../src/main/videos/ffmpeg')

/**
 * El montaje entero (voz → línea de tiempo → tramos → unión → audio con música → final → comprobación) con ffmpeg real y un Kokoro
 * imitado. Lo único falso además de Kokoro es el pintor de capas (necesita una ventana de Electron): da PNG lisos del tamaño pedido.
 */
const previo = { cache: process.env.XDG_CACHE_HOME, url: process.env.KOKORO_URL }
const falso = new KokoroFalso()
let dir = ''
let clipOrigen = ''
let musica = ''

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'kokoro-montaje-'))
  process.env.XDG_CACHE_HOME = join(dir, 'cache')
  falso.peticiones = []
  falso.msPorCaracter = 50
  process.env.KOKORO_URL = await falso.iniciar()
  clipOrigen = join(dir, 'clip.mp4')
  execFileSync(rutaFfmpeg(), ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=30:duration=2', '-pix_fmt', 'yuv420p', clipOrigen])
  // La música es un tono de 1 kHz; la voz imitada, uno de 220 Hz: así se mide la música sola aunque suene la voz.
  musica = join(dir, 'musica.wav')
  execFileSync(rutaFfmpeg(), ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=1000:duration=4:sample_rate=48000', musica])
})
afterEach(async () => {
  await falso.parar()
  rmSync(dir, { recursive: true, force: true })
  for (const [k, v] of [
    ['XDG_CACHE_HOME', previo.cache],
    ['KOKORO_URL', previo.url]
  ] as const)
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
})

const pngs = new Map<string, Buffer>()
function png(ancho: number, alto: number): Buffer {
  const k = `${ancho}x${alto}`
  if (!pngs.has(k)) pngs.set(k, execFileSync(rutaFfmpeg(), ['-loglevel', 'error', '-f', 'lavfi', '-i', `color=c=0x10141c:s=${k}`, '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-']))
  return pngs.get(k)!
}

type Servicio = InstanceType<typeof ServicioVideos>
function servicio(): { s: Servicio; fin: (trabajoId: string) => Promise<Trabajo> } {
  const esperando = new Map<string, (t: Trabajo) => void>()
  const s = new ServicioVideos({
    dirDatos: join(dir, 'datos'),
    videosSistema: join(dir, 'Videos'),
    alEvento: (e: EventoVideos) => {
      if (e.tipo === 'trabajo' && ['terminado', 'error', 'cancelado'].includes(e.trabajo.estado)) esperando.get(e.trabajo.id)?.(e.trabajo)
    },
    cifrador: { disponible: () => false, cifrar: (t: string) => t, descifrar: (t: string) => t },
    navegador: () => undefined,
    credenciales: async () => [],
    ventanaPropia: () => undefined,
    dialogos: { elegirCarpeta: async () => null, elegirArchivo: async () => null, mostrar: () => undefined, abrir: async () => undefined }
  })
  const pintor = (s as unknown as { pintor: { renderizar: unknown; secuencia: unknown } }).pintor
  pintor.renderizar = async (_html: string, ancho: number, alto: number) => png(ancho, alto)
  pintor.secuencia = async (_html: string, lado: number, n: number) => Array.from({ length: n }, () => png(lado, lado))
  return { s, fin: (id) => new Promise((ok) => esperando.set(id, ok)) }
}

/** Dos escenas con narración (una por tramo) sobre el mismo clip de 2 s; la segunda dura más que el clip. */
async function conGuion(s: Servicio, v: Video, conMusica = false): Promise<Video> {
  const { clip } = await s.operar('importar', { id: v.id, ruta: clipOrigen })
  const g: Guion = {
    ...v.guion,
    portada: { titulo: v.titulo, duracionMs: 3000 },
    cierre: undefined,
    ...(conMusica ? { musica: { archivo: musica, volumen: 0.3 } } : {}),
    pasos: [
      { id: 'p1', titulo: 'Abrir', tramos: [{ id: 't1', clip: clip!.id, inicioMs: 0, finMs: 2000, velocidad: 1, narracion: 'Abre la aplicación.', toques: 'auto' }] },
      {
        id: 'p2',
        titulo: 'Facturar',
        tramos: [{ id: 't2', clip: clip!.id, inicioMs: 0, finMs: 2000, velocidad: 1, narracion: 'Ahora elige al cliente, revisa los 3 productos y el 15 % de descuento, y pulsa «Facturar».', toques: 'auto' }]
      }
    ]
  }
  return (await s.operar('guardarGuion', { id: v.id, guion: g })).video
}

async function generar(s: Servicio, fin: (id: string) => Promise<Trabajo>, id: string): Promise<Trabajo> {
  const t = await s.operar('montar', { id, resolucion: { ancho: 640, alto: 360 } })
  return fin(t.id)
}

/** Nivel (dB RMS) de la banda de 1 kHz —la música— entre `desde` y `desde + dur` segundos. */
function nivelMusica(mp4: string, desde: number, dur: number): number {
  const r = spawnSync(rutaFfmpeg(), ['-hide_banner', '-ss', String(desde), '-t', String(dur), '-i', mp4, '-map', '0:a', '-af', 'bandpass=f=1000:width_type=q:w=8,astats=metadata=0', '-f', 'null', '-'], { encoding: 'utf8' })
  const m = [...r.stderr.matchAll(/RMS level dB:\s*(-?[\d.]+|-inf)/g)].at(-1)
  return m ? (m[1] === '-inf' ? -200 : Number(m[1])) : NaN
}

describe('montaje con la voz de Kokoro', () => {
  it('sin elegir voz: Alex, una narración por escena, escenas alargadas a la voz real, audio = video y música que baja al hablar', async () => {
    const { s, fin } = servicio()
    const v = await s.operar('crear', { proyectoId: 'p', titulo: 'Primera factura' })
    expect(v.guion.voz).toEqual({ proveedor: 'kokoro', voz: 'em_alex', velocidad: 1 })
    await conGuion(s, v, true)
    const t = await generar(s, fin, v.id)
    expect(t.error).toBeUndefined()
    expect(t.estado).toBe('terminado')
    // Una petición por escena con narración, todas con Alex.
    expect(falso.habladas.map((p) => p.cuerpo.voice)).toEqual(['em_alex', 'em_alex'])
    // La segunda narración (~5 s) dura más que su clip (2 s): la escena se alarga y se avisa, en vez de cortar la voz.
    expect(t.avisos.some((a) => /t2: La narración dura más que el recorte/.test(a))).toBe(true)
    const e = t.exportacion!
    const voz2 = String(falso.habladas[1]!.cuerpo.input).length * falso.msPorCaracter
    expect(e.duracionMs).toBeGreaterThan(3000 + 2000 + voz2 - 1000)
    expect(Math.abs(e.medidas!.audioMs - e.medidas!.videoMs)).toBeLessThanOrEqual(60)
    // Música: sola en la portada (0,5–2 s) y bajo la voz en la escena 2 (~6,5–8,5 s): al menos 6 dB menos.
    const sola = nivelMusica(e.ruta, 0.5, 1.5)
    const conVoz = nivelMusica(e.ruta, e.duracionMs / 1000 - 3, 1.5)
    expect(sola).toBeGreaterThan(-60)
    expect(sola - conVoz).toBeGreaterThan(6)
  }, 120_000)

  it('Dora: se guarda con el video y se usa al regenerarlo (también tras reabrir Odesk)', async () => {
    const a = servicio()
    const v = await a.s.operar('crear', { proyectoId: 'p', titulo: 'Con Dora', voz: 'ef_dora' })
    expect(v.guion.voz).toEqual({ proveedor: 'kokoro', voz: 'ef_dora', velocidad: 1 })
    await conGuion(a.s, v)
    expect((await generar(a.s, a.fin, v.id)).estado).toBe('terminado')

    const b = servicio()
    const leido = await b.s.operar('obtener', { id: v.id })
    expect(leido.guion.voz.voz).toBe('ef_dora')
    const tramos = leido.guion.pasos[0]!.tramos.map((x) => ({ ...x, narracion: 'Primero, abre la aplicación de facturas.' }))
    await b.s.operar('guardarGuion', { id: v.id, guion: { ...leido.guion, pasos: [{ ...leido.guion.pasos[0]!, tramos }, ...leido.guion.pasos.slice(1)] } })
    const t = await generar(b.s, b.fin, v.id)
    expect(t.estado).toBe('terminado')
    // Dos narraciones del primer montaje + solo la que cambió (la otra sale de la caché); todas con Dora.
    expect(falso.habladas.map((p) => p.cuerpo.voice)).toEqual(['ef_dora', 'ef_dora', 'ef_dora'])
  }, 120_000)

  it('con Alex elegido a mano, y una voz no permitida no crea nada', async () => {
    const { s } = servicio()
    expect((await s.operar('crear', { proyectoId: 'p', titulo: 'Con Alex', voz: 'em_alex' })).guion.voz.voz).toBe('em_alex')
    await expect(s.operar('crear', { proyectoId: 'p', titulo: 'Otra', voz: 'em_santa' })).rejects.toThrow(/La voz del narrador «em_santa» no está permitida/)
    expect((await s.operar('listar', {})).map((x) => x.titulo)).toEqual(['Con Alex'])
  })

  it('servicio de voz apagado: el trabajo termina en error con el motivo y no queda ningún MP4 mudo', async () => {
    const { s, fin } = servicio()
    const v = await s.operar('crear', { proyectoId: 'p', titulo: 'Sin servicio' })
    await conGuion(s, v)
    process.env.KOKORO_URL = await direccionApagada()
    const t = await generar(s, fin, v.id)
    expect(t.estado).toBe('error')
    expect(t.error).toMatch(/No se pudo generar la voz: el servicio Kokoro \(http:\/\/127\.0\.0\.1:\d+\) falló 3 veces seguidas \(no hay nada escuchando/)
    expect((await s.operar('obtener', { id: v.id })).exportaciones).toEqual([])
    const carpeta = join(dir, 'Videos', 'Odesk Code')
    expect(existsSync(carpeta) ? readdirSync(carpeta).filter((n) => n.endsWith('.mp4')) : []).toEqual([])
  }, 60_000)
})
