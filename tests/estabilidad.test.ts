import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LimitadorRecargas, MarcaSesion, motivoRecuperable, VigilanteInterfaz, type PaginaVigilada } from '../src/main/estabilidad'

describe('estabilidad de la interfaz', () => {
  it('recarga ante caídas reales, también si el sistema mató el proceso (`killed`: sin memoria), no ante un cierre normal', () => {
    for (const r of ['crashed', 'oom', 'launch-failed', 'integrity-failure', 'abnormal-exit', 'killed']) expect(motivoRecuperable(r), r).toBe(true)
    expect(motivoRecuperable('clean-exit')).toBe(false)
  })

  it('tope de recargas por ventana: a la 4.ª en un minuto deja de recargar; pasado el minuto vuelve a permitir', () => {
    let t = 0
    const l = new LimitadorRecargas(3, 60_000, () => t)
    expect([l.permitir(1), l.permitir(1), l.permitir(1), l.permitir(1)]).toEqual([true, true, true, false])
    expect(l.permitir(2)).toBe(true) // otra ventana tiene su propio contador
    t = 61_000
    expect(l.permitir(1)).toBe(true)
  })
})

class PaginaFalsa extends EventEmitter {
  id = 1
  destruida = false
  hechos: string[] = []
  isDestroyed = (): boolean => this.destruida
  reload = (): void => void this.hechos.push('recargar')
  forcefullyCrashRenderer = (): void => {
    this.hechos.push('terminar')
    this.alTerminar?.()
  }
  alTerminar?: () => void
}

describe('vigilante de las ventanas', () => {
  afterEach(() => vi.useRealTimers())

  function banco(extra: { interfaz?: boolean; saliendo?: () => boolean; respuesta?: boolean } = {}) {
    vi.useFakeTimers()
    const anotado: { kind: string; message: string; context?: Record<string, unknown> }[] = []
    let preguntas = 0
    let bucles = 0
    const v = new VigilanteInterfaz({
      esInterfaz: () => extra.interfaz ?? true,
      registrar: (e) => anotado.push(e),
      saliendo: extra.saliendo ?? (() => false),
      preguntarColgada: async () => (preguntas++, extra.respuesta ?? false),
      avisarBucle: () => void bucles++
    })
    const wc = new PaginaFalsa()
    const pagina = wc as unknown as PaginaVigilada
    v.vigilar(pagina)
    return { v, wc, pagina, anotado, preguntas: () => preguntas, bucles: () => bucles }
  }

  it('la ventana que el sistema mató se recarga sola; a la cuarta caída seguida avisa y para', async () => {
    const b = banco()
    for (let i = 0; i < 4; i++) {
      b.v.caida(b.pagina, { reason: 'killed', exitCode: 9 })
      await vi.advanceTimersByTimeAsync(600)
    }
    expect(b.wc.hechos).toEqual(['recargar', 'recargar', 'recargar'])
    expect(b.bucles()).toBe(1)
    expect(b.anotado.map((e) => e.kind)).toEqual(Array(4).fill('render-process-gone'))
  })

  it('al cerrar la app, o con la ventana ya cerrada, no recarga nada', async () => {
    const b = banco({ saliendo: () => true })
    b.v.caida(b.pagina, { reason: 'killed', exitCode: 15 })
    await vi.advanceTimersByTimeAsync(600)
    expect(b.wc.hechos).toEqual([])
    const c = banco()
    c.v.caida(c.pagina, { reason: 'crashed', exitCode: 11 })
    c.wc.destruida = true
    await vi.advanceTimersByTimeAsync(600)
    expect(c.wc.hechos).toEqual([])
  })

  it('las páginas del navegador integrado no son la interfaz: ni se anota la dirección visitada ni se recargan ni preguntan', async () => {
    const b = banco({ interfaz: false })
    b.wc.emit('did-fail-load', {}, -102, 'ERR_CONNECTION_REFUSED', 'http://banco.local/cuenta/123', true)
    b.wc.emit('unresponsive')
    b.v.caida(b.pagina, { reason: 'crashed', exitCode: 11 })
    await vi.advanceTimersByTimeAsync(20_000)
    expect(b.anotado).toEqual([])
    expect(b.wc.hechos).toEqual([])
    expect(b.preguntas()).toBe(0)
  })

  it('colgada: pregunta una sola vez aunque avise varias, y «Recargar» termina el proceso colgado y carga cuando ya cayó (antes no hace nada)', async () => {
    const b = banco({ respuesta: true })
    // Electron avisa un poco después de la caída que provocamos; hasta entonces no se puede recargar.
    b.wc.alTerminar = () =>
      void setTimeout(() => {
        expect(b.wc.hechos).toEqual(['terminar'])
        b.v.caida(b.pagina, { reason: 'crashed', exitCode: 5 })
      }, 100)
    b.wc.emit('unresponsive')
    b.wc.emit('unresponsive')
    await vi.advanceTimersByTimeAsync(16_000)
    expect(b.preguntas()).toBe(1)
    expect(b.wc.hechos).toEqual(['terminar', 'recargar'])
    expect(b.anotado.map((e) => e.kind)).toEqual(['unresponsive', 'unresponsive-decision'])
    b.wc.alTerminar = undefined
    b.v.caida(b.pagina, { reason: 'crashed', exitCode: 11 }) // una caída posterior sí es una caída
    expect(b.anotado.at(-1)!.kind).toBe('render-process-gone')
  })

  it('si vuelve a responder antes de 15 s no pregunta', async () => {
    const b = banco({ respuesta: true })
    b.wc.emit('unresponsive')
    await vi.advanceTimersByTimeAsync(5000)
    b.wc.emit('responsive')
    await vi.advanceTimersByTimeAsync(20_000)
    expect(b.preguntas()).toBe(0)
    expect(b.wc.hechos).toEqual([])
  })
})

describe('cierre inesperado', () => {
  const carpeta = async (): Promise<string> => join(await mkdtemp(join(tmpdir(), 'estab-')), 'logs', 'sesiones')
  /** PID de un proceso que ya terminó. */
  const pidMuerto = (): Promise<number> =>
    new Promise((r) => {
      const p = spawn(process.execPath, ['-e', ''])
      p.on('exit', () => r(p.pid!))
    })

  it('una sesión que no se cerró se anuncia una sola vez; tras un cierre normal, nada', async () => {
    const dir = await carpeta()
    expect(await new MarcaSesion(dir).recogerInesperados()).toEqual([]) // primera vez
    const caida = new MarcaSesion(dir, await pidMuerto())
    caida.abrir(1234)
    expect(await new MarcaSesion(dir).recogerInesperados()).toEqual([{ inicio: 1234 }])
    expect(await new MarcaSesion(dir).recogerInesperados()).toEqual([])
    const normal = new MarcaSesion(dir, await pidMuerto())
    normal.abrir(99)
    normal.cerrar()
    await new Promise((r) => setTimeout(r, 100)) // lo asíncrono de `abrir` no la vuelve a escribir
    expect(await new MarcaSesion(dir).recogerInesperados()).toEqual([])
    expect(await readdir(dir)).toEqual([])
  })

  it('con otro Odesk abierto no se anuncia una caída que no pasó, y el cierre normal de uno no tapa la caída del otro', async () => {
    const dir = await carpeta()
    const otro = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'])
    const abierto = new MarcaSesion(dir, otro.pid)
    abierto.abrir(111)
    await vi.waitFor(async () => {
      const [m] = (await readdir(dir)).filter((n) => n.endsWith('.json'))
      expect((JSON.parse(await readFile(join(dir, m!), 'utf8')) as { dueno: { inicio: string } }).dueno.inicio).not.toBe('')
    })
    const este = new MarcaSesion(dir)
    este.abrir()
    expect(await este.recogerInesperados()).toEqual([])
    este.cerrar()
    const fin = new Promise((r) => otro.on('exit', r))
    otro.kill('SIGKILL')
    await fin
    expect(await new MarcaSesion(dir).recogerInesperados()).toEqual([{ inicio: 111 }])
  })

  it('una marca ilegible no produce avisos falsos', async () => {
    const dir = await carpeta()
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, '1-aa.json'), '{basura')
    expect(await new MarcaSesion(dir).recogerInesperados()).toEqual([])
    expect(await readdir(dir)).toEqual([])
  })
})
