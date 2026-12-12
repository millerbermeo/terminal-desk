import { execFileSync } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { HOST_NATIVO_CHROME } from '../src/shared/chrome'
import { carpetaNativa, destinosNativos, instalarHostNativo, publicarSecreto, retirarSecreto } from '../src/main/chrome/nativo'

const ID = 'dlmeppiljbddiieclgjlbnheoboijgoj'

/** Lee una respuesta de native messaging: 4 bytes little-endian con la longitud + JSON. */
function leerMensaje(salida: Buffer): unknown {
  const n = salida.readUInt32LE(0)
  expect(salida.length).toBe(4 + n)
  return JSON.parse(salida.subarray(4).toString('utf8'))
}

describe('host nativo de la extensión de Chrome', () => {
  let dir = ''
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true })
    dir = ''
  })

  it('carpetas por sistema y destinos de cada navegador', () => {
    expect(carpetaNativa('linux', '/home/a', {})).toBe('/home/a/.config/odesk-chrome')
    expect(carpetaNativa('linux', '/home/a', { XDG_CONFIG_HOME: '/x' })).toBe('/x/odesk-chrome')
    expect(carpetaNativa('darwin', '/Users/a', {})).toBe('/Users/a/Library/Application Support/odesk-chrome')
    expect(destinosNativos('linux', '/home/a', {})).toContainEqual({ navegador: 'Chrome', carpeta: '/home/a/.config/google-chrome/NativeMessagingHosts' })
    expect(destinosNativos('darwin', '/Users/a', {})).toContainEqual({ navegador: 'Brave', carpeta: '/Users/a/Library/Application Support/BraveSoftware/Brave-Browser/NativeMessagingHosts' })
    expect(destinosNativos('win32', 'C:\\Users\\a', {})).toContainEqual({ navegador: 'Edge', registro: `HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\${HOST_NATIVO_CHROME}` })
  })

  it.skipIf(process.platform === 'win32')('registra el host solo en los navegadores con perfil y responde con los Odesk abiertos', async () => {
    dir = await mkdtemp(join(tmpdir(), "chrome-nativo con 'comilla-"))
    const carpeta = join(dir, 'odesk-chrome')
    const chrome = join(dir, 'google-chrome', 'NativeMessagingHosts')
    await mkdir(join(dir, 'google-chrome'))
    const hechos = await instalarHostNativo({
      carpeta,
      ids: [ID],
      destinos: [
        { navegador: 'Chrome', carpeta: chrome },
        { navegador: 'Brave', carpeta: join(dir, 'brave', 'NativeMessagingHosts') }
      ]
    })
    expect(hechos).toEqual(['Chrome'])
    expect(existsSync(join(dir, 'brave'))).toBe(false)
    const manifiesto = JSON.parse(await readFile(join(chrome, `${HOST_NATIVO_CHROME}.json`), 'utf8')) as Record<string, unknown>
    expect(manifiesto).toMatchObject({ name: HOST_NATIVO_CHROME, type: 'stdio', allowed_origins: [`chrome-extension://${ID}/`] })
    const host = String(manifiesto.path)
    expect(statSync(host).mode & 0o777).toBe(0o700)

    expect(leerMensaje(execFileSync(host, [`chrome-extension://${ID}/`], { input: Buffer.from([2, 0, 0, 0, 123, 125]) }))).toEqual({ odesks: [] })

    await publicarSecreto(carpeta, 47615, 'secreto-uno')
    await publicarSecreto(carpeta, 47617, 'sécreto-dos')
    expect(statSync(join(carpeta, 'odesk-47615.json')).mode & 0o777).toBe(0o600)
    expect(leerMensaje(execFileSync(host))).toEqual({
      odesks: [
        { puerto: 47615, secreto: 'secreto-uno' },
        { puerto: 47617, secreto: 'sécreto-dos' }
      ]
    })
    retirarSecreto(carpeta, 47615)
    retirarSecreto(carpeta, 47615) // ya no está: no lanza
    expect(leerMensaje(execFileSync(host))).toEqual({ odesks: [{ puerto: 47617, secreto: 'sécreto-dos' }] })
  })
})
