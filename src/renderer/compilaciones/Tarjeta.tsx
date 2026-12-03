import type { KeyboardEvent, ReactNode } from 'react'

interface Props {
  activa: boolean
  deshabilitada?: boolean
  icono?: ReactNode
  titulo: string
  detalle?: ReactNode
  /** Por qué no se puede elegir y qué usar en su lugar. */
  motivo?: ReactNode
  onElegir: () => void
  extra?: ReactNode
}

/** Tarjeta seleccionable (radio) grande con icono: plataforma, motor, entorno, formato… Accesible con teclado (Intro / Espacio). */
export function Tarjeta({ activa, deshabilitada, icono, titulo, detalle, motivo, onElegir, extra }: Props) {
  const tecla = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (deshabilitada || e.target !== e.currentTarget) return
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onElegir()
    }
  }
  return (
    <div
      role="radio"
      aria-checked={activa}
      aria-disabled={deshabilitada || undefined}
      tabIndex={deshabilitada ? -1 : 0}
      className={`cmp-tarjeta${activa ? ' on' : ''}${deshabilitada ? ' no' : ''}`}
      onClick={() => !deshabilitada && onElegir()}
      onKeyDown={tecla}
    >
      {icono && <span className="cmp-tarjeta-icono">{icono}</span>}
      <span className="cmp-tarjeta-texto">
        <span className="cmp-tarjeta-titulo">{titulo}</span>
        {detalle && <span className="cmp-tarjeta-detalle">{detalle}</span>}
        {deshabilitada && motivo && <span className="cmp-tarjeta-motivo">{motivo}</span>}
      </span>
      {extra}
    </div>
  )
}

/** Un paso numerado del asistente de «Nueva compilación». */
export function Paso({ n, titulo, children, accion }: { n: number; titulo: string; children: ReactNode; accion?: ReactNode }) {
  return (
    <section className="cmp-paso" aria-labelledby={`cmp-paso-${n}`}>
      <header>
        <span className="cmp-paso-n" aria-hidden="true">
          {n}
        </span>
        <h3 id={`cmp-paso-${n}`}>{titulo}</h3>
        <span className="ag-espacio" />
        {accion}
      </header>
      {children}
    </section>
  )
}
