import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/renderer/confirmar', () => ({ confirmar: vi.fn(async () => true) }))

const { anotarAsistente, olvidarAsistente, claveAsistente, sesionesDeCelda, celdaTrabajando, conSesiones, avisarAsistenteTrabajando } = await import('../src/renderer/agente/celdas')
const { confirmar } = await import('../src/renderer/confirmar')
const { aPayload } = await import('../src/renderer/duplicar')

describe('separar una celda: su Asistente viaja con ella', () => {
  beforeEach(() => {
    for (const c of ['c1', 'c2', 'a|b']) for (const p of ['base', 'c1~asistente2']) olvidarAsistente(claveAsistente(c, p))
    vi.mocked(confirmar).mockClear()
  })

  it('reúne la conversación de la original y de las duplicadas, solo de esa celda', () => {
    anotarAsistente(claveAsistente('c1'), { sesionId: 's-base', trabajando: false })
    anotarAsistente(claveAsistente('c1', 'c1~asistente2'), { sesionId: 's-dup', trabajando: false })
    anotarAsistente(claveAsistente('c2'), { sesionId: 'otra', trabajando: false })
    expect(sesionesDeCelda('c1')).toEqual({ base: 's-base', 'c1~asistente2': 's-dup' })
  })

  it('una celda cuyo id lleva «|» no se confunde', () => {
    anotarAsistente(claveAsistente('a|b'), { sesionId: 's', trabajando: true })
    expect(sesionesDeCelda('a|b')).toEqual({ base: 's' })
    expect(celdaTrabajando('a|b')).toBe(true)
    expect(celdaTrabajando('a')).toBe(false)
  })

  it('sabe si algún asistente de la celda trabaja, y lo olvida al desmontarse', () => {
    anotarAsistente(claveAsistente('c1', 'c1~asistente2'), { trabajando: true })
    expect(celdaTrabajando('c1')).toBe(true)
    expect(celdaTrabajando('c2')).toBe(false)
    olvidarAsistente(claveAsistente('c1', 'c1~asistente2'))
    expect(celdaTrabajando('c1')).toBe(false)
  })

  it('conSesiones: lo montado aquí manda; lo que no se llegó a montar conserva lo que traía', () => {
    anotarAsistente(claveAsistente('c1'), { sesionId: 'nueva', trabajando: false })
    const t = conSesiones({ id: 'c1', sesiones: { base: 'vieja', 'c1~asistente2': 'sin-montar' } })
    expect(t.sesiones).toEqual({ base: 'nueva', 'c1~asistente2': 'sin-montar' })
    const sin = { id: 'c2' }
    expect(conSesiones(sin)).toBe(sin)
  })

  it('el payload lleva las conversaciones (y no la clave si no hay ninguna)', () => {
    const base = { id: 'c1', titulo: 'Backend · Tienda', ptyId: 'p1' }
    expect(aPayload({ ...base, sesiones: { base: 's1' } }).sesiones).toEqual({ base: 's1' })
    expect('sesiones' in aPayload(base)).toBe(false)
    expect('sesiones' in aPayload({ ...base, sesiones: {} })).toBe(false)
  })

  it('con el Asistente trabajando se avisa con el nombre del proyecto', () => {
    avisarAsistenteTrabajando('Backend Chatbot · Grupo')
    expect(confirmar).toHaveBeenCalledWith(expect.objectContaining({ titulo: 'El Asistente está trabajando', texto: expect.stringContaining('«Backend Chatbot»') }))
  })
})

describe('separar una sola pestaña: vuelve a su sitio', () => {
  it('terminal original: deja de estar fuera, recupera su proceso y queda a la vista', async () => {
    const { reintegrarPestana } = await import('../src/renderer/duplicar')
    const c = reintegrarPestana({ id: 'c1', vista: 'asistente' as const, ptyId: 'viejo', fuera: ['terminal', 'archivos'], extraActiva: 'c1~asistente2' }, { pestana: 'terminal', tipo: 'terminal' }, { ptyId: 'p1' })
    expect(c).toEqual({ id: 'c1', vista: 'terminal', ptyId: 'p1', fuera: ['archivos'] })
  })

  it('terminal duplicada: su proceso vuelve a esa duplicada, que queda a la vista', async () => {
    const { reintegrarPestana } = await import('../src/renderer/duplicar')
    const extras = [{ id: 'c1~terminal2', tipo: 'terminal' as const, n: 2, ptyId: 'x' }]
    const c = reintegrarPestana({ id: 'c1', extras, fuera: ['c1~terminal2'] }, { pestana: 'c1~terminal2', tipo: 'terminal' }, { ptyId: 'p2' })
    expect(c.extras).toEqual([{ ...extras[0], ptyId: 'p2' }])
    expect(c).toMatchObject({ vista: 'terminal', extraActiva: 'c1~terminal2' })
    expect('fuera' in c).toBe(false)
  })

  it('asistente: su conversación vuelve a la clave de esa pestaña (base o duplicada)', async () => {
    const { reintegrarPestana } = await import('../src/renderer/duplicar')
    const base = reintegrarPestana({ id: 'c1', fuera: ['asistente'], sesiones: { 'c1~asistente2': 'otra' } }, { pestana: 'asistente', tipo: 'asistente' }, { sesiones: { base: 's1' } })
    expect(base.sesiones).toEqual({ base: 's1', 'c1~asistente2': 'otra' })
    const dup = reintegrarPestana<{ id: string; fuera?: string[]; sesiones?: Record<string, string> }>({ id: 'c1', fuera: ['c1~asistente2'] }, { pestana: 'c1~asistente2', tipo: 'asistente' }, { sesiones: { base: 's2' } })
    expect(dup.sesiones).toEqual({ 'c1~asistente2': 's2' })
  })

  it('sin proceso que devolver (la hija se colgó) solo deja de estar fuera', async () => {
    const { reintegrarPestana } = await import('../src/renderer/duplicar')
    const c = reintegrarPestana({ id: 'c1', ptyId: 'muerto', fuera: ['archivos'] }, { pestana: 'archivos', tipo: 'archivos' }, {})
    expect(c).toEqual({ id: 'c1', ptyId: 'muerto', vista: 'archivos' })
  })
})
