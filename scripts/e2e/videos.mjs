/**
 * Prueba de punta a punta del módulo Videos con Electron real, ffmpeg real (el incluido) y la voz sintética de pruebas
 * (`ODESK_VOZ_PRUEBA=1`: sin red, sin claves, sin binarios descargados). API mínima en memoria (login y proyectos).
 *
 *     pnpm build && pnpm e2e:videos          (CAPTURAS=/carpeta guarda capturas de la interfaz; CONSERVAR=1 no borra el temporal)
 *
 * Comprueba: importar un clip (CFR), rechazo de credenciales en el guion, montaje completo en cola con progreso por etapas, MP4 de
 * 2560×1440 a 30 fps, audio y video de la misma duración, −16 LUFS, el anillo del toque en su fotograma exacto, la caché por tramo
 * (montar otra vez sin cambios es mucho más rápido), cancelar, vista previa, la interfaz (lista, editor, exportar) y el módulo remoto.
 */
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createServer as servidorTcp } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { borrarCarpeta, cerrarApp } from './comun.mjs'

const APP = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const RAIZ = join(APP, 'node_modules', '.cache', `odesk-e2e-videos-${Date.now()}`)
const HOME = join(RAIZ, 'home')
const PROYECTO = join(RAIZ, 'demo')
const FFMPEG = join(APP, 'node_modules', 'ffmpeg-static', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')
const CDP = 9319
const CAPTURAS = process.env.CAPTURAS
const CREDENCIAL = 'Clave-E2E-7731x'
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

// ───────── clip de prueba: una «pantalla de celular» FIJA (540×1170, 12 s) con texto: así lo único que cambia entre fotogramas del
// video final es lo que añade el montaje (el anillo del toque), y se puede medir dónde y cuándo aparece.
mkdirSync(PROYECTO, { recursive: true })
const CLIP = join(RAIZ, 'celular.mov')
execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0xf1f5f9:s=540x1170:r=24:d=12', '-vf', "drawbox=x=0:y=0:w=540:h=120:color=0x2563eb:t=fill,drawbox=x=60:y=420:w=420:h=120:color=0x0f172a@0.15:t=fill", '-c:v', 'libx264', '-pix_fmt', 'yuv420p', CLIP])

// ───────── API mínima
const EMAIL = 'e2e-videos@desk.local'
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
const URL_API = `http://127.0.0.1:${api.address().port}`

// ───────── Electron real por CDP
mkdirSync(join(HOME, '.odesk-agent'), { recursive: true })
const entorno = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'ELECTRON_RUN_AS_NODE' && k !== 'AZURE_SPEECH_KEY'))
await hasta(async () => !(await abierto(CDP)), 15000)
const proc = spawn(join(APP, 'node_modules/.bin/electron'), ['.', `--remote-debugging-port=${CDP}`], {
  cwd: APP,
  stdio: process.env.DEPURAR ? 'inherit' : 'ignore',
  env: { ...entorno, HOME, XDG_CONFIG_HOME: join(HOME, '.config'), XDG_CACHE_HOME: join(HOME, '.cache'), ODESK_API_URL: URL_API, ODESK_PERMITIR_HTTP: '1', ODESK_SIN_CAVEMAN: '1', ODESK_SIN_PLAYWRIGHT: '1', ODESK_VOZ_PRUEBA: '1' }
})
async function limpiar() {
  api.close()
  await cerrarApp(proc)
  if (!process.env.CONSERVAR) await borrarCarpeta(RAIZ)
  else console.log(`Temporal conservado en ${RAIZ}`)
}
process.on('SIGINT', () => void limpiar().then(() => process.exit(1)))

const AN = 640, AL = 360
/** Un fotograma del video reducido a 640×360 en RGB crudo. */
const fotograma = (video, s) =>
  execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-ss', s.toFixed(3), '-i', video, '-frames:v', '1', '-vf', `scale=${AN}:${AL},format=rgb24`, '-f', 'rawvideo', '-'], { maxBuffer: 1 << 22 })
/** Cuánto cambia la imagen entre dos fotogramas y dónde (centro de masa de la diferencia, en fracción 0..1). */
function diferencia(a, b) {
  let suma = 0, sx = 0, sy = 0, n = 0
  for (let p = 0; p < AN * AL; p++) {
    const d = Math.abs(a[3 * p] - b[3 * p]) + Math.abs(a[3 * p + 1] - b[3 * p + 1]) + Math.abs(a[3 * p + 2] - b[3 * p + 2])
    if (d > 40) { suma += d; sx += (p % AN) * d; sy += Math.floor(p / AN) * d; n++ }
  }
  return { pixeles: n, x: suma ? sx / suma / AN : 0, y: suma ? sy / suma / AL : 0 }
}
/** Dónde quedó la pantalla del clip en el video: la barra azul (#2563eb) de arriba da el borde izquierdo, el derecho y el de arriba. */
function pantallaDelClip(f) {
  let x0 = AN, x1 = 0, y0 = AL
  for (let p = 0; p < AN * AL; p++) {
    const [r, g, b] = [f[3 * p], f[3 * p + 1], f[3 * p + 2]]
    if (Math.abs(r - 0x25) < 30 && Math.abs(g - 0x63) < 30 && Math.abs(b - 0xeb) < 30) {
      const x = p % AN, y = Math.floor(p / AN)
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y)
    }
  }
  const w = x1 - x0 + 1
  return { x: x0 / AN, y: y0 / AL, w: w / AN, h: (w * 1170) / 540 / AL }
}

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
  const opError = (o, e) => op(o, e).then(() => '', (err) => String(err.message))
  const texto = () => ev('document.body.innerText').catch(() => '')
  const clic = (selector, contiene) => ev(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => x.offsetParent && x.textContent.includes(${JSON.stringify(contiene)})); if (!b) return false; b.click(); return true })()`)
  const captura = async (nombre) => {
    if (!CAPTURAS) return
    mkdirSync(CAPTURAS, { recursive: true })
    await dormir(500)
    const f = await cdp('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(CAPTURAS, `${nombre}.png`), Buffer.from(f.result.data, 'base64'))
  }
  const esperarTrabajo = async (id, ms) => {
    let t
    await hasta(async () => { t = (await op('estado', {})).find((x) => x.id === id); return t && ['terminado', 'error', 'cancelado'].includes(t.estado) }, ms, 500)
    return t
  }

  // ───────── sesión, proyecto y credencial de prueba
  const login = await ev(`window.api.sesion.iniciar({email:${JSON.stringify(EMAIL)},password:'clave-e2e'})`)
  paso('entra con el API de prueba', login.ok === true, login.mensaje)
  const ag = await ev(`window.api.proyectos.agregar({proyectos:[{nombre:'Demo',ruta:${JSON.stringify(PROYECTO)}}]})`)
  paso('registra el proyecto', ag.errores.length === 0, JSON.stringify(ag.errores))
  const proyectoId = ag.datos.proyectos.find((p) => p.nombre === 'Demo').id
  await ev(`window.api.credenciales.operar('guardar', { ambito: { tipo: 'proyecto', id: ${JSON.stringify(proyectoId)} }, credencial: { nombre: 'Cuenta demo', campos: [{ clave: 'usuario', valor: 'demo@prueba.local' }, { clave: 'contraseña', valor: ${JSON.stringify(CREDENCIAL)}, secreto: true }] } })`)
  await ev('location.reload()').catch(() => undefined)
  await hasta(async () => /Demo/.test(await texto()), 15000)

  // ───────── crear, importar
  const t0 = Date.now()
  const video = await op('crear', { proyectoId, titulo: 'Crear una factura' })
  paso('crea el video con el guion por defecto (2560×1440 a 30 fps, voz Alex de Kokoro)', video.guion.resolucion.ancho === 2560 && video.guion.resolucion.alto === 1440 && video.guion.resolucion.fps === 30 && video.guion.voz.voz === 'em_alex')
  const imp = await op('importar', { id: video.id, ruta: CLIP })
  const clip = imp.clip
  paso('importa el .mov y lo pasa a 30 fps constantes', clip && clip.fps === 30 && Math.abs(clip.duracionMs - 12000) <= 50 && clip.fotogramas === 360, clip && `${clip.fps} fps · ${clip.duracionMs} ms · ${clip.fotogramas} fotogramas · ${Date.now() - t0} ms`)
  paso('el archivo original no se toca', statSync(CLIP).size > 0)

  // ───────── guion: credenciales rechazadas
  const TOQUE_MS = 2000
  const guion = {
    ...video.guion,
    voz: { proveedor: 'piper', voz: 'es_MX-ald-medium', velocidad: 1 },
    portada: { titulo: 'Crear una factura', subtitulo: 'En menos de un minuto', duracionMs: 3000 },
    cierre: { titulo: 'Listo', narracion: 'Y así de fácil se crea una factura.', duracionMs: 3000 },
    pasos: [
      { id: 'p1', titulo: 'Abre la app', tramos: [{ id: 't1', clip: clip.id, inicioMs: 0, finMs: 5000, velocidad: 1, narracion: 'Abre la aplicación y toca el botón central.', toques: [{ ms: TOQUE_MS, x: 0.5, y: 0.41 }] }] },
      {
        id: 'p2',
        titulo: 'Rellena los datos',
        tramos: [
          { id: 't2', clip: clip.id, inicioMs: 5000, finMs: 9000, velocidad: 2, narracion: 'Escribe el nombre del cliente y el importe. Este texto es largo a propósito para que el tramo se alargue con la voz.', toques: 'auto' },
          { id: 't3', clip: clip.id, inicioMs: 9000, finMs: 12000, velocidad: 1, narracion: 'Guarda.', subtitulo: '', toques: 'auto' }
        ]
      }
    ]
  }
  const conClave = structuredClone(guion)
  conClave.pasos[0].tramos[0].narracion = `Escribe la contraseña ${CREDENCIAL} y entra.`
  const errClave = await opError('guardarGuion', { id: video.id, guion: conClave })
  paso('rechaza un guion con el valor de una credencial de prueba', /credencial/i.test(errClave) && !errClave.includes(CREDENCIAL), errClave.slice(0, 160))
  const errClave2 = await opError('guardarGuion', { id: video.id, guion: { ...guion, titulo: 'Token ghp_' + 'a'.repeat(36) } })
  paso('rechaza un guion con un token con forma de secreto', errClave2.length > 0, errClave2.slice(0, 120))
  const errForma = await opError('guardarGuion', { id: video.id, guion: { ...guion, pasos: [{ ...guion.pasos[0], tramos: [{ ...guion.pasos[0].tramos[0], velocidad: 9 }] }] } })
  paso('rechaza una velocidad fuera de rango', errForma.length > 0, errForma.slice(0, 120))
  const guardado = await op('guardarGuion', { id: video.id, guion })
  paso('guarda el guion válido', guardado.video.guion.pasos.length === 2)
  const enDisco = readFileSync(join(HOME, '.odesk-agent', 'videos', 'videos', `${video.id}.json`), 'utf8')
  paso('ninguna credencial llega al guion en disco', !enDisco.includes(CREDENCIAL))

  // ───────── vista previa de un tramo
  const tp = Date.now()
  const previa = await op('previa', { id: video.id, tramoId: 't1' })
  paso('vista previa de un tramo (MP4 con capas y voz)', previa.datos.bytes > 10_000 && previa.duracionMs > 3000, `${previa.duracionMs} ms · ${Math.round(previa.datos.bytes / 1024)} KB · ${Date.now() - tp} ms`)
  const voz = await op('vozProbar', { texto: 'Hola, esto es una prueba.', voz: guion.voz })
  paso('probar la voz devuelve un WAV', voz.datos.bytes > 1000 && voz.duracionMs > 300, `${voz.duracionMs} ms`)

  // ───────── interfaz
  paso('la barra lateral tiene «Videos»', await clic('aside button', 'Videos'))
  await hasta(async () => /Crear una factura/.test(await texto()), 10000)
  paso('la lista muestra el video', /Crear una factura/.test(await texto()))

  // ───────── formulario «Nuevo video»: voz del narrador (Alex por defecto, Dora) con muestra de cada voz
  await clic('.vd-lista-cab button', 'Nuevo')
  await hasta(async () => (await ev(`!!document.querySelector('.vd-modal')`)) === true, 5000)
  const selVoz = `[...document.querySelectorAll('.vd-modal label')].find((l) => l.textContent.startsWith('Voz del narrador')).querySelector('select')`
  const vozForm = await ev(`(() => { const s = ${selVoz}; return { valor: s.value, opciones: [...s.options].map((o) => o.textContent) } })()`)
  paso('el formulario trae «Voz del narrador» con Hombre (Alex) ya elegido', vozForm.valor === 'em_alex' && vozForm.opciones.join('|') === 'Hombre (Alex)|Mujer (Dora)', `${vozForm.valor} · ${vozForm.opciones.join(', ')}`)
  const muestras = await ev(`[...document.querySelectorAll('.vd-modal .vd-muestras button')].map((b) => b.textContent)`)
  paso('un botón de muestra por voz', muestras.join('|') === '🔊 Escuchar Hombre (Alex)|🔊 Escuchar Mujer (Dora)', muestras.join(', '))
  await clic('.vd-modal .vd-muestras button', 'Mujer (Dora)')
  const sono = await hasta(async () => /Parar/.test(await ev(`document.querySelector('.vd-modal .vd-muestras').textContent`)), 10000, 100)
  const avisoMuestra = await ev(`document.querySelector('.vd-modal .vd-aviso-chico')?.textContent ?? ''`)
  paso('la muestra de Dora suena y no envía el formulario', sono && !avisoMuestra && (await ev(`!!document.querySelector('.vd-modal')`)) === true, avisoMuestra)
  await captura('0-nuevo-video')
  await ev(`(() => {
    const fijar = (el, v, evento) => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, v); el.dispatchEvent(new Event(evento, { bubbles: true })) }
    fijar(${selVoz}, 'ef_dora', 'change')
    fijar(document.querySelector('.vd-modal input'), 'Tutorial con Dora', 'input')
  })()`)
  await dormir(200)
  await clic('.vd-modal button[type=submit]', 'Crear')
  const conDora = await hasta(async () => (await op('listar', {})).some((x) => x.titulo === 'Tutorial con Dora'), 8000)
  const dora = conDora ? await op('obtener', { id: (await op('listar', {})).find((x) => x.titulo === 'Tutorial con Dora').id }) : null
  paso('crear desde el formulario guarda la voz elegida con el video', dora?.guion.voz.proveedor === 'kokoro' && dora?.guion.voz.voz === 'ef_dora', JSON.stringify(dora?.guion.voz))
  paso('una voz no permitida se rechaza con un error claro', /La voz del narrador «em_santa» no está permitida/.test(await opError('crear', { proyectoId, titulo: 'Mala', voz: 'em_santa' })))
  await clic('.vd-item', 'Crear una factura')
  await hasta(async () => /Guardar guion/.test(await texto()), 10000)
  const titulos = await ev(`[...document.querySelectorAll('.vd-paso-titulo')].map((i) => i.value)`)
  const tramosUi = await ev(`document.querySelectorAll('.vd-tramo').length`)
  paso('el editor muestra los pasos y tramos', titulos.join('|') === 'Abre la app|Rellena los datos' && tramosUi === 3, `${titulos.join(', ')} · ${tramosUi} tramos`)
  paso('las miniaturas del recorte se cargan', await hasta(async () => (await ev(`[...document.querySelectorAll('.vd-miniatura img')].filter((i) => i.complete && i.naturalWidth > 0).length`)) >= 2, 15000))
  await captura('1-editor')

  // ───────── montaje completo
  const tm = Date.now()
  await clic('.vd-video-cab button', 'Exportar')
  await hasta(async () => /Exportar a MP4/.test(await texto()), 5000)
  await captura('2-exportar')
  // Por eventos, no sondeando: con la voz de prueba esa etapa dura milisegundos y el sondeo a veces no la veía.
  await ev(`void (window.__etapas = [], window.api.videos.onEvento((e) => { if (e.tipo === 'trabajo' && e.trabajo.etapa && !window.__etapas.includes(e.trabajo.etapa)) window.__etapas.push(e.trabajo.etapa) }))`)
  paso('pulsa Exportar en la interfaz', await clic('.vd-exportar button.primario', 'Exportar'))
  let trabajo
  await hasta(async () => { trabajo = (await op('estado', {})).find((t) => t.videoId === video.id); return !!trabajo }, 10000)
  await hasta(async () => {
    const t = (await op('estado', {})).find((x) => x.id === trabajo.id)
    return t && ['terminado', 'error', 'cancelado'].includes(t.estado)
  }, 8 * 60_000, 300)
  await captura('3-montado')
  trabajo = (await op('estado', {})).find((x) => x.id === trabajo.id)
  const tiempoMontaje = Date.now() - tm
  paso('el montaje termina', trabajo.estado === 'terminado', trabajo.error ?? `${tiempoMontaje} ms`)
  const etapas = await ev('window.__etapas')
  paso('pasa por las etapas', ['voz', 'tramos', 'union', 'final', 'comprobar'].every((e) => etapas.includes(e)), etapas.join(' → '))
  const exp = trabajo.exportacion
  if (exp) {
    paso('MP4 en la carpeta de exportación por defecto', exp.ruta.includes('Odesk Code') && existsSync(exp.ruta), exp.ruta.replace(HOME, '~'))
  } else paso('hay exportación', false)
  if (exp) {
    let sonda = ''
    try { execFileSync(FFMPEG, ['-hide_banner', '-i', exp.ruta], { stdio: 'pipe' }) } catch (e) { sonda = String(e.stderr) }
    paso('2560×1440 a 30 fps, H.264 + AAC 48 kHz', /h264/.test(sonda) && /2560x1440/.test(sonda) && /30 fps/.test(sonda) && /aac.*48000 Hz/.test(sonda), (sonda.match(/Stream.*/g) ?? []).join(' | ').slice(0, 220))
    const m = exp.medidas
    paso('audio y video duran lo mismo (≤ 1 bloque AAC de diferencia)', m && Math.abs(m.videoMs - m.audioMs) <= 25, m && `video ${m.videoMs} ms · audio ${m.audioMs} ms`)
    paso('sonoridad integrada −16 LUFS (±1)', m && Math.abs(m.lufs + 16) <= 1, m && `${m.lufs} LUFS`)
    // El anillo: portada 3000 ms, fundido 400 ms → el tramo 1 empieza en el fotograma 90 − 12 = 78; el toque está a 2000 ms del tramo.
    const tToque = (78 + 60) / 30
    const antes = fotograma(exp.ruta, tToque - 0.4)
    const justoAntes = fotograma(exp.ruta, tToque - 1 / 30)
    const durante = fotograma(exp.ruta, tToque + 0.2)
    const sinCambio = diferencia(antes, justoAntes)
    const conAnillo = diferencia(justoAntes, durante)
    paso('no hay anillo antes del toque', sinCambio.pixeles < 40, `${sinCambio.pixeles} px distintos`)
    const pant = pantallaDelClip(antes)
    const esperado = { x: pant.x + 0.5 * pant.w, y: pant.y + 0.41 * pant.h }
    const error = Math.hypot((conAnillo.x - esperado.x) * 16, (conAnillo.y - esperado.y) * 9) / 16
    paso('el anillo aparece al tocar, donde se tocó (±1,5 % del ancho)', conAnillo.pixeles > 60 && error < 0.015, `${conAnillo.pixeles} px · medido (${conAnillo.x.toFixed(3)}, ${conAnillo.y.toFixed(3)}) · esperado (${esperado.x.toFixed(3)}, ${esperado.y.toFixed(3)})`)
    const despues = diferencia(antes, fotograma(exp.ruta, tToque + 0.75))
    paso('el anillo desaparece al terminar su animación (600 ms)', despues.pixeles < 40, `${despues.pixeles} px distintos a +750 ms`)

    // ───────── otra vez sin cambios: caché por tramo
    const t2 = Date.now()
    const otro = await op('montar', { id: video.id })
    const fin2 = await esperarTrabajo(otro.id, 5 * 60_000)
    const tiempo2 = Date.now() - t2
    paso('montar otra vez sin cambios reutiliza la caché (mucho más rápido)', fin2.estado === 'terminado' && tiempo2 < tiempoMontaje * 0.7, `${tiempoMontaje} ms → ${tiempo2} ms`)

    // ───────── cancelar
    await op('guardarGuion', { id: video.id, guion: { ...guion, titulo: 'Crear una factura (v2)', portada: { ...guion.portada, titulo: 'Otra portada' } } })
    const c = await op('montar', { id: video.id, formato: 'vertical' })
    await hasta(async () => (await op('estado', {})).find((x) => x.id === c.id)?.estado === 'en-curso', 20000, 100)
    await dormir(400)
    await op('cancelar', { trabajoId: c.id })
    const fc = await esperarTrabajo(c.id, 30000)
    paso('cancelar un montaje en curso', fc.estado === 'cancelado', fc.estado)

    // ───────── módulo remoto (lo que ve el celular): exportaciones y descarga
    const exps = await op('exportaciones', { id: video.id })
    paso('exportaciones del video', exps.length >= 2)
    const bajada = await op('descargar', { exportacionId: exp.id })
    paso('descargar (para el celular) devuelve el MP4 con su tope', bajada.datos.bytes === statSync(exp.ruta).size && bajada.tipo === 'video/mp4', `${Math.round(bajada.datos.bytes / 1024)} KB · tope ${Math.round(bajada.limite / 1048576)} MB`)
    const errAbrir = await opError('abrirCarpeta', { ruta: '/etc/passwd' })
    paso('abrirCarpeta no abre rutas que no son exportaciones', /exportaciones/.test(errAbrir), errAbrir)
  }

  // ───────── caché y ajustes
  const cache = await op('cache', {})
  paso('la caché tiene contenido y su carpeta está fuera de ~/.odesk-agent', cache.bytes > 0 && !cache.carpeta.includes('.odesk-agent'), `${Math.round(cache.bytes / 1048576)} MB en ${cache.carpeta.replace(HOME, '~')}`)
  const vacia = await op('vaciarCache', {})
  paso('«Vaciar caché»', vacia.bytes < cache.bytes, `${Math.round(vacia.bytes / 1024)} KB`)
  await ev(`window.dispatchEvent(new CustomEvent('odesk:videos-ir', { detail: { pestana: 'ajustes' } }))`)
  paso('Ajustes muestra exportación, caché, voz y licencias', await hasta(async () => { const t = await texto(); return /Carpeta/.test(t) && /Vaciar caché/.test(t) && /Voz · Kokoro/.test(t) && /Responde/.test(t) && /Azure Speech/.test(t) && /GPL/.test(t) }, 8000))
  await captura('4-ajustes')
  await clic('aside button', 'Acerca de')
  paso('«Acerca de» con el aviso de FFmpeg', await hasta(async () => /FFmpeg 7\.0\.2/.test(await texto()) && /GPL/.test(await texto()), 5000))
  await captura('5-acerca')

  // ───────── borrar
  await op('eliminar', { id: video.id })
  paso('borrar el video quita guion y clips', !existsSync(join(HOME, '.odesk-agent', 'videos', 'videos', `${video.id}.json`)) && !(await op('listar', {})).some((v) => v.id === video.id))
  ws.close()
} catch (err) {
  console.error(err)
  fallos++
} finally {
  await limpiar()
}
console.log(fallos ? `\n${fallos} fallo(s)` : '\nTodo bien')
process.exit(fallos ? 1 : 0)
