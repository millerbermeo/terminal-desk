import { mkdtempSync, rmSync, utimesSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CacheVideos, elegirParaBorrar, huella, jsonEstable } from '../src/main/videos/cache'

describe('huellas', () => {
  it('estables sin importar el orden de las claves ni los undefined', () => {
    expect(jsonEstable({ b: 1, a: [1, { d: 2, c: undefined }] })).toBe('{"a":[1,{"d":2}],"b":1}')
    expect(huella({ texto: 'hola', voz: 'x' })).toBe(huella({ voz: 'x', texto: 'hola' }))
    expect(huella({ texto: 'hola', voz: 'x' })).not.toBe(huella({ texto: 'hola.', voz: 'x' }))
  })
})

describe('elegirParaBorrar', () => {
  const a = [
    { ruta: 'viejo', bytes: 40, usado: 1 },
    { ruta: 'medio', bytes: 40, usado: 2 },
    { ruta: 'nuevo', bytes: 40, usado: 3 }
  ]
  it('nada si cabe', () => expect(elegirParaBorrar(a, 120)).toEqual([]))
  it('lo más antiguo primero hasta caber', () => expect(elegirParaBorrar(a, 50)).toEqual(['viejo', 'medio']))
  it('nunca lo que está en uso', () => expect(elegirParaBorrar(a, 50, new Set(['viejo']))).toEqual(['medio', 'nuevo']))
})

describe('CacheVideos en disco', () => {
  let dir = ''
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('tomar marca como usado, limpiar respeta el tope y vaciar respeta lo que está en uso', async () => {
    dir = mkdtempSync(join(tmpdir(), 'odesk-cache-'))
    const c = new CacheVideos(dir)
    const r1 = c.ruta('voz', 'aa11', '.wav')
    const r2 = c.ruta('tramos', 'bb22', '.mp4')
    for (const r of [r1, r2]) {
      mkdirSync(join(r, '..'), { recursive: true })
      writeFileSync(r, Buffer.alloc(1000))
    }
    utimesSync(r1, new Date(1000), new Date(1000))
    utimesSync(r2, new Date(2000), new Date(2000))
    expect(await c.tamano()).toBe(2000)
    expect(await c.tomar(r1)).toBe(true) // ahora r1 es el más reciente
    expect(await c.tomar(join(dir, 'no'))).toBe(false)
    const l = await c.limpiar(1500)
    expect(l.borrados).toBe(1)
    expect(existsSync(r2)).toBe(false)
    expect(existsSync(r1)).toBe(true)
    c.enUso.add(r1)
    await c.vaciar()
    expect(existsSync(r1)).toBe(true)
    c.enUso.clear()
    await c.vaciar()
    expect(existsSync(dir)).toBe(false)
  })
})
