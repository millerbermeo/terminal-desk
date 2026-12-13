import { describe, expect, it } from 'vitest'
import type { EventoAgente } from '@shared/core/agente'
import { agregarEventoEnVivo, type AvisoEnVivo, type EjecucionEnVivo } from '@shared/core/en-vivo'
import type { TurnoGuardado } from '@shared/core/sesion'
import { MonitorEnVivo } from '../src/main/core/en-vivo'
import { aplicarAvisoEnVivo, ejecucionesPorAdoptar, solicitudesEsperando, yaGuardada } from '../src/renderer/agente/en-vivo'

const base = (ejecucionId: string, extra: Partial<EventoAgente> = {}) => ({ ejecucionId, agente: 'asistente', profundidad: 0, ...extra })
const inicio = (id: string, prompt = 'haz algo', mensajeId?: string) => ({ ...base(id), tipo: 'inicio', prompt, ...(mensajeId ? { mensajeId } : {}) }) as EventoAgente
const delta = (id: string, texto: string) => ({ ...base(id), tipo: 'texto_delta', texto }) as EventoAgente
const fin = (id: string, agente = 'asistente', profundidad = 0) =>
  ({ ...base(id), agente, profundidad, tipo: 'fin', resultado: { estado: 'completado', texto: 'ok', mensajes: [{ rol: 'user', contenido: 'x'.repeat(1000) }], uso: {}, pasos: 1 } }) as unknown as EventoAgente

function monitor() {
  let t = 1000
  const avisos: AvisoEnVivo[] = []
  const m = new MonitorEnVivo((a) => avisos.push(a), () => t)
  return { m, avisos, avanzar: (ms: number) => void (t += ms) }
}

describe('MonitorEnVivo', () => {
  it('sigue una ejecución del escritorio: alta, eventos, conversación y fin del agente raíz', () => {
    const { m, avisos } = monitor()
    m.alBus({ tipo: 'evento', evento: inicio('e1'), proyectoId: 'p1' })
    m.alBus({ tipo: 'evento', evento: delta('e1', 'Hola ') })
    m.alBus({ tipo: 'evento', evento: delta('e1', 'mundo') })
    m.alBus({ tipo: 'iniciada', ejecucionId: 'e1', sesionId: 's1', prompt: 'haz algo', origen: 'escritorio', proyectoId: 'p1' })
    const v = m.instantanea().ejecuciones[0]!
    expect(v).toMatchObject({ ejecucionId: 'e1', sesionId: 's1', proyectoId: 'p1', origen: 'escritorio', prompt: 'haz algo', raiz: 'asistente', estado: 'en_curso' })
    // los trozos de texto seguidos se guardan juntos
    expect(v.eventos.map((e) => e.tipo)).toEqual(['inicio', 'texto_delta'])
    expect((v.eventos[1] as { texto: string }).texto).toBe('Hola mundo')
    // el fin de un subagente no cierra la ejecución; el del raíz sí, y sin la conversación entera
    m.alBus({ tipo: 'evento', evento: fin('e1', 'revisor', 1) })
    expect(m.instantanea().ejecuciones[0]!.estado).toBe('en_curso')
    m.alBus({ tipo: 'evento', evento: fin('e1') })
    const cerrada = m.instantanea().ejecuciones[0]!
    expect(cerrada.estado).toBe('completado')
    const f = cerrada.eventos.at(-1) as Extract<EventoAgente, { tipo: 'fin' }>
    expect(f.resultado.mensajes).toEqual([])
    // seq crece en cada aviso
    expect(avisos.map((a) => a.seq)).toEqual(avisos.map((_, i) => i + 1))
    expect(avisos[0]).toMatchObject({ tipo: 'ejecucion' })
  })

  it('marca lo lanzado desde el celular y olvida lo terminado pasado un rato', () => {
    const { m, avisos, avanzar } = monitor()
    m.alBus({ tipo: 'evento', evento: inicio('c1'), origen: 'celular', proyectoId: 'p2' })
    m.alBus({ tipo: 'iniciada', ejecucionId: 'c1', sesionId: 's2', prompt: 'desde el móvil', origen: 'celular', proyectoId: 'p2', lateral: false })
    expect(m.instantanea().ejecuciones[0]).toMatchObject({ origen: 'celular', sesionId: 's2', prompt: 'desde el móvil' })
    m.alBus({ tipo: 'evento', evento: fin('c1'), origen: 'celular' })
    avanzar(60_000)
    expect(m.instantanea().ejecuciones).toHaveLength(1)
    avanzar(3 * 60_000)
    expect(m.instantanea().ejecuciones).toHaveLength(0)
    expect(avisos.at(-1)).toMatchObject({ tipo: 'olvidada', ejecucionId: 'c1' })
  })

  it('en un flujo solo cierra flujo_fin, y quita imágenes y recorta resultados enormes', () => {
    const { m } = monitor()
    m.alBus({ tipo: 'evento', evento: inicio('f1') })
    m.alBus({ tipo: 'evento', evento: { ...base('f1'), tipo: 'flujo_nodo', nodo: 'planificacion', intento: 1 } as EventoAgente })
    m.alBus({ tipo: 'evento', evento: fin('f1') })
    expect(m.instantanea().ejecuciones[0]!.estado).toBe('en_curso')
    m.alBus({
      tipo: 'evento',
      evento: { ...base('f1'), tipo: 'herramienta_fin', llamada: { id: 'l1', nombre: 'Read', entrada: {} }, resultado: { texto: 'x'.repeat(50_000), imagen: { datos: 'AAAA', tipo: 'image/png' } } } as EventoAgente
    })
    const r = m.instantanea().ejecuciones[0]!.eventos.at(-1) as Extract<EventoAgente, { tipo: 'herramienta_fin' }>
    expect(r.resultado.imagen).toBeUndefined()
    expect(r.resultado.texto.length).toBeLessThan(21_000)
    m.alBus({ tipo: 'evento', evento: { ...base('f1'), tipo: 'flujo_fin', estado: 'rechazado', resumen: '' } as EventoAgente })
    expect(m.instantanea().ejecuciones[0]!.estado).toBe('rechazado')
  })

  it('anota las solicitudes ya respondidas (aquí o en el celular)', () => {
    const { m } = monitor()
    m.alBus({ tipo: 'evento', evento: inicio('s') })
    m.alBus({ tipo: 'evento', evento: { ...base('s'), tipo: 'solicitud_humana', solicitudId: 'q1', clase: 'accion', contenido: 'sudo ls' } as EventoAgente })
    expect(m.instantanea().ejecuciones[0]!.resueltas).toBeUndefined()
    m.alBus({ tipo: 'resuelta', solicitudId: 'otra' })
    m.alBus({ tipo: 'resuelta', solicitudId: 'q1' })
    m.alBus({ tipo: 'resuelta', solicitudId: 'q1' })
    expect(m.instantanea().ejecuciones[0]!.resueltas).toEqual(['q1'])
  })

  it('un oyente que falla no rompe el monitor', () => {
    const m = new MonitorEnVivo(() => {
      throw new Error('ventana cerrada')
    })
    expect(() => m.alBus({ tipo: 'evento', evento: inicio('x') })).not.toThrow()
    expect(m.instantanea().ejecuciones).toHaveLength(1)
  })
})

describe('almacén de la interfaz', () => {
  it('reconstruye lo mismo que guarda main a partir de los avisos', () => {
    const { m, avisos } = monitor()
    m.alBus({ tipo: 'evento', evento: inicio('e1'), proyectoId: 'p1' })
    m.alBus({ tipo: 'evento', evento: delta('e1', 'a') })
    m.alBus({ tipo: 'evento', evento: delta('e1', 'b') })
    m.alBus({ tipo: 'iniciada', ejecucionId: 'e1', sesionId: 's1', prompt: 'haz algo', origen: 'escritorio' })
    m.alBus({ tipo: 'evento', evento: fin('e1') })
    const mapa = new Map<string, EjecucionEnVivo>()
    for (const a of avisos) aplicarAvisoEnVivo(mapa, a)
    const { ultimo: _u, ...esperado } = m.instantanea().ejecuciones[0]!
    expect(mapa.get('e1')).toMatchObject(esperado)
  })

  it('agregarEventoEnVivo respeta el tope sin perder el inicio', () => {
    const l: EventoAgente[] = [inicio('e')]
    for (let i = 0; i < 10; i++) agregarEventoEnVivo(l, { ...base('e'), tipo: 'paso', numero: i } as EventoAgente, 5)
    expect(l).toHaveLength(5)
    expect(l[0]!.tipo).toBe('inicio')
    expect((l.at(-1) as { numero: number }).numero).toBe(9)
  })
})

describe('yaGuardada', () => {
  const viva = (prompt: string, mensajeId?: string): EjecucionEnVivo => ({ ejecucionId: 'e', origen: 'escritorio', prompt, inicio: 0, ultimo: 0, estado: 'completado', eventos: [inicio('e', prompt, mensajeId)] })
  const guardado = (prompt: string, mensajeId?: string) => ({ prompt, modo: 'chat', destino: 'x', raiz: 'asistente', eventos: [], estado: 'completado', ...(mensajeId ? { mensajeId } : {}) }) as unknown as TurnoGuardado
  it('por el id del mensaje del CLI', () => {
    expect(yaGuardada(viva('hola', 'm2'), [guardado('hola', 'm1')])).toBe(true) // sin coincidir el id, el último con el mismo texto
    expect(yaGuardada(viva('hola', 'm2'), [guardado('otra', 'm1')])).toBe(false)
    expect(yaGuardada(viva('hola', 'm2'), [guardado('hola', 'm2'), guardado('después')])).toBe(true)
  })
  it('sin id, por el texto del último turno', () => {
    expect(yaGuardada(viva('arregla el bug'), [guardado('arregla el bug')])).toBe(true)
    expect(yaGuardada(viva('arregla el bug'), [])).toBe(false)
  })
})

describe('ejecucionesPorAdoptar (recargar la ventana a mitad de una respuesta)', () => {
  const viva = (ejecucionId: string, o: Partial<EjecucionEnVivo> = {}): EjecucionEnVivo => ({
    ejecucionId, sesionId: 's1', origen: 'escritorio', prompt: `pide ${ejecucionId}`, inicio: 10, ultimo: 10, estado: 'en_curso', eventos: [inicio(ejecucionId, `pide ${ejecucionId}`, `m-${ejecucionId}`)], ...o
  })
  const guardado = (prompt: string, mensajeId?: string) => ({ prompt, modo: 'chat', destino: 'x', raiz: 'asistente', eventos: [], estado: 'completado', ...(mensajeId ? { mensajeId } : {}) }) as unknown as TurnoGuardado
  const nada = () => false

  it('recoge lo que sigue en curso o terminó sin guardarse, de esa conversación y en orden', () => {
    const vivas = [viva('b', { inicio: 30, estado: 'completado' }), viva('a', { inicio: 20 }), viva('otra', { sesionId: 's2' }), viva('lat', { lateral: true })]
    expect(ejecucionesPorAdoptar(vivas, 's1', [guardado('antes', 'm0')], nada).map((v) => v.ejecucionId)).toEqual(['a', 'b'])
  })

  it('no repite lo ya guardado ni lo que el chat ya pinta', () => {
    const vivas = [viva('a', { estado: 'completado' }), viva('b')]
    expect(ejecucionesPorAdoptar(vivas, 's1', [guardado('pide a', 'm-a')], nada)).toEqual([viva('b')])
    expect(ejecucionesPorAdoptar(vivas, 's1', [], (id) => id === 'b').map((v) => v.ejecucionId)).toEqual(['a'])
  })

  it('lo que sigue en curso se recoge aunque el último guardado tenga el mismo texto («sí», «continúa»…)', () => {
    expect(ejecucionesPorAdoptar([viva('a', { prompt: 'sí', eventos: [inicio('a', 'sí')] })], 's1', [guardado('sí')], nada)).toHaveLength(1)
  })

  it('solicitudesEsperando: solo las no respondidas de una ejecución en curso', () => {
    const pide = (id: string) => ({ ...base('a'), tipo: 'solicitud_humana', solicitudId: id, clase: 'accion', contenido: 'x' }) as EventoAgente
    const v = viva('a', { eventos: [inicio('a'), pide('s1'), pide('s2')], resueltas: ['s1'] })
    expect(solicitudesEsperando(v).map((e) => (e as { solicitudId: string }).solicitudId)).toEqual(['s2'])
    expect(solicitudesEsperando({ ...v, estado: 'cancelado' })).toEqual([])
  })
})
