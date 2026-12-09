import { describe, expect, it } from 'vitest'
import { aplicarEventoVideos, resumenVideosActivos, type EstadoVideos } from '../src/renderer/videos/almacen'
import type { ResumenVideo, Trabajo } from '../src/shared/videos'

const resumen = (id: string, actualizado: number): ResumenVideo => ({ id, proyectoId: 'p', titulo: id, actualizado, pasos: 0, clips: 0, estado: 'vacio' })
const trabajo = (id: string, estado: Trabajo['estado'], creado: number, progreso = 0): Trabajo => ({ id, videoId: 'v', titulo: id, proyectoId: 'p', formato: 'horizontal', estado, progresoEtapa: 0, progreso, creado, avisos: [] })
const vacio: EstadoVideos = { videos: [], trabajos: [], grabacion: null, cargado: true }

describe('almacén de Videos (interfaz)', () => {
  it('sustituye un video por id y ordena por fecha de cambio', () => {
    let s = aplicarEventoVideos(vacio, { tipo: 'video', video: resumen('a', 1) })
    s = aplicarEventoVideos(s, { tipo: 'video', video: resumen('b', 2) })
    s = aplicarEventoVideos(s, { tipo: 'video', video: resumen('a', 3) })
    expect(s.videos.map((v) => `${v.id}${v.actualizado}`)).toEqual(['a3', 'b2'])
    s = aplicarEventoVideos(s, { tipo: 'quitado', id: 'a' })
    expect(s.videos.map((v) => v.id)).toEqual(['b'])
  })

  it('actualiza los trabajos sin duplicarlos y resume los activos', () => {
    let s = aplicarEventoVideos(vacio, { tipo: 'trabajo', trabajo: trabajo('t1', 'cola', 1) })
    s = aplicarEventoVideos(s, { tipo: 'trabajo', trabajo: trabajo('t2', 'terminado', 2) })
    s = aplicarEventoVideos(s, { tipo: 'trabajo', trabajo: trabajo('t1', 'en-curso', 1, 0.4) })
    expect(s.trabajos.map((t) => t.id)).toEqual(['t2', 't1'])
    expect(resumenVideosActivos(s)).toEqual({ activos: 1, grabando: false, progreso: 0.4, titulo: 't1' })
    s = aplicarEventoVideos(s, { tipo: 'grabacion', grabacion: { videoId: 'v', origen: 'android', inicio: 0, descripcion: 'x', eventos: 0, marcadores: 0, partes: 1 } })
    expect(resumenVideosActivos(s).grabando).toBe(true)
  })
})
