import { useEffect, useRef, useState } from 'react'
import type { PendienteClonar } from '@shared/equipos'
import type { Grupo } from '@shared/modelos'
import { guardarPreferencias, leerPreferencias } from '../github/preferencias'
import { estaHecho, estaOcupado, type GestorPendientes } from '../github/usePendientes'
import { IconoBasura, IconoCarpeta, IconoCerrar, IconoCheck, IconoChevron, IconoNube } from './Iconos'

interface Props {
  grupos: Grupo[]
  pendientes: PendienteClonar[]
  gestor: GestorPendientes
  /** Texto del buscador de la pantalla (en minúsculas, sin espacios alrededor). */
  filtro: string
  verEnBarra: boolean
  onVerEnBarra: (ver: boolean) => void
  /** Proyecto que se eligió en la barra lateral: se lleva a la vista y se resalta una vez. */
  enfocar?: string
  onEnfocado: () => void
}

const repoCorto = (repo: string): string => repo.replace(/^(https?:\/\/|git@)/, '').replace(/\.git$/, '')

export const pendienteCoincide = (p: PendienteClonar, q: string): boolean => !q || p.nombre.toLowerCase().includes(q) || p.repo.toLowerCase().includes(q)

/** Sección de «Configurar proyectos»: los proyectos de la cuenta sin carpeta en este equipo, para clonarlos o enlazar la que ya se tiene. */
export function ProyectosSinEnlazar({ grupos, pendientes, gestor, filtro, verEnBarra, onVerEnBarra, enfocar, onEnfocado }: Props) {
  const [carpeta, setCarpeta] = useState(() => leerPreferencias().carpeta)
  const [protocolo, setProtocolo] = useState<'https' | 'ssh'>(() => leerPreferencias().protocolo)
  const [resaltado, setResaltado] = useState<string | null>(null)
  const raiz = useRef<HTMLElement>(null)
  const { estados, trabajando, hechos, olvidarHechos, diagnostico, pedirDiagnostico } = gestor

  const ids = pendientes.map((p) => p.id).join()
  useEffect(() => {
    if (ids) pedirDiagnostico()
  }, [ids, pedirDiagnostico])
  useEffect(() => olvidarHechos, [olvidarHechos]) // lo ya visto no se repite al volver

  useEffect(() => {
    if (!enfocar) return
    setResaltado(enfocar)
    raiz.current?.querySelector(`[data-pendiente="${CSS.escape(enfocar)}"]`)?.scrollIntoView({ block: 'center' })
    onEnfocado()
  }, [enfocar, onEnfocado])

  const visibles = pendientes.filter((p) => pendienteCoincide(p, filtro))
  if (filtro && visibles.length === 0) return null
  const clonables = visibles.filter((p) => p.repo && !estaHecho(estados[p.id]))

  const elegirCarpeta = async (): Promise<string> => {
    const elegida = (await window.api.proyectos.elegirCarpetas())[0] ?? ''
    if (elegida) setCarpeta(elegida)
    return elegida
  }
  /** Sin carpeta de destino, se pide en ese momento en vez de dejar el botón apagado. */
  const clonar = async (lista: PendienteClonar[]): Promise<void> => gestor.clonar(lista, carpeta.trim() || (await elegirCarpeta()), protocolo)

  const bloques = [
    ...grupos.map((g) => ({ id: g.id, nombre: g.nombre, lista: visibles.filter((p) => p.grupoId === g.id) })),
    { id: 'sin-grupo', nombre: 'Sin grupo', lista: visibles.filter((p) => !p.grupoId || !grupos.some((g) => g.id === p.grupoId)) }
  ].filter((b) => b.lista.length > 0)

  const tarjeta = (p: PendienteClonar) => {
    const e = estados[p.id]
    const d = diagnostico?.[p.id]
    const ocupado = estaOcupado(e)
    return (
      <article className={`pj-tarjeta pj-falta${resaltado === p.id ? ' resaltado' : ''}`} key={p.id} data-pendiente={p.id}>
        <div className="pj-fila-sup">
          <span className="pj-icono">
            <IconoNube />
          </span>
          <div className="pj-titulo">
            <strong title={p.nombre}>{p.nombre}</strong>
            <span className="pj-falta-repo" title={p.repo || undefined}>
              {p.repo ? repoCorto(p.repo) : 'Sin repositorio'}
            </span>
          </div>
          {!estaHecho(e) && (
            <div className="pj-acciones">
              <button className="pj-icon-btn peligro" disabled={trabajando} onClick={() => void gestor.eliminar(p)} title="Eliminar de tu cuenta (huérfano o duplicado)" aria-label={`Eliminar ${p.nombre} de tu cuenta`}>
                <IconoBasura />
              </button>
            </div>
          )}
        </div>
        {d && (
          <p className={`pj-falta-pista${!d.equipos.length || d.parecido ? ' sospechoso' : ''}`}>
            {d.equipos.length ? `Está en ${d.equipos.map((x) => x.nombre).join(', ')}` : 'Ninguna computadora lo tiene'}
            {d.parecido ? ` · ¿duplicado de «${d.parecido}»?` : ''}
          </p>
        )}
        {e?.fase === 'ok' ? (
          <p className="pj-ok" role="status">{e.enlazado ? 'Enlazado con' : 'Clonado en'} {e.ruta}</p>
        ) : e?.fase === 'eliminado' ? (
          <p className="pj-ok" role="status">Eliminado de tu cuenta</p>
        ) : (
          <div className="pj-fila-inf pj-falta-botones">
            {p.repo && (
              <button className="pj-btn pj-falta-clonar" disabled={trabajando} onClick={() => void clonar([p])} aria-label={`Clonar ${p.nombre}`}>
                {e?.fase === 'clonando' ? <span className="spinner" /> : <IconoNube />} {e?.fase === 'clonando' ? 'Clonando…' : e?.fase === 'error' ? 'Reintentar' : 'Clonar'}
              </button>
            )}
            <button className="pj-btn" disabled={trabajando} onClick={() => void gestor.enlazar(p)} title="Ya lo tienes en este equipo: elige su carpeta y se enlaza, sin clonar" aria-label={`Enlazar la carpeta de ${p.nombre}`}>
              {ocupado && e?.fase !== 'clonando' ? <span className="spinner" /> : <IconoCarpeta />} Enlazar carpeta
            </button>
          </div>
        )}
        {e?.fase === 'error' && (
          <p className="cfg-error" role="alert">
            {e.mensaje}
          </p>
        )}
      </article>
    )
  }

  return (
    <section className="pj-sin-enlazar" ref={raiz} aria-labelledby="pj-sin-enlazar-tit">
      <header className="pj-se-cab">
        <div>
          <h3 id="pj-sin-enlazar-tit">
            Sin enlazar en este equipo <span className="pj-cuenta">{pendientes.length}</span>
          </h3>
          <p>
            {pendientes.length === 0
              ? 'Todos los proyectos de tu cuenta tienen su carpeta en este equipo.'
              : 'Están en tu cuenta, pero no tienen carpeta aquí. Clónalos o enlaza la carpeta que ya tengas: conservan su grupo, tablero y conversaciones.'}
          </p>
        </div>
        {clonables.length > 1 && (
          <button className="pj-btn pj-primario" disabled={trabajando} onClick={() => void clonar(clonables)}>
            <IconoNube /> Clonar los {clonables.length}
          </button>
        )}
      </header>

      <label className="pj-se-ajuste">
        <span className="interruptor">
          <input type="checkbox" checked={verEnBarra} onChange={(e) => onVerEnBarra(e.target.checked)} />
          <span />
        </span>
        <span>
          <strong>Mostrar también en la barra lateral</strong>
          <small>Apagado, la barra solo enseña los proyectos con carpeta en este equipo y los grupos que tengan alguno.</small>
        </span>
      </label>

      {hechos.length > 0 && (
        <div className="pj-se-hechos" role="status">
          <ul>
            {hechos.map((h) => (
              <li key={h.id}>
                <IconoCheck /> {h.texto}
              </li>
            ))}
          </ul>
          <button className="pj-icon-btn" onClick={olvidarHechos} title="Cerrar" aria-label="Cerrar el aviso">
            <IconoCerrar />
          </button>
        </div>
      )}

      {clonables.length > 0 && (
        <div className="pj-se-destino">
          <label className="pj-se-carpeta">
            <span>Clonar en</span>
            <input className="pj-input" value={carpeta} onChange={(e) => setCarpeta(e.target.value)} placeholder="~/dev" spellCheck={false} disabled={trabajando} title="Cada proyecto se clona en una subcarpeta con el nombre de su repositorio" />
          </label>
          <button className="pj-btn" onClick={() => void elegirCarpeta()} disabled={trabajando}>
            <IconoCarpeta /> Examinar
          </button>
          <label className="pj-mover" title="Protocolo para clonar">
            <select
              value={protocolo}
              aria-label="Protocolo para clonar"
              disabled={trabajando}
              onChange={(e) => {
                const nuevo = e.target.value as 'https' | 'ssh'
                setProtocolo(nuevo)
                guardarPreferencias({ protocolo: nuevo })
              }}
            >
              <option value="https">HTTPS (cuenta de GitHub)</option>
              <option value="ssh">SSH (tu clave)</option>
            </select>
            <IconoChevron />
          </label>
        </div>
      )}

      {bloques.map((b) => (
        <div className="pj-se-grupo" key={b.id}>
          <h4>{b.nombre}</h4>
          <div className="pj-rejilla">{b.lista.map(tarjeta)}</div>
        </div>
      ))}
    </section>
  )
}
