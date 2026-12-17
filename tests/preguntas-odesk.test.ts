import { describe, expect, it } from 'vitest'
import type { CambioPregunta, PreguntaOdesk } from '../src/shared/remoto'
import { PreguntasOdesk } from '../src/main/preguntas-odesk'

const esperar = (ms = 5) => new Promise((r) => setTimeout(r, ms))
const pregunta = (detalle = 'Cerrar la terminal') => ({ mensaje: 'Un asistente quiere hacer esto en Odesk:', detalle, botones: ['Rechazar', 'Permitir'] })

/** Diálogo nativo falso: queda abierto hasta que la prueba lo contesta o se cierra por la señal. */
function dialogo() {
  const abiertos: { p: PreguntaOdesk; contestar: (n: number) => void; cerrado: () => boolean }[] = []
  const mostrar = (p: PreguntaOdesk, signal: AbortSignal) =>
    new Promise<number | undefined>((r) => {
      let cerrado = false
      signal.addEventListener('abort', () => ((cerrado = true), r(0)))
      abiertos.push({ p, contestar: r, cerrado: () => cerrado })
    })
  return { abiertos, mostrar }
}

describe('PreguntasOdesk', () => {
  it('se contesta en el diálogo del PC, de una en una y en orden, y avisa de cada cambio', async () => {
    const d = dialogo()
    const q = new PreguntasOdesk({ mostrar: d.mostrar, hayRemoto: () => true })
    const cambios: CambioPregunta[] = []
    q.alCambio((c) => cambios.push(c))
    const r1 = q.preguntar(pregunta('uno'))
    const r2 = q.preguntar(pregunta('dos'))
    await esperar()
    expect(d.abiertos.map((a) => a.p.detalle)).toEqual(['uno'])
    expect(q.pendientes().map((p) => p.detalle)).toEqual(['uno', 'dos'])
    d.abiertos[0]!.contestar(1)
    expect(await r1).toBe(1)
    await esperar()
    expect(d.abiertos.map((a) => a.p.detalle)).toEqual(['uno', 'dos'])
    d.abiertos[1]!.contestar(0)
    expect(await r2).toBe(0)
    expect(cambios.map((c) => c.accion)).toEqual(['nueva', 'nueva', 'resuelta', 'resuelta'])
    expect(q.pendientes()).toEqual([])
  })

  it('la respuesta del celular gana: cierra el diálogo abierto y lo que esperaba turno ya no se muestra', async () => {
    const d = dialogo()
    const q = new PreguntasOdesk({ mostrar: d.mostrar, hayRemoto: () => true })
    const r1 = q.preguntar(pregunta('uno'))
    const r2 = q.preguntar(pregunta('dos'))
    const r3 = q.preguntar(pregunta('tres'))
    await esperar()
    const [p1, p2, p3] = q.pendientes()
    expect(q.responder(p2!.id, 1)).toBe(true) // aún no se mostraba
    expect(await r2).toBe(1)
    expect(q.responder(p1!.id, 1)).toBe(true) // el abierto se cierra
    expect(await r1).toBe(1)
    expect(d.abiertos[0]!.cerrado()).toBe(true)
    await esperar()
    expect(d.abiertos.map((a) => a.p.detalle)).toEqual(['uno', 'tres'])
    expect(q.responder(p1!.id, 0)).toBe(false) // ya contestada
    expect(q.responder(p3!.id, 2)).toBe(false) // ese botón no existe
    expect(q.responder(p3!.id, 1.5)).toBe(false)
    d.abiertos[1]!.contestar(0)
    expect(await r3).toBe(0)
  })

  it('sin ventana: sin celulares niega al momento; con celulares espera su respuesta, con tope', async () => {
    let remoto = false
    const q = new PreguntasOdesk({ mostrar: async () => undefined, hayRemoto: () => remoto, esperaSinVentanaMs: 30 })
    expect(await q.preguntar(pregunta())).toBe(0)
    remoto = true
    const r = q.preguntar(pregunta('al celular'))
    await esperar()
    expect(q.pendientes()).toHaveLength(1)
    expect(q.responder(q.pendientes()[0]!.id, 1)).toBe(true)
    expect(await r).toBe(1)
    const tarde = q.preguntar(pregunta('nadie contesta'))
    expect(await tarde).toBe(0)
    expect(q.pendientes()).toEqual([])
  })

  it('un diálogo que falla cuenta como negado y no frena la cola', async () => {
    let n = 0
    const q = new PreguntasOdesk({ mostrar: async () => (n++ === 0 ? Promise.reject(new Error('sin ventana')) : 1), hayRemoto: () => false })
    expect(await q.preguntar(pregunta())).toBe(0)
    expect(await q.preguntar(pregunta())).toBe(1)
  })
})
