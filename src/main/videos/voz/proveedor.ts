import type { ConfigVoz, ProveedorVoz } from '@shared/videos'

/** Un motor de voz: escribe un WAV (cualquier muestreo) con el texto dicho. Los proveedores son intercambiables. */
export interface MotorVoz {
  readonly proveedor: ProveedorVoz
  /** ¿Puede sintetizar ya (clave puesta, binario descargado…)? Si no, por qué. */
  disponible(voz: string): Promise<{ ok: true } | { ok: false; motivo: string }>
  /** ¿Envía el texto a un servicio externo? (aviso de privacidad y aceptación previa). */
  readonly externo: boolean
  sintetizar(texto: string, voz: ConfigVoz, salidaWav: string, signal?: AbortSignal): Promise<void>
}

/** Duración de un WAV PCM leyendo su cabecera (`fmt ` y `data`). */
export function duracionWav(b: Buffer): number {
  if (b.length < 44 || b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') throw new Error('No es un WAV.')
  let i = 12
  let bytesPorSeg = 0
  while (i + 8 <= b.length) {
    const id = b.toString('ascii', i, i + 4)
    let tam = b.readUInt32LE(i + 4)
    if (id === 'fmt ') bytesPorSeg = b.readUInt32LE(i + 16)
    if (id === 'data') {
      // Algunos motores escriben 0xFFFFFFFF (tamaño desconocido): se usa lo que queda.
      if (tam === 0xffffffff || i + 8 + tam > b.length) tam = b.length - i - 8
      if (!bytesPorSeg) throw new Error('WAV sin formato.')
      return Math.round((tam / bytesPorSeg) * 1000)
    }
    i += 8 + tam + (tam % 2)
  }
  throw new Error('WAV sin datos.')
}

/** Texto para SSML: escapado y sin caracteres de control. */
export const escaparXml = (t: string): string =>
  t
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ')
    .replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!)

/** Velocidad 0,5–2 → porcentaje de `prosody rate` (+0 %, −20 %…). */
export const ritmoSsml = (v: number): string => {
  const p = Math.round((Math.min(2, Math.max(0.5, v)) - 1) * 100)
  return `${p >= 0 ? '+' : ''}${p}%`
}
