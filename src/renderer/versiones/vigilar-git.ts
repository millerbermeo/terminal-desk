import { avisarCambiosLocales } from './cambios-locales'

const usos = new Map<string, number>()
let oyendo = false

/**
 * Pide que main vigile el proyecto mientras alguien lo mire; cada cambio llega como `alCambiarArchivos`. Devuelve cómo soltarlo.
 */
export function vigilarGit(proyectoId: string): () => void {
  if (!oyendo) {
    window.api.git.onCambios(avisarCambiosLocales)
    oyendo = true
  }
  const n = usos.get(proyectoId) ?? 0
  usos.set(proyectoId, n + 1)
  if (!n) void window.api.git.vigilar(proyectoId, true)
  return () => {
    const quedan = (usos.get(proyectoId) ?? 1) - 1
    if (quedan) return void usos.set(proyectoId, quedan)
    usos.delete(proyectoId)
    void window.api.git.vigilar(proyectoId, false)
  }
}
