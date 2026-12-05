import { describe, expect, it } from 'vitest'
import { ConexionRemota, ESPERA_LISTO_MS, ESPERA_PONG_MS, LATIDO_MS, type EstadoConexion } from '../src/main/remoto/conexion'
import type { SocketChat } from '../src/main/chat/conexion'

class SocketFalso implements SocketChat {
  readyState = 0
  enviados: string[] = []
  cerrado = false
  onopen: (() => void) | null = null
  onmessage: ((e: { data: unknown }) => void) | null = null
  onclose: ((e: { code: number; reason?: string }) => void) | null = null
  onerror: (() => void) | null = null
  send(d: string): void {
    this.enviados.push(d)
  }
  close(): void {
    this.cerrado = true
    this.readyState = 3
  }
  abrir(): void {
    this.readyState = 1
    this.onopen?.()
  }
  recibir(o: object): void {
    this.onmessage?.({ data: JSON.stringify(o) })
  }
  caer(code = 1006, reason?: string): void {
    this.readyState = 3
    this.onclose?.({ code, reason })
  }
}

function montar(token: string | null = 'tok') {
  const sockets: SocketFalso[] = []
  const estados: EstadoConexion[] = []
  const timers: { ms: number; fn: () => void; vivo: boolean }[] = []
  let reloj = 1000
  const c = new ConexionRemota({
    url: () => 'https://api.ejemplo.com',
    token: async () => token ?? undefined,
    identificacion: async () => ({ rol: 'equipo' }),
    alMensaje: () => undefined,
    alEstado: (e) => estados.push(e),
    crearSocket: () => {
      const s = new SocketFalso()
      sockets.push(s)
      return s
    },
    esperar: (ms, fn) => {
      const t = { ms, fn, vivo: true }
      timers.push(t)
      return () => (t.vivo = false)
    }
  })
  const pendientes = () => timers.filter((t) => t.vivo)
  /** Dispara el temporizador pendiente con esa duración (o el primero). */
  const tic = (ms?: number) => {
    const t = pendientes().find((x) => ms === undefined || x.ms === ms) ?? pendientes().find((x) => ms !== undefined && x.ms >= ms && x.ms < ms * 1.31)
    if (!t) throw new Error(`no hay temporizador de ${ms} ms (hay: ${pendientes().map((x) => x.ms).join(', ')})`)
    reloj += t.ms
    t.vivo = false
    t.fn()
  }
  const flush = () => new Promise((r) => setTimeout(r, 0))
  const conectar = async () => {
    await flush()
    const s = sockets.at(-1)!
    s.abrir()
    s.recibir({ t: 'listo' })
    return s
  }
  return { c, sockets, estados, pendientes, tic, flush, conectar, avanzar: (ms: number) => (reloj += ms) }
}

describe('ConexionRemota: reconexión automática', () => {
  it('conecta, late y sigue conectada mientras el relevo responde', async () => {
    const m = montar()
    m.c.iniciar()
    const s = await m.conectar()
    expect(m.c.conexion).toBe('conectado')
    m.tic(LATIDO_MS)
    expect(s.enviados.at(-1)).toBe('{"t":"ping"}')
    m.avanzar(10)
    s.recibir({ t: 'pong' })
    m.tic(ESPERA_PONG_MS)
    expect(m.c.conexion).toBe('conectado')
    expect(m.sockets).toHaveLength(1)
  })

  it('un socket medio muerto (sin pong) se descarta y se abre otro sin esperar al close', async () => {
    const m = montar()
    m.c.iniciar()
    const s = await m.conectar()
    m.tic(LATIDO_MS)
    m.tic(ESPERA_PONG_MS) // no llegó el pong
    expect(s.cerrado).toBe(true)
    expect(s.onclose).toBeNull()
    expect(m.c.conexion).toBe('conectando')
    m.tic() // pausa de reintento
    await m.conectar()
    expect(m.sockets).toHaveLength(2)
    expect(m.c.conexion).toBe('conectado')
  })

  it('si `listo` no llega a tiempo, reintenta en vez de quedarse en «conectando»', async () => {
    const m = montar()
    m.c.iniciar()
    await m.flush()
    m.sockets[0].abrir() // abre pero el servidor no contesta
    m.tic(ESPERA_LISTO_MS)
    expect(m.sockets[0].cerrado).toBe(true)
    m.tic()
    await m.conectar()
    expect(m.c.conexion).toBe('conectado')
  })

  it('tras un corte reintenta siempre, con pausas crecientes, y vuelve a la primera al conectar', async () => {
    const m = montar()
    m.c.iniciar()
    await m.conectar()
    for (let i = 0; i < 8; i++) {
      m.sockets.at(-1)!.caer()
      expect(m.c.conexion).toBe('conectando')
      m.tic()
      await m.flush()
    }
    const pausas = m.pendientes()
    expect(pausas).toHaveLength(1) // espera de `listo` del socket en curso
    await m.conectar()
    m.sockets.at(-1)!.caer()
    expect(m.pendientes().at(-1)!.ms).toBeLessThan(1300) // primera pausa otra vez
  })

  it('4001 «sin autenticar» (auth tardío por red lenta) se reintenta; 4001 de sesión no', async () => {
    const m = montar()
    m.c.iniciar()
    await m.flush()
    m.sockets[0].caer(4001, 'sin autenticar')
    expect(m.c.conexion).toBe('conectando')
    m.tic()
    await m.flush()
    m.sockets[1].caer(4001, 'sesión cerrada')
    expect(m.c.conexion).toBe('desconectado')
    expect(m.c.motivoParada).toBe('sesion')
    m.c.reanudar() // el bucle de la cuenta lo vuelve a intentar
    await m.conectar()
    expect(m.c.conexion).toBe('conectado')
  })

  it('4009 (otra instancia de este equipo) no se reanuda sola', async () => {
    const m = montar()
    m.c.iniciar()
    await m.conectar()
    m.sockets[0].caer(4009)
    expect(m.c.motivoParada).toBe('otra-instancia')
    m.c.reanudar()
    await m.flush()
    expect(m.sockets).toHaveLength(1)
  })

  it('reconectarYa: esperando la pausa, reintenta al momento; conectada, comprueba con un latido', async () => {
    const m = montar()
    m.c.iniciar()
    const s = await m.conectar()
    m.c.reconectarYa()
    expect(s.enviados.at(-1)).toBe('{"t":"ping"}')
    m.tic(ESPERA_PONG_MS) // tras la suspensión el socket no responde
    expect(m.c.conexion).toBe('conectando')
    m.c.reconectarYa() // sin esperar la pausa
    await m.conectar()
    expect(m.sockets).toHaveLength(2)
    expect(m.c.conexion).toBe('conectado')
  })

  it('parada a mano no se reanuda; sin token se para por la sesión', async () => {
    const m = montar()
    m.c.iniciar()
    await m.conectar()
    m.c.detener()
    m.c.reanudar()
    m.c.reconectarYa()
    await m.flush()
    expect(m.sockets).toHaveLength(1)
    const sin = montar(null)
    sin.c.iniciar()
    await sin.flush()
    expect(sin.c.motivoParada).toBe('sesion')
    expect(sin.sockets).toHaveLength(0)
  })
})
