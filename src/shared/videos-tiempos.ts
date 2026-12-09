import { recorteEfectivo } from './videos-guion'
import { MARCO_DE_ORIGEN, type Clip, type Formato, type Guion, type IntervaloSensible, type TipoMarco, type Tramo } from './videos'

/**
 * Tiempos del video, todo en FOTOGRAMAS ENTEROS (nunca segundos con decimales): así el audio (muestras exactas por fotograma) y el
 * video nunca se desfasan. Funciones puras y probadas (`tests/videos-tiempos.test.ts`).
 */

export const MUESTREO_AUDIO = 48_000
/** Silencio antes y después de la narración dentro de un tramo. */
export const PRE_VOZ_MS = 250
export const POST_VOZ_MS = 450
/** Duración del anillo de cada toque (la secuencia de sprites tiene ese largo). */
export const ANILLO_MS = 600

export const aFotogramas = (ms: number, fps: number): number => Math.round((ms / 1000) * fps)
export const aFotogramasArriba = (ms: number, fps: number): number => Math.ceil((ms / 1000) * fps - 1e-9)
export const aMs = (f: number, fps: number): number => (f * 1000) / fps
/** Muestras de audio de `f` fotogramas: con fps de la lista válida, 48 000 / fps es entero. */
export const muestrasDe = (f: number, fps: number): number => (f * MUESTREO_AUDIO) / fps

export interface ToqueLinea {
  /** Fotograma dentro del segmento. */
  f: number
  x: number
  y: number
}

export interface SegmentoLinea {
  tipo: 'portada' | 'tramo' | 'cierre'
  /** id del tramo o `portada` / `cierre`. */
  id: string
  pasoIndice?: number
  /** Fotograma de inicio en el video final (incluye los solapes de las transiciones). */
  inicioF: number
  duracionF: number
  /** Fotogramas del clip que aporta el tramo (tras velocidad); el resto es el último fotograma congelado. */
  clipF: number
  congelarF: number
  /** Dónde empieza la voz dentro del segmento y cuánto dura (si hay narración). */
  vozInicioF: number
  vozF: number
  toques: ToqueLinea[]
  sensibles: { desdeF: number; hastaF: number }[]
  /** La narración no cabe en el recorte: se congela el último fotograma. */
  avisos: string[]
}

export interface LineaTiempo {
  fps: number
  transicionF: number
  segmentos: SegmentoLinea[]
  totalF: number
  totalMuestras: number
}

export interface EntradaLinea {
  guion: Guion
  clips: readonly Clip[]
  /** Duración de cada narración sintetizada en ms (por id de tramo, `portada` o `cierre`). */
  voz: Readonly<Record<string, number>>
}

/** Toques que se resaltan en un tramo, ya en fotogramas del segmento. */
export function toquesDeTramo(t: Tramo, clip: Pick<Clip, 'eventos' | 'duracionMs'>, fps: number): ToqueLinea[] {
  const { inicioMs, finMs } = recorteEfectivo(t, clip.duracionMs)
  const lista =
    t.toques === 'auto'
      ? clip.eventos.filter((e) => (e.tipo === 'toque' || e.tipo === 'clic') && typeof e.x === 'number' && typeof e.y === 'number').map((e) => ({ ms: e.ms, x: e.x!, y: e.y! }))
      : t.toques
  return lista
    .filter((q) => q.ms >= inicioMs && q.ms <= finMs)
    .map((q) => ({ f: aFotogramas((q.ms - inicioMs) / t.velocidad, fps), x: q.x, y: q.y }))
    .sort((a, b) => a.f - b.f)
}

export function sensiblesDeTramo(t: Tramo, sensibles: readonly IntervaloSensible[], duracionClipMs: number, fps: number, duracionF: number): { desdeF: number; hastaF: number }[] {
  const { inicioMs, finMs } = recorteEfectivo(t, duracionClipMs)
  return sensibles
    .filter((s) => s.hastaMs > inicioMs && s.desdeMs < finMs)
    .map((s) => ({
      desdeF: Math.max(0, aFotogramas((Math.max(s.desdeMs, inicioMs) - inicioMs) / t.velocidad, fps)),
      // Lo congelado tras el final del clip también se tapa si el intervalo llegaba hasta el final.
      hastaF: s.hastaMs >= finMs ? duracionF : Math.min(duracionF, aFotogramasArriba((s.hastaMs - inicioMs) / t.velocidad, fps))
    }))
    .filter((s) => s.hastaF > s.desdeF)
}

/**
 * Línea de tiempo del video. Cada segmento dura lo que pide su recorte (a su velocidad) o lo que pide su narración, lo que sea más
 * largo; si la narración es más larga, el último fotograma se congela. Las transiciones solapan el final de un segmento con el inicio
 * del siguiente (`xfade`): la voz de cada segmento empieza cuando acaba la transición de entrada y termina antes de la de salida.
 */
export function calcularLinea({ guion, clips, voz }: EntradaLinea): LineaTiempo {
  const fps = guion.resolucion.fps
  const preF = aFotogramasArriba(PRE_VOZ_MS, fps)
  const postF = aFotogramasArriba(POST_VOZ_MS, fps)
  let transicionF = aFotogramas(guion.transicionMs, fps)
  const crudos: Omit<SegmentoLinea, 'inicioF' | 'duracionF' | 'congelarF' | 'vozInicioF' | 'sensibles'>[] = []
  const pendientes: { sensibles?: (dF: number) => { desdeF: number; hastaF: number }[]; minimoF: number; vozMs: number }[] = []

  if (guion.portada) {
    crudos.push({ tipo: 'portada', id: 'portada', clipF: 0, vozF: 0, toques: [], avisos: [] })
    pendientes.push({ minimoF: aFotogramas(guion.portada.duracionMs, fps), vozMs: guion.portada.narracion?.trim() ? (voz.portada ?? 0) : 0 })
  }
  guion.pasos.forEach((p, pasoIndice) => {
    for (const t of p.tramos) {
      const clip = clips.find((c) => c.id === t.clip)
      if (!clip) throw new Error(`El tramo ${t.id} usa el clip ${t.clip}, que no existe.`)
      const { inicioMs, finMs } = recorteEfectivo(t, clip.duracionMs)
      const clipF = Math.max(1, aFotogramas((finMs - inicioMs) / t.velocidad, fps))
      crudos.push({ tipo: 'tramo', id: t.id, pasoIndice, clipF, vozF: 0, toques: toquesDeTramo(t, clip, fps), avisos: [] })
      pendientes.push({ minimoF: clipF, vozMs: t.narracion.trim() ? (voz[t.id] ?? 0) : 0, sensibles: (dF) => sensiblesDeTramo(t, clip.sensibles, clip.duracionMs, fps, dF) })
    }
  })
  if (guion.cierre) {
    crudos.push({ tipo: 'cierre', id: 'cierre', clipF: 0, vozF: 0, toques: [], avisos: [] })
    pendientes.push({ minimoF: aFotogramas(guion.cierre.duracionMs, fps), vozMs: guion.cierre.narracion?.trim() ? (voz.cierre ?? 0) : 0 })
  }
  if (crudos.length < 2) transicionF = 0

  const segmentos: SegmentoLinea[] = []
  let inicioF = 0
  crudos.forEach((c, i) => {
    const pend = pendientes[i]!
    const ultimo = i === crudos.length - 1
    const vozF = pend.vozMs > 0 ? aFotogramasArriba(pend.vozMs, fps) : 0
    const vozInicioF = vozF ? Math.max(preF, i > 0 ? transicionF : 0) : 0
    const necesario = vozF ? vozInicioF + vozF + postF + (ultimo ? 0 : transicionF) : 0
    // Un segmento tiene que durar al menos dos transiciones (entrada y salida) para que xfade no se coma el anterior.
    const duracionF = Math.max(pend.minimoF, necesario, 2 * transicionF + 1, 1)
    const congelarF = c.tipo === 'tramo' ? Math.max(0, duracionF - c.clipF) : 0
    const avisos = [...c.avisos]
    if (c.tipo === 'tramo' && congelarF > aFotogramas(300, fps) && vozF) avisos.push(`La narración dura más que el recorte: se congela el último fotograma ${(congelarF / fps).toFixed(1)} s.`)
    segmentos.push({ ...c, inicioF, duracionF, congelarF, vozInicioF, vozF, sensibles: pend.sensibles?.(duracionF) ?? [], avisos })
    inicioF += duracionF - (ultimo ? 0 : transicionF)
  })
  const totalF = segmentos.length ? segmentos.at(-1)!.inicioF + segmentos.at(-1)!.duracionF : 0
  return { fps, transicionF, segmentos, totalF, totalMuestras: muestrasDe(totalF, fps) }
}

// ── Disposición de las capas ──────────────────────────────────────────────────────────────────────────

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface Disposicion {
  ancho: number
  alto: number
  formato: Formato
  marco: TipoMarco
  /** `lateral`: panel de pasos a un lado y el clip al otro; `amplio`: banda arriba y el clip grande debajo. */
  modo: 'lateral' | 'amplio'
  /** Dónde va el clip (la pantalla del dispositivo o el contenido de la ventana). */
  pantalla: Rect
  /** Radios de las esquinas de la pantalla: [sup-izq, sup-der, inf-der, inf-izq]. */
  radios: [number, number, number, number]
  /** Caja exterior del marco (bisel o ventana con su barra). */
  marcoCaja: Rect
  marcoRadio: number
  /** Alto de la barra de título (navegador y ventana). */
  barra: number
  panel: Rect
  subtitulo: Rect
  /** Unidad de escala (1 = diseño a 1440 px de lado corto). */
  u: number
}

const par = (n: number): number => Math.max(2, Math.round(n / 2) * 2)

/** Encaja un clip de proporción `aspecto` (ancho/alto) en una caja, centrado. */
function encajar(caja: Rect, aspecto: number): Rect {
  let w = caja.w
  let h = w / aspecto
  if (h > caja.h) {
    h = caja.h
    w = h * aspecto
  }
  w = par(w)
  h = par(h)
  return { x: Math.round(caja.x + (caja.w - w) / 2), y: Math.round(caja.y + (caja.h - h) / 2), w, h }
}

export function marcoDe(marco: TipoMarco | 'auto', clip: Pick<Clip, 'origen' | 'marco'>): TipoMarco {
  return marco === 'auto' ? (clip.marco ?? MARCO_DE_ORIGEN[clip.origen]) : marco
}

/**
 * Coloca pantalla, marco, panel de pasos y subtítulo para una salida `ancho×alto` y un clip de proporción `aspecto`. Números enteros
 * (pares donde ffmpeg escala), los mismos para el HTML de las capas y para los filtros de ffmpeg.
 */
export function disposicion(ancho: number, alto: number, marco: TipoMarco, aspecto: number): Disposicion {
  const formato: Formato = ancho >= alto ? 'horizontal' : 'vertical'
  const u = Math.min(ancho, alto) / 1440
  const conBarra = marco === 'navegador' || marco === 'ventana'
  const barra = conBarra ? Math.round((marco === 'navegador' ? 64 : 52) * u) : 0
  const bisel = marco === 'celular' ? Math.round(22 * u) : conBarra ? Math.round(2 * u) : 0
  let caja: Rect
  let panel: Rect
  let subtitulo: Rect
  let modo: 'lateral' | 'amplio'
  if (formato === 'horizontal' && aspecto < 1.05) {
    modo = 'lateral'
    const altoMax = alto * 0.82
    const anchoZona = ancho * 0.42
    caja = { x: ancho * 0.52 + (anchoZona - Math.min(anchoZona, altoMax * aspecto)) / 2, y: (alto - altoMax) / 2, w: Math.min(anchoZona, altoMax * aspecto), h: altoMax }
    panel = { x: Math.round(ancho * 0.06), y: Math.round(alto * 0.13), w: Math.round(ancho * 0.42), h: Math.round(alto * 0.5) }
    subtitulo = { x: panel.x, y: Math.round(alto * 0.7), w: panel.w, h: Math.round(alto * 0.2) }
  } else if (formato === 'horizontal') {
    modo = 'amplio'
    const banda = alto * 0.2
    caja = { x: ancho * 0.06, y: banda, w: ancho * 0.88, h: alto - banda - alto * 0.05 }
    panel = { x: Math.round(ancho * 0.06), y: Math.round(alto * 0.045), w: Math.round(ancho * 0.88), h: Math.round(banda - alto * 0.06) }
    subtitulo = { x: Math.round(ancho * 0.14), y: Math.round(alto * 0.8), w: Math.round(ancho * 0.72), h: Math.round(alto * 0.15) }
  } else {
    modo = 'amplio'
    const banda = alto * 0.17
    const pie = alto * 0.17
    caja = { x: ancho * 0.07, y: banda, w: ancho * 0.86, h: alto - banda - pie }
    panel = { x: Math.round(ancho * 0.07), y: Math.round(alto * 0.04), w: Math.round(ancho * 0.86), h: Math.round(banda - alto * 0.05) }
    subtitulo = { x: Math.round(ancho * 0.06), y: Math.round(alto - pie + alto * 0.015), w: Math.round(ancho * 0.88), h: Math.round(pie - alto * 0.04) }
  }
  // La caja incluye el marco: se descuenta para que la pantalla conserve la proporción del clip.
  const interior: Rect = { x: caja.x + bisel, y: caja.y + bisel + barra, w: caja.w - 2 * bisel, h: caja.h - 2 * bisel - barra }
  const pantalla = encajar(interior, aspecto)
  const marcoCaja: Rect = { x: pantalla.x - bisel, y: pantalla.y - bisel - barra, w: pantalla.w + 2 * bisel, h: pantalla.h + 2 * bisel + barra }
  const radioPantalla = marco === 'celular' ? Math.round(pantalla.w * 0.075) : Math.round(14 * u)
  const radios: [number, number, number, number] = conBarra ? [0, 0, radioPantalla, radioPantalla] : [radioPantalla, radioPantalla, radioPantalla, radioPantalla]
  return { ancho, alto, formato, marco, modo, pantalla, radios, marcoCaja, marcoRadio: radioPantalla + bisel, barra, panel, subtitulo, u }
}

/** Posición del anillo en la salida: el centro del toque menos la mitad del sprite. */
export function posicionToque(d: Disposicion, q: Pick<ToqueLinea, 'x' | 'y'>, sprite: number): { x: number; y: number } {
  return { x: Math.round(d.pantalla.x + q.x * d.pantalla.w - sprite / 2), y: Math.round(d.pantalla.y + q.y * d.pantalla.h - sprite / 2) }
}

/** Lado del sprite del anillo para una disposición (escala con la pantalla). */
export const ladoAnillo = (d: Disposicion): number => par(Math.max(96, Math.min(d.pantalla.w, d.pantalla.h) * 0.22))

// ── Subtítulos por frases ─────────────────────────────────────────────────────────────────────────────────

/** Un trozo del subtítulo y los fotogramas del segmento en que se ve (`hastaF` excluido). */
export interface FraseSubtitulo {
  texto: string
  desdeF: number
  hastaF: number
}

/** Parte `texto` en n trozos de longitud parecida, cortando solo entre palabras. */
function partirPalabras(texto: string, max: number): string[] {
  const palabras = texto.split(/\s+/).filter(Boolean)
  const n = Math.max(1, Math.ceil(texto.length / max))
  const objetivo = texto.length / n
  const trozos: string[] = []
  let actual = ''
  for (const p of palabras) {
    const junto = actual ? `${actual} ${p}` : p
    // Corta cuando pasarse del objetivo queda más lejos que quedarse corto (y nunca por encima de `max` si se puede evitar).
    if (actual && trozos.length < n - 1 && (junto.length > max || Math.abs(junto.length - objetivo) > Math.abs(actual.length - objetivo))) {
      trozos.push(actual)
      actual = p
    } else actual = junto
  }
  if (actual) trozos.push(actual)
  return trozos
}

/**
 * Trocea la narración en subtítulos de hasta `max` caracteres (≈ 2 líneas): primero por frases, luego por comas o punto y coma, y si
 * aún no cabe, entre palabras en trozos parecidos. Un trozo muy corto (< 40 % del máximo) se junta con el siguiente si caben.
 */
export function trocearSubtitulo(texto: string, max: number): string[] {
  const limpio = texto.replace(/\s+/g, ' ').trim()
  if (!limpio) return []
  const m = Math.max(20, Math.floor(max))
  const piezas: string[] = []
  for (const frase of limpio.split(/(?<=[.!?…])\s+/)) {
    if (frase.length <= m) {
      piezas.push(frase)
      continue
    }
    let actual = ''
    for (const parte of frase.split(/(?<=[,;:])\s+/)) {
      const junto = actual ? `${actual} ${parte}` : parte
      if (junto.length <= m) actual = junto
      else {
        if (actual) piezas.push(actual)
        if (parte.length <= m) actual = parte
        else {
          const sub = partirPalabras(parte, m)
          actual = sub.pop() ?? ''
          piezas.push(...sub)
        }
      }
    }
    if (actual) piezas.push(actual)
  }
  const unidas: string[] = []
  for (const p of piezas) {
    const previa = unidas.at(-1)
    if (previa !== undefined && previa.length < m * 0.4 && previa.length + 1 + p.length <= m) unidas[unidas.length - 1] = `${previa} ${p}`
    else unidas.push(p)
  }
  return unidas
}

/**
 * Reparte las frases sobre la voz del segmento en proporción a su longitud (la voz lee a ritmo casi constante). La primera se ve desde
 * el inicio del segmento y la última hasta el final, para que nunca quede el recuadro vacío mientras hay narración.
 */
export function frasesSubtitulo(texto: string, max: number, seg: Pick<SegmentoLinea, 'duracionF' | 'vozInicioF' | 'vozF'>): FraseSubtitulo[] {
  const trozos = trocearSubtitulo(texto, max)
  if (!trozos.length || seg.duracionF <= 0) return []
  if (trozos.length === 1 || seg.vozF <= 0) return [{ texto: trozos.join(' '), desdeF: 0, hastaF: seg.duracionF }]
  const total = trozos.reduce((s, t) => s + t.length + 1, 0)
  const frases: FraseSubtitulo[] = []
  let acumulado = 0
  for (const [i, t] of trozos.entries()) {
    const desdeF = i === 0 ? 0 : Math.round(seg.vozInicioF + (seg.vozF * acumulado) / total)
    acumulado += t.length + 1
    const hastaF = i === trozos.length - 1 ? seg.duracionF : Math.round(seg.vozInicioF + (seg.vozF * acumulado) / total)
    frases.push({ texto: t, desdeF: Math.min(desdeF, seg.duracionF), hastaF: Math.min(Math.max(hastaF, desdeF + 1), seg.duracionF) })
  }
  return frases.filter((f) => f.hastaF > f.desdeF)
}
