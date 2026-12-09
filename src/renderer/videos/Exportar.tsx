import { useState } from 'react'
import { RESOLUCIONES, dimensionesSalida, duracionTexto, esTrabajoActivo, tamanoTexto, type Exportacion, type Formato, type Video } from '@shared/videos'
import { validarGuion } from '@shared/videos-guion'
import { confirmar } from '../confirmar'
import { mensajeError, useVideos } from './almacen'
import { TarjetaTrabajo } from './Montajes'
import { asegurarConsentimientoVoz, fechaCorta } from './util'

/** Exportar el video (formato y resolución) y sus exportaciones anteriores con las comprobaciones de duración y sonoridad. */
export function Exportar({ video, onCambio, guionSinGuardar }: { video: Video; onCambio(v: Video): void; guionSinGuardar?: boolean }) {
  const { trabajos } = useVideos()
  const [formato, setFormato] = useState<Formato>('horizontal')
  const [res, setRes] = useState(`${video.guion.resolucion.ancho}x${video.guion.resolucion.alto}`)
  const [error, setError] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)
  const propios = trabajos.filter((t) => t.videoId === video.id)
  const activo = propios.some(esTrabajoActivo)
  const tramos = video.guion.pasos.reduce((n, p) => n + p.tramos.length, 0)
  const valido = validarGuion(video.guion, video.clips)
  const [an, al] = res.split('x').map(Number) as [number, number]
  const salida = dimensionesSalida({ ancho: an, alto: al }, formato)

  const montar = async (): Promise<void> => {
    if (!(await asegurarConsentimientoVoz(video.guion.voz.proveedor))) return
    setEnviando(true)
    setError(null)
    try {
      await window.api.videos.operar('montar', { id: video.id, formato, resolucion: { ancho: an, alto: al } })
    } catch (err) {
      setError(mensajeError(err))
    } finally {
      setEnviando(false)
    }
  }

  const quitar = async (x: Exportacion): Promise<void> => {
    const ok = await confirmar({
      titulo: 'Quitar la exportación',
      texto: `${x.ruta}\n\nSe quita de la lista y el MP4 va a la papelera.`,
      etiqueta: 'Quitar y borrar',
      cancelar: 'Cancelar',
      tono: 'peligro'
    })
    try {
      if (ok) onCambio(await window.api.videos.operar('quitarExportacion', { id: video.id, exportacionId: x.id, borrarArchivo: true }))
    } catch (err) {
      setError(mensajeError(err))
    }
  }

  return (
    <div className="vd-exportar">
      {guionSinGuardar && (
        <p className="vd-mensaje aviso" role="status">
          El guion tiene cambios sin guardar: se genera lo guardado. Vuelve a «Guion» y guarda para incluirlos.
        </p>
      )}
      <section className="vd-bloque">
        <h4>Exportar a MP4</h4>
        <div className="vd-rejilla">
          <div>
            <span className="vd-etiqueta">Formato</span>
            <div className="segmentado" role="radiogroup" aria-label="Formato">
              {(['horizontal', 'vertical'] as Formato[]).map((f) => (
                <button key={f} role="radio" aria-checked={formato === f} className={formato === f ? 'on' : ''} onClick={() => setFormato(f)}>
                  {f === 'horizontal' ? 'Horizontal 16:9' : 'Vertical 9:16'}
                </button>
              ))}
            </div>
          </div>
          <label>
            Resolución
            <select value={res} onChange={(e) => setRes(e.target.value)}>
              {RESOLUCIONES.map((r) => (
                <option key={r.nombre} value={`${r.ancho}x${r.alto}`}>
                  {r.nombre}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="ayuda">
          Salida {salida.ancho}×{salida.alto} a {video.guion.resolucion.fps} fps · H.264 + AAC · voz normalizada a −16 LUFS. Al terminar se comprueba que audio y video duren lo mismo.
        </p>
        {!tramos && <p className="vd-mensaje aviso">El guion no tiene tramos todavía.</p>}
        {!valido.ok && <p className="vd-mensaje error">El guion tiene errores: {valido.errores[0]}</p>}
        <div className="vd-linea">
          <span className="vd-espacio" />
          <button className="primario" onClick={() => void montar()} disabled={enviando || activo || !tramos || !valido.ok}>
            {activo ? 'Montando…' : enviando ? 'Encolando…' : 'Exportar'}
          </button>
        </div>
        {error && <p className="vd-error-linea" role="alert">{error}</p>}
      </section>

      {propios.length > 0 && (
        <section className="vd-bloque">
          <h4>Montajes</h4>
          <ul className="vd-trabajos">
            {propios.slice(0, 5).map((t) => (
              <TarjetaTrabajo key={t.id} t={t} />
            ))}
          </ul>
        </section>
      )}

      <section className="vd-bloque">
        <h4>Exportaciones</h4>
        {!video.exportaciones.length && <p className="ayuda">Todavía no hay ninguna.</p>}
        <ul className="vd-exportaciones">
          {[...video.exportaciones]
            .sort((a, b) => b.creada - a.creada)
            .map((x) => {
              const desfase = x.medidas ? Math.abs(x.medidas.videoMs - x.medidas.audioMs) : 0
              return (
                <li key={x.id}>
                  <div>
                    <strong>{x.ruta.split(/[\\/]/).pop()}</strong>
                    <span className="ayuda">
                      {x.ancho}×{x.alto} · {duracionTexto(x.duracionMs)} · {tamanoTexto(x.bytes)} · {fechaCorta(x.creada)}
                    </span>
                    {x.medidas && (
                      <span className={`ayuda${desfase > 50 || Math.abs(x.medidas.lufs + 16) > 1 ? ' vd-aviso-chico' : ''}`}>
                        Video {(x.medidas.videoMs / 1000).toFixed(2)} s · audio {(x.medidas.audioMs / 1000).toFixed(2)} s · {x.medidas.lufs.toFixed(1)} LUFS
                      </span>
                    )}
                  </div>
                  <span className="vd-espacio" />
                  <button onClick={() => void window.api.videos.operar('abrirCarpeta', { ruta: x.ruta }).catch((err) => setError(mensajeError(err)))}>Mostrar</button>
                  <button className="peligro" onClick={() => void quitar(x)}>
                    Quitar
                  </button>
                </li>
              )
            })}
        </ul>
        <button className="enlace" onClick={() => void window.api.videos.operar('abrirCarpeta', {}).catch((err) => setError(mensajeError(err)))}>
          Abrir la carpeta de exportación
        </button>
      </section>
    </div>
  )
}
