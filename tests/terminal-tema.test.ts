import { describe, expect, it } from 'vitest'
import { TEMA_TERMINAL } from '../src/renderer/terminal/tema'

// Lo que xterm acepta sin pasar por un canvas: los colores con nombre que no son opacos (`transparent`) los rechaza y pone su valor por
// defecto (#ffffff en el borde del overview ruler: una línea blanca junto a la barra de desplazamiento).
const ACEPTADO = /^(#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*(,\s*[\d.]+\s*)?\))$/i

describe('tema de las terminales', () => {
  it('todos los colores están en un formato que xterm respeta', () => {
    const malos = Object.entries(TEMA_TERMINAL).filter(([, v]) => typeof v === 'string' && !ACEPTADO.test(v))
    expect(malos).toEqual([])
  })

  it('el borde del overview ruler es invisible', () => {
    expect(TEMA_TERMINAL.overviewRulerBorder).toMatch(/^#[0-9a-f]{6}00$/i)
  })
})
