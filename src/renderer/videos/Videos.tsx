import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { duracionTexto, esTrabajoActivo, VOCES, VOZ_POR_DEFECTO } from '@shared/videos'
import type { DatosProyectos } from '@shared/modelos'
import { confirmar } from '../confirmar'
import { mensajeError, recargarVideos, useVideos } from './almacen'
import { AjustesVideos } from './AjustesVideos'
import { DetalleVideo } from './DetalleVideo'
import { BotonEscuchar } from './EditorGuion'
import { Montajes } from './Montajes'
import { Temas } from './Temas'
import { claseEstadoVideo, fechaCorta, NOMBRE_ESTADO_VIDEO } from './util'

type PestanaVideos = 'videos' | 'montajes' | 'temas' | 'ajustes'
const PESTANAS: PestanaVideos[] = ['videos', 'montajes', 'temas', 'ajustes']
const NOMBRES: Record<PestanaVideos, string> = { videos: 'Videos', montajes: 'Montajes', temas: 'Temas', ajustes: 'Ajustes' }

interface Props {
  datos: DatosProyectos
  visible: boolean
}

/** Evento para abrir el módulo en una pestaña o video concreto (barra lateral, notificaciones). */
export const EVENTO_IR_VIDEOS = 'odesk:videos-ir'

/**
 * Módulo Videos: tutoriales de cualquier app con grabación, narración, capas y exportación a MP4. Siempre montado: la grabación y los
 * montajes siguen en main aunque se cambie de sección.
 */
export function Videos({ datos, visible }: Props) {
  const { videos, trabajos, grabacion, cargado, error } = useVideos()
  const [pestana, setPestana] = useState<PestanaVideos>('videos')
  const [seleccion, setSeleccion] = useState<string | null>(null)
  const [filtro, setFiltro] = useState<string>('')
  const [creando, setCreando] = useState(false)
  const activos = trabajos.filter(esTrabajoActivo).length
  const guionSucio = useRef(false)
  const alSucio = useCallback((s: boolean) => {
    guionSucio.current = s
  }, [])

  /** El guion abierto tiene cambios sin guardar: antes de salir de él se pregunta (antes se perdían sin aviso). */
  const puedeSalir = async (): Promise<boolean> => {
    if (!guionSucio.current) return true
    const ok = await confirmar({
      titulo: 'Cambios sin guardar',
      texto: 'El guion de este video tiene cambios sin guardar. Si sales ahora, se pierden.',
      etiqueta: 'Salir sin guardar',
      tono: 'peligro'
    })
    if (ok) guionSucio.current = false
    return ok
  }
  const elegir = async (id: string): Promise<void> => {
    if (id !== seleccion && !(await puedeSalir())) return
    setSeleccion(id)
    setPestana('videos')
  }
  const irAPestana = async (p: PestanaVideos): Promise<void> => {
    if (p !== 'videos' && pestana === 'videos' && !(await puedeSalir())) return
    setPestana(p)
  }
  const navegar = useRef({ elegir, irAPestana })
  navegar.current = { elegir, irAPestana }

  useEffect(() => {
    const ir = (e: Event): void => {
      const d = (e as CustomEvent<{ pestana?: PestanaVideos; id?: string }>).detail
      if (d?.id) void navegar.current.elegir(d.id)
      else if (d?.pestana) void navegar.current.irAPestana(d.pestana)
    }
    window.addEventListener(EVENTO_IR_VIDEOS, ir)
    return () => window.removeEventListener(EVENTO_IR_VIDEOS, ir)
  }, [])

  // Si el video elegido desaparece (borrado desde el celular o la IA), se suelta.
  useEffect(() => {
    if (seleccion && cargado && !videos.some((v) => v.id === seleccion)) setSeleccion(null)
  }, [seleccion, videos, cargado])

  const nombreProyecto = useMemo(() => new Map(datos.proyectos.map((p) => [p.id, p.nombre])), [datos.proyectos])
  const lista = videos.filter((v) => !filtro || v.proyectoId === filtro)

  return (
    <main className="videos" style={{ display: visible ? 'flex' : 'none' }} data-visible={visible ? 'si' : 'no'}>
      <header className="tareas-barra vd-barra-modulo">
        <h2 className="vd-titulo">Videos</h2>
        <span className="ayuda">Tutoriales con narración · Android, web, escritorio o un video importado</span>
        {grabacion && (
          <span className="vd-grabando" role="status">
            <span className="vd-punto-rec" aria-hidden="true" /> Grabando · {grabacion.descripcion}
          </span>
        )}
      </header>
      <nav className="vc-tabs" aria-label="Secciones de Videos">
        <div className="segmentado" role="tablist">
          {PESTANAS.map((p) => (
            <button key={p} role="tab" aria-selected={pestana === p} className={pestana === p ? 'on' : ''} onClick={() => void irAPestana(p)}>
              {NOMBRES[p]}
              {p === 'montajes' && activos > 0 && <span className="vc-cuenta">{activos}</span>}
            </button>
          ))}
        </div>
      </nav>
      <div className="vd-contenido" role="tabpanel" aria-label={NOMBRES[pestana]}>
        {pestana === 'videos' && (
          <div className="vd-dividido">
            <aside className="vd-lista" aria-label="Lista de videos">
              <div className="vd-lista-cab">
                <select value={filtro} onChange={(e) => setFiltro(e.target.value)} aria-label="Filtrar por proyecto">
                  <option value="">Todos los proyectos</option>
                  {datos.proyectos.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.nombre}
                    </option>
                  ))}
                </select>
                <button className="primario" onClick={() => setCreando(true)} disabled={!datos.proyectos.length} title={datos.proyectos.length ? 'Nuevo video' : 'Primero añade un proyecto'}>
                  + Nuevo
                </button>
              </div>
              {!cargado && <p className="vd-vacio">Cargando…</p>}
              {cargado && error && (
                <div className="vd-error" role="alert">
                  <p>{error}</p>
                  <button onClick={() => void recargarVideos()}>Reintentar</button>
                </div>
              )}
              {cargado && !error && !lista.length && (
                <div className="vd-vacio">
                  <p>{videos.length ? 'Ningún video en este proyecto.' : 'Aún no hay videos.'}</p>
                  <p className="ayuda">Crea uno, graba la app (o importa un video) y escribe el guion: pasos, tramos y narración.</p>
                </div>
              )}
              <ul className="vd-items">
                {lista.map((v) => (
                  <li key={v.id}>
                    <button className={`vd-item${seleccion === v.id ? ' on' : ''}`} onClick={() => void elegir(v.id)} aria-current={seleccion === v.id ? 'true' : undefined}>
                      <span className="vd-item-titulo">{v.titulo}</span>
                      <span className="vd-item-meta">
                        {nombreProyecto.get(v.proyectoId) ?? 'Proyecto no disponible aquí'} · {v.pasos} paso{v.pasos === 1 ? '' : 's'} · {v.clips} clip{v.clips === 1 ? '' : 's'}
                        {v.duracionMs ? ` · ${duracionTexto(v.duracionMs)}` : ''}
                      </span>
                      <span className="vd-item-pie">
                        <span className={`vd-estado ${claseEstadoVideo(v.estado)}`}>{NOMBRE_ESTADO_VIDEO[v.estado]}</span>
                        <span className="ayuda">{fechaCorta(v.actualizado)}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </aside>
            <section className="vd-detalle">
              {seleccion ? (
                <DetalleVideo key={seleccion} id={seleccion} proyectos={datos.proyectos} onSucio={alSucio} />
              ) : (
                <div className="vd-vacio grande">
                  <p>Elige un video de la lista o crea uno nuevo.</p>
                  <ol className="vd-pasos-ayuda">
                    <li>Graba la app (celular Android por USB, una página web, el escritorio) o importa un MP4/MKV/MOV.</li>
                    <li>Escribe el guion: cada paso tiene tramos con su recorte del clip, velocidad, narración y subtítulo.</li>
                    <li>Escucha la voz y mira la vista previa de cada tramo.</li>
                    <li>Exporta: MP4 a 1440p (u otra resolución) con voz normalizada a −16 LUFS.</li>
                  </ol>
                </div>
              )}
            </section>
          </div>
        )}
        {pestana === 'montajes' && <Montajes onAbrir={(id) => void elegir(id)} />}
        {pestana === 'temas' && <Temas />}
        {pestana === 'ajustes' && <AjustesVideos />}
      </div>
      {creando && (
        <NuevoVideo
          proyectos={datos.proyectos}
          inicial={filtro || datos.proyectos[0]?.id || ''}
          onCerrar={() => setCreando(false)}
          onCreado={(id) => {
            setCreando(false)
            void elegir(id)
          }}
        />
      )}
    </main>
  )
}

/** Voces del narrador que ofrece el formulario (las de Kokoro); en el editor del guion están además las de Azure y piper. */
const VOCES_NARRADOR = VOCES.filter((v) => v.proveedor === 'kokoro')
const MUESTRA_VOZ = 'Hola. Así sonará la narración de tu tutorial, paso a paso.'

function NuevoVideo({ proyectos, inicial, onCerrar, onCreado }: { proyectos: { id: string; nombre: string }[]; inicial: string; onCerrar(): void; onCreado(id: string): void }) {
  const [proyectoId, setProyectoId] = useState(inicial)
  const [titulo, setTitulo] = useState('')
  const [voz, setVoz] = useState(VOZ_POR_DEFECTO.voz)
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const crear = async (): Promise<void> => {
    if (!titulo.trim() || !proyectoId) return
    setEnviando(true)
    setError(null)
    try {
      const v = await window.api.videos.operar('crear', { proyectoId, titulo: titulo.trim(), voz })
      onCreado(v.id)
    } catch (err) {
      setError(mensajeError(err))
      setEnviando(false)
    }
  }

  return (
    <div className="modal-fondo" onMouseDown={(e) => e.target === e.currentTarget && !enviando && onCerrar()}>
      <form
        className="modal vd-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Nuevo video"
        onSubmit={(e) => {
          e.preventDefault()
          void crear()
        }}
        onKeyDown={(e) => e.key === 'Escape' && !enviando && onCerrar()}
      >
        <h3>Nuevo video</h3>
        <label>
          Proyecto
          <select value={proyectoId} onChange={(e) => setProyectoId(e.target.value)}>
            {proyectos.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nombre}
              </option>
            ))}
          </select>
        </label>
        <label>
          Título
          <input autoFocus value={titulo} maxLength={120} onChange={(e) => setTitulo(e.target.value)} placeholder="Cómo crear tu primera factura" />
        </label>
        <label>
          Voz del narrador
          <select value={voz} onChange={(e) => setVoz(e.target.value)}>
            {VOCES_NARRADOR.map((v) => (
              <option key={v.id} value={v.id}>
                {v.nombre}
              </option>
            ))}
          </select>
        </label>
        <div className="vd-muestras" role="group" aria-label="Escuchar una muestra de cada voz">
          {VOCES_NARRADOR.map((v) => (
            <BotonEscuchar key={v.id} texto={MUESTRA_VOZ} voz={{ proveedor: v.proveedor, voz: v.id, velocidad: 1 }} etiqueta={`Escuchar ${v.nombre}`} nombre={v.nombre} />
          ))}
        </div>
        {error && <p className="vd-error-linea" role="alert">{error}</p>}
        <div className="modal-acciones">
          <button type="button" onClick={onCerrar} disabled={enviando}>
            Cancelar
          </button>
          <button type="submit" className="primario" disabled={enviando || !titulo.trim() || !proyectoId}>
            {enviando ? 'Creando…' : 'Crear'}
          </button>
        </div>
      </form>
    </div>
  )
}
