import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/renderer/confirmar', () => ({ confirmar: vi.fn(async () => true) }))

const { avisoCierre, confirmarCierre } = await import('../src/renderer/terminal/cierre')
const { confirmar } = await import('../src/renderer/confirmar')

const ocupada = vi.fn(async (_id: string) => false)
;(globalThis as unknown as { window: unknown }).window = { api: { terminal: { ocupada } } }

describe('aviso al cerrar una celda o una pestaña duplicada', () => {
  it('sin nada en marcha no pregunta', () => {
    expect(avisoCierre('Web', { programas: [], asistentes: [] })).toBeNull()
  })

  it('nombra las terminales con un programa y los asistentes trabajando', () => {
    const a = avisoCierre('Web', { programas: ['Terminal', 'Terminal 3'], asistentes: ['Asistente 2'] })!
    expect(a.titulo).toBe('¿Cerrar «Web»?')
    expect(a.texto).toContain('Hay programas en marcha en «Terminal» y «Terminal 3»')
    expect(a.texto).toContain('se detienen')
    expect(a.texto).toContain('«Asistente 2» tiene una tarea en marcha')
    expect(a.etiqueta).toBe('Cerrar igual')
    expect(avisoCierre('Web', { programas: ['Terminal'], asistentes: [] })!.texto).toMatch(/^Hay un programa en marcha en «Terminal» .*se detiene\.$/)
  })
})

describe('confirmarCierre', () => {
  beforeEach(() => {
    ocupada.mockReset().mockResolvedValue(false)
    vi.mocked(confirmar).mockReset().mockResolvedValue(true)
  })

  it('con las terminales esperando una orden cierra sin preguntar', async () => {
    expect(await confirmarCierre('c1', 'Web', [{ nombre: 'Terminal', ptyId: 'p1' }, { nombre: 'Terminal 2' }], [])).toBe(true)
    expect(ocupada).toHaveBeenCalledTimes(1) // la que aún no tiene proceso no se consulta
    expect(confirmar).not.toHaveBeenCalled()
  })

  it('con un programa en marcha pregunta y respeta la respuesta', async () => {
    ocupada.mockImplementation(async (id) => id === 'p2')
    vi.mocked(confirmar).mockResolvedValue(false)
    expect(await confirmarCierre('c1', 'Web', [{ nombre: 'Terminal', ptyId: 'p1' }, { nombre: 'Terminal 2', ptyId: 'p2' }], [])).toBe(false)
    expect(vi.mocked(confirmar).mock.calls[0]![0].texto).toContain('«Terminal 2»')
    expect(vi.mocked(confirmar).mock.calls[0]![0].texto).not.toContain('«Terminal»')
  })

  it('si no se puede consultar, no inventa un aviso', async () => {
    ocupada.mockRejectedValue(new Error('sin main'))
    expect(await confirmarCierre('c1', 'Web', [{ nombre: 'Terminal', ptyId: 'p1' }], [])).toBe(true)
    expect(confirmar).not.toHaveBeenCalled()
  })

  it('un doble clic mientras espera la respuesta no pregunta dos veces', async () => {
    ocupada.mockResolvedValue(true)
    let responder: (v: boolean) => void = () => undefined
    vi.mocked(confirmar).mockImplementation(() => new Promise((r) => (responder = r)))
    const primero = confirmarCierre('c1', 'Web', [{ nombre: 'Terminal', ptyId: 'p1' }], [])
    expect(await confirmarCierre('c1', 'Web', [{ nombre: 'Terminal', ptyId: 'p1' }], [])).toBe(false)
    await vi.waitFor(() => expect(confirmar).toHaveBeenCalledTimes(1))
    responder(true)
    expect(await primero).toBe(true)
    vi.mocked(confirmar).mockResolvedValue(false)
    expect(await confirmarCierre('c1', 'Web', [], ['Asistente'])).toBe(false) // ya respondido: vuelve a preguntar (aquí, cancela)
    expect(confirmar).toHaveBeenCalledTimes(2)
  })
})
