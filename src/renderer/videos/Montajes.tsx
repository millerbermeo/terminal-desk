import { useState } from 'react'
import { NOMBRE_ETAPA, esTrabajoActivo, type EtapaTrabajo, type Trabajo } from '@shared/videos'
import { mensajeError, useVideos } from './almacen'
import { fechaCorta } from './util'

const ETAPAS: EtapaTrabajo[] = ['preparar', 'voz', 'capas', 'tramos', 'union', 'audio', 'final', 'comprobar']
const NOMBRE_ESTADO: Record<Trabajo['estado'], string> = { cola: 'En cola', 'en-curso': 'Montando', terminado: 'Terminado', error: 'Error', cancelado: 'Cancelado' }

/** Cola de montajes de todos los videos: progreso por etapa, cancelar, errores y avisos. */
export function Montajes({ onAbrir }: { onAbrir(videoId: string): void }) {
  const { trabajos, cargado } = useVideos()
  if (!cargado) return <p className="vd-vacio">Cargando…</p>
  if (!trabajos.length)
    return (
      <div className="vd-vacio grande">
        <p>No hay montajes.</p>
        <p className="ayuda">Exporta un video desde su pestaña «Exportar»: el montaje corre aquí, de uno en uno, aunque cierres la sección.</p>
      </div>
    )
  return (
    <ul className="vd-trabajos">
      {trabajos.map((t) => (
        <TarjetaTrabajo key={t.id} t={t} onAbrir={() => onAbrir(t.videoId)} />
      ))}
    </ul>
  )
}

export function TarjetaTrabajo({ t, onAbrir }: { t: Trabajo; onAbrir?: () => void }) {
  const [error, setError] = useState<string | null>(null)
  const activo = esTrabajoActivo(t)
  const cancelar = async (): Promise<void> => {
    try {
      await window.api.videos.operar('cancelar', { trabajoId: t.id })
    } catch (err) {
      setError(mensajeError(err))
    }
  }
  const actual = t.etapa ? ETAPAS.indexOf(t.etapa) : -1
  return (
    <li className={`vd-trabajo ${t.estado}`}>
      <header>
        <strong>{t.titulo}</strong>
        <span className={`vd-estado ${t.estado === 'terminado' ? 'ok' : t.estado === 'error' ? 'error' : activo ? 'vivo' : 'tenue'}`}>{NOMBRE_ESTADO[t.estado]}</span>
        <span className="ayuda">
          {t.formato === 'vertical' ? 'Vertical' : 'Horizontal'} · {fechaCorta(t.creado)}
        </span>
        <span className="vd-espacio" />
        {onAbrir && (
          <button className="enlace" onClick={onAbrir}>
            Abrir video
          </button>
        )}
        {activo && <button onClick={() => void cancelar()}>Cancelar</button>}
        {t.exportacion && <button onClick={() => void window.api.videos.operar('abrirCarpeta', { ruta: t.exportacion!.ruta })}>Mostrar archivo</button>}
      </header>
      {activo && (
        <>
          <div className="vd-progreso" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(t.progreso * 100)} aria-label={`Progreso de ${t.titulo}`}>
            <span style={{ width: `${Math.round(t.progreso * 100)}%` }} />
          </div>
          <ol className="vd-etapas" aria-label="Etapas">
            {ETAPAS.map((e, i) => (
              <li key={e} className={i < actual ? 'hecha' : i === actual ? 'actual' : ''}>
                {NOMBRE_ETAPA[e]}
                {i === actual && t.progresoEtapa > 0 && ` ${Math.round(t.progresoEtapa * 100)} %`}
              </li>
            ))}
          </ol>
          {t.detalle && <p className="ayuda">{t.detalle}</p>}
        </>
      )}
      {t.estado === 'error' && t.error && (
        <pre className="vd-error-bloque" role="alert">
          {t.error}
        </pre>
      )}
      {t.exportacion?.medidas && (
        <p className="ayuda">
          Video {(t.exportacion.medidas.videoMs / 1000).toFixed(2)} s · audio {(t.exportacion.medidas.audioMs / 1000).toFixed(2)} s · {t.exportacion.medidas.lufs.toFixed(1)} LUFS
        </p>
      )}
      {t.avisos.length > 0 && (
        <ul className="vd-avisos">
          {t.avisos.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
      )}
      {error && <p className="vd-error-linea">{error}</p>}
    </li>
  )
}
