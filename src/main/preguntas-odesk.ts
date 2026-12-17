import { randomUUID } from 'node:crypto'
import type { CambioPregunta, PreguntaOdesk } from '@shared/remoto'

/** Sin ventana en el escritorio, cuánto se espera a que conteste un celular antes de negar (lo mismo que espera un cliente MCP). */
export const ESPERA_SIN_VENTANA_MS = 10 * 60_000

export interface DepsPreguntas {
  /**
   * Muestra el diálogo nativo y devuelve el botón elegido; `undefined` si no hay ventana donde mostrarlo. Al abortarse `signal` el
   * diálogo debe cerrarse: la respuesta ya llegó del celular.
   */
  mostrar(p: PreguntaOdesk, signal: AbortSignal): Promise<number | undefined>
  /** Alguien puede contestar fuera de esta ventana (control remoto activo con algún celular vinculado). */
  hayRemoto(): boolean
  esperaSinVentanaMs?: number
  ahora?(): number
}

interface Viva {
  p: PreguntaOdesk
  resolver: (boton: number) => void
  ctrl: AbortController
  t?: ReturnType<typeof setTimeout>
}

/**
 * Confirmaciones de Odesk: cada una se muestra en un diálogo nativo (de una en una, en orden) y a la vez queda pendiente para los
 * celulares (`pendientes`, `alCambio`). La primera respuesta gana: contestar desde el celular cierra el diálogo del PC, y una
 * pregunta que aún esperaba turno ya no se muestra. Sin ventana y sin celulares, se niega al momento (el botón 0), como antes.
 */
export class PreguntasOdesk {
  private readonly vivas = new Map<string, Viva>()
  private readonly oyentes = new Set<(c: CambioPregunta) => void>()
  private cola: Promise<void> = Promise.resolve()

  constructor(private readonly d: DepsPreguntas) {}

  preguntar(o: { mensaje: string; detalle: string; botones: string[] }): Promise<number> {
    const p: PreguntaOdesk = { id: randomUUID(), mensaje: o.mensaje, detalle: o.detalle, botones: [...o.botones], creada: this.d.ahora?.() ?? Date.now() }
    const respuesta = new Promise<number>((resolver) => this.vivas.set(p.id, { p, resolver, ctrl: new AbortController() }))
    this.emitir({ accion: 'nueva', pregunta: p })
    this.cola = this.cola.then(() => this.turno(p.id))
    return respuesta
  }

  private async turno(id: string): Promise<void> {
    const v = this.vivas.get(id)
    if (!v) return // ya se contestó desde el celular
    let boton: number | undefined
    try {
      boton = await this.d.mostrar(v.p, v.ctrl.signal)
    } catch {
      boton = 0
    }
    if (!this.vivas.has(id)) return
    if (boton !== undefined) return void this.terminar(id, boton)
    if (!this.d.hayRemoto()) return void this.terminar(id, 0)
    v.t = setTimeout(() => this.terminar(id, 0), this.d.esperaSinVentanaMs ?? ESPERA_SIN_VENTANA_MS)
    v.t.unref?.()
  }

  /** Respuesta que llega de fuera del diálogo (un celular). `false` si ya no esperaba o el botón no existe. */
  responder(id: string, boton: number): boolean {
    const v = this.vivas.get(id)
    if (!v || !Number.isInteger(boton) || boton < 0 || boton >= v.p.botones.length) return false
    return this.terminar(id, boton)
  }

  pendientes(): PreguntaOdesk[] {
    return [...this.vivas.values()].map((v) => v.p).sort((a, b) => a.creada - b.creada)
  }

  alCambio(fn: (c: CambioPregunta) => void): () => void {
    this.oyentes.add(fn)
    return () => void this.oyentes.delete(fn)
  }

  private terminar(id: string, boton: number): boolean {
    const v = this.vivas.get(id)
    if (!v) return false
    this.vivas.delete(id)
    if (v.t) clearTimeout(v.t)
    v.ctrl.abort() // cierra el diálogo nativo si sigue abierto
    v.resolver(boton)
    this.emitir({ accion: 'resuelta', id })
    return true
  }

  private emitir(c: CambioPregunta): void {
    for (const fn of this.oyentes) {
      try {
        fn(c)
      } catch {
        // un oyente que falla no corta a los demás
      }
    }
  }
}
