import type { EventoAgente } from '@shared/core/agente'
import type { AvisoExterno } from '@shared/remoto'
import type { AvisoBus } from './bus'

/** Eventos que se guardan como mucho de una ejecución del celular que aún no se anunció. */
const MAX_PREVIOS = 500
/** Una ejecución anunciada se olvida a las 6 h (solo sirve para reenviar sus eventos sin esperar). */
const VIDA_ANUNCIADA_MS = 6 * 3600_000
/** Eventos sin anuncio más viejos que esto se descartan (la ejecución no llegó a anunciarse). */
const VIDA_PREVIOS_MS = 5 * 60_000

export type SalidaEspejo = { canal: 'evento'; datos: EventoAgente } | { canal: 'aviso'; datos: AvisoExterno }

/**
 * Lleva a la interfaz del escritorio lo que se lanza desde el celular, para verlo en vivo como si se hubiera escrito en el PC.
 * Solo reenvía lo marcado con `origen: 'celular'`: lo lanzado en la interfaz ya le llega por IPC (duplicarlo pintaría dos
 * veces cada evento). Los eventos que llegan antes del anuncio (`iniciada` sale cuando `ejecutar` devuelve el id) se guardan y
 * se envían justo después del anuncio, en orden. `resuelta` se reenvía siempre: el modal del PC debe cerrar una solicitud que se
 * respondió desde el celular.
 */
export class EspejoCelular {
  private readonly anunciadas = new Map<string, number>()
  private readonly previos = new Map<string, { desde: number; eventos: EventoAgente[] }>()

  constructor(
    private readonly enviar: (s: SalidaEspejo) => void,
    private readonly ahora: () => number = Date.now
  ) {}

  alBus(a: AvisoBus): void {
    if (a.tipo === 'resuelta') return this.enviar({ canal: 'aviso', datos: { tipo: 'resuelta', solicitudId: a.solicitudId } })
    if (a.origen !== 'celular') return
    this.podar()
    if (a.tipo === 'iniciada') {
      this.anunciadas.set(a.ejecucionId, this.ahora())
      this.enviar({
        canal: 'aviso',
        datos: {
          tipo: 'iniciada', ejecucionId: a.ejecucionId, sesionId: a.sesionId, prompt: a.prompt, modo: a.modo ?? 'chat',
          ...(a.proyectoId ? { proyectoId: a.proyectoId } : {}), ...(a.destino ? { destino: a.destino } : {}),
          ...(a.autonomia ? { autonomia: a.autonomia } : {}), ...(a.lateral ? { lateral: true } : {}),
          ...(a.adjuntos?.length ? { adjuntos: a.adjuntos } : {})
        }
      })
      const guardados = this.previos.get(a.ejecucionId)?.eventos ?? []
      this.previos.delete(a.ejecucionId)
      for (const e of guardados) this.enviar({ canal: 'evento', datos: e })
      return
    }
    const id = a.evento.ejecucionId
    if (this.anunciadas.has(id)) return this.enviar({ canal: 'evento', datos: a.evento })
    const p = this.previos.get(id) ?? { desde: this.ahora(), eventos: [] }
    if (p.eventos.length < MAX_PREVIOS) p.eventos.push(a.evento)
    this.previos.set(id, p)
  }

  private podar(): void {
    const t = this.ahora()
    for (const [id, desde] of this.anunciadas) if (t - desde > VIDA_ANUNCIADA_MS) this.anunciadas.delete(id)
    for (const [id, p] of this.previos) if (t - p.desde > VIDA_PREVIOS_MS) this.previos.delete(id)
  }
}
