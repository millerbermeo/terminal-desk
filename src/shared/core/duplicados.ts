import type { SolicitudAgente } from './agente'

/**
 * Mismo mensaje enviado dos veces seguidas por error: doble clic en un botón de acción de la respuesta (```acciones), doble toque
 * en el celular (el botón sigue activo hasta que el PC confirma por el relevo), Intro repetido… El segundo envío entraba en la
 * cola de la conversación (`Nucleo.turnosSesion`) y se ejecutaba justo al terminar el primero: la acción se hacía dos veces
 * (medido en transcripciones reales: dos ejecuciones con 103 ms de diferencia). `Nucleo.ejecutar` lo rechaza con este código y la
 * interfaz (escritorio y celular) lo descarta en silencio: ya está en marcha el primero. Solo mientras el primero sigue en marcha
 * (al terminar se suelta: pedir lo mismo tras la respuesta es legítimo) y como mucho `VENTANA_DUPLICADO_MS`.
 */
export const MENSAJE_DUPLICADO = 'MENSAJE_DUPLICADO'
export const TEXTO_DUPLICADO = `${MENSAJE_DUPLICADO}: ese mismo mensaje se acaba de enviar a esta conversación y ya está en marcha.`

/** Tiempo en el que el mismo mensaje a la misma conversación se toma por repetido. Más allá, se respeta (volver a pedirlo es válido). */
export const VENTANA_DUPLICADO_MS = 5000

/** ¿El error (o su mensaje, tal como llega por IPC o por el relevo) es el de un envío repetido? */
export function esEnvioDuplicado(err: unknown): boolean {
  const m = typeof err === 'string' ? err : err instanceof Error ? err.message : ''
  return m.includes(MENSAJE_DUPLICADO)
}

/** Qué hace iguales dos envíos: la conversación (o, si es nueva, su destino), el modo, el texto y los adjuntos. */
export function claveEnvio(s: Pick<SolicitudAgente, 'prompt' | 'sesionId' | 'proyectoId' | 'grupoId' | 'agenteId' | 'modo' | 'adjuntos'>): string {
  const donde = s.sesionId ? `s:${s.sesionId}` : `n:${s.proyectoId ?? ''}:${s.grupoId ?? ''}:${s.agenteId ?? ''}`
  return [donde, s.modo ?? 'chat', s.prompt.trim(), (s.adjuntos ?? []).join(',')].join('\u0000')
}

/** Recuerda los envíos recientes. `tomar` es síncrono: dos llamadas casi a la vez no pueden pasar las dos. */
export class GuardiaDuplicados {
  private readonly vistos = new Map<string, number>()

  constructor(
    private readonly ventanaMs = VENTANA_DUPLICADO_MS,
    private readonly ahora: () => number = Date.now
  ) {}

  /** Anota el envío; devuelve false si es repetido (mismo envío hace menos de la ventana). */
  tomar(clave: string): boolean {
    const t = this.ahora()
    for (const [k, v] of this.vistos) if (t - v >= this.ventanaMs) this.vistos.delete(k)
    if (this.vistos.has(clave)) return false
    this.vistos.set(clave, t)
    return true
  }

  /** El envío no llegó a lanzarse (falló una validación): que un reintento no cuente como repetido. */
  soltar(clave: string): void {
    this.vistos.delete(clave)
  }
}
