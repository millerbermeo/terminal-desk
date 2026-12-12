/**
 * Prueba de punta a punta: un mensaje del Asistente (escrito o elegido en los botones de acción ```acciones de la respuesta)
 * llega UNA sola vez al CLI, aunque se pulse rápido dos veces o se dé Intro dos veces. Electron real, `claude` falso persistente
 * (stream-json, como el real: un proceso para toda la conversación) que anota cada mensaje recibido. API mínima en memoria,
 * HOME temporal; borra todo al terminar.
 *   pnpm build && pnpm e2e:asistente-doble        (E2E_CAPTURA=<png> guarda una captura del chat)
 */
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createServer as servidorTcp } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const APP = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const RAIZ = join(tmpdir(), `odesk-e2e-doble-${Date.now()}`)
const CDP = 9318
const dormir = (ms) => new Promise((r) => setTimeout(r, ms))
let fallos = 0
const paso = (t, ok, extra = '') => {
  console.log(`${ok ? 'OK   ' : 'FALLO'} ${t}${extra && !ok ? ' — ' + String(extra).slice(0, 500) : ''}`)
  if (!ok) fallos++
}
const hasta = async (cond, ms = 15000) => {
  const fin = Date.now() + ms
  while (Date.now() < fin) {
    if (await cond().catch(() => false)) return true
    await dormir(80)
  }
  return false
}
const abierto = (puerto) => new Promise((r) => { const s = servidorTcp().once('error', () => r(true)).listen(puerto, '127.0.0.1', () => s.close(() => r(false))) })

// ───────── API mínima
const EMAIL = 'e2e-doble@desk.local'
const proyectos = []
const api = createServer((req, res) => {
  const responder = (c, cuerpo) => {
    res.writeHead(c, { 'content-type': 'application/json' })
    res.end(cuerpo === undefined ? undefined : JSON.stringify(cuerpo))
  }
  const cuerpo = () => new Promise((r) => { const t = []; req.on('data', (x) => t.push(x)); req.on('end', () => r(JSON.parse(Buffer.concat(t).toString() || '{}'))) })
  if (req.url === '/auth/login') return responder(200, { token: 'token-falso', usuario: { id: 'u1', email: EMAIL } })
  const ruta = (req.url ?? '').split('?')[0]
  if (ruta === '/projects' && req.method === 'GET') return responder(200, { groups: [], projects: proyectos.map((p) => ({ id: p.id, name: p.name, repo: null, groupId: null })) })
  if (ruta === '/projects' && req.method === 'POST') return void cuerpo().then((c) => { const p = { id: randomUUID(), name: c.name }; proyectos.push(p); responder(201, { id: p.id, name: p.name, repo: null, groupId: null }) })
  const uno = /^\/projects\/([^/?]+)$/.exec(ruta)
  if (uno && req.method === 'GET') { const p = proyectos.find((x) => x.id === uno[1]); return p ? responder(200, { id: p.id, name: p.name, repo: null, groupId: null }) : responder(404, { message: 'no existe' }) }
  if (ruta.startsWith('/agentes') && req.method === 'GET') return responder(200, { resources: [], activations: [] })
  if (ruta.startsWith('/arranque') && req.method === 'GET') return responder(200, { commands: [] })
  if (process.env.DEPURAR_API) console.error('API sin implementar:', req.method, req.url)
  responder(404, { message: 'no implementado' })
})
await new Promise((r) => api.listen(0, '127.0.0.1', r))
const URL_API = `http://127.0.0.1:${api.address().port}`

// ───────── `claude` falso persistente: anota cada mensaje de usuario y responde con botones de acción.
const home = join(RAIZ, 'home')
const BIN = join(RAIZ, 'bin')
const VOLCADO = join(RAIZ, 'claude.jsonl')
mkdirSync(join(home, '.odesk-agent'), { recursive: true })
mkdirSync(join(home, '.claude'), { recursive: true })
mkdirSync(BIN, { recursive: true })
writeFileSync(
  join(BIN, 'claude'),
  `#!/usr/bin/env node
const fs = require('node:fs')
const a = process.argv.slice(2)
const anota = (o) => fs.appendFileSync(${JSON.stringify(VOLCADO)}, JSON.stringify({ pid: process.pid, ...o }) + '\\n')
if (a[0] === '--version') { console.log('9.9.9 (Claude Code)'); process.exit(0) }
if (a[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'e2e@desk.local' })); process.exit(0) }
if (a.includes('--no-session-persistence')) {
  let t = ''; process.stdin.on('data', (d) => (t += d)); process.stdin.on('end', () => { console.log(JSON.stringify({ is_error: false, result: 'Título e2e' })); process.exit(0) })
  return
}
const sid = a.includes('--resume') ? a[a.indexOf('--resume') + 1] : 'ses-' + process.pid
const l = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
let iniciado = false, entrada = '', n = 0
const ACCIONES = (k) => '\\n\\n\`\`\`acciones\\n' + JSON.stringify([{ etiqueta: 'Seguir ' + k, mensaje: 'Sigue con la fase ' + k }, { etiqueta: 'Parar ' + k, mensaje: 'Para aquí ' + k }]) + '\\n\`\`\`'
function recibir(m) {
  if (!iniciado) { iniciado = true; l({ type: 'system', subtype: 'init', session_id: sid, model: 'claude-sonnet-5-5' }) }
  if (m.type === 'control_request') return l({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } })
  if (m.type !== 'user') return
  const texto = typeof m.message.content === 'string' ? m.message.content : JSON.stringify(m.message.content)
  anota({ usuario: texto.slice(-200), uuid: m.uuid })
  l({ type: 'user', uuid: m.uuid, session_id: sid, message: m.message })
  const k = ++n
  const respuesta = 'Hecho el paso ' + k + '.' + ACCIONES(k)
  setTimeout(() => {
    l({ type: 'assistant', session_id: sid, parent_tool_use_id: null, message: { model: 'claude-sonnet-5-5', usage: { input_tokens: 5, output_tokens: 2 }, content: [{ type: 'text', text: respuesta }] } })
    l({ type: 'result', subtype: 'success', is_error: false, session_id: sid, result: respuesta, usage: { input_tokens: 5, output_tokens: 2 }, modelUsage: { 'claude-sonnet-5-5': { inputTokens: 5, outputTokens: 2, costUSD: 0.001, contextWindow: 200000 } } })
  }, 700)
}
process.stdin.on('data', (d) => { entrada += d; let i; while ((i = entrada.indexOf('\\n')) >= 0) { const x = entrada.slice(0, i); entrada = entrada.slice(i + 1); if (x.trim()) recibir(JSON.parse(x)) } })
process.stdin.on('end', () => process.exit(0))
`
)
chmodSync(join(BIN, 'claude'), 0o755)
const recibidos = () => (existsSync(VOLCADO) ? readFileSync(VOLCADO, 'utf8').split('\n').filter(Boolean).map((x) => JSON.parse(x)).filter((x) => x.usuario !== undefined) : [])
const veces = (texto) => recibidos().filter((x) => x.usuario.includes(texto)).length

// ───────── Odesk real (proceso persistente del CLI, como en el uso normal)
const entorno = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'ELECTRON_RUN_AS_NODE' && k !== 'ODESK_PROCESO_POR_TURNO'))
await hasta(async () => !(await abierto(CDP)), 15000)
const proc = spawn(join(APP, 'node_modules/.bin/electron'), ['.', `--remote-debugging-port=${CDP}`], {
  cwd: APP,
  stdio: process.env.DEPURAR ? 'inherit' : 'ignore',
  env: { ...entorno, HOME: home, PATH: `${BIN}:${process.env.PATH}`, ODESK_API_URL: URL_API, ODESK_PERMITIR_HTTP: '1', ODESK_SIN_CAVEMAN: '1', ODESK_SIN_PLAYWRIGHT: '1' }
})
async function limpiar() {
  proc.kill('SIGTERM')
  api.close()
  await dormir(1500)
  try { proc.kill('SIGKILL') } catch { /* ya terminó */ }
  if (!process.env.CONSERVAR) rmSync(RAIZ, { recursive: true, force: true })
}
process.on('SIGINT', () => void limpiar().then(() => process.exit(1)))

try {
  let pagina
  for (let i = 0; i < 80 && !pagina; i++) {
    await dormir(500)
    try { pagina = (await (await fetch(`http://localhost:${CDP}/json`)).json()).find((t) => t.type === 'page' && !t.url.includes('navegador=')) } catch { /* aún arrancando */ }
  }
  if (!pagina) throw new Error('electron no arrancó')
  const ws = new WebSocket(pagina.webSocketDebuggerUrl)
  await new Promise((r) => (ws.onopen = r))
  let n = 0
  const esp = new Map()
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && esp.has(d.id)) { esp.get(d.id)(d); esp.delete(d.id) } }
  const cdp = (method, params = {}) => new Promise((r) => { const id = ++n; esp.set(id, r); ws.send(JSON.stringify({ id, method, params })) })
  await cdp('Page.bringToFront')
  await cdp('Emulation.setFocusEmulationEnabled', { enabled: true })
  await dormir(1500)
  const ev = async (expr) => {
    const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
    if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails).slice(0, 500))
    return r.result.result.value
  }
  const tecla = async (key, code, vk) => {
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, ...(key === 'Enter' ? { text: '\r' } : {}) })
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk })
  }
  const intro = () => tecla('Enter', 'Enter', 13)
  /** Clic real (eventos de ratón de Chromium) en el centro del elemento; `clics` > 1 = pulsaciones seguidas sin esperar. */
  const clicReal = async (selector, clics = 1) => {
    const c = await ev(`(() => { const b = ${selector}; if (!b) return null; b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
    if (!c) return false
    for (let i = 1; i <= clics; i++) {
      await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: c.x, y: c.y, button: 'left', clickCount: i })
      await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: c.x, y: c.y, button: 'left', clickCount: i })
    }
    return true
  }
  const campo = `[...document.querySelectorAll('.ag-entrada textarea')].find((t) => t.offsetParent)`
  const escribir = async (texto) => {
    await ev(`(() => { const t = ${campo}; t.focus(); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(t, ${JSON.stringify(texto)}); t.dispatchEvent(new Event('input', { bubbles: true })) })()`)
    await dormir(150)
  }
  const burbujas = (texto) => ev(`[...document.querySelectorAll('.ag-usuario')].filter((b) => b.offsetParent && b.textContent.includes(${JSON.stringify(texto)})).length`)
  const botonAccion = (etiqueta) => `[...document.querySelectorAll('.md-accion')].find((b) => b.offsetParent && b.textContent.trim() === ${JSON.stringify(etiqueta)})`
  const respondido = (k) => hasta(async () => (await ev(`document.body.innerText.includes('Hecho el paso ${k}.')`)) && (await ev(`Boolean(${botonAccion('Seguir ' + k)}) && !${botonAccion('Seguir ' + k)}.disabled`)), 20000)

  const login = await ev(`window.api.sesion.iniciar({email:${JSON.stringify(EMAIL)},password:'x'})`)
  paso('entra con el API de prueba', login.ok === true, login.mensaje)
  await ev('location.reload()').catch(() => undefined)
  await dormir(500)
  await hasta(async () => ev(`Boolean(document.querySelector('.sidebar'))`), 20000)
  await ev(`[...document.querySelectorAll('.sidebar button')].find((b) => b.textContent.trim().startsWith('Asistente'))?.click()`)
  paso('abre el Asistente', await hasta(async () => ev(`Boolean(${campo})`), 10000))

  // 1. Mensaje escrito + Intro dos veces seguidas
  await escribir('Primer mensaje e2e')
  await intro()
  await intro()
  paso('responde al primer mensaje con botones de acción', await respondido(1), await ev('document.body.innerText.slice(-600)'))
  await dormir(800)
  paso('Intro dos veces: el CLI recibe el mensaje una sola vez', veces('Primer mensaje e2e') === 1, JSON.stringify(recibidos()))
  paso('…y el chat lo muestra una sola vez', (await burbujas('Primer mensaje e2e')) === 1)

  // 2. Un clic en una sugerencia
  paso('pulsa la sugerencia «Seguir 1»', await clicReal(botonAccion('Seguir 1')))
  paso('responde a la sugerencia', await respondido(2), await ev('document.body.innerText.slice(-600)'))
  await dormir(800)
  paso('un clic en la sugerencia: el CLI la recibe una sola vez', veces('Sigue con la fase 1') === 1, JSON.stringify(recibidos()))
  paso('…y el chat la muestra una sola vez', (await burbujas('Sigue con la fase 1')) === 1)
  paso('el grupo de sugerencias queda usado (no se puede volver a pulsar)', await ev(`${botonAccion('✓ Seguir 1')}?.disabled === true && ${botonAccion('Parar 1')}?.disabled === true`))

  // 3. Doble clic rápido en una sugerencia
  paso('doble clic en la sugerencia «Seguir 2»', await clicReal(botonAccion('Seguir 2'), 2))
  paso('responde a la sugerencia', await respondido(3), await ev('document.body.innerText.slice(-600)'))
  await dormir(800)
  paso('doble clic: el CLI la recibe una sola vez', veces('Sigue con la fase 2') === 1, JSON.stringify(recibidos()))
  paso('…y el chat la muestra una sola vez', (await burbujas('Sigue con la fase 2')) === 1)

  // 4. Varios clics en botones distintos del mismo grupo antes de que se repinte
  const coords = await ev(`(() => [${botonAccion('Seguir 3')}, ${botonAccion('Parar 3')}].map((b) => { const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } }))()`)
  for (const c of coords) {
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: c.x, y: c.y, button: 'left', clickCount: 1 })
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: c.x, y: c.y, button: 'left', clickCount: 1 })
  }
  paso('responde a la sugerencia', await respondido(4), await ev('document.body.innerText.slice(-600)'))
  await dormir(1200)
  paso('dos botones del mismo grupo seguidos: solo se envía el primero', veces('Sigue con la fase 3') === 1 && veces('Para aquí 3') === 0, JSON.stringify(recibidos()))

  paso('en total el CLI recibió 4 mensajes (uno por acción)', recibidos().length === 4, JSON.stringify(recibidos()))
  paso('todos en un solo proceso del CLI y sin uuid repetido', new Set(recibidos().map((x) => x.pid)).size === 1 && new Set(recibidos().map((x) => x.uuid)).size === recibidos().length, JSON.stringify(recibidos()))
  // 5. Dos envíos idénticos al núcleo a la vez (lo que hacía un doble toque en el celular o un doble clic): el núcleo rechaza el segundo
  const base = await ev(`window.api.core.ejecutar({prompt:'Base IPC e2e'})`)
  await hasta(async () => veces('Base IPC e2e') === 1, 10000)
  await dormir(1500) // que termine (el claude falso responde a los 0,7 s)
  const par = await ev(`Promise.allSettled([0, 1].map(() => window.api.core.ejecutar({prompt:'Doble IPC e2e', sesionId:${JSON.stringify(base.sesionId)}}))).then((r) => r.map((x) => x.status === 'fulfilled' ? 'ok' : String(x.reason?.message ?? x.reason)))`)
  paso('dos envíos idénticos a la vez: el núcleo acepta uno y rechaza el otro por repetido', par.filter((x) => x === 'ok').length === 1 && par.some((x) => x.includes('MENSAJE_DUPLICADO')), JSON.stringify(par))
  await dormir(2000)
  paso('…y el CLI lo recibe una sola vez', veces('Doble IPC e2e') === 1, JSON.stringify(recibidos()))
  const otraVez = await ev(`window.api.core.ejecutar({prompt:'Doble IPC e2e', sesionId:${JSON.stringify(base.sesionId)}}).then(() => 'ok', (e) => String(e.message))`)
  await hasta(async () => veces('Doble IPC e2e') === 2, 10000)
  paso('pedir lo mismo otra vez tras la respuesta sí vale', otraVez === 'ok' && veces('Doble IPC e2e') === 2, otraVez)
  if (process.env.E2E_CAPTURA) writeFileSync(process.env.E2E_CAPTURA, Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'))
} catch (err) {
  paso('excepción', false, err.stack ?? err)
} finally {
  await limpiar()
}
console.log(fallos ? `\n${fallos} fallo(s)` : '\nTodo bien')
process.exit(fallos ? 1 : 0)
