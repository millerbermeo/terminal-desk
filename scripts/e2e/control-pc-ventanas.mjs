/**
 * E2E real de las ventanas por PC de «Controlar otro PC»: un Odesk Code maneja dos PCs a la vez, cada uno en su propia ventana, y la
 * principal sigue normal. Vinculación, una sola ventana por PC, eventos y aprobaciones separados, cierre, caída del servidor y sesión.
 * Uso: `pnpm build && pnpm e2e:control-pc-ventanas` (mismas variables que `control-pc.mjs`).
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { abrirControl, abrirOdesk, activarControl, arrancarApi, conectarCdp, cortarApi, crearCuenta, dormir, entrar, hasta, irA, paso, probar, RAIZ } from './dos-odesk.mjs'

await probar(async () => {
  const cuenta = await crearCuenta()
  /** Un PC para controlar: con un proyecto y el control activado. */
  const abrirPc = async (nombre) => {
    const pc = await abrirOdesk(nombre)
    paso(`«${nombre}» entra con la cuenta`, await entrar(pc, cuenta))
    const carpeta = join(RAIZ, `proyecto-${nombre}`)
    mkdirSync(carpeta, { recursive: true })
    const r = await pc.ventana.ev(`window.api.proyectos.agregar({proyectos:[{nombre:'Proyecto ${nombre}',ruta:${JSON.stringify(carpeta)}}]})`)
    pc.proyecto = r.datos.proyectos.find((p) => p.nombre === `Proyecto ${nombre}`).id
    pc.id = (await activarControl(pc)).equipoId
    return pc
  }
  const casa = await abrirPc('casa')
  const taller = await abrirPc('taller')

  const oficina = await abrirOdesk('oficina')
  paso('«oficina» entra con la cuenta', await entrar(oficina, cuenta))
  if (await hasta(() => oficina.ventana.hay('.modal-fondo'), 6000)) await irA(oficina, 'Cancelar')
  const lista = await abrirControl(oficina)
  await hasta(() => lista.hay('ir-vincular'), 30000)

  const ruta = (web) => web.ev('location.pathname')
  const alaLista = async () => {
    if ((await ruta(lista)) !== '/control' && (await ruta(lista)) !== '/control/') await lista.pulsar('cambiar-equipo')
    return hasta(() => lista.hay('ir-vincular'), 10000)
  }
  const vincular = async (pc) => {
    await alaLista()
    await lista.pulsar('ir-vincular')
    const { qr } = await pc.remoto('nuevoQr')
    await lista.escribir('codigo-vinculacion', qr.texto)
    await lista.pulsar('vincular')
    return Boolean(await hasta(async () => (await ruta(lista)).includes(`/equipo/${pc.id}`), 25000))
  }
  paso('vincula los dos PCs desde la ventana principal', (await vincular(casa)) && (await vincular(taller)))

  // ───────── Abrir
  const ventanas = () => oficina.main.ev(`require('electron').BrowserWindow.getAllWindows().map((w) => w.getTitle())`)
  const webDe = async (pc) => {
    const web = await conectarCdp(oficina.puerto, (t) => t.type === 'webview' && t.url.includes(`/control/equipo/${pc.id}`), 30000)
    await web.cdp('Runtime.enable')
    await web.cdp('Page.enable')
    return web
  }
  const abrirVentana = async (pc) => {
    await alaLista()
    await lista.pulsar(`ventana-${pc.id}`)
    await hasta(async () => (await lista.ev(`document.querySelector('[data-testid="equipo-${pc.id}"]')?.innerText ?? ''`)).includes('abierto en su ventana'), 10000)
    return webDe(pc)
  }
  const normales = (await ventanas()).length
  await alaLista()
  await lista.captura('ventanas-lista')
  let wCasa = await abrirVentana(casa)
  let wTaller = await abrirVentana(taller)
  paso('abre una ventana por PC, además de la principal', (await ventanas()).length === normales + 2, JSON.stringify(await ventanas()))
  paso('cada una lleva el nombre de su PC', new Set(await hasta(async () => { const t = await ventanas(); return t.filter((x) => x.endsWith('· Odesk Code')).length === 2 && t }, 8000)).size >= 2, JSON.stringify(await ventanas()))
  paso('cada una entra directamente en su PC', Boolean(await hasta(() => wCasa.hay('pantalla-inicio'), 30000)) && Boolean(await hasta(() => wTaller.hay('pantalla-inicio'), 30000)))
  paso('en ellas no se puede cambiar de PC', !(await wCasa.hay('cambiar-equipo')) && !(await wCasa.hay('abrir-ventana')))
  paso('la principal sigue en la lista, con los dos PCs marcados', ((await lista.texto()).match(/abierto en su ventana/g) ?? []).length === 2, await lista.texto())
  await wCasa.captura('ventana-casa')
  await lista.captura('ventanas-lista-abiertas')

  await lista.pulsar(`ventana-${casa.id}`)
  await lista.pulsar(`equipo-${casa.id}`)
  await dormir(1500)
  paso('pedir la de un PC que ya la tiene no abre otra ni lo abre en la principal', (await ventanas()).length === normales + 2 && !(await ruta(lista)).includes('/equipo/'), `${await ventanas()} ${await ruta(lista)}`)

  // ───────── A la vez
  // Con una sola conexión por equipo se la quitarían una a otra cada segundo: se mira varias veces seguidas.
  let cortes = 0
  for (let i = 0; i < 30; i++) {
    for (const w of [wCasa, wTaller]) if ((await w.texto()).includes('Sin conexión con el servidor')) cortes++
    await dormir(200)
  }
  paso('las dos siguen conectadas a la vez, sin cortes', cortes === 0, cortes)
  const chat = async (web, pc) => {
    await web.ev(`void (location.href = location.origin + '/control/equipo/${pc.id}/conversacion?proyectoId=${pc.proyecto}')`)
    return hasta(() => web.hay('chat-entrada'), 30000)
  }
  await Promise.all([chat(wCasa, casa), chat(wTaller, taller)])
  const decir = async (web, t) => {
    await web.escribir('chat-entrada', t)
    return web.pulsar('chat-enviar')
  }
  await Promise.all([decir(wCasa, 'hola casa'), decir(wTaller, 'hola taller')])
  const respuestas = async (web) => ((await web.texto()).match(/Recibido desde el otro Odesk\./g) ?? []).length
  paso('el Asistente de cada PC responde en su ventana', Boolean(await hasta(async () => (await respuestas(wCasa)) === 1 && (await respuestas(wTaller)) === 1, 30000)), `${await wCasa.texto()} || ${await wTaller.texto()}`)
  paso('y no se mezclan', !(await wCasa.texto()).includes('hola taller') && !(await wTaller.texto()).includes('hola casa'))
  await wCasa.captura('ventana-casa-chat')

  await hasta(async () => !(await wCasa.hay('chat-cargando')), 8000)
  await decir(wCasa, 'PIDE-SUDO') // `sudo` se pide siempre, también en modo autónomo
  const pide = (web) => web.ev(`document.body.innerText.includes('sudo ls /root')`)
  paso('una aprobación de casa se pide en su ventana', Boolean(await hasta(() => pide(wCasa), 20000)), await wCasa.texto())
  await dormir(1500)
  paso('y no en la de taller ni en la principal', !(await pide(wTaller)) && !(await pide(lista)))

  // ───────── Cerrar una
  const cerrar = (pc) => oficina.main.ev(`(() => { const { webContents, BrowserWindow } = require('electron'); const g = webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().includes('/equipo/${pc.id}')); BrowserWindow.fromWebContents(g.hostWebContents).close() })()`)
  wCasa.cerrar()
  await cerrar(casa)
  paso('al cerrar la de casa la lista lo refleja', Boolean(await hasta(async () => ((await lista.texto()).match(/abierto en su ventana/g) ?? []).length === 1, 8000)), await lista.texto())
  await hasta(async () => !(await wTaller.hay('chat-cargando')), 8000)
  await decir(wTaller, 'sigues ahí')
  paso('la de taller sigue en vivo', Boolean(await hasta(async () => (await respuestas(wTaller)) === 2, 20000)), await wTaller.texto())
  paso('los dos PCs siguen viendo conectado a este equipo', (await casa.remoto('estado')).vinculos[0].enLinea && (await taller.remoto('estado')).vinculos[0].enLinea)

  // ───────── Pasar de la principal a una ventana: los eventos en vivo no se pierden en el cambio
  await lista.pulsar(`equipo-${casa.id}`)
  await hasta(() => lista.hay('abrir-ventana'), 20000)
  await lista.pulsar('abrir-ventana')
  const volvio = await hasta(async () => !(await ruta(lista)).includes('/equipo/'), 10000) // antes de buscar la ventana: las dos tenían la misma página
  wCasa = await webDe(casa)
  paso('«Abrir en otra ventana» desde el PC: la principal vuelve a la lista', Boolean(volvio) && Boolean(await hasta(() => lista.hay('ir-vincular'), 10000)), await ruta(lista))
  await chat(wCasa, casa)
  await decir(wCasa, 'TRABAJA-MUCHO')
  paso('y la ventana recibe la respuesta en vivo', Boolean(await wCasa.esperarTexto('trabajando 5.', 20000)), await wCasa.texto())

  // ───────── Se cae el servidor
  await cortarApi()
  await arrancarApi()
  const n = Number(/trabajando (\d+)\.(?![\s\S]*trabajando \d+\.)/.exec(await wCasa.texto())?.[1] ?? 0)
  paso('al volver, la de casa sigue recibiendo', Boolean(await hasta(async () => Number(/trabajando (\d+)\.(?![\s\S]*trabajando \d+\.)/.exec(await wCasa.texto())?.[1] ?? 0) > n + 5, 40000)), `${n} ${(await wCasa.texto()).slice(-300)}`)
  await hasta(async () => (await taller.remoto('estado')).conexion === 'conectado' && (await taller.remoto('estado')).vinculos.some((v) => v.enLinea), 30000)
  await dormir(1500)
  const antes = await respuestas(wTaller)
  await decir(wTaller, 'de vuelta')
  paso('y la de taller también', Boolean(await hasta(async () => (await respuestas(wTaller)) === antes + 1, 30000)), await wTaller.texto())

  // ───────── Desvincular desde una ventana
  await wTaller.ev(`void (location.href = location.origin + '/control/equipo/${taller.id}/remoto')`)
  await hasta(async () => (await wTaller.texto()).includes('Desvincular este PC'), 20000)
  const total = (await ventanas()).length
  await wTaller.pulsarTexto('Desvincular este PC', true)
  await hasta(async () => (await wTaller.texto()).includes('dejará de poder controlar'), 8000)
  await wTaller.pulsarTexto('Desvincular', true)
  paso('desvincular el PC cierra su ventana', Boolean(await hasta(async () => (await ventanas()).length === total - 1, 15000)), JSON.stringify(await ventanas()))
  paso('la principal se entera: taller ya no está vinculado y casa sí', Boolean(await hasta(async () => !(await lista.hay(`ventana-${taller.id}`)) && (await lista.hay(`ventana-${casa.id}`)), 10000)), await lista.texto())

  // ───────── Sesión
  await oficina.ventana.ev('window.api.sesion.cerrar()')
  paso('al cerrar la sesión no queda abierta ninguna ventana de otro PC', Boolean(await hasta(async () => (await ventanas()).length === normales, 10000)), JSON.stringify(await ventanas()))
})
