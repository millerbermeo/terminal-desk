import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { direccionOBusqueda, esDireccionLocal, sugerencias, type AccionNavegador, type EstadoNavegador, type OrdenBarra } from '@shared/navegador'
import { IconoAgente, IconoEstrella, IconoReiniciar } from './components/Iconos'
import { confirmar } from './confirmar'
import { mensajeDe } from './tareas/useTareas'
import {
  actualizarTituloVisita,
  alternarMarcador,
  fijarBarraMarcadores,
  leerBarraMarcadores,
  registrarVisita,
  useBarraMarcadores,
  useBuscador,
  useHistorial,
  useMarcadores
} from './navegador/almacen'
import { IcAbajo, IcAdelante, IcAltavoz, IcArriba, IcAtras, IcAviso, IcCandado, IcCasa, IcCerrar, IcCodigo, IcDescarga, IcGlobo, IcMas, IcPuntos } from './navegador/iconos'
import { Inicial, Inicio, ListaSugerencias, MenuNavegador, PanelDescargas, PanelHistorial, PanelMarcadores, type OpcionesMenu } from './navegador/Paneles'

/** Lo que tapa la página: se pinta sobre una captura suya (la página real, una vista nativa, siempre queda por encima del HTML). */
type Capa = 'sugerencias' | 'menu' | 'historial' | 'descargas' | 'marcadores'

const seguridad = (url: string): 'segura' | 'local' | 'insegura' | undefined => {
  try {
    const u = new URL(url)
    if (u.protocol === 'https:') return 'segura'
    if (u.protocol === 'http:') return esDireccionLocal(u.hostname) ? 'local' : 'insegura'
  } catch {
    /* sin dirección */
  }
  return undefined
}

/**
 * Cabecera de una ventana del navegador integrado: pestañas, dirección con sugerencias, marcadores, buscar en la página, descargas,
 * historial y menú. La página va debajo, en una vista web aislada que gestiona el proceso principal: esta interfaz solo le manda
 * órdenes y recibe su estado. Cuando hay que mostrar algo encima (menú, sugerencias, paneles) se oculta la página y se pinta una
 * captura suya como fondo.
 */
export function VentanaNavegador({ id }: { id: number }) {
  const [estado, setEstado] = useState<EstadoNavegador | null>(null)
  const [texto, setTexto] = useState('')
  const [editando, setEditando] = useState(false)
  const [error, setError] = useState('')
  const [capa, setCapa] = useState<Capa | null>(null)
  const [captura, setCaptura] = useState<string | undefined>()
  const [elegida, setElegida] = useState(-1)
  const [buscarAbierto, setBuscarAbierto] = useState(false)
  const [textoBuscar, setTextoBuscar] = useState('')
  const [arrastrada, setArrastrada] = useState<number | null>(null)
  const entrada = useRef<HTMLInputElement>(null)
  const campoBuscar = useRef<HTMLInputElement>(null)
  const cabecera = useRef<HTMLDivElement>(null)
  const capaRef = useRef<Capa | null>(null)
  const marcadores = useMarcadores()
  const historial = useHistorial()
  const buscador = useBuscador()
  const barraMarcadores = useBarraMarcadores()

  const accion = useCallback(
    async (a: AccionNavegador): Promise<string | undefined> => {
      try {
        const r = await window.api.navegador.accion(id, a)
        setError('')
        return r
      } catch (e) {
        setError(mensajeDe(e))
        return undefined
      }
    },
    [id]
  )

  useEffect(() => {
    document.title = 'Navegador'
    void window.api.navegador.obtener(id).then(setEstado).catch((e) => setError(mensajeDe(e)))
    return window.api.navegador.onEstado(setEstado)
  }, [id])

  // La página va justo debajo de la cabecera: se informa de su alto real (cambia con la barra de marcadores y la de buscar).
  useLayoutEffect(() => {
    const el = cabecera.current
    if (!el) return
    const informar = (): void => void accion({ tipo: 'alto', px: el.getBoundingClientRect().height })
    informar()
    const ro = new ResizeObserver(informar)
    ro.observe(el)
    return () => ro.disconnect()
  }, [accion])

  // Mientras no estés escribiendo, la barra muestra siempre la dirección real de la página.
  useEffect(() => {
    if (!editando && estado) setTexto(estado.url)
  }, [estado, editando])
  // Al cambiar de pestaña, lo que se estuviera escribiendo no pasa a la otra.
  const activaRef = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (!estado || estado.activa === activaRef.current) return
    activaRef.current = estado.activa
    setTexto(estado.url)
  }, [estado])

  // Historial: cada dirección nueva de cada pestaña cuenta como visita; el título llega después y solo se actualiza. Las ventanas
  // que maneja la IA no ensucian el historial.
  const vistas = useRef(new Map<number, { url: string; titulo: string }>())
  useEffect(() => {
    if (!estado?.pestanas || estado.ia) return
    for (const p of estado.pestanas) {
      if (!p.url || !/^https?:/i.test(p.url)) continue
      const previa = vistas.current.get(p.id)
      if (previa?.url !== p.url) registrarVisita(p.url, p.titulo === 'Pestaña nueva' ? '' : p.titulo)
      else if (p.titulo && p.titulo !== previa.titulo) actualizarTituloVisita(p.url, p.titulo)
      vistas.current.set(p.id, { url: p.url, titulo: p.titulo })
    }
  }, [estado])

  // ── Capas sobre la página ──
  const abrirCapa = useCallback(
    async (c: Capa | null): Promise<void> => {
      const antes = capaRef.current
      if (c === antes) return
      capaRef.current = c
      if (!c) {
        setCapa(null)
        await accion({ tipo: 'panel', visible: false })
        setCaptura(undefined)
        return
      }
      if (!antes) {
        // Primero la captura y pintar la capa (aún debajo de la página); después se oculta la página: sin parpadeo.
        const img = await accion({ tipo: 'captura' })
        if (capaRef.current !== c) return
        setCaptura(img)
        setCapa(c)
        requestAnimationFrame(() => requestAnimationFrame(() => void (capaRef.current && accion({ tipo: 'panel', visible: true }))))
      } else setCapa(c)
    },
    [accion]
  )

  const vacia = !!estado && !estado.url
  const lista = useMemo(() => (editando && texto.trim() && texto !== estado?.url ? sugerencias(texto, marcadores, historial, 7) : []), [editando, texto, estado?.url, marcadores, historial])
  const conSugerencias = editando && !!texto.trim() && texto !== estado?.url
  useEffect(() => {
    if (conSugerencias && (capaRef.current === null || capaRef.current === 'sugerencias')) void abrirCapa('sugerencias')
    else if (!conSugerencias && capaRef.current === 'sugerencias') void abrirCapa(null)
  }, [conSugerencias, abrirCapa])
  useEffect(() => setElegida(-1), [texto])

  const ir = (t: string, nueva = false): void => {
    const r = direccionOBusqueda(t, buscador)
    if ('error' in r) return setError(r.error)
    setEditando(false)
    entrada.current?.blur()
    void abrirCapa(null)
    void accion(nueva ? { tipo: 'pestana-nueva', url: r.url } : { tipo: 'ir', url: r.url })
  }

  const enfocarDireccion = (): void => {
    entrada.current?.focus()
    entrada.current?.select()
  }
  const abrirBuscar = (): void => {
    if (vacia) return
    setBuscarAbierto(true)
    requestAnimationFrame(() => (campoBuscar.current?.focus(), campoBuscar.current?.select()))
    if (textoBuscar) void accion({ tipo: 'buscar', texto: textoBuscar })
  }
  const cerrarBuscar = (): void => {
    setBuscarAbierto(false)
    void accion({ tipo: 'buscar-cerrar' })
  }
  const marcarActual = (): void => {
    if (estado?.url) alternarMarcador(estado.url, estado.titulo)
  }

  // Órdenes de atajos pulsados con el foco en la página.
  const ordenRef = useRef<(o: OrdenBarra) => void>(() => undefined)
  ordenRef.current = (o) => {
    if (o === 'direccion') enfocarDireccion()
    else if (o === 'buscar') abrirBuscar()
    else if (o === 'historial' || o === 'descargas') void abrirCapa(o)
    else if (o === 'marcador') marcarActual()
    else if (o === 'marcadores') fijarBarraMarcadores(!leerBarraMarcadores())
  }
  useEffect(() => window.api.navegador.onOrden((o) => ordenRef.current(o)), [])
  // Al cambiar de pestaña, la barra de buscar se cierra (main ya paró la búsqueda en la anterior).
  useEffect(() => setBuscarAbierto(false), [estado?.activa])
  // Pestaña nueva: el cursor va a la dirección.
  useEffect(() => {
    if (vacia && !capaRef.current) entrada.current?.focus()
  }, [vacia, estado?.activa])

  // Atajos con el foco en la cabecera (con el foco en la página los atiende main).
  useEffect(() => {
    const tecla = (e: KeyboardEvent): void => {
      const mod = e.ctrlKey || e.metaKey
      const k = e.key.toLowerCase()
      const hecho = (): void => e.preventDefault()
      if (e.key === 'Escape' && capaRef.current) return (hecho(), void abrirCapa(null), setEditando(false), entrada.current?.blur())
      if (e.key === 'F12') return (hecho(), void accion({ tipo: 'devtools' }))
      if (e.key === 'F5') return (hecho(), void accion({ tipo: e.shiftKey ? 'recargar-forzado' : 'recargar' }))
      if (e.key === 'F6' || (e.altKey && k === 'd')) return (hecho(), enfocarDireccion())
      if (e.altKey && e.key === 'ArrowLeft') return (hecho(), void accion({ tipo: 'atras' }))
      if (e.altKey && e.key === 'ArrowRight') return (hecho(), void accion({ tipo: 'adelante' }))
      if (!mod) return
      if (k === 't' && e.shiftKey) return (hecho(), void accion({ tipo: 'reabrir' }))
      if (k === 't') return (hecho(), void accion({ tipo: 'pestana-nueva' }).then(enfocarDireccion))
      if (k === 'w') return (hecho(), void accion({ tipo: 'pestana-cerrar' }))
      if (e.key === 'Tab' || e.key === 'PageDown' || e.key === 'PageUp')
        return (hecho(), void accion({ tipo: 'pestana-siguiente', paso: e.key === 'PageUp' || (e.key === 'Tab' && e.shiftKey) ? -1 : 1 }))
      if (/^[1-9]$/.test(e.key) && estado?.pestanas?.length) {
        const p = e.key === '9' ? estado.pestanas.at(-1) : estado.pestanas[Number(e.key) - 1]
        if (p) return (hecho(), void accion({ tipo: 'pestana-activar', pestana: p.id }))
      }
      if (k === 'l') return (hecho(), enfocarDireccion())
      if (k === 'r') return (hecho(), void accion({ tipo: e.shiftKey ? 'recargar-forzado' : 'recargar' }))
      if (k === 'f') return (hecho(), abrirBuscar())
      if (k === 'h') return (hecho(), void abrirCapa('historial'))
      if (k === 'j') return (hecho(), void abrirCapa('descargas'))
      if (k === 'd') return (hecho(), marcarActual())
      if (k === 'b' && e.shiftKey) return (hecho(), fijarBarraMarcadores(!barraMarcadores))
      if (k === 'p') return (hecho(), void accion({ tipo: 'imprimir' }))
      if (e.key === '+' || e.key === '=') return (hecho(), void accion({ tipo: 'zoom', valor: 'mas' }))
      if (e.key === '-') return (hecho(), void accion({ tipo: 'zoom', valor: 'menos' }))
      if (e.key === '0') return (hecho(), void accion({ tipo: 'zoom', valor: 'normal' }))
    }
    window.addEventListener('keydown', tecla)
    return () => window.removeEventListener('keydown', tecla)
  })

  const abrirEnlace = (url: string, nueva = false): void => {
    void abrirCapa(null)
    void accion(nueva ? { tipo: 'pestana-nueva', url, alFondo: true } : { tipo: 'ir', url })
  }

  const borrarDatos = async (): Promise<void> => {
    void abrirCapa(null)
    const ok = await confirmar({
      titulo: 'Borrar datos de navegación',
      texto: 'Se borran las cookies, las sesiones iniciadas, el almacenamiento de las páginas y la caché del navegador integrado (todas sus ventanas).\n\nEl historial y los marcadores no cambian. No afecta al navegador de la IA (Playwright) ni a tu navegador del sistema.',
      etiqueta: 'Borrar datos',
      tono: 'peligro'
    })
    if (ok) await accion({ tipo: 'borrar-datos' })
  }

  const hacerMenu: OpcionesMenu['hacer'] = (o) => {
    void abrirCapa(null)
    if (o === 'nueva') void accion({ tipo: 'pestana-nueva' }).then(enfocarDireccion)
    else if (o === 'reabrir') void accion({ tipo: 'reabrir' })
    else if (o === 'historial' || o === 'descargas' || o === 'marcadores') setTimeout(() => void abrirCapa(o), 0)
    else if (o === 'buscar') abrirBuscar()
    else if (o === 'imprimir') void accion({ tipo: 'imprimir' })
    else if (o === 'zoom-mas' || o === 'zoom-menos' || o === 'zoom-normal') void accion({ tipo: 'zoom', valor: o === 'zoom-mas' ? 'mas' : o === 'zoom-menos' ? 'menos' : 'normal' })
    else if (o === 'externo') void accion({ tipo: 'externo' })
    else if (o === 'devtools') void accion({ tipo: 'devtools' })
    else if (o === 'datos') void borrarDatos()
  }

  const pestanas = estado?.pestanas ?? []
  const descargas = estado?.descargas ?? []
  const enCurso = descargas.filter((d) => d.estado === 'en_curso')
  const progresoDescargas = (() => {
    const total = enCurso.reduce((s, d) => s + d.total, 0)
    return total > 0 ? enCurso.reduce((s, d) => s + d.recibidos, 0) / total : undefined
  })()
  const marcada = !!estado?.url && marcadores.some((m) => m.url === estado.url)
  const seg = estado?.url ? seguridad(estado.url) : undefined
  const zoom = estado?.zoom ?? 1

  return (
    <div className="nav-ventana">
      <div className="nav-cabecera" ref={cabecera}>
        <div className="nav-pestanas" role="tablist" aria-label="Pestañas" onDoubleClick={(e) => e.target === e.currentTarget && void accion({ tipo: 'pestana-nueva' }).then(enfocarDireccion)}>
          {pestanas.map((p, i) => (
            <div
              key={p.id}
              role="tab"
              aria-selected={p.id === estado?.activa}
              tabIndex={p.id === estado?.activa ? 0 : -1}
              className={`nav-pestana${p.id === estado?.activa ? ' activa' : ''}${arrastrada === p.id ? ' arrastrando' : ''}`}
              title={p.url ? `${p.titulo}\n${p.url}` : p.titulo}
              draggable
              onDragStart={(e) => (setArrastrada(p.id), e.dataTransfer.setData('text/plain', String(p.id)), (e.dataTransfer.effectAllowed = 'move'))}
              onDragEnd={() => setArrastrada(null)}
              onDragOver={(e) => arrastrada !== null && e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                if (arrastrada !== null && arrastrada !== p.id) void accion({ tipo: 'pestana-mover', pestana: arrastrada, a: i })
                setArrastrada(null)
              }}
              onMouseDown={(e) => e.button === 0 && p.id !== estado?.activa && void accion({ tipo: 'pestana-activar', pestana: p.id })}
              onAuxClick={(e) => e.button === 1 && (e.preventDefault(), void accion({ tipo: 'pestana-cerrar', pestana: p.id }))}
            >
              <span className="nav-pestana-icono">{p.cargando ? <span className="nav-girando" aria-label="Cargando" /> : p.favicon ? <img src={p.favicon} alt="" /> : <IcGlobo />}</span>
              <span className="nav-pestana-titulo">{p.titulo || p.url || 'Sin título'}</span>
              {(p.audio || p.silenciada) && (
                <button
                  type="button"
                  className="nav-pestana-boton"
                  title={p.silenciada ? 'Activar sonido' : 'Silenciar'}
                  aria-label={p.silenciada ? 'Activar sonido' : 'Silenciar'}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={() => void accion({ tipo: 'pestana-silenciar', pestana: p.id })}
                >
                  <IcAltavoz silenciado={p.silenciada} />
                </button>
              )}
              <button
                type="button"
                className="nav-pestana-boton cerrar"
                title="Cerrar pestaña (Ctrl W)"
                aria-label="Cerrar pestaña"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={() => void accion({ tipo: 'pestana-cerrar', pestana: p.id })}
              >
                <IcCerrar t={12} />
              </button>
            </div>
          ))}
          <button type="button" className="nav-pestana-nueva" title="Pestaña nueva (Ctrl T)" aria-label="Pestaña nueva" onClick={() => void accion({ tipo: 'pestana-nueva' }).then(enfocarDireccion)}>
            <IcMas />
          </button>
        </div>

        <div className="nav-barra" role="toolbar" aria-label="Navegador">
          <button className="icono" onClick={() => void accion({ tipo: 'atras' })} disabled={!estado?.puedeAtras} title="Atrás (Alt+←)" aria-label="Atrás">
            <IcAtras />
          </button>
          <button className="icono" onClick={() => void accion({ tipo: 'adelante' })} disabled={!estado?.puedeAdelante} title="Adelante (Alt+→)" aria-label="Adelante">
            <IcAdelante />
          </button>
          {estado?.cargando ? (
            <button className="icono" onClick={() => void accion({ tipo: 'detener' })} title="Detener" aria-label="Detener">
              <IcCerrar t={16} />
            </button>
          ) : (
            <button className="icono" onClick={(e) => void accion({ tipo: e.shiftKey ? 'recargar-forzado' : 'recargar' })} disabled={vacia} title="Recargar (F5; Mayús = sin caché)" aria-label="Recargar">
              <IconoReiniciar />
            </button>
          )}
          <form
            className={`nav-direccion${capa === 'sugerencias' ? ' con-sugerencias' : ''}`}
            onSubmit={(e) => {
              e.preventDefault()
              const s = elegida >= 0 ? lista[elegida] : undefined
              ir(s ? s.url : texto)
            }}
          >
            {seg && !editando && (
              <span className={`nav-seguridad ${seg}`} title={seg === 'segura' ? 'Conexión segura (https)' : seg === 'local' ? 'Servidor local' : 'Conexión no segura (http)'}>
                {seg === 'segura' ? <IcCandado /> : seg === 'local' ? <IcCasa /> : <IcAviso />}
                {seg === 'insegura' && <span>No seguro</span>}
              </span>
            )}
            <input
              ref={entrada}
              value={texto}
              spellCheck={false}
              placeholder="Busca o escribe una dirección: localhost:3000, 5173, ejemplo.com…"
              onChange={(e) => (setTexto(e.target.value), setEditando(true))}
              onFocus={(e) => (setEditando(true), e.target.select())}
              onBlur={() => {
                setEditando(false)
                if (capaRef.current === 'sugerencias') void abrirCapa(null)
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown' && conSugerencias) (e.preventDefault(), setElegida((x) => Math.min(x + 1, lista.length - 1)))
                else if (e.key === 'ArrowUp' && conSugerencias) (e.preventDefault(), setElegida((x) => Math.max(x - 1, -1)))
                else if (e.key === 'Escape') (setTexto(estado?.url ?? ''), setEditando(false), entrada.current?.blur())
                else if (e.key === 'Enter' && e.altKey) (e.preventDefault(), ir(texto, true))
              }}
              aria-label="Dirección"
              aria-autocomplete="list"
            />
            {estado?.url && (
              <button type="button" className={`icono nav-estrella${marcada ? ' marcada' : ''}`} onClick={marcarActual} title={marcada ? 'Quitar marcador (Ctrl D)' : 'Añadir marcador (Ctrl D)'} aria-label={marcada ? 'Quitar marcador' : 'Añadir marcador'} aria-pressed={marcada}>
                <IconoEstrella llena={marcada} />
              </button>
            )}
          </form>
          {Math.abs(zoom - 1) > 0.001 && (
            <button className="chip nav-zoom" onClick={() => void accion({ tipo: 'zoom', valor: 'normal' })} title="Restablecer zoom (Ctrl 0)">
              {Math.round(zoom * 100)} %
            </button>
          )}
          {estado?.ia && (
            <span className="chip nav-ia" title={`La IA controla esta ventana. Última acción: ${estado.ia}`}>
              <IconoAgente /> {estado.ia}
            </span>
          )}
          {(error || estado?.error) && (
            <span className="chip chip-aviso nav-error" title={error || estado?.error}>
              {error || estado?.error}
            </span>
          )}
          <button
            className={`icono nav-boton-descargas${enCurso.length ? ' activo' : ''}`}
            onClick={() => void abrirCapa(capa === 'descargas' ? null : 'descargas')}
            title={enCurso.length ? `${enCurso.length} descargando (Ctrl J)` : 'Descargas (Ctrl J)'}
            aria-label="Descargas"
            style={progresoDescargas !== undefined ? ({ '--progreso': `${Math.round(progresoDescargas * 360)}deg` } as React.CSSProperties) : undefined}
          >
            <IcDescarga />
            {enCurso.length > 0 && <span className="nav-insignia">{enCurso.length}</span>}
          </button>
          <button className="icono" onClick={() => void accion({ tipo: 'devtools' })} disabled={vacia} title="Herramientas de desarrollo (F12)" aria-label="Herramientas de desarrollo">
            <IcCodigo />
          </button>
          <button className={`icono${capa === 'menu' ? ' activo' : ''}`} onClick={() => void abrirCapa(capa === 'menu' ? null : 'menu')} title="Menú" aria-label="Menú" aria-haspopup="menu" aria-expanded={capa === 'menu'}>
            <IcPuntos />
          </button>
          {estado?.cargando && <div className="nav-progreso" aria-hidden="true" />}
        </div>

        {buscarAbierto && (
          <form className="nav-buscar" role="search" onSubmit={(e) => (e.preventDefault(), void accion({ tipo: 'buscar', texto: textoBuscar }))}>
            <input
              ref={campoBuscar}
              value={textoBuscar}
              placeholder="Buscar en la página"
              aria-label="Buscar en la página"
              onChange={(e) => (setTextoBuscar(e.target.value), void accion({ tipo: 'buscar', texto: e.target.value }))}
              onKeyDown={(e) => {
                if (e.key === 'Escape') (e.preventDefault(), cerrarBuscar())
                else if (e.key === 'Enter' && e.shiftKey) (e.preventDefault(), void accion({ tipo: 'buscar', texto: textoBuscar, atras: true }))
              }}
            />
            <span className="nav-buscar-cuenta" aria-live="polite">
              {estado?.busqueda && textoBuscar ? (estado.busqueda.total ? `${estado.busqueda.actual} de ${estado.busqueda.total}` : 'Sin resultados') : ''}
            </span>
            <button type="button" className="icono" title="Anterior (Mayús+Intro)" aria-label="Anterior" disabled={!textoBuscar} onClick={() => void accion({ tipo: 'buscar', texto: textoBuscar, atras: true })}>
              <IcArriba />
            </button>
            <button type="button" className="icono" title="Siguiente (Intro)" aria-label="Siguiente" disabled={!textoBuscar} onClick={() => void accion({ tipo: 'buscar', texto: textoBuscar })}>
              <IcAbajo />
            </button>
            <button type="button" className="icono" title="Cerrar (Esc)" aria-label="Cerrar búsqueda" onClick={cerrarBuscar}>
              <IcCerrar t={14} />
            </button>
          </form>
        )}

        {barraMarcadores && marcadores.length > 0 && !estado?.ia && (
          <div className="nav-marcadores" role="toolbar" aria-label="Barra de marcadores">
            {marcadores.slice(0, 40).map((m) => (
              <button
                key={m.url}
                type="button"
                className="nav-marcador"
                title={`${m.titulo ? `${m.titulo}\n` : ''}${m.url}`}
                onClick={(e) => abrirEnlace(m.url, e.ctrlKey || e.metaKey)}
                onAuxClick={(e) => e.button === 1 && abrirEnlace(m.url, true)}
              >
                <Inicial url={m.url} />
                <span>{m.titulo || m.url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="nav-area">
        {vacia && <Inicio marcadores={marcadores} historial={historial} abrir={abrirEnlace} />}
        {capa && (
          <div className={`nav-capa${captura ? ' con-captura' : ''}`} style={captura ? { backgroundImage: `url(${captura})` } : undefined} onMouseDown={(e) => e.target === e.currentTarget && void abrirCapa(null)}>
            {capa !== 'sugerencias' && capa !== 'menu' && <div className="nav-velo" onMouseDown={() => void abrirCapa(null)} />}
            {capa === 'sugerencias' && <ListaSugerencias texto={texto} lista={lista} elegida={elegida} abrir={(u, n) => ir(u, n)} buscador={buscador} />}
            {capa === 'menu' && (
              <MenuNavegador zoom={zoom} barraMarcadores={barraMarcadores} buscador={buscador} hayCerradas hayPagina={!vacia} hacer={hacerMenu} />
            )}
            {capa === 'historial' && <PanelHistorial historial={historial} abrir={abrirEnlace} cerrar={() => void abrirCapa(null)} alBorrarDatos={() => void borrarDatos()} />}
            {capa === 'descargas' && <PanelDescargas descargas={descargas} operar={(d, op) => void accion({ tipo: 'descarga', descarga: d, op })} cerrar={() => void abrirCapa(null)} />}
            {capa === 'marcadores' && <PanelMarcadores marcadores={marcadores} abrir={abrirEnlace} cerrar={() => void abrirCapa(null)} />}
          </div>
        )}
      </div>
    </div>
  )
}
