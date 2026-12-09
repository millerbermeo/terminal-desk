import { describe, expect, it } from 'vitest'
import { guionVacio, type Guion } from '../src/shared/videos'
import { recorteEfectivo, validarGuion } from '../src/shared/videos-guion'
import { credencialEnTexto } from '../src/shared/videos-eventos'

const clips = [{ id: 'c1', duracionMs: 10_000 }]
const base = (): Guion => ({
  ...guionVacio('Cómo iniciar sesión'),
  pasos: [{ id: 'p1', titulo: 'Abre la app', tramos: [{ id: 't1', clip: 'c1', inicioMs: 0, finMs: 4000, velocidad: 1, narracion: 'Abre la aplicación.', toques: 'auto' }] }]
})

describe('validarGuion', () => {
  it('acepta un guion correcto', () => {
    const r = validarGuion(base(), clips)
    expect(r.ok).toBe(true)
    expect(r.errores).toEqual([])
  })

  it('rechaza campos desconocidos, fps raros y dimensiones impares', () => {
    const g = base() as unknown as Record<string, unknown>
    expect(validarGuion({ ...g, extra: 1 }, clips).ok).toBe(false)
    expect(validarGuion({ ...base(), resolucion: { ancho: 2560, alto: 1440, fps: 29 } }, clips).errores[0]).toMatch(/fps/)
    expect(validarGuion({ ...base(), resolucion: { ancho: 2561, alto: 1440, fps: 30 } }, clips).errores[0]).toMatch(/pares/)
  })

  it('exige clip existente, fin > inicio e ids únicos', () => {
    const g = base()
    g.pasos[0]!.tramos.push({ id: 't1', clip: 'zz', inicioMs: 3000, finMs: 1000, velocidad: 1, narracion: 'x', toques: 'auto' })
    const r = validarGuion(g, clips)
    expect(r.ok).toBe(false)
    expect(r.errores.join('\n')).toMatch(/repetido/)
    expect(r.errores.join('\n')).toMatch(/no existe/)
  })

  it('avisa (sin fallar) si el fin pasa del clip o un toque queda fuera', () => {
    const g = base()
    g.pasos[0]!.tramos[0] = { ...g.pasos[0]!.tramos[0]!, finMs: 10_400, toques: [{ ms: 10_450, x: 0.5, y: 0.5 }] }
    const r = validarGuion(g, clips)
    expect(r.ok).toBe(true)
    expect(r.avisos.join('\n')).toMatch(/pasa del final/)
    expect(r.avisos.join('\n')).toMatch(/fuera del recorte/)
  })

  it('rechaza credenciales en cualquier texto del guion, sin revelarlas', () => {
    const g = base()
    g.pasos[0]!.tramos[0]!.narracion = 'Escribe la contraseña Sup3rSecreta! y entra.'
    const secreto = (t: string): string | undefined => credencialEnTexto(t, [{ nombre: 'admin', valor: 'Sup3rSecreta!' }])
    const r = validarGuion(g, clips, secreto)
    expect(r.ok).toBe(false)
    expect(r.errores[0]).toMatch(/credencial «admin»/)
    expect(r.errores[0]).not.toMatch(/Sup3r/)
  })

  it('recorteEfectivo ajusta el fin al clip', () => {
    expect(recorteEfectivo({ inicioMs: 0, finMs: 12_000 }, 10_000)).toEqual({ inicioMs: 0, finMs: 10_000 })
    expect(recorteEfectivo({ inicioMs: 20_000, finMs: 30_000 }, 10_000)).toEqual({ inicioMs: 9999, finMs: 10_000 })
  })
})
