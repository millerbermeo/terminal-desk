/**
 * Aviso dentro de la ventana de que los archivos de un proyecto cambiaron por algo que no pasa por el agente ni por el foco
 * (deshacer o revertir desde el chat): lo que muestra el estado de git (`BarraRama`) se vuelve a leer.
 */
const EVENTO = 'odesk:archivos-cambiados'

export function avisarCambiosLocales(proyectoId: string): void {
  window.dispatchEvent(new CustomEvent(EVENTO, { detail: proyectoId }))
}

/** Llama a `f` cuando cambian los archivos de ese proyecto. Devuelve la función para darse de baja. */
export function alCambiarArchivos(proyectoId: string, f: () => void): () => void {
  const oir = (e: Event): void => {
    if ((e as CustomEvent<string>).detail === proyectoId) f()
  }
  window.addEventListener(EVENTO, oir)
  return () => window.removeEventListener(EVENTO, oir)
}
