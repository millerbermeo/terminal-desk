import { NOMBRE_ETAPA, VOCES, VOZ_POR_DEFECTO, esTrabajoActivo, type ConfigOrigen, type ConfigVoz, type Trabajo, type Video } from '@shared/videos'
import type { ResultadoHerramienta } from '@shared/core/herramientas'
import type { ContextoOdesk } from '../core/herramientas-odesk'
import type { ServicioVideos } from './servicio'

type E = Record<string, unknown>
const MAX = 30_000
const json = (v: unknown): ResultadoHerramienta => {
  const t = JSON.stringify(v, null, 1)
  return { texto: t.length > MAX ? t.slice(0, MAX) + '\n[… recortado]' : t }
}
const s = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)

const trabajoParaIa = (t: Trabajo): Record<string, unknown> => ({
  id: t.id,
  video_id: t.videoId,
  titulo: t.titulo,
  formato: t.formato,
  estado: t.estado,
  ...(t.etapa ? { etapa: NOMBRE_ETAPA[t.etapa] } : {}),
  progreso: `${Math.round(t.progreso * 100)} %`,
  ...(t.detalle ? { detalle: t.detalle } : {}),
  ...(t.avisos.length ? { avisos: t.avisos } : {}),
  ...(t.error ? { error: t.error } : {}),
  ...(t.exportacion ? { archivo: t.exportacion.ruta, duracion_s: t.exportacion.duracionMs / 1000, medidas: t.exportacion.medidas } : {})
})

/** Vista del video para el modelo: el guion tal cual y los clips con sus eventos (sin rutas internas). */
const videoParaIa = (v: Video): Record<string, unknown> => ({
  id: v.id,
  titulo: v.titulo,
  guion: v.guion,
  clips: v.clips.map((c) => ({
    id: c.id,
    nombre: c.nombre,
    origen: c.origen,
    duracionMs: c.duracionMs,
    tamano: `${c.ancho}×${c.alto}`,
    marco: c.marco,
    eventos: c.eventos.map((e) => ({ tipo: e.tipo, ms: e.ms, ...(e.x !== undefined ? { x: +e.x.toFixed(3), y: +(e.y ?? 0).toFixed(3) } : {}), ...(e.etiqueta ? { etiqueta: e.etiqueta } : {}), fuente: e.fuente })),
    ...(c.sensibles.length ? { sensibles: c.sensibles.map((x) => ({ desdeMs: x.desdeMs, hastaMs: x.hastaMs })) } : {}),
    ...(c.avisos.length ? { avisos: c.avisos } : {})
  })),
  exportaciones: v.exportaciones.length
})

/**
 * Herramientas `video_*` sobre el mismo servicio que la pantalla. Enviar la narración fuera de este equipo por primera vez (Azure, o
 * Kokoro en otra máquina) se pregunta en Odesk (aviso de privacidad); sin respuesta se deniega.
 */
export class ControlVideosIA {
  constructor(
    private readonly v: ServicioVideos,
    private readonly confirmar: (pregunta: string, cliente?: string) => Promise<boolean>
  ) {}

  async ejecutar(nombre: string, e: E, ctx: ContextoOdesk = {}): Promise<ResultadoHerramienta> {
    try {
      return await this.hacer(nombre, e, ctx)
    } catch (err) {
      return { texto: (err as Error).message, error: true }
    }
  }

  private async consentimiento(proveedor: string, ctx: ContextoOdesk): Promise<void> {
    if (!VOCES.some((v) => v.proveedor === proveedor) || !this.v.voz.externo(proveedor as ConfigVoz['proveedor'])) return
    const a = await this.v.operar('ajustes', {})
    if (a.envioExternoAceptado) return
    const servicio = proveedor === 'azure' ? 'la voz en línea (Azure Speech de Microsoft)' : 'el servicio de voz Kokoro, que está en otra máquina'
    const ok = await this.confirmar(
      `Para sintetizar la narración, ${servicio} recibe el TEXTO de la narración fuera de este equipo. ¿Aceptas enviarlo? (Puedes cambiarlo en Videos → Ajustes; piper, y Kokoro en este mismo equipo, no envían nada.)`,
      ctx.cliente
    ).catch(() => false)
    if (!ok) throw new Error('La persona no aceptó enviar la narración fuera de este equipo. Usa una voz de este equipo (piper, o Kokoro con el servicio aquí) o pídele que lo acepte en Videos → Ajustes.')
    await this.v.operar('aceptarEnvioExterno', { aceptar: true })
  }

  private async hacer(nombre: string, e: E, ctx: ContextoOdesk): Promise<ResultadoHerramienta> {
    switch (nombre) {
      case 'video_proyectos': {
        const p = s(e.proyecto_id) ?? ctx.proyectoId
        return json(await this.v.operar('listar', p && p !== 'todos' ? { proyectoId: p } : {}))
      }
      case 'video_crear': {
        const p = s(e.proyecto_id) ?? ctx.proyectoId
        if (!p) throw new Error('Indica proyecto_id (odesk_proyectos): esta conversación no está ligada a un proyecto.')
        const v = await this.v.operar('crear', { proyectoId: p, titulo: String(e.titulo ?? ''), ...(s(e.tema) ? { tema: s(e.tema)! } : {}), ...(s(e.voz) ? { voz: s(e.voz)! } : {}) })
        return json({ id: v.id, titulo: v.titulo, guion: v.guion })
      }
      case 'video_guion_leer':
        return json(videoParaIa(await this.v.operar('obtener', { id: String(e.video_id ?? '') })))
      case 'video_guion_guardar': {
        const r = await this.v.operar('guardarGuion', { id: String(e.video_id ?? ''), guion: e.guion as never })
        return json({ guardado: true, pasos: r.video.guion.pasos.length, avisos: r.avisos })
      }
      case 'video_grabar_iniciar': {
        const o = String(e.origen ?? '')
        const origen: ConfigOrigen =
          o === 'android'
            ? { tipo: 'android', ...(s(e.dispositivo) ? { serie: s(e.dispositivo)! } : {}) }
            : o === 'web'
              ? { tipo: 'web', url: String(e.url ?? ''), ...(s(e.tamano) ? { preset: s(e.tamano) as 'escritorio' } : {}), ...(typeof e.ancho === 'number' ? { ancho: e.ancho } : {}), ...(typeof e.alto === 'number' ? { alto: e.alto } : {}) }
              : o === 'escritorio'
                ? { tipo: 'escritorio', fuenteId: String(e.fuente_id ?? '') }
                : { tipo: 'archivo', ruta: String(e.ruta ?? '') }
        if (origen.tipo === 'archivo') {
          if (!origen.ruta.trim()) throw new Error('Indica la ruta del archivo de video (ruta).')
          const r = await this.v.operar('importar', { id: String(e.video_id ?? ''), ruta: origen.ruta })
          return json({ clip: r.clip && { id: r.clip.id, duracionMs: r.clip.duracionMs, tamano: `${r.clip.ancho}×${r.clip.alto}`, avisos: r.clip.avisos } })
        }
        const g = await this.v.operar('grabarIniciar', { id: String(e.video_id ?? ''), origen })
        return json({ grabando: true, ...g, consejo: 'Maneja la app con calma (≈1 s entre acciones) y llama a video_marcar al empezar cada paso. Al terminar: video_grabar_detener.' })
      }
      case 'video_grabar_detener': {
        const r = await this.v.operar('grabarDetener', { id: String(e.video_id ?? ''), ...(e.descartar === true ? { descartar: true } : {}) })
        if (!r.clip) return { texto: 'Grabación descartada.' }
        const c = r.clip
        return json({ clip: { id: c.id, duracionMs: c.duracionMs, tamano: `${c.ancho}×${c.alto}`, eventos: c.eventos.length, marcadores: c.eventos.filter((x) => x.tipo === 'marcador').map((x) => ({ ms: x.ms, etiqueta: x.etiqueta })), sensibles: c.sensibles.length, avisos: c.avisos } })
      }
      case 'video_marcar':
        return json(await this.v.operar('marcar', s(e.etiqueta) ? { etiqueta: s(e.etiqueta)! } : {}))
      case 'video_voz_probar': {
        // Sin nada, la voz por defecto (Alex); con solo la voz, su proveedor; con solo el proveedor, su primera voz masculina.
        const pedida = s(e.voz)
        const proveedor = (s(e.proveedor) ?? VOCES.find((x) => x.id === pedida)?.proveedor ?? VOZ_POR_DEFECTO.proveedor) as ConfigVoz['proveedor']
        const voz = pedida ?? (proveedor === VOZ_POR_DEFECTO.proveedor ? VOZ_POR_DEFECTO.voz : (VOCES.find((x) => x.proveedor === proveedor && x.genero === 'masculina')?.id ?? ''))
        await this.consentimiento(proveedor, ctx)
        const r = await this.v.operar('vozProbar', { texto: String(e.texto ?? ''), voz: { proveedor, voz, velocidad: typeof e.velocidad === 'number' ? e.velocidad : 1 } })
        return json({ duracion_ms: r.duracionMs, proveedor: r.proveedor, ...(r.aviso ? { aviso: r.aviso } : {}) })
      }
      case 'video_montar': {
        const id = String(e.video_id ?? '')
        const v = await this.v.operar('obtener', { id })
        await this.consentimiento(v.guion.voz.proveedor, ctx)
        const t = await this.v.operar('montar', { id, ...(e.formato === 'vertical' ? { formato: 'vertical' as const } : {}), ...(typeof e.ancho === 'number' && typeof e.alto === 'number' ? { resolucion: { ancho: e.ancho, alto: e.alto } } : {}) })
        return json({ ...trabajoParaIa(t), consejo: 'Sigue el avance con video_estado (esperar_s para esperar a que termine).' })
      }
      case 'video_estado': {
        const espera = Math.min(300, Math.max(0, Number(e.esperar_s) || 0)) * 1000
        const fin = Date.now() + espera
        while (espera && Date.now() < fin && (await this.v.operar('estado', {})).some(esTrabajoActivo)) await new Promise((r) => setTimeout(r, 2000))
        const [trabajos, grabacion, origenes] = await Promise.all([this.v.operar('estado', {}), this.v.operar('grabacion', {}), this.v.operar('origenes', {})])
        return json({
          trabajos: trabajos.slice(0, 10).map(trabajoParaIa),
          grabacion,
          origenes: {
            android: origenes.android,
            web: origenes.web.navegadores,
            escritorio: { sistema: origenes.escritorio.sistema, clics: origenes.escritorio.clics, nota: origenes.escritorio.nota, fuentes: origenes.escritorio.fuentes?.map((f) => ({ id: f.id, nombre: f.nombre, tipo: f.tipo })) }
          }
        })
      }
      case 'video_exportaciones':
        return json(await this.v.operar('exportaciones', s(e.video_id) ? { id: s(e.video_id)! } : {}))
    }
    return { texto: `Herramienta desconocida: ${nombre}`, error: true }
  }
}
