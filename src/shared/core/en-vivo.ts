import type { EventoAgente } from './agente'
import type { EstadoTurno } from './sesion'

/**
 * Ejecuciones del Asistente en vivo, vengan de donde vengan (cualquier chat del escritorio o el celular). Main las sigue por el
 * bus del Asistente (`main/core/en-vivo.ts` → `MonitorEnVivo`) y las difunde a todas las ventanas; la sección «Conversaciones»
 * del Asistente (`components/ConversacionesAsistente.tsx`) las pinta junto al historial de cada proyecto.
 */

export type OrigenEnVivo = 'escritorio' | 'celular'

export interface ResumenEnVivo {
  ejecucionId: string
  /** Conversación a la que pertenece (llega con el anuncio `iniciada`, un poco después del primer evento). */
  sesionId?: string
  proyectoId?: string
  origen: OrigenEnVivo
  prompt: string
  modo?: 'chat' | 'flujo' | 'grupo'
  lateral?: boolean
  /** Agente raíz: su `fin` cierra la ejecución (el de un subagente no). */
  raiz?: string
  inicio: number
  /** Último evento recibido (ms). */
  ultimo: number
  estado: EstadoTurno
  fin?: number
  /** Solicitudes (`solicitud_humana`) ya respondidas, aquí o en el celular: las demás siguen esperando. */
  resueltas?: string[]
}

export interface EjecucionEnVivo extends ResumenEnVivo {
  eventos: EventoAgente[]
}

/** `seq` crece con cada aviso: la interfaz descarta lo que ya venía en la instantánea. */
export type AvisoEnVivo = { seq: number } & (
  | { tipo: 'ejecucion'; ejecucion: ResumenEnVivo }
  | { tipo: 'evento'; evento: EventoAgente }
  | { tipo: 'olvidada'; ejecucionId: string }
)

export interface InstantaneaEnVivo {
  seq: number
  ejecuciones: EjecucionEnVivo[]
}

/** Eventos que se guardan como mucho por ejecución (se pierden los más viejos, nunca el `inicio`). */
export const MAX_EVENTOS_EN_VIVO = 3000

/**
 * Añade un evento a la lista (la muta). Los trozos de texto seguidos del mismo agente se juntan en uno: una respuesta larga son
 * miles de `texto_delta` y no hace falta guardarlos sueltos.
 */
export function agregarEventoEnVivo(eventos: EventoAgente[], e: EventoAgente, max = MAX_EVENTOS_EN_VIVO): void {
  const ultimo = eventos[eventos.length - 1]
  if (e.tipo === 'texto_delta' && ultimo?.tipo === 'texto_delta' && ultimo.agente === e.agente && ultimo.profundidad === e.profundidad && ultimo.padre === e.padre) {
    eventos[eventos.length - 1] = { ...ultimo, texto: ultimo.texto + e.texto }
    return
  }
  eventos.push(e)
  if (eventos.length > max) eventos.splice(eventos[0]?.tipo === 'inicio' ? 1 : 0, eventos.length - max)
}
