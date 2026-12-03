import { useCallback, useEffect, useState } from 'react'
import type { Comprobacion } from '@shared/compilaciones'
import type { Proyecto } from '@shared/modelos'
import { EVENTO_EJECUTAR_EN_TERMINAL, type DetalleEjecutarEnTerminal } from '../components/Markdown'
import { Esqueletos } from '../components/Cargando'
import { IconoCopiar, IconoReiniciar, IconoTerminal } from '../components/Iconos'

const GRUPOS: Record<Comprobacion['grupo'], string> = { herramientas: 'Herramientas', eas: 'EAS', android: 'Android', ios: 'iOS (macOS)', recursos: 'Recursos' }
const ICONO = { ok: '✓', aviso: '!', error: '✕', omitida: '–' } as const

/**
 * Diagnóstico del entorno: Node, gestor de paquetes, eas-cli (frente a cli.version de eas.json) y su sesión, Java, Android SDK,
 * build-tools, NDK, CMake, adb y licencias; en macOS Xcode, CocoaPods, fastlane y simuladores; y RAM, swap, disco, /tmp e inotify.
 * Cada fallo trae la instrucción exacta para este sistema, con «Copiar comando» y «Abrir en terminal» (nunca se ejecuta solo).
 */
export function Diagnostico({ proyectos }: { proyectos: Proyecto[] }) {
  const [proyectoId, setProyectoId] = useState(() => localStorage.getItem('compilaciones:proyecto') ?? proyectos[0]?.id ?? '')
  const [lista, setLista] = useState<Comprobacion[] | null>(null)
  const [error, setError] = useState('')
  const [copiado, setCopiado] = useState('')

  const comprobar = useCallback(async (): Promise<void> => {
    setLista(null)
    setError('')
    try {
      setLista(await window.api.compilaciones.operar('diagnostico', proyectoId ? { proyectoId } : {}))
    } catch (err) {
      setError((err as Error).message)
    }
  }, [proyectoId])

  useEffect(() => {
    void comprobar()
  }, [comprobar])

  const enTerminal = (comando: string): void => {
    const p = proyectoId || proyectos[0]?.id
    if (p) window.dispatchEvent(new CustomEvent<DetalleEjecutarEnTerminal>(EVENTO_EJECUTAR_EN_TERMINAL, { detail: { proyectoId: p, comando, soloEscribir: true } }))
  }

  const problemas = lista?.filter((c) => c.estado === 'error').length ?? 0
  const avisos = lista?.filter((c) => c.estado === 'aviso').length ?? 0

  return (
    <div className="cmp-diag">
      <header className="cmp-diag-cab">
        {proyectos.length > 0 && (
          <select className="cmp-select chico" value={proyectoId} onChange={(e) => setProyectoId(e.target.value)} aria-label="Proyecto a comprobar">
            {proyectos.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nombre}
              </option>
            ))}
          </select>
        )}
        {lista && (
          <span className={`cmp-estado ${problemas ? 'error' : avisos ? 'cola' : 'ok'}`}>
            {problemas ? `${problemas} problema${problemas > 1 ? 's' : ''}` : avisos ? `${avisos} aviso${avisos > 1 ? 's' : ''}` : 'Todo listo'}
          </span>
        )}
        <span className="ag-espacio" />
        <button onClick={() => void comprobar()} disabled={!lista && !error}>
          <IconoReiniciar /> Volver a comprobar
        </button>
      </header>
      {error && <div className="vc-banner error">{error}</div>}
      {!lista && !error && <Esqueletos forma="filas" cuantos={8} texto="Comprobando herramientas (eas whoami puede tardar unos segundos)…" />}
      {lista &&
        (Object.keys(GRUPOS) as Comprobacion['grupo'][])
          .filter((g) => lista.some((c) => c.grupo === g))
          .map((g) => (
            <section key={g} className="cmp-almacen-grupo" aria-label={GRUPOS[g]}>
              <h4>{GRUPOS[g]}</h4>
              <ul className="cmp-diag-lista">
                {lista
                  .filter((c) => c.grupo === g)
                  .map((c) => (
                    <li key={c.id} className={c.estado}>
                      <span className={`cmp-diag-icono ${c.estado}`} aria-label={c.estado}>
                        {ICONO[c.estado]}
                      </span>
                      <div className="cmp-diag-texto">
                        <strong>{c.nombre}</strong>
                        <span>{c.detalle}</span>
                        {c.estado !== 'ok' && c.solucion && <span className="cmp-diag-solucion">{c.solucion}</span>}
                        {c.estado !== 'ok' && c.comando && (
                          <div className="cmp-fila-botones">
                            <code className="cmp-comando">{c.comando}</code>
                            <button onClick={() => void navigator.clipboard.writeText(c.comando!).then(() => (setCopiado(c.id), setTimeout(() => setCopiado(''), 1500)))}>
                              <IconoCopiar /> {copiado === c.id ? 'Copiado' : 'Copiar comando'}
                            </button>
                            <button onClick={() => enTerminal(c.comando!)} disabled={!proyectos.length} title="Se escribe en una terminal de Odesk del proyecto: tú decides cuándo pulsar Intro (si lleva sudo, te pedirá la contraseña ahí)">
                              <IconoTerminal /> Abrir en terminal
                            </button>
                          </div>
                        )}
                      </div>
                    </li>
                  ))}
              </ul>
            </section>
          ))}
    </div>
  )
}
