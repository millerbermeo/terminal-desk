import { createPortal } from 'react-dom'
import { useEffect, useMemo, useRef, useState } from 'react'
import { buscarArchivos } from './busqueda'
import { insigniaDe } from './lenguajes'
import { filtrarPorTexto, lineaColumna, modoPaleta, type Simbolo } from './vscode'

export interface ComandoPaleta {
  id: string
  etiqueta: string
  atajo?: string
  accion: () => void
}

interface Props {
  /** Texto con el que se abre (`''` archivos, `>` comandos, `@` símbolos, `:` línea). */
  inicial: string
  /** Todas las rutas del proyecto (se piden al abrir); null mientras llegan. */
  rutas: string[] | null
  recientes: string[]
  comandos: ComandoPaleta[]
  simbolos: () => Simbolo[]
  /** Líneas del archivo activo (para «Ir a la línea»); 0 sin archivo. */
  lineas: number
  onArchivo: (ruta: string) => void
  onLinea: (linea: number, col: number) => void
  onCerrar: () => void
}

type Item = { clave: string; titulo: string; detalle?: string; icono?: { txt: string; color: string }; atajo?: string; posiciones?: number[]; elegir: () => void }

const ICONO_SIMBOLO: Record<Simbolo['tipo'], { txt: string; color: string }> = {
  función: { txt: 'ƒ', color: '#c084fc' },
  método: { txt: 'ƒ', color: '#c084fc' },
  clase: { txt: 'C', color: '#fb923c' },
  interfaz: { txt: 'I', color: '#60a5fa' },
  tipo: { txt: 'T', color: '#60a5fa' },
  enum: { txt: 'E', color: '#fbbf24' },
  variable: { txt: 'x', color: '#67e8f9' },
  título: { txt: '#', color: '#67e8f9' },
  selector: { txt: '#', color: '#f472b6' }
}

function Resaltado({ texto, posiciones }: { texto: string; posiciones?: number[] }) {
  if (!posiciones?.length) return <>{texto}</>
  const set = new Set(posiciones)
  return <>{[...texto].map((c, i) => (set.has(i) ? <mark key={i}>{c}</mark> : c))}</>
}

/** Paleta única centrada, como la de VS Code: archivos, `>` comandos, `@` símbolos y `:` ir a la línea. */
export function Paleta(p: Props) {
  const [texto, setTexto] = useState(p.inicial)
  const [sel, setSel] = useState(0)
  const campo = useRef<HTMLInputElement>(null)
  const lista = useRef<HTMLUListElement>(null)
  const { modo, consulta } = modoPaleta(texto)

  useEffect(() => {
    campo.current?.focus()
    const n = p.inicial.length
    campo.current?.setSelectionRange(n, n)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => setSel(0), [texto])

  const simbolos = useMemo(() => (modo === 'simbolos' ? p.simbolos() : []), [modo, p])

  const items = useMemo((): Item[] => {
    if (modo === 'comandos') {
      return filtrarPorTexto(p.comandos, consulta, (c) => c.etiqueta).map((c) => ({ clave: c.id, titulo: c.etiqueta, atajo: c.atajo, elegir: c.accion }))
    }
    if (modo === 'simbolos') {
      return filtrarPorTexto(simbolos, consulta, (s) => s.nombre).map((s) => ({
        clave: `${s.linea}:${s.nombre}`,
        titulo: `${'  '.repeat(Math.min(s.nivel, 6))}${s.nombre}`,
        detalle: `${s.tipo} · línea ${s.linea}`,
        icono: ICONO_SIMBOLO[s.tipo],
        elegir: () => p.onLinea(s.linea, 1)
      }))
    }
    if (modo === 'linea') {
      const lc = lineaColumna(consulta)
      if (!p.lineas) return [{ clave: 'sin', titulo: 'Abre un archivo para ir a una línea', elegir: () => undefined }]
      if (!lc) return [{ clave: 'ayuda', titulo: `Escribe un número de línea entre 1 y ${p.lineas} (y «:columna» si quieres)`, elegir: () => undefined }]
      const linea = Math.min(Math.max(1, lc.linea), p.lineas)
      return [{ clave: 'ir', titulo: `Ir a la línea ${linea}${lc.col > 1 ? `, columna ${lc.col}` : ''}`, elegir: () => p.onLinea(linea, lc.col) }]
    }
    if (!consulta) {
      return p.recientes.map((r) => ({ clave: r, titulo: r.split('/').pop() ?? r, detalle: r.split('/').slice(0, -1).join('/'), icono: insigniaDe(r), elegir: () => p.onArchivo(r) }))
    }
    if (!p.rutas) return [{ clave: 'cargando', titulo: 'Buscando archivos…', elegir: () => undefined }]
    return buscarArchivos(p.rutas, consulta, 60).map((c) => {
      const corte = c.ruta.lastIndexOf('/') + 1
      return {
        clave: c.ruta,
        titulo: c.ruta.slice(corte),
        detalle: c.ruta.slice(0, Math.max(0, corte - 1)),
        posiciones: c.posiciones.filter((i) => i >= corte).map((i) => i - corte),
        icono: insigniaDe(c.ruta),
        elegir: () => p.onArchivo(c.ruta)
      }
    })
  }, [modo, consulta, p, simbolos])

  useEffect(() => {
    lista.current?.querySelector('.sel')?.scrollIntoView({ block: 'nearest' })
  }, [sel])

  const elegir = (i: number): void => {
    const it = items[i]
    if (!it) return
    p.onCerrar()
    it.elegir()
  }

  const ayuda = modo === 'archivos' ? 'Buscar archivos por nombre · «>» comandos · «@» símbolos · «:» línea' : modo === 'comandos' ? 'Comandos del editor' : modo === 'simbolos' ? 'Símbolos del archivo' : 'Ir a la línea'

  return createPortal(
    <div className="ed-paleta-fondo" onMouseDown={p.onCerrar}>
      <div className="ed-paleta" role="dialog" aria-label="Paleta de comandos" onMouseDown={(e) => e.stopPropagation()}>
        <input
          ref={campo}
          value={texto}
          spellCheck={false}
          placeholder={ayuda}
          aria-label={ayuda}
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), p.onCerrar())
            else if (e.key === 'ArrowDown') (e.preventDefault(), setSel((s) => Math.min(s + 1, items.length - 1)))
            else if (e.key === 'ArrowUp') (e.preventDefault(), setSel((s) => Math.max(s - 1, 0)))
            else if (e.key === 'Enter') (e.preventDefault(), elegir(sel))
          }}
        />
        <ul ref={lista} className="ed-paleta-lista" role="listbox">
          {items.length === 0 && <li className="ed-paleta-vacio">{modo === 'simbolos' ? 'No hay símbolos' : 'Sin resultados'}</li>}
          {items.map((it, i) => (
            <li key={it.clave} role="option" aria-selected={i === sel} className={i === sel ? 'sel' : undefined} onMouseMove={() => setSel(i)} onClick={() => elegir(i)}>
              {it.icono && <span className="ed-ico ed-ins" style={{ color: it.icono.color }}>{it.icono.txt}</span>}
              <span className="ed-paleta-titulo"><Resaltado texto={it.titulo} posiciones={it.posiciones} /></span>
              {it.detalle && <span className="ed-paleta-detalle">{it.detalle}</span>}
              {it.atajo && <kbd>{it.atajo}</kbd>}
            </li>
          ))}
        </ul>
      </div>
    </div>,
    document.body
  )
}
