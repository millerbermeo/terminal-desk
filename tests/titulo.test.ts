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
  it('descarta el «título» que solo repite la respuesta (el modelo contestó a la petición en vez de titularla)', () => {
    expect(tituloDeRespuesta('ok', 'ok')).toBeUndefined()
    expect(tituloDeRespuesta('«¡Hola! ¿En qué puedo ayudarte?»', '¡Hola! ¿En qué puedo ayudarte?\n\nPuedo leer el proyecto.')).toBeUndefined()
    expect(tituloDeRespuesta('Saludo inicial', '¡Hola! ¿En qué puedo ayudarte?')).toBe('Saludo inicial')
  })
  it('quita la etiqueta «Título:» que a veces antepone el modelo (visto con Haiku)', () => {
    expect(tituloDeRespuesta('Título: Fecha de vencimiento tarea 205')).toBe('Fecha de vencimiento tarea 205')
    expect(tituloDeRespuesta('**Titulo:** «Arreglar login»')).toBe('Arreglar login')
    expect(tituloDeRespuesta('Title: Fix login')).toBe('Fix login')
    expect(tituloDeRespuesta('Título:')).toBeUndefined()
    expect(tituloDeRespuesta('Títulos de las tareas')).toBe('Títulos de las tareas')
  })
})
