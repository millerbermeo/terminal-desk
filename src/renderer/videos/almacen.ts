import { useSyncExternalStore } from 'react'
import { esTrabajoActivo, type AjustesVideos, type EventoVideos, type Grabacion, type ResumenVideo, type Trabajo } from '@shared/videos'

/**
 * Estado del módulo Videos en la interfaz: la lista de videos, los trabajos de montaje (cola, en curso y recientes), la grabación en
 * marcha y los ajustes. Vive fuera de la pantalla (como el de Compilaciones) para que la barra lateral muestre el progreso del montaje
 * y la grabación aunque la sección esté cerrada.
 */
export interface EstadoVideos {
  videos: ResumenVideo[]
  trabajos: Trabajo[]
  grabacion: Grabacion | null
  ajustes?: AjustesVideos
  cargado: boolean
  error?: string
}

let estado: EstadoVideos = { videos: [], trabajos: [], grabacion: null, cargado: false }
const oyentes = new Set<() => void>()
let iniciado = false

const avisar = (): void => oyentes.forEach((f) => f())

export function aplicarEventoVideos(previo: EstadoVideos, e: EventoVideos): EstadoVideos {
  switch (e.tipo) {
    case 'video': {
      const lista = previo.videos.filter((v) => v.id !== e.video.id)
      lista.push(e.video)
      return { ...previo, videos: lista.sort((a, b) => b.actualizado - a.actualizado) }
    }
    case 'quitado':
      return { ...previo, videos: previo.videos.filter((v) => v.id !== e.id) }
    case 'trabajo': {
      const lista = previo.trabajos.filter((t) => t.id !== e.trabajo.id)
      lista.unshift(e.trabajo)
      return { ...previo, trabajos: lista.sort((a, b) => b.creado - a.creado).slice(0, 50) }
    }
    case 'grabacion':
      return { ...previo, grabacion: e.grabacion }
    case 'ajustes':
      return { ...previo, ajustes: e.ajustes }
  }
}

/** Carga inicial y suscripción a los eventos de main. Se llama una vez desde `App`. */
export function iniciarAlmacenVideos(): () => void {
  if (iniciado) return () => undefined
  iniciado = true
  const quitar = window.api.videos.onEvento((e) => {
    estado = aplicarEventoVideos(estado, e)
    avisar()
  })
  void recargarVideos()
  return () => {
    quitar()
    iniciado = false
  }
}

export async function recargarVideos(): Promise<void> {
  try {
    const [videos, trabajos, grabacion, ajustes] = await Promise.all([
      window.api.videos.operar('listar', {}),
      window.api.videos.operar('estado', {}),
      window.api.videos.operar('grabacion', {}),
      window.api.videos.operar('ajustes', {})
    ])
    estado = { videos: [...videos].sort((a, b) => b.actualizado - a.actualizado), trabajos, grabacion, ajustes, cargado: true }
  } catch (err) {
    estado = { ...estado, cargado: true, error: mensajeError(err) }
  }
  avisar()
}

const suscribir = (f: () => void): (() => void) => {
  oyentes.add(f)
  return () => oyentes.delete(f)
}

export function useVideos(): EstadoVideos {
  return useSyncExternalStore(suscribir, () => estado)
}

/** Para el indicador de la barra lateral. */
export function resumenVideosActivos(s: Pick<EstadoVideos, 'trabajos' | 'grabacion'>): { activos: number; progreso?: number; titulo?: string; grabando: boolean } {
  const activos = s.trabajos.filter(esTrabajoActivo)
  const enMarcha = activos.find((t) => t.estado === 'en-curso')
  return {
    activos: activos.length,
    grabando: !!s.grabacion,
    ...(enMarcha ? { progreso: enMarcha.progreso, titulo: enMarcha.titulo } : {})
  }
}

/** El mensaje de un error del IPC sin el prefijo de Electron. */
export const mensajeError = (err: unknown): string =>
  (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

/** Para las pruebas. */
export function _estadoVideos(): EstadoVideos {
  return estado
}
