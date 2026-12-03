import type { EventoAgente } from '@shared/core/agente'
import { agregarEventoEnVivo, type AvisoEnVivo, type EjecucionEnVivo, type InstantaneaEnVivo, type OrigenEnVivo, type ResumenEnVivo } from '@shared/core/en-vivo'
import type { EstadoTurno } from '@shared/core/sesion'
import type { AvisoBus } from '../remoto/bus'

/** Una ejecución terminada se sigue mostrando un rato (hasta que su conversación guarde el turno) y luego se olvida. */
const RETENER_TERMINADA_MS = 3 * 60_000
/** Sin eventos en este tiempo se da por muerta (el CLI ya habría saltado su vigía de bloqueo mucho antes). */
const MAX_SILENCIO_MS = 3 * 3600_000
/** Resultado de una herramienta que se guarda/difunde como mucho (lecturas de archivos enteros). */
const MAX_RESULTADO = 20_000

/**
 * Sigue en el proceso principal todas las ejecuciones del Asistente (las de cualquier chat del escritorio y las del celular) a
 * partir del bus, para que la sección «Conversaciones» las vea en vivo desde cualquier ventana. Guarda los eventos de cada una
 * (aligerados) para que quien abra la vista a mitad de la tarea vea también lo anterior. Nunca lanza.
 */
export class MonitorEnVivo {
  private readonly vivas = new Map<string, EjecucionEnVivo & { flujo?: boolean }>()
  private seq = 0

  constructor(
    private readonly enviar: (a: AvisoEnVivo) => void,
    private readonly ahora: () => number = Date.now
  ) {}

  instantanea(): InstantaneaEnVivo {
    this.podar()
    return { seq: this.seq, ejecuciones: [...this.vivas.values()].map(({ flujo: _f, ...v }) => ({ ...v, eventos: [...v.eventos] })) }
  }

  alBus(a: AvisoBus): void {
    this.podar()
    if (a.tipo === 'resuelta') {
      for (const v of this.vivas.values()) {
        if (!v.eventos.some((e) => e.tipo === 'solicitud_humana' && e.solicitudId === a.solicitudId) || v.resueltas?.includes(a.solicitudId)) continue
        v.resueltas = [...(v.resueltas ?? []), a.solicitudId]
        this.anunciar(v)
      }
      return
    }
    if (a.tipo === 'iniciada') {
      const v = this.asegurar(a.ejecucionId, a.origen, a.proyectoId)
      if (a.sesionId) v.sesionId = a.sesionId
      if (a.prompt) v.prompt = a.prompt
      v.origen = a.origen
      if (a.modo) v.modo = a.modo
      if (a.modo === 'flujo') v.flujo = true
      if (a.lateral) v.lateral = true
      return this.anunciar(v)
    }
    const e = aligerar(a.evento)
    const nueva = !this.vivas.has(e.ejecucionId)
    const v = this.asegurar(e.ejecucionId, a.origen ?? 'escritorio', a.proyectoId)
    if (!v.proyectoId && a.proyectoId) v.proyectoId = a.proyectoId
    if (e.tipo === 'inicio' && !e.profundidad) {
      v.raiz ??= e.agente
      if (!v.prompt) v.prompt = e.prompt
    }
    if (e.tipo === 'flujo_nodo') v.flujo = true
    v.ultimo = this.ahora()
    agregarEventoEnVivo(v.eventos, e)
    if (nueva) this.anunciar(v)
    this.emitir({ tipo: 'evento', evento: e })
    const final = v.estado === 'en_curso' ? estadoFinal(v, e) : undefined
    if (final) {
      v.estado = final
      v.fin = this.ahora()
      this.anunciar(v)
    }
  }

  private asegurar(ejecucionId: string, origen: OrigenEnVivo, proyectoId?: string): EjecucionEnVivo & { flujo?: boolean } {
    let v = this.vivas.get(ejecucionId)
    if (!v) {
      const t = this.ahora()
      v = { ejecucionId, origen, prompt: '', inicio: t, ultimo: t, estado: 'en_curso', eventos: [], ...(proyectoId ? { proyectoId } : {}) }
      this.vivas.set(ejecucionId, v)
    }
    return v
  }

  private anunciar(v: EjecucionEnVivo & { flujo?: boolean }): void {
    const { eventos: _e, flujo: _f, ...resumen } = v
    this.emitir({ tipo: 'ejecucion', ejecucion: resumen satisfies ResumenEnVivo })
  }

  private emitir(a: DistributiveOmit<AvisoEnVivo, 'seq'>): void {
    try {
      this.enviar({ ...a, seq: ++this.seq } as AvisoEnVivo)
    } catch {
      // una ventana cerrándose no debe frenar al Asistente
    }
  }

  private podar(): void {
    const t = this.ahora()
    for (const [id, v] of this.vivas) {
      const vencida = v.estado !== 'en_curso' ? t - (v.fin ?? v.ultimo) > RETENER_TERMINADA_MS : t - v.ultimo > MAX_SILENCIO_MS
      if (!vencida) continue
      this.vivas.delete(id)
      this.emitir({ tipo: 'olvidada', ejecucionId: id })
    }
  }
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

/** ¿Este evento cierra la ejecución? Igual que el chat: el `fin` del agente raíz (no en un flujo), el fin del flujo o un comando `/`. */
function estadoFinal(v: EjecucionEnVivo & { flujo?: boolean }, e: EventoAgente): EstadoTurno | undefined {
  if (e.tipo === 'flujo_fin') return e.estado
  if (e.tipo === 'comando_salida') return e.ok ? 'completado' : 'fallido'
  if (e.tipo === 'fin' && !e.profundidad && !v.flujo && (!v.raiz || e.agente === v.raiz)) return e.resultado.estado
  return undefined
}

/** Quita lo pesado que la vista no necesita: la conversación entera del `fin`, imágenes y resultados enormes. */
function aligerar(e: EventoAgente): EventoAgente {
  if (e.tipo === 'fin') return { ...e, resultado: { ...e.resultado, mensajes: [] } }
  if (e.tipo === 'herramienta_fin') {
    const { imagen: _i, ...resultado } = e.resultado
    const texto = resultado.texto.length > MAX_RESULTADO ? `${resultado.texto.slice(0, MAX_RESULTADO)}\n…(recortado)` : resultado.texto
    return { ...e, resultado: { ...resultado, texto } }
  }
  return e
}
