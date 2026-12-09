import { describe, expect, it } from 'vitest'
import { analizarRangos, analizarRotacion, esValorCredencial, eventoDeGesto, LectorGetevent, rechazoCodificador, rotar, tamanosScreenrecord, tiempoEnClip, unionesEnClip, unirEventos } from '../src/shared/videos-eventos'

describe('screenrecord', () => {
  it('tamaños con la proporción de la pantalla, de mayor a menor, múltiplos de 8', () => {
    const t = tamanosScreenrecord(1080, 2340)
    expect(t[0]).toEqual({ ancho: 1080, alto: 2336 })
    expect(t[1]).toEqual({ ancho: 880, alto: 1920 })
    for (const x of t) {
      expect(x.ancho % 8).toBe(0)
      expect(Math.abs(x.ancho / x.alto - 1080 / 2340)).toBeLessThan(0.01)
    }
  })

  it('detecta el rechazo del codificador', () => {
    expect(rechazoCodificador('ERROR: unable to configure video/avc codec at 1080x2340 (err=-22)\nWARNING: failed at 1080x2340, retrying at 720x1280')).toBe(true)
    expect(rechazoCodificador('')).toBe(false)
  })
})

const P = `add device 1: /dev/input/event5
  name:     "fts_ts"
  events:
    ABS (0003): 0035  : value 0, min 0, max 10799, fuzz 0, flat 0, resolution 0
                0036  : value 0, min 0, max 23399, fuzz 0, flat 0, resolution 0
add device 2: /dev/input/event2
  name:     "gpio-keys"`

describe('getevent', () => {
  it('rangos del panel táctil y rotación', () => {
    expect(analizarRangos(P)).toEqual({ dispositivo: '/dev/input/event5', maxX: 10799, maxY: 23399 })
    expect(analizarRotacion('  SurfaceOrientation: 1')).toBe(1)
    expect(analizarRotacion('mCurrentRotation=ROTATION_270')).toBe(3)
    expect(rotar(0.2, 0.3, 1)).toEqual({ x: 0.3, y: 0.8 })
  })

  it('lee un toque y un deslizamiento y alinea el reloj por el menor retraso', () => {
    const r = analizarRangos(P)!
    const l = new LectorGetevent(r)
    const lineas: [string, number][] = [
      ['[  100.000000] /dev/input/event5: EV_ABS       ABS_MT_TRACKING_ID   00000012', 5_000_080],
      ['[  100.000000] /dev/input/event5: EV_ABS       ABS_MT_POSITION_X    0000151f', 5_000_060],
      ['[  100.000000] /dev/input/event5: EV_ABS       ABS_MT_POSITION_Y    00002db3', 5_000_070],
      ['[  100.000000] /dev/input/event5: EV_SYN       SYN_REPORT           00000000', 5_000_050],
      ['[  100.080000] /dev/input/event5: EV_ABS       ABS_MT_TRACKING_ID   ffffffff', 5_000_140]
    ]
    let g
    for (const [x, t] of lineas) g = l.alimentar(x, t) ?? g
    expect(g).toBeDefined()
    // desfase = min(llegada − marca) = 5_000_050 − 100_000
    expect(g!.inicio).toBe(5_000_050)
    expect(g!.x0).toBeCloseTo(0x151f / 10799, 5)
    expect(g!.y0).toBeCloseTo(0x2db3 / 23399, 5)
    const e = eventoDeGesto(g!, 4_999_000)
    expect(e).toMatchObject({ tipo: 'toque', ms: 1050, fuente: 'manual' })
    expect(eventoDeGesto({ inicio: 10, fin: 400, x0: 0.5, y0: 0.8, x1: 0.5, y1: 0.3 }, 0).tipo).toBe('deslizar')
  })

  it('ignora otros dispositivos', () => {
    const l = new LectorGetevent({ dispositivo: '/dev/input/event5', maxX: 100, maxY: 100 })
    expect(l.alimentar('[  1.0] /dev/input/event2: EV_KEY       KEY_VOLUMEDOWN       DOWN', 1)).toBeUndefined()
  })
})

describe('sensibles y unión de eventos', () => {
  it('valor de credencial (sin falsos positivos cortos)', () => {
    expect(esValorCredencial('Clave2024!', ['Clave2024!'])).toBe(true)
    expect(esValorCredencial('hola', ['abc'])).toBe(false)
    expect(esValorCredencial('', ['Clave2024!'])).toBe(false)
  })

  it('un toque de la IA visto también por getevent queda una sola vez', () => {
    const u = unirEventos([
      { tipo: 'toque', ms: 1000, x: 0.5, y: 0.5, fuente: 'manual' },
      { tipo: 'toque', ms: 980, x: 0.51, y: 0.5, fuente: 'herramienta' },
      { tipo: 'toque', ms: 3000, x: 0.1, y: 0.1, fuente: 'manual' }
    ])
    expect(u).toHaveLength(2)
    expect(u[0]!.fuente).toBe('herramienta')
  })
})

describe('grabación en varias partes (Android, 180 s por parte)', () => {
  // Medido en un teléfono real: la 2.ª parte empezó a grabar a los 180 548 ms del reloj y la 1.ª duró ~179 950 ms.
  const inicios = [0, 180_548]
  const duraciones = [179_950, 15_200]

  it('con una sola parte no cambia nada', () => {
    expect(tiempoEnClip(10_558, [0], [195_000])).toBe(10_558)
    expect(tiempoEnClip(-40, [0], [195_000])).toBe(-40)
    expect(unionesEnClip([195_000])).toEqual([])
  })

  it('antes de la unión el tiempo es el del reloj; después se descuenta el hueco entre partes', () => {
    expect(tiempoEnClip(10_558, inicios, duraciones)).toBe(10_558)
    // 189 218 ms de reloj = 8670 ms dentro de la 2.ª parte → 179 950 + 8670 (598 ms antes que el reloj).
    expect(tiempoEnClip(189_218, inicios, duraciones)).toBe(188_620)
    expect(unionesEnClip(duraciones)).toEqual([179_950])
  })

  it('lo que cae en el hueco va a la unión, y el final no se acota', () => {
    expect(tiempoEnClip(180_300, inicios, duraciones)).toBe(179_950)
    expect(tiempoEnClip(180_548 + 20_000, inicios, duraciones)).toBe(179_950 + 20_000)
  })

  it('tres partes, y una que no se pudo traer (dura 0)', () => {
    expect(tiempoEnClip(365_000, [0, 180_500, 361_000], [179_900, 179_800, 30_000])).toBe(179_900 + 179_800 + 4000)
    expect(unionesEnClip([179_900, 179_800, 30_000])).toEqual([179_900, 359_700])
    expect(tiempoEnClip(365_000, [0, 180_500, 361_000], [179_900, 0, 30_000])).toBe(179_900 + 4000)
    expect(tiempoEnClip(200_000, [0, 180_500, 361_000], [179_900, 0, 30_000])).toBe(179_900)
  })
})
