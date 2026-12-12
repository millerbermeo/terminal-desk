import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { crearPatron, vistaReemplazo, type OpcionesBusquedaProyecto, type ResultadoBusquedaProyecto } from '@shared/busqueda-proyecto'
import { insigniaDe } from './lenguajes'
import { confirmar } from '../confirmar'

export interface ManejoBuscar {
  /** Enfoca el campo (Ctrl+Shift+F) y, si se da, pone ese texto (la selección del editor). */
  enfocar(semilla?: string): void
}

interface Props {
  proyectoId: string
  /** Antes de reemplazar: guarda lo pendiente. Después: recarga los archivos abiertos afectados. */
  antesDeReemplazar: () => Promise<void>
  trasReemplazar: (rutas: string[]) => void
  onAbrir: (ruta: string, linea: number, col: number, largo: number, fijar: boolean) => void
}

const limpiar = (m: string): string => m.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
const CLAVE = 'editor:buscar'

/** Panel «Buscar» de la barra lateral: buscar y reemplazar en todo el proyecto, con resultados agrupados por archivo. */
export const PanelBuscar = forwardRef<ManejoBuscar, Props>(function PanelBuscar({ proyectoId, antesDeReemplazar, trasReemplazar, onAbrir }, ref) {
  const guardado = useMemo((): { consulta?: string; opciones?: OpcionesBusquedaProyecto; detalles?: boolean } => {
    try {
      return JSON.parse(sessionStorage.getItem(`${CLAVE}:${proyectoId}`) ?? '{}')
    } catch {
      return {}
    }
  }, [proyectoId])
  const [consulta, setConsulta] = useState(guardado.consulta ?? '')
  const [reemplazo, setReemplazo] = useState('')
  const [conReemplazo, setConReemplazo] = useState(false)
  const [detalles, setDetalles] = useState(Boolean(guardado.detalles))
  const [op, setOp] = useState<OpcionesBusquedaProyecto>(guardado.opciones ?? {})
  const [res, setRes] = useState<ResultadoBusquedaProyecto | null>(null)
  const [cargando, setCargando] = useState(false)
  const [plegados, setPlegados] = useState<Set<string>>(new Set())
  const [quitados, setQuitados] = useState<Set<string>>(new Set()) // archivos descartados del reemplazo
  const [mensaje, setMensaje] = useState('')
  const campo = useRef<HTMLInputElement>(null)
  const peticion = useRef(0)

  useImperativeHandle(ref, () => ({
    enfocar: (semilla) => {
      if (semilla && !semilla.includes('\n')) setConsulta(semilla)
      requestAnimationFrame(() => {
        campo.current?.focus()
        campo.current?.select()
      })
    }
  }))

  const buscar = (): void => {
    const n = ++peticion.current
    if (!consulta) {
      setRes(null)
      setCargando(false)
      return
    }
    setCargando(true)
    setMensaje('')
    window.api.archivos
      .buscarTexto(proyectoId, consulta, op)
      .then((r) => {
        if (n !== peticion.current) return
        setRes(r)
        setQuitados(new Set())
      })
      .catch((e: Error) => n === peticion.current && setRes({ archivos: [], total: 0, truncado: false, error: limpiar(e.message) }))
      .finally(() => n === peticion.current && setCargando(false))
  }

  // Busca 300 ms después de la última tecla o cambio de opciones.
  useEffect(() => {
    try {
      sessionStorage.setItem(`${CLAVE}:${proyectoId}`, JSON.stringify({ consulta, opciones: op, detalles }))
    } catch {
      /* sin almacenamiento */
    }
    const t = window.setTimeout(buscar, 300)
    return () => window.clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [consulta, op, proyectoId])

  const patron = useMemo(() => {
    const p = consulta ? crearPatron(consulta, op) : null
    return p instanceof RegExp ? p : null
  }, [consulta, op])

  const visibles = res?.archivos.filter((a) => !quitados.has(a.ruta)) ?? []
  const totalVisibles = visibles.reduce((n, a) => n + a.coincidencias.length, 0)

  const reemplazarTodo = async (rutas: string[]): Promise<void> => {
    if (!rutas.length || !consulta) return
    const n = visibles.filter((a) => rutas.includes(a.ruta)).reduce((s, a) => s + a.coincidencias.length, 0)
    const volver = (): void => campo.current?.focus() // el diálogo deja el foco en <body>: los atajos del editor no llegarían
    const ok = await confirmar({
      titulo: 'Reemplazar en el proyecto',
      etiqueta: 'Reemplazar',
      texto: `Se reemplazarán ${n} coincidencia(s) en ${rutas.length} archivo(s) por «${reemplazo}».\n\nCada archivo queda en el historial local (podrás restaurarlo).`
    })
    if (!ok) return volver()
    try {
      await antesDeReemplazar()
      const r = await window.api.archivos.reemplazarTexto(proyectoId, consulta, op, reemplazo, rutas)
      trasReemplazar(rutas)
      setMensaje(`${r.reemplazos} reemplazo(s) en ${r.archivos} archivo(s)${r.errores.length ? ` · ${r.errores.length} con error: ${r.errores.map((e) => `${e.ruta} (${e.mensaje})`).join(', ')}` : ''}`)
      buscar()
    } catch (e) {
      setMensaje(limpiar((e as Error).message))
    }
    volver()
  }

  const alternarOp = (k: keyof OpcionesBusquedaProyecto): void => setOp((o) => ({ ...o, [k]: !o[k] }))
  const Opcion = ({ k, txt, titulo }: { k: 'mayus' | 'palabra' | 'regex'; txt: string; titulo: string }) => (
    <button className={`ed-buscar-op${op[k] ? ' on' : ''}`} title={titulo} aria-label={titulo} aria-pressed={Boolean(op[k])} onClick={() => alternarOp(k)}>
      {txt}
    </button>
  )

  return (
    <div
      className="ed-buscarp"
      onKeyDown={(e) => {
        if (e.altKey && !e.ctrlKey && !e.metaKey) {
          const k = ({ c: 'mayus', w: 'palabra', r: 'regex' } as const)[e.key.toLowerCase() as 'c' | 'w' | 'r']
          if (k) (e.preventDefault(), alternarOp(k))
        } else if (e.key === 'Enter' && e.altKey && (e.ctrlKey || e.metaKey) && conReemplazo) (e.preventDefault(), void reemplazarTodo(visibles.map((a) => a.ruta)))
      }}
    >
      <div className="ed-buscarp-form">
        <div className="ed-buscarp-fila">
          <button className={`icono ed-buscarp-plegar${conReemplazo ? ' abierto' : ''}`} title="Mostrar reemplazar" aria-label="Mostrar reemplazar" aria-expanded={conReemplazo} onClick={() => setConReemplazo((v) => !v)}>
            ›
          </button>
          <div className={`ed-buscarp-campo${res?.error ? ' sin' : ''}`}>
            <input
              ref={campo}
              value={consulta}
              placeholder="Buscar"
              aria-label="Buscar en el proyecto"
              spellCheck={false}
              onChange={(e) => setConsulta(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.preventDefault(), buscar())
              }}
            />
            <Opcion k="mayus" txt="Aa" titulo="Coincidir mayúsculas y minúsculas (Alt+C)" />
            <Opcion k="palabra" txt="ab" titulo="Solo palabras completas (Alt+W)" />
            <Opcion k="regex" txt=".*" titulo="Usar expresión regular (Alt+R)" />
          </div>
        </div>
        {conReemplazo && (
          <div className="ed-buscarp-fila">
            <span className="ed-buscarp-hueco" />
            <div className="ed-buscarp-campo">
              <input value={reemplazo} placeholder="Reemplazar" aria-label="Reemplazar por" spellCheck={false} onChange={(e) => setReemplazo(e.target.value)} />
              <button
                className="ed-buscar-op"
                title="Reemplazar todo (Ctrl+Alt+Enter)"
                aria-label="Reemplazar todo"
                disabled={!visibles.length}
                onClick={() => void reemplazarTodo(visibles.map((a) => a.ruta))}
              >
                ⇄
              </button>
            </div>
          </div>
        )}
        <button className="ed-buscarp-detalles" onClick={() => setDetalles((v) => !v)} aria-expanded={detalles}>
          {detalles ? '▾' : '▸'} archivos a incluir o excluir
        </button>
        {detalles && (
          <>
            <input className="ed-buscarp-glob" value={op.incluir ?? ''} placeholder="Incluir (p. ej. src, *.ts)" aria-label="Archivos a incluir" spellCheck={false} onChange={(e) => setOp((o) => ({ ...o, incluir: e.target.value }))} />
            <input className="ed-buscarp-glob" value={op.excluir ?? ''} placeholder="Excluir (p. ej. dist, *.min.js)" aria-label="Archivos a excluir" spellCheck={false} onChange={(e) => setOp((o) => ({ ...o, excluir: e.target.value }))} />
          </>
        )}
      </div>

      <div className="ed-buscarp-resumen">
        {cargando ? 'Buscando…' : res?.error ? <span className="error">{res.error}</span> : res && consulta ? `${totalVisibles} resultado(s) en ${visibles.length} archivo(s)${res.truncado ? ' · hay más: afina la búsqueda' : ''}` : ''}
        {res && visibles.length > 0 && (
          <button className="icono" title={plegados.size ? 'Desplegar todo' : 'Plegar todo'} onClick={() => setPlegados((s) => (s.size ? new Set() : new Set(visibles.map((a) => a.ruta))))}>
            {plegados.size ? '⊞' : '⊟'}
          </button>
        )}
      </div>
      {mensaje && <div className="ed-buscarp-mensaje">{mensaje}</div>}

      <ul className="ed-buscarp-lista" role="tree">
        {visibles.map((a) => {
          const nombre = a.ruta.split('/').pop() ?? a.ruta
          const dir = a.ruta.slice(0, Math.max(0, a.ruta.length - nombre.length - 1))
          const ins = insigniaDe(nombre)
          const abierto = !plegados.has(a.ruta)
          return (
            <li key={a.ruta}>
              <div
                className="ed-fila ed-buscarp-archivo"
                role="treeitem"
                aria-expanded={abierto}
                title={a.ruta}
                onClick={() => setPlegados((s) => {
                  const n = new Set(s)
                  if (!n.delete(a.ruta)) n.add(a.ruta)
                  return n
                })}
              >
                <span className="ed-chev">{abierto ? '▾' : '▸'}</span>
                <span className="ed-ico ed-ins" style={{ color: ins.color }}>{ins.txt}</span>
                <span className="ed-nombre">{nombre} <small>{dir}</small></span>
                <span className="ed-buscarp-cuenta">{a.coincidencias.length}</span>
                {conReemplazo && (
                  <button className="icono ed-buscarp-accion" title="Reemplazar en este archivo" onClick={(e) => (e.stopPropagation(), void reemplazarTodo([a.ruta]))}>⇄</button>
                )}
                <button className="icono ed-buscarp-accion" title="Descartar este archivo" onClick={(e) => (e.stopPropagation(), setQuitados((s) => new Set(s).add(a.ruta)))}>×</button>
              </div>
              {abierto && (
                <ul role="group">
                  {a.coincidencias.map((c, i) => {
                    const antes = c.vista.slice(0, c.inicioVista)
                    const trozo = c.vista.slice(c.inicioVista, c.inicioVista + c.largo)
                    const despues = c.vista.slice(c.inicioVista + c.largo)
                    const linea = conReemplazo && patron ? vistaReemplazo(c.vista, c.inicioVista, c.largo, patron, reemplazo, Boolean(op.regex)) : null
                    const nuevo = linea === null ? null : linea.slice(c.inicioVista, linea.length - despues.length)
                    return (
                      <li
                        key={i}
                        className="ed-fila ed-buscarp-linea"
                        role="treeitem"
                        title={`Línea ${c.linea}`}
                        onClick={() => onAbrir(a.ruta, c.linea, c.col + 1, c.largo, false)}
                        onDoubleClick={() => onAbrir(a.ruta, c.linea, c.col + 1, c.largo, true)}
                      >
                        <span className="ed-buscarp-texto">
                          {antes.trimStart()}
                          {nuevo !== null ? (
                            <>
                              <del>{trozo}</del>
                              <ins>{nuevo}</ins>
                            </>
                          ) : (
                            <mark>{trozo}</mark>
                          )}
                          {despues}
                        </span>
                        <span className="ed-buscarp-num">{c.linea}</span>
                      </li>
                    )
                  })}
                </ul>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
})
