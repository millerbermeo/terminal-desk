// Prueba REAL (opt-in, abre una ventana): `ODESK_PW_REAL=1 pnpm exec vitest run tests/navegador-ajuste-real.test.ts`
// browser_resize fija el tamaño mientras la IA trabaja; al acabar el turno o al cambiar la ventana, la página se adapta otra vez.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createServer as createServerHttps } from 'node:https'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { expect, it } from 'vitest'
import { conServidoresDeSerie, navegadorCompartido, puertoNavegador } from '../src/main/core/mcp/config'
import { avisarFinTurno } from '../src/main/core/mcp/navegador-ajuste'

const dormir = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

it.runIf(process.env.ODESK_PW_REAL === '1')('la página vuelve a adaptarse a la ventana tras browser_resize', async () => {
  const web = createServer((_req, res) => {
    res.setHeader('content-type', 'text/html')
    res.end('<!doctype html><title>ajuste</title><h1>hola</h1>')
  }).listen(0, '127.0.0.1')
  await new Promise((r) => web.once('listening', r))
  const puertoWeb = (web.address() as { port: number }).port
  const dir = await mkdtemp(join(tmpdir(), 'pwajuste-'))
  const clave = `ajuste-${Date.now()}`
  const [llave, cert] = [join(dir, 'k.pem'), join(dir, 'c.pem')]
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', llave, '-out', cert, '-days', '1', '-subj', '/CN=x'], { stdio: 'ignore' })
  const segura = createServerHttps({ key: readFileSync(llave), cert: readFileSync(cert) }, (_req, res) => res.end('<!doctype html><title>segura</title>')).listen(0, '127.0.0.1')
  await new Promise((r) => segura.once('listening', r))
  const s = await navegadorCompartido(conServidoresDeSerie({ servidores: {} }).servidores, clave, dir)
  const c = new Client({ name: 'prueba', version: '1' })
  await c.connect(new StdioClientTransport({ command: 'npx', args: s.playwright!.args, cwd: s.playwright!.cwd!, env: process.env as Record<string, string>, stderr: 'ignore' }))
  const llamar = async (name: string, args: Record<string, unknown>): Promise<string> => {
    const r = (await c.callTool({ name, arguments: args })) as { isError?: boolean; content: { text?: string }[] }
    const t = r.content.map((x) => x.text ?? '').join('\n')
    if (r.isError) throw new Error(t)
    return t
  }
  const ancho = async (): Promise<number> => Number(/ancho=(\d+)/.exec(await llamar('browser_evaluate', { function: "() => 'ancho=' + innerWidth" }))![1])
  /** Cambia la ventana como lo haría la persona (otra conexión CDP). */
  const ventana = async (bounds: Record<string, unknown>): Promise<void> => {
    const { webSocketDebuggerUrl } = (await (await fetch(`http://127.0.0.1:${puertoNavegador(clave)}/json`)).json()).find((t: { type: string }) => t.type === 'page')
    const ws = new WebSocket(webSocketDebuggerUrl)
    await new Promise((r) => (ws.onopen = r))
    const pedir = (id: number, method: string, params = {}): Promise<{ result: { windowId: number } }> =>
      new Promise((r) => {
        ws.addEventListener('message', (m) => JSON.parse(String(m.data)).id === id && r(JSON.parse(String(m.data))))
        ws.send(JSON.stringify({ id, method, params }))
      })
    const { windowId } = (await pedir(1, 'Browser.getWindowForTarget')).result
    await pedir(2, 'Browser.setWindowBounds', { windowId, bounds })
    ws.close()
  }
  try {
    // certificado autofirmado en red local: carga sin aviso
    expect(await llamar('browser_navigate', { url: `https://127.0.0.1:${(segura.address() as { port: number }).port}/` })).toContain('segura')
    await llamar('browser_navigate', { url: `http://127.0.0.1:${puertoWeb}/` })
    await dormir(1500)
    const natural = await ancho()
    expect(natural).not.toBe(390)

    await llamar('browser_resize', { width: 390, height: 844 })
    await dormir(2500)
    expect(await ancho()).toBe(390) // mientras la IA trabaja se respeta

    await avisarFinTurno(clave, dir)
    await dormir(1500)
    expect(await ancho()).toBe(natural)
    await llamar('browser_navigate', { url: `http://localhost:${puertoWeb}/` }) // otro origen: Playwright no lo vuelve a fijar
    expect(await ancho()).toBe(natural)

    await llamar('browser_resize', { width: 1440, height: 900 })
    await dormir(1200)
    expect(await ancho()).toBe(1440)
    await ventana({ width: 820, height: 700 })
    await dormir(2500)
    const tras = await ancho()
    expect(tras).toBeLessThanOrEqual(820)
    await ventana({ width: 1000, height: 700 })
    await dormir(1000)
    expect(await ancho()).toBeGreaterThan(tras) // y sigue a la ventana en directo
  } finally {
    await c.close()
    web.close()
    segura.close()
  }
}, 120_000)
