import { describe, expect, it } from 'vitest'
import { guionVacio, type Guion } from '../src/shared/videos'
import { recorteEfectivo, validarGuion, validarResolucionSalida, validarTema, validarVoz } from '../src/shared/videos-guion'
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

describe('entradas sueltas del módulo (montar, escuchar, temas)', () => {
  it('resolución pedida al montar: mismos límites que el guion', () => {
    expect(validarResolucionSalida(undefined)).toBeUndefined()
    expect(validarResolucionSalida({ ancho: 1280, alto: 720 })).toEqual({ ancho: 1280, alto: 720 })
    expect(validarResolucionSalida({ ancho: 720, alto: 1280 })).toEqual({ ancho: 720, alto: 1280 })
    expect(() => validarResolucionSalida({ ancho: 1281, alto: 721 })).toThrow(/pares/)
    // 99999×99999 tumbaba la app al pintar las capas.
    for (const mala of [{ ancho: 99999, alto: 99999 }, { ancho: -1280, alto: -720 }, { ancho: 0, alto: 0 }, { ancho: 400, alto: 360 }, { ancho: '1280', alto: 720 }, { ancho: 1280.5, alto: 720 }, { ancho: Number.NaN, alto: 720 }, { ancho: 1280 }, { ancho: 1280, alto: 720, fps: 30 }, 'grande', []])
      expect(() => validarResolucionSalida(mala), JSON.stringify(mala)).toThrow(/La resolución no es válida/)
  })

  it('los mensajes de forma salen en español', () => {
    const g = { ...guionVacio('Prueba'), pasos: [{ id: 'p1', titulo: 'Paso', tramos: [] }] }
    const r = validarGuion(g, [])
    expect(r.ok).toBe(false)
    expect(r.errores.join(' ')).toMatch(/pasos\[0\]\.tramos: Demasiado pequeño/)
    expect(r.errores.join(' ')).not.toMatch(/Too small|Too big|Invalid|Unrecognized/)
    expect(validarGuion({ ...guionVacio('Prueba'), sorpresa: 1 }, []).errores.join(' ')).toMatch(/Llave desconocida: "sorpresa"/)
  })

  it('voz de «Escuchar»: velocidad fuera de 0,5–2 rechazada', () => {
    expect(validarVoz({ proveedor: 'piper', voz: 'es_MX-ald-medium', velocidad: 1.5 })).toEqual({ proveedor: 'piper', voz: 'es_MX-ald-medium', velocidad: 1.5 })
    expect(() => validarVoz({ proveedor: 'piper', voz: 'es_MX-ald-medium', velocidad: 99 })).toThrow(/La voz no es válida/)
    expect(() => validarVoz({ proveedor: 'otro', voz: 'x', velocidad: 1 })).toThrow(/La voz no es válida/)
    expect(() => validarVoz(null)).toThrow(/La voz no es válida/)
  })

  it('tema mal formado: error claro en vez de un TypeError', () => {
    const tema = { id: 'mio', nombre: 'Mío', colores: { fondo1: '#000', fondo2: '#111', acento: '#0af', texto: '#fff', textoSuave: '#ccc', subtituloFondo: '#000', marco: '#222' }, tipografia: { familia: 'Inter', pesoTitulo: 700 } }
    expect(validarTema(tema)).toMatchObject({ id: 'mio', nombre: 'Mío' })
    expect(() => validarTema({ ...tema, nombre: 5 })).toThrow(/El tema no es válido: nombre/)
    expect(() => validarTema({ ...tema, colores: undefined })).toThrow(/El tema no es válido: colores/)
    expect(() => validarTema({ ...tema, id: '../x' })).toThrow(/El tema no es válido/)
    expect(() => validarTema(undefined)).toThrow(/El tema no es válido/)
  })
})
