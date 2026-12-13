/**
 * Prueba de punta a punta de la terminal profesional con Electron real y bash real: integración con el shell (marcas de comando,
 * código y duración), «Explicar con IA» al fallar, buscar (Ctrl+Shift+F), tamaño de letra (Ctrl+= / Ctrl+0) y la confirmación al
 * pegar algo peligroso (también con caracteres de control ocultos). API mínima en memoria, HOME temporal; borra todo al terminar.
 *   pnpm build && pnpm e2e:terminal        (E2E_CAPTURA=<png> guarda una captura de la terminal)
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
const RAIZ = join(tmpdir(), `odesk-e2e-terminal-${Date.now()}`)
const CDP = 9317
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

const EMAIL = 'e2e-terminal@desk.local'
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
  const tecla = async (key, code, vk, mods = 0) => {
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, modifiers: mods })
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers: mods })
  }
  const CTRL = 2
  const MAYUS = 8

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

  // Terminal del proyecto con bash real; se escucha la salida para saber su pty.
  await ev(`window.__pty=null;window.__salida='';window.api.terminal.onDatos(e=>{window.__pty=e.id;window.__salida+=e.datos})`)
  await ev(`window.dispatchEvent(new CustomEvent('odesk:terminal-ejecutar',{detail:{proyectoId:${JSON.stringify(idTienda)},comando:'echo hola-odesk'}}))`)
  paso('abre la terminal del proyecto y ejecuta', await hasta(async () => /hola-odesk\r?\n/.test(await ev('window.__salida'))))
  const salida = await ev('window.__salida')
  paso('el shell envía las marcas de integración (OSC 133 y 7)', /\x1b\]133;C\x07/.test(salida) && /\x1b\]133;D;0\x07/.test(salida) && /\x1b\]7;file:\/\//.test(salida))
  paso('conserva el prompt del ~/.bashrc del usuario', /usuario\$ /.test(salida))
  const escribir = (c) => ev(`window.api.terminal.escribir(window.__pty, ${JSON.stringify(c + '\r')})`)
  paso('marca el comando terminado a la izquierda', await hasta(async () => (await ev(`document.querySelectorAll('.terminal .terminal-marca.ok').length`)) >= 1))

  // Un comando que falla y tarda: etiqueta con código y duración, y «Explicar con IA».
  await escribir('sleep 2.1; echo algo-salio-mal; (exit 3)')
  paso('etiqueta el fallo con su código y duración', await hasta(async () => /✗ 3 · 2,\d s/.test(await ev(`[...document.querySelectorAll('.terminal .terminal-etiqueta.error')].map(e=>e.textContent).join('|')`)), 10000))
  paso('ofrece «Explicar con IA»', await hasta(async () => /código 3/.test(await ev(`document.querySelector('.terminal-fallo')?.textContent ?? ''`)) && /Explicar con IA/.test(await ev(`document.querySelector('.terminal-fallo')?.textContent ?? ''`))))
  await escribir('true')
  paso('el aviso se va al lanzar otro comando', await hasta(async () => !(await ev(`Boolean(document.querySelector('.terminal-fallo'))`))))

  // Salida larga y buscar.
  await escribir('seq 1 400; echo src/a.ts:1')
  await hasta(async () => /src\/a\.ts:1/.test(await ev('window.__salida')))
  await dormir(300)
  await ev(`document.querySelector('.terminal .xterm-helper-textarea').focus()`)
  await tecla('F', 'KeyF', 70, CTRL | MAYUS)
  paso('Ctrl+Shift+F abre el buscador', await hasta(async () => ev(`Boolean(document.querySelector('.terminal-busca input'))`)))
  await cdp('Input.insertText', { text: '399' })
  paso('busca en la salida y cuenta coincidencias', await hasta(async () => /^1 de 1$/.test(await ev(`document.querySelector('.terminal-busca-cuenta')?.textContent ?? ''`))), await ev(`document.querySelector('.terminal-busca-cuenta')?.textContent ?? ''`))
  await tecla('Escape', 'Escape', 27)
  paso('Esc cierra el buscador', await hasta(async () => !(await ev(`Boolean(document.querySelector('.terminal-busca'))`))))

  // Tamaño de letra.
  await ev(`document.querySelector('.terminal .xterm-helper-textarea').focus()`)
  await tecla('=', 'Equal', 187, CTRL)
  paso('Ctrl+= agranda la letra', await hasta(async () => (await ev(`localStorage.getItem('terminal:tamano')`)) === '15'))
  await tecla('0', 'Digit0', 48, CTRL)
  paso('Ctrl+0 la devuelve a la normal', await hasta(async () => (await ev(`localStorage.getItem('terminal:tamano')`)) === null))

  // Pegar algo peligroso pide confirmación; cancelar no escribe nada.
  await ev(`(() => { const dt = new DataTransfer(); dt.setData('text/plain', 'sudo rm -rf /tmp/nada-odesk'); document.querySelector('.terminal .xterm-helper-textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })) })()`)
  paso('pegar algo peligroso pide confirmación', await hasta(async () => /Pegar en la terminal/.test(await ev(`document.querySelector('.confirmar')?.textContent ?? ''`))))
  await ev(`[...document.querySelectorAll('.confirmar button')].find(b => b.textContent.trim() === 'Cancelar').click()`)
  await dormir(500)
  paso('cancelar no escribe nada', !/nada-odesk/.test(await ev('window.__salida')))

  // Un ESC[201~ escondido cerraba el pegado seguro y lo de detrás se ejecutaba sin preguntar: ahora se quita, se avisa con el foco en
  // Cancelar, y «Pegar igual» deja el texto en la línea sin ejecutarlo.
  await ev(`(() => { const dt = new DataTransfer(); dt.setData('text/plain', 'echo uno\\x1b[201~\\necho PEGADO-E2E\\n'); document.querySelector('.terminal .xterm-helper-textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })) })()`)
  paso('un pegado con caracteres de control ocultos pide confirmación', await hasta(async () => /caracteres de control/.test(await ev(`document.querySelector('.confirmar')?.textContent ?? ''`))))
  paso('con el foco en Cancelar', (await ev(`document.activeElement?.textContent.trim() ?? ''`)) === 'Cancelar')
  await ev(`[...document.querySelectorAll('.confirmar button')].find(b => b.textContent.trim() === 'Pegar igual').click()`)
  await hasta(async () => /PEGADO-E2E/.test(await ev('window.__salida')))
  await dormir(700)
  paso('«Pegar igual» lo deja en la línea sin ejecutar nada', !/(^|\n)(uno|PEGADO-E2E)\r?\n/.test(await ev('window.__salida')), JSON.stringify((await ev('window.__salida')).slice(-160)))

  if (process.env.E2E_CAPTURA) {
    const { data } = (await cdp('Page.captureScreenshot', { format: 'png' })).result
    writeFileSync(process.env.E2E_CAPTURA, Buffer.from(data, 'base64'))
    console.log(`captura: ${process.env.E2E_CAPTURA}`)
  }
} catch (err) {
  paso('sin errores inesperados', false, String(err?.stack ?? err))
} finally {
  await limpiar()
}
console.log(fallos ? `\n${fallos} fallo(s)` : '\nTodo bien')
process.exit(fallos ? 1 : 0)
