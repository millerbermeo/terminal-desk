import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ARCHIVO_PIN, ARCHIVO_REINICIO, PinLocal, VIGENCIA_REINICIO_MS } from '../src/main/pin'
import { MAX_FALLOS_PIN, limpiarPin, pinValido } from '@shared/pin'

const carpeta = () => mkdtemp(join(tmpdir(), 'pin-'))
const existe = (ruta: string) => stat(ruta).then(() => true, () => false)

describe('PIN de inicio', () => {
  it('es opcional: sin PIN no bloquea nada', async () => {
    const pin = new PinLocal(await carpeta())
    expect(await pin.estado()).toEqual({ configurado: false, bloqueado: false, restantes: MAX_FALLOS_PIN, pideActual: false })
  })

  it('valida y limpia el formato', () => {
    expect(pinValido('1234')).toBe(true)
    for (const malo of ['123', '12345', '12a4', 1234, null, ' 1234']) expect(pinValido(malo)).toBe(false)
    expect(limpiarPin('1a2-3 45')).toBe('1234')
  })

  it('guarda solo sal y hash (0600) y pide el PIN en el arranque siguiente', async () => {
    const dir = await carpeta()
    const a = new PinLocal(dir)
    await a.abrir() // entró con la contraseña
    expect((await a.crear('4821')).ok).toBe(true)
    expect((await a.estado()).bloqueado).toBe(false)
    const crudo = await readFile(join(dir, ARCHIVO_PIN), 'utf8')
    expect(crudo).not.toContain('4821')
    if (process.platform !== 'win32') expect((await stat(join(dir, ARCHIVO_PIN))).mode & 0o777).toBe(0o600)

    const b = new PinLocal(dir) // la app se cerró del todo y se volvió a abrir
    expect(await b.estado()).toMatchObject({ configurado: true, bloqueado: true, pideActual: true })
    expect((await b.desbloquear('0000')).ok).toBe(false)
    const r = await b.desbloquear('4821')
    expect(r.ok).toBe(true)
    expect(r.estado).toMatchObject({ bloqueado: false, restantes: MAX_FALLOS_PIN })
  })

  it('tras agotar los intentos avisa (se cierra la sesión) y la cuenta vuelve a cero', async () => {
    const dir = await carpeta()
    await new PinLocal(dir).crear('1111')
    const pin = new PinLocal(dir)
    for (let i = 1; i < MAX_FALLOS_PIN; i++) {
      const r = await pin.desbloquear('2222')
      expect(r).toMatchObject({ ok: false, estado: { restantes: MAX_FALLOS_PIN - i } })
      expect(r.ok === false && r.agotado).toBeFalsy()
    }
    // los fallos sobreviven a cerrar y abrir la app
    const otra = new PinLocal(dir)
    expect((await otra.estado()).restantes).toBe(1)
    const ultimo = await otra.desbloquear('2222')
    expect(ultimo.ok === false && ultimo.agotado).toBe(true)
    expect(await otra.estado()).toMatchObject({ bloqueado: true, restantes: MAX_FALLOS_PIN })
  })

  it('entrar con la contraseña desbloquea y deja quitarlo sin el actual (PIN olvidado)', async () => {
    const dir = await carpeta()
    await new PinLocal(dir).crear('5555')
    const pin = new PinLocal(dir)
    await pin.desbloquear('0000')
    await pin.cerrar() // «¿Olvidaste el PIN?» → cerrar sesión
    await pin.abrir() // entra con correo y contraseña
    expect(await pin.estado()).toMatchObject({ configurado: true, bloqueado: false, pideActual: false, restantes: MAX_FALLOS_PIN })
    expect((await pin.quitar(undefined)).ok).toBe(true)
    expect(await existe(join(dir, ARCHIVO_PIN))).toBe(false)
    expect((await new PinLocal(dir).estado()).bloqueado).toBe(false)
  })

  it('bloquear a mano pide el PIN otra vez; sin PIN no bloquea', async () => {
    const dir = await carpeta()
    const pin = new PinLocal(dir)
    expect(await pin.bloquear()).toMatchObject({ ok: false, estado: { bloqueado: false } })
    await pin.crear('1234')
    await pin.abrir()
    expect((await pin.bloquear()).estado).toMatchObject({ bloqueado: true, pideActual: true })
    expect((await pin.desbloquear('1234')).estado.bloqueado).toBe(false)
  })

  it('desbloqueado con el PIN, cambiarlo o quitarlo pide el actual', async () => {
    const dir = await carpeta()
    await new PinLocal(dir).crear('1357')
    const pin = new PinLocal(dir)
    await pin.desbloquear('1357')
    expect((await pin.estado()).pideActual).toBe(true)
    expect((await pin.cambiar('0000', '2468')).ok).toBe(false)
    expect((await pin.quitar(undefined)).ok).toBe(false)
    expect((await pin.cambiar('1357', '2468')).ok).toBe(true)
    const luego = new PinLocal(dir)
    expect((await luego.desbloquear('1357')).ok).toBe(false)
    expect((await luego.desbloquear('2468')).ok).toBe(true)
    expect((await luego.quitar('2468')).ok).toBe(true)
  })

  it('cerrar sesión vuelve a bloquear: pasar luego a una cuenta guardada pide su PIN', async () => {
    const dir = await carpeta()
    const pin = new PinLocal(dir)
    await pin.abrir()
    await pin.crear('9090')
    await pin.cerrar()
    expect((await pin.estado()).bloqueado).toBe(true)
  })

  it('el reinicio por cambio de cuenta no pide el PIN si la app estaba desbloqueada (marca de un solo uso y con caducidad)', async () => {
    const dir = await carpeta()
    const antes = new PinLocal(dir)
    await antes.abrir()
    await antes.crear('3141')
    await antes.recordarAlReiniciar()
    const despues = new PinLocal(dir)
    expect(await despues.estado()).toMatchObject({ bloqueado: false, pideActual: false })
    expect(await existe(join(dir, ARCHIVO_REINICIO))).toBe(false)
    expect((await new PinLocal(dir).estado()).bloqueado).toBe(true) // la marca ya se usó

    // bloqueada no deja marca
    const bloqueada = new PinLocal(dir)
    await bloqueada.recordarAlReiniciar()
    expect(await existe(join(dir, ARCHIVO_REINICIO))).toBe(false)

    // una marca vieja no vale
    await writeFile(join(dir, ARCHIVO_REINICIO), JSON.stringify({ creada: Date.now() - VIGENCIA_REINICIO_MS - 1 }))
    expect((await new PinLocal(dir).estado()).bloqueado).toBe(true)
  })

  it('no crea un segundo PIN encima ni acepta formatos malos', async () => {
    const pin = new PinLocal(await carpeta())
    expect((await pin.crear('12')).ok).toBe(false)
    expect((await pin.crear('1234')).ok).toBe(true)
    expect((await pin.crear('5678')).ok).toBe(false)
  })
})
