import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { alCambiarArchivos } from '../versiones/cambios-locales'
import { useGit, type ContextoGit } from '../versiones/useGit'
import { IconoCerrar } from './Iconos'
import { VersionesCambios } from './VersionesCambios'
import { VersionesHistorial } from './VersionesHistorial'

/** «Cambios»: el control de versiones del proyecto al lado del chat (no lo tapa ni lo bloquea), actualizado solo. */
export function PanelCambios({ proyectoId, onCerrar }: { proyectoId: string; onCerrar: () => void }) {
  const [pestana, setPestana] = useState<'cambios' | 'historial'>('cambios')
  const [aviso, setAviso] = useState('')
  const { estado, error, setError, ocupado, recargar, run, aplicar, tick } = useGit(proyectoId, true)
  const panel = useRef<HTMLElement>(null)
  const temporizador = useRef<number | undefined>(undefined)

  useEffect(() => alCambiarArchivos(proyectoId, () => void recargar(true)), [proyectoId, recargar])
  useEffect(() => () => window.clearTimeout(temporizador.current), [])
  useEffect(() => panel.current?.focus(), [])

  const avisar = useCallback((texto: string): void => {
    setAviso(texto)
    window.clearTimeout(temporizador.current)
    temporizador.current = window.setTimeout(() => setAviso(''), 6000)
  }, [])

  const c: ContextoGit | null = estado?.repo
    ? { proyectoId, estado, run, ocupado, aplicar, tick, recargar, avisar, avisarConflictos: setError, mostrarError: setError, ocupadoGlobal: ocupado !== '' }
    : null

  return createPortal(
    <aside
      ref={panel}
      tabIndex={-1}
      className="pcb"
      role="dialog"
      aria-modal="false"
      aria-label="Cambios del proyecto"
      // Con una confirmación abierta, Escape la cierra a ella y no al panel.
      onKeyDown={(e) => e.key === 'Escape' && !panel.current?.querySelector('.modal-fondo') && onCerrar()}
    >
      <header className="pcb-cab">
        {(['cambios', 'historial'] as const).map((p) => (
          <button key={p} className={pestana === p ? 'on' : ''} aria-pressed={pestana === p} onClick={() => setPestana(p)}>
            {p === 'cambios' ? 'Cambios' : 'Historial'}
          </button>
        ))}
        <span className="ag-espacio" />
        <button className="icono" onClick={onCerrar} aria-label="Cerrar" title="Cerrar (Esc)">
          <IconoCerrar />
        </button>
      </header>
      {error && <p className="tareas-error-texto pcb-nota" role="alert">{error}</p>}
      {aviso && <p className="ayuda pcb-nota" role="status">{aviso}</p>}
      {!c ? (
        <p className="tareas-vacio">{error ? 'No se pudo leer el repositorio.' : 'Cargando…'}</p>
      ) : pestana === 'cambios' ? (
        <VersionesCambios c={c} />
      ) : (
        <VersionesHistorial c={c} />
      )}
    </aside>,
    document.body
  )
}
