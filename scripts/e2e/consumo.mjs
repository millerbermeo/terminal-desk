/**
 * Mide lo que gasta la interfaz (procesador de main, renderer y GPU, y memoria) en modo normal y en modo ahorro, y los compara.
 * Electron real con HOME temporal, API mínima en memoria y un `claude` falso que hace un turno por fases (pensar, escribir, una
 * herramienta, tres subagentes), más seis terminales con el historial lleno. Las cifras de `docs/rendimiento.md` salen de aquí.
 *   pnpm build && pnpm e2e:consumo        (TERMINALES=<n> cambia cuántas terminales abre)
 *
 * La ventana tiene que quedar A LA VISTA mientras dura (unos 3 minutos): tapada o minimizada no pinta (en Wayland, tampoco detrás de
 * otra ventana) y todo daría cerca de 0 %. Cada medida anota los fotogramas por segundo que la ventana pinta de verdad antes y
 * después; con menos de 30 la fila sale marcada como no válida.
 */
import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { borrarCarpeta, cerrarApp } from './comun.mjs'

const ESTE = fileURLToPath(import.meta.url)
const APP = resolve(dirname(ESTE), '..', '..')
const MODOS = ['normal', 'ahorro']
const MODO = process.argv[2]
const resultados = (modo) => join(tmpdir(), `odesk-e2e-consumo-${modo}.json`)

// Sin modo: una pasada por modo, cada una en su Electron, y la tabla con las dos.
if (!MODOS.includes(MODO)) {
  for (const modo of MODOS) {
    rmSync(resultados(modo), { force: true })
    console.log(`\n── modo ${modo} ──`)
    spawnSync(process.execPath, [ESTE, modo], { stdio: 'inherit' })
  }
  const [normal, ahorro] = MODOS.map((m) => (existsSync(resultados(m)) ? JSON.parse(readFileSync(resultados(m), 'utf8')) : []))
  for (const m of MODOS) rmSync(resultados(m), { force: true })
  console.log('\n── renderer / GPU (% de un núcleo), normal → ahorro ──')
  let fallos = normal.length && ahorro.length ? 0 : 1
  for (const n of normal) {
    const a = ahorro.find((x) => x.nombre === n.nombre)
    if (!a) continue
    const valida = n.valida && a.valida
    if (!valida) fallos++
    const celda = (f) => (f.memoria !== undefined ? `${f.memoria} MB` : `${f.renderer} % / ${f.gpu} %`)
    console.log(`${valida ? 'OK   ' : 'FALLO'} ${n.nombre.padEnd(46)} ${celda(n).padStart(17)}  →  ${celda(a).padStart(15)}${valida ? '' : '   (la ventana no estaba a la vista)'}`)
  }
  process.exit(fallos ? 1 : 0)
}

const N = Number(process.env.TERMINALES ?? 6)
const RAIZ = join(tmpdir(), `odesk-e2e-consumo-${Date.now()}`)
const CDP = 9331
const dormir = (ms) => new Promise((r) => setTimeout(r, ms))
const hasta = async (cond, ms = 15000) => {
  const fin = Date.now() + ms
  while (Date.now() < fin) {
    if (await cond()) return true
    await dormir(100)
  }
  return false
}

const EMAIL = 'e2e-perfil@desk.local'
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
  responder(404, { message: 'no implementado' })
})
await new Promise((r) => api.listen(0, '127.0.0.1', r))
const URL_API = `http://127.0.0.1:${api.address().port}`

const home = join(RAIZ, 'home')
mkdirSync(join(home, '.odesk-agent'), { recursive: true })
writeFileSync(join(home, '.bashrc'), 'PS1="p$ "\nunset HISTFILE\n')
writeFileSync(join(home, '.profile'), '[ -n "$BASH_VERSION" ] && [ -f ~/.bashrc ] && . ~/.bashrc\n')

// ───────── `claude` falso persistente: hace lo que diga el archivo de fase (pensar · texto · bash · agente · fin).
const BIN = join(RAIZ, 'bin')
const FASE = join(RAIZ, 'fase')
mkdirSync(BIN, { recursive: true })
mkdirSync(join(home, '.claude'), { recursive: true })
writeFileSync(FASE, 'pensar')
writeFileSync(join(BIN, 'claude'), `#!/usr/bin/env node
const fs = require('node:fs')
const a = process.argv.slice(2)
if (a[0] === '--version') { console.log('9.9.9 (Claude Code)'); process.exit(0) }
if (a[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'e2e@desk.local' })); process.exit(0) }
if (a.includes('--no-session-persistence')) { let t = ''; process.stdin.on('data', (d) => (t += d)); process.stdin.on('end', () => { console.log(JSON.stringify({ is_error: false, result: 'Perfil' })); process.exit(0) }); return }
const sid = 'ses-' + process.pid
const l = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
const M = 'claude-sonnet-5-5', U = { input_tokens: 5, output_tokens: 2 }
let iniciado = false, entrada = '', activo = false, hecho = new Set(), k = 0, texto = ''
const TROZOS = ['## Plan de trabajo\\n\\n', 'Voy a revisar ', 'el módulo de **pagos** ', 'y sus pruebas.\\n\\n', '- Leer \`src/pagos.ts\`\\n', '- Ajustar el cálculo\\n', '- Ejecutar \`pnpm test\`\\n\\n', '\`\`\`ts\\nexport function total(a: number, b: number) {\\n', '  return a + b\\n}\\n\`\`\`\\n\\n', 'El resultado se valida ', 'con los casos existentes. ']
function tic() {
  if (!activo) return
  const f = fs.readFileSync(${JSON.stringify(FASE)}, 'utf8').trim()
  if (f === 'texto') { const t = TROZOS[k++ % TROZOS.length]; texto += t; l({ type: 'stream_event', session_id: sid, parent_tool_use_id: null, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } } }) }
  if (f === 'bash' && !hecho.has('bash')) { hecho.add('bash'); l({ type: 'assistant', session_id: sid, parent_tool_use_id: null, message: { model: M, usage: U, content: [{ type: 'text', text: texto }, { type: 'tool_use', id: 'tu-bash', name: 'Bash', input: { command: 'pnpm test', description: 'Ejecuta las pruebas' } }] } }) }
  if (f === 'agente' && !hecho.has('agente')) {
    hecho.add('agente')
    l({ type: 'user', session_id: sid, parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu-bash', content: 'ok 42 pruebas' }] } })
    l({ type: 'assistant', session_id: sid, parent_tool_use_id: null, message: { model: M, usage: U, content: ['Explorar', 'Revisar', 'Probar'].map((n, i) => ({ type: 'tool_use', id: 'tu-ag' + i, name: 'Agent', input: { description: n + ' el módulo', prompt: 'Haz ' + n, subagent_type: 'general-purpose' } })) } })
  }
  if (f === 'agente' && k++ % 12 === 0) { const i = k % 3; l({ type: 'assistant', session_id: sid, parent_tool_use_id: 'tu-ag' + i, message: { model: M, usage: U, content: [{ type: 'tool_use', id: 'sub-' + k, name: 'Read', input: { file_path: '/tmp/a' + k + '.ts' } }] } }) }
  if (f === 'fin') { activo = false; l({ type: 'assistant', session_id: sid, parent_tool_use_id: null, message: { model: M, usage: U, content: [{ type: 'text', text: 'Listo.' }] } }); l({ type: 'result', subtype: 'success', is_error: false, session_id: sid, result: 'Listo.', usage: U, modelUsage: { [M]: { inputTokens: 5, outputTokens: 2, costUSD: 0.001, contextWindow: 200000 } } }) }
}
setInterval(tic, 33)
function recibir(m) {
  if (!iniciado) { iniciado = true; l({ type: 'system', subtype: 'init', session_id: sid, model: M }) }
  if (m.type === 'control_request') return l({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } })
  if (m.type !== 'user') return
  l({ type: 'user', uuid: m.uuid, session_id: sid, message: m.message })
  activo = true
}
process.stdin.on('data', (d) => { entrada += d; let i; while ((i = entrada.indexOf('\\n')) >= 0) { const x = entrada.slice(0, i); entrada = entrada.slice(i + 1); if (x.trim()) recibir(JSON.parse(x)) } })
process.stdin.on('end', () => process.exit(0))
`)
chmodSync(join(BIN, 'claude'), 0o755)
const fase = (f) => writeFileSync(FASE, f)

const entorno = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'ELECTRON_RUN_AS_NODE'))
const proc = spawn(join(APP, 'node_modules/.bin/electron'), ['.', `--remote-debugging-port=${CDP}`], {
  cwd: APP,
  stdio: process.env.DEPURAR ? 'inherit' : 'ignore',
  env: { ...entorno, HOME: home, PATH: `${BIN}:${process.env.PATH}`, SHELL: '/bin/bash', ODESK_API_URL: URL_API, ODESK_PERMITIR_HTTP: '1', ODESK_SIN_CAVEMAN: '1', ODESK_SIN_PLAYWRIGHT: '1' }
})
async function limpiar() {
  api.close()
  await cerrarApp(proc)
  await borrarCarpeta(RAIZ)
}
process.on('SIGINT', () => void limpiar().then(() => process.exit(1)))

// ───────── procesos de este Electron (no los de otro Odesk abierto): descendientes del lanzador
function descendientes(pid) {
  const r = spawnSync('pgrep', ['-P', String(pid)], { encoding: 'utf8' })
  return (r.stdout ?? '').split('\n').filter(Boolean).map(Number).flatMap((h) => [h, ...descendientes(h)])
}
const leer = (ruta) => {
  try {
    return readFileSync(ruta, 'utf8')
  } catch {
    return ''
  }
}
function procesos() {
  const r = { main: [], renderer: [], gpu: [] }
  for (const pid of descendientes(proc.pid)) {
    const c = leer(`/proc/${pid}/cmdline`).replace(/\0/g, ' ')
    if (!/electron/.test(c)) continue
    if (/--type=renderer/.test(c)) r.renderer.push(pid)
    else if (/--type=gpu-process/.test(c)) r.gpu.push(pid)
    else if (!/--type=/.test(c) && /remote-debugging-port/.test(c)) r.main.push(pid)
  }
  return r
}
/** Tiempo de CPU (usuario + sistema) en centésimas de segundo: campos 14 y 15 de /proc/<pid>/stat. */
const ticks = (pids) => pids.reduce((a, pid) => {
  const s = leer(`/proc/${pid}/stat`)
  const c = s.slice(s.lastIndexOf(')') + 2).split(' ')
  return a + (Number(c[11]) || 0) + (Number(c[12]) || 0)
}, 0)
const pss = (pids) => pids.reduce((a, pid) => a + Number(/^Pss:\s+(\d+)/m.exec(leer(`/proc/${pid}/smaps_rollup`))?.[1] ?? 0) / 1024, 0)

const filas = []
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
  await dormir(1500)
  const ev = async (expr) => {
    const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
    if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails).slice(0, 500))
    return r.result.result.value
  }

  /** Fotogramas por segundo que la ventana pinta de verdad ahora (0 = tapada o minimizada: lo medido no vale). */
  const fps = () => ev(`new Promise((r) => { let n = 0; const t0 = performance.now(); const fin = () => r(Math.round(n / ((performance.now() - t0) / 1000))); const f = () => { n++; performance.now() - t0 < 400 ? requestAnimationFrame(f) : fin() }; requestAnimationFrame(f); setTimeout(fin, 1500) })`)
  async function medir(nombre, ms = 6000) {
    await dormir(1500)
    await cdp('Page.bringToFront')
    const antes = await fps()
    const p = procesos()
    const t0 = { main: ticks(p.main), renderer: ticks(p.renderer), gpu: ticks(p.gpu) }
    const inicio = Date.now()
    await dormir(ms)
    const s = (Date.now() - inicio) / 1000
    const pct = (k) => Number(((ticks(p[k]) - t0[k]) / s).toFixed(1)) // centésimas de segundo de CPU por segundo = % de un núcleo
    const fila = { nombre, main: pct('main'), renderer: pct('renderer'), gpu: pct('gpu'), fps: [antes, await fps()] }
    fila.valida = Math.min(...fila.fps) >= 30
    filas.push(fila)
    console.log(`${fila.valida ? 'OK   ' : 'FALLO'} ${nombre.padEnd(46)} main ${String(fila.main).padStart(5)} %  renderer ${String(fila.renderer).padStart(5)} %  GPU ${String(fila.gpu).padStart(5)} %  (${fila.fps.join('/')} fps)`)
  }
  async function memoria(nombre) {
    await cdp('HeapProfiler.collectGarbage')
    await dormir(1200)
    const fila = { nombre, memoria: Math.round(pss(procesos().renderer)), valida: true }
    filas.push(fila)
    console.log(`OK    ${nombre.padEnd(46)} renderer ${fila.memoria} MB`)
  }

  const login = await ev(`window.api.sesion.iniciar({email:${JSON.stringify(EMAIL)},password:'x'})`)
  if (!login.ok) throw new Error('no entra con el API de prueba: ' + login.mensaje)
  const lista = Array.from({ length: N }, (_, i) => ({ nombre: `Proy${i}`, ruta: join(RAIZ, `proy${i}`) }))
  for (const p of lista) mkdirSync(p.ruta, { recursive: true })
  const ids = (await ev(`window.api.proyectos.agregar({proyectos:${JSON.stringify(lista)}})`)).datos.proyectos.map((p) => p.id)
  if (MODO === 'ahorro') await ev(`localStorage.setItem('interfaz:ahorro','si')`)
  await ev('location.reload()').catch(() => undefined)
  await dormir(800)
  if (!(await hasta(async () => ev(`Boolean(document.querySelector('.sidebar'))`).catch(() => false), 20000))) throw new Error('la interfaz no cargó')
  const activo = await ev(`document.documentElement.classList.contains('ahorro')`)
  if (activo !== (MODO === 'ahorro')) throw new Error(`modo ${MODO}: la clase «ahorro» ${activo ? 'está' : 'no está'} puesta`)

  // ───────── el Asistente, fase a fase
  await ev(`[...document.querySelectorAll('.sidebar button')].find((b) => b.textContent.trim().startsWith('Asistente'))?.click()`)
  const campo = `[...document.querySelectorAll('.ag-entrada textarea')].find((t) => t.offsetParent)`
  if (!(await hasta(async () => ev(`Boolean(${campo})`), 10000))) throw new Error('no abre el Asistente')
  await medir('Asistente abierto, conversación vacía')
  await ev(`(() => { const t = ${campo}; t.focus(); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(t, 'Revisa el módulo de pagos'); t.dispatchEvent(new Event('input', { bubbles: true })) })()`)
  await dormir(200)
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' })
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await dormir(3000)
  await medir('Asistente pensando')
  fase('texto')
  await medir('Asistente escribiendo (30 trozos/s)')
  fase('bash')
  await dormir(1500)
  await medir('Asistente con una herramienta en curso')
  fase('agente')
  await dormir(1500)
  await medir('Asistente con 3 subagentes')
  if (!(await ev(`(() => { const b = [...document.querySelectorAll('button')].find((b) => b.offsetParent && /Ver trabajo/.test(b.textContent)); b?.click(); return Boolean(b) })()`))) throw new Error('no está el botón «Ver trabajo»')
  await dormir(1500)
  await medir('«Ver trabajo» abierto')
  fase('fin')
  await dormir(2000)

  // ───────── terminales: una por proyecto, con el historial lleno
  await ev('location.reload()').catch(() => undefined)
  await dormir(800)
  await hasta(async () => /Proy0/.test(await ev('document.body.innerText').catch(() => '')), 15000)
  await ev(`window.__ptys=new Set();window.api.terminal.onDatos(e=>window.__ptys.add(e.id))`)
  for (const id of ids) {
    await ev(`window.dispatchEvent(new CustomEvent('odesk:terminal-ejecutar',{detail:{proyectoId:${JSON.stringify(id)},comando:'true'}}))`)
    await dormir(350)
  }
  if (!(await hasta(async () => (await ev('window.__ptys.size')) >= N, 20000))) throw new Error('no se abrieron las terminales')
  await dormir(2000)
  await ev(`(async()=>{for(const p of window.__ptys) await window.api.terminal.escribir(p, ${JSON.stringify(`clear; yes ${'x'.repeat(140)} | head -n 12000\r`)})})()`)
  await dormir(6000)
  await memoria(`${N} terminales con el historial lleno`)
  await medir(`${N} terminales en reposo`, 4000)
  await ev(`localStorage.removeItem('interfaz:ahorro')`)
  writeFileSync(resultados(MODO), JSON.stringify(filas))
} catch (e) {
  console.error('FALLO', e instanceof Error ? e.message : e)
  process.exitCode = 1
} finally {
  await limpiar()
}
process.exit(process.exitCode ?? 0)
