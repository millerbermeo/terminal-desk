import { porcentaje } from '@shared/compilaciones'
import { resumenActivas, useCompilaciones } from './almacen'
import { useAhora } from './Detalle'

/**
 * Indicador de la barra lateral: anillo y porcentaje de la compilación en marcha (y cuántas hay si son varias). Lleva su propio reloj
 * de 1 s para que el % avance entre eventos sin repintar toda la barra lateral.
 */
export function IndicadorCompilaciones() {
  const { compilaciones } = useCompilaciones()
  const hay = compilaciones.some((c) => c.estado === 'preparando' || c.estado === 'compilando' || c.estado === 'en-cola')
  const ahora = useAhora(hay)
  const r = resumenActivas(compilaciones, ahora)
  if (!r.activas) return null
  const pct = r.progreso !== undefined ? porcentaje(r.progreso) : undefined
  return (
    <span className="cmp-indicador" title={`${r.titulo ?? 'En cola'}${pct !== undefined ? ` · ${pct} %` : ''} · ${r.activas} activa${r.activas > 1 ? 's' : ''}`} role="status" aria-label={`Compilando: ${pct ?? 0} %`}>
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="10" cy="10" r="8" className="pista" />
        <circle cx="10" cy="10" r="8" className="avance" style={{ strokeDashoffset: 50.27 * (1 - (pct ?? 0) / 100) }} />
      </svg>
      {pct !== undefined && <span className="cmp-indicador-pct">{pct}%</span>}
      {r.activas > 1 && <span>·{r.activas}</span>}
    </span>
  )
}
