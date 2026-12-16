import { mkdtempSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { EstadoComando } from '../src/shared/arranque'
import { claveServicio, type TunelNgrok } from '../src/shared/ngrok'
import { AjustesNgrok } from '../src/main/ngrok/ajustes'
import { AlmacenCuentasNgrok } from '../src/main/ngrok/cuentas'
import { motorSdk, type MotorNgrok } from '../src/main/ngrok/motor'
import { ServicioNgrok } from '../src/main/ngrok/servicio'
import { destinoLocal } from '../src/main/puertos'

/**
 * Contra ngrok de verdad (publica en internet un servidor local temporal unos segundos). Se omite salvo que se pida:
 * `ODESK_NGROK_REAL=1 NGROK_AUTHTOKEN=<token> pnpm exec vitest run tests/ngrok-real.test.ts`
 * Con el plan gratis, la cuenta no puede tener otra sesión abierta a la vez (el programa ngrok, otro equipo…).
 */
const TOKEN = process.env.NGROK_AUTHTOKEN
const ACTIVA = process.env.ODESK_NGROK_REAL === '1' && !!TOKEN
const P = 'proyecto-real'

const esperar = async (cond: () => boolean, ms: number): Promise<void> => {
  const fin = Date.now() + ms
  while (!cond()) {
    if (Date.now() > fin) throw new Error('tiempo agotado esperando la condición')
    await new Promise((r) => setTimeout(r, 50))
  }
}

/** El motor de verdad, contando sesiones: cada conexión, cierre y corte sale en la consola. */
function motorContado(): MotorNgrok {
  const real = motorSdk('0.0.0-prueba')
  let n = 0
  return {
    async conectar(token, avisos) {
      const id = ++n
      console.log(`[ngrok real] sesión #${id}: conectando`)
      try {
        const s = await real.conectar(token, { ...avisos, alDesconectar: (e) => (console.log(`[ngrok real] sesión #${id}: corte (${e})`), avisos.alDesconectar(e)) })
        console.log(`[ngrok real] sesión #${id}: conectada`)
        return {
          abrir: (op) => s.abrir(op),
          cerrar: async () => {
            console.log(`[ngrok real] sesión #${id}: cerrando`)
            await s.cerrar()
            console.log(`[ngrok real] sesión #${id}: cerrada`)
          }
        }
      } catch (e) {
        console.log(`[ngrok real] sesión #${id}: ${(e as { errorCode?: string }).errorCode ?? (e as Error).message}`)
        throw e
      }
    }
  }
}

/** Servidor local que responde con una marca propia (para saber que lo que llega por ngrok es él). */
function servidorLocal(marca: string, host: string): Promise<{ server: Server; puerto: number }> {
  return new Promise((ok) => {
    const server = createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' })
      res.end(`${marca} ${req.method} ${req.url}`)
    })
    server.listen(0, host, () => ok({ server, puerto: (server.address() as { port: number }).port }))
  })
}

describe.skipIf(!ACTIVA)('ngrok real', () => {
  const marca = `odesk-${Date.now().toString(36)}`
  let api: { server: Server; puerto: number }
  let web: { server: Server; puerto: number }
  let servicio: ServicioNgrok
  const avisos: TunelNgrok[] = []
  const estado: Record<string, EstadoComando> = {}
  let cuentaId = ''

  beforeAll(async () => {
    api = await servidorLocal(`${marca}-api`, '127.0.0.1')
    web = await servidorLocal(`${marca}-web`, '::1') // como Vite cuando solo escucha en `localhost` = ::1
    const dir = mkdtempSync(join(tmpdir(), 'odesk-ngrok-real-'))
    const cuentas = new AlmacenCuentasNgrok(join(dir, 'cuentas.json'), { disponible: () => true, cifrar: (t) => Buffer.from(t).toString('base64'), descifrar: (c) => Buffer.from(c, 'base64').toString() })
    const puertos: Record<string, number> = { api: api.puerto, web: web.puerto }
    servicio = new ServicioNgrok({
      motor: motorContado(),
      cuentas,
      ajustes: new AjustesNgrok(join(dir, 'servicios.json')),
      servicio: async (_p, c) => ({ puerto: puertos[c]!, ...(estado[c] ? { estado: estado[c] } : {}) }),
      destinoDe: (p) => destinoLocal(p),
      alEstado: (t) => avisos.push(t)
    })
    const r = await cuentas.guardar({ nombre: 'Este PC', token: TOKEN! })
    if (!r.ok) throw new Error(r.mensaje)
    cuentaId = r.valor[0]!.id
  })

  afterAll(async () => {
    await servicio?.cerrarTodo()
    api?.server.close()
    web?.server.close()
  })

  const tunel = (c: string): TunelNgrok | undefined => servicio.tunelesDe(P).find((t) => claveServicio(t.proyectoId, t.comandoId) === claveServicio(P, c))
  const pedir = async (url: string): Promise<{ status: number; texto: string }> => {
    const r = await fetch(`${url}/hola?x=1`, { headers: { 'ngrok-skip-browser-warning': '1' } })
    return { status: r.status, texto: await r.text() }
  }

  it('comprueba el token', async () => {
    expect(await servicio.probarCuenta(cuentaId)).toEqual({ ok: true, valor: true })
  }, 40_000)

  it('publica al quedar listo y lo que llega por la URL pública es el servidor local', async () => {
    expect((await servicio.ajustar(P, 'api', { cuentaId, exponer: true })).ok).toBe(true)
    estado.api = 'listo'
    servicio.alEstadoArranque({ proyectoId: P, comandoId: 'api', estado: 'listo', desde: Date.now() })
    await esperar(() => tunel('api')?.estado === 'abierto' || tunel('api')?.estado === 'error', 40_000)
    expect(tunel('api')?.mensaje).toBeUndefined()
    const url = tunel('api')!.url!
    expect(url).toMatch(/^https:\/\//)
    console.log(`[ngrok real] api publicada en ${url}`)
    expect(await pedir(url)).toEqual({ status: 200, texto: `${marca}-api GET /hola?x=1` })
  }, 60_000)

  it('un segundo servicio sin dominio con la misma cuenta se rechaza (si no, ngrok le quitaría las visitas al primero)', async () => {
    await servicio.ajustar(P, 'web', { cuentaId, exponer: false })
    estado.web = 'listo'
    const r = await servicio.abrir(P, 'web')
    expect(r.ok ? '' : r.mensaje).toContain('ya lo usa')
    console.log(`[ngrok real] segundo servicio en la misma cuenta: ${r.ok ? 'abierto' : r.mensaje}`)
    expect(await pedir(tunel('api')!.url!)).toEqual({ status: 200, texto: `${marca}-api GET /hola?x=1` }) // el primero sigue intacto
  }, 60_000)

  it('a un servidor que solo escucha en ::1 también se llega (con la URL libre)', async () => {
    const url = tunel('api')!.url!
    await servicio.cerrar(P, 'api')
    const r = await servicio.abrir(P, 'web')
    expect(r.ok && r.valor.url).toBe(url)
    expect(await pedir(url)).toEqual({ status: 200, texto: `${marca}-web GET /hola?x=1` })
    await servicio.cerrar(P, 'web')
    await servicio.abrir(P, 'api') // vuelve a publicar «api» para la última prueba
    await esperar(() => tunel('api')?.estado === 'abierto' || tunel('api')?.estado === 'error', 40_000)
    expect(tunel('api')?.mensaje).toBeUndefined()
  }, 90_000)

  it('al detenerse el servicio se cierra el túnel y la URL deja de servirlo', async () => {
    const url = tunel('api')!.url!
    estado.api = 'detenido'
    servicio.alEstadoArranque({ proyectoId: P, comandoId: 'api', estado: 'detenido', desde: Date.now() })
    await esperar(() => tunel('api') === undefined, 10_000)
    await new Promise((r) => setTimeout(r, 1500))
    const despues = await pedir(url)
    expect(despues.texto).not.toContain(`${marca}-api`)
    console.log(`[ngrok real] tras cerrar: HTTP ${despues.status}`)
    expect(servicio.tunelesDe()).toEqual([])
  }, 30_000)

  it('sin gracia, cuatro aperturas seguidas: el ERR_NGROK_108 pasajero de ngrok se reintenta solo', async () => {
    await servicio.cerrarTodo() // suelta la sesión ociosa de las pruebas anteriores
    const avisosRapido: TunelNgrok[] = []
    const rapido = new ServicioNgrok(
      {
        motor: motorContado(),
        cuentas: (servicio as unknown as { deps: { cuentas: AlmacenCuentasNgrok } }).deps.cuentas,
        ajustes: (servicio as unknown as { deps: { ajustes: AjustesNgrok } }).deps.ajustes,
        servicio: async () => ({ puerto: api.puerto, nombre: 'api', estado: 'listo' }),
        destinoDe: (p) => destinoLocal(p),
        alEstado: (t) => avisosRapido.push(t)
      },
      { graciaMs: 0 }
    )
    for (let i = 1; i <= 4; i++) {
      const t0 = Date.now()
      const r = await rapido.abrir(P, 'api')
      expect(r.ok ? '' : r.mensaje).toBe('')
      expect(await pedir(r.ok ? r.valor.url! : '')).toEqual({ status: 200, texto: `${marca}-api GET /hola?x=1` })
      console.log(`[ngrok real] apertura ${i}: ${Date.now() - t0} ms`)
      await rapido.cerrar(P, 'api')
      await new Promise((r) => setTimeout(r, 50)) // pasa la gracia (0 ms)
    }
    const reintentos = avisosRapido.filter((a) => a.mensaje?.includes('reintentando')).length
    console.log(`[ngrok real] avisos de «reintentando»: ${reintentos}`)
    await rapido.cerrarTodo()
  }, 180_000)
})
