/**
 * Entrega de referencia del módulo Videos con un TELÉFONO ANDROID REAL: un tutorial de 6 pasos de la Calculadora («calcular la
 * propina»), grabado con `OrigenAndroid` y manejado con las herramientas `movil_*` y `video_*` del MCP «odesk» (el mismo servidor que
 * usa un asistente externo), montado a 2560×1440 y comprobado.
 *
 *     pnpm build && ODESK_VIDEO_REAL=<serie adb> pnpm e2e:videos-referencia
 *
 * Voz: con `AZURE_SPEECH_KEY` (+ `AZURE_SPEECH_REGION`) usa Azure «es-MX-JorgeNeural» (al ejecutarlo aceptas enviar el texto de la
 * narración a Azure); con `VOZ=piper`, piper «es_MX-ald-medium» (se descarga al primer uso); sin nada, la voz sintética de pruebas
 * (`ODESK_VOZ_PRUEBA=1`: ruido con forma de voz, SOLO para comprobar tiempos y sonoridad).
 * El MP4 queda en `SALIDA` (por defecto, la carpeta del scratchpad o ./referencia-videos). Usa la Calculadora de MIUI
 * (`com.miui.calculator`); en otro teléfono cambia `PAQUETE` y las coordenadas con `movil_instantanea`.
 *
 * Comprueba: toques registrados, que cada toque cae en el momento en que la app reacciona (pantalla de la calculadora en el clip),
 * audio y video de la misma duración, −16 LUFS, duración total y resolución. `SOLO_TOQUES=1` se queda en la medición de los toques
 * (sin guion ni montaje, ~1 min): es la forma de calibrar `RETRASO_INICIO_MS` en otro teléfono (docs/videos.md).
 */
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { createServer } from 'node:http'
import { createServer as servidorTcp } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { borrarCarpeta, cerrarApp } from './comun.mjs'

const SERIE = process.env.ODESK_VIDEO_REAL
if (!SERIE) {
  console.log('Sin ODESK_VIDEO_REAL=<serie>: se omite (necesita un teléfono Android real por USB).')
  process.exit(0)
}
const APP = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const RAIZ = join(APP, 'node_modules', '.cache', `odesk-referencia-videos-${Date.now()}`)
const HOME = join(RAIZ, 'home')
const DIR = join(HOME, '.odesk-agent')
const SALIDA = resolve(process.env.SALIDA ?? join(APP, 'referencia-videos'))
const FFMPEG = join(APP, 'node_modules', 'ffmpeg-static', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')
const ELECTRON = join(APP, 'node_modules/.bin/electron')
const CDP = 9321
const PAQUETE = 'com.miui.calculator'
const VOZ = process.env.AZURE_SPEECH_KEY ? { proveedor: 'azure', voz: 'es-MX-JorgeNeural', velocidad: 1 } : { proveedor: 'piper', voz: 'es_MX-ald-medium', velocidad: 1 }
const PRUEBA = !process.env.AZURE_SPEECH_KEY && process.env.VOZ !== 'piper'
// Teclas de la Calculadora de MIUI en un 1080×2340 (centros de `movil_instantanea`).
const TECLA = { C: [180, 1305], 7: [180, 1482], 8: [419, 1482], 9: [658, 1482], '×': [897, 1482], 4: [180, 1659], 5: [419, 1659], 6: [658, 1659], '-': [897, 1659], 1: [180, 1836], 2: [419, 1836], 3: [658, 1836], '+': [897, 1836], 0: [419, 2013], '.': [658, 2013], '=': [897, 2013], '%': [658, 1305] }
const dormir = (ms) => new Promise((r) => setTimeout(r, ms))
let fallos = 0
const paso = (t, ok, extra = '') => {
  console.log(`${ok ? 'OK   ' : 'FALLO'} ${t}${extra ? ' — ' + extra : ''}`)
  if (!ok) fallos++
}
const hasta = async (cond, ms, cada = 500) => {
  const fin = Date.now() + ms
  while (Date.now() < fin) {
    if (await cond()) return true
    await dormir(cada)
  }
  return false
}
const abierto = (puerto) => new Promise((r) => { const s = servidorTcp().once('error', () => r(true)).listen(puerto, '127.0.0.1', () => s.close(() => r(false))) })

// ───────── API mínima
const EMAIL = 'referencia-videos@desk.local'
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
  responder(404, { message: 'no implementado' })
})
await new Promise((r) => api.listen(0, '127.0.0.1', r))

mkdirSync(DIR, { recursive: true })
const entorno = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'ELECTRON_RUN_AS_NODE'))
await hasta(async () => !(await abierto(CDP)), 15000, 200)
const proc = spawn(ELECTRON, ['.', `--remote-debugging-port=${CDP}`], {
  cwd: APP,
  stdio: process.env.DEPURAR ? 'inherit' : 'ignore',
  env: { ...entorno, HOME, XDG_CONFIG_HOME: join(HOME, '.config'), XDG_CACHE_HOME: join(HOME, '.cache'), ODESK_API_URL: `http://127.0.0.1:${api.address().port}`, ODESK_PERMITIR_HTTP: '1', ODESK_SIN_CAVEMAN: '1', ODESK_SIN_PLAYWRIGHT: '1', ...(PRUEBA ? { ODESK_VOZ_PRUEBA: '1' } : {}) }
})
const hijos = [proc]
async function limpiar() {
  api.close()
  await Promise.all(hijos.map((h) => cerrarApp(h)))
  if (!process.env.CONSERVAR) await borrarCarpeta(RAIZ)
}
process.on('SIGINT', () => void limpiar().then(() => process.exit(1)))

function clienteMcp() {
  const p = spawn(ELECTRON, [join(APP, 'out', 'main', 'mcp-tareas.js')], { env: { ...entorno, ELECTRON_RUN_AS_NODE: '1', ODESK_DIR: DIR, HOME }, stdio: ['pipe', 'pipe', 'pipe'] })
  hijos.push(p)
  let buf = '', id = 0
  const esperas = new Map()
  p.stdout.on('data', (d) => { buf += d; let n; while ((n = buf.indexOf('\n')) >= 0) { const x = buf.slice(0, n); buf = buf.slice(n + 1); try { const m = JSON.parse(x); esperas.get(m.id)?.(m); esperas.delete(m.id) } catch { /* ruido */ } } })
  const pedir = (method, params) => new Promise((r) => { const i = ++id; esperas.set(i, r); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: i, method, params }) + '\n') })
  const tool = async (name, args = {}) => {
    const r = await pedir('tools/call', { name, arguments: args })
    const texto = r.result?.content?.[0]?.text ?? JSON.stringify(r.error)
    if (r.result?.isError || r.error) throw new Error(`${name}: ${texto}`)
    return texto
  }
  const json = async (name, args) => JSON.parse(await tool(name, args))
  return { pedir, tool, json }
}

/** La franja de la pantalla de la calculadora (donde aparece lo que se escribe: y 42–50 % del alto) de un fotograma del clip, en gris. */
const pantallaCalc = (video, s, ancho, alto) =>
  execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-ss', Math.max(0, s).toFixed(3), '-i', video, '-frames:v', '1', '-vf', `crop=${ancho}:${Math.round(alto * 0.08)}:0:${Math.round(alto * 0.42)},scale=160:24,format=gray`, '-f', 'rawvideo', '-'])
const distinta = (a, b) => { let n = 0; for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 30) n++; return n }

try {
  cuerpo: {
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
  const ev = async (expr) => {
    const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
    if (r.result.exceptionDetails) throw new Error(String(r.result.exceptionDetails.exception?.description ?? '').slice(0, 500))
    return r.result.result.value
  }
  const op = (o, e) => ev(`window.api.videos.operar(${JSON.stringify(o)}, ${JSON.stringify(e)}).then((r) => JSON.parse(JSON.stringify(r, (k, v) => v instanceof Uint8Array ? { bytes: v.length } : v)))`)

  const login = await ev(`window.api.sesion.iniciar({email:${JSON.stringify(EMAIL)},password:'x'})`)
  paso('entra con el API de prueba', login.ok === true, login.mensaje)
  const carpeta = join(RAIZ, 'calculadora')
  mkdirSync(carpeta, { recursive: true })
  const ag = await ev(`window.api.proyectos.agregar({proyectos:[{nombre:'Calculadora',ruta:${JSON.stringify(carpeta)}}]})`)
  const proyectoId = ag.datos.proyectos.find((p) => p.nombre === 'Calculadora').id
  // Quien ejecuta con su clave de Azure acepta enviar la narración (es su decisión al lanzar este script con la clave).
  if (VOZ.proveedor === 'azure') await op('aceptarEnvioExterno', { aceptar: true })
  console.log(`Voz: ${PRUEBA ? 'SINTÉTICA DE PRUEBAS (no es una voz real)' : `${VOZ.proveedor} · ${VOZ.voz}`}`)

  const mcp = clienteMcp()
  await mcp.pedir('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'referencia-videos', version: '1' } })
  const video = await mcp.json('video_crear', { proyecto_id: proyectoId, titulo: 'Calcular la propina con la calculadora' })
  const videoId = video.id ?? video.video_id
  paso('video_crear por MCP', !!videoId, JSON.stringify(video).slice(0, 120))

  // Preparar el teléfono: la Calculadora abierta y en cero.
  await mcp.tool('movil_abrir_app', { dispositivo: SERIE, paquete: PAQUETE })
  await dormir(1500)
  const tocar = async (k) => { const [x, y] = TECLA[k]; await mcp.tool('movil_tocar', { dispositivo: SERIE, x, y }); await dormir(1300) }
  await tocar('C')
  await mcp.tool('movil_tecla', { dispositivo: SERIE, tecla: 'HOME' })
  await dormir(1500)

  const g = await mcp.json('video_grabar_iniciar', { video_id: videoId, origen: 'android', dispositivo: SERIE })
  paso('video_grabar_iniciar (Android real)', g.grabando === true, g.descripcion)
  await dormir(1800)
  const marcar = (etiqueta) => mcp.tool('video_marcar', { etiqueta })
  await marcar('Paso 1: abrir la calculadora')
  await mcp.tool('movil_abrir_app', { dispositivo: SERIE, paquete: PAQUETE })
  await dormir(2500)
  await marcar('Paso 2: escribir el importe')
  for (const k of ['4', '5', '0']) await tocar(k)
  await dormir(600)
  await marcar('Paso 3: multiplicar por el porcentaje')
  for (const k of ['×', '1', '5', '%']) await tocar(k)
  await dormir(600)
  await marcar('Paso 4: ver la propina')
  await tocar('=')
  await dormir(1500)
  await marcar('Paso 5: sumar la propina al importe')
  for (const k of ['+', '4', '5', '0', '=']) await tocar(k)
  await dormir(1500)
  await marcar('Paso 6: borrar para empezar de nuevo')
  await tocar('C')
  await dormir(1800)
  const det = await mcp.json('video_grabar_detener', { video_id: videoId })
  const v = await op('obtener', { id: videoId })
  const clip = v.clips[0]
  const toques = clip.eventos.filter((e) => e.tipo === 'toque')
  const marcadores = clip.eventos.filter((e) => e.tipo === 'marcador')
  paso('clip guardado (fotogramas constantes)', !!clip && clip.fps === 30, clip && `${clip.ancho}×${clip.alto} · ${(clip.duracionMs / 1000).toFixed(1)} s · ${JSON.stringify(det).slice(0, 80)}`)
  paso('registra los 14 toques y 6 marcadores', toques.length === 14 && marcadores.length === 6, `${toques.length} toques · ${marcadores.length} marcadores`)
  paso('sin avisos de pantalla negra', !clip.avisos.some((a) => /negr/i.test(a)), clip.avisos.join(' · '))

  // ¿Cada toque cae cuando la app reacciona? Las teclas de MIUI no se iluminan al pulsarlas (tema oscuro): se mira la pantalla de la
  // calculadora, donde aparece el número o el resultado en cuanto la app procesa el toque.
  // Umbral 60 de 3840 píxeles: el cursor de la pantalla parpadea cada 0,5 s y cambia 12–22; una cifra nueva, ~135.
  const rutaClip = join(HOME, '.cache', 'odesk-videos', 'clips', videoId, clip.archivo)
  const desfases = []
  for (const t of toques) {
    const base = pantallaCalc(rutaClip, (t.ms - 400) / 1000, clip.ancho, clip.alto)
    let reaccion
    for (let f = -9; f <= 18 && reaccion === undefined; f++) {
      const s = (t.ms + (f * 1000) / 30) / 1000
      if (distinta(base, pantallaCalc(rutaClip, s, clip.ancho, clip.alto)) > 60) reaccion = t.ms + (f * 1000) / 30
    }
    if (reaccion !== undefined) desfases.push(Math.round(t.ms - reaccion))
  }
  const orden = [...desfases].sort((a, b) => a - b)
  const mediana = orden.length ? orden[Math.floor(orden.length / 2)] : NaN
  paso('cada toque cae justo antes de que la app reaccione (mediana entre −150 y +20 ms)', desfases.length >= 12 && mediana >= -150 && mediana <= 20, `toque − reacción: ${desfases.join(', ')} ms (mediana ${mediana})`)
  // SOLO_TOQUES=1: solo grabar y medir el desfase (calibración de RETRASO_INICIO_MS, ver docs/videos.md); sin guion ni montaje.
  if (process.env.SOLO_TOQUES === '1') break cuerpo

  // Guion: un paso por marcador; cada tramo, del marcador al siguiente.
  const narraciones = [
    'Vamos a calcular la propina de una cuenta usando la calculadora que ya viene en tu teléfono, sin instalar nada. Primero, desde la pantalla de inicio, abre la aplicación Calculadora. Verás el teclado con los números y las operaciones.',
    'Escribe el importe de la cuenta. En este ejemplo, la cuenta del restaurante es de cuatrocientos cincuenta. Toca el cuatro, después el cinco y por último el cero. El número aparece en la parte de arriba de la pantalla.',
    'Ahora calcula el porcentaje. Toca el botón de multiplicar, escribe el quince y toca el símbolo de porcentaje. Con esto le pides a la calculadora el quince por ciento del importe, que es una propina habitual.',
    'Toca el botón igual para ver el resultado. La calculadora muestra la propina: sesenta y siete con cincuenta. Si prefieres dejar otro porcentaje, por ejemplo el diez o el veinte, repite el paso anterior con ese número.',
    'Para saber cuánto pagar en total, toca el botón de sumar, vuelve a escribir el importe de la cuenta, cuatrocientos cincuenta, y toca igual. El total con la propina incluida es quinientos diecisiete con cincuenta.',
    'Por último, toca la tecla de borrar para dejar la calculadora en cero y lista para la próxima cuenta. Así no te confundes con el resultado anterior la siguiente vez que la abras.'
  ]
  const titulos = ['Abre la calculadora', 'Escribe el importe', 'Calcula el porcentaje', 'Mira la propina', 'Suma la propina', 'Borra y empieza de nuevo']
  const cortes = [...marcadores.map((m) => m.ms), clip.duracionMs]
  const guion = {
    ...v.guion,
    titulo: 'Calcular la propina con la calculadora',
    voz: VOZ,
    portada: { titulo: 'Calcular la propina', subtitulo: 'Con la calculadora del teléfono, en 6 pasos', narracion: 'En este tutorial vas a aprender a calcular la propina de una cuenta en seis pasos.', duracionMs: 3500 },
    cierre: { titulo: '¡Listo!', subtitulo: 'Ya sabes calcular la propina', narracion: 'Y eso es todo. Ya sabes calcular la propina con la calculadora del teléfono.', duracionMs: 3500 },
    pasos: titulos.map((titulo, i) => ({
      id: `p${i + 1}`,
      titulo,
      tramos: [{ id: `t${i + 1}`, clip: clip.id, inicioMs: Math.max(0, cortes[i] - 200), finMs: Math.min(clip.duracionMs, cortes[i + 1] - 150), velocidad: 1, narracion: narraciones[i], toques: 'auto' }]
    }))
  }
  const guardado = await mcp.tool('video_guion_guardar', { video_id: videoId, guion })
  paso('video_guion_guardar por MCP', !/no es válido/i.test(guardado), guardado.slice(0, 160))
  const t0 = Date.now()
  const montaje = await mcp.json('video_montar', { video_id: videoId, formato: 'horizontal', ancho: 2560, alto: 1440 })
  paso('video_montar por MCP', !!(montaje.trabajo_id ?? montaje.id), JSON.stringify(montaje).slice(0, 120))
  let trabajo
  await hasta(async () => {
    await mcp.tool('video_estado', { esperar_s: 60 })
    trabajo = (await op('estado', {})).find((t) => t.videoId === videoId)
    return trabajo && ['terminado', 'error', 'cancelado'].includes(trabajo.estado)
  }, 15 * 60_000, 200)
  paso('montaje terminado', trabajo?.estado === 'terminado', trabajo?.error ?? `${Math.round((Date.now() - t0) / 1000)} s`)
  const exp = trabajo?.exportacion
  if (exp) {
    const m = exp.medidas
    paso('duración ≈ 2 min', exp.duracionMs >= 80_000 && exp.duracionMs <= 160_000, `${(exp.duracionMs / 1000).toFixed(1)} s`)
    paso('audio y video duran lo mismo', m && Math.abs(m.videoMs - m.audioMs) <= 25, m && `video ${m.videoMs} ms · audio ${m.audioMs} ms`)
    paso('−16 LUFS (±1)', m && Math.abs(m.lufs + 16) <= 1, m && `${m.lufs} LUFS`)
    let sonda = ''
    try { execFileSync(FFMPEG, ['-hide_banner', '-i', exp.ruta], { stdio: 'pipe' }) } catch (e) { sonda = String(e.stderr) }
    paso('2560×1440 a 30 fps, H.264 + AAC', /2560x1440/.test(sonda) && /30 fps/.test(sonda) && /aac/.test(sonda))
    mkdirSync(SALIDA, { recursive: true })
    const destino = join(SALIDA, `referencia-calculadora${PRUEBA ? '-voz-de-prueba' : ''}.mp4`)
    copyFileSync(exp.ruta, destino)
    for (const s of [1.5, 12, 30, 60]) execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(s), '-i', destino, '-frames:v', '1', '-vf', 'scale=1280:720', join(SALIDA, `fotograma-${s}s.png`)])
    console.log(`\nVideo: ${destino}`)
    if (trabajo.avisos.length) console.log(`Avisos: ${trabajo.avisos.join(' · ')}`)
  }
  ws.close()
  }
} catch (err) {
  console.error(err)
  fallos++
} finally {
  await limpiar()
}
console.log(fallos ? `\n${fallos} fallo(s)` : '\nTodo bien')
process.exit(fallos ? 1 : 0)
