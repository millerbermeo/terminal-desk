import { useEffect, useState } from 'react'
import { NOMBRE_ORIGEN, duracionTexto, type Clip, type Video } from '@shared/videos'
import { confirmar } from '../confirmar'
import { mensajeError } from './almacen'
import { fechaCorta, useUrlBlob } from './util'

/** Los clips grabados o importados de un video: nombre, origen, duración, eventos, zonas difuminadas y avisos. */
export function Clips({ video, onCambio, onIrAGrabar }: { video: Video; onCambio(v: Video): void; onIrAGrabar(): void }) {
  const [error, setError] = useState<string | null>(null)
  if (!video.clips.length)
    return (
      <div className="vd-vacio">
        <p>Este video aún no tiene clips.</p>
        <button className="primario" onClick={onIrAGrabar}>
          Grabar o importar
        </button>
      </div>
    )

  const quitar = async (c: Clip): Promise<void> => {
    const ok = await confirmar({ titulo: `Quitar el clip «${c.nombre}»`, texto: 'Se borra el archivo del clip de la caché de videos.', etiqueta: 'Quitar', tono: 'peligro' })
    if (!ok) return
    try {
      onCambio(await window.api.videos.operar('quitarClip', { id: video.id, clipId: c.id }))
      setError(null)
    } catch (err) {
      setError(mensajeError(err))
    }
  }
  const renombrar = async (c: Clip, nombre: string): Promise<void> => {
    if (!nombre.trim() || nombre === c.nombre) return
    try {
      onCambio(await window.api.videos.operar('renombrarClip', { id: video.id, clipId: c.id, nombre: nombre.trim() }))
    } catch (err) {
      setError(mensajeError(err))
    }
  }

  return (
    <div className="vd-clips">
      {error && <p className="vd-error-linea" role="alert">{error}</p>}
      <ul>
        {video.clips.map((c) => {
          const toques = c.eventos.filter((e) => e.tipo === 'toque' || e.tipo === 'clic').length
          const marcadores = c.eventos.filter((e) => e.tipo === 'marcador').length
          return (
            <li key={c.id} className="vd-clip">
              <MiniaturaClip videoId={video.id} clip={c} />
              <div className="vd-clip-info">
                <input defaultValue={c.nombre} maxLength={120} aria-label="Nombre del clip" onBlur={(e) => void renombrar(c, e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
                <span className="ayuda">
                  {NOMBRE_ORIGEN[c.origen]}
                  {c.dispositivo?.modelo ? ` · ${c.dispositivo.modelo}` : ''}
                  {c.rotulo ? ` · ${c.rotulo}` : ''} · {duracionTexto(c.duracionMs)} · {c.ancho}×{c.alto} a {c.fps} fps · {fechaCorta(c.creado)}
                </span>
                <span className="ayuda">
                  {toques} toque{toques === 1 ? '' : 's'}/clic{toques === 1 ? '' : 's'} · {marcadores} marcador{marcadores === 1 ? '' : 'es'}
                  {c.sensibles.length > 0 && ` · ${c.sensibles.length} zona${c.sensibles.length === 1 ? '' : 's'} difuminada${c.sensibles.length === 1 ? '' : 's'}`}
                  {c.uniones?.length ? ` · ${c.uniones.length + 1} partes unidas` : ''}
                </span>
                {c.avisos.length > 0 && (
                  <ul className="vd-avisos">
                    {c.avisos.map((a) => (
                      <li key={a}>{a}</li>
                    ))}
                  </ul>
                )}
              </div>
              <button className="peligro" onClick={() => void quitar(c)}>
                Quitar
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function MiniaturaClip({ videoId, clip }: { videoId: string; clip: Clip }) {
  const [datos, setDatos] = useState<Uint8Array | null>(null)
  const url = useUrlBlob(datos, 'image/png')
  useEffect(() => {
    let vivo = true
    window.api.videos
      .operar('fotograma', { id: videoId, clipId: clip.id, ms: Math.min(1000, clip.duracionMs / 2) })
      .then((r) => vivo && setDatos(r.datos))
      .catch(() => undefined)
    return () => {
      vivo = false
    }
  }, [videoId, clip.id, clip.duracionMs])
  return <figure className="vd-miniatura">{url ? <img src={url} alt="" /> : <span className="vd-miniatura-vacia" />}</figure>
}
