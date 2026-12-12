// Prueba REAL (opt-in): Playwright MCP + Chromium de verdad. `ODESK_PW_REAL=1 pnpm exec vitest run tests/sesiones-navegador-real.test.ts`
// Una conversación inicia sesión, Odesk guarda las cookies por CDP y el navegador de otra conversación arranca con ellas.
import { createServer } from 'node:http'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { expect, it } from 'vitest'
import { conServidoresDeSerie, navegadorCompartido, puertoNavegador } from '../src/main/core/mcp/config'
import { SesionesNavegador } from '../src/main/core/mcp/sesiones-navegador'

const texto = (r: unknown): string => ((r as { content: { text?: string }[] }).content ?? []).map((x) => x.text ?? '').join('\n')

it.runIf(process.env.ODESK_PW_REAL === '1')('las sesiones de una conversación llegan al navegador de la siguiente', async () => {
  const web = createServer((req, res) => {
    if (req.url === '/login') {
      res.setHeader('Set-Cookie', ['sid=SECRETO123; Path=/; Max-Age=3600; HttpOnly', 'pref=oscuro; Path=/'])
      res.end('<h1>dentro</h1>')
      return
    }
    res.setHeader('content-type', 'text/html')
    res.end(`<h1 id="c">${req.headers.cookie ?? 'SIN-COOKIE'}</h1>`)
  }).listen(0, '127.0.0.1')
  await new Promise((r) => web.once('listening', r))
  const base = `http://127.0.0.1:${(web.address() as { port: number }).port}`
  const dir = await mkdtemp(join(tmpdir(), 'pwses-'))
  const ses = new SesionesNavegador({ dir })
  const abrir = async (clave: string): Promise<Client> => {
    const s = await navegadorCompartido(conServidoresDeSerie({ servidores: {} }).servidores, clave, dir, await ses.rutaParaNavegador())
    const c = new Client({ name: 'prueba', version: '1' })
    await c.connect(new StdioClientTransport({ command: 'npx', args: [...s.playwright!.args, '--headless'], cwd: s.playwright!.cwd!, stderr: 'ignore' }))
    return c
  }
  const cabecera = async (c: Client): Promise<string> => {
    await c.callTool({ name: 'browser_navigate', arguments: { url: `${base}/` } })
    return texto(await c.callTool({ name: 'browser_evaluate', arguments: { function: "() => document.querySelector('#c').textContent" } }))
  }
  const a = await abrir('conv-A')
  const b = { c: undefined as Client | undefined }
  try {
    await a.callTool({ name: 'browser_navigate', arguments: { url: `${base}/login` } })
    expect(await ses.capturar('conv-A', puertoNavegador('conv-A'))).toBe(true)
    expect((await ses.resumen()).cookies).toBe(2)
    b.c = await abrir('conv-B')
    const h = await cabecera(b.c)
    expect(h).toContain('sid=SECRETO123')
    expect(h).toContain('pref=oscuro')
    // Cerrar sesión (borrar una cookie) en A también se guarda.
    await a.callTool({ name: 'browser_evaluate', arguments: { function: "() => { document.cookie = 'pref=; Max-Age=0; Path=/' }" } })
    await ses.capturar('conv-A', puertoNavegador('conv-A'))
    expect((await ses.leerEstado()).cookies.map((c) => c.name)).toEqual(['sid'])
  } finally {
    await a.close()
    await b.c?.close()
    ses.detener()
    web.close()
  }
  expect(await ses.capturar('conv-A', puertoNavegador('conv-A'))).toBe(false) // navegador cerrado
}, 200_000)
