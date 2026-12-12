import { describe, expect, it } from 'vitest'
import { codificarQr, leerQr } from '@shared/remoto-cripto'
import { direccionControlWeb, enlaceControlWeb } from '@shared/remoto'

const datos = {
  servidor: 'https://odesk.ejemplo.com',
  equipoId: 'equipo-123456',
  nombre: 'Mi PC',
  clavePublica: 'A'.repeat(43),
  vinculacionId: 'vinc-12345678',
  secreto: 'B'.repeat(43),
}

describe('enlace para vincular desde el navegador de otro PC', () => {
  it('lleva el código entero en el fragmento, que no llega al servidor', () => {
    const qr = codificarQr(datos)
    const enlace = enlaceControlWeb(qr)!
    expect(enlace.startsWith('https://odesk.ejemplo.com/control/vincular#codigo=')).toBe(true)
    const u = new URL(enlace)
    expect(u.search).toBe('')
    const codigo = decodeURIComponent(u.hash.slice('#codigo='.length))
    expect(codigo).toBe(qr)
    expect(leerQr(codigo)).toEqual(datos)
  })

  it('da la dirección de la web de control del servidor', () => {
    expect(direccionControlWeb(codificarQr(datos))).toBe('https://odesk.ejemplo.com/control')
    expect(direccionControlWeb(codificarQr({ ...datos, servidor: 'http://localhost:3000/' }))).toBe('http://localhost:3000/control')
  })

  it('rechaza lo que no es un código de vinculación', () => {
    expect(enlaceControlWeb('https://otra.cosa/?s=https://x')).toBeNull()
    expect(enlaceControlWeb(codificarQr({ ...datos, servidor: 'javascript:alert(1)' }))).toBeNull()
  })
})
