/**
 * Prueba de punta a punta del editor de archivos tipo VS Code con Electron real y git real: barra de actividad, pestañas de vista
 * previa, paleta (Ctrl+P, Ctrl+Shift+P, Ctrl+Shift+O, Ctrl+G), marcas de git en el margen, barra de estado, migas de pan, buscar y
 * reemplazar en el proyecto, control de código con diff, dos columnas, vista previa de Markdown e imágenes, menú de pestañas,
 * reabrir cerrada, mover arrastrando y que los atajos del editor ganen a los globales solo dentro de él.
 * API mínima en memoria, HOME temporal; borra todo al terminar.
 *   pnpm build && pnpm e2e:archivos        (E2E_CAPTURA=<png> guarda una captura del editor)
 */
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createServer as servidorTcp } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { borrarCarpeta, cerrarApp } from './comun.mjs'

const APP = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const RAIZ = join(tmpdir(), `odesk-e2e-archivos-${Date.now()}`)
const CDP = 9319
const dormir = (ms) => new Promise((r) => setTimeout(r, ms))
let fallos = 0
const paso = (t, ok, extra = '') => {
  console.log(`${ok ? 'OK   ' : 'FALLO'} ${t}${extra ? ' — ' + extra : ''}`)
  if (!ok) fallos++
}
const hasta = async (cond, ms = 15000) => {
  const fin = Date.now() + ms
  while (Date.now() < fin) {
    if (await cond()) return true
    await dormir(80)
  }
  return false
}
const abierto = (puerto) => new Promise((r) => { const s = servidorTcp().once('error', () => r(true)).listen(puerto, '127.0.0.1', () => s.close(() => r(false))) })

const EMAIL = 'e2e-archivos@desk.local'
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
  if (process.env.DEPURAR_API) console.error('API sin implementar:', req.method, req.url)
  responder(404, { message: 'no implementado' })
})
await new Promise((r) => api.listen(0, '127.0.0.1', r))
const URL_API = `http://127.0.0.1:${api.address().port}`

const home = join(RAIZ, 'home')
mkdirSync(join(home, '.odesk-agent'), { recursive: true })
const entorno = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'ELECTRON_RUN_AS_NODE'))
await hasta(async () => !(await abierto(CDP)), 15000)
const proc = spawn(join(APP, 'node_modules/.bin/electron'), ['.', `--remote-debugging-port=${CDP}`], {
  cwd: APP,
  stdio: process.env.DEPURAR ? 'inherit' : 'ignore',
  env: { ...entorno, HOME: home, SHELL: '/bin/bash', ODESK_API_URL: URL_API, ODESK_PERMITIR_HTTP: '1', ODESK_SIN_CAVEMAN: '1', ODESK_SIN_PLAYWRIGHT: '1' }
})
async function limpiar() {
  api.close()
  await cerrarApp(proc)
  await borrarCarpeta(RAIZ)
}
process.on('SIGINT', () => void limpiar().then(() => process.exit(1)))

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
  await cdp('Emulation.setFocusEmulationEnabled', { enabled: true })
  await dormir(1500)
  const ev = async (expr) => {
    const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
    if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails).slice(0, 500))
    return r.result.result.value
  }
  const tecla = async (key, code, vk, mods = 0) => {
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, modifiers: mods })
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers: mods })
  }
  const foto = async (nombre) => {
    if (!process.env.E2E_CAPTURAS) return
    await dormir(400)
    const { data } = (await cdp('Page.captureScreenshot', { format: 'png' })).result
    writeFileSync(join(process.env.E2E_CAPTURAS, `${nombre}.png`), Buffer.from(data, 'base64'))
  }
  const ALT = 1
  const CTRL = 2
  const MAYUS = 8

  const login = await ev(`window.api.sesion.iniciar({email:${JSON.stringify(EMAIL)},password:'x'})`)
  paso('entra con el API de prueba', login.ok === true, login.mensaje)

  // Proyecto con git: dos archivos con «hola», un README y una imagen.
  const tienda = join(RAIZ, 'tienda')
  mkdirSync(join(tienda, 'src', 'util'), { recursive: true })
  writeFileSync(join(tienda, 'src', 'a.ts'), 'export function saludar() {\n  return hola\n}\n\nexport class Caja {}\n')
  writeFileSync(join(tienda, 'src', 'b.ts'), 'const hola = 2\n')
  writeFileSync(join(tienda, 'src', 'util', 'c.ts'), 'export const C = 3\n')
  writeFileSync(join(tienda, 'README.md'), '# Tienda\n\nTexto con **negrita**.\n')
  writeFileSync(join(tienda, 'logo.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAEElEQVR4nGP4z8AARww4OQD1MQv1NXv7ggAAAABJRU5ErkJggg==', 'base64'))
  const g = (...a) => execFileSync('git', a, { cwd: tienda })
  g('init', '-q', '-b', 'principal')
  g('config', 'user.email', 'e2e@desk.local')
  g('config', 'user.name', 'e2e')
  g('add', '.')
  g('commit', '-qm', 'base')
  const ag = await ev(`window.api.proyectos.agregar({proyectos:[{nombre:'Tienda',ruta:${JSON.stringify(tienda)}}]})`)
  const idTienda = ag.datos.proyectos[0].id
  await ev(`localStorage.setItem('editor:autoguardado','1')`)
  await ev('location.reload()').catch(() => undefined)
  await dormir(500)
  await hasta(async () => /Tienda/.test(await ev('document.body.innerText').catch(() => '')), 15000)

  // Celda del proyecto (con su terminal) y su pestaña «Archivos».
  await ev(`window.dispatchEvent(new CustomEvent('odesk:terminal-ejecutar',{detail:{proyectoId:${JSON.stringify(idTienda)},comando:'true'}}))`)
  await hasta(async () => ev(`Boolean(document.querySelector('button[title^="Archivos del proyecto"]'))`))
  await ev(`document.querySelector('button[title^="Archivos del proyecto"]').click()`)
  const q = (sel) => `document.querySelector(${JSON.stringify(sel)})`
  const texto = (sel) => ev(`${q(sel)}?.textContent ?? ''`)
  const hay = (sel) => ev(`Boolean(${q(sel)})`)
  paso('abre el editor con la barra de actividad (Explorador, Buscar, Git)', await hasta(async () => (await ev(`document.querySelectorAll('.ed .ed-act-boton').length`)) === 4))
  paso('el explorador muestra el árbol', await hasta(async () => /src/.test(await texto('.ed-arbol-lista'))))
  paso('la barra de estado muestra la rama', await hasta(async () => /principal/.test(await texto('.ed-estado'))))

  const fila = (ruta) => `document.querySelector('.ed-fila[title=${JSON.stringify(ruta).replace(/"/g, '\\"')}]')`
  const clic = (ruta) => ev(`${fila(ruta)}.click()`)
  const dobleClic = (ruta) => ev(`${fila(ruta)}.dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`)
  await clic('src')
  await hasta(async () => ev(`Boolean(${fila('src/a.ts')})`))
  const pestanas = () => ev(`[...document.querySelectorAll('.ed-grupo .ed-pestana')].map(p => (p.classList.contains('previa') ? '~' : '') + p.querySelector('.ed-pestana-nombre').textContent)`)
  await clic('src/b.ts')
  paso('un clic abre en vista previa (cursiva)', await hasta(async () => JSON.stringify(await pestanas()) === '["~b.ts"]'), JSON.stringify(await pestanas()))
  await clic('src/a.ts')
  paso('otro clic sustituye la vista previa', await hasta(async () => JSON.stringify(await pestanas()) === '["~a.ts"]'), JSON.stringify(await pestanas()))
  await dobleClic('src/a.ts')
  paso('doble clic la fija', await hasta(async () => JSON.stringify(await pestanas()) === '["a.ts"]'), JSON.stringify(await pestanas()))
  paso('migas de pan con la ruta', await hasta(async () => /src\s*›\s*TS\s*a\.ts|src.*a\.ts/.test(await texto('.ed-migas'))), await texto('.ed-migas'))
  paso('estado: Ln/Col, sangría, fin de línea y lenguaje', await hasta(async () => /Ln 1, Col 1/.test(await texto('.ed-estado')) && /Espacios: 2/.test(await texto('.ed-estado')) && /LF/.test(await texto('.ed-estado')) && /TypeScript/.test(await texto('.ed-estado'))), await texto('.ed-estado'))

  // Editar: marca de git en el margen y guardado automático.
  await ev(`document.querySelector('.ed .cm-content').focus()`)
  await cdp('Input.insertText', { text: '// nuevo\n' })
  paso('marca de línea añadida en el margen de git', await hasta(async () => hay('.cm-git-agregada')))
  paso('se guarda solo', await hasta(async () => readFileSync(join(tienda, 'src', 'a.ts'), 'utf8').startsWith('// nuevo\n'), 6000))

  // Paleta: archivos, comandos, símbolos, línea.
  const paletaAbierta = () => hay('.ed-paleta input')
  const valorPaleta = () => ev(`document.querySelector('.ed-paleta input')?.value ?? null`)
  await tecla('End', 'End', 35)
  await hasta(async () => /Ln 2, Col 10/.test(await texto('.ed-estado')))
  await tecla('p', 'KeyP', 80, CTRL)
  paso('Ctrl+P abre la paleta de archivos', await hasta(paletaAbierta))
  await cdp('Input.insertText', { text: 'c.ts' })
  paso('busca archivos por nombre', await hasta(async () => /c\.ts/.test(await texto('.ed-paleta-lista li.sel'))))
  await tecla('Enter', 'Enter', 13)
  paso('Enter abre el archivo elegido', await hasta(async () => (await pestanas()).includes('c.ts')))
  paso('la posición del cursor es la del archivo mostrado', await hasta(async () => /Ln 1, Col 1/.test(await texto('.ed-estado'))), await texto('.ed-estado'))
  await ev(`document.querySelector('.ed .cm-content').focus()`)
  await tecla('P', 'KeyP', 80, CTRL | MAYUS)
  paso('Ctrl+Shift+P abre los comandos del editor (no el navegador rápido)', await hasta(async () => (await valorPaleta()) === '>') && !(await hay('.nr')))
  await tecla('Escape', 'Escape', 27)
  await hasta(async () => !(await paletaAbierta()))
  // Ir a a.ts y a sus símbolos.
  await tecla('p', 'KeyP', 80, CTRL)
  await hasta(paletaAbierta)
  await cdp('Input.insertText', { text: 'a.ts' })
  await hasta(async () => /a\.ts/.test(await texto('.ed-paleta-lista li.sel')))
  await tecla('Enter', 'Enter', 13)
  await hasta(async () => /a\.ts/.test(await texto('.ed-grupo.foco .ed-pestana.activa')))
  await ev(`document.querySelector('.ed-grupo.foco .cm-content').focus()`)
  await tecla('O', 'KeyO', 79, CTRL | MAYUS)
  paso('Ctrl+Shift+O lista los símbolos (no abre las notas)', await hasta(async () => /saludar/.test(await texto('.ed-paleta-lista')) && /Caja/.test(await texto('.ed-paleta-lista'))) && !(await hay('.notas-modal')))
  await cdp('Input.insertText', { text: 'Caja' })
  await tecla('Enter', 'Enter', 13)
  paso('ir al símbolo mueve el cursor', await hasta(async () => /Ln 6,/.test(await texto('.ed-estado'))), await texto('.ed-estado'))
  await tecla('g', 'KeyG', 71, CTRL)
  await hasta(async () => (await valorPaleta()) === ':')
  await cdp('Input.insertText', { text: '3:2' })
  await tecla('Enter', 'Enter', 13)
  paso('Ctrl+G va a línea y columna', await hasta(async () => /Ln 3, Col 2/.test(await texto('.ed-estado'))), await texto('.ed-estado'))

  // Minimapa (comando) y ajuste de línea (Alt+Z).
  paso('minimapa visible por defecto', await hasta(async () => hay('.ed .cm-minimap-gutter')))
  await foto('minimapa')
  await tecla('P', 'KeyP', 80, CTRL | MAYUS)
  await hasta(paletaAbierta)
  await cdp('Input.insertText', { text: 'minimapa' })
  await hasta(async () => /minimapa/i.test(await texto('.ed-paleta-lista li.sel')))
  await tecla('Enter', 'Enter', 13)
  paso('el comando oculta el minimapa', await hasta(async () => !(await hay('.ed .cm-minimap-gutter'))))
  await ev(`document.querySelector('.ed-grupo.foco .cm-content').focus()`)
  await tecla('z', 'KeyZ', 90, ALT)
  paso('Alt+Z activa el ajuste de línea', await hasta(async () => hay('.ed-grupo.foco .cm-lineWrapping')))

  // Buscar y reemplazar en el proyecto.
  await tecla('F', 'KeyF', 70, CTRL | MAYUS)
  paso('Ctrl+Shift+F abre «Buscar»', await hasta(async () => ev(`document.activeElement?.getAttribute('aria-label') === 'Buscar en el proyecto'`)))
  await ev(`(() => { const i = document.activeElement; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, ''); i.dispatchEvent(new Event('input', { bubbles: true })) })()`)
  await cdp('Input.insertText', { text: 'hola' })
  paso('resultados agrupados por archivo', await hasta(async () => (await ev(`document.querySelectorAll('.ed-buscarp-archivo').length`)) === 2 && /2 resultado/.test(await texto('.ed-buscarp-resumen'))), await texto('.ed-buscarp-resumen'))
  await ev(`document.querySelector('.ed-buscarp-plegar').click()`)
  await hasta(async () => hay('input[aria-label="Reemplazar por"]'))
  await ev(`document.querySelector('input[aria-label="Reemplazar por"]').focus()`)
  await cdp('Input.insertText', { text: 'chao' })
  paso('vista previa del reemplazo', await hasta(async () => /chao/.test(await texto('.ed-buscarp-lista ins'))))
  await foto('buscar')
  await ev(`document.querySelector('button[aria-label="Reemplazar todo"]').click()`)
  await hasta(async () => /Reemplazar en el proyecto/.test(await texto('.confirmar')))
  await ev(`[...document.querySelectorAll('.confirmar button')].find(b => b.textContent.trim() === 'Reemplazar').click()`)
  paso('reemplaza en disco', await hasta(async () => readFileSync(join(tienda, 'src', 'b.ts'), 'utf8') === 'const chao = 2\n' && /return chao/.test(readFileSync(join(tienda, 'src', 'a.ts'), 'utf8'))))
  paso('el archivo abierto se recarga', await hasta(async () => /return chao/.test(await texto('.ed-grupo.foco .cm-content'))))

  // Control de código: lista y diff con HEAD.
  await tecla('G', 'KeyG', 71, CTRL | MAYUS)
  const filasGit = () => ev(`[...document.querySelectorAll('.ed-git-fila')].map(f => f.title)`)
  paso('Ctrl+Shift+G muestra los cambios', await hasta(async () => { const f = await filasGit(); return f.includes('src/a.ts') && f.includes('src/b.ts') }), JSON.stringify(await filasGit()))
  await ev(`[...document.querySelectorAll('.ed-git-fila')].find(f => f.title === 'src/a.ts').click()`)
  paso('diff lado a lado contra HEAD', await hasta(async () => hay('.ed-diff .cm-mergeView')) && /return hola/.test(await texto('.ed-diff .cm-merge-a')) && /return chao/.test(await texto('.ed-diff .cm-merge-b')))
  await foto('diff')

  // Dos columnas, vista previa de Markdown e imagen.
  await ev(`document.querySelector('.ed-act-boton[aria-label^="Explorador"]').click()`)
  await hasta(async () => ev(`Boolean(${fila('README.md')})`))
  await dobleClic('README.md')
  await hasta(async () => /README\.md/.test(await texto('.ed-grupo.foco .ed-pestana.activa')))
  await ev(`document.querySelector('.ed-grupo.foco button[aria-label="Vista previa al lado"]').click()`)
  paso('vista previa de Markdown en otra columna', await hasta(async () => (await ev(`document.querySelectorAll('.ed-grupo').length`)) === 2 && /Tienda/.test(await texto('.ed-previa-md')) && /negrita/.test(await ev(`document.querySelector('.ed-previa-md strong')?.textContent ?? ''`))), await texto('.ed-grupos'))
  await clic('logo.png')
  await foto('columnas')
  paso('vista previa de imagen', await hasta(async () => ev(`(document.querySelector('.ed-previa-img img')?.naturalWidth ?? 0) === 4`)))
  await dobleClic('README.md')
  await dormir(400)
  const readme = () => ev(`[...document.querySelectorAll('.ed-grupo')].map(g => [...g.querySelectorAll('.ed-pestana-nombre')].filter(n => n.textContent === 'README.md').length)`)
  paso('un archivo vive en una sola columna: abrirlo desde la otra enfoca la suya', JSON.stringify(await readme()) === '[1,0]' && (await ev(`[...document.querySelectorAll('.ed-grupo')].findIndex(g => g.classList.contains('foco'))`)) === 0, JSON.stringify(await readme()))

  // Menú de pestaña: cerrar todas; Ctrl+Shift+T reabre (sin crear terminal).
  const terminales = () => ev(`document.querySelectorAll('.terminal').length`)
  const antes = await terminales()
  await ev(`(() => { const p = [...document.querySelectorAll('.ed-grupo')][0].querySelector('.ed-pestana'); const r = p.getBoundingClientRect(); p.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: r.x + 5, clientY: r.y + 5 })) })()`)
  paso('menú de la pestaña', await hasta(async () => /Cerrar las otras/.test(await texto('.ed-menu')) && /Cerrar las de la derecha/.test(await texto('.ed-menu')) && /Cerrar las guardadas/.test(await texto('.ed-menu'))))
  const enPrimera = () => ev(`[...document.querySelectorAll('.ed-grupo')][0].querySelectorAll('.ed-pestana').length`)
  const n1 = await enPrimera()
  await ev(`[...document.querySelectorAll('.ed-menu button')].find(b => b.textContent.startsWith('Cerrar todas')).click()`)
  paso('«Cerrar todas» cierra las de esa columna', await hasta(async () => (await ev(`document.querySelectorAll('.ed-grupo').length`)) === 1), `${n1} pestañas`)
  await ev(`document.querySelector('.ed-grupo .ed-pestanas').focus?.(); document.querySelector('.ed-act-boton').focus()`)
  await tecla('T', 'KeyT', 84, CTRL | MAYUS)
  paso('Ctrl+Shift+T reabre la última cerrada y no abre una terminal', await hasta(async () => (await ev(`document.querySelectorAll('.ed-pestana').length`)) >= 2) && (await terminales()) === antes)

  // Mover arrastrando en el árbol.
  await hasta(async () => ev(`Boolean(${fila('src/util')})`))
  await ev(`(() => {
    const dt = new DataTransfer()
    const desde = ${fila('src/b.ts')}
    const hacia = ${fila('src/util')}.parentElement
    desde.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }))
    hacia.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }))
    hacia.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }))
    desde.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }))
  })()`)
  paso('arrastrar mueve el archivo a la carpeta', await hasta(async () => existsSync(join(tienda, 'src', 'util', 'b.ts')) && !existsSync(join(tienda, 'src', 'b.ts'))))

  // Ctrl+B oculta y muestra la barra lateral.
  await ev(`document.querySelector('.ed-act-boton').focus()`)
  await tecla('b', 'KeyB', 66, CTRL)
  paso('Ctrl+B oculta la barra lateral', await hasta(async () => hay('.ed-arbol.oculto')))
  await tecla('b', 'KeyB', 66, CTRL)
  paso('Ctrl+B la vuelve a mostrar', await hasta(async () => !(await hay('.ed-arbol.oculto'))))

  // Panel estrecho: la barra lateral es un cajón que se cierra al abrir un archivo.
  await ev(`document.querySelector('.ed').parentElement.style.maxWidth = '470px'`)
  paso('en un panel estrecho el cajón empieza cerrado', await hasta(async () => hay('.ed.estrecho .ed-arbol.oculto')))
  await ev(`document.querySelector('.ed-act-boton[aria-label^="Explorador"]').click()`)
  paso('el icono del explorador abre el cajón', await hasta(async () => hay('.ed.estrecho .ed-arbol.abierto')))
  await hasta(async () => ev(`Boolean(${fila('logo.png')})`))
  await clic('logo.png')
  paso('abrir un archivo cierra el cajón', await hasta(async () => hay('.ed.estrecho .ed-arbol.oculto')))
  await foto('estrecho')
  await ev(`document.querySelector('.ed').parentElement.style.maxWidth = ''`)
  paso('al volver a ser ancho reaparece la barra lateral', await hasta(async () => hay('.ed:not(.estrecho) .ed-arbol.abierto')))

  // Fuera del editor, los atajos globales siguen igual.
  await ev(`document.activeElement?.blur(); document.body.focus()`)
  await tecla('P', 'KeyP', 80, CTRL | MAYUS)
  paso('fuera del editor Ctrl+Shift+P sigue siendo el navegador rápido', await hasta(async () => hay('.nr')))
  await tecla('Escape', 'Escape', 27)

  if (process.env.E2E_CAPTURA) {
    await ev(`document.querySelector('.ed .cm-content').focus()`)
    await dormir(300)
    const { data } = (await cdp('Page.captureScreenshot', { format: 'png' })).result
    writeFileSync(process.env.E2E_CAPTURA, Buffer.from(data, 'base64'))
    console.log(`captura: ${process.env.E2E_CAPTURA}`)
  }
} catch (err) {
  paso('sin errores inesperados', false, String(err?.stack ?? err))
} finally {
  await limpiar()
}
console.log(fallos ? `\n${fallos} fallo(s)` : '\nTodo bien')
process.exit(fallos ? 1 : 0)
