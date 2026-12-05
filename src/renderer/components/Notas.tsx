import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  MAX_CONTENIDO_NOTA,
  MAX_TITULO_NOTA,
  fechaNota,
  filtrarNotas,
  notaVacia,
  ordenarNotas,
  resumenNota,
  tituloNota,
  type Nota
} from '@shared/notas'
import { confirmar } from '../confirmar'
import { EstadoVacio } from './EstadoVacio'
import { IconoBasura, IconoBuscar, IconoCerrar, IconoEstrella, IconoMas, IconoNota } from './Iconos'

/** Pausa tras la última tecla antes de guardar en el servidor. */
const ESPERA_GUARDADO_MS = 700
const NUEVA = '__nueva__'

type EstadoGuardado = 'guardado' | 'pendiente' | 'guardando' | 'error'

/**
 * Notas personales de la cuenta (las mismas en todos los equipos y en la app móvil). Lista a la izquierda con búsqueda y editor a
 * la derecha; se guarda solo mientras se escribe. Al cerrar, cambiar de nota o crear otra, primero se guarda lo pendiente.
 */
export function Notas({ onCerrar }: { onCerrar: () => void }) {
  const [notas, setNotas] = useState<Nota[] | null>(null)
  const [errorCarga, setErrorCarga] = useState<string>()
  const [busqueda, setBusqueda] = useState('')
  const [sel, setSel] = useState<string | null>(null)
  const [titulo, setTitulo] = useState('')
  const [contenido, setContenido] = useState('')
  const [estado, setEstado] = useState<EstadoGuardado>('guardado')
  const [errorGuardado, setErrorGuardado] = useState<string>()
  const [cerrando, setCerrando] = useState(false)

  // Lo que necesita el guardado en segundo plano sin depender del render.
  const idRef = useRef<string | null>(null)
  const borrador = useRef({ titulo: '', contenido: '' })
  const sucio = useRef(false)
  const temporizador = useRef<number>(undefined)
  const cola = useRef<Promise<void>>(Promise.resolve())
  const campoContenido = useRef<HTMLTextAreaElement>(null)
  const campoBuscar = useRef<HTMLInputElement>(null)

  const cargarEn = useCallback((n: Pick<Nota, 'id' | 'titulo' | 'contenido'> | null) => {
    idRef.current = n?.id ?? null
    borrador.current = { titulo: n?.titulo ?? '', contenido: n?.contenido ?? '' }
    sucio.current = false
    setSel(n ? n.id : null)
    setTitulo(borrador.current.titulo)
    setContenido(borrador.current.contenido)
    setEstado('guardado')
    setErrorGuardado(undefined)
  }, [])

  /** Guarda lo pendiente (en orden: un guardado espera al anterior). Devuelve si quedó todo guardado. */
  const guardar = useCallback((): Promise<boolean> => {
    window.clearTimeout(temporizador.current)
    if (sucio.current) {
      sucio.current = false
      cola.current = cola.current.then(async () => {
        const datos = { ...borrador.current }
        const id = idRef.current
        try {
          if (!id && notaVacia(datos)) return setEstado('guardado')
          setEstado('guardando')
          const nota = id ? await window.api.notas.operar('actualizar', { id, ...datos }) : await window.api.notas.operar('crear', datos)
          if (!id) {
            idRef.current = nota.id
            setSel((s) => (s === NUEVA ? nota.id : s))
          }
          setNotas((l) => ordenarNotas([nota, ...(l ?? []).filter((n) => n.id !== nota.id)]))
          setErrorGuardado(undefined)
          setEstado(sucio.current ? 'pendiente' : 'guardado')
        } catch (err) {
          sucio.current = true
          setErrorGuardado((err as Error).message)
          setEstado('error')
        }
      })
    }
    return cola.current.then(() => !sucio.current)
  }, [])

  const editar = (campo: 'titulo' | 'contenido', valor: string): void => {
    borrador.current = { ...borrador.current, [campo]: valor }
    if (campo === 'titulo') setTitulo(valor)
    else setContenido(valor)
    sucio.current = true
    setEstado('pendiente')
    window.clearTimeout(temporizador.current)
    temporizador.current = window.setTimeout(() => void guardar(), ESPERA_GUARDADO_MS)
  }

  const recargar = useCallback(async (primera = false) => {
    try {
      const lista = await window.api.notas.operar('listar', {})
      setNotas(lista)
      setErrorCarga(undefined)
      if (primera) return cargarEn(lista[0] ?? null)
      // Cambios hechos en otro equipo o en el celular: se ven si la nota abierta no tiene nada sin guardar.
      const abierta = idRef.current ? lista.find((n) => n.id === idRef.current) : undefined
      if (abierta && !sucio.current && (abierta.titulo !== borrador.current.titulo || abierta.contenido !== borrador.current.contenido)) cargarEn(abierta)
    } catch (err) {
      setErrorCarga((err as Error).message)
    }
  }, [cargarEn])

  useEffect(() => {
    void recargar(true)
    const alEnfocar = (): void => void recargar()
    window.addEventListener('focus', alEnfocar)
    return () => {
      window.removeEventListener('focus', alEnfocar)
      window.clearTimeout(temporizador.current)
    }
  }, [recargar])

  const abrir = async (n: Nota): Promise<void> => {
    if (n.id === idRef.current) return
    await guardar()
    cargarEn(n)
  }

  const nueva = async (): Promise<void> => {
    await guardar()
    cargarEn(null)
    setSel(NUEVA)
    setBusqueda('')
    window.setTimeout(() => campoContenido.current?.focus(), 30)
  }

  const fijar = async (): Promise<void> => {
    await guardar()
    const id = idRef.current
    const actual = notas?.find((n) => n.id === id)
    if (!id || !actual) return
    try {
      const nota = await window.api.notas.operar('actualizar', { id, fijada: !actual.fijada })
      setNotas((l) => ordenarNotas([nota, ...(l ?? []).filter((n) => n.id !== nota.id)]))
    } catch (err) {
      setErrorGuardado((err as Error).message)
      setEstado('error')
    }
  }

  const eliminar = async (): Promise<void> => {
    const id = idRef.current
    if (!id) {
      // Una nota nueva que aún no se guardó: solo se descarta.
      window.clearTimeout(temporizador.current)
      cargarEn(notas?.[0] ?? null)
      return
    }
    const nombre = tituloNota(borrador.current)
    if (!(await confirmar({ titulo: 'Eliminar nota', etiqueta: 'Eliminar', texto: `«${nombre}» se borra de tu cuenta: desaparece de todos tus equipos y del celular.` }))) return
    window.clearTimeout(temporizador.current)
    sucio.current = false
    try {
      await cola.current
      await window.api.notas.operar('eliminar', { id })
      const resto = (notas ?? []).filter((n) => n.id !== id)
      setNotas(resto)
      cargarEn(resto[0] ?? null)
    } catch (err) {
      setErrorGuardado((err as Error).message)
      setEstado('error')
    }
  }

  const cerrar = useCallback(async (): Promise<void> => {
    const ok = await guardar()
    if (!ok && !(await confirmar({ titulo: 'La nota no se guardó', tono: 'aviso', etiqueta: 'Cerrar igual', cancelar: 'Seguir editando', texto: 'No se pudo guardar el último cambio en el servidor. Si cierras ahora, se pierde.' }))) return
    setCerrando(true)
    window.setTimeout(onCerrar, 200)
  }, [guardar, onCerrar])

  // Al desmontarse por otro motivo (cierre de sesión, recarga), lo pendiente se intenta guardar igual.
  useEffect(() => () => void guardar(), [guardar])

  // En captura y sin propagar: con el modal abierto, Esc, Ctrl+F y Ctrl+Shift+O son suyos (no del chat ni de los atajos globales).
  useEffect(() => {
    const tecla = (e: KeyboardEvent): void => {
      if (document.querySelector('.confirmar')) return // el diálogo de confirmación atiende sus teclas
      const ctrl = e.ctrlKey || e.metaKey
      const k = e.key.toLowerCase()
      if (e.key === 'Escape' || (ctrl && e.shiftKey && k === 'o')) void cerrar()
      else if (ctrl && !e.shiftKey && k === 'f') campoBuscar.current?.focus()
      else return
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('keydown', tecla, true)
    return () => window.removeEventListener('keydown', tecla, true)
  }, [cerrar])

  const visibles = useMemo(() => filtrarNotas(notas ?? [], busqueda), [notas, busqueda])
  const actual = notas?.find((n) => n.id === sel)
  const editando = sel !== null
  const textoEstado = { guardado: actual ? `Guardada · ${fechaNota(actual.actualizada)}` : '', pendiente: 'Sin guardar…', guardando: 'Guardando…', error: errorGuardado ?? 'No se pudo guardar' }[estado]

  return (
    <div className={`modal-fondo${cerrando ? ' saliendo' : ''}`} onMouseDown={(e) => e.target === e.currentTarget && void cerrar()}>
      <div className="modal notas-modal" role="dialog" aria-modal="true" aria-label="Notas">
        <header className="notas-cab">
          <h3>
            <IconoNota /> Notas
          </h3>
          <label className="notas-buscar">
            <IconoBuscar />
            <input ref={campoBuscar} value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Buscar en las notas (Ctrl+F)" aria-label="Buscar en las notas" />
          </label>
          <button className="primario" onClick={() => void nueva()} title="Nueva nota">
            <IconoMas /> Nueva
          </button>
          <button className="icono" onClick={() => void cerrar()} title="Cerrar (Esc)" aria-label="Cerrar">
            <IconoCerrar />
          </button>
        </header>

        <div className="notas-cuerpo">
          <aside className="notas-lista" aria-label="Lista de notas">
            {errorCarga && (
              <div className="notas-error" role="alert">
                {errorCarga}
                <button onClick={() => void recargar(notas === null)}>Reintentar</button>
              </div>
            )}
            {notas === null && !errorCarga && <p className="notas-vacio">Cargando…</p>}
            {notas !== null && visibles.length === 0 && <p className="notas-vacio">{busqueda ? 'Ninguna nota coincide.' : 'Aún no tienes notas.'}</p>}
            {sel === NUEVA && (
              <button className="notas-item activa" aria-current="true">
                <strong>{tituloNota(borrador.current) === 'Nota sin título' ? 'Nota nueva' : tituloNota(borrador.current)}</strong>
                <small>Sin guardar</small>
              </button>
            )}
            {visibles.map((n) => (
              <button key={n.id} className={`notas-item${n.id === sel ? ' activa' : ''}`} onClick={() => void abrir(n)} aria-current={n.id === sel ? 'true' : undefined}>
                <span className="notas-item-cab">
                  {n.fijada && <span className="notas-fijada" title="Fijada"><IconoEstrella /></span>}
                  <strong>{tituloNota(n)}</strong>
                  <time dateTime={n.actualizada}>{fechaNota(n.actualizada)}</time>
                </span>
                {resumenNota(n) && <small>{resumenNota(n)}</small>}
              </button>
            ))}
          </aside>

          <section className="notas-editor">
            {editando ? (
              <>
                <input
                  className="notas-titulo"
                  value={titulo}
                  maxLength={MAX_TITULO_NOTA}
                  onChange={(e) => editar('titulo', e.target.value)}
                  placeholder="Título"
                  aria-label="Título de la nota"
                />
                <textarea
                  ref={campoContenido}
                  className="notas-contenido"
                  value={contenido}
                  maxLength={MAX_CONTENIDO_NOTA}
                  onChange={(e) => editar('contenido', e.target.value)}
                  placeholder="Escribe aquí…"
                  aria-label="Contenido de la nota"
                />
                <footer className="notas-pie">
                  <span className={`notas-estado ${estado}`} role="status">
                    {textoEstado}
                    {estado === 'error' && <button onClick={() => void guardar()}>Reintentar</button>}
                  </span>
                  {contenido.length > MAX_CONTENIDO_NOTA * 0.8 && (
                    <span className="notas-contador">
                      {contenido.length.toLocaleString('es')} / {MAX_CONTENIDO_NOTA.toLocaleString('es')}
                    </span>
                  )}
                  <button className={`icono${actual?.fijada ? ' activo' : ''}`} onClick={() => void fijar()} disabled={!actual} title={actual?.fijada ? 'Desfijar' : 'Fijar arriba'} aria-pressed={actual?.fijada === true}>
                    <IconoEstrella />
                  </button>
                  <button className="icono peligro" onClick={() => void eliminar()} title={actual ? 'Eliminar nota' : 'Descartar'} aria-label="Eliminar nota">
                    <IconoBasura />
                  </button>
                </footer>
              </>
            ) : (
              <EstadoVacio
                icono={<IconoNota />}
                titulo="Tus notas"
                texto="Apuntes rápidos de tu cuenta: los mismos en todos tus equipos y en la app del celular. Se guardan solos mientras escribes."
                accion={
                  <button className="primario" onClick={() => void nueva()}>
                    <IconoMas /> Nueva nota
                  </button>
                }
                pistas={['Ctrl+Shift+O abre y cierra las notas', 'Ctrl+F busca']}
              />
            )}
          </section>
        </div>
      </div>
    </div>
  )
}
