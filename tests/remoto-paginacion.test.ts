import { describe, expect, it } from 'vitest'
import { aligerarTurno, bytesUtf8, paginarTurnos, turnoNuevo, type TurnoRemoto } from '../src/shared/remoto-turnos'

const turno = (n: number, kb = 1): TurnoRemoto => ({ ...turnoNuevo(`p${n}`), estado: 'completado', bloques: [{ t: 'texto', texto: 'á'.repeat(kb * 512) }] })
const peso = (v: unknown): number => bytesUtf8(JSON.stringify(v))

describe('bytesUtf8', () => {
  it('cuenta como UTF-8', () => {
    expect(bytesUtf8('abc')).toBe(3)
    expect(bytesUtf8('ñá')).toBe(4)
    expect(bytesUtf8('€')).toBe(3)
    expect(bytesUtf8('😀')).toBe(4)
  })
})

describe('aligerarTurno', () => {
  it('no toca lo que ya cabe', () => {
    const t = turno(1)
    expect(aligerarTurno(t, 10_000)).toBe(t)
  })
  it('deja un turno con cientos de herramientas por debajo del tope y avisa de lo omitido', () => {
    const t: TurnoRemoto = {
      ...turnoNuevo('largo'),
      estado: 'completado',
      bloques: [
        ...Array.from({ length: 400 }, (_, i) => ({ t: 'herramienta' as const, id: `h${i}`, nombre: 'Bash', resumen: `cmd ${i}`, estado: 'ok' as const, resultado: 'x'.repeat(2000), profundidad: 0 })),
        { t: 'texto', texto: 'Respuesta final' }
      ]
    }
    expect(peso(t)).toBeGreaterThan(800_000)
    const r = aligerarTurno(t, 50_000)
    expect(peso(r)).toBeLessThanOrEqual(50_000)
    expect(r.bloques.at(-1)).toEqual({ t: 'texto', texto: 'Respuesta final' }) // la respuesta se conserva
    expect(r.bloques[0]).toMatchObject({ t: 'aviso' })
  })
  it('acorta textos enormes si aun así no cabe', () => {
    const t = turno(1, 400) // ~400 KB de texto
    const r = aligerarTurno(t, 20_000)
    expect(peso(r)).toBeLessThanOrEqual(20_000)
  })
})

describe('paginarTurnos', () => {
  const lista = Array.from({ length: 100 }, (_, i) => ({ i: i * 2, t: turno(i, 4) })) // índices con huecos (descartados)

  it('la última página cabe en el presupuesto y dice cómo pedir lo anterior', () => {
    const p = paginarTurnos(lista, { maxBytes: 50_000, maxTurnos: 30 })
    expect(peso(p.turnos)).toBeLessThanOrEqual(50_000)
    expect(p.indices.at(-1)).toBe(198)
    expect(p.antes).toBe(p.indices[0])
    const q = paginarTurnos(lista, { antes: p.antes, maxBytes: 50_000, maxTurnos: 30 })
    expect(q.indices.at(-1)).toBe(p.indices[0]! - 2)
    // Recorriendo hacia atrás se llega al principio sin repetir ni saltarse turnos.
    const vistos = [...p.indices]
    let c = p.antes
    while (c !== undefined) {
      const r = paginarTurnos(lista, { antes: c, maxBytes: 50_000, maxTurnos: 30 })
      vistos.unshift(...r.indices)
      c = r.antes
    }
    expect(vistos).toEqual(lista.map((x) => x.i))
  })

  it('respeta el máximo de turnos', () => {
    expect(paginarTurnos(lista, { maxBytes: 10_000_000, maxTurnos: 30 }).turnos).toHaveLength(30)
  })

  it('con `desde` devuelve todo desde ahí si cabe; si no, la última página', () => {
    const p = paginarTurnos(lista, { desde: 190, maxBytes: 200_000, maxTurnos: 30 })
    expect(p.indices).toEqual([190, 192, 194, 196, 198])
    expect(p.antes).toBe(190)
    const q = paginarTurnos(lista, { desde: 0, maxBytes: 50_000, maxTurnos: 30 })
    expect(q.indices.at(-1)).toBe(198)
    expect(q.indices[0]).toBeGreaterThan(0)
  })

  it('un solo turno enorme también llega (aligerado)', () => {
    const p = paginarTurnos([{ i: 0, t: turno(0, 800) }], { maxBytes: 100_000, maxTurnos: 30 })
    expect(p.turnos).toHaveLength(1)
    expect(peso(p.turnos)).toBeLessThanOrEqual(100_000)
    expect(p.antes).toBeUndefined()
  })
})
