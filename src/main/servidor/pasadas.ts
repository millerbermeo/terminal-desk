/**
 * Una sola pasada a la vez. Quien llega con otra en marcha espera a esa (el bucle) o, con `completa`, a una más que empieza al acabar
 * (el botón «Sincronizar», la respuesta a una pregunta, el cierre de la app): la que está en marcha pudo leer los datos locales antes
 * del último cambio y diría «Sincronizado» sin haberlo subido. Varias peticiones `completa` a la vez comparten esa pasada de más.
 */
export function pasadaUnica<T>(hacer: () => Promise<T>): { pasar: (completa?: boolean) => Promise<T>; terminar: () => Promise<void> } {
  let enCurso: Promise<T> | undefined
  let siguiente: Promise<T> | undefined
  const pasar = (completa = false): Promise<T> => {
    if (!enCurso) {
      enCurso = hacer().finally(() => (enCurso = undefined))
      return enCurso
    }
    if (!completa) return enCurso
    const otra = (): Promise<T> => {
      siguiente = undefined
      return pasar()
    }
    siguiente ??= enCurso.then(otra, otra)
    return siguiente
  }
  return {
    pasar,
    /** Espera a la pasada en marcha, si la hay (no a la de más: quien llama debe hacer que `hacer` ya no haga nada). Nunca lanza. */
    terminar: async () => {
      await enCurso?.catch(() => undefined)
    }
  }
}
