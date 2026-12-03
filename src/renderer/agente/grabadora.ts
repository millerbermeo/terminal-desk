import { useEffect, useRef, useSyncExternalStore } from 'react'
import { IDIOMA_VOZ_POR_DEFECTO, LIMITES_GRABACION, MUESTREO_VOZ, UMBRAL_SONIDO, elegirFormato, esIdiomaVoz, type CodigoVoz, type EstadoVoz, type IdiomaVoz, type ResultadoVoz } from '@shared/voz'

/**
 * Texto en vivo: cada `cadaMs` se transcribe todo lo grabado hasta ahora (el audio no se puede cortar por la mitad: un trozo suelto de
 * Opus no se decodifica). Cuesta CPU y crece con la duración, así que pasados `hastaMs` solo se espera al resultado final.
 */
export const PARCIAL = { desdeMs: 1500, cadaMs: 2500, hastaMs: 45_000 }

export type FaseGrabacion = 'inactivo' | 'preparando' | 'grabando' | 'procesando' | 'error'

export interface EstadoGrabacion {
  fase: FaseGrabacion
  /** Tiempo grabado (se actualiza ~4 veces por segundo). */
  ms: number
  maxMs: number
  /** Volumen que capta el micrófono ahora (0–1), para el indicador de nivel. */
  nivel: number
  /** Pasados unos segundos no se ha oído nada: el micrófono no capta sonido. */
  sinSonido: boolean
  /** El modelo de voz aún no está en el equipo: esta transcripción lo descarga (una sola vez). */
  descargaModelo?: boolean
  error?: { codigo: CodigoVoz; mensaje: string }
}

/** Lo mínimo de MediaRecorder que se usa (así se prueba sin navegador). */
export interface Grabador {
  start(timeslice?: number): void
  stop(): void
  /** Entrega lo grabado hasta ahora (se pide justo antes de parar para no perder el final). */
  requestData?(): void
  ondataavailable: ((e: { data: Blob }) => void) | null
  onstop: (() => void) | null
  onerror: (() => void) | null
}

export interface DependenciasGrabadora {
  estadoVoz(): Promise<EstadoVoz>
  pedirMicrofono(): Promise<MediaStream>
  admite(mime: string): boolean
  crearGrabador(stream: MediaStream, mime: string, bitsPorSegundo: number): Grabador
  /** Convierte lo grabado (Opus, WebM…) en PCM mono a 16 kHz, lo que necesita Whisper. */
  decodificar(audio: Blob): Promise<Float32Array>
  transcribir(pcm: Float32Array, duracionMs: number): Promise<ResultadoVoz>
  ahora(): number
  cadaIntervalo(fn: () => void, ms: number): () => void
  /** Pausa (calentamiento antes de grabar y cola tras «Terminar»). Sin ella no se espera. */
  esperar?(ms: number): Promise<void>
  /** Mide el volumen del micrófono: `leer()` da el pico desde la lectura anterior (0–1). */
  medirNivel?(stream: MediaStream): { leer(): number; cerrar(): void }
}

export interface TextoDictado {
  /** Transcripción literal, tal cual la devuelve el reconocedor de voz. */
  texto: string
}

/**
 * Ciclo de una grabación: graba Opus mono comprimido, se para sola al llegar al máximo, convierte el audio a PCM 16 kHz y lo
 * transcribe UNA vez en este equipo (Whisper local, sin claves ni servidor). Nunca envía el mensaje: entrega el texto literal
 * (sin pasar por ninguna IA de redacción) para que se edite en el campo.
 */
export class Grabadora {
  private estado: EstadoGrabacion = { fase: 'inactivo', ms: 0, maxMs: LIMITES_GRABACION.maxMs, nivel: 0, sinSonido: false }
  private readonly oyentes = new Set<() => void>()
  private grabador?: Grabador
  private stream?: MediaStream
  private trozos: Blob[] = []
  private mime = ''
  private inicio = 0
  private pararReloj?: () => void
  private cancelada = false
  private cerrando = false
  private medidor?: { leer(): number; cerrar(): void }
  private picoTotal = 0
  /** Cada grabación tiene su número: un resultado que llega tarde (cancelada mientras se procesaba) se descarta. */
  private turno = 0
  private modeloListo = true
  private parcialEnCurso = false
  private ultimoParcialMs = Number.NEGATIVE_INFINITY

  constructor(
    private readonly d: DependenciasGrabadora,
    private readonly alTexto: (t: TextoDictado) => void,
    /** Texto parcial mientras se graba (tiempo real). `null` = se descartó el dictado: hay que deshacer lo mostrado. */
    private readonly alParcial?: (texto: string | null) => void
  ) {}

  get actual(): EstadoGrabacion {
    return this.estado
  }

  suscribir = (cb: () => void): (() => void) => {
    this.oyentes.add(cb)
    return () => this.oyentes.delete(cb)
  }

  /** Al pasar a una fase que no es de error, el error anterior desaparece. */
  private fijar(cambio: Partial<EstadoGrabacion>): void {
    const { error: _anterior, ...sinError } = this.estado
    this.estado = { ...(cambio.fase && cambio.fase !== 'error' ? sinError : this.estado), ...cambio }
    for (const o of this.oyentes) o()
  }

  private fallar(codigo: CodigoVoz, mensaje: string): void {
    this.liberar()
    this.alParcial?.(null)
    this.fijar({ fase: 'error', ms: 0, nivel: 0, sinSonido: false, error: { codigo, mensaje } })
  }

  async iniciar(): Promise<void> {
    if (this.estado.fase !== 'inactivo' && this.estado.fase !== 'error') return
    const turno = ++this.turno
    this.cancelada = false
    this.cerrando = false
    this.picoTotal = 0
    this.parcialEnCurso = false
    this.ultimoParcialMs = Number.NEGATIVE_INFINITY
    this.fijar({ fase: 'preparando', ms: 0, nivel: 0, sinSonido: false })
    const e = await this.d.estadoVoz().catch((): EstadoVoz => ({ ok: false, codigo: 'VOZ_ERROR', mensaje: 'El dictado por voz no está disponible.' }))
    if (turno !== this.turno || this.cancelada) return
    if (!e.ok) return this.fallar(e.codigo, e.mensaje)
    this.modeloListo = e.modeloListo
    const maxMs = Math.min(LIMITES_GRABACION.maxMs, e.maxSegundos * 1000)
    const mime = elegirFormato((m) => this.d.admite(m))
    if (!mime) return this.fallar('VOZ_FORMATO', 'Este equipo no puede grabar audio comprimido.')
    try {
      this.stream = await this.d.pedirMicrofono()
    } catch {
      return this.fallar('VOZ_MICROFONO', 'No se pudo usar el micrófono. Revisa que esté conectado y que el sistema permita a la aplicación usarlo.')
    }
    if (turno !== this.turno || this.cancelada) return this.liberar()
    // Si el micrófono se desconecta a mitad de la grabación, se avisa en vez de entregar un audio cortado.
    for (const pista of this.stream.getAudioTracks?.() ?? []) {
      pista.onended = () => {
        if (this.estado.fase !== 'grabando') return
        this.turno++
        this.fallar('VOZ_MICROFONO', 'El micrófono se desconectó durante la grabación.')
      }
    }
    this.medidor = this.d.medirNivel?.(this.stream)
    // El control de ganancia del micrófono tarda un instante en estabilizarse: sin esta espera se pierde el comienzo de la frase.
    await this.d.esperar?.(LIMITES_GRABACION.calentamientoMs)
    if (turno !== this.turno || this.cancelada) return this.liberar()
    this.mime = mime
    this.trozos = []
    const g = this.d.crearGrabador(this.stream, mime, LIMITES_GRABACION.bitsPorSegundo)
    g.ondataavailable = (ev) => ev.data.size > 0 && this.trozos.push(ev.data)
    g.onerror = () => {
      this.turno++ // lo que llegue después (onstop) ya no cuenta
      this.fallar('VOZ_MICROFONO', 'La grabación se interrumpió.')
    }
    g.onstop = () => void this.alParar(turno)
    this.grabador = g
    g.start(1000) // entrega trozos cada segundo: si algo falla, lo ya grabado no se pierde
    this.inicio = this.d.ahora()
    this.fijar({ fase: 'grabando', ms: 0, maxMs })
    this.pararReloj = this.d.cadaIntervalo(() => {
      const ms = this.d.ahora() - this.inicio
      if (ms >= maxMs) return this.terminar() // se para sola al llegar al máximo
      const nivel = this.medidor?.leer() ?? 0
      this.picoTotal = Math.max(this.picoTotal, nivel)
      this.fijar({ ms, nivel, sinSonido: Boolean(this.medidor) && ms >= 3000 && this.picoTotal < UMBRAL_SONIDO })
      if (this.alParcial && !this.parcialEnCurso && ms >= PARCIAL.desdeMs && ms <= PARCIAL.hastaMs && ms - this.ultimoParcialMs >= PARCIAL.cadaMs) void this.transcribirParcial(turno, ms)
    }, 250)
  }

  /** Transcribe lo grabado hasta ahora (tiempo real). Los fallos se ignoran: el resultado final es el que cuenta. */
  private async transcribirParcial(turno: number, ms: number): Promise<void> {
    this.parcialEnCurso = true
    this.ultimoParcialMs = ms
    try {
      const audio = new Blob([...this.trozos], { type: this.mime })
      if (audio.size === 0) return
      const pcm = await this.d.decodificar(audio)
      if (turno !== this.turno || this.estado.fase !== 'grabando' || this.cerrando) return
      const r = await this.d.transcribir(pcm, ms)
      if (turno !== this.turno || this.estado.fase !== 'grabando' || this.cerrando) return
      if (r.ok) this.alParcial?.(r.texto)
    } catch {
      /* el parcial es opcional */
    } finally {
      this.parcialEnCurso = false
    }
  }

  /** Para y procesa lo grabado. Sigue grabando un instante más para no cortar la última palabra. */
  terminar(): void {
    if (this.estado.fase !== 'grabando' || !this.grabador || this.cerrando) return
    this.cerrando = true
    this.fijar({ ms: Math.min(this.d.ahora() - this.inicio, this.estado.maxMs) })
    this.pararReloj?.()
    this.pararReloj = undefined
    const turno = this.turno
    const parar = (): void => {
      if (turno !== this.turno || !this.grabador) return // se canceló durante la espera
      this.grabador.requestData?.()
      this.grabador.stop()
    }
    if (this.d.esperar) void this.d.esperar(LIMITES_GRABACION.colaMs).then(parar)
    else parar()
  }

  /** Descarta la grabación (o ignora el resultado si ya se estaba procesando). No se envía nada. */
  cancelar(): void {
    this.cancelada = true
    this.turno++
    if (this.grabador && this.estado.fase === 'grabando') {
      this.grabador.onstop = null
      this.grabador.stop()
    }
    this.liberar()
    this.alParcial?.(null)
    this.fijar({ fase: 'inactivo', ms: 0, nivel: 0, sinSonido: false })
  }

  /** Cierra el aviso de error. */
  descartarError(): void {
    if (this.estado.fase === 'error') this.fijar({ fase: 'inactivo', ms: 0, nivel: 0, sinSonido: false })
  }

  private async alParar(turno: number): Promise<void> {
    const ms = this.estado.ms
    const audio = new Blob(this.trozos, { type: this.mime })
    this.liberar()
    if (turno !== this.turno || this.cancelada) return
    if (ms < LIMITES_GRABACION.minMs || audio.size === 0) return this.fallar('VOZ_VACIO', 'La grabación es demasiado corta: habla y pulsa «Terminar» cuando acabes.')
    this.fijar({ fase: 'procesando', nivel: 0, sinSonido: false, descargaModelo: !this.modeloListo })
    let pcm: Float32Array
    try {
      pcm = await this.d.decodificar(audio)
    } catch {
      if (turno !== this.turno || this.cancelada) return
      return this.fallar('VOZ_FORMATO', 'No se pudo leer el audio grabado.')
    }
    if (turno !== this.turno || this.cancelada) return
    const r = await this.d.transcribir(pcm, ms).catch((): ResultadoVoz => ({ ok: false, codigo: 'VOZ_ERROR', mensaje: 'No se pudo transcribir el audio.' }))
    if (turno !== this.turno || this.cancelada) return
    if (!r.ok) return this.fallar(r.codigo, r.mensaje)
    this.modeloListo = true
    this.fijar({ fase: 'inactivo', ms: 0, descargaModelo: false })
    this.alTexto({ texto: r.texto })
  }

  /** Apaga el micrófono (el indicador del sistema desaparece) y suelta lo grabado. */
  private liberar(): void {
    this.pararReloj?.()
    this.pararReloj = undefined
    this.medidor?.cerrar()
    this.medidor = undefined
    this.stream?.getTracks().forEach((t) => t.stop())
    this.stream = undefined
    this.grabador = undefined
    this.trozos = []
  }
}

const CLAVE_IDIOMA = 'voz:idioma'
/** Idioma elegido para dictar (se recuerda en este equipo). */
export const idiomaDictado = (): IdiomaVoz => {
  try {
    const v = localStorage.getItem(CLAVE_IDIOMA)
    return esIdiomaVoz(v) ? v : IDIOMA_VOZ_POR_DEFECTO
  } catch {
    return IDIOMA_VOZ_POR_DEFECTO
  }
}
export const fijarIdiomaDictado = (i: IdiomaVoz): void => {
  try {
    localStorage.setItem(CLAVE_IDIOMA, i)
  } catch {
    /* sin almacenamiento: vale solo hasta cerrar */
  }
}

const dependenciasNavegador = (): DependenciasGrabadora => ({
  estadoVoz: () => window.api.voz.estado(),
  pedirMicrofono: () => navigator.mediaDevices.getUserMedia({ audio: { channelCount: { ideal: 1 }, sampleRate: { ideal: 48000 }, echoCancellation: true, noiseSuppression: true, autoGainControl: true } }),
  admite: (m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m),
  crearGrabador: (stream, mime, bits) => new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: bits }) as unknown as Grabador,
  decodificar: async (audio) => {
    // Un contexto offline a 16 kHz: decodeAudioData remuestrea solo a su frecuencia.
    const ctx = new OfflineAudioContext(1, 1, MUESTREO_VOZ)
    const buf = await ctx.decodeAudioData(await audio.arrayBuffer())
    if (buf.numberOfChannels === 1) return buf.getChannelData(0).slice()
    const mono = new Float32Array(buf.length)
    for (let c = 0; c < buf.numberOfChannels; c++) {
      const datos = buf.getChannelData(c)
      for (let i = 0; i < datos.length; i++) mono[i]! += datos[i]! / buf.numberOfChannels
    }
    return mono
  },
  transcribir: (pcm, ms) => window.api.voz.transcribir(pcm, ms, idiomaDictado()),
  esperar: (ms) => new Promise((ok) => window.setTimeout(ok, ms)),
  medirNivel: (stream) => {
    // Pico de volumen entre lecturas: se muestrea rápido (cada 50 ms) para no perder una sílaba corta.
    const Contexto = window.AudioContext
    const ctx = new Contexto()
    const analizador = ctx.createAnalyser()
    analizador.fftSize = 512
    ctx.createMediaStreamSource(stream).connect(analizador)
    const datos = new Uint8Array(analizador.fftSize)
    let pico = 0
    const id = window.setInterval(() => {
      analizador.getByteTimeDomainData(datos)
      let max = 0
      for (const v of datos) max = Math.max(max, Math.abs(v - 128) / 128)
      pico = Math.max(pico, max)
    }, 50)
    return {
      leer: () => {
        const p = pico
        pico = 0
        return Math.min(1, p)
      },
      cerrar: () => {
        window.clearInterval(id)
        void ctx.close().catch(() => undefined)
      }
    }
  },
  ahora: () => performance.now(),
  cadaIntervalo: (fn, ms) => {
    const id = window.setInterval(fn, ms)
    return () => window.clearInterval(id)
  }
})

/**
 * Dictado desde el celular: main manda aquí su grabación (m4a…) para pasarla a PCM 16 kHz con el mismo `decodificar` del dictado del
 * escritorio, y luego la transcribe con Whisper. Solo la ventana principal recibe estas peticiones.
 */
export function atenderDecodificacionesRemotas(): () => void {
  const { decodificar } = dependenciasNavegador()
  return window.api.voz.alPedirDecodificar(({ id, audio }) => {
    decodificar(new Blob([audio as Uint8Array<ArrayBuffer>]))
      .then(
        (pcm) => window.api.voz.responderDecodificar(id, pcm),
        (e: unknown) => window.api.voz.responderDecodificar(id, null, e instanceof Error ? e.message : String(e))
      )
      .catch(() => undefined)
  })
}

/** Grabadora de la interfaz: una por chat. Al desmontar se cancela (el micrófono nunca queda abierto). */
export function useGrabadora(alTexto: (t: TextoDictado) => void, alParcial?: (texto: string | null) => void) {
  const alTextoRef = useRef(alTexto)
  alTextoRef.current = alTexto
  const alParcialRef = useRef(alParcial)
  alParcialRef.current = alParcial
  const g = useRef<Grabadora>(undefined as unknown as Grabadora)
  g.current ??= new Grabadora(dependenciasNavegador(), (t) => alTextoRef.current(t), alParcial ? (t) => alParcialRef.current?.(t) : undefined)
  const estado = useSyncExternalStore(g.current.suscribir, () => g.current.actual)
  useEffect(() => () => g.current.cancelar(), [])
  return { estado, iniciar: () => void g.current.iniciar(), terminar: () => g.current.terminar(), cancelar: () => g.current.cancelar(), descartarError: () => g.current.descartarError() }
}

export type ControlGrabadora = ReturnType<typeof useGrabadora>
