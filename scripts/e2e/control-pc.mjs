/**
 * E2E real de «Controlar otro PC»: un Odesk Code maneja otro Odesk Code de la misma cuenta, sin navegador. Aquí, la vinculación, el
 * aislamiento del webview y el reinicio; todas las herramientas y los cortes, en `control-pc-herramientas.mjs`.
 * Uso: `pnpm build && pnpm e2e:control-pc` (`DEPURAR=1` para ver Electron; `CONSERVAR=1` deja los temporales; `CAPTURAS=<carpeta>`).
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { abrirControl, abrirOdesk, activarControl, API, crearCuenta, dormir, entrar, hasta, irA, listo, paso, probar, RAIZ } from './dos-odesk.mjs'

await probar(async () => {
  const cuenta = await crearCuenta()
  paso('cuenta de prueba creada en el API real', cuenta.ok)
  paso('el servidor no tiene publicada la web de control (no hace falta)', (await fetch(`${API}/control/`)).status === 404)

  // ───────── PC de casa: el que se controla
  const casa = await abrirOdesk('casa')
  paso('el PC de casa entra con la cuenta', await entrar(casa, cuenta))
  const carpeta = join(RAIZ, 'tienda')
  mkdirSync(carpeta, { recursive: true })
  const ag = await casa.ventana.ev(`window.api.proyectos.agregar({proyectos:[{nombre:'Tienda',ruta:${JSON.stringify(carpeta)}}]})`)
  const idTienda = ag.datos?.proyectos?.find((p) => p.nombre === 'Tienda')?.id
  const eCasa = await activarControl(casa)
  paso('activa el control y se conecta', Boolean(eCasa && idTienda))
  await irA(casa, 'Control desde el celular')
  // Cuánto vale el código: 30 min si no se elige nada; lo elegido se aplica y se recuerda.
  await hasta(() => casa.ventana.hay('remoto-vigencia'), 10000)
  const porDefecto = await casa.ventana.valor('remoto-vigencia')
  await casa.ventana.captura('panel-vigencia')
  await casa.ventana.ev(`(() => { const s = document.querySelector('[data-testid="remoto-vigencia"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '60'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
  await hasta(() => casa.ventana.pulsar('[data-testid="remoto-nuevo-qr"]'), 10000)
  const queda = await hasta(() => casa.ventana.ev(`document.querySelector('[data-testid="remoto-caduca"]')?.textContent`), 10000)
  const vence = ((await casa.remoto('estado')).qr.expira - Date.now()) / 60_000
  paso('el código vale 30 min por defecto y se puede elegir 1 h', porDefecto === '30' && /^(1:00:00|59:\d\d)$/.test(queda) && vence > 58 && vence <= 60 && (await casa.ventana.ev(`localStorage.getItem('odesk.remoto.vigenciaQr')`)) === '60', `${porDefecto} «${queda}» ${vence}`)
  await hasta(() => casa.ventana.hay('[data-testid="remoto-codigo"]'), 10000)
  paso('el panel ofrece las tres formas: celular (QR), Odesk de otro PC y navegador', (await casa.ventana.hay('[data-testid="remoto-qr"]')) && (await casa.ventana.hay('[data-testid="remoto-otro-odesk"]')) && (await casa.ventana.hay('[data-testid="remoto-copiar-enlace"]')))
  await casa.ventana.captura('panel-casa')
  const codigoCasa = await casa.ventana.ev(`document.querySelector('[data-testid="remoto-codigo"]').value`)

  // ───────── PC de la oficina: el que controla, desde su propio Odesk
  let oficina = await abrirOdesk('oficina')
  paso('el PC de la oficina entra con la misma cuenta', await entrar(oficina, cuenta))
  // El proyecto de la cuenta no está en este equipo: se abre solo el aviso de clonar.
  if (await hasta(() => oficina.ventana.hay('.modal-fondo'), 6000)) await irA(oficina, 'Cancelar')
  let web = await abrirControl(oficina)
  const lista = await hasta(() => web.hay('[data-testid="ir-vincular"]'), 30000)
  paso('«Controlar otro PC» se abre dentro de la ventana, sin pedir que inicies sesión', Boolean(lista) && !(await web.hay('[data-testid="login-email"]')), `${await web.texto()} ${web.consola.join(' | ')}`)
  const idOficina = (await web.ev(`window.odeskEscritorio.inicial()`)).equipo.id
  paso('lista el otro PC y no a sí mismo', Boolean(await hasta(() => web.hay(`[data-testid="equipo-${eCasa.equipoId}"]`), 15000)) && !(await web.hay(`[data-testid="equipo-${idOficina}"]`)), await web.texto())
  await oficina.ventana.captura('lista')

  // ───────── Aislamiento
  paso('la app de control no ve la API de Odesk ni Node', (await web.ev(`[typeof window.api, typeof window.require, typeof window.process?.versions?.electron].join()`)) === 'undefined,undefined,undefined')
  paso('la interfaz de Odesk no ve el puente con la sesión', (await oficina.ventana.ev('typeof window.odeskEscritorio')) === 'undefined')
  paso('el token no queda en el almacenamiento de la página', !(await web.ev(`JSON.stringify({ ...localStorage })`)).includes('eyJ') && !(await web.ev(`JSON.stringify({ ...localStorage })`)).includes('secreta'))
  const ajeno = await oficina.ventana.ev(`new Promise((r) => {
    const w = document.createElement('webview')
    w.setAttribute('src', ${JSON.stringify(`${API}/auth/google/disponible`)})
    w.addEventListener('dom-ready', () => r('cargó'))
    document.body.append(w)
    setTimeout(() => { w.remove(); r('bloqueado') }, 2500)
  })`)
  paso('la ventana no puede montar ningún otro webview', ajeno === 'bloqueado', ajeno)
  await web.ev(`void (location.href = ${JSON.stringify(`${API}/auth/google/disponible`)})`)
  await dormir(800)
  paso('la app de control no puede navegar fuera de ella', (await web.ev('location.pathname')).startsWith('/control'))

  // ───────── Vincular
  await web.pulsar('[data-testid="ir-vincular"]')
  await hasta(() => web.hay('[data-testid="codigo-vinculacion"]'), 10000)
  const qrPropio = (await oficina.remoto('activar', { activo: true }), await hasta(async () => (await oficina.remoto('estado')).conexion === 'conectado' && (await oficina.remoto('nuevoQr')).qr))
  await web.escribir('[data-testid="codigo-vinculacion"]', qrPropio.texto)
  await web.pulsar('[data-testid="vincular"]')
  paso('el código de este mismo PC se rechaza con una explicación', Boolean(await hasta(async () => (await web.texto()).includes('es de este mismo PC'), 10000)), await web.texto())
  await oficina.remoto('activar', { activo: false })
  await web.escribir('[data-testid="codigo-vinculacion"]', codigoCasa)
  await oficina.ventana.captura('vincular')
  await web.pulsar('[data-testid="vincular"]')
  const dentro = await hasta(async () => (await web.ev('location.pathname')).startsWith(`/control/equipo/${eCasa.equipoId}`), 25000)
  paso('pega el código y entra al PC de casa', Boolean(dentro), await web.texto())
  const v = await hasta(async () => (await casa.remoto('estado')).vinculos.find((x) => x.enLinea))
  paso('el PC de casa lo lista como el Odesk de ese equipo', v?.controladorId === idOficina && v?.plataforma === process.platform, JSON.stringify(v))
  paso('y lo nombra «Odesk en …»', Boolean(await hasta(async () => (await casa.ventana.ev(`document.querySelector('[data-testid="remoto-vinculos"]')?.innerText ?? ''`)).includes('Odesk en '), 8000)), await casa.ventana.texto())
  await oficina.ventana.captura('equipo')

  // ───────── Usarlo
  const navegar = (ruta) => web.ev(`void (location.href = ${JSON.stringify(`${API}/control${ruta}`)})`)
  await navegar(`/equipo/${eCasa.equipoId}/conversacion?proyectoId=${idTienda}`)
  paso('una ruta interna se abre al recargar', Boolean(await hasta(() => web.hay('[data-testid="chat-entrada"]'), 30000)), await web.texto())
  await web.escribir('[data-testid="chat-entrada"]', 'hola desde la oficina')
  await hasta(() => web.pulsar('[data-testid="chat-enviar"]'), 5000)
  paso('el Asistente del PC de casa responde aquí', Boolean(await hasta(async () => (await web.texto()).includes('Recibido desde el otro Odesk.'), 30000)), (await web.texto()).slice(-500))
  await hasta(async () => !(await web.hay('[data-testid="chat-cargando"]')), 8000)
  await dormir(500)
  await oficina.ventana.captura('chat')

  // Cambiar de pantalla y volver: sigue donde estaba.
  await web.ev('void (window.__marca = 1)')
  await irA(oficina, 'Tareas')
  await dormir(500)
  await irA(oficina, 'Controlar otro PC')
  await dormir(800)
  paso('al cambiar de pantalla y volver sigue donde estaba', (await web.ev('window.__marca')) === 1 && (await web.texto()).includes('Recibido desde el otro Odesk.'))

  await navegar('/cuenta')
  await hasta(async () => (await web.texto()).includes('La sesión es la de Odesk Code'), 20000)
  paso('«Cuenta» no ofrece cerrar la sesión de Odesk', !(await web.hay('[data-testid="cerrar-sesion"]')) && (await web.texto()).includes('La sesión es la de Odesk Code'), await web.texto())
  const sesiones = await oficina.ventana.ev(`window.api.sesion.cuenta('dispositivos', {})`)
  paso('no crea otra sesión: en la cuenta siguen siendo dos dispositivos', sesiones.filter((s) => s.deviceId).length === 2, JSON.stringify(sesiones))

  // ───────── Reiniciar el Odesk de la oficina
  const persistente = (await oficina.ventana.ev('window.api.controlPc.estado()')).persistente
  web.cerrar()
  await oficina.cerrar()
  const guardado = join(RAIZ, 'oficina', '.odesk-agent', 'control-pc.json')
  if (persistente) {
    paso('la vinculación queda cifrada en el disco', existsSync(guardado) && !readFileSync(guardado, 'utf8').includes('secreta'))
    oficina = await abrirOdesk('oficina')
    await listo(oficina)
    web = await abrirControl(oficina)
    paso('tras reiniciar sigue vinculado y vuelve solo a ese PC', Boolean(await hasta(async () => (await web.ev('location.pathname')).startsWith(`/control/equipo/${eCasa.equipoId}`), 30000)), await web.texto())
    await hasta(async () => (await casa.remoto('estado')).vinculos.some((x) => x.enLinea))
    await casa.remoto('revocar', { vinculoId: v.id })
    paso('«Desvincular» en el PC de casa corta el control al momento', Boolean(await hasta(async () => (await web.texto()).includes('Este PC no está vinculado'), 15000)), await web.texto())
  } else {
    paso('sin llavero del sistema no deja la clave en el disco', !existsSync(guardado))
    console.log('NOTA  sin llavero en este entorno: no se prueba el reinicio')
  }
})
