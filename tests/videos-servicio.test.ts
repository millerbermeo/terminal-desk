import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EventoVideos, Video } from '../src/shared/videos'
import type { OrigenGrabacion, ResultadoGrabacion } from '../src/main/videos/origenes/tipo'

vi.mock('electron', () => ({ app: undefined, BrowserWindow: class {}, desktopCapturer: {}, globalShortcut: {}, screen: {} }))
const { ServicioVideos } = await import('../src/main/videos/servicio')
const { DiarioAjustes } = await import('../src/main/videos/origenes/android')
const { OrigenWeb } = await import('../src/main/videos/origenes/web')
const { escribirEntero } = await import('../src/main/videos/cache')
const { rutaFfmpeg } = await import('../src/main/videos/ffmpeg')

/** Un proceso que no existe: el dueño de lo que dejó un Odesk cerrado de golpe. */
const MUERTO = { pid: 999_999_999, inicio: '1' }

let dir = ''
const previo = { cache: process.env.XDG_CACHE_HOME, adb: process.env.ODESK_ADB }
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'videos-servicio-'))
  process.env.XDG_CACHE_HOME = join(dir, 'cache')
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
  for (const [k, v] of [
    ['XDG_CACHE_HOME', previo.cache],
    ['ODESK_ADB', previo.adb]
  ] as const)
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
})

function servicio(eventos: EventoVideos[] = []): InstanceType<typeof ServicioVideos> {
  return new ServicioVideos({
    dirDatos: join(dir, 'datos'),
    videosSistema: join(dir, 'Videos'),
    alEvento: (e) => void eventos.push(e),
    cifrador: { disponible: () => false, cifrar: (t: string) => t, descifrar: (t: string) => t },
    navegador: () => undefined,
    credenciales: async () => [],
    ventanaPropia: () => undefined,
    dialogos: { elegirCarpeta: async () => null, elegirArchivo: async () => null, mostrar: () => undefined, abrir: async () => undefined }
  })
}

/** Origen de mentira que deja un video de un segundo. */
class OrigenFalso implements OrigenGrabacion {
  readonly tipo = 'android' as const
  iniciados = 0
  descartados = 0
  private dir = ''
  constructor(private readonly alIniciar: () => Promise<unknown> = async () => undefined) {}
  async iniciar(d: string): Promise<{ descripcion: string }> {
    this.iniciados++
    this.dir = d
    await this.alIniciar()
    return { descripcion: 'Falso' }
  }
  marcar(): void {}
  eventos(): [] {
    return []
  }
  async detener(): Promise<ResultadoGrabacion> {
    const archivo = join(this.dir, 'crudo.mp4')
    execFileSync(rutaFfmpeg(), ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=10:duration=1', '-pix_fmt', 'yuv420p', archivo])
    return { archivos: [archivo], nombre: 'Prueba', marco: 'ninguno', eventos: [], sensibles: [], avisos: [] }
  }
  async descartar(): Promise<void> {
    this.descartados++
  }
}

const usar = (s: InstanceType<typeof ServicioVideos>, ...origenes: OrigenGrabacion[]): void => {
  ;(s as unknown as { fabricarOrigen: () => OrigenGrabacion }).fabricarOrigen = () => origenes.shift()!
}
const crear = (s: InstanceType<typeof ServicioVideos>): Promise<Video> => s.operar('crear', { proyectoId: 'p1', titulo: 'Prueba' })
const trabajos = (): string => join(dir, 'cache', 'odesk-videos', 'trabajo')
const abandonar = (carpeta: string): void => writeFileSync(join(carpeta, 'dueno.json'), JSON.stringify(MUERTO))

describe('dos Odesk abiertos', () => {
  it('arrancar el segundo no borra lo que usa el primero, y sí lo de uno cerrado', async () => {
    const a = servicio()
    await a.arrancar()
    const enUso = join(a.almacen.dirTrabajo, 'montaje')
    mkdirSync(enUso)
    const viejo = join(trabajos(), 'p1-viejo')
    mkdirSync(join(viejo, 'montaje'), { recursive: true })
    abandonar(viejo)
    const b = servicio()
    await b.arrancar()
    expect(existsSync(enUso)).toBe(true)
    expect(existsSync(viejo)).toBe(false)
    await a.cerrar()
    expect(existsSync(a.almacen.dirTrabajo)).toBe(false)
    expect(existsSync(b.almacen.dirTrabajo)).toBe(true)
  })

  it.skipIf(process.platform === 'win32')('no corta la grabación del teléfono que está haciendo el otro', async () => {
    const registro = join(dir, 'adb.log')
    const adb = join(dir, 'adb')
    writeFileSync(adb, `#!/bin/sh\necho "$*" >> '${registro}'\n`)
    chmodSync(adb, 0o755)
    process.env.ODESK_ADB = adb
    const archivo = join(dir, 'restaurar-telefono.json')
    const diario = new DiarioAjustes(archivo)
    await diario.apuntar('VIVO', '0')
    await new DiarioAjustes(archivo).restaurarPendientes()
    expect(existsSync(registro)).toBe(false)

    // El de un Odesk cerrado, y el formato anterior (solo el valor), se restauran.
    writeFileSync(archivo, JSON.stringify({ ...JSON.parse(readFileSync(archivo, 'utf8')), MUERTO: { valor: '1', dueno: MUERTO }, ANTIGUO: '0' }))
    await new DiarioAjustes(archivo).restaurarPendientes()
    const llamadas = readFileSync(registro, 'utf8')
    expect(llamadas).toContain('-s MUERTO shell settings put system show_touches 1')
    expect(llamadas).toContain('-s ANTIGUO shell settings put system show_touches 0')
    expect(llamadas).toContain('rm -f /sdcard/odesk-video-*.mp4')
    expect(llamadas).not.toContain('VIVO')
    expect(Object.keys(JSON.parse(readFileSync(archivo, 'utf8')))).toEqual(['VIVO'])
  })
})

describe('grabación', () => {
  it('dos «empezar» a la vez: solo arranca una', async () => {
    const s = servicio()
    const v = await crear(s)
    const a = new OrigenFalso(() => new Promise((r) => setTimeout(r, 50)))
    const b = new OrigenFalso()
    usar(s, a, b)
    const r = await Promise.allSettled([s.grabarIniciar(v.id, { tipo: 'android' }), s.grabarIniciar(v.id, { tipo: 'android' })])
    expect(r.map((x) => x.status)).toEqual(['fulfilled', 'rejected'])
    expect([a.iniciados, b.iniciados]).toEqual([1, 0])
    expect(s.estadoGrabacion()?.videoId).toBe(v.id)
    await s.grabarDetener(v.id, true)
  })

  it('si borran el video mientras arranca, la grabación se suelta', async () => {
    const s = servicio()
    const v = await crear(s)
    const o = new OrigenFalso(() => s.operar('eliminar', { id: v.id }))
    usar(s, o)
    await expect(s.grabarIniciar(v.id, { tipo: 'android' })).rejects.toThrow('ya no existe')
    expect(o.descartados).toBe(1)
    expect(s.estadoGrabacion()).toBeNull()
  })

  it('al detener queda solo el clip terminado en la carpeta del video', async () => {
    const s = servicio()
    const v = await crear(s)
    usar(s, new OrigenFalso())
    await s.grabarIniciar(v.id, { tipo: 'android' })
    const { clip } = await s.grabarDetener(v.id)
    expect(clip!.duracionMs).toBe(1000)
    expect(readdirSync(join(s.almacen.dirClips(v.id), clip!.id))).toEqual(['clip.mp4'])
    expect(readdirSync(s.almacen.dirTrabajo)).toEqual(['dueno.json'])
  })

  it('si borran el video mientras se prepara el clip, no queda nada suelto en el disco', async () => {
    const s = servicio()
    const v = await crear(s)
    usar(s, new OrigenFalso())
    await s.grabarIniciar(v.id, { tipo: 'android' })
    const detener = s.grabarDetener(v.id)
    const modificar = s.almacen.modificar.bind(s.almacen)
    s.almacen.modificar = async (id, f) => {
      await s.almacen.eliminar(id)
      return modificar(id, f)
    }
    await expect(detener).rejects.toThrow('ya no existe')
    expect(existsSync(s.almacen.dirClips(v.id))).toBe(false)
    expect(readdirSync(s.almacen.dirTrabajo)).toEqual(['dueno.json'])
  })

  it('cerrar Odesk grabando no pierde la grabación: el clip se termina al volver a abrir', async () => {
    const a = servicio()
    const v = await crear(a)
    usar(a, new OrigenFalso())
    await a.grabarIniciar(v.id, { tipo: 'android' })
    await a.cerrar()
    expect((await a.almacen.obtener(v.id)).clips).toHaveLength(0)
    abandonar(a.almacen.dirTrabajo)

    const eventos: EventoVideos[] = []
    const b = servicio(eventos)
    await b.arrancar()
    const clips = (await b.almacen.obtener(v.id)).clips
    expect(clips.map((c) => c.nombre)).toEqual(['Prueba'])
    expect(existsSync(join(b.almacen.dirClips(v.id), clips[0]!.archivo))).toBe(true)
    expect(existsSync(a.almacen.dirTrabajo)).toBe(false)
    expect(eventos.some((e) => e.tipo === 'video' && e.video.clips === 1)).toBe(true)
  })

  it('la grabación sin terminar de otra cuenta se conserva', async () => {
    const a = servicio()
    const v = await crear(a)
    usar(a, new OrigenFalso())
    await a.grabarIniciar(v.id, { tipo: 'android' })
    await a.cerrar()
    abandonar(a.almacen.dirTrabajo)
    await a.almacen.eliminar(v.id) // en la carpeta de datos de ahora no está
    await servicio().arrancar()
    expect(existsSync(a.almacen.dirTrabajo)).toBe(true)
  })
})

describe('página cerrada mientras se graba', () => {
  it('avisa y el clip acaba ahí, sin una imagen congelada hasta «Detener»', async () => {
    const depurador = Object.assign(new EventEmitter(), { isAttached: () => true, attach: () => undefined, detach: () => undefined, sendCommand: async () => ({ identifier: '1' }) })
    const wc = Object.assign(new EventEmitter(), { debugger: depurador, cerrada: false, isDestroyed: () => wc.cerrada, getURL: () => 'http://localhost/', loadURL: async () => undefined })
    const navegador = { abrir: () => 1, entrada: () => ({ vista: { webContents: wc } }), redimensionar: () => undefined }
    const o = new OrigenWeb(navegador as never, { url: 'http://localhost/' })
    let avisos = 0
    o.alCambio = () => avisos++
    await o.iniciar(dir)
    depurador.emit('message', {}, 'Page.screencastFrame', { data: 'AAAA', sessionId: 1, metadata: { timestamp: Date.now() / 1000 } })
    wc.cerrada = true
    wc.emit('destroyed')
    expect(avisos).toBe(1)
    expect(o.problema()).toContain('se cerró la página')
    await new Promise((r) => setTimeout(r, 400))
    const r = await o.detener()
    const duracion = [...readFileSync(r.listaConcat!, 'utf8').matchAll(/^duration ([\d.]+)/gm)].reduce((n, m) => n + Number(m[1]), 0)
    expect(duracion).toBeLessThan(0.3)
    expect(r.avisos[0]).toContain('se cortó a mitad')
  })
})

describe('archivos dañados y a medias', () => {
  it('un temas.json dañado se aparta: guardar un tema no borra los anteriores', async () => {
    const s = servicio()
    const datos = join(dir, 'datos', 'videos')
    mkdirSync(datos, { recursive: true })
    writeFileSync(join(datos, 'temas.json'), '[{"id":"mio"')
    const base = (await s.almacen.temas())[0]!
    await s.almacen.guardarTema({ ...base, id: 'nuevo', nombre: 'Nuevo', incluido: undefined })
    const apartado = readdirSync(datos).find((n) => n.startsWith('temas.json.danado-'))
    expect(readFileSync(join(datos, apartado!), 'utf8')).toBe('[{"id":"mio"')
  })

  it('dos que generan el mismo archivo a la vez no se pisan, y un fallo no deja nada', async () => {
    const ruta = join(dir, 'x', 'a.txt')
    await Promise.all(
      ['uno', 'dos'].map((t) =>
        escribirEntero(ruta, async (parcial) => {
          writeFileSync(parcial, t.slice(0, 1))
          await new Promise((r) => setTimeout(r, 20))
          writeFileSync(parcial, t)
        })
      )
    )
    expect(['uno', 'dos']).toContain(readFileSync(ruta, 'utf8'))
    await expect(
      escribirEntero(join(dir, 'x', 'b.txt'), async (parcial) => {
        writeFileSync(parcial, 'a medias')
        throw new Error('corte')
      })
    ).rejects.toThrow('corte')
    expect(readdirSync(join(dir, 'x'))).toEqual(['a.txt'])
  })
})
