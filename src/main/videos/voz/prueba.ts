import type { ConfigVoz, EstadoVoz, ProveedorVoz } from '@shared/videos'
import { ffmpeg } from '../ffmpeg'
import type { MotorVoz } from './proveedor'

/**
 * SOLO PARA PRUEBAS (`ODESK_VOZ_PRUEBA=1`, lo usa `scripts/e2e/videos.mjs`): sustituye a piper por una «voz» sintética hecha con ffmpeg
 * (ruido rosa en la banda de la voz, modulado a ~4 sílabas por segundo) de ~14 caracteres por segundo. Sirve para probar de punta a
 * punta el montaje, los tiempos y la sonoridad sin red, sin claves y sin ejecutar binarios descargados. Nunca se activa sola.
 * Sustituye también a Kokoro (la voz de los videos nuevos), para que las pruebas no necesiten el servicio.
 */
export class VozPrueba implements MotorVoz {
  readonly externo = false

  constructor(readonly proveedor: ProveedorVoz = 'piper') {}

  async estado(): Promise<EstadoVoz['kokoro']> {
    return { url: 'voz de pruebas (ODESK_VOZ_PRUEBA=1)', responde: true, externo: false, clave: false }
  }

  binarioListo(): boolean {
    return true
  }

  vocesListas(): string[] {
    return ['prueba']
  }

  async disponible(): Promise<{ ok: true }> {
    return { ok: true }
  }

  async sintetizar(texto: string, voz: ConfigVoz, salidaWav: string, signal?: AbortSignal): Promise<void> {
    const s = Math.max(0.6, texto.trim().length / 14 / voz.velocidad)
    await ffmpeg(
      [
        '-hide_banner', '-nostdin', '-y',
        '-f', 'lavfi', '-i', `anoisesrc=d=${s.toFixed(3)}:c=pink:r=22050:a=0.6`,
        '-af', `bandpass=f=900:width_type=o:w=2.5,volume='0.25+0.75*abs(sin(2*PI*2*t))':eval=frame,adelay=150,apad=pad_dur=0.2`,
        '-ac', '1', '-c:a', 'pcm_s16le', salidaWav
      ],
      signal ? { signal } : {}
    )
  }
}
