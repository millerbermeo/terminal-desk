import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { WebContents } from 'electron'
import { Canales } from '@shared/ipc'
import { accionDeTecla, estadoDe, nivelSiguiente, ZOOM_MAX, ZOOM_MIN } from '@shared/zoom'
import { DIR } from './proyectos'

const ARCHIVO = join(DIR, 'zoom.json')

function leerNivel(): number {
  try {
    const n = Number((JSON.parse(readFileSync(ARCHIVO, 'utf8')) as { nivel?: unknown }).nivel)
    return Number.isFinite(n) ? Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, n)) : 0
  } catch {
    return 0
  }
}

/** Último nivel elegido: las ventanas nuevas y el siguiente arranque lo recuerdan. */
let nivelGuardado = leerNivel()

/**
 * Atiende Ctrl + / − / 0 en `origen` y cambia el zoom de `ventana` (que avisa a su interfaz del porcentaje). Son distintos en el
 * `<webview>` de «Controlar otro PC»: sus teclas cambian el zoom de la ventana que lo contiene, y él lo hereda.
 */
export function teclasDeZoom(origen: WebContents, ventana: WebContents): void {
  origen.on('before-input-event', (evento, input) => {
    const accion = accionDeTecla(input)
    if (!accion || ventana.isDestroyed()) return
    evento.preventDefault()
    nivelGuardado = nivelSiguiente(ventana.getZoomLevel(), accion)
    ventana.setZoomLevel(nivelGuardado)
    ventana.send(Canales.zoomCambio, estadoDe(nivelGuardado))
    void writeFile(ARCHIVO, JSON.stringify({ nivel: nivelGuardado }) + '\n').catch(() => undefined)
  })
}

/**
 * Zoom de una ventana con Ctrl + / Ctrl − / Ctrl 0 (solo con el teclado: la rueda del ratón no hace zoom). Se intercepta la tecla antes de
 * que llegue a la página, así que tampoco la usa el menú predeterminado y el terminal no la recibe. Avisa al renderer para que muestre
 * el porcentaje unos segundos.
 */
/** `teclas: false`: sigue el zoom de la interfaz pero no atiende Ctrl ± (la cabecera del navegador los usa para la página). */
export function instalarZoom(wc: WebContents, opciones: { teclas?: boolean } = {}): void {
  wc.setVisualZoomLevelLimits(1, 1).catch(() => undefined) // sin zoom de pellizco
  const aplicar = (): void => {
    if (!wc.isDestroyed()) wc.setZoomLevel(nivelGuardado)
  }
  aplicar()
  wc.on('did-finish-load', aplicar)
  if (opciones.teclas === false) return
  teclasDeZoom(wc, wc)
}
