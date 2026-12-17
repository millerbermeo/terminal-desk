import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { BrowserWindow } from 'electron'
import {
  esTrabajoActivo,
  guionVacio,
  nuevoId,
  resumirVideo,
  VOCES,
  VOZ_POR_DEFECTO,
  type AjustesVideos,
  type Clip,
  type ConfigOrigen,
  type EventoVideos,
  type Exportacion,
  type Grabacion,
  type NombreOperacionVideos,
  type OperacionesVideos,
  type Trabajo,
  type Video
} from '@shared/videos'
import { argsFotograma, argsNegro, argsNormalizar, fraccionNegra, listaConcat } from '@shared/videos-ffmpeg'
import { validarGuion, validarResolucionSalida, validarTema, validarVoz, vozDelNarrador } from '@shared/videos-guion'
import { credencialEnTexto } from '@shared/videos-eventos'
import { detectarSecretos } from '../core/guardrails/secretos'
import type { Cifrador } from '../github/token'
import type { AccionMovil } from '../movil'
import type { GestorNavegador } from '../navegador'
import { AlmacenVideos, carpetasVideos, escribirJson, idValido } from './almacen'
import { CacheVideos, escribirEntero } from './cache'
import { PintorCapas } from './capas'
import { Cancelado, duracionFlujo, ffmpeg, infoMedio } from './ffmpeg'
import { Montador, progresoTotal } from './montaje'
import { adbBinario, DiarioAjustes, dispositivosAndroid, OrigenAndroid } from './origenes/android'
import { EXTENSIONES_IMPORTAR, OrigenArchivo } from './origenes/archivo'
import { clicsEscritorio, fuentesEscritorio, OrigenEscritorio, sistemaEscritorio } from './origenes/escritorio'
import type { OrigenGrabacion, ResultadoGrabacion } from './origenes/tipo'
import { OrigenWeb } from './origenes/web'
import { VozAzure } from './voz/azure'
import { configKokoro, VozKokoro } from './voz/kokoro'
import { KokoroLocal } from './voz/kokoro-local'
import { VozPiper } from './voz/piper'
import { VozPrueba } from './voz/prueba'
import { ServicioVoz } from './voz/servicio'

export interface OpcionesModuloVideos {
  /** `~/.odesk-agent` */
  dirDatos: string
  /** Carpeta de videos del sistema (`app.getPath('videos')`). */
  videosSistema: string
  alEvento(e: EventoVideos): void
  notificar?(titulo: string, cuerpo: string): void
  registrar?(nivel: 'info' | 'warn' | 'error', tipo: string, mensaje: string): void
  cifrador: Cifrador
  navegador(): GestorNavegador | undefined
  observarMovil?(cb: (a: AccionMovil) => void): () => void
  /** Credenciales de prueba del proyecto (nombre + valor): para difuminarlas y rechazarlas en el guion. Nunca se guardan. */
  credenciales(proyectoId: string): Promise<{ nombre: string; valor: string }[]>
  /** ¿Existe ese proyecto en este equipo? Sin esto no se comprueba (pruebas). */
  proyectoExiste?(proyectoId: string): Promise<boolean>
  /**
   * La voz Kokoro instalada y arrancada por Odesk en este equipo cuando no hay `KOKORO_URL`: `al-arrancar` la instala (o la pone al
   * día) en segundo plano al abrir Odesk (la app instalada); `al-usar`, solo al narrar con ella o con «Instalar» (`pnpm dev` y las
   * pruebas e2e, que arrancan la app muchas veces con un HOME vacío). Sin esto (pruebas unitarias), `http://127.0.0.1:8880`.
   */
  kokoroLocal?: 'al-arrancar' | 'al-usar'
  ventanaPropia(fuenteId: string): BrowserWindow | undefined
  dialogos: {
    elegirCarpeta(titulo: string): Promise<string | null>
    elegirArchivo(titulo: string, filtros: { name: string; extensions: string[] }[]): Promise<string | null>
    mostrar(ruta: string): void
    abrir(ruta: string): Promise<void>
    /** Manda un archivo a la papelera del sistema (sin ella, se borra). */
    papelera?(ruta: string): Promise<void>
  }
}

interface TrabajoVivo {
  t: Trabajo
  control: AbortController
  resolucion?: { ancho: number; alto: number }
}

interface GrabacionViva {
  info: Grabacion
  origen: OrigenGrabacion
  clipId: string
  dir: string
  proyectoId: string
}

/** Grabación ya detenida que aún no es un clip: queda apuntada en su carpeta por si Odesk se cierra mientras se prepara. */
interface ClipPendiente {
  videoId: string
  clipId: string
  origen: Clip['origen']
  resultado: ResultadoGrabacion
  intentos: number
}

const MB = 1024 * 1024
const PENDIENTE = 'pendiente.json'
/** Intentos de terminar un clip cortado, y cuánto se guarda si su video no está (es de otra cuenta de este equipo). */
const MAX_INTENTOS_CLIP = 3
const CLIP_AJENO_MS = 7 * 24 * 3600_000
/** Lo que se espera al cerrar Odesk para traer del teléfono (o soltar) la grabación en marcha. */
const TOPE_CIERRE_MS = 20_000
/** La comprobación de la voz Kokoro de este equipo espera a que Odesk termine de arrancar. */
const RETRASO_KOKORO_MS = 20_000

/**
 * Módulo Videos: guiones, grabación desde cuatro orígenes, voz, montaje en cola y exportación. Lo usan la interfaz (`videos:operar`),
 * las herramientas `video_*` del MCP y el celular (`MODULOS_REMOTOS.videos`). Todo corre en main: el teléfono por USB, el navegador
 * integrado, `desktopCapturer` y ffmpeg están en este equipo.
 */
export class ServicioVideos {
  readonly almacen: AlmacenVideos
  readonly cache: CacheVideos
  readonly voz: ServicioVoz
  private readonly pintor: PintorCapas
  private readonly montador: Montador
  private readonly diario: DiarioAjustes
  /** La voz Kokoro instalada por Odesk en este equipo (solo en la app de verdad: `kokoroLocal`). */
  private readonly kokoroLocal?: KokoroLocal
  private readonly trabajos = new Map<string, TrabajoVivo>()
  private recientes: Trabajo[] = []
  private procesando = false
  private grabacion?: GrabacionViva
  /** Una grabación que está empezando (el teléfono tarda unos segundos): otra petición a la vez dejaba la primera suelta. */
  private iniciando?: Promise<unknown>
  /** Una que se está deteniendo (traer del teléfono): cerrar Odesk la espera. */
  private deteniendo?: Promise<unknown>
  /** Corta la preparación de clips al cerrar Odesk: se termina en el siguiente arranque. */
  private readonly cierre = new AbortController()

  constructor(private readonly o: OpcionesModuloVideos) {
    this.almacen = new AlmacenVideos(carpetasVideos(o.dirDatos, o.videosSistema))
    this.cache = new CacheVideos(this.almacen.dirCache)
    this.pintor = new PintorCapas(join(this.almacen.dirTrabajo, 'capas-html'))
    const azure = new VozAzure(this.almacen.c.datos, o.cifrador, async () => (await this.almacen.ajustes()).azureRegion)
    // ODESK_VOZ_PRUEBA=1 (solo pruebas de punta a punta): piper y Kokoro se sustituyen por una voz sintética local, ver `voz/prueba.ts`.
    const prueba = process.env.ODESK_VOZ_PRUEBA === '1'
    const piper = prueba ? (new VozPrueba() as unknown as VozPiper) : new VozPiper(join(this.almacen.dirModelos, 'piper'))
    if (o.kokoroLocal && !prueba)
      this.kokoroLocal = new KokoroLocal({
        dir: join(this.almacen.dirModelos, 'kokoro'),
        automatico: async () => (await this.almacen.ajustes()).kokoroAutomatico,
        ...(o.registrar ? { registrar: o.registrar } : {}),
        ...(o.notificar ? { notificar: o.notificar } : {})
      })
    const kokoro = prueba ? (new VozPrueba('kokoro') as unknown as VozKokoro) : new VozKokoro(this.kokoroLocal ? { local: this.kokoroLocal } : {})
    this.voz = new ServicioVoz(this.cache, azure, piper, kokoro, () => this.almacen.ajustes())
    this.montador = new Montador(this.almacen, this.cache, this.voz, this.pintor)
    this.diario = new DiarioAjustes(join(this.almacen.c.datos, 'restaurar-telefono.json'))
  }

  async arrancar(): Promise<void> {
    // Un cierre a mitad de grabación dejó «Mostrar toques» activado: se restaura ahora.
    await this.diario.restaurarPendientes().catch(() => undefined)
    await this.almacen.prepararTrabajo().catch(() => undefined)
    for (const dir of await this.almacen.trabajosAbandonados()) await this.recogerAbandonado(dir).catch((e: Error) => this.o.registrar?.('warn', 'videos-recuperar', e.message))
    const a = await this.almacen.ajustes()
    await this.cache.limpiar(a.cacheMaxMb * MB).catch(() => undefined)
    // La voz Kokoro de este equipo: se instala (o se pone al día tras actualizar Odesk) en segundo plano, sin estorbar al arranque.
    const local = this.kokoroLocal
    if (local && configKokoro().propia && this.o.kokoroLocal === 'al-arrancar')
      setTimeout(() => void local.alArrancar().catch((e: Error) => this.o.registrar?.('warn', 'videos-kokoro', e.message)), RETRASO_KOKORO_MS).unref()
  }

  /** Carpeta de trabajo de un Odesk que se cerró: las grabaciones que quedaron sin preparar se terminan; lo demás se borra. */
  private async recogerAbandonado(dir: string): Promise<void> {
    let conservar = false
    await this.almacen.adoptarTrabajo(dir)
    for (const n of await readdir(dir).catch(() => [] as string[])) {
      const carpeta = join(dir, n)
      const p = await readFile(join(carpeta, PENDIENTE), 'utf8')
        .then((t) => JSON.parse(t) as ClipPendiente)
        .catch(() => undefined)
      if (!p || !idValido(p.clipId)) continue
      const v = await this.almacen.obtener(p.videoId).catch(() => undefined)
      if (!v) {
        // Puede ser de otra cuenta de este equipo: se espera unos días antes de darla por perdida.
        const s = await stat(join(carpeta, PENDIENTE)).catch(() => undefined)
        if (s && Date.now() - s.mtimeMs < CLIP_AJENO_MS) conservar = true
        continue
      }
      if (v.clips.some((c) => c.id === p.clipId)) continue
      if (p.intentos >= MAX_INTENTOS_CLIP) {
        this.o.registrar?.('error', 'videos-recuperar', `No se pudo recuperar una grabación de «${v.titulo}» tras ${MAX_INTENTOS_CLIP} intentos.`)
        continue
      }
      await escribirJson(join(carpeta, PENDIENTE), { ...p, intentos: p.intentos + 1 })
      try {
        await this.guardarClip(p.videoId, p.clipId, carpeta, p.origen, p.resultado)
        this.o.notificar?.('Grabación recuperada', `${v.titulo}: se guardó el clip que quedó a medias al cerrar Odesk.`)
      } catch (e) {
        conservar = true
        this.o.registrar?.('warn', 'videos-recuperar', (e as Error).message)
      }
    }
    if (!conservar) await rm(dir, { recursive: true, force: true })
  }

  async cerrar(): Promise<void> {
    for (const v of this.trabajos.values()) v.control.abort()
    this.cierre.abort()
    const kokoro = this.kokoroLocal?.cerrar().catch(() => undefined)
    const tope = new Promise<void>((r) => setTimeout(r, TOPE_CIERRE_MS).unref())
    await Promise.race([tope, (this.iniciando ?? Promise.resolve()).catch(() => undefined)])
    // La grabación en marcha no se pierde: se trae del teléfono o se cierra el archivo, y el clip se prepara al volver a abrir.
    const g = this.grabacion
    this.grabacion = undefined
    if (g) void this.cerrarGrabacion(g).catch(() => undefined)
    await Promise.race([tope, (this.deteniendo ?? Promise.resolve()).catch(() => undefined)])
    this.pintor.cerrar()
    await kokoro
    const sinPreparar = (await readdir(this.almacen.dirTrabajo).catch(() => [] as string[])).some((n) => existsSync(join(this.almacen.dirTrabajo, n, PENDIENTE)))
    if (!sinPreparar) await rm(this.almacen.dirTrabajo, { recursive: true, force: true }).catch(() => undefined)
  }

  /** Para el origen y deja apuntado lo grabado, aún sin preparar. */
  private cerrarGrabacion(g: GrabacionViva): Promise<ResultadoGrabacion> {
    const p = (async () => {
      const r = await g.origen.detener()
      const pendiente: ClipPendiente = { videoId: g.info.videoId, clipId: g.clipId, origen: g.info.origen, resultado: r, intentos: 0 }
      await escribirJson(join(g.dir, PENDIENTE), pendiente)
      return r
    })()
    this.deteniendo = p
    return p
  }

  private emitir(e: EventoVideos): void {
    try {
      this.o.alEvento(e)
    } catch {
      // la interfaz puede no estar
    }
  }

  private async emitirVideo(v: Video): Promise<void> {
    const activo = [...this.trabajos.values()].some((x) => x.t.videoId === v.id && esTrabajoActivo(x.t))
    const error = this.recientes.find((t) => t.videoId === v.id)?.estado === 'error'
    this.emitir({ tipo: 'video', video: resumirVideo(v, activo, error) })
  }

  // ── Seguridad del guion ──

  private async detectorSecretos(proyectoId: string): Promise<(t: string) => string | undefined> {
    const valores = await this.o.credenciales(proyectoId).catch(() => [])
    return (t) => credencialEnTexto(t, valores) ?? (detectarSecretos(t)[0] ? `una credencial (${detectarSecretos(t)[0]!.mensaje})` : undefined)
  }

  /**
   * Títulos, etiquetas de marcador y nombres de clip se guardan en el JSON del video y se enseñan en la interfaz, a la IA y al celular:
   * pasan por el mismo detector que el guion. El mensaje nombra la credencial, nunca su valor.
   */
  private async sinCredenciales(proyectoId: string, texto: string, donde: string): Promise<void> {
    const motivo = (await this.detectorSecretos(proyectoId))(texto)
    if (motivo) throw new Error(`${donde} contiene ${motivo}. Las credenciales nunca se guardan en un video.`)
  }

  // ── Grabación ──

  private fabricarOrigen(c: ConfigOrigen, proyectoId: string): OrigenGrabacion {
    if (c.tipo === 'android')
      return new OrigenAndroid(
        {
          diario: this.diario,
          ...(this.o.observarMovil ? { observarMovil: this.o.observarMovil } : {}),
          valoresSensibles: async () => (await this.o.credenciales(proyectoId)).map((x) => x.valor)
        },
        c.serie
      )
    if (c.tipo === 'web') {
      const n = this.o.navegador()
      if (!n) throw new Error('El navegador integrado no está disponible.')
      return new OrigenWeb(n, c)
    }
    if (c.tipo === 'escritorio') return new OrigenEscritorio(c.fuenteId, (id) => this.o.ventanaPropia(id))
    if (c.tipo === 'archivo') return new OrigenArchivo(c.ruta)
    throw new Error('Origen no disponible en esta versión.')
  }

  async grabarIniciar(id: string, c: ConfigOrigen): Promise<Grabacion> {
    if (this.grabacion) throw new Error(`Ya hay una grabación en marcha (${this.grabacion.info.descripcion}). Detenla antes.`)
    if (this.iniciando) throw new Error('Ya se está empezando una grabación: espera a que arranque.')
    if (this.cierre.signal.aborted) throw new Error('Odesk se está cerrando.')
    const p = this.empezarGrabacion(id, c)
    this.iniciando = p
    try {
      return await p
    } finally {
      this.iniciando = undefined
    }
  }

  private async empezarGrabacion(id: string, c: ConfigOrigen): Promise<Grabacion> {
    const v = await this.almacen.obtener(id)
    const clipId = nuevoId().replace(/-/g, '').slice(0, 16)
    // Lo crudo va a la carpeta de trabajo; a la de clips del video solo llega el clip terminado.
    const dir = join(this.almacen.dirTrabajo, `grabacion-${clipId}`)
    const origen = this.fabricarOrigen(c, v.proyectoId)
    await this.almacen.prepararTrabajo()
    await mkdir(dir, { recursive: true })
    try {
      const r = await origen.iniciar(dir)
      // Si lo borraron mientras el teléfono arrancaba, no quedaría desde dónde detenerla.
      await this.almacen.obtener(v.id)
      const viva: GrabacionViva = { info: { videoId: v.id, origen: c.tipo, inicio: Date.now(), descripcion: r.descripcion, eventos: 0, marcadores: 0, partes: 1 }, origen, clipId, dir, proyectoId: v.proyectoId }
      this.grabacion = viva
      // Una parte nueva o un corte (teléfono desconectado) se ven en la interfaz sin esperar a «Detener».
      origen.alCambio = () => {
        if (this.grabacion === viva) this.emitir({ tipo: 'grabacion', grabacion: this.estadoGrabacion() })
      }
    } catch (e) {
      await origen.descartar().catch(() => undefined)
      await rm(dir, { recursive: true, force: true })
      throw e
    }
    this.emitir({ tipo: 'grabacion', grabacion: this.estadoGrabacion() })
    return this.estadoGrabacion()!
  }

  estadoGrabacion(): Grabacion | null {
    const g = this.grabacion
    if (!g) return null
    const ev = g.origen.eventos()
    const aviso = g.origen.problema?.()
    return { ...g.info, eventos: ev.filter((e) => e.tipo !== 'marcador').length, marcadores: ev.filter((e) => e.tipo === 'marcador').length, partes: g.origen.numeroPartes?.() ?? 1, ...(aviso ? { aviso } : {}) }
  }

  marcar(etiqueta?: string, x?: number, y?: number): Grabacion {
    if (!this.grabacion) throw new Error('No hay ninguna grabación en marcha.')
    this.grabacion.origen.marcar(etiqueta, x, y)
    const e = this.estadoGrabacion()!
    this.emitir({ tipo: 'grabacion', grabacion: e })
    return e
  }

  async grabarDetener(id: string, descartar = false): Promise<{ clip?: Clip; video: Video }> {
    const g = this.grabacion
    if (!g || g.info.videoId !== id) throw new Error('No hay ninguna grabación en marcha en este video.')
    this.grabacion = undefined
    this.emitir({ tipo: 'grabacion', grabacion: null })
    if (descartar) {
      await g.origen.descartar().catch(() => undefined)
      await rm(g.dir, { recursive: true, force: true })
      return { video: await this.almacen.obtener(id) }
    }
    let r: ResultadoGrabacion
    try {
      r = await this.cerrarGrabacion(g)
    } catch (e) {
      await rm(g.dir, { recursive: true, force: true })
      throw e
    }
    return this.guardarClip(id, g.clipId, g.dir, g.info.origen, r)
  }

  async importar(id: string, ruta?: string): Promise<{ clip?: Clip; video: Video }> {
    const elegido = ruta ?? (await this.o.dialogos.elegirArchivo('Importar video', [{ name: 'Video', extensions: EXTENSIONES_IMPORTAR }]))
    if (!elegido) return { video: await this.almacen.obtener(id) }
    const v = await this.almacen.obtener(id)
    // Se comprueba el archivo ANTES de crear la carpeta del clip: un archivo que no vale no deja nada en el disco.
    const origen = new OrigenArchivo(elegido)
    await origen.iniciar()
    const r = await origen.detener()
    const clipId = nuevoId().replace(/-/g, '').slice(0, 16)
    await this.almacen.prepararTrabajo()
    const dir = join(this.almacen.dirTrabajo, `importar-${clipId}`)
    await mkdir(dir, { recursive: true })
    return this.guardarClip(v.id, clipId, dir, 'archivo', r)
  }

  /**
   * Normaliza lo grabado (fotogramas constantes), comprueba si salió negro y lo añade al video. `dir` es la carpeta de trabajo de esa
   * grabación: se borra al terminar, salvo que se corte por cerrar Odesk o por falta de espacio (se termina en otro arranque).
   */
  private async guardarClip(id: string, clipId: string, dir: string, origen: Clip['origen'], r: ResultadoGrabacion): Promise<{ clip: Clip; video: Video }> {
    let reintentable = false
    try {
      return await this.prepararClip(id, clipId, dir, origen, r)
    } catch (e) {
      const cerrando = this.cierre.signal.aborted
      const sinEspacio = /No space left on device|ENOSPC/.test((e as Error).message)
      reintentable = existsSync(join(dir, PENDIENTE)) && (cerrando || sinEspacio)
      if (reintentable && sinEspacio) throw new Error('No queda espacio en el disco para preparar el clip. La grabación se conserva: libera espacio y vuelve a abrir Odesk para terminarla.', { cause: e })
      throw e
    } finally {
      if (!reintentable) await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  private async prepararClip(id: string, clipId: string, dir: string, origen: Clip['origen'], r: ResultadoGrabacion): Promise<{ clip: Clip; video: Video }> {
    const v = await this.almacen.obtener(id)
    const salida = join(dir, 'clip.mp4')
    const fps = v.guion.resolucion.fps
    const signal = this.cierre.signal
    try {
      if (r.listaConcat) await ffmpeg(argsNormalizar({ entrada: r.listaConcat, salida, fps, concat: true, maxLado: 2560 }), { signal })
      else if (r.archivos.length > 1) {
        const lista = join(dir, 'partes.txt')
        await writeFile(lista, listaConcat(r.archivos.map((ruta) => ({ ruta }))))
        await ffmpeg(argsNormalizar({ entrada: lista, salida, fps, concat: true, maxLado: 2560 }), { signal })
      } else await ffmpeg(argsNormalizar({ entrada: r.archivos[0]!, salida, fps, maxLado: 2560 }), { signal })
    } catch (e) {
      throw new Error(`No se pudo preparar el clip: ${(e as Error).message}`, { cause: e })
    }
    const [info, flujo, st] = await Promise.all([infoMedio(salida), duracionFlujo(salida, 'v', signal), stat(salida)])
    const avisos = [...r.avisos]
    if (r.revisarNegro) {
      const negro = fraccionNegra((await ffmpeg(argsNegro(salida), { tolerante: true })).stderr, flujo.ms)
      if (negro > 0.9) avisos.push('La imagen salió en negro casi entera: la app bloquea la captura de pantalla (FLAG_SECURE o contenido protegido). Esa app no se puede grabar así.')
      else if (negro > 0.2) avisos.push(`Hay tramos en negro (${Math.round(negro * 100)} % del clip): alguna pantalla bloquea la captura.`)
    }
    const clip: Clip = {
      id: clipId,
      origen,
      nombre: r.nombre,
      creado: Date.now(),
      archivo: `${clipId}/clip.mp4`,
      ancho: info.ancho ?? 0,
      alto: info.alto ?? 0,
      fps,
      fotogramas: flujo.fotogramas ?? Math.round((flujo.ms / 1000) * fps),
      duracionMs: Math.round(((flujo.fotogramas ?? 0) * 1000) / fps) || flujo.ms,
      huella: `${clipId}-${st.size}-${Math.round(st.mtimeMs)}`,
      marco: r.marco,
      ...(r.rotulo ? { rotulo: r.rotulo } : {}),
      ...(r.dispositivo ? { dispositivo: r.dispositivo } : {}),
      // Eventos fuera del clip (por la latencia del arranque) se recortan.
      eventos: r.eventos.filter((e) => e.ms >= 0 && e.ms <= (flujo.ms || Infinity)),
      sensibles: r.sensibles,
      ...(r.uniones ? { uniones: r.uniones } : {}),
      avisos
    }
    const destino = join(this.almacen.dirClips(id), clipId)
    const video = await this.almacen.modificar(id, async (x) => {
      // Dentro de la cola y con el video leído: si lo borraron mientras se preparaba, no queda una carpeta suelta en el disco.
      await mkdir(destino, { recursive: true })
      await rename(salida, join(destino, 'clip.mp4'))
      return { ...x, clips: [...x.clips, clip] }
    })
    await this.emitirVideo(video)
    for (const a of avisos) this.o.registrar?.('warn', 'videos-clip', a)
    return { clip, video }
  }

  // ── Trabajos ──

  private publicar(v: TrabajoVivo): void {
    this.emitir({ tipo: 'trabajo', trabajo: { ...v.t } })
  }

  async montar(id: string, formato: 'horizontal' | 'vertical' = 'horizontal', pedida?: unknown): Promise<Trabajo> {
    // Llega de la interfaz, de la IA y del celular: se valida antes de encolar (un tamaño enorme tumbaba la app al pintar las capas).
    const resolucion = validarResolucionSalida(pedida)
    const v = await this.almacen.obtener(id)
    const r = validarGuion(v.guion, v.clips, await this.detectorSecretos(v.proyectoId))
    if (!r.ok) throw new Error(`El guion no es válido:\n- ${r.errores.join('\n- ')}`)
    if (!v.guion.pasos.length) throw new Error('El guion no tiene pasos.')
    if ([...this.trabajos.values()].some((x) => x.t.videoId === id && esTrabajoActivo(x.t))) throw new Error('Este video ya se está generando.')
    const t: Trabajo = { id: nuevoId(), videoId: v.id, titulo: v.guion.titulo, proyectoId: v.proyectoId, formato, estado: 'cola', progreso: 0, progresoEtapa: 0, creado: Date.now(), avisos: [...r.avisos] }
    const vivo: TrabajoVivo = { t, control: new AbortController(), ...(resolucion ? { resolucion } : {}) }
    this.trabajos.set(t.id, vivo)
    this.publicar(vivo)
    await this.emitirVideo(v)
    void this.procesar()
    return { ...t }
  }

  private async procesar(): Promise<void> {
    if (this.procesando) return
    this.procesando = true
    try {
      for (;;) {
        const sig = [...this.trabajos.values()].find((x) => x.t.estado === 'cola')
        if (!sig) break
        await this.ejecutar(sig)
      }
    } finally {
      this.procesando = false
    }
  }

  private async ejecutar(vivo: TrabajoVivo): Promise<void> {
    const t = vivo.t
    t.estado = 'en-curso'
    this.publicar(vivo)
    let ultimo = 0
    try {
      const v = await this.almacen.obtener(t.videoId)
      const exp = await this.montador.montar(
        v,
        t.formato,
        vivo.resolucion,
        {
          signal: vivo.control.signal,
          alAviso: (a) => {
            if (!t.avisos.includes(a)) t.avisos.push(a)
          },
          alEtapa: (etapa, p, detalle) => {
            t.etapa = etapa
            t.progresoEtapa = p
            t.progreso = progresoTotal(etapa, p)
            t.detalle = detalle
            // Como mucho 4 avisos por segundo a la interfaz.
            if (Date.now() - ultimo > 250 || p >= 1) {
              ultimo = Date.now()
              this.publicar(vivo)
            }
          }
        },
        t.id
      )
      t.estado = 'terminado'
      t.exportacion = exp
      t.progreso = 1
      const video = await this.almacen.modificar(t.videoId, (x) => ({ ...x, exportaciones: [exp, ...x.exportaciones].slice(0, 50) }))
      this.o.notificar?.('Video listo', `${t.titulo} (${Math.round(exp.duracionMs / 1000)} s)`)
      this.o.registrar?.('info', 'videos-montaje', `Video «${t.titulo}» generado: ${exp.ancho}×${exp.alto}, ${exp.duracionMs} ms, ${exp.medidas?.lufs} LUFS`)
      await this.emitirVideo(video)
    } catch (e) {
      if (e instanceof Cancelado || vivo.control.signal.aborted) t.estado = 'cancelado'
      else {
        t.estado = 'error'
        const m = (e as Error).message
        t.error = /No space left on device|ENOSPC/.test(m) ? `No queda espacio en el disco (caché de videos o carpeta de exportación): libera espacio o vacía la caché en Videos → Ajustes. Detalle: ${m}` : m
        this.o.registrar?.('error', 'videos-montaje', t.error)
        this.o.notificar?.('No se pudo generar el video', `${t.titulo}: ${t.error.slice(0, 160)}`)
      }
    } finally {
      t.terminado = Date.now()
      this.publicar(vivo)
      this.trabajos.delete(t.id)
      this.recientes = [{ ...t }, ...this.recientes].slice(0, 30)
      const video = await this.almacen.obtener(t.videoId).catch(() => undefined)
      if (video) await this.emitirVideo(video)
      if (!this.trabajos.size) this.cache.enUso.clear()
      const a = await this.almacen.ajustes()
      await this.cache.limpiar(a.cacheMaxMb * MB).catch(() => undefined)
    }
  }

  cancelar(trabajoId: string): boolean {
    const v = this.trabajos.get(trabajoId)
    if (!v) return false
    v.control.abort()
    if (v.t.estado === 'cola') {
      v.t.estado = 'cancelado'
      this.trabajos.delete(trabajoId)
      this.recientes = [{ ...v.t }, ...this.recientes].slice(0, 30)
      this.publicar(v)
      // El video deja de figurar como «generando» en la lista (antes se quedaba así hasta reabrir).
      void this.almacen
        .obtener(v.t.videoId)
        .then((video) => this.emitirVideo(video))
        .catch(() => undefined)
    }
    return true
  }

  estadoTrabajos(): Trabajo[] {
    return [...[...this.trabajos.values()].map((v) => ({ ...v.t })), ...this.recientes]
  }

  // ── Operaciones del contrato ──

  async operar<K extends NombreOperacionVideos>(op: K, e: OperacionesVideos[K]['entrada']): Promise<OperacionesVideos[K]['salida']> {
    const r = await this.hacer(op, e as never)
    return r as OperacionesVideos[K]['salida']
  }

  private async hacer(op: NombreOperacionVideos, entrada: Record<string, unknown> | undefined): Promise<unknown> {
    const e: Record<string, unknown> = entrada && typeof entrada === 'object' ? entrada : {}
    const id = typeof e.id === 'string' ? e.id : ''
    switch (op) {
      case 'listar': {
        const activos = new Set([...this.trabajos.values()].filter((x) => esTrabajoActivo(x.t)).map((x) => x.t.videoId))
        return (await this.almacen.listar())
          .filter((v) => !e.proyectoId || v.proyectoId === e.proyectoId)
          .map((v) => resumirVideo(v, activos.has(v.id), this.recientes.find((t) => t.videoId === v.id)?.estado === 'error'))
      }
      case 'crear': {
        const titulo = String(e.titulo ?? '').trim().slice(0, 160)
        if (!titulo) throw new Error('Pon un título al video.')
        if (typeof e.proyectoId !== 'string' || !e.proyectoId) throw new Error('Falta el proyecto.')
        if (this.o.proyectoExiste && !(await this.o.proyectoExiste(e.proyectoId))) throw new Error('Ese proyecto no existe en este equipo.')
        // Antes de nada más: una voz no permitida no deja un video a medias. Sin voz, Alex (`VOZ_POR_DEFECTO`).
        const voz = vozDelNarrador(e.voz)
        await this.sinCredenciales(e.proyectoId, titulo, 'El título')
        const tema = typeof e.tema === 'string' && idValido(e.tema) ? e.tema : 'oscuro'
        const v: Video = { id: nuevoId(), proyectoId: e.proyectoId, titulo, creado: Date.now(), actualizado: Date.now(), guion: { ...guionVacio(titulo, tema), voz }, clips: [], exportaciones: [] }
        await this.almacen.guardar(v)
        await this.emitirVideo(v)
        return v
      }
      case 'obtener':
        return this.almacen.obtener(id)
      case 'guardarGuion': {
        const v = await this.almacen.obtener(id)
        const r = validarGuion(e.guion, v.clips, await this.detectorSecretos(v.proyectoId))
        if (!r.ok) throw new Error(`El guion no es válido:\n- ${r.errores.join('\n- ')}`)
        const n = await this.almacen.modificar(id, (x) => ({ ...x, titulo: r.guion!.titulo, guion: r.guion! }))
        await this.emitirVideo(n)
        return { video: n, avisos: r.avisos }
      }
      case 'eliminar': {
        for (const v of this.trabajos.values()) if (v.t.videoId === id) v.control.abort()
        if (this.grabacion?.info.videoId === id) await this.grabarDetener(id, true)
        await this.almacen.eliminar(id)
        this.emitir({ tipo: 'quitado', id })
        return { ok: true }
      }
      case 'quitarClip': {
        const v = await this.almacen.obtener(id)
        const usado = v.guion.pasos.flatMap((p) => p.tramos.filter((t) => t.clip === e.clipId).map((t) => `${p.titulo} (${t.id})`))
        if (usado.length) throw new Error(`Ese clip lo usan estos tramos: ${usado.join(', ')}. Quítalos del guion antes.`)
        const n = await this.almacen.modificar(id, (x) => ({ ...x, clips: x.clips.filter((c) => c.id !== e.clipId) }))
        if (typeof e.clipId === 'string' && idValido(e.clipId)) await rm(join(this.almacen.dirClips(id), e.clipId), { recursive: true, force: true })
        await this.emitirVideo(n)
        return n
      }
      case 'renombrarClip': {
        const nombre = String(e.nombre ?? '').trim().slice(0, 80)
        if (!nombre) throw new Error('Pon un nombre.')
        await this.sinCredenciales((await this.almacen.obtener(id)).proyectoId, nombre, 'El nombre')
        const n = await this.almacen.modificar(id, (x) => ({ ...x, clips: x.clips.map((c) => (c.id === e.clipId ? { ...c, nombre } : c)) }))
        await this.emitirVideo(n)
        return n
      }
      case 'origenes': {
        const android = await dispositivosAndroid()
          .then((dispositivos) => ({ dispositivos }))
          .catch((err: Error) => ({ dispositivos: [], error: err.message }))
        const n = this.o.navegador()
        const navegadores = (n?.lista() ?? []).map((x) => ({ id: x.id, titulo: x.vista.webContents.getTitle(), url: x.vista.webContents.getURL() }))
        const sistema = sistemaEscritorio()
        // En Wayland listar las fuentes abre el selector del sistema: no se listan (se elige al empezar).
        const fuentes = sistema === 'wayland' ? undefined : await fuentesEscritorio(e.miniaturas === true).catch(() => [])
        return { android, web: { navegadores }, escritorio: { sistema, ...clicsEscritorio(), ...(fuentes ? { fuentes } : {}) } }
      }
      case 'grabarIniciar':
        return this.grabarIniciar(id, e.origen as ConfigOrigen)
      case 'grabarDetener':
        return this.grabarDetener(id, e.descartar === true)
      case 'marcar':
        if (typeof e.etiqueta === 'string' && e.etiqueta && this.grabacion) await this.sinCredenciales(this.grabacion.proyectoId, e.etiqueta, 'La etiqueta')
        return this.marcar(typeof e.etiqueta === 'string' ? e.etiqueta : undefined, typeof e.x === 'number' ? e.x : undefined, typeof e.y === 'number' ? e.y : undefined)
      case 'grabacion':
        return this.estadoGrabacion()
      case 'importar':
        return this.importar(id, typeof e.ruta === 'string' ? e.ruta : undefined)
      case 'voces':
        return { voces: [...VOCES], estado: await this.voz.estado() }
      case 'vozProbar': {
        const texto = String(e.texto ?? '').trim().slice(0, 600)
        if (!texto) throw new Error('Escribe algo para escuchar.')
        const voz = e.voz === undefined ? { ...VOZ_POR_DEFECTO } : validarVoz(e.voz)
        const r = await this.voz.generar(texto, voz)
        return { datos: new Uint8Array(await readFile(r.ruta)), duracionMs: r.ms, proveedor: r.proveedor, ...(r.aviso ? { aviso: r.aviso } : {}) }
      }
      case 'vozClave': {
        if (typeof e.region === 'string') await this.almacen.fijarAjustes({ azureRegion: e.region })
        if (e.clave !== undefined) {
          const r = await this.voz.azure.fijarClave(typeof e.clave === 'string' ? e.clave : null)
          if (!r.persistida) this.o.registrar?.('warn', 'videos-voz', 'Sin llavero seguro: la clave de Azure solo queda en memoria hasta cerrar Odesk.')
        }
        return this.voz.estado()
      }
      case 'aceptarEnvioExterno': {
        const a = await this.almacen.fijarAjustes({ envioExternoAceptado: e.aceptar === true })
        this.emitir({ tipo: 'ajustes', ajustes: a })
        return a
      }
      case 'previa': {
        const v = await this.almacen.obtener(id)
        const r = await this.montador.previa(v, String(e.tramoId ?? ''), e.formato === 'vertical' ? 'vertical' : 'horizontal', new AbortController().signal)
        return { datos: new Uint8Array(await readFile(r.ruta)), duracionMs: r.duracionMs, avisos: r.avisos }
      }
      case 'fotograma': {
        const v = await this.almacen.obtener(id)
        const c = v.clips.find((x) => x.id === e.clipId)
        if (!c) throw new Error('Ese clip no existe.')
        const ms = Math.min(Math.max(0, Number(e.ms) || 0), Math.max(0, c.duracionMs - 40))
        await this.almacen.prepararTrabajo()
        const salida = join(this.almacen.dirTrabajo, 'fotogramas', `${c.id}-${Math.round(ms)}.png`)
        // Entero o nada: otra petición del mismo fotograma a la vez leía el PNG a medio escribir.
        if (!existsSync(salida)) await escribirEntero(salida, (parcial) => ffmpeg(argsFotograma(join(this.almacen.dirClips(id), c.archivo), ms, parcial, 480)))
        return { datos: new Uint8Array(await readFile(salida)) }
      }
      case 'montar':
        return this.montar(id, e.formato === 'vertical' ? 'vertical' : 'horizontal', e.resolucion)
      case 'cancelar':
        return { ok: this.cancelar(String(e.trabajoId ?? '')) }
      case 'estado':
        return this.estadoTrabajos()
      case 'exportaciones': {
        const videos = id ? [await this.almacen.obtener(id)] : await this.almacen.listar()
        return videos.flatMap((v) => v.exportaciones).sort((a, b) => b.creada - a.creada)
      }
      case 'quitarExportacion': {
        let ruta = ''
        const n = await this.almacen.modificar(id, (x) => {
          ruta = x.exportaciones.find((z) => z.id === e.exportacionId)?.ruta ?? ''
          return { ...x, exportaciones: x.exportaciones.filter((z) => z.id !== e.exportacionId) }
        })
        if (e.borrarArchivo === true && ruta.endsWith('.mp4') && existsSync(ruta)) {
          if (this.o.dialogos.papelera) await this.o.dialogos.papelera(ruta)
          else await rm(ruta, { force: true })
        }
        await this.emitirVideo(n)
        return n
      }
      case 'abrirCarpeta': {
        // Solo un MP4 exportado (se muestra en su carpeta) o la carpeta de exportación: nunca se abre una ruta cualquiera.
        if (typeof e.ruta === 'string' && e.ruta) {
          const conocida = (await this.almacen.listar()).some((v) => v.exportaciones.some((x) => x.ruta === e.ruta))
          if (!conocida || !existsSync(e.ruta)) throw new Error('Ese archivo ya no está en la lista de exportaciones.')
          this.o.dialogos.mostrar(e.ruta)
          return { ok: true }
        }
        const carpeta = await this.almacen.carpetaExportacion()
        await mkdir(carpeta, { recursive: true }).catch(() => undefined)
        await this.o.dialogos.abrir(carpeta)
        return { ok: true }
      }
      case 'elegirCarpetaExportacion': {
        const c = await this.o.dialogos.elegirCarpeta('Carpeta de exportación de los videos')
        const a = c ? await this.almacen.fijarAjustes({ carpetaExportacion: c }) : await this.almacen.ajustes()
        this.emitir({ tipo: 'ajustes', ajustes: a })
        return a
      }
      case 'temas':
        return this.almacen.temas()
      case 'guardarTema':
        return this.almacen.guardarTema(validarTema(e.tema))
      case 'eliminarTema':
        return this.almacen.eliminarTema(id)
      case 'elegirLogo':
        return { ruta: await this.o.dialogos.elegirArchivo('Logo del tema', [{ name: 'Imagen', extensions: ['png', 'jpg', 'jpeg', 'svg', 'webp'] }]) }
      case 'elegirMusica':
        return { ruta: await this.o.dialogos.elegirArchivo('Música de fondo', [{ name: 'Audio', extensions: ['mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'opus'] }]) }
      case 'ajustes':
        return this.almacen.ajustes()
      case 'fijarAjustes': {
        const a = await this.almacen.fijarAjustes(e as Partial<AjustesVideos>)
        this.emitir({ tipo: 'ajustes', ajustes: a })
        return a
      }
      case 'kokoroLocal': {
        const local = this.kokoroLocal
        if (!local || !configKokoro().propia) throw new Error('La voz Kokoro la da el servicio de KOKORO_URL: no se instala en este equipo.')
        const accion = (e as { accion?: unknown }).accion
        if (accion === 'instalar') {
          await this.almacen.fijarAjustes({ kokoroAutomatico: true })
          void local.instalar()
        } else if (accion === 'cancelar') local.cancelar()
        else if (accion === 'quitar') {
          await this.almacen.fijarAjustes({ kokoroAutomatico: false })
          await local.quitar()
        } else throw new Error('Acción no válida.')
        return this.voz.estado()
      }
      case 'cache':
        return { bytes: await this.cache.tamano(), maxBytes: (await this.almacen.ajustes()).cacheMaxMb * MB, carpeta: this.almacen.dirCache }
      case 'vaciarCache': {
        await this.cache.vaciar()
        return { bytes: await this.cache.tamano(), maxBytes: (await this.almacen.ajustes()).cacheMaxMb * MB, carpeta: this.almacen.dirCache }
      }
      case 'descargar': {
        const exp = (await this.almacen.listar()).flatMap((v) => v.exportaciones).find((x) => x.id === e.exportacionId)
        if (!exp || !existsSync(exp.ruta)) throw new Error('Esa exportación ya no existe en el PC.')
        const tope = (await this.almacen.ajustes()).descargaMovilMaxMb * MB
        const { size } = await stat(exp.ruta)
        if (size > tope) throw new Error(`El video ocupa ${Math.round(size / MB)} MB y el tope de descarga al celular es ${Math.round(tope / MB)} MB (Videos → Ajustes).`)
        return { datos: new Uint8Array(await readFile(exp.ruta)), nombre: basename(exp.ruta), tipo: 'video/mp4', bytes: size, limite: tope }
      }
    }
    throw new Error(`Operación desconocida: ${String(op)}`)
  }
}

export type { Exportacion }
export { adbBinario }
