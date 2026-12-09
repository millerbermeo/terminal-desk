import { useCallback, useEffect, useState } from 'react'
import type { Proyecto } from '@shared/modelos'
import type { Video } from '@shared/videos'
import { confirmar } from '../confirmar'
import { mensajeError, useVideos } from './almacen'
import { Clips } from './Clips'
import { EditorGuion } from './EditorGuion'
import { Exportar } from './Exportar'
import { Grabar } from './Grabar'

type Seccion = 'guion' | 'grabar' | 'clips' | 'exportar'
const NOMBRES: Record<Seccion, string> = { guion: 'Guion', grabar: 'Grabar', clips: 'Clips', exportar: 'Exportar' }

/** Un video: su guion, la grabación de clips, los clips y la exportación. Se relee cuando main avisa de un cambio (IA, celular). */
export function DetalleVideo({ id, proyectos, onSucio }: { id: string; proyectos: Proyecto[]; onSucio?(sucio: boolean): void }) {
  const { videos } = useVideos()
  const actualizado = videos.find((v) => v.id === id)?.actualizado
  const [video, setVideo] = useState<Video | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [seccion, setSeccion] = useState<Seccion>('guion')
  const [guionSucio, setGuionSucio] = useState(false)

  useEffect(() => onSucio?.(guionSucio), [guionSucio, onSucio])
  // Al cerrar este video ya no hay cambios pendientes que proteger.
  useEffect(() => () => onSucio?.(false), [onSucio])

  const cargar = useCallback(async () => {
    try {
      setVideo(await window.api.videos.operar('obtener', { id }))
      setError(null)
    } catch (err) {
      setError(mensajeError(err))
    }
  }, [id])

  useEffect(() => {
    void cargar()
  }, [cargar, actualizado])

  // Sin clips, lo primero es grabar.
  useEffect(() => {
    if (video && !video.clips.length && seccion === 'guion') setSeccion('grabar')
    // Solo al cargar el video por primera vez.
  }, [video?.id])

  if (error && !video)
    return (
      <div className="vd-error" role="alert">
        <p>{error}</p>
        <button onClick={() => void cargar()}>Reintentar</button>
      </div>
    )
  if (!video) return <p className="vd-vacio">Cargando el video…</p>

  const proyecto = proyectos.find((p) => p.id === video.proyectoId)
  const eliminar = async (): Promise<void> => {
    const ok = await confirmar({
      titulo: `Borrar «${video.titulo}»`,
      texto: 'Se borran el guion y los clips grabados de este video.\n\nLos MP4 ya exportados se quedan en su carpeta.',
      etiqueta: 'Borrar',
      tono: 'peligro'
    })
    if (!ok) return
    try {
      await window.api.videos.operar('eliminar', { id })
    } catch (err) {
      setError(mensajeError(err))
    }
  }

  return (
    <div className="vd-video">
      <header className="vd-video-cab">
        <div>
          <h3>{video.titulo}</h3>
          <span className="ayuda">{proyecto?.nombre ?? 'Proyecto no disponible en este equipo'}</span>
        </div>
        <div className="segmentado" role="tablist" aria-label="Secciones del video">
          {(Object.keys(NOMBRES) as Seccion[]).map((s) => (
            <button key={s} role="tab" aria-selected={seccion === s} className={seccion === s ? 'on' : ''} onClick={() => setSeccion(s)}>
              {NOMBRES[s]}
              {s === 'guion' && guionSucio && (
                <span className="vd-sucio" title="Cambios sin guardar" aria-label="cambios sin guardar">
                  {' '}
                  •
                </span>
              )}
              {s === 'clips' && video.clips.length > 0 && <span className="vc-cuenta">{video.clips.length}</span>}
            </button>
          ))}
        </div>
        <button className="peligro" onClick={() => void eliminar()} title="Borrar este video">
          Borrar
        </button>
      </header>
      {error && (
        <p className="vd-error-linea" role="alert">
          {error}
        </p>
      )}
      <div className="vd-seccion">
        {/* El editor sigue montado al cambiar de sección: antes se desmontaba y los cambios sin guardar se perdían sin aviso. */}
        <div style={{ display: seccion === 'guion' ? 'contents' : 'none' }}>
          <EditorGuion video={video} onGuardado={setVideo} onIrAGrabar={() => setSeccion('grabar')} onSucio={setGuionSucio} />
        </div>
        {seccion === 'grabar' && <Grabar video={video} onClip={(v) => { setVideo(v); setSeccion('clips') }} />}
        {seccion === 'clips' && <Clips video={video} onCambio={setVideo} onIrAGrabar={() => setSeccion('grabar')} />}
        {seccion === 'exportar' && <Exportar video={video} onCambio={setVideo} guionSinGuardar={guionSucio} />}
      </div>
    </div>
  )
}
