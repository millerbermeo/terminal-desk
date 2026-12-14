/**
 * E2E a fondo de «Controlar otro PC»: dos Odesk de escritorio reales vinculados y, desde la pantalla de uno, TODAS las herramientas del
 * otro (se comprueba el efecto en el PC controlado, no solo lo que se ve), más los casos feos: códigos malos, contraseña equivocada y
 * bloqueo, caída del servidor, cierre del otro PC, página caída, control en los dos sentidos y cambio de sesión.
 * Uso: `pnpm build && pnpm e2e:control-pc-herramientas` (mismas variables que `control-pc.mjs`; `SOLO=git,tareas` limita los bloques).
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { enlaceControlWeb } from '../../src/shared/remoto.ts'
import { abrirControl, abrirOdesk, activarControl, API, APP, arrancarApi, CLAVE_PC, cortarApi, crearCuenta, dormir, entrar, hasta, irA, listo, paso, probar, RAIZ } from './dos-odesk.mjs'

const SOLO = process.env.SOLO?.split(',')
const bloque = async (nombre, fn) => {
  if (SOLO && !SOLO.includes(nombre)) return
  console.log(`\n── ${nombre}`)
  try {
    await fn()
  } catch (e) {
    paso(`bloque «${nombre}» completo`, false, e?.stack ?? e)
  }
}

await probar(async () => {
  const cuenta = await crearCuenta()
  let casa = await abrirOdesk('casa')
  let oficina = await abrirOdesk('oficina', ['--use-fake-device-for-media-stream'])
  paso('los dos PCs entran con la misma cuenta', cuenta.ok && (await entrar(casa, cuenta)) && (await entrar(oficina, cuenta)))

  // ───────── Proyecto de verdad en casa: repo git con un remoto (carpeta local)
  const carpeta = join(RAIZ, 'tienda')
  const origen = join(RAIZ, 'tienda-remoto.git')
  mkdirSync(carpeta, { recursive: true })
  const git = (...args) => execFileSync('git', ['-c', 'user.name=e2e', '-c', 'user.email=e2e@desk.local', ...args], { cwd: carpeta, encoding: 'utf8' })
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origen])
  writeFileSync(join(carpeta, 'README.md'), '# Tienda\n')
  git('init', '-q', '-b', 'main')
  git('config', 'user.name', 'Persona e2e')
  git('config', 'user.email', 'e2e@desk.local')
  git('add', '.')
  git('commit', '-q', '-m', 'inicio')
  git('remote', 'add', 'origin', origen)
  git('push', '-q', '-u', 'origin', 'main')
  const enCasa = (expr) => casa.ventana.ev(expr)
  const ag = await enCasa(`window.api.proyectos.agregar({proyectos:[{nombre:'Tienda',ruta:${JSON.stringify(carpeta)}}]})`)
  const P = ag.datos?.proyectos?.find((p) => p.nombre === 'Tienda')?.id
  const eCasa = await activarControl(casa)
  paso('casa tiene un proyecto con git y el control activado', Boolean(P && eCasa))
  const C = eCasa.equipoId

  if (await hasta(() => oficina.ventana.hay('.modal-fondo'), 6000)) await oficina.ventana.pulsarTexto('Cancelar', true)
  let web = await abrirControl(oficina)
  const ir = async (ruta) => {
    await web.ev(`void (location.href = ${JSON.stringify(`${API}/control${ruta}`)})`)
    await hasta(() => web.ev(`document.readyState === 'complete' && location.href.endsWith(${JSON.stringify(ruta)}) && document.body.innerText.trim().length > 5`), 15000)
  }
  const irEquipo = (ruta) => ir(`/equipo/${C}/${ruta}`)
  const clave = async (texto = CLAVE_PC, ms = 4000) => {
    if (!(await hasta(() => web.hay('modal-contrasena'), ms))) return false
    await web.escribir('modal-contrasena', texto)
    await web.pulsar('modal-aceptar')
    return true
  }
  const modalTexto = async (texto) => (await web.escribir('modal-texto', texto)) && web.pulsar('modal-aceptar')
  const ver = async () => (await web.texto()).slice(-600)
  const vincular = async (texto) => {
    await ir('/vincular')
    await web.escribir('codigo-vinculacion', texto)
    await web.pulsar('vincular')
  }

  // ───────── Vinculación: todos los caminos
  console.log('\n── vinculación')
  await vincular('esto no es un código')
  paso('un texto cualquiera se rechaza con un mensaje claro', Boolean(await web.esperarTexto('no es un código de vinculación', 8000)), await ver())
  const viejo = (await casa.remoto('nuevoQr')).qr.texto
  await casa.remoto('cancelarQr')
  await vincular(viejo)
  paso('un código cancelado se rechaza («caducó»)', Boolean(await web.esperarTexto('caducó', 10000)), await ver())
  const anterior = (await casa.remoto('nuevoQr')).qr.texto
  const vigente = (await casa.remoto('nuevoQr')).qr.texto
  await vincular(anterior)
  paso('un código sustituido por otro más nuevo se rechaza', Boolean(await web.esperarTexto('ya no es el vigente', 10000)), await ver())
  await vincular(enlaceControlWeb(vigente))
  paso('vale pegar el enlace entero en vez del código', Boolean(await hasta(() => web.ev(`location.pathname.includes('/equipo/${C}')`), 20000)), await ver())
  await vincular(vigente)
  paso('el mismo código no sirve dos veces', Boolean(await web.esperarTexto('caducó', 10000)), await ver())
  const otroVez = (await casa.remoto('nuevoQr')).qr.texto
  await vincular(otroVez)
  await hasta(() => web.ev(`location.pathname.includes('/equipo/${C}')`), 20000)
  paso('volver a vincular el mismo PC no lo duplica', (await casa.remoto('estado')).vinculos.length === 1, JSON.stringify((await casa.remoto('estado')).vinculos))

  await bloque('asistente', async () => {
    await irEquipo(`conversacion?proyectoId=${P}`)
    const enviar = async (t) => (await web.escribir('chat-entrada', t)) && web.pulsar('chat-enviar')
    await hasta(() => web.hay('chat-entrada'), 20000)
    await web.ev(`void (() => { globalThis.__tapado = 0; globalThis.__vigia = setInterval(() => { if (document.querySelector('[data-testid="chat-cargando"]')) globalThis.__tapado++ }, 30) })()`)
    await enviar('hola desde la oficina')
    paso('responde en vivo', Boolean(await web.esperarTexto('Recibido desde el otro Odesk.', 30000)), await ver())
    await dormir(1500)
    const tapado = await web.ev('clearInterval(globalThis.__vigia), globalThis.__tapado')
    paso('el chat recién empezado no se tapa con «Cargando conversación…»', tapado === 0, `visible en ${tapado} muestras de 30 ms`)
    // El modo por defecto es «Autónomo» (no pregunta): se pasa a «Preguntar» desde los ajustes del chat.
    await web.pulsarTexto('· Autónomo')
    await web.pulsarTexto('Autonomía:')
    await web.pulsarTexto('Pide permiso antes de editar')
    paso('cambia el modo a «Preguntar»', Boolean(await web.esperarTexto('· Preguntar', 8000)), await ver())
    await enviar('PIDE-PERMISO')
    paso('una acción peligrosa pide aprobación', Boolean(await hasta(() => web.hay('aprobacion-rechazar'), 20000)), await ver())
    await web.captura('h-aprobacion')
    await web.pulsar('aprobacion-rechazar')
    paso('rechazarla llega al PC', Boolean(await web.esperarTexto('PERMISO-DENEGADO')), await ver())
    await enviar('PIDE-SUDO')
    await hasta(() => web.hay('aprobacion-password'), 20000)
    await web.escribir('aprobacion-password', 'mala')
    await web.pulsar('aprobacion-aprobar')
    paso('contraseña equivocada: no aprueba y lo dice', Boolean(await web.esperarTexto('Contraseña incorrecta')), await ver())
    await web.escribir('aprobacion-password', CLAVE_PC)
    await web.pulsar('aprobacion-aprobar')
    paso('contraseña buena: aprueba', Boolean(await web.esperarTexto('SUDO-APROBADO', 30000)), await ver())
    await enviar('TRABAJA-MUCHO')
    await web.esperarTexto('trabajando 3', 20000)
    await web.pulsar('chat-detener')
    await dormir(1500)
    const n1 = /trabajando (\d+)\.[^]*$/.exec((await web.texto()).split('trabajando').slice(-2).join('trabajando'))?.[1]
    await dormir(1500)
    const n2 = /trabajando (\d+)\.[^]*$/.exec((await web.texto()).split('trabajando').slice(-2).join('trabajando'))?.[1]
    paso('«Detener» para la ejecución en el PC', n1 === n2 && !(await web.hay('chat-detener')) && (await enCasa(`window.api.remoto.operar('estado', {}).then(() => true)`)), `${n1} → ${n2} ${await ver()}`)
    // Adjuntar: selector de archivos del webview
    const adjunto = join(RAIZ, 'nota-oficina.txt')
    writeFileSync(adjunto, 'CONTENIDO-ADJUNTO: hola\n')
    await web.cdp('Page.setInterceptFileChooserDialog', { enabled: true })
    const selector = new Promise((r) => web.alEvento('Page.fileChooserOpened', r))
    await web.pulsar('chat-adjuntar')
    await web.pulsarTexto('Archivo (PDF, texto')
    const abierto = await Promise.race([selector, dormir(10000).then(() => undefined)])
    if (abierto) await web.cdp('DOM.setFileInputFiles', { files: [adjunto], backendNodeId: abierto.backendNodeId })
    await web.esperarTexto('nota-oficina.txt')
    await dormir(1500)
    await enviar('mira el adjunto')
    paso('adjuntar un archivo de este PC', Boolean(abierto) && Boolean(await web.esperarTexto('ADJUNTO-RECIBIDO', 30000)), await ver())
    // Dictado
    await web.pulsar('chat-dictar')
    const grabando = await hasta(() => web.hay('dictado-grabando'), 10000)
    await dormir(2500)
    await web.pulsar('dictado-terminar')
    const dictado = await hasta(async () => /dictado de prueba con/.test(await web.valor('chat-entrada')), 40000)
    paso('dictar con el micrófono de este PC', Boolean(grabando && dictado), `grabando=${grabando} valor=${await web.valor('chat-entrada')} ${web.consola.slice(-4).join(' | ')}`)
    // Copiar al portapapeles de este PC
    await oficina.main.ev(`require('electron').clipboard.writeText('nada')`)
    await oficina.main.ev(`require('electron').BrowserWindow.getAllWindows()[0].focus()`)
    await web.pulsarTexto('Copiar', true)
    const portapapeles = await hasta(async () => { const t = await oficina.main.ev(`require('electron').clipboard.readText()`); return t !== 'nada' && t }, 5000)
    paso('«Copiar» deja el texto en el portapapeles de este PC', Boolean(portapapeles), `${portapapeles} ${web.consola.slice(-3).join(' | ')}`)
    paso('la conversación queda guardada en casa', (await enCasa(`document.title.length > 0`)) && existsSync(join(casa.home, '.odesk-agent')) && Boolean(await hasta(async () => { await irEquipo('asistente'); await dormir(800); return (await web.texto()).includes('Título e2e') }, 20000, 1000)), await ver())
  })

  await bloque('terminales', async () => {
    await irEquipo('terminales')
    await web.pulsar('terminal-nueva', 20000)
    await web.pulsarTexto('Terminal (shell)')
    await hasta(() => web.hay('terminal-entrada'), 20000)
    const salida = () => web.ev(`[...document.querySelectorAll('[data-testid="terminal-salida"]')].at(-1)?.innerText ?? ''`)
    const teclear = async (t) => { await web.escribir('terminal-entrada', t); await web.pulsar('terminal-enviar') }
    await teclear('unset HISTFILE; echo hola-$((40+2)); pwd')
    paso('escribir en una terminal pide la contraseña', await clave('mala', 8000))
    paso('con la mala no ejecuta nada', Boolean(await web.esperarTexto('incorrecta', 8000)) && !(await salida()).includes('hola-42'), await ver())
    if (!(await clave(CLAVE_PC, 3000))) { await teclear('unset HISTFILE; echo hola-$((40+2)); pwd'); await clave() }
    paso('con la buena ejecuta en casa, en la carpeta del proyecto', Boolean(await hasta(async () => { const s = await salida(); return s.includes('hola-42') && s.includes('/tienda') }, 20000)), (await salida()).slice(-300))
    await teclear('sleep 300')
    await dormir(1200)
    await web.pulsar('[data-testid="tecla-ctrl+c"]')
    await dormir(800)
    await teclear('echo sigue-$((1+1))')
    paso('Ctrl+C corta el programa y la terminal sigue viva, sin pedir otra vez la contraseña', Boolean(await hasta(async () => (await salida()).includes('sigue-2'), 15000)), (await salida()).slice(-300))
    await web.captura('h-terminal')
    const enVentana = await hasta(() => enCasa(`document.body.innerText.includes('Terminal') `), 5000)
    paso('la terminal existe también en la ventana de casa', Boolean(enVentana))
  })

  await bloque('archivos', async () => {
    await irEquipo(`archivos?proyecto=${P}`)
    await clave(CLAVE_PC, 3000)
    paso('lista la carpeta', Boolean(await hasta(() => web.hay('[data-testid="entrada-README.md"]'), 20000)), await ver())
    await web.pulsar('[data-testid="entrada-README.md"]')
    await web.pulsar('archivo-editar', 20000)
    await web.escribir('archivo-editor', '# Tienda\n\nEditado desde la oficina: ñandú ✓\n')
    await web.pulsar('archivo-guardar')
    await clave(CLAVE_PC, 3000)
    paso('edita y guarda (acentos y símbolos intactos)', Boolean(await hasta(() => readFileSync(join(carpeta, 'README.md'), 'utf8').includes('Editado desde la oficina: ñandú ✓'))), readFileSync(join(carpeta, 'README.md'), 'utf8'))
    await irEquipo(`archivos?proyecto=${P}`)
    await web.pulsar('archivo-nuevo', 15000)
    await web.captura('h-archivo-nuevo')
    if (!(await hasta(() => web.hay('modal-texto'), 1500))) await web.pulsarTexto('Archivo nuevo', false, 2000) || (await web.pulsarTexto('Nuevo archivo', false, 2000))
    await modalTexto('nuevo-desde-oficina.txt')
    await clave(CLAVE_PC, 2500)
    paso('crea un archivo nuevo', Boolean(await hasta(() => existsSync(join(carpeta, 'nuevo-desde-oficina.txt')), 10000)), await ver())
  })

  await bloque('git', async () => {
    await irEquipo(`versiones?proyecto=${P}`)
    writeFileSync(join(carpeta, 'cambio.txt'), 'cambio\n')
    paso('muestra los cambios', Boolean(await hasta(() => web.hay('[data-testid="git-archivo-cambio.txt"]'), 25000)), await ver())
    await web.pulsarTexto('Preparar todo')
    await web.esperarTexto('PREPARADOS', 15000)
    await web.escribir('git-mensaje', 'commit desde la oficina')
    await web.pulsar('git-commit')
    await clave(CLAVE_PC, 3000)
    paso('hace commit en casa', Boolean(await hasta(() => git('log', '-1', '--format=%s').trim() === 'commit desde la oficina', 20000)), `${git('log', '-1', '--format=%s')} ${await ver()}`)
    await web.pulsar('git-enviar', 15000)
    await clave(CLAVE_PC, 6000)
    paso('hace push al remoto', Boolean(await hasta(() => execFileSync('git', ['--git-dir', origen, 'log', '-1', '--format=%s', 'main'], { encoding: 'utf8' }).trim() === 'commit desde la oficina', 20000)), await ver())
    // Otro equipo sube algo: traerlo
    const otro = join(RAIZ, 'otro-clon')
    execFileSync('git', ['clone', '-q', origen, otro])
    writeFileSync(join(otro, 'de-otro.txt'), 'x\n')
    for (const a of [['add', '.'], ['commit', '-q', '-m', 'de otro equipo'], ['push', '-q']]) execFileSync('git', ['-c', 'user.name=o', '-c', 'user.email=o@o.o', ...a], { cwd: otro })
    await web.pulsar('git-obtener')
    await clave(CLAVE_PC, 3000)
    await dormir(1500)
    await web.pulsar('git-traer')
    await clave(CLAVE_PC, 6000)
    paso('obtiene y trae lo del remoto', Boolean(await hasta(() => existsSync(join(carpeta, 'de-otro.txt')), 20000)), await ver())
    await web.pulsarTexto('Ramas', false, 4000)
    await web.pulsar('git-rama-nueva')
    await modalTexto('rama-oficina')
    await clave(CLAVE_PC, 3000)
    paso('crea una rama', Boolean(await hasta(() => git('branch', '--list', 'rama-oficina').includes('rama-oficina'), 10000)), `${git('branch')} ${await ver()}`)
    await web.captura('h-git')
    git('checkout', '-q', 'main')
  })

  await bloque('tareas', async () => {
    const tareas = () => enCasa(`window.api.tareas.operar('listar', { proyectoId: ${JSON.stringify(P)} })`)
    await irEquipo('tareas')
    await web.pulsar('tarea-nueva', 20000)
    await web.escribir('tarea-titulo', 'Tarea desde la oficina')
    await web.pulsarTexto('Tienda', true)
    await web.pulsar('tarea-crear')
    const creada = await hasta(async () => { const r = await enCasa(`window.api.tareas.operar('listar', {})`); return (Array.isArray(r) ? r : r.tareas ?? r.valor)?.find((t) => t.titulo === 'Tarea desde la oficina') }, 15000)
    paso('crea una tarea y casa la tiene', Boolean(creada), `${await ver()} ${JSON.stringify(await tareas().catch((e) => e.message)).slice(0, 200)}`)
    if (!creada) return
    await hasta(() => web.hay(`[data-testid="tarea-${creada.numero}"]`), 8000)
    await web.pulsar(`[data-testid="tarea-${creada.numero}"]`)
    await web.esperarTexto('Descripción', 10000)
    await web.pulsarTexto('Alta', true)
    const alta = await hasta(async () => { const r = await enCasa(`window.api.tareas.operar('listar', {})`); return (Array.isArray(r) ? r : r.tareas ?? r.valor).find((t) => t.id === creada.id)?.prioridad === 'alta' }, 10000)
    paso('cambia su prioridad', Boolean(alta), await ver())
    await web.captura('h-tarea')
  })

  await bloque('servicios', async () => {
    await irEquipo('servicios')
    await web.pulsar('servicio-nuevo', 20000)
    const puerto = 41000 + Math.floor(Math.random() * 5000)
    await web.escribir('form-nombre', 'web')
    await web.escribir('form-comando', `node -e "require('http').createServer((q,r)=>r.end('SERVICIO-VIVO')).listen(${puerto},()=>console.log('escuchando'))"`)
    await web.escribir('Puerto (opcional)', String(puerto))
    await web.pulsar('form-guardar')
    await clave(CLAVE_PC, 4000)
    paso('guarda un comando de arranque', Boolean(await hasta(async () => /1\. web/.test(await web.texto()), 10000)), await ver())
    await web.pulsar('servicios-todos')
    await clave(CLAVE_PC, 3000)
    const vivo = async () => (await (await fetch(`http://127.0.0.1:${puerto}`)).text()) === 'SERVICIO-VIVO'
    paso('lo arranca de verdad en casa', Boolean(await hasta(vivo, 25000)), await ver())
    await web.esperarTexto('1 de 1 en marcha', 15000)
    await web.captura('h-servicios')
    await web.pulsar('servicios-todos')
    await web.pulsar('modal-aceptar', 1500)
    await clave(CLAVE_PC, 5000)
    paso('lo detiene', Boolean(await hasta(() => vivo().then((v) => !v, () => true), 15000)), await ver())
  })

  await bloque('api', async () => {
    const srv = createServer((q, r) => { let b = ''; q.on('data', (d) => (b += d)); q.on('end', () => { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify({ recibido: q.method, ruta: q.url })) }) })
    await new Promise((r) => srv.listen(0, '127.0.0.1', r))
    const url = `http://127.0.0.1:${srv.address().port}/hola?x=1`
    await irEquipo('api')
    await clave(CLAVE_PC, 3000)
    await web.pulsar('api-nueva', 15000)
    await web.escribir('api-url', url)
    await web.pulsar('api-enviar')
    await clave(CLAVE_PC, 4000)
    paso('cliente API: la petición sale de casa y muestra la respuesta', Boolean(await hasta(async () => /"recibido":\s*"GET"/.test(await web.texto()), 20000)), await ver())
    await web.captura('h-api')
    srv.close()
  })

  await bloque('navegador', async () => {
    const srv = createServer((_q, r) => { r.setHeader('content-type', 'text/html'); r.end('<title>Pagina-e2e</title><h1>Hola</h1><button>Boton-remoto</button>') })
    await new Promise((r) => srv.listen(0, '127.0.0.1', r))
    await irEquipo('navegador')
    await clave(CLAVE_PC, 3000)
    await web.escribir('nav-url', `http://127.0.0.1:${srv.address().port}/`)
    await web.pulsar('nav-abrir')
    await clave(CLAVE_PC, 5000)
    paso('navegador: abre la página en casa y lee sus elementos', Boolean(await web.esperarTexto('Boton-remoto', 30000)), await ver())
    await web.captura('h-navegador')
    await casa.main.ev(`require('electron').BrowserWindow.getAllWindows().filter((w) => w.webContents.getURL().includes('navegador=')).forEach((w) => w.close())`)
    srv.close()
  })

  await bloque('ia', async () => {
    await irEquipo('memoria')
    await web.pulsarTexto('Nueva nota', true, 15000)
    await web.escribir('Título', 'Regla e2e')
    await web.escribir('Contenido', 'usa pnpm siempre')
    await web.pulsarTexto('Guardar', true)
    paso('memoria: guarda una nota', Boolean(await hasta(async () => !(await web.hay('[aria-label="Cerrar"]')) && (await web.texto()).includes('Regla e2e'), 10000)), await ver())
    await irEquipo('comandos')
    await clave(CLAVE_PC, 3000)
    await web.pulsarTexto('Nuevo comando', true, 15000)
    await web.captura('h-comando')
    await web.escribir('Nombre', 'saludar')
    await web.escribir('Descripción', 'Saluda')
    await web.escribir('Instrucciones', 'Di hola') || (await web.escribir('Prompt', 'Di hola')) || (await web.escribir('Plantilla', 'Di hola'))
    await web.pulsarTexto('Guardar', true)
    await clave(CLAVE_PC, 3000)
    paso('comandos «/»: crea uno', Boolean(await web.esperarTexto('/saludar', 10000)), await ver())
    await irEquipo('permisos')
    await clave(CLAVE_PC, 3000)
    await web.pulsarTexto('Nueva regla', true, 15000)
    await web.escribir('Patrón', 'pnpm test')
    await web.pulsarTexto('Guardar', true)
    await clave(CLAVE_PC, 3000)
    paso('permisos: añade una regla', Boolean(await hasta(async () => (await web.texto()).includes('pnpm test'), 10000)), await ver())
    await irEquipo('credenciales')
    await clave(CLAVE_PC, 3000)
    await web.pulsarTexto('Nueva', false, 15000)
    await web.escribir('admin, cliente de prueba…', 'admin de prueba')
    await web.escribir('valor', 'secreto-e2e')
    await web.captura('h-credenciales')
    await web.pulsarTexto('Guardar', true)
    await clave(CLAVE_PC, 3000)
    paso('credenciales de prueba: guarda una', Boolean(await hasta(async () => (await web.texto()).includes('admin de prueba'), 10000)), await ver())
    await irEquipo('herramientas')
    await web.escribir('buscar-herramienta', 'odesk_proyectos')
    await web.pulsar('[data-testid="herramienta-odesk_proyectos"]')
    await web.pulsar('herramienta-ejecutar', 10000)
    paso('«Todas las herramientas»: ejecuta una y muestra el resultado', Boolean(await hasta(async () => (await web.ev(`document.querySelector('[data-testid="herramienta-resultado"]')?.innerText ?? ''`)).includes('Tienda'), 15000)), await ver())
  })

  await bloque('proyectos', async () => {
    const nueva = join(RAIZ, 'blog')
    mkdirSync(nueva)
    const lista = async () => (await enCasa(`window.api.proyectos.listar()`))
    await irEquipo('proyectos')
    await web.pulsar('nuevo-grupo', 15000)
    await modalTexto('Clientes')
    paso('crea un grupo', Boolean(await hasta(async () => (await lista()).grupos.some((g) => g.nombre === 'Clientes'), 10000)), await ver())
    await web.pulsar('agregar-proyecto')
    await web.escribir('agregar-ruta', nueva)
    await web.pulsar('agregar-confirmar', 10000)
    await clave(CLAVE_PC, 3000)
    paso('agrega una carpeta de casa como proyecto', Boolean(await hasta(async () => (await lista()).proyectos.some((p) => p.ruta === nueva), 15000)), `${await ver()} ${JSON.stringify((await lista()).proyectos.map((p) => p.ruta))}`)
    await web.captura('h-proyectos')
  })

  await bloque('notas', async () => {
    await ir('/notas')
    await web.pulsar('nota-nueva', 15000)
    await web.escribir('nota-titulo', 'Nota desde la oficina')
    await web.escribir('nota-contenido', 'contenido ñ')
    await web.pulsar('nota-guardar', 4000)
    const n = await hasta(async () => JSON.stringify(await enCasa(`window.api.notas.operar('listar', {})`)).includes('Nota desde la oficina'), 15000)
    paso('las notas llegan a casa', Boolean(n), await ver())
  })

  await bloque('codigo', async () => {
    await irEquipo('remoto')
    await web.pulsarTexto('4 h', true, 15000)
    await dormir(500)
    await web.captura('h-vigencia')
    await web.pulsarTexto('Mostrar código', true)
    await clave(CLAVE_PC, 4000)
    const min = await hasta(async () => { const q = (await casa.remoto('estado')).qr; return q && (q.expira - Date.now()) / 60_000 }, 10000)
    paso('generar desde aquí un código para otro dispositivo, con la duración elegida', min > 238 && min <= 240, `${min} ${await ver()}`)
    await casa.remoto('cancelarQr')
  })

  await bloque('descargas', async () => {
    const clip = join(RAIZ, 'clip.mp4')
    execFileSync(join(APP, 'node_modules', 'ffmpeg-static', 'ffmpeg'), ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=540x960:rate=30:duration=2', '-pix_fmt', 'yuv420p', clip])
    const montado = await enCasa(`(async () => {
      const v = await window.api.videos.operar('crear', { proyectoId: ${JSON.stringify(P)}, titulo: 'Video para la oficina' })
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
    const DESCARGAS = join(RAIZ, 'descargas')
    mkdirSync(DESCARGAS, { recursive: true })
    // Electron pregunta dónde guardar con el diálogo del sistema: aquí se responde por la persona.
    await oficina.main.ev(`void require('electron').session.fromPartition('persist:control-pc').on('will-download', (_e, i) => { globalThis.__descarga = i.getFilename(); i.setSavePath(${JSON.stringify(DESCARGAS + '/')} + i.getFilename()); i.once('done', (_x, estado) => { globalThis.__descarga = estado + ' ' + i.getSavePath() + ' ' + i.getReceivedBytes() + '/' + i.getTotalBytes() + ' ' + i.getURL() }) })`)
    await irEquipo('videos')
    await web.esperarTexto('Video para la oficina')
    await web.pulsarTexto('Video para la oficina')
    await web.pulsarTexto('Bajar la última')
    await clave(CLAVE_PC, 3000)
    const bajado = await hasta(() => { const f = readdirSync(DESCARGAS).find((x) => x.endsWith('.mp4')); return f && readFileSync(join(DESCARGAS, f)).subarray(4, 8).toString() === 'ftyp' && f }, 60000)
    paso('baja un video de casa al disco de este PC', montado === 'terminado' && Boolean(bajado), `${montado} carpeta=[${readdirSync(DESCARGAS)}] evento=${await oficina.main.ev('String(globalThis.__descarga)')} ${web.consola.slice(-4).join(' | ')} ${await ver()}`)
  })

  await bloque('pantallas', async () => {
    const PANTALLAS = ['', 'proyectos', 'asistente', 'mas', 'chat', `proyecto/${P}`, 'servicios', 'terminales', 'tareas', `versiones?proyecto=${P}`, `archivos?proyecto=${P}`, 'api', 'navegador', 'herramientas', 'memoria', 'programadas', 'comandos', 'permisos', 'credenciales', 'ramas', 'trazas', 'evals', 'consumo', 'github', 'remoto', 'agentes', 'proveedores', 'configurar', 'compilaciones', 'videos', 'contactos', 'mensajes']
    const malas = []
    for (const ruta of PANTALLAS) {
      const antes = web.consola.length
      await irEquipo(ruta)
      await dormir(2000)
      const t = await web.texto()
      const exc = web.consola.slice(antes).filter((l) => l.startsWith('EXCEPCIÓN') || /Content Security Policy|Refused to/.test(l))
      const error = /(Something went wrong|Unmatched Route|doesn't exist|not (available|supported) on web|No se pudo[^\n]{0,120}|Error[^\n]{0,120}|[Ee]ste celular[^\n]{0,60})/.exec(t)
      if (exc.length || error || t.trim().length < 20) malas.push(`${ruta || '(inicio)'}: ${error?.[1] ?? ''} ${exc.join(' | ').slice(0, 200)}`)
    }
    paso(`las ${PANTALLAS.length} pantallas abren sin errores ni avisos`, !malas.length, malas.join(' ## '))
    for (const r of ['/guia', '/atajos', '/cuenta', '/']) { await ir(r); await dormir(800); paso(`pantalla ${r}`, (await web.texto()).trim().length > 40, await ver()) }
  })

  await bloque('ventana', async () => {
    // Enlaces externos: al navegador del sistema, nunca dentro.
    await oficina.main.ev(`void (() => { const { shell } = require('electron'); globalThis.__abiertos = []; shell.openExternal = async (u) => void globalThis.__abiertos.push(u) })()`)
    await web.ev(`void window.open('https://example.com/ayuda', '_blank')`)
    await dormir(600)
    const externos = await oficina.main.ev(`JSON.stringify(globalThis.__abiertos)`)
    const ventanas = await oficina.main.ev(`require('electron').BrowserWindow.getAllWindows().length`)
    paso('un enlace externo va al navegador del sistema y no abre ventanas', externos === '["https://example.com/ayuda"]' && ventanas === 1, `${externos} ventanas=${ventanas}`)
    // Teclado real: zoom dentro de la pantalla de control
    const guest = `require('electron').webContents.getAllWebContents().find((w) => w.getType() === 'webview')`
    const nivel = () => oficina.main.ev(`JSON.stringify([require('electron').BrowserWindow.getAllWindows()[0].webContents.getZoomLevel(), ${guest}.getZoomLevel()])`)
    const z0 = await nivel()
    await oficina.main.ev(`void (${guest}.sendInputEvent({ type: 'keyDown', keyCode: '-', modifiers: ['control'] }), ${guest}.sendInputEvent({ type: 'keyUp', keyCode: '-', modifiers: ['control'] }))`)
    await dormir(600)
    const z1 = JSON.parse(await nivel())
    paso('Ctrl − dentro cambia el zoom de toda la ventana por igual', z1[0] < JSON.parse(z0)[0] && z1[0] === z1[1], `${z0} → ${JSON.stringify(z1)}`)
    await oficina.main.ev(`void (${guest}.sendInputEvent({ type: 'keyDown', keyCode: '0', modifiers: ['control'] }), ${guest}.sendInputEvent({ type: 'keyUp', keyCode: '0', modifiers: ['control'] }))`)
    await dormir(400)
    // Ventana pequeña
    const tam = await oficina.main.ev(`JSON.stringify(require('electron').BrowserWindow.getAllWindows()[0].getSize())`)
    if (await oficina.ventana.hay('.modal-fondo')) await oficina.ventana.pulsarTexto('Cancelar', true)
    await oficina.main.ev(`void require('electron').BrowserWindow.getAllWindows()[0].setSize(720, 560)`)
    await irEquipo('')
    await dormir(1200)
    const desborde = await web.ev(`document.documentElement.scrollWidth - window.innerWidth`)
    await oficina.ventana.captura('h-pequena')
    paso('en una ventana pequeña no se desborda', desborde <= 1 && (await web.ev('window.innerWidth')) > 300, `desborde ${desborde}, ancho ${await web.ev('window.innerWidth')}`)
    await oficina.main.ev(`void require('electron').BrowserWindow.getAllWindows()[0].setSize(...${tam})`)
  })

  await bloque('bidireccional', async () => {
    const eOfi = await activarControl(oficina)
    const codigo = (await oficina.remoto('nuevoQr')).qr.texto
    if (await casa.ventana.hay('.modal-fondo')) await casa.ventana.pulsarTexto('Cancelar', true)
    const web2 = await abrirControl(casa)
    await web2.pulsar('ir-vincular', 20000)
    await web2.escribir('codigo-vinculacion', codigo)
    await web2.pulsar('vincular')
    const ok = await hasta(() => web2.ev(`location.pathname.includes('/equipo/${eOfi.equipoId}')`), 20000)
    paso('a la vez, casa controla la oficina', Boolean(ok), await web2.texto())
    await irEquipo('')
    paso('y la oficina sigue controlando casa', Boolean(await hasta(async () => (await web.texto()).includes('Odesk Code abierto') && !(await web.texto()).includes('no está vinculado'), 15000)), await ver())
    web2.cerrar()
    await oficina.remoto('activar', { activo: false })
  })

  await bloque('cortes', async () => {
    const enviar = async (t) => (await web.escribir('chat-entrada', t)) && web.pulsar('chat-enviar')
    await irEquipo(`conversacion?proyectoId=${P}`)
    await hasta(() => web.hay('chat-entrada'), 20000)
    await cortarApi()
    paso('si cae el servidor, lo dice', await web.seVe('Sin conexión con el servidor', 30000), await ver())
    await dormir(3000)
    await arrancarApi()
    paso('al volver el servidor se reconecta solo', Boolean(await hasta(async () => !(await web.texto()).includes('Sin conexión con el servidor') && (await casa.remoto('estado')).conexion === 'conectado', 45000)), await ver())
    await enviar('tras el corte')
    paso('y sigue funcionando', Boolean(await web.esperarTexto('RESPUESTA-TRAS-EL-CORTE', 40000)), await ver())
    await casa.cerrar()
    paso('si se cierra el otro Odesk, lo dice', await web.seVe('no está abierto en ese PC', 30000), await ver())
    await web.captura('h-cerrado')
    const guardada = await web.ev('location.pathname + location.search')
    await ir(guardada.replace(/^\/control/, ''))
    paso('abrir una conversación guardada con el otro PC cerrado también lo dice (y no se queda cargando)', /sesionId=/.test(guardada) && (await web.seVe('no está abierto en ese PC', 15000)) && !(await web.texto()).includes('Cargando conversación'), `${guardada} ${await ver()}`)
    await web.captura('h-cerrado-guardada')
    casa = await abrirOdesk('casa')
    await listo(casa)
    paso('al reabrirlo vuelve solo, sin vincular otra vez', Boolean(await hasta(async () => !(await web.texto()).includes('no está abierto en ese PC') && !(await web.texto()).includes('no está vinculado'), 45000)), await ver())
    await dormir(1000)
    await enviar('tras el corte')
    paso('y responde', Boolean(await hasta(async () => (await web.texto()).split('RESPUESTA-TRAS-EL-CORTE').length >= 3, 40000)), await ver())
  })

  await bloque('caida', async () => {
    web.cerrar()
    await oficina.main.ev(`void require('electron').webContents.getAllWebContents().find((w) => w.getType() === 'webview').forcefullyCrashRenderer()`)
    paso('si la pantalla de control se cae, Odesk sigue y ofrece reintentar', Boolean(await oficina.ventana.esperarTexto('se cerró inesperadamente', 10000)), (await oficina.ventana.texto()).slice(-300))
    if (await oficina.ventana.hay('.modal-fondo')) await oficina.ventana.pulsarTexto('Cancelar', true)
    await dormir(400)
    await oficina.ventana.captura('h-caida')
    await oficina.ventana.pulsarTexto('Reintentar', true)
    web = await abrirControl(oficina)
    paso('«Reintentar» la recupera, ya vinculada', Boolean(await hasta(() => web.ev(`location.pathname.includes('/equipo/${C}')`), 30000)), await ver())
  })

  await bloque('bloqueo', async () => {
    await irEquipo('terminales')
    const n = await oficina.ventana.ev('1')
    await irEquipo(`conversacion?proyectoId=${P}`)
    await hasta(() => web.hay('chat-entrada'), 20000)
    await web.escribir('chat-entrada', 'PIDE-SUDO')
    await web.pulsar('chat-enviar')
    await hasta(() => web.hay('aprobacion-password'), 20000)
    for (let i = 0; i < 5; i++) {
      await web.escribir('aprobacion-password', `mala-${i}`)
      await web.pulsar('aprobacion-aprobar')
      await dormir(1500)
    }
    await web.escribir('aprobacion-password', CLAVE_PC)
    await web.pulsar('aprobacion-aprobar')
    await dormir(2500)
    paso('cinco contraseñas malas bloquean, y ni la buena entra', n === 1 && !(await web.texto()).includes('SUDO-APROBADO') && /bloque|[Dd]emasiad|intentos/.test(await web.texto()), await ver())
    await web.pulsar('aprobacion-rechazar')
  })

  await bloque('sesion', async () => {
    // Otro dispositivo cierra la sesión de la oficina: la pantalla no debe quedarse con un login propio.
    const otras = await casa.ventana.ev(`window.api.sesion.cuenta('cerrarOtros', {})`)
    const fuera = await hasta(async () => !(await oficina.ventana.ev('window.api.sesion.estado()')).activa || (await web.texto()).includes('La sesión de Odesk se cerró'), 45000)
    paso('si cierran la sesión desde otro PC, deja de controlar', Boolean(fuera), JSON.stringify(otras))
    paso('y nunca enseña un login dentro de la pantalla', !(await web.hay('login-email').catch(() => false)))
    const archivo = join(oficina.home, '.odesk-agent', 'control-pc.json')
    const antes = existsSync(archivo)
    paso('entrar otra vez con la misma cuenta conserva la vinculación', (await entrar(oficina, cuenta)) && existsSync(archivo) === antes && Boolean(await (async () => { web.cerrar(); if (await hasta(() => oficina.ventana.hay('.modal-fondo'), 5000)) await oficina.ventana.pulsarTexto('Cancelar', true); web = await abrirControl(oficina); return hasta(() => web.ev(`location.pathname.includes('/equipo/${C}')`), 30000) })()), await web.texto())
  })

  const exc = web.consola.filter((l) => l.startsWith('EXCEPCIÓN') || /Content Security Policy|Refused to/i.test(l))
  paso('sin excepciones ni violaciones de la CSP', !exc.length, exc.join(' | '))
})
