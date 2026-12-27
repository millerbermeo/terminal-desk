import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import ahorro, { declaracionesAhorro, esGiro, nombreDe, partir, prefijar } from '../scripts/postcss-ahorro.mjs'
import { debeAhorrar, equipoJusto, scrollbackTerminal, SCROLLBACK_AHORRO } from '../src/renderer/ahorro'

// postcss no es dependencia directa: se usa el mismo que Vite, que es quien ejecuta el plugin al compilar.
const requerir = createRequire(import.meta.url)
const postcss = createRequire(requerir.resolve('vite'))('postcss') as (plugins: unknown[]) => { process(css: string, o: { from: undefined }): Promise<{ css: string }> }
const procesar = async (css: string): Promise<string> => (await postcss([ahorro()]).process(css, { from: undefined })).css.replace(/\s+/g, ' ').trim()

describe('modo ahorro: cuándo se activa', () => {
  const sobrado = { nucleos: 16, memoriaGb: 8, sinGpu: false }

  it('un equipo es justo por pocos núcleos, poca memoria o falta de tarjeta gráfica', () => {
    expect(equipoJusto(sobrado)).toBe(false)
    expect(equipoJusto({ ...sobrado, nucleos: 4 })).toBe(true)
    expect(equipoJusto({ ...sobrado, memoriaGb: 4 })).toBe(true)
    expect(equipoJusto({ ...sobrado, sinGpu: true })).toBe(true)
  })

  it('lo que el navegador no informa no cuenta como justo', () => {
    expect(equipoJusto({ sinGpu: false })).toBe(false)
  })

  it('«auto» sigue al equipo; «si» y «no» mandan', () => {
    expect(debeAhorrar('auto', sobrado)).toBe(false)
    expect(debeAhorrar('auto', { ...sobrado, nucleos: 2 })).toBe(true)
    expect(debeAhorrar('si', sobrado)).toBe(true)
    expect(debeAhorrar('no', { ...sobrado, nucleos: 2 })).toBe(false)
  })

  it('en ahorro las terminales guardan menos historial, nunca más del normal', () => {
    expect(scrollbackTerminal(10_000, false)).toBe(10_000)
    expect(scrollbackTerminal(10_000, true)).toBe(SCROLLBACK_AHORRO)
    expect(scrollbackTerminal(1_000, true)).toBe(1_000)
  })
})

describe('modo ahorro: reglas generadas de las animaciones', () => {
  it('parte solo fuera de paréntesis', () => {
    expect(partir('a 1s cubic-bezier(0.4, 0, 0.2, 1) both, b 2s infinite', ',')).toEqual(['a 1s cubic-bezier(0.4, 0, 0.2, 1) both', 'b 2s infinite'])
    expect(partir('a 1s steps(1, end) infinite', ' ')).toEqual(['a', '1s', 'steps(1, end)', 'infinite'])
  })

  it('encuentra el nombre de los fotogramas clave en cualquier posición', () => {
    expect(nombreDe('ag-girar 0.8s linear infinite')).toBe('ag-girar')
    expect(nombreDe('1.6s ease-in-out 600ms infinite ch-pulso')).toBe('ch-pulso')
    expect(nombreDe('trb-rotar 2.4s linear infinite reverse')).toBe('trb-rotar')
  })

  it('distingue los indicadores de carga de los adornos que giran', () => {
    for (const n of ['girar', 'ag-girar', 'ch-girar', 'ch-girar-arco', 'sudo-girar', 'ag-voz-giro']) expect(esGiro(n), n).toBe(true)
    for (const n of ['cmp-girar', 'trb-girar-borde', 'trb-rotar', 'ag-latido']) expect(esGiro(n), n).toBe(false)
  })

  const css = (valor: string): string | null => declaracionesAhorro(valor)?.map((d) => `${d.prop}: ${d.value}`).join('; ') ?? null

  it('quita lo infinito y deja girar a saltos los indicadores de carga', () => {
    expect(css('ag-brillo 2s linear infinite')).toBe('animation: none')
    expect(css('ag-girar 0.8s linear infinite')).toBe('animation: ag-girar 1.6s steps(8, end) infinite')
  })

  it('las animaciones de entrada duran 1 ms, también la que acompaña a una infinita que se quita', () => {
    expect(css('aparecer 180ms ease-out 60ms both')).toBe('animation-duration: 1ms; animation-delay: 0s')
    expect(css('ch-burbuja-mia var(--muelle-t) var(--muelle) both, ch-pulso 1.6s ease-in-out 600ms infinite')).toBe(
      'animation: ch-burbuja-mia var(--muelle-t) var(--muelle) both; animation-duration: 1ms; animation-delay: 0s'
    )
  })

  it('no acorta la duración si queda una infinita: a 1 ms giraría en cada fotograma', () => {
    expect(css('entrar 200ms both, ag-girar 0.8s linear infinite')).toBe('animation: entrar 200ms both, ag-girar 1.6s steps(8, end) infinite')
    expect(css('entrar 200ms both, ag-cursor 1.05s steps(1, end) infinite')).toBeNull()
  })

  it('no toca `none` ni lo infinito que ya va a saltos', () => {
    expect(css('none')).toBeNull()
    expect(css('ag-cursor 1.05s steps(1, end) infinite')).toBeNull()
  })

  it('prefija cada selector con la clase de la raíz', () => {
    expect(prefijar('.a .b::before')).toBe(':root.ahorro .a .b::before')
    expect(prefijar(':root .a')).toBe(':root.ahorro .a')
    expect(prefijar('html.oscuro .a')).toBe(':root.ahorro.oscuro .a')
  })

  it('añade la regla detrás de la original, con todos sus selectores', async () => {
    const css = await procesar('.a, .b::after { color: red; animation: latir 2s ease-in-out infinite; } .c { animation: aparecer 1s; }')
    expect(css).toBe(
      '.a, .b::after { color: red; animation: latir 2s ease-in-out infinite; } :root.ahorro .a, :root.ahorro .b::after { animation: none !important; } .c { animation: aparecer 1s; } :root.ahorro .c { animation-duration: 1ms !important; animation-delay: 0s !important; }'
    )
  })

  it('respeta la consulta de medios en la que está la regla y no entra en los fotogramas clave', async () => {
    const css = await procesar('@media (min-width: 10px) { .a { animation: girar 700ms linear infinite; } } @keyframes girar { to { transform: rotate(360deg); } }')
    expect(css).toBe('@media (min-width: 10px) { .a { animation: girar 700ms linear infinite; } :root.ahorro .a { animation: girar 1.6s steps(8, end) infinite !important; } } @keyframes girar { to { transform: rotate(360deg); } }')
  })

  it('pasarlo dos veces no duplica las reglas', async () => {
    const una = await procesar('.a { animation: latir 2s infinite; }')
    expect(await procesar(una)).toBe(una)
  })
})
