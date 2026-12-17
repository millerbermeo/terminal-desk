import { useEffect, useState } from 'react'
import type { EstadoVideo } from '@shared/videos'
import { confirmar } from '../confirmar'
import { _estadoVideos } from './almacen'

export { fechaCorta } from '../compilaciones/util'

export const NOMBRE_ESTADO_VIDEO: Record<EstadoVideo, string> = {
  vacio: 'Sin clips',
  'con-clips': 'Con clips',
  listo: 'Listo para montar',
  generando: 'Montando',
  exportado: 'Exportado',
  error: 'Error'
}

export const claseEstadoVideo = (e: EstadoVideo): string =>
  e === 'exportado' ? 'ok' : e === 'error' ? 'error' : e === 'generando' ? 'vivo' : e === 'listo' ? 'listo' : 'tenue'

/** Segundos con un decimal («12,4 s»). */
export const segundos = (ms: number): string => `${(ms / 1000).toLocaleString('es', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`

/** Una URL `blob:` para unos bytes que llegan por IPC; se libera al desmontar o al cambiar. */
export function useUrlBlob(datos: Uint8Array | null | undefined, tipo: string): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!datos) {
      setUrl(null)
      return
    }
    const u = URL.createObjectURL(new Blob([new Uint8Array(datos)], { type: tipo }))
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [datos, tipo])
  return url
}

/** Reproduce unos bytes de audio (la prueba de voz). Devuelve una función para pararlo. */
export function reproducir(datos: Uint8Array, tipo = 'audio/wav'): () => void {
  const u = URL.createObjectURL(new Blob([new Uint8Array(datos)], { type: tipo }))
  const a = new Audio(u)
  const soltar = (): void => URL.revokeObjectURL(u)
  a.onended = soltar
  a.onerror = soltar
  void a.play().catch(soltar)
  return () => {
    a.pause()
    soltar()
  }
}

/** Aviso de privacidad de las voces que envían el texto fuera del equipo. Lo comparten el primer uso (escuchar, exportar) y Ajustes. */
export const TEXTO_PRIVACIDAD_VOZ =
  'La voz en línea (Azure Speech, de Microsoft), o Kokoro si su servicio está en otra máquina, recibe el TEXTO de la narración para sintetizarlo. No se envían el video, los clips ni nada más.\n\n' +
  'Las credenciales de prueba nunca llegan ahí: el guion las rechaza antes de guardarse.\n\n' +
  'Si prefieres no enviar nada, usa Kokoro en este mismo equipo o una voz «sin conexión» (piper).'

/**
 * Antes de usar por primera vez una voz que envía el texto fuera del equipo (Azure; Kokoro solo si `KOKORO_URL` es de otra máquina),
 * pide permiso. Devuelve `false` si la persona no acepta. Las voces de este equipo no preguntan.
 */
export async function asegurarConsentimientoVoz(proveedor: string): Promise<boolean> {
  if (proveedor === 'kokoro') {
    if (!(await window.api.videos.operar('voces', {})).estado.kokoro.externo) return true
  } else if (proveedor !== 'azure') return true
  const a = _estadoVideos().ajustes ?? (await window.api.videos.operar('ajustes', {}))
  if (a.envioExternoAceptado) return true
  const ok = await confirmar({ titulo: 'Enviar el texto de la narración a un servicio externo', texto: TEXTO_PRIVACIDAD_VOZ, etiqueta: 'Aceptar y continuar', cancelar: 'No enviar', tono: 'aviso' })
  if (ok) await window.api.videos.operar('aceptarEnvioExterno', { aceptar: true })
  return ok
}
