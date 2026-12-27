/**
 * Prueba de punta a punta: sacar celdas y pestañas a otra ventana arrastrándolas (`renderer/sacar.ts`, `TerminalGrid.tsx`). Electron
 * real con ratón de Chromium; API mínima en memoria, HOME temporal; borra todo al terminar.
 *   pnpm build && pnpm e2e:sacar-ventana        (E2E_CAPTURA=<png> guarda una captura con el aviso «Soltar para abrir…»)
 */
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createServer as servidorTcp } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { borrarCarpeta, cerrarApp } from './comun.mjs'

const APP = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const RAIZ = join(tmpdir(), `odesk-e2e-sacar-${Date.now()}`)
const CDP = 9324
const dormir = (ms) => new Promise((r) => setTimeout(r, ms))
let fallos = 0
const paso = (t, ok, extra = '') => {
  console.log(`${ok ? 'OK   ' : 'FALLO'} ${t}${extra ? ' — ' + extra : ''}`)
  if (!ok) fallos++
}
const hasta = async (cond, ms = 15000) => {
  const fin = Date.now() + ms
  while (Date.now() < fin) {
    if (await cond()) return true
    await dormir(80)
  }
  return false
}
const abierto = (puerto) => new Promise((r) => { const s = servidorTcp().once('error', () => r(true)).listen(puerto, '127.0.0.1', () => s.close(() => r(false))) })

const EMAIL = 'e2e-sacar@desk.local'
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
  const uno = /^\/projects\/([^/?]+)$/.exec(req.url ?? '')
  if (uno && req.method === 'GET') { const p = proyectos.find((x) => x.id === uno[1]); return p ? responder(200, { id: p.id, name: p.name, repo: null, groupId: null }) : responder(404, { message: 'no existe' }) }
  if (req.url?.startsWith('/agentes') && req.method === 'GET') return responder(200, { resources: [], activations: [] })
  if (req.url?.startsWith('/arranque') && req.method === 'GET') return responder(200, { commands: [] })
  if (process.env.DEPURAR_API) console.error('API sin implementar:', req.method, req.url)
  responder(404, { message: 'no implementado' })
})
await new Promise((r) => api.listen(0, '127.0.0.1', r))
const URL_API = `http://127.0.0.1:${api.address().port}`

const home = join(RAIZ, 'home')
mkdirSync(join(home, '.odesk-agent'), { recursive: true })
// Un ~/.bashrc del usuario con su propio prompt: la integración no debe estropearlo.
writeFileSync(join(home, '.bashrc'), 'PS1="usuario$ "\n')
// Como el ~/.profile de Ubuntu: un shell de inicio de sesión (bash -l) solo lee ~/.bashrc a través de él.
writeFileSync(join(home, '.profile'), '[ -n "$BASH_VERSION" ] && [ -f ~/.bashrc ] && . ~/.bashrc\n')
const entorno = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'ELECTRON_RUN_AS_NODE'))
await hasta(async () => !(await abierto(CDP)), 15000)
const proc = spawn(join(APP, 'node_modules/.bin/electron'), ['.', `--remote-debugging-port=${CDP}`], {
  cwd: APP,
  stdio: process.env.DEPURAR ? 'inherit' : 'ignore',
  env: { ...entorno, HOME: home, SHELL: '/bin/bash', ODESK_API_URL: URL_API, ODESK_PERMITIR_HTTP: '1', ODESK_SIN_CAVEMAN: '1', ODESK_SIN_PLAYWRIGHT: '1' }
})
async function limpiar() {
  api.close()
  await cerrarApp(proc)
  await borrarCarpeta(RAIZ)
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
  const raton = (type, p, extra = {}) => cdp('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra })
  const centro = (sel) => ev(`(() => { const b = ${sel}; if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.x + Math.min(r.width / 2, 60), y: r.y + r.height / 2 } })()`)
  const aviso = () => ev(`document.querySelector('.pestana-fantasma')?.textContent ?? ''`)
  /** Arrastra de `a` a `b` en pasos; devuelve el aviso que se ve justo antes de soltar. */
  const arrastrar = async (a, b, antes) => {
    await raton('mousePressed', a)
    for (let i = 1; i <= 8; i++) {
      await raton('mouseMoved', { x: a.x + ((b.x - a.x) * i) / 8, y: a.y + ((b.y - a.y) * i) / 8 })
      await dormir(20)
    }
    await dormir(150)
    const t = await aviso()
    await antes?.()
    await raton('mouseReleased', b)
    await dormir(200)
    return t
  }
  const separadas = async () => (await (await fetch(`http://localhost:${CDP}/json`)).json()).filter((t) => t.type === 'page' && t.url.includes('ventana='))
  const enSeparada = async (t, expr) => {
    const w = new WebSocket(t.webSocketDebuggerUrl)
    await new Promise((r) => (w.onopen = r))
    const r = await new Promise((ok) => { w.onmessage = (m) => ok(JSON.parse(m.data)); w.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: expr, returnByValue: true } })) })
    w.close()
    return r.result?.result?.value
  }
  const devolver = async () => {
    const [t] = await separadas()
    await hasta(async () => enSeparada(t, `Boolean([...document.querySelectorAll('.barra-acciones button')].find((b) => b.textContent.includes('Devolver')))`), 10000)
    await dormir(500)
    await enSeparada(t, `[...document.querySelectorAll('.barra-acciones button')].find((b) => b.textContent.includes('Devolver')).click()`)
    return hasta(async () => (await separadas()).length === 0, 10000)
  }
  const celdas = () => ev(`[...document.querySelectorAll('.panel')].filter((p) => p.offsetParent).length`)
  const cabecera = (i) => `[...document.querySelectorAll('.panel-barra')].filter((p) => p.offsetParent)[${i}]`
  const pestana = (nombre) => `[...document.querySelectorAll('.pestana-base')].find((p) => p.offsetParent && p.textContent.includes('${nombre}'))`
  const lista = () => hasta(async () => ev(`[...document.querySelectorAll('.panel-barra .separar')].filter((b) => b.offsetParent).every((b) => !b.disabled) && document.querySelectorAll('.panel-barra .separar').length > 0`))

  const login = await ev(`window.api.sesion.iniciar({email:${JSON.stringify(EMAIL)},password:'x'})`)
  paso('entra con el API de prueba', login.ok === true, login.mensaje)
  const tienda = join(RAIZ, 'tienda')
  mkdirSync(join(tienda, 'src'), { recursive: true })
  writeFileSync(join(tienda, 'src', 'a.ts'), 'export const a = 1\n')
  const ag = await ev(`window.api.proyectos.agregar({proyectos:[{nombre:'Tienda',ruta:${JSON.stringify(tienda)}}]})`)
  const idTienda = ag.datos.proyectos[0].id
  await ev('location.reload()').catch(() => undefined)
  await dormir(500)
  await hasta(async () => /Tienda/.test(await ev('document.body.innerText').catch(() => '')), 15000)

  await ev(`window.dispatchEvent(new CustomEvent('odesk:terminal-ejecutar',{detail:{proyectoId:${JSON.stringify(idTienda)},comando:'echo hola'}}))`)
  paso('abre la celda del proyecto con su terminal lista', await lista())
  await dormir(600)

  // 1. Cabecera
  let a = await centro(cabecera(0))
  let t = await arrastrar(a, { x: a.x + 90, y: a.y + 6 })
  paso('mover un poco la cabecera no abre nada', t === '' && (await separadas()).length === 0, t)
  t = await arrastrar(a, { x: a.x + 120, y: a.y + 220 }, async () => {
    if (process.env.E2E_CAPTURA) writeFileSync(process.env.E2E_CAPTURA, Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'))
  })
  paso('al alejar la cabecera avisa', t.includes('Soltar para abrir'), t)
  paso('al soltar, la celda se abre en otra ventana', await hasta(async () => (await separadas()).length === 1))
  paso('…y sale de la principal, sin dejar el aviso', (await celdas()) === 0 && (await aviso()) === '')
  paso('«Devolver» la trae de vuelta', (await devolver()) && (await hasta(async () => (await celdas()) === 1)))
  await lista()
  await dormir(600)

  // 2. Pestañas de la celda
  for (const nombre of ['Archivos', 'Asistente', 'Terminal']) {
    a = await centro(pestana(nombre))
    t = await arrastrar(a, { x: a.x + 60, y: a.y + 200 })
    paso(`arrastrar la pestaña ${nombre} la abre en otra ventana`, t.includes(nombre) && (await hasta(async () => (await separadas()).length === 1)), t)
    paso('…la celda sigue en la principal con el hueco marcado', (await celdas()) === 1 && (await ev(`${pestana(nombre)}.classList.contains('fuera')`)))
    paso('…y vuelve a su sitio', (await devolver()) && (await hasta(async () => !(await ev(`${pestana(nombre)}.classList.contains('fuera')`)))))
    await dormir(400)
  }
  a = await centro(pestana('Archivos'))
  await raton('mousePressed', a)
  await raton('mouseReleased', a)
  await dormir(200)
  paso('un clic normal sigue activando la pestaña', await ev(`${pestana('Archivos')}.classList.contains('on')`))

  // 3. Dos celdas: sobre la otra se intercambian; fuera, sale solo la arrastrada
  await ev(`[...document.querySelectorAll('.menu-nueva > button')].find((b) => b.offsetParent).click()`)
  await dormir(200)
  await ev(`[...document.querySelectorAll('.menu-nueva-lista button')].find((b) => b.textContent.includes('Terminal vacía')).click()`)
  paso('segunda celda', (await hasta(async () => (await celdas()) === 2)) && (await lista()))
  await dormir(600)
  const orden = () => ev(`[...document.querySelectorAll('.panel')].filter((p) => p.offsetParent).map((p) => { const r = p.getBoundingClientRect(); return { id: p.dataset.celda, x: r.x, y: r.y } }).sort((a, b) => a.x - b.x || a.y - b.y).map((p) => p.id).join()`)
  const antes = await orden()
  a = await centro(cabecera(0))
  const b = await centro(cabecera(1))
  t = await arrastrar(a, { x: b.x + 40, y: b.y + 100 })
  await dormir(500)
  paso('soltar sobre otra celda las intercambia, sin abrir ventana', t === '' && (await separadas()).length === 0 && (await orden()) !== antes, `${t} ${antes} ${await orden()}`)
  a = await centro(cabecera(0))
  t = await arrastrar(a, { x: a.x + 20, y: a.y + 200 })
  paso('fuera de su cabecera, sale solo esa celda', t.includes('Soltar') && (await hasta(async () => (await separadas()).length === 1)) && (await celdas()) === 1, t)
  paso('vuelve junto a la otra', (await devolver()) && (await hasta(async () => (await celdas()) === 2)))

  // 4. Vista «Pestañas»: una terminal a la vez
  await ev(`[...document.querySelectorAll('.segmentado button')].find((b) => b.offsetParent && b.textContent.includes('Pestañas')).click()`)
  const sueltas = () => ev(`[...document.querySelectorAll('.pestana')].filter((p) => p.offsetParent).length`)
  await hasta(async () => (await sueltas()) === 2)
  await dormir(600)
  a = await centro(`[...document.querySelectorAll('.pestana')].filter((p) => p.offsetParent)[1]`)
  t = await arrastrar(a, { x: a.x + 20, y: a.y + 200 })
  paso('en la vista «Pestañas» también sale arrastrando', t.includes('Soltar') && (await hasta(async () => (await separadas()).length === 1)) && (await sueltas()) === 1, t)
} catch (err) {
  paso('sin errores inesperados', false, String(err?.stack ?? err))
} finally {
  await limpiar()
}
console.log(fallos ? `\n${fallos} fallo(s)` : '\nTodo bien')
process.exit(fallos ? 1 : 0)
