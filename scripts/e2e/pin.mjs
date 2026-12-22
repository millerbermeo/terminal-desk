/**
 * E2E del PIN de inicio (pnpm build && pnpm e2e:pin): con la sesión iniciada y un PIN, cerrar la app del todo y volver a abrirla pide
 * el PIN antes de mostrar nada; un PIN malo no entra; «¿Olvidaste el PIN?» cierra la sesión y se entra con la contraseña, tras lo cual
 * se quita sin escribir el actual; 5 fallos cierran la sesión. API mínima en memoria, HOME temporal; borra todo al terminar.
 */
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createServer as servidorTcp } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { borrarCarpeta, cerrarApp } from './comun.mjs'

const APP = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const RAIZ = join(tmpdir(), `odesk-e2e-pin-${Date.now()}`)
const CDP = 9318
const EMAIL = 'e2e-pin@desk.local'
const dormir = (ms) => new Promise((r) => setTimeout(r, ms))
let fallos = 0
const paso = (t, ok, extra = '') => {
  console.log(`${ok ? 'OK   ' : 'FALLO'} ${t}${extra ? ' — ' + extra : ''}`)
  if (!ok) fallos++
}
const hasta = async (cond, ms = 15000) => {
  const fin = Date.now() + ms
  while (Date.now() < fin) {
    if (await cond().catch(() => false)) return true
    await dormir(100)
  }
  return false
}
const ocupado = (puerto) => new Promise((r) => { const s = servidorTcp().once('error', () => r(true)).listen(puerto, '127.0.0.1', () => s.close(() => r(false))) })

const api = createServer((req, res) => {
  const responder = (c, cuerpo) => {
    res.writeHead(c, { 'content-type': 'application/json' })
    res.end(cuerpo === undefined ? undefined : JSON.stringify(cuerpo))
  }
  const ruta = (req.url ?? '').split('?')[0]
  if (ruta === '/auth/login') return responder(200, { token: 'token-falso', usuario: { id: 'u1', email: EMAIL } })
  if (ruta === '/auth/logout') return responder(204)
  if (ruta === '/projects' && req.method === 'GET') return responder(200, { groups: [], projects: [] })
  if (ruta.startsWith('/agentes') && req.method === 'GET') return responder(200, { resources: [], activations: [] })
  if (ruta.startsWith('/arranque') && req.method === 'GET') return responder(200, { commands: [] })
  if (process.env.DEPURAR_API) console.error('API sin implementar:', req.method, req.url)
  responder(404, { message: 'no implementado' })
})
await new Promise((r) => api.listen(0, '127.0.0.1', r))
const URL_API = `http://127.0.0.1:${api.address().port}`

const home = join(RAIZ, 'home')
mkdirSync(join(home, '.odesk-agent'), { recursive: true })
const entorno = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'ELECTRON_RUN_AS_NODE'))

let proc = null
let ws = null

/** Arranca Electron (siempre con el mismo HOME) y devuelve `ev` para evaluar en la ventana principal. */
async function abrir() {
  await hasta(async () => !(await ocupado(CDP)), 15000)
  proc = spawn(join(APP, 'node_modules/.bin/electron'), ['.', `--remote-debugging-port=${CDP}`], {
    cwd: APP,
    stdio: process.env.DEPURAR ? 'inherit' : 'ignore',
    env: { ...entorno, HOME: home, SHELL: '/bin/bash', ODESK_API_URL: URL_API, ODESK_PERMITIR_HTTP: '1', ODESK_SIN_CAVEMAN: '1', ODESK_SIN_PLAYWRIGHT: '1' }
  })
  let pagina
  for (let i = 0; i < 80 && !pagina; i++) {
    await dormir(500)
    try { pagina = (await (await fetch(`http://localhost:${CDP}/json`)).json()).find((t) => t.type === 'page' && !t.url.includes('navegador=')) } catch { /* aún arrancando */ }
  }
  if (!pagina) throw new Error('electron no arrancó')
  ws = new WebSocket(pagina.webSocketDebuggerUrl)
  await new Promise((r) => (ws.onopen = r))
  let n = 0
  const esp = new Map()
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && esp.has(d.id)) { esp.get(d.id)(d); esp.delete(d.id) } }
  const cdp = (method, params = {}) => new Promise((r) => { const id = ++n; esp.set(id, r); ws.send(JSON.stringify({ id, method, params })) })
  await cdp('Page.bringToFront')
  await cdp('Emulation.setFocusEmulationEnabled', { enabled: true })
  const ev = async (expr) => {
    const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
    if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails).slice(0, 500))
    return r.result.result.value
  }
  const escribirEn = async (selector, texto) => {
    await ev(`document.querySelector(${JSON.stringify(selector)}).focus()`)
    for (const c of texto) await cdp('Input.insertText', { text: c })
  }
  const escribirPin = (pin) => escribirEn('.pin-form .pin-campo', pin)
  const pantalla = () => ev(`document.querySelector('.pin-form') ? 'pin' : document.querySelector('form.acc-form') ? 'acceso' : document.querySelector('.app') ? 'app' : 'otra'`)
  /** `E2E_CAPTURA=<png>`: guarda cómo se ve la pantalla del PIN. */
  const captura = async () => {
    if (!process.env.E2E_CAPTURA) return
    const r = await cdp('Page.captureScreenshot', { format: 'png' })
    writeFileSync(process.env.E2E_CAPTURA, Buffer.from(r.result.data, 'base64'))
  }
  return { ev, escribirPin, escribirEn, pantalla, captura }
}

async function cerrar() {
  ws?.close()
  await cerrarApp(proc)
  proc = null
}

async function limpiar() {
  api.close()
  if (proc) await cerrarApp(proc)
  await borrarCarpeta(RAIZ)
}
process.on('SIGINT', () => void limpiar().then(() => process.exit(1)))

const clicBoton = (texto) => `(() => { const b = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === ${JSON.stringify(texto)}); if (!b) return false; b.click(); return true })()`

try {
  // 1) Entra con contraseña: sin PIN la app se abre directamente; se activa el PIN.
  let { ev, escribirPin, escribirEn, pantalla } = await abrir()
  await hasta(async () => (await pantalla()) === 'acceso')
  const login = await ev(`window.api.sesion.iniciar({email:${JSON.stringify(EMAIL)},password:'x'})`)
  paso('entra con el API de prueba', login.ok === true, login.mensaje)
  await ev('location.reload()').catch(() => undefined)
  paso('sin PIN se abre la app', await hasta(async () => (await pantalla()) === 'app'))
  const sinPin = await ev(`window.api.sesion.pin('estado', {})`)
  paso('el PIN es opcional (apagado por defecto)', sinPin.configurado === false && sinPin.bloqueado === false)
  // Desde el panel Cuenta, como lo haría la persona.
  await ev(`document.querySelector('.cuenta-tarjeta').click()`)
  paso('Cuenta muestra «PIN de inicio» con «Activar PIN»', await hasta(async () => /PIN de inicio/.test(await ev(`document.querySelector('.modal-cuenta')?.innerText ?? ''`)) && ev(clicBoton('Activar PIN'))))
  await hasta(async () => ev(`Boolean(document.querySelector('.modal-cuenta input[aria-label="Repite el PIN"]'))`))
  await escribirEn('.modal-cuenta input[aria-label="PIN nuevo"]', '4821')
  await escribirEn('.modal-cuenta input[aria-label="Repite el PIN"]', '4821')
  await ev(clicBoton('Activar PIN')) // el botón del formulario (el primero ya no está)
  paso('activa el PIN desde Cuenta', await hasta(async () => /PIN activado/.test(await ev(`document.querySelector('.modal-cuenta').innerText`))))
  paso('Cuenta lo muestra activado con «Cambiar» y «Quitar»', await hasta(async () => /Activado[\s\S]*Cambiar PIN[\s\S]*Quitar PIN/.test(await ev(`document.querySelector('.modal-cuenta').innerText`))))
  await cerrar()

  // 2) Cerrar del todo y abrir: pide el PIN; uno malo no entra; el bueno sí.
  let captura
  ;({ ev, escribirPin, escribirEn, pantalla, captura } = await abrir())
  paso('al volver a abrir pide el PIN (no muestra la app)', await hasta(async () => (await pantalla()) === 'pin'))
  await escribirPin('0000')
  paso('un PIN malo no entra y avisa de los intentos', await hasta(async () => /PIN incorrecto\. Quedan 4 intentos/.test(await ev('document.body.innerText'))) && (await pantalla()) === 'pin')
  await escribirPin('48')
  await captura()
  await ev(`document.querySelector('.pin-form .pin-campo').select()`)
  await escribirPin('4821')
  paso('el PIN bueno abre la app', await hasta(async () => (await pantalla()) === 'app'))
  await ev('location.reload()').catch(() => undefined)
  paso('recargar la ventana no vuelve a pedirlo', await hasta(async () => (await pantalla()) === 'app'))
  const conPin = await ev(`window.api.sesion.pin('estado', {})`)
  paso('desbloqueado con el PIN, quitarlo pide el actual', conPin.pideActual === true && (await ev(`window.api.sesion.pin('quitar', {})`)).ok === false)
  await cerrar()

  // 3) ¿Olvidaste el PIN? → cerrar sesión → entrar con la contraseña → quitarlo sin el actual.
  ;({ ev, escribirPin, pantalla } = await abrir())
  await hasta(async () => (await pantalla()) === 'pin')
  await ev(clicBoton('¿Olvidaste el PIN? Cierra sesión y entra con tu contraseña'))
  await hasta(async () => ev(clicBoton('Cerrar sesión')))
  paso('«¿Olvidaste el PIN?» lleva al acceso con correo y contraseña', await hasta(async () => (await pantalla()) === 'acceso'))
  const otraVez = await ev(`window.api.sesion.iniciar({email:${JSON.stringify(EMAIL)},password:'x'})`)
  await ev('location.reload()').catch(() => undefined)
  paso('con la contraseña entra sin pedir el PIN', otraVez.ok === true && (await hasta(async () => (await pantalla()) === 'app')))
  const trasContrasena = await ev(`window.api.sesion.pin('estado', {})`)
  paso('tras entrar con la contraseña no pide el PIN actual', trasContrasena.pideActual === false)
  const quitado = await ev(`window.api.sesion.pin('quitar', {})`)
  paso('quita el PIN sin escribir el actual', quitado.ok === true && quitado.estado.configurado === false)
  await cerrar()

  // 4) Sin PIN se abre directo; con PIN, 5 fallos cierran la sesión.
  ;({ ev, escribirPin, pantalla } = await abrir())
  paso('quitado el PIN, abre la app sin pedirlo', await hasta(async () => (await pantalla()) === 'app'))
  await ev(`window.api.sesion.pin('crear', {pin:'1357'})`)
  await cerrar()
  ;({ ev, escribirPin, pantalla } = await abrir())
  await hasta(async () => (await pantalla()) === 'pin')
  for (let i = 0; i < 5; i++) {
    await hasta(async () => ev(`!document.querySelector('.pin-form button.primario')?.textContent.includes('Comprobando')`))
    if ((await pantalla()) !== 'pin') break
    await escribirPin('9999')
    await dormir(400)
  }
  paso('5 PIN malos cierran la sesión y piden la contraseña', await hasta(async () => (await pantalla()) === 'acceso'))
  const sesion = await ev('window.api.sesion.estado()')
  paso('la sesión quedó cerrada', sesion.activa === false)
} catch (err) {
  console.error(err)
  fallos++
} finally {
  await limpiar()
}
console.log(fallos ? `\n${fallos} fallo(s)` : '\nTodo bien')
process.exit(fallos ? 1 : 0)
