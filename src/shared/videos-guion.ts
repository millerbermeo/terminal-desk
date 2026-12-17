import { z } from 'zod'
import { es } from 'zod/locales'
import { FPS_VALIDOS, VOCES, VOZ_POR_DEFECTO, type Clip, type ConfigVoz, type Guion, type Tema } from './videos'

/**
 * Validación del guion: el guion es la única fuente de verdad del video (el mismo guion produce siempre el mismo video), así que todo
 * lo que entra (interfaz, herramientas de la IA, celular) pasa por aquí. Forma con zod y, después, coherencia con los clips (recortes
 * dentro del clip, ids únicos) y sin credenciales en los textos.
 */

/** Los mensajes de zod salen en español (la interfaz, la IA y el celular los muestran tal cual). */
const errorEs = { error: es().localeError }

const texto = (max: number) => z.string().max(max)
const id = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/, 'solo letras, números, - y _')

const toque = z.object({ ms: z.number().min(0), x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).strict()

const tramo = z
  .object({
    id,
    clip: id,
    inicioMs: z.number().int().min(0),
    finMs: z.number().int().min(1),
    velocidad: z.number().min(0.25).max(4),
    narracion: texto(2000),
    subtitulo: texto(400).optional(),
    toques: z.union([z.literal('auto'), z.array(toque).max(200)])
  })
  .strict()

const tarjeta = z
  .object({ titulo: texto(160).min(1), subtitulo: texto(300).optional(), narracion: texto(2000).optional(), duracionMs: z.number().int().min(500).max(20_000) })
  .strict()

const PARES = 'el ancho y el alto tienen que ser pares'
const esPar = (r: { ancho: number; alto: number }): boolean => r.ancho % 2 === 0 && r.alto % 2 === 0

/** Las voces permitidas, para los mensajes de error: «em_alex (Hombre (Alex)), ef_dora (Mujer (Dora)), …». */
const listaVoces = (proveedor?: string): string =>
  VOCES.filter((v) => !proveedor || v.proveedor === proveedor)
    .map((v) => `${v.id} (${v.nombre})`)
    .join(', ')

/** Solo las voces de `VOCES` (de ese proveedor): una que no esté se rechaza aquí, con la lista, y no a mitad del montaje. */
export const esquemaVoz = z
  .object({ proveedor: z.enum(['kokoro', 'azure', 'piper']), voz: z.string().min(1).max(80).regex(/^[A-Za-z0-9_-]+$/), velocidad: z.number().min(0.5).max(2) })
  .strict()
  .superRefine((v, ctx) => {
    if (!VOCES.some((x) => x.proveedor === v.proveedor && x.id === v.voz))
      ctx.addIssue({ code: 'custom', path: ['voz'], message: `la voz «${v.voz}» no está permitida para ${v.proveedor}. Voces de ${v.proveedor}: ${listaVoces(v.proveedor)}` })
  })

export const esquemaGuion = z
  .object({
    version: z.literal(1),
    titulo: texto(160).min(1),
    resolucion: z
      .object({
        ancho: z.number().int().min(640).max(3840),
        alto: z.number().int().min(360).max(3840),
        fps: z.number().int().refine((f) => FPS_VALIDOS.includes(f), `fps: ${FPS_VALIDOS.join(', ')}`)
      })
      .strict()
      .refine(esPar, PARES),
    voz: esquemaVoz,
    tema: id,
    marco: z.enum(['auto', 'celular', 'navegador', 'ventana', 'ninguno']),
    portada: tarjeta.optional(),
    cierre: tarjeta.optional(),
    musica: z.object({ archivo: z.string().min(1).max(1000), volumen: z.number().min(0).max(1) }).strict().optional(),
    transicionMs: z.number().int().min(0).max(2000),
    pasos: z
      .array(z.object({ id, titulo: texto(160).min(1), tramos: z.array(tramo).min(1).max(50) }).strict())
      .max(60)
  })
  .strict()

export interface ResultadoValidacion {
  ok: boolean
  guion?: Guion
  errores: string[]
  avisos: string[]
}

const ruta = (p: readonly PropertyKey[]): string => p.map((x) => (typeof x === 'number' ? `[${x}]` : `.${String(x)}`)).join('').replace(/^\./, '')

const problemas = (e: z.ZodError, raiz: string): string[] => e.issues.slice(0, 20).map((i) => `${ruta(i.path) || raiz}: ${i.message}`)

const esquemaResolucionSalida = z
  .object({ ancho: z.number().int().min(360).max(3840), alto: z.number().int().min(360).max(3840) })
  .strict()
  .refine(esPar, PARES)
  .refine((r) => Math.max(r.ancho, r.alto) >= 640, 'el lado largo tiene que medir al menos 640')

/**
 * Resolución pedida al generar (distinta de la del guion). Mismos límites que el guion: sin esto, un tamaño impar fallaba a mitad
 * del montaje y uno enorme (99999×99999) tumbaba la app al pintar las capas. Lanza con un mensaje claro.
 */
export function validarResolucionSalida(entrada: unknown): { ancho: number; alto: number } | undefined {
  if (entrada === undefined || entrada === null) return undefined
  const r = esquemaResolucionSalida.safeParse(entrada, errorEs)
  if (!r.success) throw new Error(`La resolución no es válida (de 640×360 a 3840×3840, lados pares): ${problemas(r.error, 'resolucion').join('; ')}`)
  return r.data
}

/** Voz para «Escuchar»: los mismos límites que en el guion (velocidad 0,5–2). */
export function validarVoz(entrada: unknown): ConfigVoz {
  const r = esquemaVoz.safeParse(entrada, errorEs)
  if (!r.success) throw new Error(`La voz no es válida: ${problemas(r.error, 'voz').join('; ')}`)
  return r.data
}

/**
 * Voz del narrador al crear un video (`crear`, desde el formulario, la IA o el celular): sin voz (o vacía), `VOZ_POR_DEFECTO` (Alex);
 * un id de `VOCES`, esa voz a velocidad normal; cualquier otra cosa, un error claro con las voces permitidas.
 */
export function vozDelNarrador(entrada: unknown): ConfigVoz {
  if (entrada === undefined || entrada === null || entrada === '') return { ...VOZ_POR_DEFECTO }
  const v = typeof entrada === 'string' ? VOCES.find((x) => x.id === entrada) : undefined
  if (!v) {
    const pedida = typeof entrada === 'string' ? `«${entrada.slice(0, 80)}»` : `de tipo ${typeof entrada}`
    throw new Error(`La voz del narrador ${pedida} no está permitida. Elige una de estas: ${listaVoces()}.`)
  }
  return { proveedor: v.proveedor, voz: v.id, velocidad: 1 }
}

const color = z.string().min(1).max(64)
const esquemaTema = z.object({
  id,
  nombre: texto(200),
  colores: z.object({ fondo1: color, fondo2: color, acento: color, texto: color, textoSuave: color, subtituloFondo: color, marco: color }),
  tipografia: z.object({ familia: texto(200), pesoTitulo: z.number().min(100).max(1000) }),
  logo: z.string().max(2000).optional(),
  incluido: z.boolean().optional()
})

/** Forma de un tema propio antes de guardarlo (los colores se sanean además al pintar: `colorSeguro`). */
export function validarTema(entrada: unknown): Tema {
  const r = esquemaTema.safeParse(entrada, errorEs)
  if (!r.success) throw new Error(`El tema no es válido: ${problemas(r.error, 'tema').join('; ')}`)
  return r.data
}

/**
 * Valida un guion contra los clips del video. `secreto(texto)` devuelve el motivo si el texto contiene una credencial (patrones de
 * secretos o el valor de una credencial de prueba): esos textos acabarían en la narración, el subtítulo y el video.
 */
export function validarGuion(entrada: unknown, clips: readonly Pick<Clip, 'id' | 'duracionMs'>[], secreto?: (texto: string) => string | undefined): ResultadoValidacion {
  const r = esquemaGuion.safeParse(entrada, errorEs)
  if (!r.success) return { ok: false, errores: problemas(r.error, 'guion'), avisos: [] }
  const g = r.data as Guion
  const errores: string[] = []
  const avisos: string[] = []
  const ids = new Set<string>()
  const repetido = (x: string, donde: string): void => {
    if (ids.has(x)) errores.push(`${donde}: el id «${x}» está repetido`)
    ids.add(x)
  }
  const revisarTexto = (t: string | undefined, donde: string): void => {
    if (!t || !secreto) return
    const m = secreto(t)
    if (m) errores.push(`${donde}: contiene ${m}. Las credenciales nunca van en el guion (acabarían en la voz y en el video).`)
  }
  revisarTexto(g.titulo, 'titulo')
  for (const [k, t] of [['portada', g.portada], ['cierre', g.cierre]] as const) {
    revisarTexto(t?.titulo, `${k}.titulo`)
    revisarTexto(t?.subtitulo, `${k}.subtitulo`)
    revisarTexto(t?.narracion, `${k}.narracion`)
  }
  g.pasos.forEach((p, i) => {
    repetido(p.id, `pasos[${i}]`)
    revisarTexto(p.titulo, `pasos[${i}].titulo`)
    p.tramos.forEach((t, j) => {
      const donde = `pasos[${i}].tramos[${j}]`
      repetido(t.id, donde)
      revisarTexto(t.narracion, `${donde}.narracion`)
      revisarTexto(t.subtitulo, `${donde}.subtitulo`)
      const clip = clips.find((c) => c.id === t.clip)
      if (!clip) return void errores.push(`${donde}: el clip «${t.clip}» no existe en este video`)
      if (t.finMs <= t.inicioMs) errores.push(`${donde}: finMs (${t.finMs}) tiene que ser mayor que inicioMs (${t.inicioMs})`)
      if (t.inicioMs >= clip.duracionMs) errores.push(`${donde}: inicioMs (${t.inicioMs}) está fuera del clip (dura ${clip.duracionMs} ms)`)
      else if (t.finMs > clip.duracionMs + 50) avisos.push(`${donde}: finMs (${t.finMs}) pasa del final del clip (${clip.duracionMs} ms); se usa el final`)
      if (Array.isArray(t.toques)) for (const q of t.toques) if (q.ms < t.inicioMs || q.ms > t.finMs) avisos.push(`${donde}: un toque en ${q.ms} ms queda fuera del recorte y no se verá`)
      if (!t.narracion.trim()) avisos.push(`${donde}: sin narración (dura lo que dure el recorte)`)
    })
  })
  if (!g.pasos.length) avisos.push('El guion no tiene pasos todavía.')
  return errores.length ? { ok: false, errores, avisos } : { ok: true, guion: g, errores, avisos }
}

/** Normaliza el recorte de un tramo al clip real (los guiones de la IA a veces pasan unos ms del final). */
export function recorteEfectivo(t: { inicioMs: number; finMs: number }, duracionClipMs: number): { inicioMs: number; finMs: number } {
  const inicio = Math.max(0, Math.min(t.inicioMs, Math.max(0, duracionClipMs - 1)))
  return { inicioMs: inicio, finMs: Math.max(inicio + 1, Math.min(t.finMs, duracionClipMs)) }
}
