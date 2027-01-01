import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { certificadoAceptable, esDireccionLocal } from '../../../shared/navegador'
import { DIR } from '../../proyectos'
import { dirNavegadorSesion } from './navegador-sesion'

/**
 * Que la página del Playwright de la IA se adapte a su ventana, como en un navegador normal.
 *
 * `browser_resize` no cambia la ventana: emula un tamaño fijo (`page.setViewportSize`) y Playwright no lo suelta nunca, así que la página
 * quedaba cortada o con un hueco en blanco el resto de la conversación. La IA lo necesita para probar tamaños de móvil, así que se
 * respeta mientras trabaja y se suelta cuando acaba su turno (`avisarFinTurno`) o cuando la persona cambia el tamaño de la ventana.
 *
 * Playwright no tiene forma pública de volver a «sin tamaño fijo»: el módulo (`browser.initPage`, corre dentro de su servidor MCP) lo
 * hace por dentro. Si una versión futura cambia esas piezas, no hace nada y todo queda como lo deja Playwright: nunca lanza, porque un
 * error en `initPage` impediría abrir pestañas.
 *
 * El mismo módulo acepta los certificados autofirmados, solo de esta máquina o la red local (como el navegador integrado): sin esto la
 * IA y la persona se topan con «La conexión no es privada». En internet el certificado se sigue exigiendo.
 */
const MODULO = `// Lo escribe Odesk Code (navegador-ajuste.ts): no lo edites, se sobrescribe.
const { stat } = require('node:fs/promises')
const { join } = require('node:path')
const FIN_TURNO = join(__dirname, 'fin-turno')
const CADA_MS = 500
const esDireccionLocal = ${esDireccionLocal.toString()}
const certificadoAceptable = ${certificadoAceptable.toString()}
const { lookup } = require('node:dns/promises')

async function aceptarCertificadosLocales(page) {
  const cdp = await page.context().newCDPSession(page)
  cdp.on('Security.certificateError', async ({ eventId, requestURL }) => {
    let local = false
    try {
      local = await certificadoAceptable(new URL(requestURL).hostname, esDireccionLocal, (h) => lookup(h, { all: true }))
    } catch { /* url ilegible: se rechaza */ }
    cdp.send('Security.handleCertificateError', { eventId, action: local ? 'continue' : 'cancel' }).catch(() => undefined)
  })
  await cdp.send('Security.enable')
  await cdp.send('Security.setOverrideCertificateErrors', { override: true })
}

async function preparar(page) {
  const fijar = page.setViewportSize.bind(page)
  let cdp
  let reloj
  let turno = 0 // cada tamaño nuevo invalida la vigilancia del anterior

  const ventana = async () => {
    cdp ??= await page.context().newCDPSession(page)
    const { bounds } = await cdp.send('Browser.getWindowForTarget')
    return [bounds.width, bounds.height, bounds.windowState].join('x')
  }
  const finTurno = () => stat(FIN_TURNO).then((s) => s.mtimeMs, () => 0)
  const soltar = async () => {
    const impl = page._connection.toImpl(page)
    const sesion = impl.delegate._mainFrameSession
    await sesion._client.send('Emulation.clearDeviceMetricsOverride')
    sesion._metricsOverride = undefined
    impl._emulatedSize = undefined
  }
  const vigilar = (mio, inicial, marca, anterior) => {
    reloj = setTimeout(async () => {
      try {
        if (mio !== turno || page.isClosed()) return
        const ahora = await ventana()
        // dos lecturas iguales y distintas de la inicial: la persona terminó de cambiar la ventana
        const cambiada = ahora !== inicial && ahora === anterior
        const terminado = (await finTurno()) !== marca
        if (mio !== turno) return
        if (cambiada || terminado) return await soltar()
        vigilar(mio, inicial, marca, ahora)
      } catch { /* página cerrada u otra versión de Playwright: se queda como está */ }
    }, CADA_MS)
    reloj.unref?.()
  }

  page.setViewportSize = async (tam) => {
    const mio = ++turno
    clearTimeout(reloj)
    const marca = await finTurno()
    await fijar(tam)
    const inicial = await ventana().catch(() => undefined)
    if (inicial && mio === turno) vigilar(mio, inicial, marca, inicial)
  }
}

module.exports = {
  default: async ({ page }) => {
    try {
      await aceptarCertificadosLocales(page)
    } catch { /* sin esto solo queda el aviso de certificado */ }
    try {
      // con tamaño fijo pedido en la configuración (o sin ventana) se respeta
      if (page.viewportSize() === null) await preparar(page)
    } catch { /* nunca impedir que se abra la pestaña */ }
  }
}
`

async function escribir(archivo: string, contenido: string): Promise<void> {
  const tmp = `${archivo}.${process.pid}.tmp`
  await writeFile(tmp, contenido, 'utf8')
  await rename(tmp, archivo)
}

/** Deja el módulo en la carpeta del navegador de la conversación y devuelve su ruta (para `browser.initPage`). */
export async function moduloAjuste(clave: string, dir: string = DIR): Promise<string> {
  const carpeta = dirNavegadorSesion(clave, dir)
  const archivo = join(carpeta, 'ajuste.cjs')
  await mkdir(carpeta, { recursive: true })
  if ((await readFile(archivo, 'utf8').catch(() => '')) !== MODULO) await escribir(archivo, MODULO)
  return archivo
}

/** El turno de la IA acabó: su navegador (si lo abrió) vuelve a adaptarse a la ventana. Nunca lanza. */
export async function avisarFinTurno(clave: string, dir: string = DIR): Promise<void> {
  // sin carpeta la conversación no usa el navegador: no se crea
  await writeFile(join(dirNavegadorSesion(clave, dir), 'fin-turno'), String(Date.now()), 'utf8').catch(() => undefined)
}
