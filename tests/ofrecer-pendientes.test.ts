import { describe, expect, it } from 'vitest'
import { ofrecerClonarPendientes } from '../src/renderer/github/pendientes'

describe('ofrecer clonar los proyectos de la cuenta al abrir la app', () => {
  it('solo en un equipo sin proyectos y con proyectos esperando en la cuenta', () => {
    expect(ofrecerClonarPendientes({ pendientes: 2, proyectos: 0, proyectosCargados: true })).toBe(true)
    expect(ofrecerClonarPendientes({ pendientes: 0, proyectos: 0, proyectosCargados: true })).toBe(false)
    expect(ofrecerClonarPendientes({ pendientes: 2, proyectos: 5, proyectosCargados: true })).toBe(false)
  })

  it('no mientras la lista de proyectos de este equipo aún no ha llegado (se abría en cada arranque con 20 proyectos)', () => {
    expect(ofrecerClonarPendientes({ pendientes: 1, proyectos: 0, proyectosCargados: false })).toBe(false)
  })
})
