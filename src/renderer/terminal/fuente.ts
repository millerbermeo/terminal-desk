/** Tamaño de letra de las terminales: uno para todas, guardado en este equipo (`localStorage`). Ctrl+= / Ctrl+- / Ctrl+0. */
const CLAVE = 'terminal:tamano'
export const EVENTO_FUENTE = 'odesk:terminal-fuente'
export const TAMANO_NORMAL = 14
const MIN = 9
const MAX = 28

export function tamanoFuente(): number {
  const n = Number(localStorage.getItem(CLAVE))
  return Number.isInteger(n) && n >= MIN && n <= MAX ? n : TAMANO_NORMAL
}

/** +1 / −1 punto, o 0 = volver al normal. Avisa a todas las terminales abiertas. */
export function cambiarTamanoFuente(paso: -1 | 0 | 1): void {
  const n = paso === 0 ? TAMANO_NORMAL : Math.min(MAX, Math.max(MIN, tamanoFuente() + paso))
  if (n === TAMANO_NORMAL) localStorage.removeItem(CLAVE)
  else localStorage.setItem(CLAVE, String(n))
  window.dispatchEvent(new Event(EVENTO_FUENTE))
}

/**
 * Avisa de cada cambio de tamaño: los de esta ventana (`EVENTO_FUENTE`) y los de otra ventana de la app (pestaña separada o la
 * principal), que solo llegan como evento `storage`. Devuelve la función para dejar de escuchar.
 */
export function alCambiarFuente(cb: () => void): () => void {
  const almacen = (e: Event): void => {
    const clave = (e as StorageEvent).key
    if (clave === CLAVE || clave === null) cb()
  }
  window.addEventListener(EVENTO_FUENTE, cb)
  window.addEventListener('storage', almacen)
  return () => {
    window.removeEventListener(EVENTO_FUENTE, cb)
    window.removeEventListener('storage', almacen)
  }
}
