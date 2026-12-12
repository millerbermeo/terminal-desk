import { describe, expect, it } from 'vitest'
import { claveEnvio, esEnvioDuplicado, GuardiaDuplicados, TEXTO_DUPLICADO } from '../src/shared/core/duplicados'

describe('envíos repetidos (doble clic, doble toque)', () => {
  it('el mismo envío dentro de la ventana se rechaza; pasado el tiempo vuelve a valer', () => {
    let t = 1000
    const g = new GuardiaDuplicados(5000, () => t)
    const k = claveEnvio({ prompt: 'Sigue con la fase 2', sesionId: 's1' })
    expect(g.tomar(k)).toBe(true)
    t += 103 // dos ejecuciones reales con 103 ms de diferencia
    expect(g.tomar(k)).toBe(false)
    t += 5000
    expect(g.tomar(k)).toBe(true)
  })

  it('soltar (terminó o no llegó a lanzarse) deja repetirlo enseguida', () => {
    const g = new GuardiaDuplicados()
    const k = claveEnvio({ prompt: 'sí', sesionId: 's1' })
    expect(g.tomar(k)).toBe(true)
    g.soltar(k)
    expect(g.tomar(k)).toBe(true)
  })

  it('distingue conversación, destino de una nueva, modo, texto y adjuntos', () => {
    const base = { prompt: 'Haz commit', sesionId: 's1' }
    const g = new GuardiaDuplicados()
    expect(g.tomar(claveEnvio(base))).toBe(true)
    expect(g.tomar(claveEnvio({ ...base, sesionId: 's2' }))).toBe(true)
    expect(g.tomar(claveEnvio({ ...base, prompt: 'Haz commit y push' }))).toBe(true)
    expect(g.tomar(claveEnvio({ ...base, modo: 'flujo' }))).toBe(true)
    expect(g.tomar(claveEnvio({ ...base, adjuntos: ['a1'] }))).toBe(true)
    // Conversación nueva (sin sesión): cuenta el destino
    expect(g.tomar(claveEnvio({ prompt: 'hola', proyectoId: 'p1' }))).toBe(true)
    expect(g.tomar(claveEnvio({ prompt: 'hola', proyectoId: 'p2' }))).toBe(true)
    expect(g.tomar(claveEnvio({ prompt: 'hola', proyectoId: 'p1' }))).toBe(false)
    // Espacios alrededor no lo hacen distinto
    expect(g.tomar(claveEnvio({ ...base, prompt: '  Haz commit \n' }))).toBe(false)
  })

  it('reconoce el error tal como llega por IPC o por el relevo del celular', () => {
    expect(esEnvioDuplicado(new Error(TEXTO_DUPLICADO))).toBe(true)
    expect(esEnvioDuplicado(`Error invoking remote method 'core:ejecutar': Error: ${TEXTO_DUPLICADO}`)).toBe(true)
    expect(esEnvioDuplicado(new Error('Proyecto no encontrado'))).toBe(false)
    expect(esEnvioDuplicado(undefined)).toBe(false)
  })
})
