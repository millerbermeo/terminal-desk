import { describe, expect, it } from 'vitest'
import { extrasDe, extrasSinPty, ptysDeExtras, reducirPestanas, tituloPestana, type CeldaPestanas } from '../src/renderer/duplicar'

const celda = (extra: Partial<CeldaPestanas> = {}): CeldaPestanas => ({ id: 'c1', ...extra })
const agregar = (c: CeldaPestanas, tipo: 'terminal' | 'asistente' | 'archivos'): CeldaPestanas => {
  const n = 2 + extrasDe(c.extras, tipo).length
  const id = `${c.id}~${tipo}${n}`
  return { ...c, extras: [...(c.extras ?? []), { id, tipo, n }], vista: tipo, extraActiva: id }
}

describe('pestañas extra dentro de una celda', () => {
  it('cerrar la que está a la vista vuelve a la original de su tipo; cerrar otra no cambia la vista', () => {
    let c = agregar(agregar(celda(), 'terminal'), 'terminal') // terminal 2 y 3
    expect(c.extraActiva).toBe('c1~terminal3')
    const cerrando3 = reducirPestanas(c, { t: 'cerrar', id: 'c1~terminal3' })
    expect(cerrando3).toMatchObject({ vista: 'terminal', extraActiva: undefined })
    expect(extrasDe(cerrando3.extras, 'terminal').map((x) => x.n)).toEqual([2])
    c = reducirPestanas(c, { t: 'cerrar', id: 'c1~terminal2' })
    expect(c.extraActiva).toBe('c1~terminal3') // seguía a la vista la 3
    expect(reducirPestanas(c, { t: 'cerrar', id: 'no-existe' })).toBe(c)
  })

  it('activar una duplicada la muestra; activar una que no existe no hace nada', () => {
    const c = agregar(celda({ vista: 'terminal' }), 'asistente')
    const vuelta = { ...c, vista: 'terminal' as const, extraActiva: undefined }
    expect(reducirPestanas(vuelta, { t: 'activar', id: 'c1~asistente2' })).toMatchObject({ vista: 'asistente', extraActiva: 'c1~asistente2' })
    expect(reducirPestanas(vuelta, { t: 'activar', id: 'nada' })).toBe(vuelta)
  })

  it('el proceso de una terminal duplicada se anota en su pestaña (y se puede separar la ventana cuando todas lo tienen)', () => {
    let c = agregar(celda(), 'terminal')
    expect(extrasSinPty(c)).toBe(true)
    c = reducirPestanas(c, { t: 'pty', id: 'c1~terminal2', ptyId: 'pty-9' })
    expect(extrasSinPty(c)).toBe(false)
    expect(ptysDeExtras(c)).toEqual(['pty-9'])
    expect(extrasSinPty(agregar(celda(), 'asistente'))).toBe(false) // solo las terminales tienen proceso
    expect(reducirPestanas(c, { t: 'pty', id: 'otra', ptyId: 'x' })).toBe(c)
  })

  it('títulos de las pestañas', () => {
    expect(tituloPestana('terminal', 1)).toBe('Terminal')
    expect(tituloPestana('terminal', 3)).toBe('Terminal 3')
    expect(tituloPestana('asistente', 2)).toBe('Asistente 2')
    expect(tituloPestana('archivos', 4)).toBe('Archivos 4')
  })
})
