import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { EjecucionEnVivo } from '@shared/core/en-vivo'
import type { ResumenSesion, SesionGuardada } from '@shared/core/sesion'
import type { DatosProyectos } from '@shared/modelos'
import { turnoEnVivo, useEnVivo, yaGuardada } from '../agente/en-vivo'
import type { Turno } from '../agente/useAgente'
import { TurnoLectura } from './ChatAgente'
import { PanelTrabajo } from './PanelTrabajo'
import { SolicitudesChat } from './ModalSolicitud'
import { quitarSolicitud, sembrarSolicitud } from '../agente/solicitudes'
import type { EventoAgente } from '@shared/core/agente'

/** Conversaciones por grupo que se ven antes de «Ver más». */
const POR_GRUPO = 6
const GENERAL = '__general__'

interface Seleccion {
  sesionId?: string
  /** Una ejecución que aún no anunció su conversación (recién lanzada). */
  ejecucionId?: string
}

const sinAcentos = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

function hace(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s} s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  return h < 24 ? `${h} h` : `${Math.floor(h / 24)} d`
}

const origenTexto = (v: EjecucionEnVivo): string => (v.origen === 'celular' ? 'desde el celular' : 'desde el PC')

/**
 * Pestaña «Conversaciones» del Asistente: todas las conversaciones agrupadas por proyecto y lo que está trabajando AHORA (en
 * cualquier chat de este escritorio o desde el celular), con una vista en vivo de solo lectura de cada una.
 */
export function ConversacionesAsistente({ datos, visible, onAbrirEnChat }: { datos: DatosProyectos; visible: boolean; onAbrirEnChat: (sesionId: string) => void }) {
  const vivas = useEnVivo()
  const [sesiones, setSesiones] = useState<ResumenSesion[] | undefined>()
  const [error, setError] = useState<string | undefined>()
  const [sel, setSel] = useState<Seleccion | undefined>()
  const [filtro, setFiltro] = useState('')
  const [buscar, setBuscar] = useState('')
  const [abiertos, setAbiertos] = useState<Set<string>>(new Set())

  const nombres = useMemo(() => new Map(datos.proyectos.map((p) => [p.id, p.nombre])), [datos.proyectos])
  const nombreDe = useCallback((proyectoId?: string): string => (proyectoId ? (nombres.get(proyectoId) ?? 'Proyecto') : 'Chat general'), [nombres])

  const cargar = useCallback(() => {
    window.api.core.sesionesListar().then(
      (l) => {
        setSesiones(l)
        setError(undefined)
      },
      (e: unknown) => setError(e instanceof Error ? e.message : String(e))
    )
  }, [])

  // Al mostrarse y cada vez que algo empieza o termina (cambian títulos, turnos y el orden), se relee la lista.
  const huellaVivas = vivas.map((v) => `${v.ejecucionId}:${v.estado}:${v.sesionId ?? ''}`).join('|')
  useEffect(() => {
    if (!visible) return
    const id = setTimeout(cargar, sesiones ? 1200 : 0)
    return () => clearTimeout(id)
    // `sesiones` no va en las dependencias a propósito: solo decide la espera de la primera carga
  }, [visible, huellaVivas, cargar])

  const enCurso = useMemo(() => vivas.filter((v) => v.estado === 'en_curso' && !v.lateral), [vivas])
  const vivaPorSesion = useMemo(() => {
    const m = new Map<string, EjecucionEnVivo>()
    for (const v of enCurso) if (v.sesionId && !m.has(v.sesionId)) m.set(v.sesionId, v)
    return m
  }, [enCurso])
  const titulos = useMemo(() => new Map((sesiones ?? []).map((s) => [s.id, s.titulo])), [sesiones])

  // Una ejecución recién lanzada anuncia su conversación un instante después: la selección pasa a esa conversación.
  useEffect(() => {
    if (!sel?.ejecucionId || sel.sesionId) return
    const v = vivas.find((x) => x.ejecucionId === sel.ejecucionId)
    if (v?.sesionId) setSel({ sesionId: v.sesionId })
  }, [sel, vivas])

  const grupos = useMemo(() => {
    const q = sinAcentos(buscar.trim())
    const porGrupo = new Map<string, ResumenSesion[]>()
    for (const s of sesiones ?? []) {
      const g = s.proyectoId ?? GENERAL
      if (filtro && filtro !== g) continue
      if (q && !sinAcentos(s.titulo).includes(q) && !sinAcentos(nombreDe(s.proyectoId)).includes(q)) continue
      porGrupo.set(g, [...(porGrupo.get(g) ?? []), s])
    }
    const vivo = (g: string): boolean => enCurso.some((v) => (v.proyectoId ?? GENERAL) === g)
    return [...porGrupo.entries()]
      .map(([g, l]) => ({ g, nombre: g === GENERAL ? 'Chat general' : nombreDe(g), sesiones: l, vivo: vivo(g), reciente: l[0]?.actualizada ?? '' }))
      .sort((a, b) => Number(b.vivo) - Number(a.vivo) || b.reciente.localeCompare(a.reciente))
  }, [sesiones, filtro, buscar, nombreDe, enCurso])

  const proyectosConConversaciones = useMemo(() => {
    const ids = new Set((sesiones ?? []).map((s) => s.proyectoId ?? GENERAL))
    return [...ids].map((g) => ({ g, nombre: g === GENERAL ? 'Chat general' : nombreDe(g) })).sort((a, b) => a.nombre.localeCompare(b.nombre))
  }, [sesiones, nombreDe])

  return (
    <div className="cv">
      <aside className="cv-lista" aria-label="Conversaciones del Asistente">
        <div className="cv-filtros">
          <input type="search" placeholder="Buscar conversaciones" value={buscar} onChange={(e) => setBuscar(e.target.value)} aria-label="Buscar conversaciones" />
          <select value={filtro} onChange={(e) => setFiltro(e.target.value)} aria-label="Proyecto">
            <option value="">Todos los proyectos</option>
            {proyectosConConversaciones.map((p) => (
              <option key={p.g} value={p.g}>{p.nombre}</option>
            ))}
          </select>
        </div>
        <section className="cv-seccion">
          <h3>
            <span className={`cv-punto${enCurso.length ? ' vivo' : ''}`} aria-hidden="true" /> En vivo ahora <small>{enCurso.length || 'nada'}</small>
          </h3>
          {enCurso.length === 0 ? (
            <p className="cv-vacio">Ninguna conversación está trabajando. Lo que lances desde cualquier chat o desde el celular aparece aquí al instante.</p>
          ) : (
            enCurso.map((v) => {
              const activo = sel?.sesionId ? sel.sesionId === v.sesionId : sel?.ejecucionId === v.ejecucionId
              return (
                <button key={v.ejecucionId} className={`cv-item vivo${activo ? ' activo' : ''}`} onClick={() => setSel(v.sesionId ? { sesionId: v.sesionId } : { ejecucionId: v.ejecucionId })}>
                  <strong>{(v.sesionId && titulos.get(v.sesionId)) || v.prompt || 'Conversación nueva'}</strong>
                  <small>
                    {nombreDe(v.proyectoId)} · {origenTexto(v)} · <Cronometro desde={v.inicio} />
                  </small>
                </button>
              )
            })
          )}
        </section>
        {error && <p className="cfg-error" role="alert">{error}</p>}
        {!sesiones && !error && <p className="cv-vacio">Cargando conversaciones…</p>}
        {sesiones && grupos.length === 0 && <p className="cv-vacio">{buscar || filtro ? 'Nada coincide con el filtro.' : 'Aún no hay conversaciones guardadas.'}</p>}
        {grupos.map(({ g, nombre, sesiones: l, vivo }) => {
          const todos = abiertos.has(g)
          return (
            <section key={g} className="cv-seccion">
              <h3>
                {vivo && <span className="cv-punto vivo" aria-hidden="true" />} {nombre} <small>{l.length}</small>
              </h3>
              {(todos ? l : l.slice(0, POR_GRUPO)).map((s) => {
                const v = vivaPorSesion.get(s.id)
                return (
                  <button key={s.id} className={`cv-item${v ? ' vivo' : ''}${sel?.sesionId === s.id ? ' activo' : ''}`} onClick={() => setSel({ sesionId: s.id })} title={s.titulo}>
                    <strong>{s.titulo || 'Sin título'}</strong>
                    <small>
                      {v ? <>trabajando {origenTexto(v)}</> : <>hace {hace(Date.now() - Date.parse(s.actualizada))}</>} · {s.turnos} {s.turnos === 1 ? 'mensaje' : 'mensajes'}
                    </small>
                  </button>
                )
              })}
              {l.length > POR_GRUPO && (
                <button className="cv-mas" onClick={() => setAbiertos((a) => { const n = new Set(a); if (n.has(g)) n.delete(g); else n.add(g); return n })}>
                  {todos ? 'Ver menos' : `Ver ${l.length - POR_GRUPO} más`}
                </button>
              )}
            </section>
          )
        })}
      </aside>
      <section className="cv-visor ag-chat">
        {sel ? (
          <Visor key={sel.sesionId ?? sel.ejecucionId} sel={sel} vivas={vivas} nombreDe={nombreDe} onAbrirEnChat={onAbrirEnChat} />
        ) : (
          <div className="cv-nada">
            <strong>Elige una conversación</strong>
            <span>Verás en tiempo real lo que hace el Asistente: herramientas, cambios de archivos y la respuesta mientras la escribe.</span>
          </div>
        )}
      </section>
    </div>
  )
}

function Cronometro({ desde }: { desde: number }) {
  const [, setTic] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setTic((n) => n + 1), 1000)
    return () => clearInterval(id)
  }, [])
  return <>{hace(Date.now() - desde)}</>
}

/** Conversación seleccionada: lo guardado + lo que está en marcha, en vivo y de solo lectura. */
function Visor({ sel, vivas, nombreDe, onAbrirEnChat }: { sel: Seleccion; vivas: EjecucionEnVivo[]; nombreDe: (p?: string) => string; onAbrirEnChat: (sesionId: string) => void }) {
  const [sesion, setSesion] = useState<SesionGuardada | null | undefined>()
  const [verTrabajo, setVerTrabajo] = useState<string | undefined>()
  const cuerpo = useRef<HTMLDivElement>(null)
  const pegado = useRef(true) // la vista sigue el final mientras no se suba a leer

  const cargar = useCallback(() => {
    if (!sel.sesionId) return
    void window.api.core.sesionObtener(sel.sesionId).then((s) => setSesion(s ?? null), () => setSesion(null))
  }, [sel.sesionId])
  useEffect(cargar, [cargar])

  const propias = useMemo(() => vivas.filter((v) => (sel.sesionId ? v.sesionId === sel.sesionId : v.ejecucionId === sel.ejecucionId)).sort((a, b) => a.inicio - b.inicio), [vivas, sel])

  // Al terminar una ejecución, su chat guarda el turno un momento después: se relee la conversación.
  const terminadas = propias.filter((v) => v.estado !== 'en_curso').map((v) => v.ejecucionId).join('|')
  useEffect(() => {
    if (!terminadas) return
    const ids = [setTimeout(cargar, 1500), setTimeout(cargar, 5000)]
    return () => ids.forEach(clearTimeout)
  }, [terminadas, cargar])

  const proyectoId = sesion?.proyectoId ?? propias[0]?.proyectoId
  const destino = nombreDe(proyectoId)
  const turnos = useMemo(() => {
    const guardadosT: { t: Turno; quien: string }[] = (sesion?.transcripcion ?? []).map((t, i) => ({ t: { ...t, clave: `g${i}`, parcial: '' }, quien: 'Tú' }))
    // Una ejecución terminada deja de pintarse en cuanto su turno ya está en lo guardado.
    const enVivo = propias
      .filter((v) => v.estado === 'en_curso' || !yaGuardada(v, sesion?.transcripcion ?? []))
      .map((v) => ({ t: turnoEnVivo(v, destino), quien: v.origen === 'celular' ? 'Desde el celular' : 'Desde el PC' }))
    return [...guardadosT, ...enVivo]
  }, [sesion, propias, destino])

  const trabajando = propias.find((v) => v.estado === 'en_curso')

  // Lo que espera aprobación se puede responder aquí aunque esta ventana no viera llegar la solicitud (se abrió después, se
  // recargó o la lanzó otra ventana): se toma de lo que guarda main y se quita en cuanto se responde en cualquier sitio.
  const esperando = useMemo(
    () =>
      propias.flatMap((v) =>
        v.estado !== 'en_curso' ? [] : v.eventos.filter((e): e is Extract<EventoAgente, { tipo: 'solicitud_humana' }> => e.tipo === 'solicitud_humana' && !v.resueltas?.includes(e.solicitudId))
      ),
    [propias]
  )
  const sembradas = useRef(new Set<string>()) // solo las que añadió esta vista (las demás son de un chat y las quita él)
  useEffect(() => {
    const ahora = new Set(esperando.map((e) => e.solicitudId))
    for (const id of [...sembradas.current]) {
      if (ahora.has(id)) continue
      quitarSolicitud(id)
      sembradas.current.delete(id)
    }
    for (const e of esperando) if (sembrarSolicitud(e)) sembradas.current.add(e.solicitudId)
  }, [esperando])
  useEffect(() => () => sembradas.current.forEach(quitarSolicitud), [])
  const turnoTrabajo = verTrabajo ? turnos.find((x) => x.t.clave === verTrabajo)?.t : undefined
  const abrirTrabajo = useCallback((t: Turno) => setVerTrabajo(t.clave), [])

  useLayoutEffect(() => {
    const el = cuerpo.current
    if (el && pegado.current) el.scrollTop = el.scrollHeight
  }, [turnos])

  const titulo = sesion?.titulo || propias[0]?.prompt || 'Conversación'
  return (
    <>
      <header className="cv-cabecera">
        <div className="cv-titulo">
          <strong title={titulo}>{titulo}</strong>
          <small>
            {destino}
            {trabajando && (
              <span className="cv-chip-vivo">
                <span className="cv-punto vivo" aria-hidden="true" /> En vivo {origenTexto(trabajando)}
              </span>
            )}
          </small>
        </div>
        <button onClick={cargar} disabled={!sel.sesionId} title="Volver a leer la conversación guardada">Actualizar</button>
        <button
          className="primario"
          disabled={!sel.sesionId || Boolean(trabajando)}
          onClick={() => sel.sesionId && onAbrirEnChat(sel.sesionId)}
          title={trabajando ? 'Espera a que termine: dos chats escribiendo la misma conversación se pisarían' : 'Abrirla en la pestaña «Conversación» para seguir escribiendo en ella'}
        >
          Continuar en el chat
        </button>
      </header>
      <div
        className="cv-cuerpo ag-hilo"
        ref={cuerpo}
        onScroll={(e) => {
          const el = e.currentTarget
          pegado.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120
        }}
      >
        {sesion === undefined && sel.sesionId && <p className="cv-vacio">Cargando…</p>}
        {sesion === null && propias.length === 0 && <p className="cv-vacio">No se encontró esta conversación.</p>}
        {turnos.map(({ t, quien }) => (
          <TurnoLectura key={t.clave} t={t} quien={quien} onVerTrabajo={abrirTrabajo} />
        ))}
      </div>
      {/* Lo que espera aprobación (sudo, permisos, preguntas) se responde aquí igual que en el chat. */}
      <SolicitudesChat ejecuciones={propias.filter((v) => v.estado === 'en_curso').map((v) => v.ejecucionId)} />
      {turnoTrabajo && <PanelTrabajo key={turnoTrabajo.clave} turno={turnoTrabajo} onCerrar={() => setVerTrabajo(undefined)} />}
    </>
  )
}
