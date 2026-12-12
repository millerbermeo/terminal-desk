import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { ISearchOptions, SearchAddon } from '@xterm/addon-search'
import { IconoBuscar, IconoCerrar } from './Iconos'

/**
 * Barra de búsqueda de una terminal (Ctrl+Shift+F): resalta todas las coincidencias en la salida y en la barra de desplazamiento,
 * Intro / Mayús+Intro (o las flechas) van a la siguiente / anterior, con mayúsculas exactas, palabra entera o expresión regular.
 */
export function BuscadorTerminal({ buscador, onCerrar }: { buscador: SearchAddon; onCerrar: () => void }) {
  const [texto, setTexto] = useState('')
  const [mayus, setMayus] = useState(false)
  const [palabra, setPalabra] = useState(false)
  const [regex, setRegex] = useState(false)
  const [resultado, setResultado] = useState<{ i: number; n: number } | null>(null)
  const [regexMala, setRegexMala] = useState(false)
  const campo = useRef<HTMLInputElement>(null)

  useEffect(() => {
    campo.current?.focus()
    campo.current?.select()
    const d = buscador.onDidChangeResults((r) => setResultado({ i: r.resultIndex, n: r.resultCount }))
    return () => {
      d.dispose()
      buscador.clearDecorations()
    }
  }, [buscador])

  const opciones = (incremental: boolean): ISearchOptions => ({
    caseSensitive: mayus,
    wholeWord: palabra,
    regex,
    incremental,
    decorations: {
      matchBackground: 'rgba(251, 191, 36, 0.28)',
      matchOverviewRuler: '#fbbf24',
      activeMatchBackground: 'rgba(251, 146, 60, 0.75)',
      activeMatchColorOverviewRuler: '#fb923c'
    }
  })

  const buscar = (sentido: 1 | -1, incremental = false): void => {
    if (!texto) {
      buscador.clearDecorations()
      setResultado(null)
      return
    }
    if (regex) {
      try {
        new RegExp(texto)
        setRegexMala(false)
      } catch {
        setRegexMala(true)
        return
      }
    }
    if (sentido > 0) buscador.findNext(texto, opciones(incremental))
    else buscador.findPrevious(texto, opciones(false))
  }

  // Busca mientras se escribe y al cambiar una opción.
  useEffect(() => {
    buscar(1, true)
  }, [texto, mayus, palabra, regex])

  const tecla = (e: KeyboardEvent): void => {
    e.stopPropagation()
    if (e.key === 'Escape') onCerrar()
    else if (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      buscar(e.shiftKey || e.key === 'ArrowUp' ? -1 : 1)
    }
  }

  const cuenta = !texto ? '' : regexMala ? 'Expresión no válida' : !resultado ? '' : resultado.n === 0 ? 'Sin resultados' : resultado.i < 0 ? `${resultado.n}+` : `${resultado.i + 1} de ${resultado.n}`

  const alternar = (activo: boolean, cambiar: (v: boolean) => void, etiqueta: string, titulo: string) => (
    <button type="button" className={`terminal-busca-op${activo ? ' on' : ''}`} aria-pressed={activo} title={titulo} onClick={() => cambiar(!activo)}>
      {etiqueta}
    </button>
  )

  return (
    <div className="terminal-busca" role="search" onMouseDown={(e) => e.stopPropagation()}>
      <IconoBuscar />
      <input ref={campo} value={texto} onChange={(e) => setTexto(e.target.value)} onKeyDown={tecla} placeholder="Buscar en la terminal" aria-label="Buscar en la terminal" spellCheck={false} />
      <span className={`terminal-busca-cuenta${regexMala || resultado?.n === 0 ? ' nada' : ''}`} aria-live="polite">
        {cuenta}
      </span>
      {alternar(mayus, setMayus, 'Aa', 'Distinguir mayúsculas')}
      {alternar(palabra, setPalabra, 'ab', 'Palabra entera')}
      {alternar(regex, setRegex, '.*', 'Expresión regular')}
      <button type="button" className="icono" title="Anterior (Mayús+Intro)" aria-label="Anterior" onClick={() => buscar(-1)}>
        ↑
      </button>
      <button type="button" className="icono" title="Siguiente (Intro)" aria-label="Siguiente" onClick={() => buscar(1)}>
        ↓
      </button>
      <button type="button" className="icono" title="Cerrar (Esc)" aria-label="Cerrar búsqueda" onClick={onCerrar}>
        <IconoCerrar />
      </button>
    </div>
  )
}
