import { beforeEach, describe, expect, it, vi } from 'vitest'

// node-pty está compilado para Electron: aquí se sustituye por un proceso falso que se controla desde el test.
interface Falso {
  pid: number
  process: string
  write: ReturnType<typeof vi.fn>
  resize: ReturnType<typeof vi.fn>
  kill: ReturnType<typeof vi.fn>
  datos?: (d: string) => void
  salida?: (e: { exitCode: number }) => void
}
const procesos: Falso[] = []
// el shell que lanzaría el gestor (el de `$SHELL`): es lo que hay en primer plano cuando espera una orden
const SHELL = (process.env.SHELL || '/bin/bash').split('/').pop()!
vi.mock('node-pty', () => ({
  spawn: vi.fn(() => {
    const p: Falso = { pid: 999_000 + procesos.length, process: SHELL, write: vi.fn(), resize: vi.fn(), kill: vi.fn() }
    procesos.push(p)
    return { onData: (cb: (d: string) => void) => (p.datos = cb), onExit: (cb: (e: { exitCode: number }) => void) => (p.salida = cb), get pid() { return p.pid }, get process() { return p.process }, write: p.write, resize: p.resize, kill: p.kill }
  })
}))

const { GestorTerminales } = await import('../src/main/terminales')

describe('GestorTerminales', () => {
  const cb = { onDatos: vi.fn(), onSalida: vi.fn(), onCerrada: vi.fn() }
  beforeEach(() => {
    procesos.length = 0
    Object.values(cb).forEach((f) => f.mockClear())
  })

  it('una terminal que termina sola deja de estar viva y avisa su salida (no como cerrada)', () => {
    const g = new GestorTerminales(cb)
    const id = g.crear({ cwd: '/no/existe', cols: 80, rows: 24 })
    expect(g.viva(id)).toBe(true)
    procesos[0]!.datos!('hola\r\n')
    expect(g.historialDe(id)).toEqual({ texto: 'hola\r\n', fin: 6 })
    procesos[0]!.salida!({ exitCode: 0 })
    expect(g.viva(id)).toBe(false)
    expect(cb.onSalida).toHaveBeenCalledWith(id, 0)
    expect(cb.onCerrada).not.toHaveBeenCalled()
    expect(g.historialDe(id)).toEqual({ texto: '', fin: 0 })
  })

  it('cerrarla a propósito la mata y avisa para soltar lo que se guardaba de ella (sin aviso de salida)', () => {
    const g = new GestorTerminales(cb)
    const id = g.crear({ cols: 80, rows: 24 })
    g.cerrar(id)
    expect(procesos[0]!.kill).toHaveBeenCalled()
    expect(g.viva(id)).toBe(false)
    expect(cb.onCerrada).toHaveBeenCalledWith(id)
    procesos[0]!.salida!({ exitCode: 129 }) // el aviso de node-pty llega después: ya no cuenta
    expect(cb.onSalida).not.toHaveBeenCalled()
    g.cerrar(id) // cerrar dos veces no vuelve a avisar
    expect(cb.onCerrada).toHaveBeenCalledTimes(1)
  })

  it('ocupada: hay un programa en primer plano; no cuando el shell espera ni si la terminal ya no existe', () => {
    const g = new GestorTerminales(cb)
    const id = g.crear({ cols: 80, rows: 24 })
    expect(g.ocupada(id)).toBe(false)
    procesos[0]!.process = 'node' // p. ej. `pnpm dev` o un CLI de IA
    expect(g.ocupada(id)).toBe(process.platform !== 'win32')
    procesos[0]!.process = `-${SHELL}` // shell de inicio de sesión
    expect(g.ocupada(id)).toBe(false)
    procesos[0]!.process = 'node'
    procesos[0]!.salida!({ exitCode: 0 })
    expect(g.ocupada(id)).toBe(false) // terminada: no hay nada que avisar (`!enShell` diría que sí)
    expect(g.enShell(id)).toBe(false)
  })

  it('el historial descarta lo más antiguo al pasar el límite y conserva el contador acumulado', () => {
    const g = new GestorTerminales(cb)
    const id = g.crear({ cols: 80, rows: 24 })
    const trozo = 'x'.repeat(200 * 1024)
    for (let i = 0; i < 4; i++) procesos[0]!.datos!(trozo)
    const h = g.historialDe(id)
    expect(h.fin).toBe(4 * trozo.length)
    expect(h.texto.length).toBeLessThanOrEqual(512 * 1024)
    expect(h.texto.length).toBeGreaterThan(0)
  })
})
