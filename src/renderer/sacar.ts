import { useCallback, useEffect, useRef, useState, type PointerEvent as PunteroReact } from 'react'

/**
 * Sacar algo a una ventana aparte arrastrándolo (la cabecera de una celda o una de sus pestañas), igual que las pestañas de la barra
 * principal: al alejarse de su sitio aparece un aviso junto al puntero y, al soltar, se abre la ventana ahí. Volver a su sitio lo cancela.
 */

export interface Punto {
  x: number
  y: number
}

/** Cuánto hay que alejarse (px) de la cabecera o de la pestaña para que soltar abra una ventana. */
export const MARGEN_SACAR = 30
/** Menos que esto (px) es un clic con pulso, no un arrastre. */
const UMBRAL_ARRASTRE = 6

/** ¿El puntero está a más de `margen` px de la caja? */
export function lejosDe(caja: { left: number; top: number; right: number; bottom: number }, p: Punto, margen = MARGEN_SACAR): boolean {
  return p.x < caja.left - margen || p.x > caja.right + margen || p.y < caja.top - margen || p.y > caja.bottom + margen
}

export interface AvisoSacar extends Punto {
  nombre: string
}

/**
 * Arrastre de pestañas que siguen siendo botones: un clic normal las activa como siempre y solo al moverse se captura el puntero.
 * `alSoltar` recibe la posición en la pantalla, donde se abre la ventana.
 */
export function useSacarPestana(): { aviso: AvisoSacar | null; empezarSacar: (e: PunteroReact<HTMLElement>, nombre: string, alSoltar: (pos: Punto) => void) => void } {
  const [aviso, setAviso] = useState<AvisoSacar | null>(null)
  const limpiar = useRef<(() => void) | null>(null)
  useEffect(() => () => limpiar.current?.(), [])

  const empezarSacar = useCallback((e: PunteroReact<HTMLElement>, nombre: string, alSoltar: (pos: Punto) => void): void => {
    // con el dedo, arrastrar desliza la barra de pestañas; los botones ↗ y ✕ no arrastran
    if (e.button !== 0 || e.pointerType === 'touch' || (e.target as HTMLElement).closest('button:not([role="tab"])')) return
    limpiar.current?.()
    const el = e.currentTarget
    const id = e.pointerId
    const caja = el.getBoundingClientRect()
    const inicio = { x: e.clientX, y: e.clientY }
    let movido = false
    const fin = (): void => {
      window.removeEventListener('pointermove', mover)
      window.removeEventListener('pointerup', soltar)
      window.removeEventListener('pointercancel', cancelar)
      limpiar.current = null
      setAviso(null)
    }
    const mover = (m: PointerEvent): void => {
      if (m.pointerId !== id) return
      if (m.buttons === 0) return fin() // se soltó sin que llegara el aviso
      const p = { x: m.clientX, y: m.clientY }
      if (!movido && Math.hypot(p.x - inicio.x, p.y - inicio.y) > UMBRAL_ARRASTRE) {
        movido = true
        if (el.isConnected) el.setPointerCapture(id) // las terminales de debajo no reciben el arrastre, y sigue fuera de la ventana
      }
      setAviso(movido && lejosDe(caja, p) ? { ...p, nombre } : null)
    }
    const soltar = (s: PointerEvent): void => {
      if (s.pointerId !== id) return
      fin()
      if (movido && lejosDe(caja, { x: s.clientX, y: s.clientY })) alSoltar({ x: s.screenX, y: s.screenY })
    }
    const cancelar = (c: PointerEvent): void => {
      if (c.pointerId === id) fin()
    }
    window.addEventListener('pointermove', mover)
    window.addEventListener('pointerup', soltar)
    window.addEventListener('pointercancel', cancelar)
    limpiar.current = fin
  }, [])

  return { aviso, empezarSacar }
}
