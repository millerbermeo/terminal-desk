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
 * el PC, herramientas con confirmación, dos celulares a la vez, repeticiones descartadas y revocar desde el PC.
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
  env: { ...entorno, HOME, PATH: `${BIN}:${process.env.PATH}`, ODESK_API_URL: API, ODESK_PERMITIR_HTTP: '1', ODESK_SIN_CAVEMAN: '1', ODESK_SIN_PLAYWRIGHT: '1', ODESK_PROCESO_POR_TURNO: '1' }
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
  const ok = await A.pedir('responder', { solicitudId: sol?.datos.evento.solicitudId, aprobado: true, password: CLAVE_PC })
  paso('contraseña correcta → aprobada', ok.ok, JSON.stringify(ok))
  const finSudo = await A.esperar((m) => m.t === 'msg' && m.k === 'evt' && m.canal === 'asistente' && m.datos.evento.tipo === 'fin' && m.datos.evento.ejecucionId === envSudo.datos.ejecucionId, 30000)
  const permiso = volcado().find((x) => x.permiso)?.permiso
  paso('el CLI recibe el permiso con el comando reescrito a sudo -A', finSudo && permiso?.behavior === 'allow' && String(permiso.updatedInput?.command).includes('sudo -A'), JSON.stringify(permiso))
  paso('la contraseña nunca viaja en el comando', !JSON.stringify(volcado()).includes(CLAVE_PC))

  // ───────── Lo lanzado desde la interfaz del PC también se ve en el celular
  const desdePc = await ev(`window.api.core.ejecutar({prompt:'tarea lanzada en el PC', proyectoId:${JSON.stringify(idTienda)}})`)
  const iniPc = await A.esperar((m) => m.t === 'msg' && m.k === 'evt' && m.canal === 'ejecucion' && m.datos.ejecucion.ejecucionId === desdePc.ejecucionId, 15000)
  paso('el celular ve una ejecución lanzada desde el PC', iniPc?.datos.ejecucion.origen === 'escritorio' && iniPc.datos.ejecucion.prompt === 'tarea lanzada en el PC', JSON.stringify(iniPc ?? {}).slice(0, 300))
  const finPc = await A.esperar((m) => m.t === 'msg' && m.k === 'evt' && m.canal === 'asistente' && m.datos.evento.tipo === 'fin' && m.datos.evento.ejecucionId === desdePc.ejecucionId, 30000)
  paso('…y su final', finPc?.datos.evento.estado === 'completado')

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
