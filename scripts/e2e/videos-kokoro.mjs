/**
 * La voz Kokoro que instala Odesk en este equipo, de punta a punta con Electron real (HOME temporal):
 *   pnpm build && E2E_KOKORO=<carpeta con la instalación> node scripts/e2e/videos-kokoro.mjs
 * `<carpeta>` es una instalación ya hecha (p. ej. la de `ODESK_KOKORO_REAL=<carpeta> pnpm exec vitest run
 * tests/videos-kokoro-real.test.ts`): se enlaza en la caché de Videos del HOME temporal, así no se descarga nada.
 * Sin `E2E_KOKORO`, solo comprueba el estado «Sin instalar» (sin descargar nada).
 *
 * Comprueba: Ajustes → Voz · Kokoro (fase, lo que ocupa, botones), «Escuchar» con Alex de verdad (arranca el servidor), estado «En marcha» solo en 127.0.0.1, «Probar voz» con Dora, y que al cerrar Odesk no queda el servidor vivo.
 * `CAPTURAS=<carpeta>` guarda capturas.
 */
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createServer as servidorTcp } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { borrarCarpeta, cerrarApp } from './comun.mjs'

const APP = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const RAIZ = join(APP, 'node_modules', '.cache', `odesk-e2e-kokoro-${Date.now()}`)
const HOME = join(RAIZ, 'home')
const CDP = 9321
const CAPTURAS = process.env.CAPTURAS
const INSTALACION = process.env.E2E_KOKORO ? resolve(process.env.E2E_KOKORO) : undefined
const dormir = (ms) => new Promise((r) => setTimeout(r, ms))
let fallos = 0
const paso = (t, ok, extra = '') => {
  console.log(`${ok ? 'OK   ' : 'FALLO'} ${t}${extra ? ' — ' + extra : ''}`)
  if (!ok) fallos++
}
const hasta = async (cond, ms = 15000, cada = 150) => {
  const fin = Date.now() + ms
  while (Date.now() < fin) {
    if (await cond()) return true
    await dormir(cada)
  }
  return false
}
const abierto = (puerto) => new Promise((r) => { const s = servidorTcp().once('error', () => r(true)).listen(puerto, '127.0.0.1', () => s.close(() => r(false))) })
/** Servidores Kokoro vivos lanzados desde el HOME temporal (su guion lleva `api.src.main:app`). */
const servidoresKokoro = () => {
  try {
    return execFileSync('pgrep', ['-f', 'api.src.main:app'], { encoding: 'utf8' }).trim().split('\n').filter(Boolean).map(Number)
  } catch {
    return []
  }
}

// ───────── la instalación enlazada en la caché de Videos del HOME temporal
const CACHE = join(HOME, '.cache')
if (INSTALACION) {
  mkdirSync(join(CACHE, 'odesk-videos', 'modelos'), { recursive: true })
  symlinkSync(INSTALACION, join(CACHE, 'odesk-videos', 'modelos', 'kokoro'))
}

// ───────── API mínima (login y proyectos)
const EMAIL = 'e2e-kokoro@desk.local'
const api = createServer((req, res) => {
  const responder = (c, cuerpo) => { res.writeHead(c, { 'content-type': 'application/json' }); res.end(cuerpo === undefined ? undefined : JSON.stringify(cuerpo)) }
  if (req.url === '/auth/login') return responder(200, { token: 'token-falso', usuario: { id: 'u1', email: EMAIL } })
  if ((req.url ?? '').split('?')[0] === '/projects' && req.method === 'GET') return responder(200, { groups: [], projects: [] })
  responder(404, { message: 'no implementado' })
})
await new Promise((r) => api.listen(0, '127.0.0.1', r))

mkdirSync(join(HOME, '.odesk-agent'), { recursive: true })
const antes = new Set(servidoresKokoro())
const entorno = Object.fromEntries(Object.entries(process.env).filter(([k]) => !['ELECTRON_RUN_AS_NODE', 'KOKORO_URL', 'KOKORO_API_KEY', 'ODESK_VOZ_PRUEBA', 'ODESK_KOKORO_AUTOMATICO'].includes(k)))
await hasta(async () => !(await abierto(CDP)), 15000)
const proc = spawn(join(APP, 'node_modules/.bin/electron'), ['.', `--remote-debugging-port=${CDP}`], {
  cwd: APP,
  stdio: process.env.DEPURAR ? 'inherit' : 'ignore',
  env: { ...entorno, HOME, XDG_CONFIG_HOME: join(HOME, '.config'), XDG_CACHE_HOME: CACHE, ODESK_API_URL: `http://127.0.0.1:${api.address().port}`, ODESK_PERMITIR_HTTP: '1', ODESK_SIN_CAVEMAN: '1', ODESK_SIN_PLAYWRIGHT: '1' }
})
let cerrada = false
async function limpiar() {
  api.close()
  if (!cerrada) await cerrarApp(proc)
  if (!process.env.CONSERVAR) await borrarCarpeta(RAIZ)
  else console.log(`Temporal conservado en ${RAIZ}`)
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
    if (r.result.exceptionDetails) throw new Error(String(r.result.exceptionDetails.exception?.description ?? JSON.stringify(r.result.exceptionDetails)).slice(0, 600))
    return r.result.result.value
  }
  const op = (o, e) => ev(`window.api.videos.operar(${JSON.stringify(o)}, ${JSON.stringify(e)}).then((r) => JSON.parse(JSON.stringify(r, (k, v) => v instanceof Uint8Array ? { bytes: v.length } : v)))`)
  const texto = () => ev('document.body.innerText').catch(() => '')
  const clic = (selector, contiene) => ev(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => x.offsetParent && x.textContent.includes(${JSON.stringify(contiene)})); if (!b) return false; b.click(); return true })()`)
  const captura = async (nombre) => {
    if (!CAPTURAS) return
    mkdirSync(CAPTURAS, { recursive: true })
    await dormir(500)
    const f = await cdp('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(CAPTURAS, `${nombre}.png`), Buffer.from(f.result.data, 'base64'))
  }

  const login = await ev(`window.api.sesion.iniciar({email:${JSON.stringify(EMAIL)},password:'clave-e2e'})`)
  paso('entra con el API de prueba', login.ok === true, login.mensaje)
  await ev('location.reload()').catch(() => undefined)
  await hasta(async () => (await ev(`!!document.querySelector('aside')`).catch(() => false)) === true, 15000)

  const e0 = (await op('voces', {})).estado.kokoro
  // Un clic en «Videos» con la sección ya abierta la cierra: se abre una vez y luego se cambia de pestaña con el evento.
  let enVideos = false
  const irA = async (pestana) => {
    if (!enVideos) {
      await clic('aside button', 'Videos')
      enVideos = true
      await dormir(800)
    }
    await ev(`window.dispatchEvent(new CustomEvent('odesk:videos-ir', { detail: { pestana: ${JSON.stringify(pestana)} } }))`)
  }
  const irAjustes = () => irA('ajustes')

  if (!INSTALACION) {
    paso('sin KOKORO_URL ni instalación: la voz es la de este equipo y está «sin instalar»', e0.local?.fase === 'sin-instalar' && e0.local.automatico === true && e0.externo === false, JSON.stringify(e0.local))
    await irAjustes()
    paso('Ajustes → Voz · Kokoro: «Sin instalar» con «Instalar» y la carpeta', await hasta(async () => { const t = await texto(); return /Voz · Kokoro/.test(t) && /Sin instalar/.test(t) && /Instalar/.test(t) && /odesk-videos/.test(t) }, 8000))
    await captura('kokoro-sin-instalar')
  } else {
    paso('la instalación enlazada se ve «Instalada», con lo que ocupa', e0.local?.fase === 'instalada' && e0.local.bytes > 1e9 && e0.responde === false, JSON.stringify(e0.local))
    await irAjustes()
    paso('Ajustes → Voz · Kokoro: «Instalada · se arranca al narrar», «Ocupa» y «Quitar»', await hasta(async () => { const t = await texto(); return /Instalada · se arranca al narrar/.test(t) && /Ocupa \d/.test(t) && /Quitar/.test(t) }, 8000))
    await captura('kokoro-instalada')

    // Lo que hace «Escuchar Hombre (Alex)» (la interfaz del botón ya la prueba e2e:videos): la primera vez arranca el servidor.
    const t0 = Date.now()
    const alex = await op('vozProbar', { texto: 'Hola, soy la voz del narrador. Tienes 1.500 productos y el 15 % de descuento.' })
    paso('«Escuchar» sin voz elegida = Alex de Kokoro, con el servidor arrancado en frío', alex.proveedor === 'kokoro' && alex.datos.bytes > 10000 && alex.duracionMs > 2000 && !alex.aviso, `${alex.duracionMs} ms de audio en ${Date.now() - t0} ms`)

    const e1 = (await op('voces', {})).estado.kokoro
    paso('ya «En marcha» y responde, solo en 127.0.0.1', e1.local?.fase === 'en-marcha' && e1.responde === true && /^http:\/\/127\.0\.0\.1:\d+$/.test(e1.url) && !e1.motivo, `${e1.url} · ${e1.motivo ?? ''}`)
    const t1 = Date.now()
    const dora = await op('vozProbar', { texto: '¡Hola! ¿Empezamos? Son 15 pasos, y añade la canción de Peña.', voz: { proveedor: 'kokoro', voz: 'ef_dora', velocidad: 1 } })
    paso('«Probar voz» con Dora: WAV de Kokoro', dora.proveedor === 'kokoro' && dora.datos.bytes > 10000 && dora.duracionMs > 2000, `${dora.duracionMs} ms de audio en ${Date.now() - t1} ms`)
    await irAjustes()
    paso('Ajustes dice «En marcha»', await hasta(async () => /En marcha/.test(await texto()), 8000))
    await captura('kokoro-en-marcha')
  }

  const vivos = servidoresKokoro().filter((p) => !antes.has(p))
  if (INSTALACION) paso('hay un servidor Kokoro vivo antes de cerrar', vivos.length === 1, vivos.join(', '))
  ws.close()
  await cerrarApp(proc)
  cerrada = true
  const fuera = await hasta(async () => !servidoresKokoro().some((p) => vivos.includes(p)), 15000, 250)
  paso('al cerrar Odesk no queda ningún servidor Kokoro', fuera, servidoresKokoro().filter((p) => vivos.includes(p)).join(', '))
} catch (err) {
  console.error(err)
  fallos++
} finally {
  await limpiar()
}
console.log(fallos ? `\n${fallos} fallo(s)` : '\nTodo bien')
process.exit(fallos ? 1 : 0)
