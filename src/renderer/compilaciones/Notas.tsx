import { useState } from 'react'
import { IDIOMA_NOTAS, MAX_NOTAS, notasPlayStore, type Compilacion } from '@shared/compilaciones'
import { IconoChispa, IconoCopiar } from '../components/Iconos'
import { IconoRepetir } from './Iconos'

interface Props {
  c: Compilacion
  avisar(texto: string): void
}

const limpiar = (m: string): string => m.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

/**
 * Notas de la versión de una compilación que terminó bien: qué cambió desde la anterior de la app, en un texto corto listo para pegar en
 * «Notas de la versión» de Play Console (`<es-419>…</es-419>`). Se redactan solas al terminar; aquí se copian, se piden o se rehacen.
 */
export function Notas({ c, avisar }: Props) {
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState('')
  const n = c.notas
  const android = c.config.plataforma === 'android'

  const pedir = async (regenerar: boolean): Promise<void> => {
    setOcupado(true)
    setError('')
    try {
      await window.api.compilaciones.operar('notas', { id: c.id, regenerar })
    } catch (err) {
      setError(limpiar((err as Error).message))
    } finally {
      setOcupado(false)
    }
  }

  const copiar = (texto: string): void => void navigator.clipboard.writeText(texto).then(() => avisar('Notas copiadas'))

  if (!n)
    return (
      <div className="cmp-notas vacia">
        <button onClick={() => void pedir(false)} disabled={ocupado} title="Resume los commits desde la compilación anterior de esta app en un texto corto para la tienda">
          <IconoChispa /> {ocupado ? 'Redactando las notas…' : 'Notas de la versión'}
        </button>
        {error && (
          <span className="cmp-nota aviso" role="alert">
            {error}
          </span>
        )}
      </div>
    )

  const paraCopiar = android ? notasPlayStore(n.texto) : n.texto
  return (
    <section className="cmp-notas" aria-label="Notas de la versión">
      <header>
        <div>
          <strong>Notas de la versión</strong>
          <span>
            {n.total} {n.total === 1 ? 'commit' : 'commits'} desde {n.base.version ? `v${n.base.version} · ` : ''}
            {n.base.commit} · {n.origen === 'ia' ? 'redactadas por IA' : 'títulos de los commits'} ·{' '}
            <span className={n.texto.length > MAX_NOTAS ? 'cmp-notas-cuenta pasada' : 'cmp-notas-cuenta'} title="Play Console admite 500 caracteres por idioma">
              {n.texto.length} / {MAX_NOTAS}
            </span>
            {c.git?.sucio ? ' · se compiló con cambios sin commit, que no salen aquí' : ''}
          </span>
        </div>
        <span className="ag-espacio" />
        <button onClick={() => void pedir(true)} disabled={ocupado} title="Volver a redactarlas con el modelo">
          <IconoRepetir /> {ocupado ? 'Redactando…' : 'Regenerar'}
        </button>
        {android && (
          <button onClick={() => copiar(n.texto)} title="Solo el texto, sin la etiqueta del idioma">
            <IconoCopiar /> Solo texto
          </button>
        )}
        <button className="primario" onClick={() => copiar(paraCopiar)} title={android ? `Con la etiqueta <${IDIOMA_NOTAS}> que pide Play Console` : 'Copiar el texto'}>
          <IconoCopiar /> Copiar
        </button>
      </header>
      <pre className="cmp-notas-texto">{paraCopiar}</pre>
      {error && (
        <span className="cmp-nota aviso" role="alert">
          {error}
        </span>
      )}
      <details>
        <summary>Commits ({n.commits.length < n.total ? `${n.commits.length} de ${n.total}` : n.total})</summary>
        <ul>
          {n.commits.map((t, i) => (
            <li key={i}>{t}</li>
          ))}
        </ul>
      </details>
    </section>
  )
}
