/**
 * E2E real de «controlar el PC desde el navegador de otro PC» (`/control` del API):
 *  - API real (`../terminal-desk-api`, Postgres de verdad) sirviendo la web de control (`web/control/`, `pnpm web:control` en el API);
 *  - Odesk Code real (Electron, HOME temporal, `claude` falso: no gasta tokens) con el control remoto activado;
 *  - Chromium de Playwright (otro «PC») que abre el enlace «Copiar enlace» del panel, inicia sesión, vincula sin cámara,
 *    recarga en una ruta interna y habla con el Asistente del PC en vivo.
 * Uso: `pnpm build && pnpm e2e:control-web` (`DEPURAR=1` para ver Electron y el navegador; `CONSERVAR=1` deja los temporales).
 */
import { spawn, execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { direccionControlWeb, enlaceControlWeb } from '../../src/shared/remoto.ts'
import { borrarCarpeta, cerrarApp } from './comun.mjs'

const APP = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const API_DIR = resolve(APP, '..', 'terminal-desk-api')
const RAIZ = join(tmpdir(), `odesk-e2e-web-${Date.now()}`)
const HOME = join(RAIZ, 'home')
const BIN = join(RAIZ, 'bin')
const ELECTRON = join(APP, 'node_modules/.bin/electron')
const dormir = (ms) => new Promise((r) => setTimeout(r, ms))
let fallos = 0
const paso = (t, ok, extra = '') => {
  console.log(`${ok ? 'OK   ' : 'FALLO'} ${t}${extra && !ok ? ' — ' + String(extra).slice(0, 600) : ''}`)
  if (!ok) fallos++
}
const hasta = async (fn, ms = 15000, cada = 200) => {
  const fin = Date.now() + ms
  for (;;) {
    const v = await fn().catch(() => undefined)
    if (v) return v
    if (Date.now() > fin) return undefined
    await dormir(cada)
  }
}
const puertoLibre = () =>
  new Promise((r) => {
    const s = createServer()
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port
      s.close(() => r(p))
    })
  })

function buscarChromium() {
  if (process.env.ODESK_E2E_CHROMIUM) return process.env.ODESK_E2E_CHROMIUM
  const base = join(homedir(), '.cache', 'ms-playwright')
  if (!existsSync(base)) return undefined
  for (const d of readdirSync(base).filter((x) => /^chromium-\d+$/.test(x)).sort().reverse())
    for (const sub of ['chrome-linux64/chrome', 'chrome-linux/chrome', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium', 'chrome-win/chrome.exe']) {
      const ruta = join(base, d, sub)
      if (existsSync(ruta)) return ruta
    }
  return undefined
}
const CHROMIUM = buscarChromium()
if (!CHROMIUM) {
  console.error('Falta Chromium de Playwright (pnpm dlx playwright install chromium) u ODESK_E2E_CHROMIUM.')
  process.exit(1)
}
if (!existsSync(join(API_DIR, 'web', 'control', 'index.html'))) {
  console.error('Falta la web de control: cd ../terminal-desk-api && pnpm web:control')
  process.exit(1)
}

mkdirSync(join(HOME, '.claude'), { recursive: true })
mkdirSync(BIN, { recursive: true })

// ───────── `claude` falso: responde con trozos en vivo y «hecho: <mensaje>».
writeFileSync(
  join(BIN, 'claude'),
  `#!/usr/bin/env node
const a = process.argv.slice(2)
if (a[0] === '--version') { console.log('9.9.9 (Claude Code)'); process.exit(0) }
if (a[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'e2e@desk.local' })); process.exit(0) }
if (a.includes('--no-session-persistence')) {
  let t = ''; process.stdin.on('data', (d) => (t += d)); process.stdin.on('end', () => { console.log(JSON.stringify({ is_error: false, result: 'Título e2e' })); process.exit(0) })
  return
}
const sid = a.includes('--resume') ? a[a.indexOf('--resume') + 1] : 'ses-' + process.pid
const l = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
let iniciado = false, entrada = '', ultimo = '', alPermiso = null
const resultado = () => l({ type: 'result', subtype: 'success', is_error: false, session_id: sid, result: ultimo, usage: { input_tokens: 5, output_tokens: 2 } })
const delta = (t) => l({ type: 'stream_event', session_id: sid, parent_tool_use_id: null, event: { type: 'content_block_delta', delta: { type: 'text_delta', text: t } } })
const paso = (texto) => (ultimo = texto, l({ type: 'assistant', session_id: sid, parent_tool_use_id: null, message: { model: 'claude-sonnet-5-5', usage: { input_tokens: 5, output_tokens: 2 }, content: [{ type: 'text', text: texto }] } }))
function recibir(m) {
  if (!iniciado) { iniciado = true; l({ type: 'system', subtype: 'init', session_id: sid, model: 'claude-sonnet-5-5' }) }
  if (m.type === 'control_response') { if (alPermiso && m.response.request_id === 'perm1') { const f = alPermiso; alPermiso = null; f(m.response.response) } return }
  if (m.type === 'control_request') return l({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } })
  if (m.type !== 'user') return
  const texto = typeof m.message.content === 'string' ? m.message.content : JSON.stringify(m.message.content)
  l({ type: 'user', uuid: m.uuid, session_id: sid, message: m.message })
  if (texto.includes('PIDE-SUDO')) {
    alPermiso = (r) => { paso(r.behavior === 'allow' ? 'SUDO-APROBADO-WEB' : 'SUDO-DENEGADO-WEB'); resultado() }
    return l({ type: 'control_request', request_id: 'perm1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'sudo ls /root', description: 'listar /root' } } })
  }
  for (const t of ['Respuesta ', 'en vivo ', 'para el navegador. ']) delta(t)
  const imagenYSoltado = (texto.includes('"type":"image"') || texto.includes('captura-')) && (texto.includes('SOLTADO-WEB') || texto.includes('soltado.txt'))
  const respuesta = imagenYSoltado ? 'IMAGEN-Y-SOLTADO-WEB' : texto.includes('CONTENIDO-ADJUNTO-WEB') || texto.includes('nota-web.txt') ? 'ADJUNTO-RECIBIDO-WEB' : texto.includes('hola desde el navegador') ? 'Recibido desde el navegador de otro PC.' : 'hecho'
  setTimeout(() => { paso(respuesta); resultado() }, 300)
}
process.stdin.on('data', (d) => { entrada += d; let n; while ((n = entrada.indexOf('\\n')) >= 0) { const x = entrada.slice(0, n); entrada = entrada.slice(n + 1); if (x.trim()) recibir(JSON.parse(x)) } })
process.stdin.on('end', () => process.exit(0))
`
)
chmodSync(join(BIN, 'claude'), 0o755)
// ───────── `sudo` falso: solo acepta la contraseña de prueba (nunca se usa el sudo real ni tu contraseña).
const CLAVE_PC = 'clave-del-pc-e2e'
writeFileSync(
  join(BIN, 'sudo'),
  `#!/usr/bin/env node
let t = ''
process.stdin.on('data', (d) => (t += d))
process.stdin.on('end', () => { if (t.split('\\n')[0] === ${JSON.stringify(CLAVE_PC)}) process.exit(0); process.stderr.write('Sorry, try again.\\n'); process.exit(1) })
`
)
chmodSync(join(BIN, 'sudo'), 0o755)

// ───────── API real (sirve /control)
const hijos = []
console.log('… compilando y arrancando el API real')
execFileSync('pnpm', ['exec', 'tsc', '-p', 'tsconfig.build.json'], { cwd: API_DIR, stdio: 'inherit' })
const puertoApi = await puertoLibre()
// `localhost` (no 127.0.0.1): el navegador lo trata como contexto seguro y la web solo acepta http en red local.
const API = `http://localhost:${puertoApi}`
const API_LOG = join(RAIZ, 'api.log')
const logApi = openSync(API_LOG, 'a')
hijos.push(spawn('node', ['dist/main.js'], { cwd: API_DIR, stdio: ['ignore', logApi, logApi], env: { ...process.env, PORT: String(puertoApi), REMOTO_PUSH: '0', THROTTLE_AUTH_FACTOR: '100', SMTP_HOST: '' } }))
if (!(await hasta(async () => (await fetch(`${API}/auth/google/disponible`)).ok, 30000))) throw new Error('el API no arrancó: ' + readFileSync(API_LOG, 'utf8').slice(-2000))
const http = async (metodo, ruta, cuerpo) => {
  const r = await fetch(API + ruta, { method: metodo, headers: cuerpo ? { 'content-type': 'application/json' } : {}, ...(cuerpo ? { body: JSON.stringify(cuerpo) } : {}) })
  const t = await r.text()
  return { status: r.status, cuerpo: t ? JSON.parse(t) : undefined }
}
const EMAIL = `e2e-web-${Date.now()}@desk.local`
const CLAVE = 'clave-de-cuenta-e2e'
await http('POST', '/auth/register', { email: EMAIL, password: CLAVE })
const codigo = await hasta(async () => readFileSync(API_LOG, 'utf8').match(new RegExp(`Para ${EMAIL.replace(/[.+]/g, '\\$&')}[\\s\\S]*?Tu código es: (\\d{6})`))?.[1], 10000)
paso('cuenta de prueba creada en el API real', (await http('POST', '/auth/verify', { email: EMAIL, code: codigo, password: CLAVE })).status === 200)

const pagControl = await fetch(`${API}/control/`)
paso('el API sirve la web de control con su CSP', pagControl.ok && (pagControl.headers.get('content-security-policy') ?? '').includes("script-src 'self'"))

// ───────── Cliente CDP mínimo (Electron y Chromium)
async function conectarCdp(puerto, filtro) {
  const pagina = await hasta(async () => (await (await fetch(`http://127.0.0.1:${puerto}/json`)).json()).find(filtro), 60000, 500)
  if (!pagina) throw new Error(`sin página CDP en ${puerto}`)
  const ws = new WebSocket(pagina.webSocketDebuggerUrl)
  await new Promise((r) => (ws.onopen = r))
  let n = 0
  const esp = new Map()
  const consola = []
  const oyentes = new Map()
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data)
    if (d.id && esp.has(d.id)) {
      esp.get(d.id)(d)
      esp.delete(d.id)
    } else if (d.method === 'Runtime.consoleAPICalled') consola.push(d.params.args.map((a) => a.value ?? a.description).join(' '))
    else if (d.method === 'Log.entryAdded') consola.push(d.params.entry.text)
    if (d.method && oyentes.has(d.method)) for (const f of oyentes.get(d.method)) f(d.params)
    if (d.method === 'Runtime.exceptionThrown') consola.push('EXCEPCIÓN ' + (d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text))
  }
  const cdp = (method, params = {}) =>
    new Promise((r) => {
      const id = ++n
      esp.set(id, r)
      ws.send(JSON.stringify({ id, method, params }))
    })
  const ev = async (expr) => {
    const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
    if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails).slice(0, 500))
    return r.result?.result?.value
  }
  const alEvento = (metodo, f) => oyentes.set(metodo, [...(oyentes.get(metodo) ?? []), f])
  return { cdp, ev, consola, alEvento, cerrar: () => ws.close() }
}

// ───────── Odesk Code real
const entorno = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'ELECTRON_RUN_AS_NODE'))
const CDP_PC = await puertoLibre()
const proc = spawn(ELECTRON, ['.', `--remote-debugging-port=${CDP_PC}`], {
  cwd: APP,
  stdio: process.env.DEPURAR ? 'inherit' : 'ignore',
  env: { ...entorno, HOME, PATH: `${BIN}:${process.env.PATH}`, ODESK_API_URL: API, ODESK_PERMITIR_HTTP: '1', ODESK_SIN_CAVEMAN: '1', ODESK_SIN_PLAYWRIGHT: '1', ODESK_PROCESO_POR_TURNO: '1', ODESK_VOZ_MOTOR_FALSO: '1' },
})
const CDP_WEB = await puertoLibre()
const PERFIL = join(RAIZ, 'chromium')
let navegador
async function limpiar() {
  try { navegador?.kill('SIGKILL') } catch { /* ya terminó */ }
  await cerrarApp(proc)
  for (const h of hijos) try { h.kill('SIGTERM') } catch { /* ya terminó */ }
  if (!process.env.CONSERVAR) await borrarCarpeta(RAIZ)
}
process.on('SIGINT', () => void limpiar().then(() => process.exit(1)))

try {
  const pc = await conectarCdp(CDP_PC, (t) => t.type === 'page' && !t.url.includes('navegador='))
  await dormir(1500)
  const remoto = (op, entrada = {}) => pc.ev(`window.api.remoto.operar(${JSON.stringify(op)}, ${JSON.stringify(entrada)})`)
  const login = await pc.ev(`window.api.sesion.iniciar({email:${JSON.stringify(EMAIL)},password:${JSON.stringify(CLAVE)}})`)
  paso('Odesk Code entra con la cuenta', login?.ok === true, JSON.stringify(login))
  // Entrar por IPC no avisa a la pantalla de acceso: se recarga para que se monte la App (atiende, p. ej., el audio del dictado).
  await pc.cdp('Page.reload')
  paso('la ventana del PC pasa a la App con la sesión', Boolean(await hasta(async () => (await pc.ev(`!!document.querySelector('.barra-lateral, .sidebar, aside, nav')`).catch(() => false)) || undefined, 30000)))
  const carpeta = join(RAIZ, 'tienda')
  mkdirSync(carpeta, { recursive: true })
  writeFileSync(join(carpeta, 'README.md'), '# Tienda\n')
  const git = (...args) => execFileSync('git', ['-c', 'user.name=e2e', '-c', 'user.email=e2e@desk.local', ...args], { cwd: carpeta, encoding: 'utf8' })
  git('init', '-q', '-b', 'main')
  git('add', '.')
  git('commit', '-q', '-m', 'inicio')
  const ag = await pc.ev(`window.api.proyectos.agregar({proyectos:[{nombre:'Tienda',ruta:${JSON.stringify(carpeta)}}]})`)
  const idTienda = ag.datos?.proyectos?.find((p) => p.nombre === 'Tienda')?.id
  paso('registra un proyecto', Boolean(idTienda), JSON.stringify(ag.errores))
  await remoto('activar', { activo: true })
  const e1 = await hasta(async () => {
    const e = await remoto('estado')
    return e.conexion === 'conectado' && e
  })
  paso('el control remoto del PC se conecta al relevo', Boolean(e1))

  const { qr } = await remoto('nuevoQr')
  const enlace = enlaceControlWeb(qr.texto)
  paso('el panel da el enlace para otro PC (código en el fragmento)', Boolean(enlace?.startsWith(`${API}/control/vincular#codigo=`)), enlace)
  paso('y la dirección de la web de control', direccionControlWeb(qr.texto) === `${API}/control`)

  // ───────── «Otro PC»: Chromium limpio
  navegador = spawn(CHROMIUM, [...(process.env.DEPURAR ? [] : ['--headless=new']), `--remote-debugging-port=${CDP_WEB}`, `--user-data-dir=${PERFIL}`, '--no-first-run', '--no-default-browser-check', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--window-size=1400,900', 'about:blank'], { stdio: 'ignore' })
  const web = await conectarCdp(CDP_WEB, (t) => t.type === 'page')
  await web.cdp('Runtime.enable')
  await web.cdp('Log.enable')
  await web.cdp('Page.enable')
  await web.cdp('Page.navigate', { url: enlace })
  const hay = (sel) => web.ev(`!!document.querySelector(${JSON.stringify(sel)})`)
  const escribir = async (sel, texto) => {
    await web.ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.focus(); e.select?.(); return true })()`)
    await web.cdp('Input.insertText', { text: texto })
  }
  const pulsar = (sel) => web.ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.click(); return true })()`)
  const textoPagina = () => web.ev('document.body.innerText')

  paso('la web abre en el login (sin selector de servidor)', Boolean(await hasta(() => hay('[data-testid="login-email"]'), 30000)) && !(await hay('[data-testid="cambiar-servidor"]')))
  paso('el código ya no está en la barra de direcciones', !(await web.ev('location.href')).includes('codigo='))
  await escribir('[data-testid="login-email"]', EMAIL)
  await escribir('[data-testid="login-password"]', CLAVE)
  await pulsar('[data-testid="login-entrar"]')
  const relleno = await hasta(async () => {
    const v = await web.ev(`document.querySelector('[data-testid="codigo-vinculacion"]')?.value ?? ''`)
    return v.startsWith('odesk://vincular?') && v
  }, 20000)
  paso('tras entrar abre «Vincular» con el código del enlace ya puesto', relleno === qr.texto, relleno)
  await pulsar('[data-testid="vincular"]')
  const enEquipo = await hasta(async () => (await web.ev('location.pathname')).startsWith(`/control/equipo/${e1.equipoId}`) && true, 25000)
  paso('vincula sin cámara y entra al equipo', Boolean(enEquipo), `${await web.ev('location.pathname')} · ${(await textoPagina()).slice(0, 300)}`)
  const vinculado = await hasta(async () => {
    const e = await remoto('estado')
    return e.vinculos.find((v) => v.enLinea) ?? undefined
  })
  paso('el PC lista el navegador vinculado y en línea', Boolean(vinculado), JSON.stringify((await remoto('estado')).vinculos))
  paso('con un nombre reconocible («Odesk web · Chrome · …»)', /^Odesk web · Chrome/.test(vinculado?.nombre ?? ''), vinculado?.nombre)

  // Recarga completa en una ruta interna: el API devuelve la página y la sesión y el vínculo siguen.
  await web.cdp('Page.navigate', { url: `${API}/control/equipo/${e1.equipoId}/conversacion?proyectoId=${idTienda}` })
  paso('una ruta interna se abre directamente (recarga)', Boolean(await hasta(() => hay('[data-testid="chat-entrada"]'), 30000)), (await textoPagina()).slice(0, 300))
  await escribir('[data-testid="chat-entrada"]', 'hola desde el navegador')
  await hasta(async () => (await pulsar('[data-testid="chat-enviar"]')) || undefined, 5000)
  const respuesta = await hasta(async () => (await textoPagina()).includes('Recibido desde el navegador de otro PC.'), 30000)
  paso('el Asistente del PC responde y se ve en el navegador', Boolean(respuesta), (await textoPagina()).slice(-500))

  // ───────── Utilidades de la interfaz (react-native-web: Pressable = elemento con role/tabindex)
  const visible = `(e) => e.getClientRects().length > 0`
  const pulsarTexto = (texto) =>
    web.ev(`(() => {
      const vis = ${visible}
      const c = [...document.querySelectorAll('[role="button"],[role="menuitem"],[role="link"],[tabindex],button,a')].filter((e) => vis(e) && (e.innerText || '').includes(${JSON.stringify(texto)}))
      c.sort((a, b) => (a.innerText || '').length - (b.innerText || '').length)
      if (!c[0]) return false
      c[0].click()
      return true
    })()`)
  const esperarTexto = (texto, ms = 20000) => hasta(async () => (await textoPagina()).includes(texto), ms)
  const ir = async (ruta) => {
    await web.cdp('Page.navigate', { url: `${API}/control${ruta}` })
    await dormir(400)
  }
  const captura = async (nombre) => {
    if (!process.env.CAPTURAS) return
    mkdirSync(process.env.CAPTURAS, { recursive: true })
    const r = await web.cdp('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(process.env.CAPTURAS, `${nombre}.png`), Buffer.from(r.result.data, 'base64'))
  }
  const valorDe = (sel) => web.ev(`document.querySelector(${JSON.stringify(sel)})?.value ?? ''`)
  /** Si sale el modal de contraseña del PC, la escribe y confirma. */
  const contrasenaSiPide = async (clave = CLAVE_PC, ms = 8000) => {
    if (!(await hasta(() => hay('[data-testid="modal-contrasena"]'), ms))) return false
    await escribir('[data-testid="modal-contrasena"]', clave)
    await pulsar('[data-testid="modal-aceptar"]')
    return true
  }

  // ───────── Aprobación del Asistente con la contraseña del PC
  await escribir('[data-testid="chat-entrada"]', 'PIDE-SUDO desde el navegador')
  await pulsar('[data-testid="chat-enviar"]')
  paso('la aprobación (sudo) aparece en el chat del navegador', Boolean(await hasta(() => hay('[data-testid="aprobacion-password"]'), 30000)), (await textoPagina()).slice(-400))
  await escribir('[data-testid="aprobacion-password"]', 'clave-mala')
  await pulsar('[data-testid="aprobacion-aprobar"]')
  const rechazo = await hasta(async () => /Contraseña incorrecta/.test(await textoPagina()) && (await hay('[data-testid="aprobacion-password"]')), 15000)
  paso('contraseña incorrecta → no aprueba y sigue pidiéndola', Boolean(rechazo), (await textoPagina()).slice(-500))
  await captura('sudo-mala')
  await escribir('[data-testid="aprobacion-password"]', CLAVE_PC)
  await pulsar('[data-testid="aprobacion-aprobar"]')
  await captura('sudo-ok')
  paso('contraseña correcta → el CLI recibe el permiso', Boolean(await esperarTexto('SUDO-APROBADO-WEB', 30000)), (await textoPagina()).slice(-500))

  // ───────── Adjuntar un archivo desde el disco del otro PC
  const adjunto = join(RAIZ, 'nota-web.txt')
  writeFileSync(adjunto, 'CONTENIDO-ADJUNTO-WEB: hola\n')
  await web.cdp('Page.setInterceptFileChooserDialog', { enabled: true })
  const selector = new Promise((r) => web.alEvento('Page.fileChooserOpened', r))
  await pulsar('[data-testid="chat-adjuntar"]')
  await hasta(async () => (await pulsarTexto('Archivo (PDF, texto')) || undefined, 8000)
  const abierto = await Promise.race([selector, dormir(10000).then(() => undefined)])
  await captura('adjuntar')
  paso('«Adjuntar → Archivo» abre el selector de archivos del navegador', Boolean(abierto))
  if (abierto) await web.cdp('DOM.setFileInputFiles', { files: [adjunto], backendNodeId: abierto.backendNodeId })
  paso('el adjunto sube al PC y queda listo', Boolean(await esperarTexto('nota-web.txt', 20000)), (await textoPagina()).slice(-400))
  await hasta(async () => !(await web.ev(`!!document.querySelector('[data-testid="chat-enviar"]')?.closest('[aria-disabled="true"]')`)) || undefined, 10000)
  await escribir('[data-testid="chat-entrada"]', 'mira el adjunto')
  await pulsar('[data-testid="chat-enviar"]')
  paso('el Asistente del PC recibe el archivo adjunto', Boolean(await esperarTexto('ADJUNTO-RECIBIDO-WEB', 30000)), (await textoPagina()).slice(-500))
  paso(
    'la burbuja del mensaje enseña el archivo adjunto',
    Boolean(await hasta(() => web.ev(`[...document.querySelectorAll('[data-testid="turno-adjuntos"]')].some((e) => e.innerText.includes('nota-web.txt'))`), 10000)),
    await web.ev(`(() => { const t = [...document.querySelectorAll('*')].find((e) => e.childElementCount === 0 && e.textContent === 'mira el adjunto'); return (t?.parentElement?.parentElement?.outerHTML ?? 'sin burbuja').slice(0, 1500) })()`)
  )

  // ───────── Pegar una captura (Ctrl+V), soltar un archivo sobre el chat y enviar con Enter (Shift+Enter = salto de línea)
  const PNG_1X1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
  await web.ev(`(() => {
    const b = Uint8Array.from(atob(${JSON.stringify(PNG_1X1)}), (c) => c.charCodeAt(0))
    const dt = new DataTransfer()
    dt.items.add(new File([b], 'image.png', { type: 'image/png' }))
    const campo = document.querySelector('[data-testid="chat-entrada"]')
    campo.focus()
    campo.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
    return true
  })()`)
  const pegada = await hasta(async () => (await web.ev(`[...document.querySelectorAll('[data-testid="chat-pendiente"]')].map((e) => e.innerText).join('|')`)).match(/captura-\d{6}\.png/)?.[0], 20000)
  await captura('pegar-captura')
  paso('pegar una captura con Ctrl+V la adjunta con su nombre', Boolean(pegada), web.consola.slice(-5).join(' | '))
  const soltarEn = (tipo) => web.ev(`(() => {
    window.__dtE2e ??= (() => { const dt = new DataTransfer(); dt.items.add(new File(['SOLTADO-WEB: hola\\n'], 'soltado.txt', { type: 'text/plain' })); return dt })()
    const ev = new DragEvent(${JSON.stringify(tipo)}, { dataTransfer: window.__dtE2e, bubbles: true, cancelable: true })
    document.querySelector('[data-testid="chat-entrada"]').dispatchEvent(ev)
    return JSON.stringify({ atendido: ev.defaultPrevented, tipos: [...(ev.dataTransfer?.types ?? [])] })
  })()`)
  const entrar = await soltarEn('dragenter')
  await soltarEn('dragover')
  paso('arrastrar archivos sobre el chat enseña «Suelta para adjuntar»', Boolean(await hasta(() => hay('[data-testid="chat-soltar"]'), 5000)), entrar)
  await captura('arrastrar')
  await soltarEn('drop')
  paso('soltar un archivo sobre el chat lo adjunta', Boolean(await hasta(async () => (await web.ev(`[...document.querySelectorAll('[data-testid="chat-pendiente"]')].length`)) === 2 && !(await hay('[data-testid="chat-soltar"]')), 20000)))
  await hasta(async () => !(await web.ev(`!!document.querySelector('[data-testid="chat-enviar"]')?.closest('[aria-disabled="true"]')`)) || undefined, 15000)
  const tecla = async (modificadores) => {
    for (const type of ['keyDown', 'keyUp']) await web.cdp('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, modifiers: modificadores, ...(type === 'keyDown' ? { text: '\r' } : {}) })
  }
  await escribir('[data-testid="chat-entrada"]', 'primera línea')
  await tecla(8) // Shift+Enter
  await web.cdp('Input.insertText', { text: 'segunda línea' })
  paso('Shift+Enter hace un salto de línea sin enviar', (await valorDe('[data-testid="chat-entrada"]')) === 'primera línea\nsegunda línea', await valorDe('[data-testid="chat-entrada"]'))
  await tecla(0) // Enter
  paso('Enter envía el mensaje con sus adjuntos y vacía el campo', Boolean(await hasta(async () => (await valorDe('[data-testid="chat-entrada"]')) === '' && !(await hay('[data-testid="chat-pendiente"]')), 15000)), await valorDe('[data-testid="chat-entrada"]'))
  const burbuja = await hasta(async () => {
    const t = await web.ev(`[...document.querySelectorAll('[data-testid="turno-adjuntos"]')].map((e) => e.innerText).join('|')`)
    return t.includes('soltado.txt') && pegada && t.includes(pegada) && t
  }, 15000)
  await captura('enviado-con-enter')
  paso('la burbuja enseña la captura pegada y el archivo soltado', Boolean(burbuja))
  paso('el Asistente del PC recibe la imagen y el archivo', Boolean(await esperarTexto('IMAGEN-Y-SOLTADO-WEB', 30000)), (await textoPagina()).slice(-500))

  // ───────── Dictado por voz (micrófono falso de Chromium → webm → PC decodifica → motor de voz)
  await pulsar('[data-testid="chat-dictar"]')
  const grabando = await hasta(() => hay('[data-testid="dictado-grabando"]'), 10000)
  paso('el dictado graba con el micrófono del navegador', Boolean(grabando), web.consola.slice(-5).join(' | '))
  await dormir(2500)
  await pulsar('[data-testid="dictado-terminar"]')
  await dormir(600)
  await captura('dictado-tras-terminar')
  const vistos = new Set()
  const dictado = await hasta(async () => {
    vistos.add((await textoPagina()).slice(-160).replace(/\s+/g, ' '))
    const v = await valorDe('[data-testid="chat-entrada"]')
    return v.includes('dictado de prueba con') && v
  }, 40000)
  await captura('dictado')
  paso('el audio se transcribe en el PC y el texto aparece en el campo', Boolean(dictado) && Number(/con ([\d.]+) s/.exec(dictado)?.[1] ?? 0) >= 1.5, `${dictado} · ${[...vistos].slice(-6).join(' || ')}`)

  // ───────── Terminal: abrir, escribir (desbloqueo con la contraseña) y leer la salida
  await ir(`/equipo/${e1.equipoId}/terminales`)
  await hasta(() => hay('[data-testid="terminal-nueva"]'), 20000)
  await hasta(async () => !(await web.ev(`document.querySelector('[data-testid="terminal-nueva"]')?.getAttribute('aria-disabled') === 'true'`)) || undefined, 15000)
  await pulsar('[data-testid="terminal-nueva"]')
  await hasta(async () => (await pulsarTexto('Terminal (shell)')) || undefined, 8000)
  paso('abre una terminal del proyecto en el PC', Boolean(await hasta(() => hay('[data-testid="terminal-entrada"]'), 20000)), (await textoPagina()).slice(0, 300))
  await escribir('[data-testid="terminal-entrada"]', 'echo hola-$((40+2))-web')
  await pulsar('[data-testid="terminal-enviar"]')
  paso('escribir en la terminal pide la contraseña del PC', await contrasenaSiPide(), (await textoPagina()).slice(-300))
  const salida = await hasta(async () => (await web.ev(`document.querySelector('[data-testid="terminal-salida"]')?.innerText ?? ''`)).includes('hola-42-web'), 20000)
  paso('el comando se ejecuta en el PC y la salida se ve en el navegador', Boolean(salida), await web.ev(`document.querySelector('[data-testid="terminal-salida"]')?.innerText?.slice(-300) ?? ''`))

  // ───────── Archivos: abrir, editar y guardar (ya desbloqueado)
  await ir(`/equipo/${e1.equipoId}/archivos?proyecto=${idTienda}`)
  paso('el explorador lista la carpeta del proyecto', Boolean(await hasta(() => hay('[data-testid="entrada-README.md"]'), 20000)), (await textoPagina()).slice(0, 300))
  await pulsar('[data-testid="entrada-README.md"]')
  paso('abre el archivo', Boolean(await hasta(() => hay('[data-testid="archivo-editar"]'), 20000)) && (await esperarTexto('# Tienda', 5000)), (await textoPagina()).slice(0, 300))
  await pulsar('[data-testid="archivo-editar"]')
  await hasta(() => hay('[data-testid="archivo-editor"]'), 8000)
  await escribir('[data-testid="archivo-editor"]', '# Tienda\n\nEditado desde el navegador.\n')
  await pulsar('[data-testid="archivo-guardar"]')
  await contrasenaSiPide(CLAVE_PC, 3000)
  const enDisco = await hasta(async () => readFileSync(join(carpeta, 'README.md'), 'utf8').includes('Editado desde el navegador'), 15000)
  paso('guarda el archivo en el disco del PC', Boolean(enDisco), readFileSync(join(carpeta, 'README.md'), 'utf8'))

  // ───────── Git: ver el cambio y hacer commit
  await ir(`/equipo/${e1.equipoId}/versiones?proyecto=${idTienda}`)
  paso('Versiones muestra el archivo cambiado', Boolean(await hasta(() => hay('[data-testid="git-archivo-README.md"]'), 25000)), (await textoPagina()).slice(0, 400))
  await pulsarTexto('Preparar todo')
  await hasta(async () => (await textoPagina()).includes('PREPARADOS · 2') || undefined, 15000)
  await hasta(() => hay('input[placeholder="Tu nombre"]'), 5000)
  // HOME temporal: git aún no sabe quién eres y la pantalla lo pide (como en un equipo recién instalado).
  if (await hay('input[placeholder="Tu nombre"]')) {
    await escribir('input[placeholder="Tu nombre"]', 'Persona e2e')
    await escribir('input[placeholder="tu@correo.com"]', 'e2e@desk.local')
    await pulsarTexto('Guardar')
    await hasta(async () => !(await hay('input[placeholder="Tu nombre"]')) || undefined, 10000)
  }
  await escribir('[data-testid="git-mensaje"]', 'commit desde el navegador')
  await pulsar('[data-testid="git-commit"]')
  await contrasenaSiPide(CLAVE_PC, 3000)
  const commit = await hasta(async () => git('log', '-1', '--format=%s').trim() === 'commit desde el navegador', 20000)
  await captura('commit')
  paso('el commit se hace en el repo del PC', Boolean(commit), `${git('log', '-1', '--format=%s')} · ${(await textoPagina()).slice(0, 300)}`)

  // ───────── Descargar al disco del otro PC (video exportado en el PC)
  const clip = join(RAIZ, 'clip.mp4')
  execFileSync(join(APP, 'node_modules', 'ffmpeg-static', 'ffmpeg'), ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=540x960:rate=30:duration=2', '-pix_fmt', 'yuv420p', clip])
  const montado = await pc.ev(`(async () => {
    const v = await window.api.videos.operar('crear', { proyectoId: ${JSON.stringify(idTienda)}, titulo: 'Video para el navegador' })
    const r = await window.api.videos.operar('importar', { id: v.id, ruta: ${JSON.stringify(clip)} })
    await window.api.videos.operar('guardarGuion', { id: v.id, guion: { ...v.guion, pasos: [{ id: 'p1', titulo: 'Paso', tramos: [{ id: 't1', clip: r.clip.id, inicioMs: 0, finMs: 1500, velocidad: 1, narracion: '', toques: [] }] }] } })
    const t = await window.api.videos.operar('montar', { id: v.id, formato: 'vertical', resolucion: { ancho: 640, alto: 360 } })
    for (let i = 0; i < 200; i++) {
      await new Promise((r) => setTimeout(r, 400))
      const e = (await window.api.videos.operar('estado', {})).find((x) => x.id === t.id)
      if (e && ['terminado', 'error', 'cancelado'].includes(e.estado)) return e.estado
    }
    return 'tarde'
  })()`)
  paso('el PC exporta un video de prueba', montado === 'terminado', montado)
  const DESCARGAS = join(RAIZ, 'descargas')
  mkdirSync(DESCARGAS, { recursive: true })
  await web.cdp('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DESCARGAS, eventsEnabled: true })
  await ir(`/equipo/${e1.equipoId}/videos`)
  await esperarTexto('Video para el navegador', 20000)
  await pulsarTexto('Video para el navegador')
  await hasta(async () => (await pulsarTexto('Bajar la última')) || undefined, 8000)
  await contrasenaSiPide(CLAVE_PC, 3000)
  const bajado = await hasta(async () => {
    const f = readdirSync(DESCARGAS).find((x) => x.endsWith('.mp4'))
    return f && readFileSync(join(DESCARGAS, f)).subarray(4, 8).toString() === 'ftyp' && f
  }, 60000)
  paso('el MP4 se descarga al disco del navegador (no a la caché del celular)', Boolean(bajado), `${readdirSync(DESCARGAS).join(', ')} · ${(await textoPagina()).slice(-300)}`)

  // ───────── Repaso de todas las pantallas del equipo: abren sin excepciones ni errores
  const PANTALLAS = ['', 'proyectos', 'asistente', 'mas', 'chat', `proyecto/${idTienda}`, 'servicios', 'terminales', 'tareas', `versiones?proyecto=${idTienda}`, `archivos?proyecto=${idTienda}`,
    'api', 'navegador', 'herramientas', 'memoria', 'programadas', 'comandos', 'permisos', 'credenciales', 'ramas', 'trazas', 'evals', 'consumo', 'github', 'remoto',
    'agentes', 'proveedores', 'configurar', 'compilaciones', 'videos', 'contactos', 'mensajes']
  const malas = []
  for (const ruta of PANTALLAS) {
    const antes = web.consola.length
    await ir(`/equipo/${e1.equipoId}/${ruta}`)
    await dormir(2500)
    const texto = await textoPagina()
    const nuevas = web.consola.slice(antes).filter((l) => l.startsWith('EXCEPCIÓN') || /Uncaught|is not a function|Cannot read prop/.test(l))
    const roto = /Something went wrong|Unmatched Route|This screen doesn't exist|is not available on web|not supported on web/i.test(texto)
    if (nuevas.length || roto || texto.trim().length < 20) malas.push(`${ruta || '(inicio)'}: ${roto ? texto.slice(0, 160) : ''}${nuevas.join(' | ').slice(0, 300)}${texto.trim().length < 20 ? ' [vacía]' : ''}`)
  }
  paso(`las ${PANTALLAS.length} pantallas del equipo abren en el navegador sin errores`, malas.length === 0, malas.join('\n'))
  const avisos = []
  for (const ruta of PANTALLAS) {
    await ir(`/equipo/${e1.equipoId}/${ruta}`)
    await dormir(1800)
    const m = /(No se pudo[^\n]{0,120}|no está disponible[^\n]{0,80}|Error[^\n]{0,120})/.exec(await textoPagina())
    if (m) avisos.push(`${ruta || '(inicio)'}: ${m[1]}`)
  }
  if (avisos.length) console.log('AVISO pantallas con mensajes de error visibles:\n  ' + avisos.join('\n  '))

  // ───────── Cerrar sesión en la web: olvida la clave y los PCs vinculados
  await ir('/cuenta')
  await esperarTexto('Cerrar sesión', 15000)
  await pulsarTexto('Cerrar sesión')
  await hasta(async () => (await pulsar('[data-testid="modal-aceptar"]')) || undefined, 5000)
  const fuera = await hasta(() => hay('[data-testid="login-email"]'), 15000)
  const restos = await web.ev(`JSON.stringify(Object.entries(localStorage).filter(([k, v]) => k.startsWith('odesk.remoto') && /identidad":\\{/.test(v)))`)
  paso('«Cerrar sesión» vuelve al login y borra la identidad del vínculo', Boolean(fuera) && restos === '[]', restos)

  const csp = web.consola.filter((l) => /Content Security Policy|Refused to/i.test(l))
  paso('sin violaciones de la CSP', csp.length === 0, csp.join('\n'))
  const excepciones = web.consola.filter((l) => l.startsWith('EXCEPCIÓN'))
  paso('sin excepciones en la página', excepciones.length === 0, excepciones.join('\n'))
  if (process.env.DEPURAR) console.log(web.consola.join('\n'))
  web.cerrar()
  pc.cerrar()
} catch (e) {
  paso('el recorrido terminó sin errores', false, e instanceof Error ? e.stack : String(e))
} finally {
  await limpiar()
}
console.log(fallos ? `\n${fallos} fallo(s)` : '\nTodo bien')
process.exit(fallos ? 1 : 0)
