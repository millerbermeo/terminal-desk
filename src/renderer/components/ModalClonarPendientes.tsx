import { useEffect, useState } from 'react'
import type { PendienteClonar } from '@shared/equipos'
import { leerPreferencias } from '../github/preferencias'
import { estaHecho, type GestorPendientes } from '../github/usePendientes'
import { IconoBasura, IconoCarpeta, IconoCerrar } from './Iconos'

interface Props {
  pendientes: PendienteClonar[]
  onCerrar: () => void
  gestor: GestorPendientes
}

/**
 * Proyectos de tu cuenta que están en otras computadoras y aún no aquí: se clonan desde su repositorio y quedan enlazados al mismo
 * proyecto (conservan su tablero, conversaciones y trazas).
 */
export function ModalClonarPendientes({ pendientes, onCerrar, gestor }: Props) {
  const [marcados, setMarcados] = useState<Set<string>>(() => new Set(pendientes.filter((p) => p.repo).map((p) => p.id)))
  const [carpeta, setCarpeta] = useState(() => leerPreferencias().carpeta)
  const [protocolo, setProtocolo] = useState<'https' | 'ssh'>(() => leerPreferencias().protocolo)
  const { estados, trabajando, diagnostico, pedirDiagnostico } = gestor
  const [terminado, setTerminado] = useState(false)

  useEffect(() => pedirDiagnostico(), [pedirDiagnostico])

  useEffect(() => {
    const tecla = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !trabajando) onCerrar()
    }
    window.addEventListener('keydown', tecla)
    return () => window.removeEventListener('keydown', tecla)
  }, [onCerrar, trabajando])

  const alternar = (id: string): void =>
    setMarcados((m) => {
      const n = new Set(m)
      if (!n.delete(id)) n.add(id)
      return n
    })
  const examinar = (): void => void window.api.proyectos.elegirCarpetas().then((r) => r[0] && setCarpeta(r[0]))

  const desmarcar = (id: string): void =>
    setMarcados((m) => {
      const n = new Set(m)
      n.delete(id)
      return n
    })
  const usarCarpeta = async (p: PendienteClonar): Promise<void> => {
    if (await gestor.enlazar(p)) desmarcar(p.id)
  }
  const eliminar = async (p: PendienteClonar): Promise<void> => {
    if (await gestor.eliminar(p)) desmarcar(p.id)
  }
  const clonar = async (): Promise<void> => {
    if (trabajando || marcados.size === 0 || !carpeta.trim()) return
    await gestor.clonar(pendientes.filter((x) => marcados.has(x.id) && !estaHecho(estados[x.id])), carpeta, protocolo)
    setTerminado(true)
  }

  const hayErrores = Object.values(estados).some((e) => e.fase === 'error')

  return (
    <div className="modal-fondo" onMouseDown={(e) => e.target === e.currentTarget && !trabajando && onCerrar()}>
      <form
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label="Clonar proyectos de tu cuenta"
        onSubmit={(e) => {
          e.preventDefault()
          void clonar()
        }}
      >
        <div className="modal-cab">
          <h3>Proyectos de tu cuenta</h3>
          <button type="button" className="icono" onClick={onCerrar} aria-label="Cerrar" disabled={trabajando}>
            <IconoCerrar />
          </button>
        </div>
        <p className="modal-texto">
          Estos proyectos están en tu cuenta (con su grupo) y aún no tienen carpeta aquí. No hace falta volver a agregarlos ni asignarlos a un grupo: clónalos, o, si ya los tienes en este equipo, usa «Ya la tengo aquí» para
          enlazar su carpeta sin clonar. En los dos casos conservan su tablero, conversaciones y trazas.
        </p>

        <ul className="cp-lista" aria-label="Proyectos por clonar">
          {pendientes.map((p) => {
            const e = estados[p.id]
            const d = diagnostico?.[p.id]
            const hecho = estaHecho(e)
            return (
              <li key={p.id} className={`cp-fila${e?.fase === 'ok' ? ' ok' : ''}${e?.fase === 'eliminado' ? ' eliminado' : ''}`}>
                <label className="cp-marca">
                  <input type="checkbox" checked={marcados.has(p.id)} onChange={() => alternar(p.id)} disabled={trabajando || hecho || !p.repo} title={p.repo ? undefined : 'Sin repositorio: solo se puede enlazar su carpeta'} />
                  <span className="cp-nombre">{p.nombre}</span>
                </label>
                <span className="mono cp-repo" title={p.repo}>{p.repo ? p.repo.replace(/^(https?:\/\/|git@)/, '').replace(/\.git$/, '') : 'sin repositorio'}</span>
                {(e?.fase === 'clonando' || e?.fase === 'enlazando' || e?.fase === 'eliminando') && <span className="spinner" aria-label={e.fase === 'clonando' ? 'Clonando' : e.fase === 'enlazando' ? 'Enlazando' : 'Eliminando'} />}
                {e?.fase === 'eliminado' && <span className="chip">eliminado</span>}
                {e?.fase === 'ok' && <span className="chip chip-ok" title={e.ruta}>{e.enlazado ? '✓ enlazado' : '✓ clonado'}</span>}
                {!hecho && (
                  <button type="button" className="cp-usar" onClick={() => void usarCarpeta(p)} disabled={trabajando} title="Ya tienes este proyecto en este equipo: elige su carpeta y se enlaza, sin clonar">
                    <IconoCarpeta /> Ya la tengo aquí
                  </button>
                )}
                {!hecho && (
                  <button type="button" className="icono cp-eliminar" onClick={() => void eliminar(p)} disabled={trabajando} title="Eliminar de tu cuenta (huérfano o duplicado)" aria-label={`Eliminar ${p.nombre} de tu cuenta`}>
                    <IconoBasura />
                  </button>
                )}
                {!hecho && d && (
                  <span className={`cp-pista${!d.equipos.length || d.parecido ? ' sospechoso' : ''}`}>
                    {d.equipos.length ? `En ${d.equipos.map((x) => x.nombre).join(', ')}` : 'Ninguna computadora lo tiene'}
                    {d.parecido ? ` · ¿duplicado de «${d.parecido}»?` : ''}
                  </span>
                )}
                {e?.fase === 'error' && <span className="chip api-estado-servidor" title={e.mensaje}>falló</span>}
                {e?.fase === 'error' && <span className="cp-error">{e.mensaje}</span>}
              </li>
            )
          })}
        </ul>

        <label style={{ maxWidth: 'none' }}>
          Carpeta donde clonar
          <span className="td-fila">
            <input value={carpeta} onChange={(e) => setCarpeta(e.target.value)} placeholder="~/dev" spellCheck={false} disabled={trabajando} />
            <button type="button" onClick={examinar} disabled={trabajando}>
              <IconoCarpeta /> Examinar
            </button>
          </span>
          <span className="ayuda">Cada proyecto se clona en una subcarpeta con el nombre de su repositorio.</span>
        </label>
        <label>
          Protocolo
          <select value={protocolo} onChange={(e) => setProtocolo(e.target.value as 'https' | 'ssh')} disabled={trabajando}>
            <option value="https">HTTPS (usa tu cuenta de GitHub conectada)</option>
            <option value="ssh">SSH (usa tu clave)</option>
          </select>
        </label>

        <div className="cfg-acciones">
          {!terminado || hayErrores ? (
            <button className="primario" type="submit" disabled={trabajando || marcados.size === 0 || !carpeta.trim()}>
              {trabajando ? 'Clonando…' : hayErrores ? 'Reintentar' : `Clonar ${marcados.size} proyecto${marcados.size === 1 ? '' : 's'}`}
            </button>
          ) : null}
          <button type="button" onClick={onCerrar} disabled={trabajando}>
            {terminado ? 'Cerrar' : 'Cancelar'}
          </button>
        </div>
      </form>
    </div>
  )
}
