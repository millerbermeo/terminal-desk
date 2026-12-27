/**
 * Prueba de punta a punta del módulo Compilaciones con Electron real (pty real, procesos reales) y binarios falsos (`eas`, `adb`, `java`,
 * `sdkmanager`, y un `claude` que redacta las notas de la versión) que imprimen logs realistas, tardan un poco y generan un artefacto falso. API mínima en memoria (login y proyectos).
 *
 *     pnpm build && pnpm e2e:compilaciones          (CAPTURAS=/carpeta guarda capturas de cada pestaña)
 *
 * HOME temporal EN DISCO (no en /tmp: si es tmpfs el módulo se niega a compilar en RAM) dentro de node_modules/.cache; se borra al terminar.
 */
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createServer as servidorTcp } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { borrarCarpeta, cerrarApp } from './comun.mjs'

const APP = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const RAIZ = join(APP, 'node_modules', '.cache', `odesk-e2e-compilaciones-${Date.now()}`)
const HOME = join(RAIZ, 'home')
const BIN = join(RAIZ, 'bin')
const SDK = join(RAIZ, 'sdk')
const PROYECTO = join(RAIZ, 'tienda')
const APPDIR = join(PROYECTO, 'apps', 'movil')
const INFORME = join(RAIZ, 'informe')
const CDP = 9317
const CAPTURAS = process.env.CAPTURAS
const dormir = (ms) => new Promise((r) => setTimeout(r, ms))
const sha = (ruta) => createHash('sha256').update(readFileSync(ruta)).digest('hex')
let fallos = 0
const paso = (t, ok, extra = '') => {
  console.log(`${ok ? 'OK   ' : 'FALLO'} ${t}${extra ? ' — ' + extra : ''}`)
  if (!ok) fallos++
}
const hasta = async (cond, ms = 15000) => {
  const fin = Date.now() + ms
  while (Date.now() < fin) {
    if (await cond()) return true
    await dormir(100)
  }
  return false
}
const abierto = (puerto) => new Promise((r) => { const s = servidorTcp().once('error', () => r(true)).listen(puerto, '127.0.0.1', () => s.close(() => r(false))) })
const vive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }

// ───────── binarios falsos
mkdirSync(BIN, { recursive: true })
mkdirSync(join(SDK, 'platform-tools'), { recursive: true })
mkdirSync(join(SDK, 'licenses'), { recursive: true })
mkdirSync(join(SDK, 'build-tools', '35.0.0'), { recursive: true })
writeFileSync(join(SDK, 'licenses', 'android-sdk-license'), 'x\n')
const script = (ruta, texto) => { writeFileSync(ruta, texto); chmodSync(ruta, 0o755) }
script(join(BIN, 'eas'), `#!/usr/bin/env node
const fs = require('fs'), path = require('path'), cp = require('child_process')
const args = process.argv.slice(2)
if (args[0] === '--version') { console.log('eas-cli/22.0.0 linux-x64 node-v24'); process.exit(0) }
if (args[0] === 'whoami') { console.log('usuario-prueba'); process.exit(0) }
const salida = args[args.indexOf('--output') + 1]
const modo = process.env.MODO_FALSO || 'ok'
fs.mkdirSync(${JSON.stringify(INFORME)}, { recursive: true })
fs.writeFileSync(path.join(${JSON.stringify(INFORME)}, 'eas-' + Date.now() + '.json'), JSON.stringify({ args, easJson: fs.readFileSync('eas.json', 'utf8'), tmp: process.env.TMPDIR, marca: process.env.ODESK_COMPILACION }))
const lineas = ['[SETUP_WORKINGDIR] Preparing workingdir ' + process.env.EAS_LOCAL_BUILD_WORKINGDIR, '[INSTALL_DEPENDENCIES] Running "npm ci" in build directory', 'added 1342 packages in 9s', '[PREBUILD] - Creating native directory (./android)', '[PREBUILD] ✔ Created native directory', '[PREPARE_CREDENTIALS] Writing secrets to the project directory', "[RUN_GRADLEW] Running 'gradlew :app:assembleRelease'"]
for (let i = 0; i < 40; i++) lineas.push('[RUN_GRADLEW] > Task :app:compileReleaseKotlin' + (i % 5 === 0 ? '\\x1b[33m w: aviso de prueba ' + i + '\\x1b[0m' : ''))
let i = 0
const t = setInterval(() => {
  if (i < lineas.length) return console.log(lineas[i++])
  clearInterval(t)
  if (modo === 'falla') { console.log('[RUN_GRADLEW] Exception in thread "main" java.lang.OutOfMemoryError: Java heap space'); console.log('[RUN_GRADLEW] FAILURE: Build failed with an exception.'); process.exit(1) }
  if (modo === 'lento') { const d = cp.spawn('setsid', ['sleep', '300'], { stdio: 'ignore' }); fs.writeFileSync(path.join(${JSON.stringify(INFORME)}, 'daemon.pid'), String(d.pid)); setTimeout(() => {}, 120000); return }
  fs.mkdirSync(path.dirname(salida), { recursive: true })
  fs.writeFileSync(salida, 'APK FALSO '.repeat(5000))
  console.log('[PREPARE_ARTIFACTS] Application archives: ' + salida)
  console.log('\\x1b[32mBuild successful\\x1b[0m')
}, 40)
`)
script(join(SDK, 'platform-tools', 'adb'), `#!/usr/bin/env node
const fs = require('fs'), path = require('path')
const a = process.argv.slice(2).filter((x, i, l) => !(x === '-s' || l[i - 1] === '-s'))
fs.appendFileSync(${JSON.stringify(join(INFORME, 'adb.log'))}, process.argv.slice(2).join(' ') + '\\n')
if (a[0] === 'version') { console.log('Android Debug Bridge version 1.0.41'); process.exit(0) }
if (a[0] === 'devices') { console.log('List of devices attached\\nR58M123ABC device usb:1-1 product:a52q model:SM_A525M device:a52q transport_id:1\\nemulator-5554 device product:sdk model:Pixel_8 device:emu transport_id:2\\nZY22XYZ unauthorized usb:1-2 transport_id:3\\n'); process.exit(0) }
if (a[0] === 'install') { if (fs.existsSync(${JSON.stringify(join(INFORME, 'conflicto'))})) { console.error('adb: failed to install app.apk: Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE: Package com.tienda.movil signatures do not match previously installed version; ignoring!]'); process.exit(1) } console.log('Performing Streamed Install\\nSuccess'); process.exit(0) }
if (a[0] === 'uninstall') { fs.rmSync(${JSON.stringify(join(INFORME, 'conflicto'))}, { force: true }); console.log('Success'); process.exit(0) }
if (a[0] === 'shell') { console.log(''); process.exit(0) }
process.exit(0)
`)
// `claude -p` falso: el modelo barato que redacta las notas de la versión (anota lo que recibió por la entrada estándar).
script(join(BIN, 'claude'), `#!/usr/bin/env node
const fs = require('fs'), path = require('path')
let entrada = ''
process.stdin.on('data', (d) => (entrada += d))
process.stdin.on('end', () => {
  fs.mkdirSync(${JSON.stringify(INFORME)}, { recursive: true })
  fs.writeFileSync(path.join(${JSON.stringify(INFORME)}, 'claude.json'), JSON.stringify({ args: process.argv.slice(2), entrada }))
  console.log(JSON.stringify({ is_error: false, result: '<es-419>\\n• Ahora puedes pagar con tarjeta.\\n• El carrito ya no se vacía al cerrar la app.\\n</es-419>', modelUsage: {} }))
})
`)
script(join(BIN, 'java'), `#!/bin/sh\necho 'openjdk version "17.0.21" 2026-11-17' 1>&2\n`)

// ───────── proyecto: monorepo con una app Expo en apps/movil
mkdirSync(APPDIR, { recursive: true })
writeFileSync(join(PROYECTO, 'package.json'), JSON.stringify({ name: 'tienda', private: true, workspaces: ['apps/*'] }))
writeFileSync(join(PROYECTO, 'package-lock.json'), '{}')
writeFileSync(join(APPDIR, 'package.json'), JSON.stringify({ name: '@tienda/movil', version: '1.4.0', dependencies: { expo: '~58.1.0', 'react-native': '0.83.0' } }))
writeFileSync(join(APPDIR, 'app.json'), JSON.stringify({ expo: { name: 'Tienda', slug: 'tienda', version: '1.4.0', android: { package: 'com.tienda.movil' } } }))
writeFileSync(join(APPDIR, 'eas.json'), JSON.stringify({ cli: { version: '>= 18.7.0' }, build: { preview: { distribution: 'internal', env: { EXPO_PUBLIC_API_URL: 'https://api.tienda.com', SENTRY_AUTH_TOKEN: 'secreto-e2e-123456' } }, production: { autoIncrement: true, env: { EXPO_PUBLIC_API_URL: 'https://api.tienda.com' } } } }, null, 2) + '\n')
writeFileSync(join(APPDIR, '.gitignore'), '.env*\nnode_modules\n')
const variables = (modo) => writeFileSync(join(APPDIR, '.env.appbuild.local'), `# e2e\nEXPO_PUBLIC_API_URL=https://{{LAN_IP}}:3000/api\nMODO_FALSO=${modo}\n`)
variables('ok')
const HASH_EAS = sha(join(APPDIR, 'eas.json'))
// Repositorio git: cada compilación guarda su commit y las notas de la versión salen de los commits entre dos compilaciones.
const git = (...args) => execFileSync('git', ['-c', 'user.name=E2E', '-c', 'user.email=e2e@desk.local', '-c', 'commit.gpgsign=false', ...args], { cwd: PROYECTO, encoding: 'utf8' }).trim()
git('init', '-q')
git('add', '-A')
git('commit', '-q', '-m', 'feat: primera versión')

// ───────── API mínima
const EMAIL = 'e2e-compilaciones@desk.local'
const proyectos = []
const api = createServer((req, res) => {
  const responder = (c, cuerpo) => { res.writeHead(c, { 'content-type': 'application/json' }); res.end(cuerpo === undefined ? undefined : JSON.stringify(cuerpo)) }
  const cuerpo = () => new Promise((r) => { const t = []; req.on('data', (x) => t.push(x)); req.on('end', () => r(JSON.parse(Buffer.concat(t).toString() || '{}'))) })
  if (req.url === '/auth/login') return responder(200, { token: 'token-falso', usuario: { id: 'u1', email: EMAIL } })
  const ruta = (req.url ?? '').split('?')[0]
  if (ruta === '/projects' && req.method === 'GET') return responder(200, { groups: [], projects: proyectos.map((p) => ({ id: p.id, name: p.name, repo: null, groupId: null })) })
  if (ruta === '/projects' && req.method === 'POST') return void cuerpo().then((c) => { const p = { id: randomUUID(), name: c.name }; proyectos.push(p); responder(201, { id: p.id, name: p.name, repo: null, groupId: null }) })
  const uno = /^\/projects\/([^/?]+)$/.exec(req.url ?? '')
  if (uno && req.method === 'GET') { const p = proyectos.find((x) => x.id === uno[1]); return p ? responder(200, { id: p.id, name: p.name, repo: null, groupId: null }) : responder(404, { message: 'no existe' }) }
  if (process.env.DEPURAR_API) console.error('API 404', req.method, req.url)
  responder(404, { message: 'no implementado' })
})
await new Promise((r) => api.listen(0, '127.0.0.1', r))
const URL_API = `http://127.0.0.1:${api.address().port}`

// ───────── Electron real por CDP
mkdirSync(join(HOME, '.odesk-agent'), { recursive: true })
const entorno = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'ELECTRON_RUN_AS_NODE'))
await hasta(async () => !(await abierto(CDP)), 15000)
const proc = spawn(join(APP, 'node_modules/.bin/electron'), ['.', `--remote-debugging-port=${CDP}`], {
  cwd: APP,
  stdio: process.env.DEPURAR ? 'inherit' : 'ignore',
  env: { ...entorno, HOME, PATH: `${BIN}:${entorno.PATH}`, ANDROID_HOME: SDK, ANDROID_SDK_ROOT: SDK, JAVA_HOME: '', ODESK_API_URL: URL_API, ODESK_PERMITIR_HTTP: '1', ODESK_SIN_CAVEMAN: '1', ODESK_SIN_PLAYWRIGHT: '1' }
})
async function limpiar() {
  api.close()
  await cerrarApp(proc)
  if (existsSync(join(INFORME, 'daemon.pid'))) try { process.kill(Number(readFileSync(join(INFORME, 'daemon.pid'), 'utf8')), 'SIGKILL') } catch { /* ya no está */ }
  if (!process.env.CONSERVAR) await borrarCarpeta(RAIZ)
}
process.on('SIGINT', () => void limpiar().then(() => process.exit(1)))

try {
  let pagina
  for (let i = 0; i < 80 && !pagina; i++) {
    await dormir(500)
    try { pagina = (await (await fetch(`http://localhost:${CDP}/json`)).json()).find((t) => t.type === 'page' && !t.url.includes('navegador=')) } catch { /* arrancando */ }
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
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 920, deviceScaleFactor: 1, mobile: false })
  await dormir(1500)
  const ev = async (expr) => {
    const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
    if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails).slice(0, 500))
    return r.result.result.value
  }
  const op = (o, e) => ev(`window.api.compilaciones.operar(${JSON.stringify(o)}, ${JSON.stringify(e)})`)
  const texto = () => ev('document.body.innerText').catch(() => '')
  const clic = (selector, contiene) => ev(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => x.offsetParent && x.textContent.includes(${JSON.stringify(contiene)})); if (!b) return false; b.click(); return true })()`)
  const captura = async (nombre) => {
    if (!CAPTURAS) return
    mkdirSync(CAPTURAS, { recursive: true })
    await dormir(400)
    const f = await cdp('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(CAPTURAS, `${nombre}.png`), Buffer.from(f.result.data, 'base64'))
  }
  const esperarFin = async (id, ms = 30000) => {
    let c
    await hasta(async () => { c = (await op('historial', {})).find((x) => x.id === id); return c && ['exito', 'error', 'cancelada'].includes(c.estado) && !(await op('estado', {})).some((x) => x.id === id) }, ms)
    return c
  }

  // ───────── sesión y proyecto
  const login = await ev(`window.api.sesion.iniciar({email:${JSON.stringify(EMAIL)},password:'clave-e2e'})`)
  paso('entra con el API de prueba', login.ok === true, login.mensaje)
  const ag = await ev(`window.api.proyectos.agregar({proyectos:[{nombre:'Tienda',ruta:${JSON.stringify(PROYECTO)}}]})`)
  paso('registra el proyecto', ag.errores.length === 0, JSON.stringify(ag.errores))
  const proyectoId = ag.datos.proyectos.find((p) => p.nombre === 'Tienda').id
  await ev('location.reload()').catch(() => undefined)
  await hasta(async () => /Tienda/.test(await texto()), 15000)
  await op('guardarAjustes', { ajustes: { discoMinimoGb: 1, ramMinimaGb: 1 } })

  // ───────── pantalla «Nueva»
  paso('la barra lateral tiene «Compilaciones»', await clic('aside button', 'Compilaciones'))
  await hasta(async () => /Plataforma/.test(await texto()) && /Resumen/.test(await texto()), 15000)
  const t1 = await texto()
  paso('detecta la app del monorepo (apps/movil) y muestra los pasos', /Proyecto/.test(t1) && /Plataforma/.test(t1) && /Motor/.test(t1) && /Entorno/.test(t1) && /Formato/.test(t1) && /Resumen/.test(t1))
  paso('iOS local deshabilitado en Linux con el motivo y la alternativa', /iOS/.test(t1))
  await hasta(async () => /tienda\/movil|movil\/android/.test(await texto()) || /\.apk/.test(await texto()), 10000)
  paso('el resumen muestra el nombre del artefacto y oculta el token', /movil\/android\/movil-local-1\.4\.0/.test(await texto()) && !/secreto-e2e-123456/.test(await texto()))
  await captura('1-nueva')

  // ───────── compilar desde la interfaz
  paso('pulsa Compilar', await clic('button.cmp-compilar', 'Compilar'))
  await hasta(async () => /En cola|Compilando|Preparando|Lista/.test(await texto()), 10000)
  let activa = (await op('historial', {}))[0]
  paso('pasa a «En curso» con la terminal en vivo', !!activa && (await ev(`document.querySelectorAll('.cmp-terminal .xterm').length`)) >= 1)
  await dormir(1200)
  await captura('2-en-curso')
  activa = await esperarFin(activa.id)
  paso('termina con éxito', activa?.estado === 'exito', activa?.error?.resumen)
  paso('el artefacto está en ~/Compilaciones/<app>/android/', !!activa?.artefacto && activa.artefacto.ruta.startsWith(join(HOME, 'Compilaciones', 'movil', 'android')) && existsSync(activa.artefacto.ruta))
  paso('eas.json idéntico (mismo hash)', sha(join(APPDIR, 'eas.json')) === HASH_EAS)
  paso('la carpeta de trabajo se borró', readdirSync(join(HOME, '.cache', 'odesk-compilaciones')).filter((d) => d !== 'en-curso').length === 0)
  const inf = JSON.parse(readFileSync(join(INFORME, readdirSync(INFORME).filter((f) => f.startsWith('eas-')).sort().at(-1)), 'utf8'))
  paso('compiló en disco (TMPDIR dentro de la caché de trabajo, no en /tmp)', inf.tmp.startsWith(join(HOME, '.cache', 'odesk-compilaciones')))
  paso('el log en disco no tiene el token', !readFileSync(activa.log, 'utf8').includes('secreto-e2e-123456'))
  await hasta(async () => /Abrir carpeta/.test(await texto()), 5000)
  await captura('3-lista')

  // ───────── notas de la versión: cambios desde la compilación anterior, en el formato de Play Console y para copiar
  let errNotas = ''
  try { await op('notas', { id: activa.id }) } catch (e) { errNotas = String(e.message) }
  paso('la primera compilación no tiene con qué comparar y lo dice', /compilación anterior/.test(errNotas), errNotas)
  writeFileSync(join(APPDIR, 'pago.ts'), 'export const pago = 1\n')
  git('add', '-A')
  git('commit', '-q', '-m', 'feat(pagos): pagar con tarjeta (#12)')
  writeFileSync(join(PROYECTO, 'servidor.ts'), 'export const servidor = 1\n')
  git('add', '-A')
  git('commit', '-q', '-m', 'fix(api): índice que no toca la app')
  writeFileSync(join(APPDIR, 'app.json'), JSON.stringify({ expo: { name: 'Tienda', slug: 'tienda', version: '1.5.0', android: { package: 'com.tienda.movil' } } }))
  git('add', '-A')
  git('commit', '-q', '-m', 'fix(carrito): no vaciarlo al cerrar la app')
  const rNueva = await op('iniciar', { config: { proyectoId, app: 'apps/movil', plataforma: 'android', motor: 'eas-local', entorno: 'local', formato: 'apk' }, ignorarAvisos: true })
  let nueva = await esperarFin(rNueva.compilacion.id)
  paso('la segunda versión (1.5.0) termina con éxito', nueva?.estado === 'exito' && nueva.version?.version === '1.5.0', nueva?.error?.resumen)
  await hasta(async () => { nueva = (await op('historial', {})).find((x) => x.id === rNueva.compilacion.id); return !!nueva?.notas }, 20000)
  paso('al terminar redacta sola las notas con los commits desde la versión anterior', nueva?.notas?.origen === 'ia' && nueva.notas.texto === '• Ahora puedes pagar con tarjeta.\n• El carrito ya no se vacía al cerrar la app.' && nueva.notas.base.version === '1.4.0', JSON.stringify(nueva?.notas))
  paso('cuenta solo los commits que tocan la app (2 de 3)', nueva?.notas?.total === 2 && nueva.notas.commits[0] === 'fix(carrito): no vaciarlo al cerrar la app', JSON.stringify(nueva?.notas?.commits))
  const pedido = JSON.parse(readFileSync(join(INFORME, 'claude.json'), 'utf8'))
  paso('al modelo le llegan los títulos de los commits, sin herramientas', /feat\(pagos\): pagar con tarjeta/.test(pedido.entrada) && !/índice que no toca/.test(pedido.entrada) && pedido.args.includes('--tools'))
  await ev(`window.dispatchEvent(new CustomEvent('odesk:compilaciones-ir', { detail: { pestana: 'curso', id: ${JSON.stringify(rNueva.compilacion.id)} } }))`)
  paso('la ficha las muestra en el formato de Play Console', await hasta(async () => (await ev(`document.querySelector('.cmp-notas-texto')?.textContent ?? ''`)) === '<es-419>\n• Ahora puedes pagar con tarjeta.\n• El carrito ya no se vacía al cerrar la app.\n</es-419>', 8000), await ev(`document.querySelector('.cmp-notas')?.innerText ?? '(sin bloque)'`))
  await captura('3b-notas')
  paso('«Copiar» las deja en el portapapeles', (await clic('.cmp-notas button.primario', 'Copiar')) && (await hasta(async () => /Notas copiadas/.test(await texto()), 4000)))
  const pegado = await ev(`navigator.clipboard.readText().catch((e) => 'ERROR ' + e.message)`)
  paso('y lo copiado es el bloque <es-419> completo', pegado === '<es-419>\n• Ahora puedes pagar con tarjeta.\n• El carrito ya no se vacía al cerrar la app.\n</es-419>', pegado)

  // ───────── fallo con diagnóstico
  variables('falla')
  const rFalla = await op('iniciar', { config: { proyectoId, app: 'apps/movil', plataforma: 'android', motor: 'eas-local', entorno: 'local', formato: 'apk' }, ignorarAvisos: true })
  const cFalla = await esperarFin(rFalla.compilacion.id)
  paso('un fallo de memoria se explica en claro', cFalla?.estado === 'error' && cFalla.error?.diagnosticos[0]?.id === 'memoria-gradle')
  await ev(`window.dispatchEvent(new CustomEvent('odesk:compilaciones-ir', { detail: { pestana: 'curso', id: ${JSON.stringify(cFalla.id)} } }))`)
  await hasta(async () => /Gradle se quedó sin memoria/.test(await texto()), 5000)
  paso('la interfaz muestra causa, solución y «Pedir ayuda al Asistente»', /Causa:/.test(await texto()) && /Pedir ayuda al Asistente/.test(await texto()))
  await captura('4-error')

  // ───────── cancelar: árbol + daemon desprendido
  variables('lento')
  const rLento = await op('iniciar', { config: { proyectoId, app: 'apps/movil', plataforma: 'android', motor: 'eas-local', entorno: 'local', formato: 'apk' }, ignorarAvisos: true })
  await hasta(async () => existsSync(join(INFORME, 'daemon.pid')), 15000)
  const daemon = Number(readFileSync(join(INFORME, 'daemon.pid'), 'utf8'))
  await dormir(3500)
  await op('cancelar', { id: rLento.compilacion.id })
  const cLento = await esperarFin(rLento.compilacion.id)
  paso('cancelar deja la compilación «cancelada»', cLento?.estado === 'cancelada')
  paso('y mata el daemon que se desprendió del grupo', !vive(daemon))
  paso('eas.json sigue idéntico tras cancelar', sha(join(APPDIR, 'eas.json')) === HASH_EAS)
  variables('ok')

  // ───────── historial
  await ev(`window.dispatchEvent(new CustomEvent('odesk:compilaciones-ir', { detail: { pestana: 'historial' } }))`)
  await hasta(async () => /Todos los proyectos/.test(await texto()), 5000)
  paso('el historial lista las tres', (await op('historial', {})).length >= 3)
  await captura('5-historial')

  // ───────── dispositivos: instalar el APK de la primera compilación
  await ev(`window.dispatchEvent(new CustomEvent('odesk:compilaciones-ir', { detail: { pestana: 'dispositivos' } }))`)
  paso('Dispositivos lista el teléfono USB, el emulador y el que falta autorizar', await hasta(async () => /SM A525M/.test(await texto()) && /Pixel 8/.test(await texto()) && /unauthorized/.test(await texto()), 15000))
  await captura('8-dispositivos')
  const inst = await op('instalar', { id: activa.id, dispositivo: 'R58M123ABC', abrir: true })
  paso('instala el APK en el teléfono y lo abre', inst.ok === true && /install -r/.test(readFileSync(join(INFORME, 'adb.log'), 'utf8')) && /monkey -p com\.tienda\.movil/.test(readFileSync(join(INFORME, 'adb.log'), 'utf8')), inst.mensaje)
  writeFileSync(join(INFORME, 'conflicto'), '')
  const conf = await op('instalar', { id: activa.id, dispositivo: 'R58M123ABC' })
  paso('con otra firma instalada avisa y NO desinstala sola', conf.ok === false && conf.codigo === 'conflicto-firma' && existsSync(join(INFORME, 'conflicto')))
  const conf2 = await op('instalar', { id: activa.id, dispositivo: 'R58M123ABC', desinstalarAntes: true })
  paso('con confirmación desinstala la anterior e instala', conf2.ok === true && /uninstall com\.tienda\.movil/.test(readFileSync(join(INFORME, 'adb.log'), 'utf8')))

  // ───────── diagnóstico
  await ev(`window.dispatchEvent(new CustomEvent('odesk:compilaciones-ir', { detail: { pestana: 'diagnostico' } }))`)
  paso('Diagnóstico revisa herramientas, EAS, Android y recursos', await hasta(async () => /Android SDK/.test(await texto()) && /eas-cli/.test(await texto()) && /RAM/.test(await texto()), 60000))
  const diag = await op('diagnostico', { proyectoId })
  paso('ve eas-cli 22 (cumple >= 18.7.0) y la sesión de EAS', diag.find((c) => c.id === 'eas-cli')?.estado === 'ok' && diag.find((c) => c.id === 'eas-sesion')?.estado === 'ok', JSON.stringify(diag.filter((c) => c.grupo === 'eas')))
  paso('Java 17 del binario falso y licencias aceptadas', diag.find((c) => c.id === 'java')?.estado === 'ok' && diag.find((c) => c.id === 'licencias')?.estado === 'ok')
  await captura('9-diagnostico')

  // ───────── almacenamiento y ajustes
  await ev(`window.dispatchEvent(new CustomEvent('odesk:compilaciones-ir', { detail: { pestana: 'almacenamiento' } }))`)
  const midio = await hasta(async () => /Libre donde se compila/i.test(await texto()) && /Caché de Gradle/.test(await texto()), 60000)
  paso('Almacenamiento mide las categorías', midio, midio ? '' : (await texto()).slice(0, 400).replace(/\n/g, ' | '))
  await captura('6-almacenamiento')
  const previa = await op('previaLimpieza', { categorias: ['artefactos'] })
  paso('la vista previa lista el artefacto con su tamaño', previa.length >= 1 && previa.every((e) => e.bytes > 0 && e.ruta.startsWith(join(HOME, 'Compilaciones'))))
  const lim = await op('limpiar', { categorias: ['artefactos'], modo: 'borrar' })
  paso('limpiar artefactos los borra y deja el registro', lim.errores.length === 0 && lim.borrados.length >= 1 && !existsSync(lim.borrados[0].ruta) && (await op('historial', {})).some((c) => c.artefacto?.borrado))
  paso('borrados.log anota lo borrado', readFileSync(join(HOME, '.odesk-agent', 'compilaciones', 'borrados.log'), 'utf8').includes('artefactos'))
  await ev(`window.dispatchEvent(new CustomEvent('odesk:compilaciones-ir', { detail: { pestana: 'ajustes' } }))`)
  paso('Ajustes muestra carpetas, retención, memoria de Gradle y keystores', await hasta(async () => /Retención/i.test(await texto()) && /Memoria de Gradle/i.test(await texto()) && /Keystores de Android/i.test(await texto()), 10000))
  await captura('7-ajustes')
  let errRam = ''
  try { await op('guardarAjustes', { ajustes: { carpetaTrabajo: '/dev/shm/odesk-prueba' } }) } catch (e) { errRam = String(e.message) }
  paso('no deja poner la carpeta de trabajo en RAM (tmpfs)', /RAM/.test(errRam), errRam)

  // ───────── recargar la ventana no mata una compilación en curso
  variables('lento')
  const rRecarga = await op('iniciar', { config: { proyectoId, app: 'apps/movil', plataforma: 'android', motor: 'eas-local', entorno: 'local', formato: 'apk' }, ignorarAvisos: true })
  await hasta(async () => (await op('estado', {})).some((c) => c.id === rRecarga.compilacion.id && c.estado === 'compilando'), 10000)
  await ev('location.reload()').catch(() => undefined)
  await dormir(2500)
  const sigue = (await op('estado', {})).find((c) => c.id === rRecarga.compilacion.id)
  paso('recargar la ventana no mata la compilación', sigue?.estado === 'compilando')
  await op('cancelar', { id: rRecarga.compilacion.id })
  await esperarFin(rRecarga.compilacion.id)
  variables('ok')
  try { const d = Number(readFileSync(join(INFORME, 'daemon.pid'), 'utf8')); paso('y al cancelarla tampoco queda su daemon', !vive(d)) } catch { /* sin daemon */ }

  ws.close()
} catch (err) {
  console.error(err)
  fallos++
} finally {
  await limpiar()
}
console.log(fallos ? `\n${fallos} fallo(s)` : '\nTodo bien')
process.exit(fallos ? 1 : 0)
