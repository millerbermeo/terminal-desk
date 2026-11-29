import { servidorSeguro } from '@shared/sesion'
import type { EstadoRemoto } from '@shared/remoto'
import type { SocketChat } from '../chat/conexion'

export type EstadoConexion = EstadoRemoto['conexion']
export type MensajeServidor = { t: string } & Record<string, unknown>

export interface DepsConexionRemota {
  url(): string
  token(): Promise<string | undefined>
  /** Datos de identificación que acompañan al token (rol, dispositivo, clave pública). */
  identificacion(): Promise<Record<string, unknown>>
  alMensaje(m: MensajeServidor): void
  alEstado(e: EstadoConexion): void
  crearSocket?(url: string): SocketChat
  esperar?(ms: number, fn: () => void): () => void
}

export const PAUSAS_REINTENTO = [1000, 2000, 5000, 10_000, 30_000]
const LATIDO_MS = 20_000
const SILENCIO_MAX_MS = 60_000
const ABIERTO = 1

const esperarReal = (ms: number, fn: () => void): (() => void) => {
  const t = setTimeout(fn, ms)
  t.unref?.()
  return () => clearTimeout(t)
}

/**
 * WebSocket del control remoto (`/remoto/ws`). Igual que la conexión del chat: se autentica con el primer mensaje (el token nunca
 * va en la URL), late, detecta conexiones muertas y se reabre con pausas crecientes. No manda el token por http a otra máquina.
 */
export class ConexionRemota {
  private socket?: SocketChat
  private activa = false
  private estado: EstadoConexion = 'desconectado'
  private intentos = 0
  private cancelarReintento?: () => void
  private cancelarLatido?: () => void
  private ultimoMensaje = 0
  private generacion = 0

  constructor(private readonly deps: DepsConexionRemota) {}

  get conexion(): EstadoConexion {
    return this.estado
  }

  iniciar(): void {
    if (this.activa) return
    this.activa = true
    this.intentos = 0
    void this.abrir()
  }

  /** Cierra y vuelve a abrir (cambió la cuenta o el servidor). */
  reiniciar(): void {
    this.detener()
    this.iniciar()
  }

  detener(): void {
    this.activa = false
    this.generacion++
    this.cancelarReintento?.()
    this.cancelarLatido?.()
    this.cancelarReintento = this.cancelarLatido = undefined
    const s = this.socket
    this.socket = undefined
    if (s) {
      s.onopen = s.onmessage = s.onclose = s.onerror = null
      s.close(1000, 'cierre')
    }
    this.cambiar('desconectado')
  }

  enviar(m: MensajeServidor): boolean {
    if (this.estado !== 'conectado' || this.socket?.readyState !== ABIERTO) return false
    this.socket.send(JSON.stringify(m))
    return true
  }

  private cambiar(e: EstadoConexion): void {
    if (e === this.estado) return
    this.estado = e
    this.deps.alEstado(e)
  }

  private esperar(ms: number, fn: () => void): () => void {
    return (this.deps.esperar ?? esperarReal)(ms, fn)
  }

  private async abrir(): Promise<void> {
    if (!this.activa) return
    const gen = ++this.generacion
    const url = this.deps.url().replace(/\/+$/, '')
    const token = await this.deps.token().catch(() => undefined)
    const ident = token ? await this.deps.identificacion().catch(() => undefined) : undefined
    if (!this.activa || gen !== this.generacion) return
    if (!token || !ident || (!servidorSeguro(url) && process.env.ODESK_PERMITIR_HTTP !== '1')) {
      this.activa = false
      return this.cambiar('desconectado')
    }
    this.cambiar('conectando')
    let s: SocketChat
    try {
      s = (this.deps.crearSocket ?? ((u) => new WebSocket(u) as unknown as SocketChat))(url.replace(/^http/i, 'ws') + '/remoto/ws')
    } catch {
      return this.reintentar()
    }
    this.socket = s
    this.ultimoMensaje = Date.now()
    s.onopen = () => {
      if (gen === this.generacion) s.send(JSON.stringify({ t: 'auth', token, ...ident }))
    }
    s.onmessage = (e) => {
      if (gen !== this.generacion) return
      this.ultimoMensaje = Date.now()
      let m: MensajeServidor
      try {
        m = JSON.parse(String(e.data)) as MensajeServidor
      } catch {
        return
      }
      if (typeof m?.t !== 'string') return
      if (m.t === 'listo') {
        this.intentos = 0
        this.iniciarLatido(gen)
        this.cambiar('conectado')
      }
      if (m.t === 'pong') return
      this.deps.alMensaje(m)
    }
    s.onclose = (e) => {
      if (gen !== this.generacion) return
      this.socket = undefined
      this.cancelarLatido?.()
      // 4001: sesión no válida; 4009: otra instancia de este equipo tomó el relevo. No tiene sentido insistir en bucle.
      if (e.code === 4001 || e.code === 4009) {
        this.activa = false
        return this.cambiar('desconectado')
      }
      this.reintentar()
    }
    s.onerror = () => undefined
  }

  private iniciarLatido(gen: number): void {
    this.cancelarLatido?.()
    const latir = (): void => {
      if (gen !== this.generacion || !this.socket) return
      if (Date.now() - this.ultimoMensaje > SILENCIO_MAX_MS) {
        this.socket.close(4000, 'sin respuesta')
        return
      }
      if (this.socket.readyState === ABIERTO) this.socket.send('{"t":"ping"}')
      this.cancelarLatido = this.esperar(LATIDO_MS, latir)
    }
    this.cancelarLatido = this.esperar(LATIDO_MS, latir)
  }

  private reintentar(): void {
    if (!this.activa) return this.cambiar('desconectado')
    this.cambiar('conectando')
    const base = PAUSAS_REINTENTO[Math.min(this.intentos++, PAUSAS_REINTENTO.length - 1)]
    this.cancelarReintento = this.esperar(base + Math.floor(Math.random() * base * 0.3), () => void this.abrir())
  }
}
