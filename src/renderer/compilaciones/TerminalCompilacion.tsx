import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { sinAnsi } from '@shared/compilaciones-log'
import { FUENTE_MONO } from '../diseno/fuentes'
import { alCambiarAhorro, enAhorro, scrollbackTerminal } from '../ahorro'
import { IconoBuscar, IconoCopiar } from '../components/Iconos'
import { IconoDescargar } from './Iconos'

interface Props {
  id: string
  /** ¿Se puede escribir (la pty sigue viva)? Para responder a las preguntas de EAS. */
  viva: boolean
  nombreLog: string
}

/** Busca `texto` en el búfer de xterm desde la posición dada; devuelve la coincidencia (fila, columna). */
/** Líneas del registro de una compilación que se pueden recorrer (en modo ahorro, menos: `ahorro.ts`). */
const SCROLLBACK = 20_000

function buscarEnBufer(t: Terminal, texto: string, desde: { fila: number; col: number }, atras: boolean): { fila: number; col: number } | undefined {
  const b = t.buffer.active
  const aguja = texto.toLowerCase()
  const total = b.length
  for (let paso = 0; paso <= total; paso++) {
    const fila = atras ? (desde.fila - paso + total) % total : (desde.fila + paso) % total
    const linea = b.getLine(fila)?.translateToString(true).toLowerCase() ?? ''
    if (!atras) {
      const col = linea.indexOf(aguja, paso === 0 ? desde.col : 0)
      if (col >= 0) return { fila, col }
    } else {
      const col = linea.lastIndexOf(aguja, paso === 0 ? Math.max(0, desde.col - 1) : undefined)
      if (col >= 0 && !(paso === 0 && col >= desde.col)) return { fila, col }
    }
  }
  return undefined
}

/**
 * Terminal de una compilación: la pty la abrió main y aquí solo se adjunta (repinta lo ya mostrado y descarta los trozos con
 * `fin` repetido). Se puede escribir en ella mientras viva (las preguntas interactivas de EAS se responden aquí).
 */
export function TerminalCompilacion({ id, viva, nombreLog }: Props) {
  const caja = useRef<HTMLDivElement>(null)
  const term = useRef<Terminal | null>(null)
  const vivaRef = useRef(viva)
  vivaRef.current = viva
  const [buscando, setBuscando] = useState(false)
  const [aguja, setAguja] = useState('')
  const [sinResultado, setSinResultado] = useState(false)
  const pos = useRef({ fila: 0, col: 0 })
  const [copiado, setCopiado] = useState(false)

  useEffect(() => {
    const el = caja.current!
    const t = new Terminal({
      fontFamily: FUENTE_MONO,
      fontSize: 12.5,
      convertEol: false,
      scrollback: scrollbackTerminal(SCROLLBACK, enAhorro()),
      cursorBlink: false,
      allowTransparency: true,
      theme: {
        background: '#00000000',
        foreground: '#e4e4e9',
        cursor: '#818cf8',
        selectionBackground: 'rgba(129, 140, 248, 0.4)',
        black: '#16181e', red: '#f87171', green: '#34d399', yellow: '#fbbf24',
        blue: '#818cf8', magenta: '#c084fc', cyan: '#67e8f9', white: '#d4d4dc',
        brightBlack: '#52525e', brightRed: '#fca5a5', brightGreen: '#6ee7b7', brightYellow: '#fde68a',
        brightBlue: '#a5b4fc', brightMagenta: '#d8b4fe', brightCyan: '#a5f3fc', brightWhite: '#f4f4f8'
      }
    })
    const fit = new FitAddon()
    t.loadAddon(fit)
    t.open(el)
    term.current = t
    let fin = 0
    let listo = false
    const pendientes: { datos: string; fin: number }[] = []
    const quitar = window.api.compilaciones.onDatos((d) => {
      if (d.id !== id) return
      if (!listo) return void pendientes.push(d)
      if (d.fin <= fin) return
      fin = d.fin
      t.write(d.datos)
    })
    const ajustar = (): void => {
      try {
        fit.fit()
        void window.api.compilaciones.operar('redimensionar', { id, cols: t.cols, rows: t.rows }).catch(() => undefined)
      } catch {
        /* sin tamaño todavía */
      }
    }
    try {
      fit.fit()
    } catch {
      /* oculto */
    }
    void window.api.compilaciones
      .operar('adjuntar', { id, cols: Math.max(t.cols, 2), rows: Math.max(t.rows, 1) })
      .then((h) => {
        t.write(h.texto)
        fin = h.fin
        listo = true
        for (const p of pendientes) if (p.fin > fin) (t.write(p.datos), (fin = p.fin))
        pendientes.length = 0
      })
      .catch(() => (listo = true))
    const entrada = t.onData((datos) => {
      if (vivaRef.current) void window.api.compilaciones.operar('escribir', { id, datos }).catch(() => undefined)
    })
    let temporizador: ReturnType<typeof setTimeout> | undefined
    const obs = new ResizeObserver(() => {
      if (temporizador) clearTimeout(temporizador)
      temporizador = setTimeout(ajustar, 60)
    })
    obs.observe(el)
    const sinAhorro = alCambiarAhorro(() => (t.options.scrollback = scrollbackTerminal(SCROLLBACK, enAhorro())))
    return () => {
      sinAhorro()
      obs.disconnect()
      quitar()
      entrada.dispose()
      t.dispose()
      term.current = null
    }
  }, [id])

  const buscar = (atras = false): void => {
    const t = term.current
    if (!t || !aguja.trim()) return
    const r = buscarEnBufer(t, aguja, pos.current, atras)
    setSinResultado(!r)
    if (!r) return
    t.select(r.col, r.fila, aguja.length)
    t.scrollToLine(Math.max(0, r.fila - Math.floor(t.rows / 2)))
    pos.current = atras ? { fila: r.fila, col: r.col } : { fila: r.fila, col: r.col + 1 }
  }

  const textoCompleto = (): string => {
    const t = term.current
    if (!t) return ''
    const b = t.buffer.active
    const lineas: string[] = []
    for (let i = 0; i < b.length; i++) lineas.push(b.getLine(i)?.translateToString(true) ?? '')
    return lineas.join('\n').replace(/\n+$/, '')
  }

  const copiar = async (): Promise<void> => {
    const t = term.current
    const sel = t?.getSelection()
    await navigator.clipboard.writeText(sel || textoCompleto())
    setCopiado(true)
    setTimeout(() => setCopiado(false), 1500)
  }

  const descargar = async (): Promise<void> => {
    const { texto } = await window.api.compilaciones.operar('log', { id, lineas: 5000 })
    const url = URL.createObjectURL(new Blob([sinAnsi(texto)], { type: 'text/plain' }))
    const a = document.createElement('a')
    a.href = url
    a.download = nombreLog
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 5000)
  }

  const teclaBusqueda = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter') {
      e.preventDefault()
      buscar(e.shiftKey)
    } else if (e.key === 'Escape') {
      setBuscando(false)
      term.current?.clearSelection()
      term.current?.focus()
    }
  }

  return (
    <div className="cmp-terminal">
      <div className="cmp-terminal-barra">
        <span className={`cmp-luz${viva ? ' vivo' : ''}`} aria-hidden="true" />
        <span className="cmp-terminal-titulo">{viva ? 'Terminal en vivo: puedes responder a las preguntas de EAS aquí' : 'Log de la compilación'}</span>
        <span className="ag-espacio" />
        {buscando && (
          <span className={`cmp-buscar${sinResultado ? ' sin' : ''}`}>
            <input autoFocus value={aguja} onChange={(e) => ((pos.current = { fila: 0, col: 0 }), setAguja(e.target.value), setSinResultado(false))} onKeyDown={teclaBusqueda} placeholder="Buscar en el log (Intro / Mayús+Intro)" aria-label="Buscar en el log" />
            <button className="icono" onClick={() => buscar(true)} aria-label="Coincidencia anterior" title="Anterior">↑</button>
            <button className="icono" onClick={() => buscar(false)} aria-label="Coincidencia siguiente" title="Siguiente">↓</button>
          </span>
        )}
        <button className="icono" onClick={() => setBuscando((b) => !b)} title="Buscar en el log (Ctrl+F)" aria-label="Buscar en el log" aria-pressed={buscando}>
          <IconoBuscar />
        </button>
        <button className="icono" onClick={() => void copiar()} title={copiado ? 'Copiado' : 'Copiar la selección o todo el log'} aria-label="Copiar el log">
          <IconoCopiar />
        </button>
        <button className="icono" onClick={() => void descargar()} title="Descargar el log completo" aria-label="Descargar el log">
          <IconoDescargar />
        </button>
      </div>
      <div
        className="cmp-terminal-cuerpo"
        ref={caja}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
            e.preventDefault()
            setBuscando(true)
          }
        }}
      />
    </div>
  )
}
