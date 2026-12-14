/**
 * Entorno común de las pruebas con dos Odesk de escritorio (`control-pc.mjs` y `control-pc-herramientas.mjs`): API real
 * (`../terminal-desk-api`, Postgres de verdad) y tantos Odesk Code reales como se pidan, cada uno con su HOME temporal (otro «PC»),
 * con `claude` y `sudo` falsos: no gasta tokens ni pide tu contraseña.
 */
import { spawn, execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { borrarCarpeta, cerrarApp } from './comun.mjs'

export const APP = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const API_DIR = resolve(APP, '..', 'terminal-desk-api')
export const RAIZ = join(tmpdir(), `odesk-e2e-pc-${Date.now()}`)
const BIN = join(RAIZ, 'bin')
const ELECTRON = join(APP, 'node_modules/.bin/electron')
export const CLAVE_PC = 'clave-del-pc-e2e'

export const dormir = (ms) => new Promise((r) => setTimeout(r, ms))
const resultado = { fallos: 0, total: 0 }
export const paso = (t, ok, extra = '') => {
  resultado.total++
  console.log(`${ok ? 'OK   ' : 'FALLO'} ${t}${extra && !ok ? ' — ' + String(extra).replace(/\s+/g, ' ').slice(0, 700) : ''}`)
  if (!ok) resultado.fallos++
  return ok
}
export const hasta = async (fn, ms = 15000, cada = 200) => {
  const fin = Date.now() + ms
  for (;;) {
    const v = await Promise.resolve().then(fn).catch(() => undefined)
    if (v) return v
    if (Date.now() > fin) return undefined
    await dormir(cada)
  }
}
export const puertoLibre = () =>
  new Promise((r) => {
    const s = createServer()
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port
      s.close(() => r(p))
    })
  })

if (!existsSync(join(APP, 'control-web', 'index.html'))) {
  console.error('Falta la app de control: pnpm control:web')
  process.exit(1)
}
mkdirSync(BIN, { recursive: true })

// ───────── `claude` falso: responde en vivo; con ciertas palabras pide permiso, pide sudo o se queda trabajando hasta que lo paran.
writeFileSync(
  join(BIN, 'claude'),
  `#!/usr/bin/env node
const a = process.argv.slice(2)
if (a[0] === '--version') { console.log('9.9.9 (Claude Code)'); process.exit(0) }
if (a[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'e2e@desk.local' })); process.exit(0) }
if (a.includes('--no-session-persistence')) {
  process.stdin.resume(); process.stdin.on('end', () => { console.log(JSON.stringify({ is_error: false, result: 'Título e2e' })); process.exit(0) })
  return
}
const sid = a.includes('--resume') ? a[a.indexOf('--resume') + 1] : 'ses-' + process.pid
const l = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
let iniciado = false, entrada = '', ultimo = '', alPermiso = null
const fin = () => l({ type: 'result', subtype: 'success', is_error: false, session_id: sid, result: ultimo, usage: { input_tokens: 5, output_tokens: 2 } })
const delta = (t) => l({ type: 'stream_event', session_id: sid, parent_tool_use_id: null, event: { type: 'content_block_delta', delta: { type: 'text_delta', text: t } } })
const decir = (t) => (ultimo = t, l({ type: 'assistant', session_id: sid, parent_tool_use_id: null, message: { model: 'claude-sonnet-5-5', usage: { input_tokens: 5, output_tokens: 2 }, content: [{ type: 'text', text: t }] } }))
const permiso = (command, si, no) => {
  alPermiso = (r) => { decir(r.behavior === 'allow' ? si : no); fin() }
  l({ type: 'control_request', request_id: 'perm1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command, description: command } } })
}
function recibir(m) {
  if (!iniciado) { iniciado = true; l({ type: 'system', subtype: 'init', session_id: sid, model: 'claude-sonnet-5-5' }) }
  if (m.type === 'control_response') { if (alPermiso && m.response.request_id === 'perm1') { const f = alPermiso; alPermiso = null; f(m.response.response) } return }
  if (m.type === 'control_request') return l({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } })
  if (m.type !== 'user') return
  const texto = typeof m.message.content === 'string' ? m.message.content : JSON.stringify(m.message.content)
  l({ type: 'user', uuid: m.uuid, session_id: sid, message: m.message })
  if (texto.includes('PIDE-SUDO')) return permiso('sudo ls /root', 'SUDO-APROBADO', 'SUDO-DENEGADO')
  if (texto.includes('PIDE-PERMISO')) return permiso('rm -rf build', 'PERMISO-APROBADO', 'PERMISO-DENEGADO')
  if (texto.includes('TRABAJA-MUCHO')) { let n = 0; setInterval(() => delta('trabajando ' + ++n + '. '), 300); return }
  for (const t of ['Respuesta ', 'en vivo. ']) delta(t)
  const r = texto.includes('CONTENIDO-ADJUNTO') || texto.includes('nota-oficina.txt') ? 'ADJUNTO-RECIBIDO' : texto.includes('tras el corte') ? 'RESPUESTA-TRAS-EL-CORTE' : 'Recibido desde el otro Odesk.'
  setTimeout(() => { decir(r); fin() }, 300)
}
process.stdin.on('data', (d) => { entrada += d; let n; while ((n = entrada.indexOf('\\n')) >= 0) { const x = entrada.slice(0, n); entrada = entrada.slice(n + 1); if (x.trim()) recibir(JSON.parse(x)) } })
process.stdin.on('end', () => process.exit(0))
`
)
// ───────── `sudo` falso: solo acepta la contraseña de prueba.
writeFileSync(
  join(BIN, 'sudo'),
  `#!/usr/bin/env node
let t = ''
process.stdin.on('data', (d) => (t += d))
process.stdin.on('end', () => { if (t.split('\\n')[0] === ${JSON.stringify(CLAVE_PC)}) process.exit(0); process.stderr.write('Sorry, try again.\\n'); process.exit(1) })
`
)
for (const f of ['claude', 'sudo']) chmodSync(join(BIN, f), 0o755)

// ───────── API real, sin web de control publicada (la pantalla sale de la instalación de Odesk)
let api
const puertoApi = await puertoLibre()
export const API = `http://localhost:${puertoApi}`
const API_LOG = join(RAIZ, 'api.log')
let compilada = false
// Base propia y temporal (como `desk_test` en el API): con todas las migraciones y sin dejar cuentas de prueba en la de desarrollo.
const BASE = `desk_e2e_${process.pid}`
const conBase = (codigo) =>
  execFileSync('node', ['--input-type=module', '-e', `import 'dotenv/config'; import pg from 'pg'
const c = new pg.Client({ host: process.env.DB_HOST ?? 'localhost', port: Number(process.env.DB_PORT ?? 5432), user: process.env.DB_USER ?? 'postgres', password: process.env.DB_PASS ?? '', database: 'postgres' })
await c.connect(); await c.query(${JSON.stringify(codigo)}); await c.end()`], { cwd: API_DIR, stdio: ['ignore', 'ignore', 'inherit'] })
export async function arrancarApi() {
  if (!compilada) {
    console.log('… compilando y arrancando el API real')
    execFileSync('pnpm', ['exec', 'tsc', '-p', 'tsconfig.build.json'], { cwd: API_DIR, stdio: 'inherit' })
    conBase(`CREATE DATABASE ${BASE}`)
    compilada = true
    execFileSync('node', ['scripts/migracion.mjs', 'ejecutar'], { cwd: API_DIR, env: { ...process.env, DB_NAME: BASE }, stdio: ['ignore', 'ignore', 'inherit'] })
  }
  const log = openSync(API_LOG, 'a')
  api = spawn('node', ['dist/main.js'], {
    cwd: API_DIR,
    stdio: ['ignore', log, log],
    env: { ...process.env, DB_NAME: BASE, PORT: String(puertoApi), REMOTO_PUSH: '0', THROTTLE_AUTH_FACTOR: '100', SMTP_HOST: '', CONTROL_WEB_DIR: join(RAIZ, 'sin-web') }
  })
  if (!(await hasta(async () => (await fetch(`${API}/auth/google/disponible`)).ok, 30000))) throw new Error('el API no arrancó: ' + readFileSync(API_LOG, 'utf8').slice(-2000))
}
/** Corta el API en seco (como una caída del servidor); `arrancarApi()` lo vuelve a levantar en el mismo puerto. */
export async function cortarApi() {
  const salida = new Promise((r) => api.once('exit', r))
  api.kill('SIGKILL')
  await salida
}

/** Crea y activa una cuenta de prueba. */
export async function crearCuenta(password = 'clave-de-cuenta-e2e') {
  const http = (ruta, cuerpo) => fetch(API + ruta, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cuerpo) })
  const email = `e2e-pc-${Date.now()}@desk.local`
  await http('/auth/register', { email, password })
  const code = await hasta(() => readFileSync(API_LOG, 'utf8').match(new RegExp(`Para ${email.replace(/[.+]/g, '\\$&')}[\\s\\S]*?Tu código es: (\\d{6})`))?.[1], 10000)
  const ok = (await http('/auth/verify', { email, code, password })).status === 200
  return { email, password, ok }
}

// ───────── CDP
const visible = `(e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden'`
async function abrirCdp(url) {
  const ws = new WebSocket(url)
  await new Promise((r, mal) => ((ws.onopen = r), (ws.onerror = () => mal(new Error('CDP no conecta')))))
  let n = 0
  const esp = new Map()
  const consola = []
  const oyentes = new Map()
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data)
    if (d.id && esp.has(d.id)) {
      esp.get(d.id)(d)
      esp.delete(d.id)
    } else if (d.method === 'Log.entryAdded') consola.push(d.params.entry.text)
    else if (d.method === 'Runtime.exceptionThrown') consola.push('EXCEPCIÓN ' + (d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text))
    for (const f of oyentes.get(d.method) ?? []) f(d.params)
  }
  ws.onclose = () => {
    for (const f of esp.values()) f({ error: { message: 'CDP cerrado' } })
    esp.clear()
  }
  const cdp = (method, params = {}) =>
    new Promise((r) => {
      if (ws.readyState !== WebSocket.OPEN) return r({ error: { message: 'CDP cerrado' } })
      const id = ++n
      esp.set(id, r)
      ws.send(JSON.stringify({ id, method, params }))
    })
  const ev = async (expr, extra = {}) => {
    const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, ...extra })
    if (r.error) throw new Error(r.error.message)
    if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails).slice(0, 500))
    return r.result?.result?.value
  }
  return { cdp, ev, consola, alEvento: (m, f) => oyentes.set(m, [...(oyentes.get(m) ?? []), f]), cerrar: () => ws.close() }
}
export async function conectarCdp(puerto, filtro, ms = 60000) {
  const pagina = await hasta(async () => (await (await fetch(`http://127.0.0.1:${puerto}/json`)).json()).find(filtro), ms, 300)
  if (!pagina) throw new Error(`sin página CDP en ${puerto}`)
  const c = await abrirCdp(pagina.webSocketDebuggerUrl)
  const { cdp, ev } = c
  const s = JSON.stringify
  /** Lo visible: las pantallas de debajo en la pila siguen en el DOM. `sel` puede ser un testID. */
  const css = (sel) => (/^[\w/-][\w./-]*$/.test(sel) ? `[data-testid="${sel}"]` : sel)
  const hay = (sel) => ev(`[...document.querySelectorAll(${s(css(sel))})].some(${visible})`)
  /** Espera a que exista y esté habilitado (tras escribir, el botón tarda un momento en activarse). */
  const pulsar = (sel, ms2 = 5000) => hasta(() => pulsarYa(sel), ms2, 100).then(Boolean)
  const pulsarYa = (sel) => ev(`(() => { const e = [...document.querySelectorAll(${s(css(sel))})].filter(${visible}).at(-1); if (!e || e.getAttribute('aria-disabled') === 'true' || e.disabled) return false; e.click(); return true })()`)
  /** Pulsa el elemento más pequeño que contiene ese texto (o cuya etiqueta accesible es ese texto). */
  const pulsarTexto = (texto, exacto = false, ms2 = 6000) => hasta(() => pulsarTextoYa(texto, exacto), ms2, 150).then(Boolean)
  const pulsarTextoYa = (texto, exacto) =>
    ev(`(() => {
      const t = ${s(texto)}, exacto = ${exacto}
      const c = [...document.querySelectorAll('[role="button"],[role="menuitem"],[role="link"],[role="tab"],[tabindex],button,a')].filter(${visible})
        .filter((e) => e.getAttribute('aria-label') === t || (exacto ? (e.innerText || '').trim() === t : (e.innerText || '').includes(t)))
        .filter((e) => e.getAttribute('aria-disabled') !== 'true' && !e.disabled)
      c.sort((a, b) => (a.innerText || '').length - (b.innerText || '').length)
      if (!c[0]) return false
      const menor = c.filter((e) => (e.innerText || '').length === (c[0].innerText || '').length).at(-1)
      menor.click()
      return true
    })()`)
  const marcar = (cual) =>
    ev(`(() => {
      const q = ${s(cual.replace(/^\[data-testid="(.+)"\]$/, '$1'))}
      const campos = [...document.querySelectorAll('input,textarea')].filter(${visible})
      const e = campos.filter((x) => x.dataset.testid === q || x.placeholder === q || x.getAttribute('aria-label') === q).at(-1) ??
        campos.filter((x) => { let p = x.parentElement; for (let i = 0; i < 4 && p; i++, p = p.parentElement) { const t = (p.innerText || '').trim(); if (t.startsWith(q)) return true; if (t) return false } return false }).at(-1)
      if (!e) return false
      e.focus(); e.select?.(); return true
    })()`)
  /** Escribe en un campo por testID, texto de ejemplo, etiqueta accesible o título. */
  const escribir = async (cual, texto) => {
    if (!(await hasta(() => marcar(cual), 8000))) return false
    if (texto === '') await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
    else await cdp('Input.insertText', { text: texto })
    return true
  }
  const tecla = async (key, code, vk, modifiers = 0, text) => {
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, modifiers, ...(text ? { text } : {}) })
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers })
  }
  const texto = () => ev('document.body.innerText')
  const esperarTexto = (t, ms2 = 20000) => hasta(async () => (await texto()).includes(t), ms2)
  /** El texto está a la vista de verdad: nada lo tapa (que esté en la página no basta). */
  const seVe = (t, ms2 = 10000) =>
    hasta(() => ev(`(() => {
      const c = [...document.querySelectorAll('body *')].filter(${visible}).filter((e) => (e.textContent || '').includes(${s(t)}) && ![...e.children].some((h) => (h.textContent || '').includes(${s(t)})))
      return c.some((e) => { const r = e.getBoundingClientRect(); const p = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!p && (e === p || e.contains(p) || p.contains(e)) })
    })()`), ms2, 200).then(Boolean)
  const valor = (cual) => ev(`[...document.querySelectorAll(${s(css(cual))})].filter(${visible}).at(-1)?.value ?? ''`)
  const captura = async (nombre) => {
    if (!process.env.CAPTURAS) return
    mkdirSync(process.env.CAPTURAS, { recursive: true })
    const r = await cdp('Page.captureScreenshot', { format: 'png' })
    if (r.result?.data) writeFileSync(join(process.env.CAPTURAS, `${nombre}.png`), Buffer.from(r.result.data, 'base64'))
  }
  return { ...c, hay, pulsar, pulsarTexto, escribir, tecla, texto, esperarTexto, seVe, valor, captura }
}

// ───────── Odesk Code
const entorno = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'ELECTRON_RUN_AS_NODE'))
const abiertos = new Set()
/** Abre un Odesk Code con su propio HOME (otro «PC»). `main.ev` evalúa en el proceso principal (`require('electron')` disponible). */
export async function abrirOdesk(nombre, args = []) {
  const home = join(RAIZ, nombre)
  mkdirSync(join(home, '.claude'), { recursive: true })
  const puerto = await puertoLibre()
  const inspector = await puertoLibre()
  // `ODESK_BINARIO`: prueba la app ya empaquetada (p. ej. `release/linux-unpacked/odesk-agent`) en vez de la carpeta del proyecto.
  const binario = process.env.ODESK_BINARIO
  const proc = spawn(binario ?? ELECTRON, [`--inspect=127.0.0.1:${inspector}`, ...(binario ? [] : ['.']), `--remote-debugging-port=${puerto}`, ...args], {
    cwd: APP,
    stdio: process.env.DEPURAR ? 'inherit' : 'ignore',
    env: { ...entorno, HOME: home, XDG_CONFIG_HOME: join(home, '.config'), PATH: `${BIN}:${process.env.PATH}`, SHELL: '/bin/bash', ODESK_API_URL: API, ODESK_PERMITIR_HTTP: '1', ODESK_SIN_CAVEMAN: '1', ODESK_SIN_PLAYWRIGHT: '1', ODESK_PROCESO_POR_TURNO: '1', ODESK_CHROME_NATIVO: '0', ODESK_VOZ_MOTOR_FALSO: '1' }
  })
  abiertos.add(proc)
  const ventana = await conectarCdp(puerto, (t) => t.type === 'page' && !t.url.includes('navegador='))
  const nodo = await hasta(async () => (await (await fetch(`http://127.0.0.1:${inspector}/json`)).json())[0], 10000)
  const m = await abrirCdp(nodo.webSocketDebuggerUrl)
  await dormir(1500)
  const remoto = (op, entrada = {}) => ventana.ev(`window.api.remoto.operar(${JSON.stringify(op)}, ${JSON.stringify(entrada)})`)
  return {
    nombre,
    home,
    puerto,
    proc,
    ventana,
    remoto,
    main: { ev: (expr) => m.ev(expr, { includeCommandLineAPI: true }) },
    cerrar: async () => {
      ventana.cerrar()
      m.cerrar()
      abiertos.delete(proc)
      await cerrarApp(proc)
    }
  }
}
export const listo = (pc, ms = 30000) => hasta(() => pc.ventana.ev(`[...document.querySelectorAll('button')].some((b) => b.textContent.includes('Controlar otro PC'))`), ms)
export async function entrar(pc, { email, password }) {
  const r = await pc.ventana.ev(`window.api.sesion.iniciar(${JSON.stringify({ email, password })})`)
  await pc.ventana.cdp('Page.reload') // entrar por IPC no avisa a la pantalla de acceso
  return r?.ok === true && Boolean(await listo(pc))
}
/** Abre una sección de la barra lateral (si ya está abierta no la pulsa: la barra la cerraría). */
export const irA = (pc, seccion) =>
  pc.ventana.ev(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim().startsWith(${JSON.stringify(seccion)})); if (b && !b.classList.contains('activo')) b.click(); return !!b })()`)
/** Activa el control remoto de un Odesk y espera a que esté conectado al relevo. */
export async function activarControl(pc) {
  await pc.remoto('activar', { activo: true })
  return hasta(async () => {
    const e = await pc.remoto('estado')
    return e.conexion === 'conectado' && e
  })
}
/** Abre «Controlar otro PC» y se conecta a su página. */
export async function abrirControl(pc) {
  await irA(pc, 'Controlar otro PC')
  const web = await conectarCdp(pc.puerto, (t) => t.type === 'webview' && t.url.includes('/control'), 30000)
  await web.cdp('Runtime.enable')
  await web.cdp('Log.enable')
  await web.cdp('Page.enable')
  return web
}

/** Ejecuta la prueba, limpia siempre y sale con el resultado. */
export async function probar(fn) {
  const limpiar = async () => {
    for (const p of abiertos) await cerrarApp(p)
    try {
      api?.kill('SIGTERM')
    } catch {
      /* ya terminó */
    }
    if (compilada) {
      try {
        conBase(`DROP DATABASE IF EXISTS ${BASE} WITH (FORCE)`)
      } catch (e) {
        console.error(`No se pudo borrar la base temporal ${BASE}:`, e.message)
      }
    }
    if (!process.env.CONSERVAR) await borrarCarpeta(RAIZ)
  }
  process.on('SIGINT', () => void limpiar().then(() => process.exit(1)))
  try {
    await arrancarApi()
    await fn()
  } catch (e) {
    paso('la prueba termina', false, e?.stack ?? e)
  } finally {
    await limpiar()
  }
  console.log(resultado.fallos ? `\n${resultado.fallos} fallo(s) de ${resultado.total}` : `\nTodo bien (${resultado.total} comprobaciones)`)
  process.exit(resultado.fallos ? 1 : 0)
}
