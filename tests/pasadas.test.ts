import { describe, expect, it } from 'vitest'
import { pasadaUnica } from '../src/main/servidor/pasadas'

const turno = (): Promise<void> => new Promise((r) => setImmediate(r))

describe('pasadaUnica', () => {
  /** Cada pasada «lee» el dato al empezar, como la sincronización lee los archivos locales. */
  function banco() {
    const estado = { dato: 1, vistos: [] as number[], a_la_vez: 0, max: 0 }
    const soltar: (() => void)[] = []
    const { pasar, terminar } = pasadaUnica(async () => {
      estado.vistos.push(estado.dato)
      const leido = estado.dato
      estado.max = Math.max(estado.max, ++estado.a_la_vez)
      await new Promise<void>((r) => soltar.push(r))
      estado.a_la_vez--
      return leido
    })
    return { estado, soltar, pasar, terminar }
  }

  it('el bucle espera a la que está en marcha; una petición completa ve lo que cambió después de empezar', async () => {
    const { estado, soltar, pasar, terminar } = banco()
    await terminar() // sin nada en marcha no espera
    const primera = pasar()
    estado.dato = 2
    const bucle = pasar()
    const boton = pasar(true)
    const cierre = pasar(true)
    soltar[0]()
    expect(await primera).toBe(1)
    expect(await bucle).toBe(1)
    await turno()
    soltar[1]()
    expect(await boton).toBe(2)
    expect(await cierre).toBe(2)
    expect(estado.vistos).toEqual([1, 2]) // las dos completas comparten la pasada de más
    expect(estado.max).toBe(1)
  })

  it('si la que está en marcha falla, la completa se hace igual', async () => {
    let n = 0
    const { pasar, terminar } = pasadaUnica(async () => {
      await turno()
      if (++n === 1) throw new Error('sin red')
      return n
    })
    const mala = pasar()
    const buena = pasar(true)
    await terminar() // no lanza aunque la pasada falle
    await expect(mala).rejects.toThrow('sin red')
    expect(await buena).toBe(2)
  })
})
