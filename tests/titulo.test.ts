import { describe, expect, it } from 'vitest'
import { tituloDeRespuesta } from '../src/main/core/titulo'

describe('tituloDeRespuesta', () => {
  it('limpia comillas y punto final y se queda con la primera línea', () => {
    expect(tituloDeRespuesta('«Función suma en JavaScript».\nextra')).toBe('Función suma en JavaScript')
  })
  it('descarta respuestas que no son un título (casos reales del modelo barato)', () => {
    expect(tituloDeRespuesta('Esa respuesta ya está dada en el hilo: `suma.js` exporta `suma(a, b)`, que devuelve a + b')).toBeUndefined()
    expect(tituloDeRespuesta('<invoke_tool name="Bash">')).toBeUndefined()
    expect(tituloDeRespuesta('   ')).toBeUndefined()
    expect(tituloDeRespuesta('uno dos tres cuatro cinco seis siete ocho nueve diez once')).toBeUndefined()
  })
})
