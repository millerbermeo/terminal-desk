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

/** Por qué la conexión dejó de intentarlo: `sesion` se puede reanudar (`reanudar`); las otras, no. */
export type MotivoParada = 'manual' | 'sesion' | 'otra-instancia' | 'inseguro'

export const PAUSAS_REINTENTO = [1000, 2000, 5000, 10_000, 15_000]
/** Cada cuánto se comprueba que el relevo siga respondiendo. */
export const LATIDO_MS = 15_000
/** Sin respuesta al latido en este tiempo, la conexión se da por muerta (no se espera al `close`, que puede no llegar). */
export const ESPERA_PONG_MS = 10_000
/** Tope para abrir el socket y recibir `listo`. */
export const ESPERA_LISTO_MS = 15_000
const ABIERTO = 1

const esperarReal = (ms: number, fn: () => void): (() => void) => {
  const t = setTimeout(fn, ms)
  t.unref?.()
  return () => clearTimeout(t)
}

/**
 * WebSocket del control remoto (`/remoto/ws`). Igual que la conexión del chat: se autentica con el primer mensaje (el token nunca
 * va en la URL), late, detecta conexiones muertas y se reabre con pausas crecientes. No manda el token por http a otra máquina.
 *
 * Reconexión: mientras esté activa, nunca se rinde por un corte. Un socket medio muerto (cambio de red, suspensión del equipo) no
 * avisa con `close`: el latido espera la respuesta y, si no llega en `ESPERA_PONG_MS`, lo descarta y abre otro. Solo deja de
 * intentarlo si la sesión no vale (4001), si otra instancia de este equipo tomó el relevo (4009) o si se para a mano.
 */
export class ConexionRemota {
  private socket?: SocketChat
  private activa = false
  private estado: EstadoConexion = 'desconectado'
  private intentos = 0
  private cancelarReintento?: () => void
  private cancelarLatido?: () => void
  private cancelarEsperaListo?: () => void
  /** Mensajes recibidos (cualquiera vale como respuesta al latido). */
  private recibidos = 0
  private generacion = 0
  private abriendo = false
  private parada: MotivoParada = 'manual'

  constructor(private readonly deps: DepsConexionRemota) {}

  get conexion(): EstadoConexion {
    return this.estado
  }

  /** Por qué está parada (solo tiene sentido sin `activa`). */
  get motivoParada(): MotivoParada | undefined {
    return this.activa ? undefined : this.parada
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
    this.parada = 'manual'
    this.soltarSocket()
    this.cancelarReintento?.()
    this.cancelarReintento = undefined
    this.cambiar('desconectado')
  }

  /**
   * Comprueba ya que la conexión siga viva y, si no, reconecta sin esperar la pausa (al volver de suspensión, al recuperar la red,
   * al desbloquear la pantalla). Conectada: manda un latido y espera la respuesta. Esperando para reintentar: reintenta ahora.
   */
  reconectarYa(): void {
    if (!this.activa) return
    if (this.estado === 'conectado' && this.socket) return this.latir(this.generacion)
    if (this.abriendo || this.socket) return // ya se está abriendo: su propio tope (`ESPERA_LISTO_MS`) vigila
    this.cancelarReintento?.()
    this.cancelarReintento = undefined
    this.intentos = 0
    void this.abrir()
  }

  /**
   * Para el bucle de la cuenta: si se paró porque la sesión no valía (o no había token), lo vuelve a intentar (la sesión pudo
   * renovarse). Activa no hace falta (el latido la vigila); parada a mano o cedida a otra instancia, tampoco.
   */
  reanudar(): void {
    if (!this.activa && this.parada === 'sesion') this.iniciar()
  }

  enviar(m: MensajeServidor): boolean {
    if (this.estado !== 'conectado' || this.socket?.readyState !== ABIERTO) return false
    try {
      this.socket.send(JSON.stringify(m))
      return true
    } catch {
      return false
    }
  }

  private cambiar(e: EstadoConexion): void {
    if (e === this.estado) return
    this.estado = e
    this.deps.alEstado(e)
  }

  private esperar(ms: number, fn: () => void): () => void {
    return (this.deps.esperar ?? esperarReal)(ms, fn)
  }

  private parar(motivo: MotivoParada): void {
    this.activa = false
    this.parada = motivo
    this.soltarSocket()
    this.cambiar('desconectado')
  }

  /** Suelta el socket actual sin esperar su `close` (en una conexión muerta puede no llegar nunca). */
  private soltarSocket(): void {
    this.generacion++
    this.abriendo = false
    this.cancelarLatido?.()
    this.cancelarEsperaListo?.()
    this.cancelarLatido = this.cancelarEsperaListo = undefined
    const s = this.socket
    this.socket = undefined
    if (s) {
      s.onopen = s.onmessage = s.onclose = s.onerror = null
      try {
        s.close(1000, 'cierre')
      } catch {
        // ya estaba cerrado o roto
      }
    }
  }

  /** La conexión no responde: se descarta y se abre otra. */
  private descartar(): void {
    this.soltarSocket()
    this.reintentar()
  }

  private async abrir(): Promise<void> {
    if (!this.activa) return
    const gen = ++this.generacion
    this.abriendo = true
    this.cambiar('conectando')
    const url = this.deps.url().replace(/\/+$/, '')
    const token = await this.deps.token().catch(() => undefined)
    const ident = token ? await this.deps.identificacion().catch(() => undefined) : undefined
    if (!this.activa || gen !== this.generacion) return
    this.abriendo = false
    if (!token) return this.parar('sesion')
    if (!servidorSeguro(url) && process.env.ODESK_PERMITIR_HTTP !== '1') return this.parar('inseguro')
    // Sin identificación (fallo puntual al leer el equipo): se reintenta, no se rinde.
    if (!ident) return this.reintentar()
    let s: SocketChat
    try {
      s = (this.deps.crearSocket ?? ((u) => new WebSocket(u) as unknown as SocketChat))(url.replace(/^http/i, 'ws') + '/remoto/ws')
    } catch {
      return this.reintentar()
    }
    this.socket = s
    // Si en `ESPERA_LISTO_MS` no se abrió y autenticó (red que se cuelga, servidor que no contesta), se descarta.
    this.cancelarEsperaListo = this.esperar(ESPERA_LISTO_MS, () => {
      if (gen === this.generacion && this.estado !== 'conectado') this.descartar()
    })
    s.onopen = () => {
      if (gen !== this.generacion) return
      try {
        s.send(JSON.stringify({ t: 'auth', token, ...ident }))
      } catch {
        this.descartar()
      }
    }
    s.onmessage = (e) => {
      if (gen !== this.generacion) return
      this.recibidos++
      let m: MensajeServidor
      try {
        m = JSON.parse(String(e.data)) as MensajeServidor
      } catch {
        return
      }
      if (typeof m?.t !== 'string') return
      if (m.t === 'listo') {
        this.intentos = 0
        this.cancelarEsperaListo?.()
        this.cancelarEsperaListo = undefined
        this.programarLatido(gen)
        this.cambiar('conectado')
      }
      if (m.t === 'pong') return
      this.deps.alMensaje(m)
    }
    s.onclose = (e) => {
      if (gen !== this.generacion) return
      // 4009: otra instancia de este equipo tomó el relevo. No tiene sentido insistir en bucle (se quitarían la conexión una a otra).
      if (e.code === 4009) return this.parar('otra-instancia')
      // 4001: sesión no válida. Pero «sin autenticar» es solo que el `auth` llegó tarde (red lenta): eso se reintenta.
      if (e.code === 4001 && e.reason !== 'sin autenticar') return this.parar('sesion')
      this.descartar()
    }
    s.onerror = () => undefined
  }

  private programarLatido(gen: number): void {
    this.cancelarLatido?.()
    this.cancelarLatido = this.esperar(LATIDO_MS, () => this.latir(gen))
  }

  /** Manda un latido y espera respuesta: sin ella en `ESPERA_PONG_MS`, la conexión está muerta aunque no se haya cerrado. */
  private latir(gen: number): void {
    if (gen !== this.generacion || !this.socket) return
    this.cancelarLatido?.()
    const antes = this.recibidos
    try {
      if (this.socket.readyState !== ABIERTO) return this.descartar()
      this.socket.send('{"t":"ping"}')
    } catch {
      return this.descartar()
    }
    this.cancelarLatido = this.esperar(ESPERA_PONG_MS, () => {
      if (gen !== this.generacion) return
      if (this.recibidos === antes) return this.descartar()
      this.programarLatido(gen)
    })
  }

  private reintentar(): void {
    if (!this.activa) return this.cambiar('desconectado')
    this.cambiar('conectando')
    this.cancelarReintento?.()
    const base = PAUSAS_REINTENTO[Math.min(this.intentos++, PAUSAS_REINTENTO.length - 1)]
    this.cancelarReintento = this.esperar(base + Math.floor(Math.random() * base * 0.3), () => {
      this.cancelarReintento = undefined
      void this.abrir()
    })
  }
}
