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
  escritura?: boolean // con `credenciales`: autoriza escribir en una carpeta protegida
  proyectoAjeno?: string // modificar un proyecto de otro grupo
  secretos?: boolean // el contenido trae posibles credenciales que irían al modelo
  sinRecordar?: boolean // se pregunta cada vez: sin «No volver a preguntar»
}

/**
 * Nota al pie del modal de contraseña: cuánto vale lo que se autoriza. Leer credenciales queda autorizado para el resto de la
 * conversación (`Nucleo.credencialesAutorizadas`, solo en memoria); escribir en algo protegido y `sudo`, solo esa vez.
 */
export function notaContrasena(s: Pick<Solicitud, 'credenciales' | 'escritura' | 'proyectoAjeno'>): string {
  if (s.proyectoAjeno) return 'La contraseña solo confirma que eres tú: no se guarda ni se envía a la IA. Vale para ese proyecto hasta que el asistente termine esta respuesta.'
  if (s.escritura) return 'La contraseña solo confirma que eres tú: no se guarda ni se envía a la IA. Vale solo para este cambio.'
  if (s.credenciales) return 'La contraseña solo confirma que eres tú: no se guarda ni se envía a la IA. Vale para el resto de esta conversación, hasta que cierres Odesk.'
  return 'La contraseña se usa solo para este comando: no se guarda ni se envía a la IA.'
}

/**
 * Confirmaciones pendientes de TODAS las celdas y ventanas del renderer. Es global a propósito: un solo modal atiende
 * a varios asistentes a la vez y no se pierde nada al cambiar de pantalla.
 */
let solicitudes: Solicitud[] = []
const etiquetas = new Map<string, string>() // ejecucionId -> destino
const oyentes = new Set<() => void>()
const respondidas = new Set<string>() // ya contestadas aquí: el monitor de main puede listarlas un momento más y no deben volver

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
    if (e.tipo === 'solicitud_humana') void sembrarSolicitud(e)
  })
  return () => {
    quitarEventos()
    quitarAvisos()
  }
}

/**
 * Añade una solicitud a partir de su evento si aún no está (la sección «Conversaciones» la recupera también de lo que guarda
 * main, para poder responder lo que pidió una ejecución antes de abrir esta ventana). Devuelve si la añadió.
 */
export function sembrarSolicitud(e: Extract<EventoAgente, { tipo: 'solicitud_humana' }>): boolean {
  if (respondidas.has(e.solicitudId) || solicitudes.some((s) => s.solicitudId === e.solicitudId)) return false
  const destino = etiquetas.get(e.ejecucionId)
  publicar([
    ...solicitudes,
    {
      solicitudId: e.solicitudId, ejecucionId: e.ejecucionId, agente: e.agente, clase: e.clase, contenido: e.contenido,
      ...(e.detalle ? { detalle: e.detalle } : {}), ...(e.destructivo ? { destructivo: true } : {}), ...(e.herramienta ? { herramienta: e.herramienta } : {}), ...(e.puedeSiempre ? { puedeSiempre: true } : {}), ...(e.preguntas ? { preguntas: e.preguntas } : {}), ...(e.sudo ? { sudo: true } : {}), ...(e.credenciales ? { credenciales: true } : {}), ...(e.escritura ? { escritura: true } : {}), ...(e.proyectoAjeno ? { proyectoAjeno: e.proyectoAjeno } : {}), ...(e.secretos ? { secretos: true } : {}), ...(e.sinRecordar ? { sinRecordar: true } : {}),
      ...(destino ? { destino } : {})
    }
  ])
  return true
}

/** Quita una solicitud que ya se respondió en otro sitio. */
export function quitarSolicitud(solicitudId: string): void {
  if (solicitudes.some((s) => s.solicitudId === solicitudId)) publicar(solicitudes.filter((s) => s.solicitudId !== solicitudId))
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
  respondidas.add(s.solicitudId)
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
