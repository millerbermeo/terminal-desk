import type { EventoClip } from './videos'

/**
 * Registro de eventos durante una grabación: toques manuales en Android (`getevent -lt`), tamaños que acepta `screenrecord` y la
 * detección de texto sensible. Puro y probado (`tests/videos-eventos.test.ts`).
 */

// ── screenrecord ──────────────────────────────────────────────────────────────────────────────────────

/**
 * Tamaños a probar con `screenrecord --size`, de mayor a menor y SIEMPRE con la proporción de la pantalla (si el codificador rechaza la
 * nativa, screenrecord cae solo a 720x1280 y deforma la imagen; medido en un Redmi con Android 16: tope de 1920 en el lado largo).
 */
export function tamanosScreenrecord(ancho: number, alto: number): { ancho: number; alto: number }[] {
  const largo = Math.max(ancho, alto)
  const salida: { ancho: number; alto: number }[] = []
  const vistos = new Set<string>()
  for (const tope of [largo, 1920, 1600, 1280, 960]) {
    if (tope > largo) continue
    const k = tope / largo
    const a = Math.max(8, Math.floor((ancho * k) / 8) * 8)
    const h = Math.max(8, Math.floor((alto * k) / 8) * 8)
    const clave = `${a}x${h}`
    if (vistos.has(clave)) continue
    vistos.add(clave)
    salida.push({ ancho: a, alto: h })
  }
  return salida
}

/** El codificador del teléfono no acepta ese tamaño (screenrecord lo dice así y vuelve a intentarlo en 720x1280). */
export const rechazoCodificador = (salida: string): boolean => /unable to configure video\/avc codec|failed at \d+x\d+/i.test(salida)

// ── getevent ──────────────────────────────────────────────────────────────────────────────────────────

export interface RangoTactil {
  dispositivo: string
  maxX: number
  maxY: number
}

/** `getevent -p`: el dispositivo táctil (el que tiene ABS_MT_POSITION_X/Y) y sus máximos. */
export function analizarRangos(salida: string): RangoTactil | undefined {
  for (const bloque of salida.split(/(?=^add device)/m)) {
    const disp = bloque.match(/^add device \d+:\s*(\S+)/)?.[1]
    const x = bloque.match(/(?:0035|ABS_MT_POSITION_X)\s*:\s*value -?\d+, min -?\d+, max (\d+)/)
    const y = bloque.match(/(?:0036|ABS_MT_POSITION_Y)\s*:\s*value -?\d+, min -?\d+, max (\d+)/)
    if (disp && x && y) return { dispositivo: disp, maxX: Number(x[1]), maxY: Number(y[1]) }
  }
  return undefined
}

/** Rotación de la pantalla (0–3) de `dumpsys input` (SurfaceOrientation) o `dumpsys window` (mRotation / rotation=). */
export function analizarRotacion(salida: string): 0 | 1 | 2 | 3 {
  const m = salida.match(/SurfaceOrientation:\s*(\d)/) ?? salida.match(/mCurrentRotation=(?:ROTATION_)?(\d+)/) ?? salida.match(/\brotation=(\d)/)
  const r = m ? Number(m[1]) : 0
  return (r === 90 ? 1 : r === 180 ? 2 : r === 270 ? 3 : r >= 0 && r <= 3 ? r : 0) as 0 | 1 | 2 | 3
}

/** Coordenadas del panel táctil (siempre en la orientación natural) → coordenadas de la pantalla tal como se graba. */
export function rotar(x: number, y: number, rotacion: 0 | 1 | 2 | 3): { x: number; y: number } {
  if (rotacion === 1) return { x: y, y: 1 - x }
  if (rotacion === 2) return { x: 1 - x, y: 1 - y }
  if (rotacion === 3) return { x: 1 - y, y: x }
  return { x, y }
}

export interface Gesto {
  /** ms en el reloj del equipo (alineado). */
  inicio: number
  fin: number
  x0: number
  y0: number
  x1: number
  y1: number
}

const LINEA = /^\[\s*(\d+\.\d+)\]\s+(\S+):\s+(EV_\w+)\s+(\w+)\s+(\w+)/

/**
 * Lee `getevent -lt` en vivo. El reloj del teléfono (monotónico) no es el del equipo: se alinea con el menor retraso observado entre la
 * marca del teléfono y la llegada de la línea al equipo (adb entrega en decenas de ms, así que el mínimo es una cota muy ajustada).
 */
export class LectorGetevent {
  private desfase = Number.POSITIVE_INFINITY
  private abajo = false
  private actual?: { t0: number; t1: number; x0?: number; y0?: number; x?: number; y?: number }
  private x?: number
  private y?: number

  constructor(private readonly rango: RangoTactil, private readonly rotacion: 0 | 1 | 2 | 3 = 0) {}

  /** Alimenta una línea con la hora del equipo a la que llegó; devuelve el gesto si con ella termina uno. */
  alimentar(linea: string, msEquipo: number): Gesto | undefined {
    const m = linea.match(LINEA)
    if (!m) return undefined
    const [, ts, disp, tipo, codigo, valor] = m as unknown as [string, string, string, string, string, string]
    if (disp.replace(/:$/, '') !== this.rango.dispositivo) return undefined
    const msTel = Number(ts) * 1000
    this.desfase = Math.min(this.desfase, msEquipo - msTel)
    // Se guardan marcas del teléfono y se alinean al emitir el gesto (con el menor retraso visto hasta entonces).
    const t = msTel
    if (tipo === 'EV_ABS' && codigo === 'ABS_MT_POSITION_X') this.x = parseInt(valor, 16) / this.rango.maxX
    else if (tipo === 'EV_ABS' && codigo === 'ABS_MT_POSITION_Y') this.y = parseInt(valor, 16) / this.rango.maxY
    else if ((tipo === 'EV_ABS' && codigo === 'ABS_MT_TRACKING_ID' && valor !== 'ffffffff') || (tipo === 'EV_KEY' && codigo === 'BTN_TOUCH' && valor === 'DOWN')) {
      if (!this.abajo) {
        this.abajo = true
        this.actual = { t0: t, t1: t }
      }
    } else if ((tipo === 'EV_ABS' && codigo === 'ABS_MT_TRACKING_ID' && valor === 'ffffffff') || (tipo === 'EV_KEY' && codigo === 'BTN_TOUCH' && valor === 'UP')) {
      if (this.abajo && this.actual) {
        this.abajo = false
        const a = this.actual
        this.actual = undefined
        if (a.x0 === undefined || a.y0 === undefined) return undefined
        const p0 = rotar(a.x0, a.y0, this.rotacion)
        const p1 = rotar(a.x ?? a.x0, a.y ?? a.y0, this.rotacion)
        return { inicio: Math.round(a.t0 + this.desfase), fin: Math.round(t + this.desfase), x0: p0.x, y0: p0.y, x1: p1.x, y1: p1.y }
      }
    } else if (tipo === 'EV_SYN' && codigo === 'SYN_REPORT' && this.abajo && this.actual && this.x !== undefined && this.y !== undefined) {
      if (this.actual.x0 === undefined) {
        this.actual.x0 = this.x
        this.actual.y0 = this.y
      }
      this.actual.x = this.x
      this.actual.y = this.y
      this.actual.t1 = t
    }
    return undefined
  }
}

/** Gesto → evento del clip (`toque` si apenas se movió, `deslizar` si no). `inicioClip` = hora del equipo a la que empezó el clip. */
export function eventoDeGesto(g: Gesto, inicioClip: number): EventoClip {
  const dist = Math.hypot(g.x1 - g.x0, g.y1 - g.y0)
  const ms = Math.max(0, g.inicio - inicioClip)
  if (dist < 0.025) return { tipo: 'toque', ms, x: g.x0, y: g.y0, fuente: 'manual', ...(g.fin - g.inicio > 600 ? { etiqueta: 'largo' } : {}) }
  return { tipo: 'deslizar', ms, x: g.x0, y: g.y0, x2: g.x1, y2: g.y1, fuente: 'manual' }
}

// ── Texto sensible ────────────────────────────────────────────────────────────────────────────────────

/** ¿El texto escrito es (o contiene) el valor de una credencial de prueba? Valores cortos (<4) no cuentan: darían falsos positivos. */
export function esValorCredencial(texto: string, valores: readonly string[]): boolean {
  const t = texto.trim()
  if (!t) return false
  return valores.some((v) => v.length >= 4 && (t === v || t.includes(v)))
}

/** Busca en un texto del guion algún valor de credencial (para rechazarlo). Devuelve el motivo sin revelar el valor. */
export function credencialEnTexto(texto: string, valores: readonly { nombre: string; valor: string }[]): string | undefined {
  const bajo = texto.toLowerCase()
  const hit = valores.find((v) => v.valor.length >= 4 && bajo.includes(v.valor.toLowerCase()))
  return hit ? `el valor de la credencial «${hit.nombre}»` : undefined
}

/**
 * Grabación en varias partes (Android corta cada 180 s): pasa un instante del reloj (ms desde el inicio) a su sitio en el clip unido.
 * Entre que una parte termina y la siguiente empieza a grabar pasan unos cientos de ms que NO están en el clip; sin descontarlos, los
 * toques posteriores a cada unión salían tarde (medido en un teléfono real: el anillo +533 ms después de la reacción de la app).
 * `inicios[k]`: cuándo empezó a grabar la parte k según el reloj (la primera, 0); `duraciones[k]`: lo que dura su archivo (0 si no
 * se pudo traer). Lo que cae en el hueco entre dos partes se lleva a la unión.
 */
export function tiempoEnClip(ms: number, inicios: readonly number[], duraciones: readonly number[]): number {
  if (inicios.length < 2) return ms
  let k = 0
  for (let i = 1; i < inicios.length; i++) if (ms >= inicios[i]!) k = i
  let previo = 0
  for (let i = 0; i < k; i++) previo += duraciones[i] ?? 0
  const local = ms - inicios[k]!
  // En la última parte no se acota por arriba: lo que pase del final lo descarta quien guarda el clip, como con una sola parte.
  return Math.round(previo + (k < inicios.length - 1 ? Math.min(local, duraciones[k] ?? 0) : local))
}

/** Dónde quedan las uniones en el clip unido (ms): la suma de lo que duran las partes anteriores. */
export function unionesEnClip(duraciones: readonly number[]): number[] {
  const salida: number[] = []
  let suma = 0
  for (const d of duraciones.slice(0, -1)) salida.push(Math.round((suma += d)))
  return salida
}

/** Ordena y une eventos de varias fuentes (herramienta y manual) quitando duplicados: un toque de la IA también lo ve getevent. */
export function unirEventos(eventos: readonly EventoClip[]): EventoClip[] {
  const orden = [...eventos].sort((a, b) => a.ms - b.ms || (a.fuente === 'herramienta' ? -1 : 1))
  const salida: EventoClip[] = []
  for (const e of orden) {
    const dup = salida.find(
      (p) => (p.tipo === e.tipo || (p.tipo === 'toque' && e.tipo === 'clic')) && Math.abs(p.ms - e.ms) < 250 && p.x !== undefined && e.x !== undefined && Math.hypot(p.x - e.x!, (p.y ?? 0) - (e.y ?? 0)) < 0.04
    )
    if (!dup) salida.push(e)
  }
  return salida
}
