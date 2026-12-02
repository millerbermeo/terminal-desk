import { describe, expect, it } from 'vitest'
import type { EventoAgente } from '@shared/core/agente'
import { EspejoCelular, type SalidaEspejo } from '../src/main/remoto/espejo'

const ev = (ejecucionId: string, texto: string): EventoAgente => ({ tipo: 'texto', ejecucionId, agente: 'asistente', profundidad: 0, texto }) as unknown as EventoAgente

function espejo(ahora = () => 0) {
  const salidas: SalidaEspejo[] = []
  const e = new EspejoCelular((s) => salidas.push(s), ahora)
  return { e, salidas }
}

describe('espejo de lo lanzado desde el celular', () => {
  it('anuncia la ejecución y reenvía en orden los eventos que llegaron antes del anuncio', () => {
    const { e, salidas } = espejo()
    e.alBus({ tipo: 'evento', evento: ev('x', 'uno'), origen: 'celular' })
    e.alBus({ tipo: 'evento', evento: ev('x', 'dos'), origen: 'celular' })
    expect(salidas).toEqual([])
    e.alBus({ tipo: 'iniciada', ejecucionId: 'x', sesionId: 's', prompt: 'hola', origen: 'celular', modo: 'chat', proyectoId: 'p', destino: 'Web' })
    e.alBus({ tipo: 'evento', evento: ev('x', 'tres'), origen: 'celular' })
    expect(salidas.map((s) => (s.canal === 'aviso' ? s.datos.tipo : (s.datos as { texto: string }).texto))).toEqual(['iniciada', 'uno', 'dos', 'tres'])
    expect(salidas[0]).toEqual({ canal: 'aviso', datos: { tipo: 'iniciada', ejecucionId: 'x', sesionId: 's', prompt: 'hola', modo: 'chat', proyectoId: 'p', destino: 'Web' } })
  })

  it('no reenvía lo lanzado en la interfaz (ya le llega por IPC)', () => {
    const { e, salidas } = espejo()
    e.alBus({ tipo: 'iniciada', ejecucionId: 'y', sesionId: 's', prompt: 'hola', origen: 'escritorio' })
    e.alBus({ tipo: 'evento', evento: ev('y', 'uno') })
    e.alBus({ tipo: 'evento', evento: ev('y', 'dos'), origen: 'escritorio' })
    expect(salidas).toEqual([])
  })

  it('reenvía siempre las solicitudes resueltas (para cerrar el modal del PC)', () => {
    const { e, salidas } = espejo()
    e.alBus({ tipo: 'resuelta', solicitudId: 'r1' })
    expect(salidas).toEqual([{ canal: 'aviso', datos: { tipo: 'resuelta', solicitudId: 'r1' } }])
  })

  it('descarta los eventos sin anuncio pasados 5 minutos', () => {
    let t = 0
    const { e, salidas } = espejo(() => t)
    e.alBus({ tipo: 'evento', evento: ev('z', 'viejo'), origen: 'celular' })
    t = 6 * 60_000
    e.alBus({ tipo: 'iniciada', ejecucionId: 'z', sesionId: 's', prompt: 'p', origen: 'celular' })
    expect(salidas.map((s) => s.canal)).toEqual(['aviso'])
  })
})
