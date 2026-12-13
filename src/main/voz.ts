import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { IDIOMAS_VOZ, IDIOMA_VOZ_POR_DEFECTO, LIMITES_GRABACION, MAX_MUESTRAS_VOZ, MUESTREO_VOZ, esIdiomaVoz, type CodigoVoz, type EstadoVoz, type ResultadoVoz } from '@shared/voz'

/** Modelo Whisper multilingüe (ONNX). «base» da buena transcripción en español y corre fluido en CPU. */
export const MODELO_VOZ = 'onnx-community/whisper-base'
/** Codificador en fp32 (la calidad cae mucho cuantizado) y decodificador en q8: ~130 MB en total. */
const DTYPE = { encoder_model: 'fp32', decoder_model_merged: 'q8' } as const
const ARCHIVOS_MODELO = ['onnx/encoder_model.onnx', 'onnx/decoder_model_merged_quantized.onnx']

/** Lo que hace falta del reconocedor (así se prueba sin descargar el modelo). */
export interface MotorVoz {
  /** ¿Está ya el modelo en disco? Si no, el primer dictado lo descarga. */
  listo(): boolean
  /** `idioma`: nombre para Whisper («spanish»…); sin él, el modelo lo detecta. */
  transcribir(pcm: Float32Array, idioma?: string): Promise<string>
}

class ErrorModelo extends Error {}

/**
 * Solo para e2e (`ODESK_VOZ_MOTOR_FALSO=1`): no descarga Whisper (~130 MB). Devuelve cuánto audio decodificado le llegó, así la
 * prueba comprueba que el camino completo (grabar → subir → decodificar en la ventana → PCM) funcionó.
 */
export function crearMotorFalso(): MotorVoz {
  return {
    listo: () => true,
    transcribir: async (pcm) => `dictado de prueba con ${(pcm.length / MUESTREO_VOZ).toFixed(1)} s de audio`,
  }
}

/** Whisper local con transformers.js (onnxruntime-node). Se carga al primer uso y se queda en memoria. */
export function crearMotorWhisper(dirModelos: string): MotorVoz {
  type Transcriptor = (audio: Float32Array, opciones: Record<string, unknown>) => Promise<{ text: string } | { text: string }[]>
  let cargando: Promise<Transcriptor> | undefined
  let cola: Promise<unknown> = Promise.resolve()

  const cargar = (): Promise<Transcriptor> =>
    (cargando ??= (async () => {
      const { pipeline, env } = await import('@huggingface/transformers')
      env.cacheDir = dirModelos
      env.allowLocalModels = false
      const p = await pipeline('automatic-speech-recognition', MODELO_VOZ, { dtype: DTYPE, device: 'cpu' })
      return p as unknown as Transcriptor
    })().catch((err: unknown) => {
      cargando = undefined // el siguiente intento vuelve a probar (p. ej. sin red la primera vez)
      throw new ErrorModelo(err instanceof Error ? err.message : String(err))
    }))

  return {
    listo: () => ARCHIVOS_MODELO.every((a) => existsSync(join(dirModelos, MODELO_VOZ, a))),
    transcribir: (pcm, idioma) => {
      // Una transcripción a la vez: dos en paralelo solo se estorbarían en la CPU.
      const r = cola.then(async () => {
        const t = await cargar()
        const salida = await t(pcm, { ...(idioma ? { language: idioma } : {}), task: 'transcribe', chunk_length_s: 30, stride_length_s: 5 })
        return (Array.isArray(salida) ? salida.map((s) => s.text).join(' ') : salida.text).trim()
      })
      cola = r.catch(() => undefined)
      return r
    }
  }
}

/** Tope del audio comprimido que llega del celular (3 min en AAC de alta calidad ocupan ~3 MB). */
export const MAX_AUDIO_REMOTO_BYTES = 8 * 1024 * 1024

/**
 * Audio comprimido (la nota m4a del celular…) → PCM mono 16 kHz. Node no trae decodificador de audio, así que se lo pide a la
 * ventana principal, que lo decodifica con Web Audio igual que el dictado del escritorio (`grabadora.ts#decodificar`).
 */
export class DecodificadorPorVentana {
  private readonly pendientes = new Map<string, { ok(pcm: Float32Array): void; mal(e: Error): void; reloj: ReturnType<typeof setTimeout> }>()
  private siguiente = 0

  /** `enviar` manda la petición a la ventana; devuelve `false` si no hay ventana que la atienda. */
  constructor(
    private readonly enviar: (id: string, audio: Uint8Array) => boolean,
    private readonly esperaMs = 30_000
  ) {}

  decodificar(audio: Uint8Array): Promise<Float32Array> {
    const id = `d${++this.siguiente}`
    return new Promise<Float32Array>((ok, mal) => {
      const reloj = setTimeout(() => {
        this.pendientes.delete(id)
        mal(new Error('La ventana de Odesk Code no respondió a tiempo.'))
      }, this.esperaMs)
      this.pendientes.set(id, { ok, mal, reloj })
      if (!this.enviar(id, audio)) this.responder(id, null, 'La ventana de Odesk Code no está abierta.')
    })
  }

  /** Respuesta de la ventana: el PCM o el motivo del fallo. Un id desconocido (ya caducó) se ignora. */
  responder(id: unknown, pcm: unknown, error?: unknown): void {
    const p = typeof id === 'string' ? this.pendientes.get(id) : undefined
    if (!p) return
    this.pendientes.delete(id as string)
    clearTimeout(p.reloj)
    if (pcm instanceof Float32Array) p.ok(pcm)
    else p.mal(new Error(typeof error === 'string' && error ? error.slice(0, 300) : 'No se pudo leer el audio.'))
  }
}

/** Dictado: el audio se transcribe en este equipo. Nada sale a internet salvo la descarga única del modelo. */
export class ServicioVoz {
  constructor(
    private readonly motor: MotorVoz,
    /** Para el audio comprimido del celular (`transcribirAudio`). Sin él, solo se admite PCM. */
    private readonly decodificar?: (audio: Uint8Array) => Promise<Float32Array>
  ) {}

  /**
   * Dictado desde el celular: llega el archivo grabado (m4a…), se convierte a PCM en este equipo y se transcribe igual que el del
   * escritorio. Solo devuelve el texto: el celular lo deja en el campo para editarlo, sin enviarlo.
   */
  async transcribirAudio(audio: unknown, idioma?: unknown): Promise<ResultadoVoz> {
    if (!(audio instanceof Uint8Array) || !this.decodificar) return { ok: false, codigo: 'VOZ_FORMATO', mensaje: 'Formato de audio no admitido.' }
    if (audio.length === 0) return { ok: false, codigo: 'VOZ_VACIO', mensaje: 'La grabación está vacía.' }
    if (audio.length > MAX_AUDIO_REMOTO_BYTES) return { ok: false, codigo: 'VOZ_DURACION', mensaje: 'La grabación es demasiado larga.' }
    let pcm: Float32Array
    try {
      pcm = await this.decodificar(audio)
    } catch (err) {
      return { ok: false, codigo: 'VOZ_FORMATO', mensaje: `No se pudo leer el audio en el PC. ${err instanceof Error ? err.message : ''}`.trim() }
    }
    return this.transcribir(pcm, (pcm.length / MUESTREO_VOZ) * 1000, idioma)
  }

  estado(): EstadoVoz {
    return { ok: true, maxSegundos: LIMITES_GRABACION.maxMs / 1000, modeloListo: this.motor.listo() }
  }

  async transcribir(pcm: unknown, duracionMs: number, idioma?: unknown): Promise<ResultadoVoz> {
    const mal = (codigo: CodigoVoz, mensaje: string): ResultadoVoz => ({ ok: false, codigo, mensaje })
    if (!(pcm instanceof Float32Array)) return mal('VOZ_FORMATO', 'Formato de audio no admitido.')
    if (pcm.length === 0) return mal('VOZ_VACIO', 'La grabación está vacía.')
    if (pcm.length > MAX_MUESTRAS_VOZ || duracionMs > LIMITES_GRABACION.maxMs + 5_000) return mal('VOZ_DURACION', 'La grabación es demasiado larga.')
    if (pcm.length < (LIMITES_GRABACION.minMs / 1000) * MUESTREO_VOZ * 0.5) return mal('VOZ_VACIO', 'La grabación es demasiado corta.')
    // Silencio digital (micrófono apagado o sin señal): Whisper se inventa una palabra («y», «Gracias»).
    if (!pcm.some((m) => Math.abs(m) > 1e-4)) return mal('VOZ_VACIO', 'No se oyó nada: revisa que el micrófono esté encendido.')
    try {
      const codigo = esIdiomaVoz(idioma) ? idioma : IDIOMA_VOZ_POR_DEFECTO
      const texto = await this.motor.transcribir(pcm, IDIOMAS_VOZ[codigo].whisper)
      if (!texto) return mal('VOZ_VACIO', 'No se entendió nada en la grabación: habla más cerca del micrófono.')
      return { ok: true, texto }
    } catch (err) {
      if (err instanceof ErrorModelo) return mal('VOZ_MODELO', `No se pudo preparar el modelo de voz (la primera vez se descarga, ~130 MB; revisa la conexión). ${err.message}`)
      return mal('VOZ_ERROR', 'No se pudo transcribir el audio.')
    }
  }
}
