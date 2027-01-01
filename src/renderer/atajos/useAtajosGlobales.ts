import { useEffect, useRef } from 'react'
import { atajoEditor, atajoGlobal } from '@shared/atajos'

/**
 * Atajos de toda la app. Escucha en la fase de captura de `window`, antes que xterm o los campos de texto, y si la pulsación es de un atajo
 * global la consume (así la terminal no la recibe como bytes). `acciones` se lee siempre fresco: no hace falta memoizarlo.
 */
export function useAtajosGlobales(acciones: Record<string, () => void>): void {
  const ref = useRef(acciones)
  ref.current = acciones
  useEffect(() => {
    const tecla = (e: KeyboardEvent): void => {
      if (e.isComposing || e.repeat) return
      if (document.querySelector('dialog.bloqueo')) return // bloqueada con el PIN: ningún atajo actúa por debajo
      const id = atajoGlobal(e)
      if (!id) return
      // Dentro del editor de archivos, sus atajos (Ctrl+Shift+P, Ctrl+Shift+O, Ctrl+Shift+T, F1…) son suyos.
      if (e.target instanceof Element && e.target.closest('.ed, .ed-paleta') && atajoEditor(e)) return
      const accion = ref.current[id]
      if (!accion) return
      e.preventDefault()
      e.stopPropagation()
      accion()
    }
    window.addEventListener('keydown', tecla, true)
    return () => window.removeEventListener('keydown', tecla, true)
  }, [])
}
