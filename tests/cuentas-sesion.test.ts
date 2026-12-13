import { mkdtemp } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ClienteServidor, ErrorServidor } from '../src/main/servidor/cliente'

const cifrador = { disponible: () => true, cifrar: (t: string) => `c:${t}`, descifrar: (t: string) => t.slice(2) }
const USUARIOS: Record<string, string> = { 'a@x.co': 'id-a', 'b@x.co': 'id-b' }
const vencidos = new Set<string>()

let api: Server
let url: string
beforeAll(async () => {
  delete process.env.ODESK_API_URL
  api = createServer((req, res) => {
    const json = (c: number, o: unknown): void => void res.writeHead(c, { 'content-type': 'application/json' }).end(JSON.stringify(o))
    const token = (req.headers.authorization ?? '').replace('Bearer ', '')
    if (req.url === '/auth/login') {
      let cuerpo = ''
      req.on('data', (d) => (cuerpo += d))
      req.on('end', () => {
        const email = (JSON.parse(cuerpo) as { email: string }).email
        json(200, { token: `jwt-${email}`, usuario: { id: USUARIOS[email], email } })
      })
      return
    }
    if (req.url === '/auth/me') {
      const email = token.replace('jwt-', '')
      if (vencidos.has(token) || !USUARIOS[email]) return json(401, { message: 'Unauthorized' })
      return json(200, { id: USUARIOS[email], email })
    }
    if (req.url === '/lenta') return void setTimeout(() => json(401, { message: 'Unauthorized' }), 150)
    if (req.url === '/auth/logout') return void res.writeHead(204).end()
    json(404, {})
  })
  await new Promise<void>((ok) => api.listen(0, '127.0.0.1', ok))
  url = `http://127.0.0.1:${(api.address() as AddressInfo).port}`
})
afterAll(() => new Promise<void>((ok) => api.close(() => ok())))

async function cliente(): Promise<ClienteServidor> {
  const c = new ClienteServidor(url)
  c.configurar(join(await mkdtemp(join(tmpdir(), 'ses-')), 'sesion.json'), cifrador)
  return c
}

describe('varias cuentas con sesión en el mismo equipo', () => {
  it('entrar con otra cuenta conserva la anterior y se puede volver a ella', async () => {
    const c = await cliente()
    await c.iniciar('a@x.co', 'p')
    await c.iniciar('b@x.co', 'p')
    expect((await c.estado()).email).toBe('b@x.co')
    expect(await c.cuentasGuardadas()).toEqual([
      { email: 'a@x.co', activa: false },
      { email: 'b@x.co', activa: true }
    ])
    const e = await c.cambiarA('A@X.co')
    expect(e).toMatchObject({ activa: true, email: 'a@x.co', usuarioId: 'id-a' })
    expect((await c.cuentasGuardadas()).find((x) => x.activa)?.email).toBe('a@x.co')
  })

  it('una cuenta con la sesión vencida se quita y la actual no cambia', async () => {
    const c = await cliente()
    await c.iniciar('a@x.co', 'p')
    await c.iniciar('b@x.co', 'p')
    vencidos.add('jwt-a@x.co')
    let perdidas = 0
    c.alPerderSesion = () => void perdidas++
    await expect(c.cambiarA('a@x.co')).rejects.toBeInstanceOf(ErrorServidor)
    expect(perdidas).toBe(0) // la sesión de este equipo sigue: la interfaz no debe volver al acceso (cerraba las terminales)
    expect((await c.estado()).email).toBe('b@x.co')
    expect(await c.cuentasGuardadas()).toEqual([{ email: 'b@x.co', activa: true }])
    vencidos.clear()
  })

  it('un 401 de una petición hecha con el token anterior no cierra la sesión nueva', async () => {
    const c = await cliente()
    await c.iniciar('a@x.co', 'p')
    let perdidas = 0
    c.alPerderSesion = () => void perdidas++
    const vieja = c.get('/lenta').catch((e: Error) => e.name) // sale con el token de a@x.co y responde 401 más tarde
    await new Promise((r) => setTimeout(r, 30))
    await c.iniciar('b@x.co', 'p')
    expect(await vieja).toBe('ErrorSesion')
    expect(await c.estado()).toMatchObject({ activa: true, email: 'b@x.co' })
    expect(perdidas).toBe(0)
  })

  it('varias peticiones a la vez con el token vencido cierran solo esa cuenta, no las demás guardadas', async () => {
    const c = await cliente()
    await c.iniciar('a@x.co', 'p')
    await c.iniciar('b@x.co', 'p')
    let perdidas = 0
    c.alPerderSesion = () => void perdidas++
    vencidos.add('jwt-b@x.co')
    await Promise.allSettled([c.get('/auth/me'), c.get('/auth/me'), c.get('/auth/me')])
    expect(perdidas).toBe(1)
    expect((await c.cuentasGuardadas()).map((x) => x.email)).toEqual(['a@x.co'])
    // cerrar una sesión que el servidor ya había cerrado tampoco se lleva la otra
    await c.iniciar('b@x.co', 'p')
    await c.cerrar()
    expect((await c.cuentasGuardadas()).map((x) => x.email)).toEqual(['a@x.co'])
  })

  it('lee del propio token de quién es la sesión guardada', async () => {
    const c = await cliente()
    expect(await c.idDeSesion()).toBeUndefined()
    const token = `x.${Buffer.from(JSON.stringify({ sub: 'id-ñ' })).toString('base64url')}.y`
    ;(c as unknown as { token: string }).token = token
    expect(await c.idDeSesion()).toBe('id-ñ')
  })

  it('cerrar en todos los equipos falla si el servidor no responde: no dice que lo hizo', async () => {
    const c = await cliente()
    await c.iniciar('a@x.co', 'p')
    await expect(c.cerrarTodas()).rejects.toBeInstanceOf(ErrorServidor) // este servidor no conoce esa ruta
    expect((await c.estado()).activa).toBe(true)
  })

  it('cambiar a una cuenta que no existe no toca nada', async () => {
    const c = await cliente()
    await c.iniciar('a@x.co', 'p')
    await expect(c.cambiarA('z@x.co')).rejects.toThrow(/ya no está guardada/)
    expect((await c.estado()).email).toBe('a@x.co')
  })

  it('quitar la activa cierra sesión y deja la otra guardada; quitar otra solo la olvida', async () => {
    const c = await cliente()
    await c.iniciar('a@x.co', 'p')
    await c.iniciar('b@x.co', 'p')
    await c.quitarGuardada('a@x.co')
    expect(await c.cuentasGuardadas()).toEqual([{ email: 'b@x.co', activa: true }])
    await c.iniciar('a@x.co', 'p')
    const s = await c.quitarGuardada('a@x.co') // la activa
    expect(s.activa).toBe(false)
    expect(await c.cuentasGuardadas()).toEqual([{ email: 'b@x.co', activa: false }])
  })
})
