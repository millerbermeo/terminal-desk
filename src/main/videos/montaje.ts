import { existsSync } from 'node:fs'
import { copyFile, mkdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { dimensionesSalida, nuevoId, type EtapaTrabajo, type Exportacion, type Formato, type Guion, type Tema, type Video } from '@shared/videos'
import { capaAnillo, capaArriba, capaFondo, capaMascara, capaTarjeta, maxCaracteresSubtitulo, type RecursosCapa } from '@shared/videos-capas'
import {
  argsAudioLinea,
  argsEbur128,
  argsFinal,
  argsMedirSonoridad,
  argsPrevia,
  argsTarjeta,
  argsTramo,
  argsUnion,
  esSilencio,
  fotogramasAnillo,
  leerIntegrado,
  leerSonoridad,
  nombreExportacion
} from '@shared/videos-ffmpeg'
import { recorteEfectivo } from '@shared/videos-guion'
import { calcularLinea, disposicion, frasesSubtitulo, ladoAnillo, marcoDe, muestrasDe, type LineaTiempo, type SegmentoLinea } from '@shared/videos-tiempos'
import type { AlmacenVideos } from './almacen'
import { huella, type CacheVideos } from './cache'
import { recursosDeTema, type PintorCapas } from './capas'
import { duracionFlujo, ffmpeg } from './ffmpeg'
import type { ServicioVoz, VozGenerada } from './voz/servicio'

export interface AvisosMontaje {
  alEtapa(etapa: EtapaTrabajo, progreso: number, detalle?: string): void
  alAviso(texto: string): void
  signal: AbortSignal
}

/** Peso de cada etapa en el progreso total. */
const PESO: Record<EtapaTrabajo, number> = { preparar: 0.02, voz: 0.1, capas: 0.05, tramos: 0.45, union: 0.25, audio: 0.03, final: 0.07, comprobar: 0.03 }
const ORDEN: EtapaTrabajo[] = ['preparar', 'voz', 'capas', 'tramos', 'union', 'audio', 'final', 'comprobar']
export function progresoTotal(etapa: EtapaTrabajo, p: number): number {
  let t = 0
  for (const e of ORDEN) {
    if (e === etapa) return Math.min(1, t + PESO[e] * Math.min(1, Math.max(0, p)))
    t += PESO[e]
  }
  return t
}

/** Primera ruta libre: `nombre.mp4`, `nombre (2).mp4`… Nunca se pisa una exportación anterior. */
function rutaLibre(carpeta: string, nombre: string): string {
  const base = nombre.replace(/\.mp4$/, '')
  for (let n = 1; ; n++) {
    const r = join(carpeta, n === 1 ? `${base}.mp4` : `${base} (${n}).mp4`)
    if (!existsSync(r)) return r
  }
}

const MOTIVOS_DISCO: Record<string, string> = {
  EACCES: 'no hay permiso de escritura',
  EPERM: 'no hay permiso de escritura',
  EROFS: 'la carpeta es de solo lectura',
  ENOSPC: 'no queda espacio en el disco',
  ENOENT: 'la carpeta no existe',
  ENOTDIR: 'esa ruta no es una carpeta'
}

interface Narracion {
  id: string
  texto: string
}

function narraciones(g: Guion): Narracion[] {
  const n: Narracion[] = []
  if (g.portada?.narracion?.trim()) n.push({ id: 'portada', texto: g.portada.narracion })
  for (const p of g.pasos) for (const t of p.tramos) if (t.narracion.trim()) n.push({ id: t.id, texto: t.narracion })
  if (g.cierre?.narracion?.trim()) n.push({ id: 'cierre', texto: g.cierre.narracion })
  return n
}

/**
 * Monta un video a partir de su guion. Todo intermedio va a la caché por huella (voz, capas, tramos, unión): repetir con el mismo
 * guion no rehace nada, y cambiar un texto solo rehace su voz y su tramo (y la unión).
 */
export class Montador {
  constructor(
    private readonly almacen: AlmacenVideos,
    private readonly cache: CacheVideos,
    private readonly voz: ServicioVoz,
    private readonly pintor: PintorCapas
  ) {}

  private rutaClip(v: Video, clipId: string): string {
    const c = v.clips.find((x) => x.id === clipId)
    if (!c) throw new Error(`El clip ${clipId} ya no existe.`)
    const r = join(this.almacen.dirClips(v.id), c.archivo)
    if (!existsSync(r)) throw new Error(`Falta el archivo del clip «${c.nombre}» (¿se vació la caché del sistema?). Vuelve a grabarlo o importarlo.`)
    return r
  }

  /**
   * Genera un archivo de la caché en un parcial y lo renombra al terminar: un fallo o una cancelación no dejan ni el parcial ni un
   * archivo a medias que después pase por bueno.
   */
  private async generar(ruta: string, f: (parcial: string) => Promise<unknown>): Promise<void> {
    await this.cache.preparar(ruta)
    const parcial = `${ruta}.parcial.mp4`
    try {
      await f(parcial)
      await rename(parcial, ruta)
    } catch (e) {
      await rm(parcial, { force: true }).catch(() => undefined)
      throw e
    }
  }

  private async png(clave: unknown, html: () => string, ancho: number, alto: number): Promise<string> {
    const ruta = this.cache.ruta('capas', huella(clave), '.png')
    if (await this.cache.tomar(ruta)) return ruta
    await this.cache.preparar(ruta)
    await writeFile(ruta, await this.pintor.renderizar(html(), ancho, alto))
    return ruta
  }

  private async sprites(tema: Tema, lado: number, fps: number): Promise<string> {
    const n = fotogramasAnillo(fps)
    const dir = this.cache.ruta('capas', huella({ k: 'anillo', a: tema.colores.acento, lado, fps, v: 1 }), '')
    const rutas = Array.from({ length: n }, (_, i) => join(dir, `anillo_${String(i).padStart(3, '0')}.png`))
    // Tienen que estar TODOS (la limpieza por antigüedad borraba los primeros y dejaba el último, el único que se «tocaba»: ffmpeg
    // fallaba hasta vaciar la caché). Se tocan y se protegen todos mientras dure el trabajo.
    for (const r of rutas) this.cache.enUso.add(r)
    if (rutas.every((r) => existsSync(r))) {
      const ahora = new Date()
      await Promise.all(rutas.map((r) => utimes(r, ahora, ahora).catch(() => undefined)))
      return join(dir, 'anillo_%03d.png')
    }
    await mkdir(dir, { recursive: true })
    const imgs = await this.pintor.secuencia(capaAnillo(tema, lado), lado, n, fps)
    await Promise.all(imgs.map((b, i) => writeFile(rutas[i]!, b)))
    return join(dir, 'anillo_%03d.png')
  }

  /** Voz de todas las narraciones (con caché). */
  private async voces(g: Guion, a: AvisosMontaje): Promise<Map<string, VozGenerada>> {
    const lista = narraciones(g)
    const salida = new Map<string, VozGenerada>()
    let i = 0
    for (const n of lista) {
      a.alEtapa('voz', i / Math.max(1, lista.length), `${i + 1} de ${lista.length}`)
      const r = await this.voz.generar(n.texto, g.voz, a.signal)
      if (r.aviso) a.alAviso(r.aviso)
      this.cache.enUso.add(r.ruta)
      salida.set(n.id, r)
      i++
    }
    a.alEtapa('voz', 1)
    return salida
  }

  /** Video de un segmento (tarjeta o tramo) en la caché; devuelve su ruta. */
  private async segmento(v: Video, seg: SegmentoLinea, ctx: { ancho: number; alto: number; fps: number; tema: Tema; recursos: RecursosCapa; claveRecursos: string; totalPasos: number }, signal: AbortSignal): Promise<string> {
    const g = v.guion
    const { ancho, alto, fps, tema, recursos } = ctx
    if (seg.tipo !== 'tramo') {
      const t = seg.tipo === 'portada' ? g.portada! : g.cierre!
      const datos = { tipo: seg.tipo, titulo: t.titulo, subtitulo: t.subtitulo, pasos: seg.tipo === 'portada' ? g.pasos.map((p) => p.titulo) : undefined }
      const img = await this.png({ k: 'tarjeta', v: 1, ...datos, tema, ancho, alto, r: ctx.claveRecursos }, () => capaTarjeta({ ancho, alto, tema, ...datos, recursos }), ancho, alto)
      const ruta = this.cache.ruta('tramos', huella({ k: 'tarjeta', img, d: seg.duracionF, fps, v: 1 }), '.mp4')
      this.cache.enUso.add(img)
      if (await this.cache.tomar(ruta)) return ruta
      await this.generar(ruta, (parcial) => ffmpeg(argsTarjeta({ imagen: img, duracionF: seg.duracionF, fps, ancho, alto, salida: parcial }), { signal }))
      return ruta
    }
    const paso = g.pasos[seg.pasoIndice!]!
    const tramo = paso.tramos.find((t) => t.id === seg.id)!
    const clip = v.clips.find((c) => c.id === tramo.clip)!
    const marco = marcoDe(g.marco, clip)
    const d = disposicion(ancho, alto, marco, clip.ancho / clip.alto)
    const textos = { paso: seg.pasoIndice! + 1, total: ctx.totalPasos, tituloPaso: paso.titulo, subtitulo: tramo.subtitulo ?? tramo.narracion, ...(clip.rotulo ? { rotulo: clip.rotulo } : {}) }
    const fondo = await this.png({ k: 'fondo', v: 1, tema, d, paso: textos.paso, total: textos.total, titulo: textos.tituloPaso, rotulo: textos.rotulo, r: ctx.claveRecursos }, () => capaFondo(d, tema, textos, recursos), ancho, alto)
    // El subtítulo va por frases de hasta 2 líneas, cada una mientras la voz la lee (antes: toda la narración junta y cortada).
    const arriba: { imagen: string; desdeF: number; hastaF: number }[] = []
    for (const fr of frasesSubtitulo(textos.subtitulo, maxCaracteresSubtitulo(d), seg))
      arriba.push({ imagen: await this.png({ k: 'arriba', v: 2, tema, d, s: fr.texto, r: ctx.claveRecursos }, () => capaArriba(d, tema, fr.texto, recursos), ancho, alto), desdeF: fr.desdeF, hastaF: fr.hastaF })
    const mascara = await this.png({ k: 'mascara', v: 1, p: d.pantalla, r: d.radios }, () => capaMascara(d), d.pantalla.w, d.pantalla.h)
    const lado = ladoAnillo(d)
    const anillo = seg.toques.length ? await this.sprites(tema, lado, fps) : ''
    const { inicioMs, finMs } = recorteEfectivo(tramo, clip.duracionMs)
    const ruta = this.cache.ruta(
      'tramos',
      huella({ k: 'tramo', v: 2, clip: clip.huella, inicioMs, finMs, vel: tramo.velocidad, seg: { d: seg.duracionF, c: seg.congelarF, q: seg.toques, s: seg.sensibles }, fondo, arriba, mascara, anillo, d: d.pantalla, fps }),
      '.mp4'
    )
    for (const r of [fondo, mascara, ...arriba.map((a) => a.imagen)]) this.cache.enUso.add(r)
    if (await this.cache.tomar(ruta)) return ruta
    const origen = this.rutaClip(v, clip.id)
    await this.generar(ruta, (parcial) => ffmpeg(argsTramo({ clip: origen, inicioMs, finMs, velocidad: tramo.velocidad, seg, d, capas: { fondo, mascara, arriba, anillo, ladoAnillo: lado }, fps, salida: parcial }), { signal }))
    return ruta
  }

  private async contexto(v: Video, formato: Formato, resolucion?: { ancho: number; alto: number }) {
    const g = v.guion
    const { ancho, alto } = dimensionesSalida(resolucion ?? g.resolucion, formato)
    const tema = await this.almacen.tema(g.tema)
    const recursos = await recursosDeTema(tema)
    return { ancho, alto, fps: g.resolucion.fps, tema, recursos, claveRecursos: huella(recursos), totalPasos: g.pasos.length }
  }

  async montar(v: Video, formato: Formato, resolucion: { ancho: number; alto: number } | undefined, a: AvisosMontaje, idTrabajo: string): Promise<Exportacion> {
    const g = v.guion
    if (!g.pasos.length) throw new Error('El guion no tiene pasos: añade al menos un tramo antes de generar.')
    a.alEtapa('preparar', 0)
    const ctx = await this.contexto(v, formato, resolucion)
    const trabajo = join(this.almacen.dirTrabajo, idTrabajo)
    await mkdir(trabajo, { recursive: true })
    try {
      const voces = await this.voces(g, a)
      const linea: LineaTiempo = calcularLinea({ guion: g, clips: v.clips, voz: Object.fromEntries([...voces].map(([k, x]) => [k, x.ms])) })
      for (const s of linea.segmentos) for (const av of s.avisos) a.alAviso(`${s.tipo === 'tramo' ? `Tramo ${s.id}` : s.tipo}: ${av}`)

      a.alEtapa('capas', 0)
      // Las capas se pintan dentro de cada segmento; esta etapa prepara el sprite común del anillo.
      a.alEtapa('capas', 1)
      const archivos: string[] = []
      for (const [i, s] of linea.segmentos.entries()) {
        a.alEtapa('tramos', i / linea.segmentos.length, `${i + 1} de ${linea.segmentos.length}`)
        const r = await this.segmento(v, s, ctx, a.signal)
        this.cache.enUso.add(r)
        archivos.push(r)
      }
      a.alEtapa('tramos', 1)

      const claveUnion = huella({ k: 'union', v: 1, a: archivos, t: linea.transicionF, n: linea.totalF })
      const union = this.cache.ruta('tramos', claveUnion, '.mp4')
      if (!(await this.cache.tomar(union))) {
        await this.generar(union, (parcial) =>
          ffmpeg(
            argsUnion({ segmentos: linea.segmentos.map((s, i) => ({ archivo: archivos[i]!, inicioF: s.inicioF, duracionF: s.duracionF })), transicionF: linea.transicionF, fps: ctx.fps, totalF: linea.totalF, salida: parcial }),
            { signal: a.signal, totalF: linea.totalF, alProgreso: (p) => a.alEtapa('union', p) }
          )
        )
      }
      this.cache.enUso.add(union)
      a.alEtapa('union', 1)

      a.alEtapa('audio', 0)
      const audio = join(trabajo, 'audio.wav')
      const vocesLinea = linea.segmentos.flatMap((s) => {
        const x = voces.get(s.id)
        return x ? [{ archivo: x.ruta, inicioMuestra: muestrasDe(s.inicioF + s.vozInicioF, ctx.fps) }] : []
      })
      if (g.musica && !existsSync(g.musica.archivo)) a.alAviso(`No encuentro la música (${g.musica.archivo}): el video sale sin ella.`)
      const musica = g.musica && existsSync(g.musica.archivo) ? g.musica : undefined
      await ffmpeg(argsAudioLinea({ voces: vocesLinea, totalMuestras: linea.totalMuestras, ...(musica ? { musica } : {}), salida: audio }), { signal: a.signal })
      a.alEtapa('audio', 1)

      a.alEtapa('final', 0, 'Midiendo sonoridad')
      const medida = leerSonoridad((await ffmpeg(argsMedirSonoridad(audio), { signal: a.signal })).stderr)
      const carpeta = await this.almacen.carpetaExportacion()
      const parcial = join(trabajo, 'final.mp4')
      a.alEtapa('final', 0.5, 'Codificando audio (AAC)')
      await ffmpeg(argsFinal({ video: union, audio, medidas: medida, salida: parcial, titulo: g.titulo }), { signal: a.signal })
      a.alEtapa('final', 1)

      a.alEtapa('comprobar', 0)
      const [dv, da, lufs] = await Promise.all([duracionFlujo(parcial, 'v', a.signal), duracionFlujo(parcial, 'a', a.signal), ffmpeg(argsEbur128(parcial), { signal: a.signal }).then((r) => leerIntegrado(r.stderr))])
      const esperadoMs = (linea.totalF * 1000) / ctx.fps
      // Tolerancia: un fotograma de video y un bloque AAC (1024 muestras = 21 ms): el AAC siempre redondea hacia arriba su último bloque.
      if (Math.abs(dv.ms - esperadoMs) > 1000 / ctx.fps + 1 || Math.abs(da.ms - dv.ms) > 1000 / ctx.fps + 22)
        a.alAviso(`Comprobación de duración: video ${dv.ms} ms, audio ${da.ms} ms, esperado ${Math.round(esperadoMs)} ms.`)
      // Sin narración ni música el video va en silencio a propósito: no se avisa de la sonoridad.
      if (!esSilencio(medida) && Math.abs(lufs + 16) > 1) a.alAviso(`Sonoridad integrada ${lufs} LUFS (objetivo −16).`)
      // Dos exportaciones en el mismo minuto compartían nombre y la segunda pisaba a la primera (2 entradas, 1 archivo).
      let destino = ''
      try {
        await mkdir(carpeta, { recursive: true })
        destino = rutaLibre(carpeta, nombreExportacion(g.titulo, formato, ctx.ancho, ctx.alto, new Date()))
        await rename(parcial, destino).catch(async (e: NodeJS.ErrnoException) => {
          if (e.code !== 'EXDEV') throw e
          // Otra unidad (carpeta de exportación en otro disco): copiar a un parcial y renombrar, para no dejar un MP4 a medias.
          const temporal = `${destino}.parcial`
          try {
            await copyFile(parcial, temporal)
            await rename(temporal, destino)
          } catch (err) {
            await rm(temporal, { force: true }).catch(() => undefined)
            throw err
          }
        })
      } catch (e) {
        const codigo = (e as NodeJS.ErrnoException).code ?? ''
        throw new Error(`No se pudo guardar el video en «${carpeta}»: ${MOTIVOS_DISCO[codigo] ?? (e as Error).message}. Revisa la carpeta de exportación en Videos → Ajustes.`, { cause: e })
      }
      a.alEtapa('comprobar', 1)
      return {
        id: nuevoId(),
        videoId: v.id,
        ruta: destino,
        formato,
        ancho: ctx.ancho,
        alto: ctx.alto,
        duracionMs: Math.round(esperadoMs),
        bytes: (await stat(destino)).size,
        creada: Date.now(),
        medidas: { videoMs: Math.round(dv.ms), audioMs: Math.round(da.ms), lufs }
      }
    } finally {
      await rm(trabajo, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  /** Vista previa de UN tramo con sus capas y su voz (sin generar el video entero). */
  async previa(v: Video, tramoId: string, formato: Formato, signal: AbortSignal): Promise<{ ruta: string; duracionMs: number; avisos: string[] }> {
    const pasoIndice = v.guion.pasos.findIndex((p) => p.tramos.some((t) => t.id === tramoId))
    if (pasoIndice < 0) throw new Error('Ese tramo no existe en el guion.')
    const tramo = v.guion.pasos[pasoIndice]!.tramos.find((t) => t.id === tramoId)!
    const avisos: string[] = []
    const voz = tramo.narracion.trim() ? await this.voz.generar(tramo.narracion, v.guion.voz, signal) : undefined
    if (voz?.aviso) avisos.push(voz.aviso)
    const mini: Guion = { ...v.guion, portada: undefined, cierre: undefined, transicionMs: 0, pasos: v.guion.pasos.map((p, i) => (i === pasoIndice ? { ...p, tramos: [tramo] } : { ...p, tramos: [] })).filter((p) => p.tramos.length) }
    const linea = calcularLinea({ guion: mini, clips: v.clips, voz: voz ? { [tramo.id]: voz.ms } : {} })
    const seg = { ...linea.segmentos[0]!, pasoIndice }
    avisos.push(...seg.avisos)
    const ctx = await this.contexto(v, formato)
    const video = await this.segmento(v, seg, ctx, signal)
    const ruta = this.cache.ruta('previas', huella({ video, voz: voz?.ruta, i: seg.vozInicioF }), '.mp4')
    if (!(await this.cache.tomar(ruta)))
      await this.generar(ruta, (parcial) => ffmpeg(argsPrevia({ video, ...(voz ? { voz: voz.ruta } : {}), vozInicioF: seg.vozInicioF, fps: ctx.fps, duracionF: seg.duracionF, salida: parcial }), { signal }))
    return { ruta, duracionMs: Math.round((seg.duracionF * 1000) / ctx.fps), avisos }
  }
}
