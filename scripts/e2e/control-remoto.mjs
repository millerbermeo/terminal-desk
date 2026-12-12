/**
 * Prueba de punta a punta del CONTROL DESDE EL CELULAR con todo real menos el modelo y el teléfono:
 *  - API real (`../terminal-desk-api`, Postgres de verdad) en un puerto propio, o la de `API_URL` (+ `API_LOG` con su salida);
 *  - Odesk Code real (Electron, HOME temporal: no toca ~/.odesk-agent ni el Odesk instalado) con un `claude` falso (no gasta tokens)
 *    y un `sudo` falso (contraseña de prueba: no usa la tuya);
 *  - dos «celulares» emulados que hablan el mismo protocolo que la app móvil (mismo cifrado: src/shared/remoto-cripto.ts).
 *
 *      pnpm build && pnpm e2e:control-remoto
 *
 * Comprueba: presencia, vinculación por QR (rechaza pruebas falsas, de un solo uso), métodos, enviar al Asistente y ver su
 * respuesta en vivo, aprobar un `sudo` con la contraseña del equipo (incorrecta → rechazo), ver desde el celular lo lanzado en
 * el PC, la pestaña «Conversaciones» del PC (lo del celular en vivo, su aprobación y el final una sola vez), herramientas con
 * confirmación, dos celulares a la vez, repeticiones descartadas y revocar desde el PC.
 */
import { spawn, execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { abrirSobre, azar, cifrarSobre, claveDePareja, FiltroRepeticion, leerQr, nuevaIdentidad, pruebaVinculacion } from '../../src/shared/remoto-cripto.ts'
import { aplicarEvento, turnoNuevo } from '../../src/shared/remoto-turnos.ts'

const APP = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const API_DIR = resolve(APP, '..', 'terminal-desk-api')
const RAIZ = join(tmpdir(), `odesk-e2e-remoto-${Date.now()}`)
const HOME = join(RAIZ, 'home')
const BIN = join(RAIZ, 'bin')
const CDP = Number(process.env.CDP ?? 9341)
const ELECTRON = join(APP, 'node_modules/.bin/electron')
const CLAVE_PC = 'clave-del-pc-e2e'
const dormir = (ms) => new Promise((r) => setTimeout(r, ms))
let fallos = 0
const paso = (t, ok, extra = '') => {
  console.log(`${ok ? 'OK   ' : 'FALLO'} ${t}${extra && !ok ? ' — ' + String(extra).slice(0, 400) : ''}`)
  if (!ok) fallos++
}
const hasta = async (fn, ms = 15000, cada = 150) => {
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

mkdirSync(join(HOME, '.claude'), { recursive: true })
mkdirSync(BIN, { recursive: true })

// ───────── `claude` falso: proceso stream-json; «PIDE-SUDO» pide permiso para un Bash con sudo y espera la respuesta.
const VOLCADO = join(RAIZ, 'claude.jsonl')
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
let iniciado = false, entrada = '', ultimo = '', alPermiso = null
const resultado = () => l({ type: 'result', subtype: 'success', is_error: false, session_id: sid, result: ultimo, usage: { input_tokens: 5, output_tokens: 2 }, modelUsage: { 'claude-sonnet-5-5': { inputTokens: 5, outputTokens: 2, costUSD: 0.001, contextWindow: 200000 } } })
const delta = (t) => l({ type: 'stream_event', session_id: sid, parent_tool_use_id: null, event: { type: 'content_block_delta', delta: { type: 'text_delta', text: t } } })
const paso = (texto) => (ultimo = texto, l({ type: 'assistant', session_id: sid, parent_tool_use_id: null, message: { model: 'claude-sonnet-5-5', usage: { input_tokens: 5, output_tokens: 2 }, content: [{ type: 'text', text: texto }] } }))
function recibir(m) {
  if (!iniciado) { iniciado = true; l({ type: 'system', subtype: 'init', session_id: sid, model: 'claude-sonnet-5-5' }) }
  if (m.type === 'control_response') { if (alPermiso && m.response.request_id === 'perm1') { const f = alPermiso; alPermiso = null; f(m.response.response) } return }
  if (m.type === 'control_request') return l({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } })
  if (m.type !== 'user') return
  const texto = typeof m.message.content === 'string' ? m.message.content : JSON.stringify(m.message.content)
  anota({ usuario: texto.slice(-200) })
  l({ type: 'user', uuid: m.uuid, session_id: sid, message: m.message })
  if (texto.includes('PIDE-SUDO')) {
    alPermiso = (r) => {
      anota({ permiso: r })
      paso(r.behavior === 'allow' ? 'sudo aprobado: ' + String(r.updatedInput?.command ?? '').includes('sudo -A') : 'sudo denegado')
      resultado()
    }
    return l({ type: 'control_request', request_id: 'perm1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'sudo ls /root', description: 'listar /root' } } })
  }
  for (const t of ['Respuesta ', 'en vivo ', 'para el celular. ']) delta(t)
  setTimeout(() => { paso('hecho: ' + texto.slice(-60)); resultado() }, 300)
}
process.stdin.on('data', (d) => { entrada += d; let n; while ((n = entrada.indexOf('\\n')) >= 0) { const x = entrada.slice(0, n); entrada = entrada.slice(n + 1); if (x.trim()) recibir(JSON.parse(x)) } })
process.stdin.on('end', () => process.exit(0))
`
)
chmodSync(join(BIN, 'claude'), 0o755)
// ───────── `sudo` falso: solo acepta la contraseña de prueba (nunca se usa el sudo real ni tu contraseña).
writeFileSync(
  join(BIN, 'sudo'),
  `#!/usr/bin/env node
let t = ''
process.stdin.on('data', (d) => (t += d))
process.stdin.on('end', () => { if (t.split('\\n')[0] === ${JSON.stringify(CLAVE_PC)}) process.exit(0); process.stderr.write('Sorry, try again.\\n'); process.exit(1) })
`
)
chmodSync(join(BIN, 'sudo'), 0o755)
const volcado = () => (existsSync(VOLCADO) ? readFileSync(VOLCADO, 'utf8').split('\n').filter(Boolean).map((x) => JSON.parse(x)) : [])

// ───────── API real
const hijos = []
let API = process.env.API_URL
let API_LOG = process.env.API_LOG
if (!API) {
  console.log('… compilando y arrancando el API real')
  execFileSync('pnpm', ['exec', 'tsc', '-p', 'tsconfig.build.json'], { cwd: API_DIR, stdio: 'inherit' })
  const puerto = await puertoLibre()
  API = `http://127.0.0.1:${puerto}`
  API_LOG = join(RAIZ, 'api.log')
  const { openSync } = await import('node:fs')
  const log = openSync(API_LOG, 'a')
  const p = spawn('node', ['dist/main.js'], { cwd: API_DIR, stdio: ['ignore', log, log], env: { ...process.env, PORT: String(puerto), REMOTO_PUSH: '0', THROTTLE_AUTH_FACTOR: '100', SMTP_HOST: '' } })
  hijos.push(p)
  if (!(await hasta(async () => (await fetch(`${API}/auth/google/disponible`)).ok, 30000))) throw new Error('el API no arrancó: ' + readFileSync(API_LOG, 'utf8').slice(-2000))
}
const http = async (metodo, ruta, cuerpo, token) => {
  const r = await fetch(API + ruta, { method: metodo, headers: { ...(cuerpo ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(cuerpo ? { body: JSON.stringify(cuerpo) } : {}) })
  const t = await r.text()
  return { status: r.status, cuerpo: t ? JSON.parse(t) : undefined }
}
const EMAIL = `e2e-remoto-${Date.now()}@desk.local`
const CLAVE = 'clave-de-cuenta-e2e'
await http('POST', '/auth/register', { email: EMAIL, password: CLAVE })
const codigo = await hasta(async () => readFileSync(API_LOG, 'utf8').match(new RegExp(`Para ${EMAIL.replace(/[.+]/g, '\\$&')}[\\s\\S]*?Tu código es: (\\d{6})`))?.[1], 10000)
const verif = await http('POST', '/auth/verify', { email: EMAIL, code: codigo, password: CLAVE })
paso('cuenta de prueba creada en el API real', verif.status === 200, JSON.stringify(verif.cuerpo))

// ───────── Odesk Code real
const entorno = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'ELECTRON_RUN_AS_NODE'))
const proc = spawn(ELECTRON, ['.', `--remote-debugging-port=${CDP}`], {
  cwd: APP,
  stdio: process.env.DEPURAR ? 'inherit' : 'ignore',
  env: { ...entorno, HOME, PATH: `${BIN}:${process.env.PATH}`, ODESK_API_URL: API, ODESK_PERMITIR_HTTP: '1', ODESK_SIN_CAVEMAN: '1', ODESK_SIN_PLAYWRIGHT: '1', ODESK_PROCESO_POR_TURNO: '1', ODESK_VOZ_PRUEBA: '1' }
})
const celulares = []
async function limpiar() {
  for (const c of celulares) c.cerrar()
  proc.kill('SIGTERM')
  await dormir(1500)
  try { proc.kill('SIGKILL') } catch { /* ya terminó */ }
  for (const h of hijos) try { h.kill('SIGTERM') } catch { /* ya terminó */ }
  if (!process.env.CONSERVAR) rmSync(RAIZ, { recursive: true, force: true })
}
process.on('SIGINT', () => void limpiar().then(() => process.exit(1)))

/** Celular emulado: mismo protocolo y cifrado que la app móvil. */
class Celular {
  constructor(nombre, token) {
    this.id = `cel-${randomUUID()}`
    this.nombre = nombre
    this.token = token
    this.yo = nuevaIdentidad()
    this.recibidos = []
    this.filtro = new FiltroRepeticion()
    this.sobresCrudos = []
  }
  async conectar() {
    this.ws = new WebSocket(API.replace('http', 'ws') + '/remoto/ws')
    await new Promise((ok, mal) => ((this.ws.onopen = ok), (this.ws.onerror = mal)))
    this.ws.onmessage = (e) => {
      const m = JSON.parse(e.data)
      if (m.t === 'sobre' && this.clave) {
        this.sobresCrudos.push(m)
        try {
          const msg = abrirSobre(this.clave, 'e2c', this.equipo, this.id, m.d)
          if (this.filtro.aceptar(msg.id, msg.ts)) this.recibidos.push({ t: 'msg', ...msg })
        } catch {
          this.recibidos.push({ t: 'ilegible' })
        }
      } else this.recibidos.push(m)
    }
    this.enviar({ t: 'auth', token: this.token, rol: 'controlador', dispositivo: { id: this.id, nombre: this.nombre, plataforma: 'android', version: '1.0.0' } })
    return hasta(async () => this.recibidos.find((m) => m.t === 'listo'))
  }
  enviar(m) {
    this.ws.send(JSON.stringify(m))
  }
  esperar(cond, ms = 15000) {
    return hasta(async () => {
      const i = this.recibidos.findIndex(cond)
      return i >= 0 ? this.recibidos.splice(i, 1)[0] : undefined
    }, ms, 50)
  }
  async vincular(qrTexto, pruebaFalsa = false) {
    const qr = leerQr(qrTexto)
    this.equipo = qr.equipoId
    this.clave = claveDePareja(this.yo.secreta, qr.clavePublica, qr.clavePublica, this.yo.publica)
    const ref = azar(9)
    const prueba = pruebaVinculacion(pruebaFalsa ? azar(32) : qr.secreto, qr.vinculacionId, this.id, this.yo.publica)
    this.enviar({ t: 'vincular', ref, equipo: qr.equipoId, vinculacion: qr.vinculacionId, clavePublica: this.yo.publica, prueba })
    return this.esperar((m) => m.t === 'vincular.res' && m.ref === ref, 25000)
  }
  mandar(m, sobreRepetido) {
    if (sobreRepetido) return this.enviar(sobreRepetido)
    const msg = { id: azar(9), ts: Date.now(), ...m }
    const sobre = { t: 'sobre', equipo: this.equipo, d: cifrarSobre(this.clave, 'c2e', this.equipo, this.id, msg) }
    this.enviar(sobre)
    return { id: msg.id, sobre }
  }
  async pedir(metodo, params = {}, ms = 20000) {
    const { id } = this.mandar({ k: 'req', metodo, params })
    const r = await this.esperar((m) => m.t === 'msg' && m.k === 'res' && m.ref === id, ms)
    if (!r) throw new Error(`sin respuesta a ${metodo}`)
    return r
  }
  eventos(cond) {
    return this.recibidos.filter((m) => m.t === 'msg' && m.k === 'evt' && (!cond || cond(m)))
  }
  cerrar() {
    try { this.ws?.close() } catch { /* ya cerrado */ }
  }
}

try {
  let pagina
  for (let i = 0; i < 100 && !pagina; i++) {
    await dormir(500)
    try { pagina = (await (await fetch(`http://localhost:${CDP}/json`)).json()).find((t) => t.type === 'page' && !t.url.includes('navegador=')) } catch { /* arrancando */ }
  }
  if (!pagina) throw new Error('Electron no arrancó')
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
  const remoto = (op, entrada = {}) => ev(`window.api.remoto.operar(${JSON.stringify(op)}, ${JSON.stringify(entrada)})`)

  // ───────── Sesión y proyecto en el escritorio
  const login = await ev(`window.api.sesion.iniciar({email:${JSON.stringify(EMAIL)},password:${JSON.stringify(CLAVE)}})`)
  paso('Odesk Code entra con la cuenta', login.ok === true, JSON.stringify(login))
  const carpeta = join(RAIZ, 'tienda')
  mkdirSync(carpeta, { recursive: true })
  writeFileSync(join(carpeta, 'README.md'), '# Tienda\n')
  const ag = await ev(`window.api.proyectos.agregar({proyectos:[{nombre:'Tienda',ruta:${JSON.stringify(carpeta)}}]})`)
  const idTienda = ag.datos?.proyectos?.find((p) => p.nombre === 'Tienda')?.id
  paso('registra un proyecto', Boolean(idTienda), JSON.stringify(ag.errores))

  // ───────── Control remoto apagado por defecto → activar
  const e0 = await remoto('estado')
  paso('el control remoto viene apagado', e0.activo === false && e0.conexion === 'desconectado')
  await remoto('activar', { activo: true })
  const e1 = await hasta(async () => {
    const e = await remoto('estado')
    return e.conexion === 'conectado' && e
  }, 15000)
  paso('al activarlo se conecta al relevo', Boolean(e1), JSON.stringify(await remoto('estado')))

  // ───────── Celular A: presencia y vinculación
  const { cuerpo: sesionCel } = await http('POST', '/auth/login', { email: EMAIL, password: CLAVE })
  const A = new Celular('Pixel de prueba', sesionCel.token)
  celulares.push(A)
  paso('el celular A se conecta', Boolean(await A.conectar()))
  A.enviar({ t: 'equipos' })
  const lista = await A.esperar((m) => m.t === 'equipos')
  const pc = lista?.lista?.find((e) => e.id === e1.equipoId)
  paso('el celular ve el PC en línea', pc?.enLinea === true, JSON.stringify(lista))

  const { qr } = await remoto('nuevoQr')
  paso('el PC genera un QR de vinculación', Boolean(qr?.texto?.startsWith('odesk://vincular?')) && qr.imagen.startsWith('data:image/png'))
  const falsa = await A.vincular(qr.texto, true)
  paso('rechaza una vinculación con prueba falsa', falsa?.ok === false, JSON.stringify(falsa))
  const buena = await A.vincular(qr.texto)
  paso('vincula con la prueba del QR', buena?.ok === true && buena.equipo?.id === e1.equipoId, JSON.stringify(buena))
  const e2 = await hasta(async () => {
    const e = await remoto('estado')
    return e.vinculos.some((v) => v.controladorId === A.id && v.enLinea) && e
  })
  paso('el PC lista al celular vinculado y en línea', Boolean(e2))
  paso('el QR deja de estar vigente (un solo uso)', !e2?.qr)

  // ───────── Métodos
  const info = await A.pedir('info')
  paso('info del equipo', info.ok && info.datos.equipoId === e1.equipoId && info.datos.protocolo === 1, JSON.stringify(info))
  const proys = await A.pedir('proyectos')
  paso('lista los proyectos del PC', proys.ok && proys.datos.some((p) => p.id === idTienda && p.carpeta === 'tienda'), JSON.stringify(proys))
  const prohibido = await A.pedir('ejecutarComando', {})
  paso('rechaza métodos fuera de la lista', !prohibido.ok && prohibido.codigo === 'metodo')

  // ───────── Enviar al Asistente y verlo en vivo
  A.mandar({ k: 'suscribir', activo: true })
  await dormir(200)
  const env = await A.pedir('enviar', { prompt: 'hola desde el celular', proyectoId: idTienda })
  paso('envía un mensaje al Asistente del PC', env.ok && Boolean(env.datos.sesionId), JSON.stringify(env))
  const fin = await A.esperar((m) => m.t === 'msg' && m.k === 'evt' && m.canal === 'asistente' && m.datos.evento.tipo === 'fin' && m.datos.evento.ejecucionId === env.datos?.ejecucionId, 30000)
  let turno = turnoNuevo('hola desde el celular')
  for (const e of A.eventos((m) => m.canal === 'asistente' && m.datos.evento.ejecucionId === env.datos?.ejecucionId)) turno = aplicarEvento(turno, e.datos.evento)
  if (fin) turno = aplicarEvento(turno, fin.datos.evento)
  const textoTurno = turno.bloques.filter((b) => b.t === 'texto').map((b) => b.texto).join(' ')
  paso('recibe la respuesta del Asistente en vivo (cifrada)', fin?.datos.evento.estado === 'completado' && textoTurno.includes('hola desde el celular') && textoTurno.startsWith('hecho:'), JSON.stringify(turno).slice(0, 400))
  paso('los trozos en vivo llegaron (texto_delta)', A.recibidos.length >= 0 && A.sobresCrudos.length > 3)
  const numeros = A.eventos((m) => m.canal === 'asistente' && m.datos.evento.ejecucionId === env.datos?.ejecucionId).map((e) => e.datos.n)
  paso('los eventos llegan numerados 1, 2, 3… sin huecos ni repetidos (el celular detecta lo perdido)', numeros.length > 2 && numeros.every((n, i) => n === i + 1), JSON.stringify(numeros))
  const conv = await hasta(async () => {
    const r = await A.pedir('transcripcion', { sesionId: env.datos.sesionId })
    return r.ok && r.datos.turnos.length >= 1 && r
  }, 10000, 500)
  paso('la conversación queda guardada y se puede leer', Boolean(conv) && conv.datos.turnos[0].prompt === 'hola desde el celular', JSON.stringify(conv?.datos ?? {}).slice(0, 300))
  const convs = await A.pedir('conversaciones', { proyectoId: idTienda })
  paso('aparece en las conversaciones del proyecto', convs.ok && convs.datos.some((c) => c.id === env.datos.sesionId))
  const act = await remoto('estado')
  paso('el PC anota la actividad del celular', act.actividad.some((a) => a.accion.includes('hola desde el celular')))

  // ───────── Aprobar un sudo con la contraseña del PC
  const envSudo = await A.pedir('enviar', { prompt: 'PIDE-SUDO', proyectoId: idTienda, sesionId: env.datos.sesionId })
  const sol = await A.esperar((m) => m.t === 'msg' && m.k === 'evt' && m.canal === 'asistente' && m.datos.evento.tipo === 'solicitud_humana', 30000)
  paso('el celular recibe la solicitud de aprobación (sudo)', sol?.datos.evento.sudo === true, JSON.stringify(sol ?? {}).slice(0, 300))
  const sinClave = await A.pedir('responder', { solicitudId: sol?.datos.evento.solicitudId, aprobado: true })
  paso('aprobar sin contraseña no vale', !sinClave.ok && sinClave.codigo === 'contrasena')
  const malaClave = await A.pedir('responder', { solicitudId: sol?.datos.evento.solicitudId, aprobado: true, password: 'otra-cosa' })
  paso('contraseña incorrecta → rechazada (verificada en el PC con sudo)', !malaClave.ok && malaClave.codigo === 'contrasena', JSON.stringify(malaClave))
  const vivas = await A.pedir('ejecuciones')
  paso('la ejecución sigue esperando con la solicitud pendiente', vivas.ok && vivas.datos.some((v) => v.ejecucionId === envSudo.datos.ejecucionId && v.pendientes.length === 1))

  // ───────── Asistente → «Conversaciones» del PC: lo lanzado desde el celular se ve en vivo aunque ningún chat lo tenga abierto
  const vivasPc = await hasta(async () => {
    const s = await ev('window.api.core.vivas()')
    return s.ejecuciones.some((v) => v.ejecucionId === envSudo.datos.ejecucionId && v.eventos.some((e) => e.tipo === 'solicitud_humana')) && s
  }, 10000)
  const vivaPc = vivasPc?.ejecuciones.find((v) => v.ejecucionId === envSudo.datos.ejecucionId)
  paso('el PC sigue en vivo lo lanzado desde el celular (core:vivas)', vivaPc?.origen === 'celular' && vivaPc.estado === 'en_curso' && vivaPc.sesionId === env.datos.sesionId, JSON.stringify(vivaPc ?? {}).slice(0, 300))
  const clic = (sel, texto) => ev(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.textContent.trim().startsWith(${JSON.stringify(texto)})); b?.click(); return Boolean(b) })()`)
  // la sesión se inició por la API: la interfaz sigue en el acceso hasta recargar (como al abrir la app ya con sesión)
  await cdp('Page.reload')
  const conInterfaz = await hasta(() => ev(`Boolean(document.querySelector('.sidebar'))`), 20000, 300)
  // La contraseña del equipo se pide encima de todo, sin abrir el Asistente (pantalla de inicio, tras recargar: la toma de main).
  const global = await hasta(() => ev(`(() => { const m = document.querySelector('.sudo-modal'); return m && m.textContent.includes('sudo ls /root') && ![...document.querySelectorAll('.ag-pestanas')].some((x) => x.offsetParent) ? 'si' : '' })()`), 10000, 300)
  paso('la contraseña se pide en cualquier pantalla (sin abrir el chat)', global === 'si', await ev(`JSON.stringify({ modal: document.querySelectorAll('.sudo-modal').length, texto: document.querySelector('.sudo-modal')?.textContent?.slice(0, 120), chatVisible: [...document.querySelectorAll('.ag-pestanas')].some((x) => x.offsetParent) })`).catch(() => ''))
  const capas = await ev(`document.querySelectorAll('.sudo-modal').length`)
  const abreAsistente = conInterfaz && (await clic('.sidebar button', 'Asistente'))
  const abreConversaciones = abreAsistente && (await clic('.ag-pestanas button', 'Conversaciones'))
  paso('abre Asistente → Conversaciones', Boolean(abreConversaciones), await ev(`document.body.innerText.slice(0, 300)`).catch(() => ''))
  const enLista = await hasta(() => ev(`document.querySelector('.cv-item.vivo')?.textContent ?? ''`), 10000)
  paso('la lista «En vivo ahora» la muestra (desde el celular)', String(enLista).includes('desde el celular'), String(enLista))
  await ev(`document.querySelector('.cv-item.vivo')?.click()`)
  const enVisor = await hasta(() => ev(`(() => { const t = document.querySelector('.cv-visor')?.textContent ?? ''; return t.includes('PIDE-SUDO') && t.includes('En vivo desde el celular') ? t : '' })()`), 10000)
  paso('…y al abrirla se ve en vivo (mensaje y estado)', Boolean(enVisor), String(enVisor).slice(0, 200))
  const panelAprobar = await hasta(() => ev(`document.body.innerText.includes('Se requieren permisos de administrador') && document.body.innerText.includes('sudo ls /root') ? 'si' : ''`), 5000)
  paso('…y la aprobación pendiente se puede responder desde ahí', panelAprobar === 'si')
  paso('…con una sola ventana de contraseña (no una por sitio)', capas === 1 && (await ev(`document.querySelectorAll('.sudo-modal').length`)) === 1)
  if (process.env.E2E_CAPTURA) await dormir(1500), writeFileSync(process.env.E2E_CAPTURA, Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).result.data, 'base64')) // ver cómo queda la pestaña
  const ok = await A.pedir('responder', { solicitudId: sol?.datos.evento.solicitudId, aprobado: true, password: CLAVE_PC })
  paso('contraseña correcta → aprobada', ok.ok, JSON.stringify(ok))
  const cerrada = await hasta(() => ev(`document.querySelector('.sudo-modal') ? '' : 'si'`), 10000, 300)
  paso('respondida desde el celular, la ventana de contraseña del PC se cierra sola', cerrada === 'si')
  const finSudo = await A.esperar((m) => m.t === 'msg' && m.k === 'evt' && m.canal === 'asistente' && m.datos.evento.tipo === 'fin' && m.datos.evento.ejecucionId === envSudo.datos.ejecucionId, 30000)
  const permiso = volcado().find((x) => x.permiso)?.permiso
  paso('el CLI recibe el permiso con el comando reescrito a sudo -A', finSudo && permiso?.behavior === 'allow' && String(permiso.updatedInput?.command).includes('sudo -A'), JSON.stringify(permiso))
  paso('la contraseña nunca viaja en el comando', !JSON.stringify(volcado()).includes(CLAVE_PC))
  const visorFin = await hasta(() => ev(`(() => { const t = document.querySelector('.cv-visor')?.textContent ?? ''; return t.includes('sudo aprobado') && !t.includes('En vivo desde') ? t : '' })()`), 15000, 300)
  paso('al terminar, la vista muestra el resultado (una sola vez)', Boolean(visorFin) && visorFin.split('PIDE-SUDO').length === 2, String(visorFin).slice(0, 300))

  // ───────── Doble toque en el celular: el mismo mensaje dos veces a la vez por el relevo se ejecuta una sola vez
  const doble = await Promise.all([0, 1].map(() => A.pedir('enviar', { prompt: 'doble toque desde el celular', proyectoId: idTienda, sesionId: env.datos.sesionId })))
  paso('doble toque: el PC acepta uno y rechaza el otro por repetido', doble.filter((r) => r.ok).length === 1 && doble.some((r) => !r.ok && String(r.error).includes('MENSAJE_DUPLICADO')), JSON.stringify(doble).slice(0, 400))
  await hasta(async () => volcado().some((x) => String(x.usuario ?? '').includes('doble toque desde el celular')), 15000)
  await dormir(1500)
  paso('…y el CLI lo recibe una sola vez', volcado().filter((x) => String(x.usuario ?? '').includes('doble toque desde el celular')).length === 1)

  // ───────── Lo lanzado desde la interfaz del PC también se ve en el celular
  const desdePc = await ev(`window.api.core.ejecutar({prompt:'tarea lanzada en el PC', proyectoId:${JSON.stringify(idTienda)}})`)
  const iniPc = await A.esperar((m) => m.t === 'msg' && m.k === 'evt' && m.canal === 'ejecucion' && m.datos.ejecucion.ejecucionId === desdePc.ejecucionId, 15000)
  paso('el celular ve una ejecución lanzada desde el PC', iniPc?.datos.ejecucion.origen === 'escritorio' && iniPc.datos.ejecucion.prompt === 'tarea lanzada en el PC', JSON.stringify(iniPc ?? {}).slice(0, 300))
  const finPc = await A.esperar((m) => m.t === 'msg' && m.k === 'evt' && m.canal === 'asistente' && m.datos.evento.tipo === 'fin' && m.datos.evento.ejecucionId === desdePc.ejecucionId, 30000)
  paso('…y su final', finPc?.datos.evento.estado === 'completado')
  const numerosPc = A.eventos((m) => m.canal === 'asistente' && m.datos.evento.ejecucionId === desdePc.ejecucionId).map((e) => e.datos.n)
  const semilla = iniPc?.datos.ejecucion.seq ?? 0
  paso('lo lanzado en el PC también llega numerado y encaja tras su instantánea', numerosPc.length > 0 && numerosPc.every((n, i) => n === (numerosPc[0] ?? 0) + i) && (numerosPc[0] ?? 0) <= semilla + 1, JSON.stringify({ semilla, numerosPc }))
  const pcEnVivas = (await ev('window.api.core.vivas()')).ejecuciones.find((v) => v.ejecucionId === desdePc.ejecucionId)
  paso('«Conversaciones» del PC también sigue lo lanzado en el propio PC', pcEnVivas?.origen === 'escritorio' && pcEnVivas.estado === 'completado' && pcEnVivas.prompt === 'tarea lanzada en el PC', JSON.stringify(pcEnVivas ?? {}).slice(0, 200))

  // ───────── Herramientas de la app
  const h1 = await A.pedir('herramienta', { nombre: 'odesk_proyectos', args: {} })
  paso('usa una herramienta de lectura sin contraseña', h1.ok && String(h1.datos.texto).includes('Tienda'), JSON.stringify(h1).slice(0, 300))
  const h2 = await A.pedir('herramienta', { nombre: 'proyecto_quitar', args: { proyecto_id: idTienda } })
  paso('quitar un proyecto pide confirmación con contraseña', !h2.ok && h2.codigo === 'confirmar', JSON.stringify(h2))
  const proys2 = await A.pedir('proyectos')
  paso('…y sin ella no se quitó nada', proys2.datos.some((p) => p.id === idTienda))

  // ───────── Repetición: reenviar un sobre ya usado no hace nada
  const { id: idRep, sobre } = A.mandar({ k: 'req', metodo: 'info' })
  await A.esperar((m) => m.t === 'msg' && m.k === 'res' && m.ref === idRep)
  A.mandar(null, sobre)
  await dormir(800)
  paso('un sobre repetido se descarta', !A.recibidos.some((m) => m.t === 'msg' && m.k === 'res' && m.ref === idRep))

  // ───────── Módulos de la interfaz por `operar` (la app móvil hace lo mismo que la ventana del PC), uno por uno
  const op = (modulo, oper, entrada = {}, extra = {}) => A.pedir('operar', { modulo, op: oper, entrada, ...extra }, 90000)
  /** Como el modal del celular: si el PC pide la contraseña, se reintenta con ella. */
  const conClave = async (modulo, oper, entrada = {}) => {
    const r = await op(modulo, oper, entrada)
    return !r.ok && r.codigo === 'confirmar' ? op(modulo, oper, entrada, { password: CLAVE_PC }) : r
  }
  const datos = (r) => (r.ok ? r.datos : undefined)
  const infoM = await A.pedir('info')
  paso('el PC anuncia los métodos nuevos (operar, descarga)', infoM.datos.metodos.includes('operar') && infoM.datos.metodos.includes('descarga'))
  paso('operación fuera de la lista → rechazada', (await op('chat', 'grabacionIniciar')).codigo === 'metodo')

  // Tareas
  const ests = datos(await op('tareas', 'estados')) ?? []
  const t1 = datos(await op('tareas', 'crear', { titulo: 'Probar desde el celular', proyectoId: idTienda, criterios: ['se ve en el tablero'] }))
  paso('tareas: crear', Boolean(t1?.numero), JSON.stringify(t1).slice(0, 200))
  const lt = datos(await op('tareas', 'listar', { proyectoId: idTienda })) ?? []
  paso('tareas: listar', lt.some((x) => x.id === t1?.id))
  const crit = t1?.criterios?.[0]
  paso('tareas: marcar un criterio', datos(await op('tareas', 'item', { tarea: t1?.id, lista: 'criterios', accion: 'marcar', itemId: crit?.id, hecho: true }))?.criterios?.[0]?.hecho === true)
  const hecha = ests.find((e) => e.categoria === 'hecha')
  paso('tareas: terminar (cumple sus criterios)', datos(await op('tareas', 'estado', { tarea: t1?.id, estado: hecha?.id }))?.estado === hecha?.id)
  paso('tareas: comentar (autor «usuario»)', datos(await op('tareas', 'comentar', { tarea: t1?.id, texto: 'listo' }))?.comentarios?.at(-1)?.autor === 'usuario')
  paso('tareas: obtener el detalle', Boolean(datos(await op('tareas', 'obtener', { tarea: t1?.id }))?.tarea))
  const sinClaveT = await op('tareas', 'eliminar', { tarea: t1?.id })
  paso('tareas: borrar pide la contraseña', !sinClaveT.ok && sinClaveT.codigo === 'confirmar' && sinClaveT.error.startsWith('Borrar esta tarea'), JSON.stringify(sinClaveT))
  paso('tareas: con la contraseña se borra', (await conClave('tareas', 'eliminar', { tarea: t1?.id })).ok && !(datos(await op('tareas', 'listar', { proyectoId: idTienda })) ?? []).some((x) => x.id === t1?.id))

  // Archivos (escribir va desbloqueado 15 min)
  const lista0 = datos(await op('archivos', 'listar', { proyectoId: idTienda, ruta: '' })) ?? []
  paso('archivos: listar la carpeta del proyecto', lista0.some((e) => e.nombre === 'README.md'))
  const leido = datos(await op('archivos', 'leer', { proyectoId: idTienda, ruta: 'README.md' }))
  paso('archivos: leer', leido?.ok && leido.contenido.startsWith('# Tienda'))
  const guardarSin = await op('archivos', 'guardar', { proyectoId: idTienda, ruta: 'README.md', contenido: '# Tienda\n\nDesde el celular.\n', mtime: leido?.mtimeMs })
  paso('archivos: guardar pide desbloquear (contraseña, 15 min)', !guardarSin.ok && guardarSin.codigo === 'confirmar' && guardarSin.error.includes('15 min'))
  const guardado = datos(await op('archivos', 'guardar', { proyectoId: idTienda, ruta: 'README.md', contenido: '# Tienda\n\nDesde el celular.\n', mtime: leido?.mtimeMs }, { password: CLAVE_PC }))
  paso('archivos: con la contraseña se guarda', guardado?.ok === true, JSON.stringify(guardado))
  paso('archivos: crear (ya desbloqueado)', datos(await op('archivos', 'crear', { proyectoId: idTienda, ruta: 'src/app.js', tipo: 'archivo' }))?.ok !== false)
  paso('archivos: renombrar', (await op('archivos', 'renombrar', { proyectoId: idTienda, desde: 'src/app.js', hasta: 'src/main.js' })).ok)
  paso('archivos: el cambio está en disco', readFileSync(join(carpeta, 'README.md'), 'utf8').includes('Desde el celular') && existsSync(join(carpeta, 'src/main.js')))
  const borrarSin = await op('archivos', 'borrar', { proyectoId: idTienda, ruta: 'src/main.js' })
  paso('archivos: borrar pide la contraseña cada vez', !borrarSin.ok && borrarSin.codigo === 'confirmar')

  // Videos: desde el celular no hay editor (el video, su clip y su guion se hacen en el PC); lista y estado libres, montar/cancelar/
  // bajar desbloqueados (ya lo está, por «archivos»), quitar y borrar con la contraseña. Guion sin narración: no se genera voz.
  const clipVideo = join(RAIZ, 'clip de prueba.mp4')
  execFileSync(join(APP, 'node_modules', 'ffmpeg-static', 'ffmpeg'), ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=540x960:rate=30:duration=3', '-pix_fmt', 'yuv420p', clipVideo])
  const idVideo = await ev(`(async () => {
    const v = await window.api.videos.operar('crear', { proyectoId: ${JSON.stringify(idTienda)}, titulo: 'Video para el celular' })
    const r = await window.api.videos.operar('importar', { id: v.id, ruta: ${JSON.stringify(clipVideo)} })
    await window.api.videos.operar('guardarGuion', { id: v.id, guion: { ...v.guion, pasos: [{ id: 'p1', titulo: 'Único paso', tramos: [{ id: 't1', clip: r.clip.id, inicioMs: 0, finMs: 2000, velocidad: 1, narracion: '', toques: [] }] }] } })
    return v.id
  })()`)
  const listaV = datos(await op('videos', 'listar')) ?? []
  paso('videos: el celular ve el video del PC con su paso', listaV.some((x) => x.id === idVideo && x.pasos === 1), JSON.stringify(listaV).slice(0, 200))
  paso('videos: sin editor desde el celular (crear y guardarGuion fuera de la lista)', (await op('videos', 'crear', { proyectoId: idTienda, titulo: 'x' })).codigo === 'metodo' && (await op('videos', 'guardarGuion', { id: idVideo, guion: {} })).codigo === 'metodo')
  const enorme = await op('videos', 'montar', { id: idVideo, resolucion: { ancho: 99999, alto: 99999 } })
  paso('videos: una resolución enorme se rechaza al pedirla (antes tumbaba el PC)', !enorme.ok && /resolución no es válida/.test(enorme.error ?? ''), JSON.stringify(enorme).slice(0, 200))
  const montajeV = await op('videos', 'montar', { id: idVideo, formato: 'vertical', resolucion: { ancho: 1280, alto: 720 } })
  paso('videos: montar (vertical) entra en la cola', montajeV.ok && ['cola', 'en-curso'].includes(montajeV.datos.estado), JSON.stringify(montajeV).slice(0, 200))
  let trabajoV
  for (let i = 0; i < 150 && !['terminado', 'error', 'cancelado'].includes(trabajoV?.estado); i++) {
    await dormir(400)
    trabajoV = (datos(await op('videos', 'estado')) ?? []).find((x) => x.id === montajeV.datos?.id)
  }
  paso('videos: el celular sigue el montaje hasta que termina', trabajoV?.estado === 'terminado' && trabajoV.exportacion?.ancho === 720 && trabajoV.exportacion?.alto === 1280, JSON.stringify(trabajoV).slice(0, 300))
  paso('videos: cancelar un montaje que ya terminó responde ok: false', datos(await op('videos', 'cancelar', { trabajoId: montajeV.datos?.id }))?.ok === false)
  const expsV = datos(await op('videos', 'exportaciones', { id: idVideo })) ?? []
  paso('videos: exportaciones', expsV.length === 1 && existsSync(expsV[0].ruta), JSON.stringify(expsV).slice(0, 200))
  const bajadaV = await op('videos', 'descargar', { exportacionId: expsV[0]?.id })
  const trozoV = bajadaV.ok ? await A.pedir('descarga', { id: bajadaV.datos.descarga.id, n: 0 }) : undefined
  paso('videos: bajar la exportación por trozos (empieza como un MP4)', bajadaV.ok && bajadaV.datos.tipo === 'video/mp4' && Buffer.from(trozoV?.datos?.datos ?? '', 'base64').subarray(4, 8).toString() === 'ftyp', JSON.stringify(bajadaV).slice(0, 240))
  const quitarSinV = await op('videos', 'quitarExportacion', { id: idVideo, exportacionId: expsV[0]?.id })
  paso('videos: quitar una exportación pide la contraseña', !quitarSinV.ok && quitarSinV.codigo === 'confirmar', JSON.stringify(quitarSinV).slice(0, 200))
  paso('videos: con la contraseña se quita de la lista (el MP4 se queda)', (await conClave('videos', 'quitarExportacion', { id: idVideo, exportacionId: expsV[0]?.id })).ok && existsSync(expsV[0]?.ruta ?? ''))
  const borrarSinV = await op('videos', 'eliminar', { id: idVideo })
  paso('videos: borrar el video pide la contraseña', !borrarSinV.ok && borrarSinV.codigo === 'confirmar' && existsSync(join(HOME, '.odesk-agent', 'videos', 'videos', `${idVideo}.json`)), JSON.stringify(borrarSinV).slice(0, 200))
  paso('videos: con la contraseña se borra', (await conClave('videos', 'eliminar', { id: idVideo })).ok && !(datos(await op('videos', 'listar')) ?? []).some((x) => x.id === idVideo))

  // Git
  paso('git: sin repositorio todavía', datos(await op('git', 'estado', { proyectoId: idTienda }))?.repo === false)
  paso('git: iniciar', datos(await op('git', 'iniciar', { proyectoId: idTienda, rama: 'main' }))?.repo === true)
  await op('git', 'fijarIdentidad', { proyectoId: idTienda, nombre: 'E2E', correo: 'e2e@odesk.test' })
  await op('git', 'preparar', { proyectoId: idTienda })
  const c1 = datos(await op('git', 'commit', { proyectoId: idTienda, mensaje: 'inicio desde el celular' }))
  paso('git: preparar y commit', Boolean(c1?.hash), JSON.stringify(c1).slice(0, 200))
  paso('git: historial', datos(await op('git', 'historial', { proyectoId: idTienda, limite: 10 }))?.commits?.[0]?.asunto === 'inicio desde el celular')
  paso('git: detalle del commit', (datos(await op('git', 'detalleCommit', { proyectoId: idTienda, hash: c1?.hash }))?.archivos?.length ?? 0) >= 1)
  paso('git: rama nueva y cambiar', datos(await op('git', 'crearRama', { proyectoId: idTienda, nombre: 'feature/movil', cambiar: true }))?.rama === 'feature/movil')
  paso('git: ramas', (datos(await op('git', 'ramas', { proyectoId: idTienda })) ?? []).some((r) => r.nombre === 'feature/movil' && r.actual))
  writeFileSync(join(carpeta, 'README.md'), '# Tienda\n\nOtro cambio.\n')
  paso('git: diff de un archivo', (datos(await op('git', 'diff', { proyectoId: idTienda, ruta: 'README.md' }))?.texto ?? '').includes('+Otro cambio.'))
  paso('git: guardar en stash', datos(await op('git', 'guardarStash', { proyectoId: idTienda, mensaje: 'wip' }))?.stashes?.length === 1)
  paso('git: aplicar y quitar el stash', (await op('git', 'aplicarStash', { proyectoId: idTienda, indice: 0, quitar: true })).ok)
  paso('git: etiquetas (crear)', (datos(await op('git', 'crearEtiqueta', { proyectoId: idTienda, nombre: 'v0.1.0', mensaje: 'primera' })) ?? []).some((e) => e.nombre === 'v0.1.0'))
  const descartarSin = await op('git', 'descartar', { proyectoId: idTienda, rutas: ['README.md'] })
  paso('git: descartar pide la contraseña', !descartarSin.ok && descartarSin.codigo === 'confirmar' && descartarSin.error.includes('README.md'))
  paso('git: enviar pide la contraseña (publica)', (await op('git', 'enviar', { proyectoId: idTienda })).codigo === 'confirmar')

  // Historial local
  paso('historial local: estado del proyecto', typeof datos(await op('historial', 'estado', { proyectoId: idTienda }))?.activo === 'boolean')
  const vers = await hasta(async () => {
    const v = datos(await op('historial', 'versiones', { proyectoId: idTienda, ruta: 'README.md' })) ?? []
    return v.length ? v : undefined
  }, 15000, 800)
  paso('historial local: versiones del archivo editado desde el celular', (vers?.length ?? 0) >= 1, JSON.stringify(vers ?? []).slice(0, 200))

  // Comandos de arranque (servicios)
  const gA = datos(await op('arranque', 'guardar', { proyectoId: idTienda, comando: { nombre: 'vigilante', comando: 'node -e "setInterval(()=>{},1000)"', esperar: 'nada' } }))
  paso('servicios: guardar un comando', gA?.ok === true, JSON.stringify(gA).slice(0, 300))
  const cmdA = (datos(await op('arranque', 'listar', { proyectoId: idTienda })) ?? [])[0]
  paso('servicios: listar', cmdA?.nombre === 'vigilante')
  paso('servicios: arrancar', datos(await op('arranque', 'arrancar', { proyectoId: idTienda }))?.ok === true)
  const enMarcha = await hasta(async () => (datos(await op('arranque', 'estados', { proyectoId: idTienda })) ?? []).find((e) => e.comandoId === cmdA?.id && e.estado === 'listo'), 20000, 500)
  paso('servicios: en marcha con su terminal', Boolean(enMarcha?.ptyId), JSON.stringify(enMarcha))
  paso('servicios: detener pide la contraseña', (await op('arranque', 'detener', { proyectoId: idTienda })).codigo === 'confirmar')
  paso('servicios: detener con la contraseña', (await conClave('arranque', 'detener', { proyectoId: idTienda })).ok)
  paso('servicios: eliminar con la contraseña', (await conClave('arranque', 'eliminar', { proyectoId: idTienda, id: cmdA?.id })).ok)

  // Cliente API
  const dApi = datos(await op('api', 'datos'))
  paso('cliente API: datos (desbloqueado)', Array.isArray(dApi?.colecciones), JSON.stringify(dApi).slice(0, 200))
  const col = datos(await op('api', 'guardarColeccion', { nombre: 'E2E' }))
  const peticion = { metodo: 'GET', url: `${API}/auth/google/disponible`, consulta: [], cabeceras: [], cuerpo: { tipo: 'ninguno' }, auth: { tipo: 'ninguna' }, opciones: { seguirRedirecciones: true, ignorarCertificado: false, tiempoMs: 15000 } }
  paso('cliente API: guardar una petición en una colección', Boolean(datos(await op('api', 'guardarPeticion', { coleccionId: col?.id, nombre: 'salud', peticion }))?.id))
  const respApi = datos(await op('api', 'enviar', { peticion, envioId: randomUUID() }))
  paso('cliente API: enviar desde el PC', respApi?.estado === 200, JSON.stringify(respApi).slice(0, 200))
  paso('cliente API: borrar la colección (contraseña)', (await conClave('api', 'eliminarColeccion', { id: col?.id })).ok)

  // Agentes y skills
  const recG = datos(await op('agentes', 'guardar', { recurso: { id: '', tipo: 'skill', nombre: 'probar-movil', descripcion: 'Cuando haya que probar en el celular', contenido: '# Probar', ambito: 'compartido' } }))
  const rec = (recG?.recursos ?? datos(await op('agentes', 'listar'))?.recursos ?? []).find((r) => r.nombre === 'probar-movil')
  paso('agentes y skills: crear', Boolean(rec), JSON.stringify(recG).slice(0, 200))
  await op('agentes', 'activar', { destino: { tipo: 'proyecto', id: idTienda }, id: rec?.id, activo: true })
  paso('agentes y skills: activar en el proyecto', (datos(await op('agentes', 'listar'))?.activaciones?.proyectos?.[idTienda] ?? []).includes(rec?.id))
  paso('agentes y skills: borrar (contraseña)', (await conClave('agentes', 'eliminar', { id: rec?.id })).ok)

  // Proveedores de IA: las variables no salen del PC y se conservan al guardar
  await op('proveedores', 'guardar', { proveedor: { id: '', nombre: 'Prueba', comando: 'echo hola', env: { TOKEN_SECRETO: 'valor-real' } } })
  const provs = datos(await op('proveedores', 'listar')) ?? []
  const prov = provs.find((p) => p.nombre === 'Prueba')
  paso('proveedores: el celular ve las variables tapadas', prov?.env?.TOKEN_SECRETO === '••••••', JSON.stringify(prov))
  await op('proveedores', 'guardar', { proveedor: { ...prov, comando: 'echo adios' } })
  const enPc = await ev('window.api.proveedores.listar()')
  const provPc = (enPc.proveedores ?? enPc).find?.((p) => p.nombre === 'Prueba')
  paso('proveedores: guardar con el valor tapado conserva el real', provPc?.env?.TOKEN_SECRETO === 'valor-real' && provPc?.comando === 'echo adios', JSON.stringify(provPc))
  await conClave('proveedores', 'eliminar', { id: prov?.id })

  // Núcleo del Asistente
  paso('IA: modelos', Array.isArray(datos(await op('ia', 'modelos'))))
  paso('IA: consumo', Boolean(datos(await op('ia', 'uso'))?.total))
  paso('IA: estado de la cuenta de Claude', typeof datos(await op('ia', 'cuentaEstado'))?.proveedor === 'string')
  await op('ia', 'memoriaGuardar', { entrada: { tipo: 'regla', titulo: 'usa pnpm', contenido: 'siempre pnpm' }, proyectoId: idTienda })
  const mem = (datos(await op('ia', 'memoriaListar', { proyectoId: idTienda })) ?? []).find((m) => m.titulo === 'usa pnpm')
  paso('IA: memoria (guardar y listar)', Boolean(mem))
  paso('IA: memoria (borrar con contraseña)', (await conClave('ia', 'memoriaEliminar', { id: mem?.id, proyectoId: idTienda })).ok)
  await op('ia', 'permisosAgregar', { regla: { tipo: 'comando', patron: 'pnpm test', accion: 'permitir' }, ambito: idTienda })
  const regla = (datos(await op('ia', 'permisosListar', { ambito: idTienda })) ?? []).find((r) => r.patron === 'pnpm test')
  paso('IA: permisos (añadir y listar)', Boolean(regla))
  paso('IA: permisos (quitar)', (await op('ia', 'permisosEliminar', { id: regla?.id, ambito: idTienda })).ok)
  await op('ia', 'comandosGuardar', { comando: { nombre: 'saluda', descripcion: 'Saluda', tipo: 'prompt', plantilla: 'Hola $ARGUMENTOS' } })
  paso('IA: comandos «/» (guardar y listar)', (datos(await op('ia', 'comandosListar')) ?? []).some((c) => c.nombre === 'saluda'))
  paso('IA: comandos «/» (borrar con contraseña)', (await conClave('ia', 'comandosEliminar', { nombre: 'saluda' })).ok)
  const prog = datos(await op('ia', 'programadasGuardar', { tarea: { nombre: 'Resumen diario', proyectoId: idTienda, prompt: 'Resume los cambios', frecuencia: { tipo: 'intervalo', horas: 24 }, autonomia: 'preguntar', activa: false } }))
  const progs = datos(await op('ia', 'programadasListar')) ?? []
  paso('IA: tareas programadas (guardar y listar)', progs.some((x) => x.nombre === 'Resumen diario'), JSON.stringify(prog).slice(0, 200))
  paso('IA: tareas programadas (borrar con contraseña)', (await conClave('ia', 'programadasEliminar', { id: progs.find((x) => x.nombre === 'Resumen diario')?.id })).ok)
  paso('IA: conversaciones', (datos(await op('ia', 'sesionesListar', { proyectoId: idTienda })) ?? []).length >= 1)
  paso('IA: trazas', Array.isArray(datos(await op('ia', 'trazasListar', { limite: 5 }))))
  paso('IA: servidores MCP', Array.isArray(datos(await op('ia', 'mcpEstado'))))
  paso('IA: ajustes (fijar esfuerzo)', datos(await op('ia', 'ajustesFijar', { clave: idTienda, esfuerzo: 'high' }))?.esfuerzo === 'high')
  paso('IA: poner «autónomo» pide la contraseña', (await op('ia', 'ajustesFijar', { clave: idTienda, autonomia: 'autonomo' })).codigo === 'confirmar')

  // Proyectos, remoto, equipos, GitHub, cuenta, MCP externo, Chrome y navegador
  paso('proyectos: renombrar', (datos(await op('proyectos', 'renombrar', { id: idTienda, nombre: 'Tienda Móvil' }))?.proyectos ?? []).some((p) => p.nombre === 'Tienda Móvil'))
  paso('proyectos: sugerir rutas del PC', (datos(await op('proyectos', 'sugerirRutas', { prefijo: join(RAIZ, 'ti') })) ?? []).some((r) => r.includes('tienda')))
  paso('proyectos: quitar pide la contraseña', (await op('proyectos', 'eliminar', { id: idTienda })).codigo === 'confirmar')
  const er = datos(await op('remoto', 'estado'))
  paso('control remoto: estado (sin el QR)', er?.vinculos?.some((v) => v.controladorId === A.id) && !er.qr)
  paso('mis equipos: listar el proyecto', Array.isArray(datos(await op('equipos', 'listar', { proyectoId: idTienda }))?.equipos))
  paso('GitHub: estado (sin conectar)', datos(await op('github', 'estado'))?.conectado === false)
  paso('cuenta: dispositivos con sesión', Array.isArray(datos(await op('cuenta', 'dispositivos'))))
  paso('cuenta: bóveda', typeof datos(await op('cuenta', 'bovedaEstado'))?.ok === 'boolean')
  paso('otros asistentes (MCP externo): estado', Array.isArray(datos(await op('mcpExterno', 'estado'))?.clientes))
  paso('Chrome: estado', typeof datos(await op('chrome', 'estado'))?.activo === 'boolean')
  paso('navegador: servidores locales', Array.isArray(datos(await op('navegador', 'puertos'))))
  const vent = await A.pedir('herramienta', { nombre: 'navegador_ventanas', args: {} })
  paso('navegador: herramientas del navegador integrado (desbloqueado)', vent.ok && typeof vent.datos.texto === 'string', JSON.stringify(vent).slice(0, 200))

  // Chat entre cuentas (el PC cifra; al celular le llega en claro por el canal cifrado)
  paso('chat: estado de la conexión', typeof datos(await op('chat', 'estado'))?.conexion === 'string')
  paso('chat: perfil', datos(await op('chat', 'perfil'))?.email === EMAIL)
  paso('chat: cifrado sin claves todavía', datos(await op('chat', 'cifrado'))?.estado === 'sin-claves')
  paso('chat: crear las claves con la frase', datos(await op('chat', 'cifradoCrear', { frase: 'frase de prueba del e2e' }))?.estado === 'listo')
  paso('chat: solicitar un contacto', ['enviada', 'ya_contacto'].includes(datos(await op('chat', 'solicitar', { email: 'otra-cuenta-e2e@odesk.test' }))?.estado))
  paso('chat: contactos y conversaciones', Array.isArray(datos(await op('chat', 'contactos'))?.contactos) && Array.isArray(datos(await op('chat', 'conversaciones'))?.conversaciones))

  // ───────── Celular B: dos dispositivos manejando el mismo PC
  const { cuerpo: sesionB } = await http('POST', '/auth/login', { email: EMAIL, password: CLAVE })
  const B = new Celular('iPhone de prueba', sesionB.token)
  celulares.push(B)
  await B.conectar()
  const { qr: qr2 } = await remoto('nuevoQr')
  const vb = await B.vincular(qr2.texto)
  paso('un segundo celular se vincula', vb?.ok === true, JSON.stringify(vb))
  B.mandar({ k: 'suscribir', activo: true })
  await dormir(300)
  const env2 = await B.pedir('enviar', { prompt: 'desde el segundo celular' })
  const finA = await A.esperar((m) => m.t === 'msg' && m.k === 'evt' && m.canal === 'asistente' && m.datos.evento.tipo === 'fin' && m.datos.evento.ejecucionId === env2.datos?.ejecucionId, 30000)
  const finB = await B.esperar((m) => m.t === 'msg' && m.k === 'evt' && m.canal === 'asistente' && m.datos.evento.tipo === 'fin' && m.datos.evento.ejecucionId === env2.datos?.ejecucionId, 30000)
  paso('los dos celulares ven en vivo lo que pide uno de ellos', Boolean(finA && finB))
  paso('un celular no puede abrir los sobres del otro', !A.recibidos.some((m) => m.t === 'ilegible') && !B.recibidos.some((m) => m.t === 'ilegible'))

  // ───────── Revocar desde el PC
  const vinculoA = (await remoto('estado')).vinculos.find((v) => v.controladorId === A.id)
  await remoto('revocar', { vinculoId: vinculoA.id })
  const rev = await A.esperar((m) => m.t === 'vinculo.revocado', 10000)
  paso('el celular revocado se entera al momento', Boolean(rev))
  A.mandar({ k: 'req', metodo: 'info' })
  const err = await A.esperar((m) => m.t === 'error', 10000)
  paso('…y ya no puede mandar nada al PC', err?.codigo === 'sin-vinculo', JSON.stringify(err))
  const infoB = await B.pedir('info')
  paso('el otro celular sigue funcionando', infoB.ok)

  // ───────── Apagar el control remoto corta la conexión
  await remoto('activar', { activo: false })
  B.enviar({ t: 'equipos' })
  const l2 = await hasta(async () => {
    B.enviar({ t: 'equipos' })
    const r = await B.esperar((m) => m.t === 'equipos', 2000)
    return r?.lista?.find((e) => e.id === e1.equipoId)?.enLinea === false && r
  }, 10000, 300)
  paso('al desactivarlo, el PC deja de estar en línea para los celulares', Boolean(l2))
} catch (err) {
  paso('excepción', false, err.stack ?? err)
} finally {
  await limpiar()
}
console.log(fallos ? `\n${fallos} fallo(s)` : '\nTodo bien')
process.exit(fallos ? 1 : 0)
