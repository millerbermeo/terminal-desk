import { z } from 'zod'
import { FPS_VALIDOS, type Clip, type Guion } from './videos'

/**
 * Validación del guion: el guion es la única fuente de verdad del video (el mismo guion produce siempre el mismo video), así que todo
 * lo que entra (interfaz, herramientas de la IA, celular) pasa por aquí. Forma con zod y, después, coherencia con los clips (recortes
 * dentro del clip, ids únicos) y sin credenciales en los textos.
 */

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
      .refine((r) => r.ancho % 2 === 0 && r.alto % 2 === 0, 'el ancho y el alto tienen que ser pares'),
    voz: z.object({ proveedor: z.enum(['azure', 'piper']), voz: z.string().min(1).max(80).regex(/^[A-Za-z0-9_-]+$/), velocidad: z.number().min(0.5).max(2) }).strict(),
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

/**
 * Valida un guion contra los clips del video. `secreto(texto)` devuelve el motivo si el texto contiene una credencial (patrones de
 * secretos o el valor de una credencial de prueba): esos textos acabarían en la narración, el subtítulo y el video.
 */
export function validarGuion(entrada: unknown, clips: readonly Pick<Clip, 'id' | 'duracionMs'>[], secreto?: (texto: string) => string | undefined): ResultadoValidacion {
  const r = esquemaGuion.safeParse(entrada)
  if (!r.success) return { ok: false, errores: r.error.issues.slice(0, 20).map((i) => `${ruta(i.path) || 'guion'}: ${i.message}`), avisos: [] }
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
