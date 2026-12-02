import { useSyncExternalStore } from 'react'
import type { ClaseSolicitud, DecisionHumana, EventoAgente, PreguntaUsuario } from '@shared/core/agente'

export interface Solicitud {
  solicitudId: string
  ejecucionId: string
  agente: string
  clase: ClaseSolicitud
  contenido: string
  detalle?: string
  destructivo?: boolean
  herramienta?: string
  puedeSiempre?: boolean // se puede ofrecer «Permitir siempre»
  preguntas?: PreguntaUsuario[] // clase `pregunta`: opciones que el modelo le plantea al usuario
  destino?: string // proyecto o celda que la originó (si se conoce)
  sudo?: boolean // pide la contraseña de administrador
  credenciales?: boolean // con `sudo`: la contraseña autoriza un acceso a credenciales/variables de entorno
  secretos?: boolean // el contenido trae posibles credenciales que irían al modelo
}

/**
 * Confirmaciones pendientes de TODAS las celdas y ventanas del renderer. Es global a propósito: un solo modal atiende
 * a varios asistentes a la vez y no se pierde nada al cambiar de pantalla.
 */
let solicitudes: Solicitud[] = []
const etiquetas = new Map<string, string>() // ejecucionId -> destino
const oyentes = new Set<() => void>()

function publicar(nuevas: Solicitud[]): void {
  solicitudes = nuevas
  for (const o of oyentes) o()
}

/**
 * Registra las solicitudes que llegan por el canal de eventos (también las de lo lanzado desde el celular) y quita las que se
 * respondieron en otro sitio. Devuelve la función para darse de baja.
 */
export function escucharSolicitudes(): () => void {
  const delCelular = new Set<string>() // ejecuciones lanzadas desde el celular: nadie más las limpia si ningún chat las muestra
  const quitarAvisos = window.api.core.onExterna((a) => {
    if (a.tipo === 'iniciada') {
      delCelular.add(a.ejecucionId)
      etiquetarEjecucion(a.ejecucionId, `${a.destino ?? 'general'} · desde el celular`)
    } else if (solicitudes.some((s) => s.solicitudId === a.solicitudId)) publicar(solicitudes.filter((s) => s.solicitudId !== a.solicitudId))
  })
  const quitarEventos = window.api.core.onEvento((e: EventoAgente) => {
    if (delCelular.has(e.ejecucionId) && ((e.tipo === 'fin' && !e.profundidad) || e.tipo === 'flujo_fin' || e.tipo === 'comando_salida')) {
      delCelular.delete(e.ejecucionId)
      return limpiarEjecucion(e.ejecucionId)
    }
    if (e.tipo !== 'solicitud_humana') return
    const destino = etiquetas.get(e.ejecucionId)
    publicar([
      ...solicitudes,
      {
        solicitudId: e.solicitudId, ejecucionId: e.ejecucionId, agente: e.agente, clase: e.clase, contenido: e.contenido,
        ...(e.detalle ? { detalle: e.detalle } : {}), ...(e.destructivo ? { destructivo: true } : {}), ...(e.herramienta ? { herramienta: e.herramienta } : {}), ...(e.puedeSiempre ? { puedeSiempre: true } : {}), ...(e.preguntas ? { preguntas: e.preguntas } : {}), ...(e.sudo ? { sudo: true } : {}), ...(e.credenciales ? { credenciales: true } : {}), ...(e.secretos ? { secretos: true } : {}),
        ...(destino ? { destino } : {})
      }
    ])
  })
  return () => {
    quitarEventos()
    quitarAvisos()
  }
}

/** Asocia una ejecución con su destino para mostrarlo en el modal («Backend», «Frontend»…). */
export function etiquetarEjecucion(ejecucionId: string, destino: string): void {
  etiquetas.set(ejecucionId, destino)
  if (solicitudes.some((s) => s.ejecucionId === ejecucionId && !s.destino)) publicar(solicitudes.map((s) => (s.ejecucionId === ejecucionId ? { ...s, destino } : s)))
}

/** La ejecución terminó o se canceló: ya no espera respuestas. */
export function limpiarEjecucion(ejecucionId: string): void {
  etiquetas.delete(ejecucionId)
  if (solicitudes.some((s) => s.ejecucionId === ejecucionId)) publicar(solicitudes.filter((s) => s.ejecucionId !== ejecucionId))
}

export function responderSolicitud(s: Solicitud, decision: DecisionHumana): void {
  publicar(solicitudes.filter((x) => x.solicitudId !== s.solicitudId))
  void window.api.core.responder(s.solicitudId, decision)
}

export function useSolicitudes(): Solicitud[] {
  return useSyncExternalStore(
    (cb) => {
      oyentes.add(cb)
      return () => oyentes.delete(cb)
    },
    () => solicitudes,
    () => solicitudes
  )
}
