import type { Adjunto } from '@shared/core/adjuntos'
import type { EventoAgente } from '@shared/core/agente'

export type OrigenEjecucion = 'escritorio' | 'celular'

export type AvisoBus =
  /** `origen` solo lo pone quien lanza desde el celular: la interfaz ya recibe por IPC los eventos de lo que lanzó ella. */
  | { tipo: 'evento'; evento: EventoAgente; proyectoId?: string; origen?: OrigenEjecucion }
  | {
      tipo: 'iniciada'
      ejecucionId: string
      sesionId: string
      proyectoId?: string
      prompt: string
      origen: OrigenEjecucion
      modo?: 'chat' | 'flujo' | 'grupo'
      destino?: string
      autonomia?: 'preguntar' | 'ediciones' | 'autonomo'
      lateral?: boolean
      /** Archivos que se mandaron con el mensaje (para pintarlos en su burbuja). */
      adjuntos?: Adjunto[]
    }
  /** Una solicitud de aprobación se respondió (desde la interfaz o desde un celular). */
  | { tipo: 'resuelta'; solicitudId: string }

type Oyente = (a: AvisoBus) => void

/**
 * Bus de eventos del Asistente en el proceso principal. La interfaz recibe sus eventos por IPC solo en la ventana que lanzó la
 * ejecución; aquí los ve además quien se suscriba (el control remoto), venga la ejecución de donde venga. Nunca lanza: un oyente
 * que falla no afecta al Asistente.
 */
class BusAsistente {
  private readonly oyentes = new Set<Oyente>()

  oir(fn: Oyente): () => void {
    this.oyentes.add(fn)
    return () => void this.oyentes.delete(fn)
  }

  emitir(a: AvisoBus): void {
    for (const fn of this.oyentes) {
      try {
        fn(a)
      } catch {
        // un oyente roto no frena al resto
      }
    }
  }
}

export const busAsistente = new BusAsistente()
