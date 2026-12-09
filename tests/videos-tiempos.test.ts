import { describe, expect, it } from 'vitest'
import { guionVacio, type Clip, type Guion } from '../src/shared/videos'
import { calcularLinea, disposicion, frasesSubtitulo, muestrasDe, posicionToque, toquesDeTramo, trocearSubtitulo } from '../src/shared/videos-tiempos'
import { maxCaracteresSubtitulo } from '../src/shared/videos-capas'

const clip = (id: string, duracionMs: number, extra: Partial<Clip> = {}): Clip => ({
  id,
  origen: 'android',
  nombre: id,
  creado: 0,
  archivo: `${id}.mp4`,
  ancho: 888,
  alto: 1920,
  fps: 30,
  fotogramas: Math.round((duracionMs / 1000) * 30),
  duracionMs,
  huella: 'h',
  marco: 'celular',
  eventos: [],
  sensibles: [],
  avisos: [],
  ...extra
})

const guion = (over: Partial<Guion> = {}): Guion => ({
  ...guionVacio('Prueba'),
  portada: undefined,
  cierre: undefined,
  transicionMs: 0,
  pasos: [
    { id: 'p1', titulo: 'Uno', tramos: [{ id: 'a', clip: 'c1', inicioMs: 1000, finMs: 4000, velocidad: 1, narracion: 'hola', toques: 'auto' }] },
    { id: 'p2', titulo: 'Dos', tramos: [{ id: 'b', clip: 'c1', inicioMs: 4000, finMs: 8000, velocidad: 2, narracion: '', toques: 'auto' }] }
  ],
  ...over
})

describe('calcularLinea', () => {
  it('sin transiciones: segmentos seguidos y audio con muestras exactas', () => {
    const l = calcularLinea({ guion: guion(), clips: [clip('c1', 10_000)], voz: { a: 1000 } })
    expect(l.segmentos.map((s) => [s.inicioF, s.duracionF])).toEqual([
      [0, 90],
      [90, 60]
    ])
    expect(l.totalF).toBe(150)
    expect(l.totalMuestras).toBe(240_000)
    expect(Number.isInteger(l.totalMuestras)).toBe(true)
  })

  it('la narración larga alarga el tramo y congela el último fotograma', () => {
    const l = calcularLinea({ guion: guion(), clips: [clip('c1', 10_000)], voz: { a: 5000 } })
    const a = l.segmentos[0]!
    // 250 ms antes (8 f) + 5 s (150 f) + 450 ms después (14 f) = 172 f > 90 f del recorte
    expect(a.duracionF).toBe(172)
    expect(a.congelarF).toBe(172 - 90)
    expect(a.vozInicioF).toBe(8)
    expect(a.avisos[0]).toMatch(/congela/)
  })

  it('con transiciones: los segmentos se solapan y la voz evita los fundidos', () => {
    const g = guion({ transicionMs: 400, portada: { titulo: 'P', duracionMs: 2000 }, cierre: { titulo: 'C', duracionMs: 2000 } })
    const l = calcularLinea({ guion: g, clips: [clip('c1', 10_000)], voz: { a: 1000 } })
    expect(l.transicionF).toBe(12)
    const [p, a, b, c] = l.segmentos
    expect(a!.inicioF).toBe(p!.inicioF + p!.duracionF - 12)
    expect(b!.inicioF).toBe(a!.inicioF + a!.duracionF - 12)
    expect(l.totalF).toBe(c!.inicioF + c!.duracionF)
    // La voz empieza tras el fundido de entrada y acaba antes del de salida.
    expect(a!.vozInicioF).toBeGreaterThanOrEqual(12)
    expect(a!.vozInicioF + a!.vozF).toBeLessThanOrEqual(a!.duracionF - 12)
  })

  it('el mismo guion da siempre la misma línea', () => {
    const e = { guion: guion({ transicionMs: 400 }), clips: [clip('c1', 10_000)], voz: { a: 1234 } }
    expect(calcularLinea(e)).toEqual(calcularLinea(e))
  })

  it('falla si un tramo usa un clip que no existe', () => {
    expect(() => calcularLinea({ guion: guion(), clips: [], voz: {} })).toThrow(/no existe/)
  })
})

describe('toques', () => {
  it('auto toma toques y clics del recorte y los pasa a fotogramas con la velocidad', () => {
    const c = clip('c1', 10_000, {
      eventos: [
        { tipo: 'toque', ms: 500, x: 0.1, y: 0.1, fuente: 'manual' },
        { tipo: 'toque', ms: 5000, x: 0.5, y: 0.6, fuente: 'herramienta' },
        { tipo: 'clic', ms: 7000, x: 0.2, y: 0.3, fuente: 'manual' },
        { tipo: 'marcador', ms: 6000, fuente: 'manual' }
      ]
    })
    const q = toquesDeTramo({ id: 'b', clip: 'c1', inicioMs: 4000, finMs: 8000, velocidad: 2, narracion: '', toques: 'auto' }, c, 30)
    expect(q).toEqual([
      { f: 15, x: 0.5, y: 0.6 },
      { f: 45, x: 0.2, y: 0.3 }
    ])
  })

  it('posición en la salida centrada en el toque', () => {
    const d = disposicion(2560, 1440, 'celular', 888 / 1920)
    const p = posicionToque(d, { x: 0.5, y: 0.5 }, 200)
    expect(p.x + 100).toBe(Math.round(d.pantalla.x + d.pantalla.w / 2))
    expect(p.y + 100).toBe(Math.round(d.pantalla.y + d.pantalla.h / 2))
  })
})

describe('disposicion', () => {
  it('celular en 16:9: lateral, proporción del clip y dentro del cuadro', () => {
    const d = disposicion(2560, 1440, 'celular', 888 / 1920)
    expect(d.modo).toBe('lateral')
    expect(Math.abs(d.pantalla.w / d.pantalla.h - 888 / 1920)).toBeLessThan(0.01)
    expect(d.pantalla.w % 2).toBe(0)
    expect(d.pantalla.h % 2).toBe(0)
    expect(d.marcoCaja.x + d.marcoCaja.w).toBeLessThanOrEqual(2560)
    expect(d.marcoCaja.y + d.marcoCaja.h).toBeLessThanOrEqual(1440)
    expect(d.panel.x + d.panel.w).toBeLessThan(d.marcoCaja.x)
  })

  it('navegador ancho en 16:9: amplio con barra; en 9:16 cabe debajo de la banda', () => {
    const h = disposicion(2560, 1440, 'navegador', 1440 / 900)
    expect(h.modo).toBe('amplio')
    expect(h.barra).toBeGreaterThan(0)
    expect(h.pantalla.y).toBe(h.marcoCaja.y + h.barra + Math.round(2 * h.u))
    const v = disposicion(1440, 2560, 'celular', 888 / 1920)
    expect(v.formato).toBe('vertical')
    expect(v.pantalla.y).toBeGreaterThan(v.panel.y + v.panel.h - 1)
    expect(v.pantalla.y + v.pantalla.h).toBeLessThanOrEqual(v.subtitulo.y)
  })

  it('las muestras por fotograma son enteras en todos los fps válidos', () => {
    for (const fps of [24, 25, 30, 50, 60]) expect(Number.isInteger(muestrasDe(7, fps))).toBe(true)
  })
})

describe('subtítulos por frases', () => {
  const narracion =
    'Escribe el importe de la cuenta. En este ejemplo, la cuenta del restaurante es de cuatrocientos cincuenta. Toca el cuatro, después el cinco y por último el cero. El número aparece en la parte de arriba de la pantalla.'

  it('trocea por frases sin pasar del máximo y sin perder palabras', () => {
    const t = trocearSubtitulo(narracion, 70)
    expect(t.length).toBeGreaterThan(2)
    for (const x of t) expect(x.length).toBeLessThanOrEqual(70)
    expect(t.join(' ')).toBe(narracion)
    expect(t[0]).toBe('Escribe el importe de la cuenta.')
  })

  it('una frase larga sin comas se parte entre palabras en trozos parecidos', () => {
    const larga = 'uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciseis diecisiete dieciocho'
    const t = trocearSubtitulo(larga, 50)
    expect(t.length).toBe(3)
    for (const x of t) expect(x.length).toBeLessThanOrEqual(50)
    expect(t.join(' ')).toBe(larga)
  })

  it('junta frases muy cortas y deja vacío lo vacío', () => {
    expect(trocearSubtitulo('Hola. Toca aquí.', 80)).toEqual(['Hola. Toca aquí.'])
    expect(trocearSubtitulo('   ', 80)).toEqual([])
  })

  it('reparte las frases sobre la voz, sin huecos, del inicio al final del segmento', () => {
    const f = frasesSubtitulo(narracion, 70, { duracionF: 600, vozInicioF: 12, vozF: 560 })
    expect(f[0]!.desdeF).toBe(0)
    expect(f.at(-1)!.hastaF).toBe(600)
    for (let i = 1; i < f.length; i++) expect(f[i]!.desdeF).toBe(f[i - 1]!.hastaF)
    // Proporcional a la longitud: la frase más larga dura más.
    const larga = f.reduce((a, b) => (b.texto.length > a.texto.length ? b : a))
    const corta = f.reduce((a, b) => (b.texto.length < a.texto.length ? b : a))
    expect(larga.hastaF - larga.desdeF).toBeGreaterThan(corta.hastaF - corta.desdeF)
    expect(frasesSubtitulo('Corta.', 70, { duracionF: 90, vozInicioF: 0, vozF: 30 })).toEqual([{ texto: 'Corta.', desdeF: 0, hastaF: 90 }])
  })

  it('el máximo de caracteres depende del recuadro y cabe en 2 líneas', () => {
    const lateral = disposicion(2560, 1440, 'celular', 880 / 1920)
    const vertical = disposicion(1080, 1920, 'celular', 880 / 1920)
    expect(maxCaracteresSubtitulo(lateral)).toBeGreaterThan(50)
    expect(maxCaracteresSubtitulo(lateral)).toBeLessThan(110)
    expect(maxCaracteresSubtitulo(vertical)).toBeGreaterThan(24)
  })
})
