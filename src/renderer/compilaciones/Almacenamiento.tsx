import { useCallback, useEffect, useState } from 'react'
import { tamanoTexto, type CategoriaAlmacen, type ElementoLimpieza, type EstadoAlmacenamiento, type IdCategoria, type ResultadoLimpieza } from '@shared/compilaciones'
import { Esqueletos } from '../components/Cargando'
import { IconoAlerta, IconoCerrar, IconoReiniciar } from '../components/Iconos'
import { IconoDisco } from './Iconos'

const GRUPOS: { id: CategoriaAlmacen['grupo']; nombre: string }[] = [
  { id: 'modulo', nombre: 'Del módulo' },
  { id: 'gradle', nombre: 'Gradle' },
  { id: 'javascript', nombre: 'JavaScript' },
  { id: 'android', nombre: 'Android' },
  { id: 'macos', nombre: 'macOS' }
]

interface Previa {
  categorias: IdCategoria[]
  titulo: string
  elementos: ElementoLimpieza[] | null
  modo: 'papelera' | 'borrar'
}

/**
 * Pestaña Almacenamiento: cuánto ocupa cada categoría (artefactos, logs, trabajo, cachés de Gradle, JS, Android y Xcode) y un «Limpiar»
 * por categoría con vista previa de qué se borrará y cuánto ocupa. Nunca toca emuladores, el SDK, keystores, credenciales ni código.
 */
export function Almacenamiento() {
  const [estado, setEstado] = useState<EstadoAlmacenamiento | null>(null)
  const [error, setError] = useState('')
  const [midiendo, setMidiendo] = useState(false)
  const [previa, setPrevia] = useState<Previa | null>(null)
  const [limpiando, setLimpiando] = useState(false)
  const [resultado, setResultado] = useState<ResultadoLimpieza | null>(null)

  const medir = useCallback(async (): Promise<void> => {
    setMidiendo(true)
    setError('')
    try {
      setEstado(await window.api.compilaciones.operar('almacenamiento', {}))
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setMidiendo(false)
    }
  }, [])

  useEffect(() => {
    void medir()
  }, [medir])

  const abrirPrevia = async (categorias: IdCategoria[], titulo: string): Promise<void> => {
    setResultado(null)
    setPrevia({ categorias, titulo, elementos: null, modo: categorias.length === 1 && categorias[0] === 'artefactos' ? 'papelera' : 'borrar' })
    try {
      const elementos = await window.api.compilaciones.operar('previaLimpieza', { categorias })
      setPrevia((p) => (p ? { ...p, elementos } : p))
    } catch (err) {
      setPrevia(null)
      setError((err as Error).message)
    }
  }

  const limpiar = async (): Promise<void> => {
    if (!previa) return
    setLimpiando(true)
    try {
      const r = await window.api.compilaciones.operar('limpiar', { categorias: previa.categorias, modo: previa.modo })
      setResultado(r)
      setPrevia(null)
      await medir()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setLimpiando(false)
    }
  }

  const cats = estado?.categorias ?? []
  const maximo = Math.max(1, ...cats.map((c) => c.bytes))
  const total = cats.reduce((s, c) => s + c.bytes, 0)
  const seguras: IdCategoria[] = ['logs', 'trabajo', 'gradle-daemon', 'gradle-wrapper', 'metro', 'android-build-cache']
  const totalPrevia = previa?.elementos?.reduce((s, e) => s + e.bytes, 0) ?? 0

  return (
    <div className="cmp-almacen">
      <header className="cmp-almacen-cab">
        <div className="cmp-volumenes">
          {estado ? (
            <>
              <div>
                <span>Libre donde se compila</span>
                <strong>{tamanoTexto(estado.libreTrabajo)}</strong>
                <code title={estado.carpetaTrabajo}>{estado.carpetaTrabajo}</code>
              </div>
              <div>
                <span>Libre para artefactos</span>
                <strong>{tamanoTexto(estado.libreArtefactos)}</strong>
                <code title={estado.carpetaArtefactos}>{estado.carpetaArtefactos}</code>
              </div>
              <div>
                <span>Ocupan estas categorías</span>
                <strong>{tamanoTexto(total)}</strong>
                <code>cachés que se regeneran solas</code>
              </div>
            </>
          ) : (
            <Esqueletos forma="tarjetas" cuantos={3} />
          )}
        </div>
        <div className="cmp-fila-botones">
          <button onClick={() => void medir()} disabled={midiendo}>
            {midiendo ? <span className="spinner" /> : <IconoReiniciar />} Volver a medir
          </button>
          <button onClick={() => void abrirPrevia(seguras, 'Limpieza segura (restos, logs viejos y cachés que no se usan)')} disabled={!estado}>
            Limpieza segura…
          </button>
        </div>
      </header>

      {estado?.trabajoEnRam && (
        <p className="cmp-nota aviso">
          <IconoAlerta /> La carpeta de trabajo está en RAM (tmpfs): cámbiala en Ajustes, ahí no se compila.
        </p>
      )}
      {error && (
        <div className="vc-banner error" role="alert">
          {error}
        </div>
      )}
      {resultado && (
        <div className={`vc-banner ${resultado.errores.length ? 'aviso' : 'ok'}`} role="status">
          <div className="cmp-resultado">
            <strong>Liberado: {tamanoTexto(resultado.liberado)} ({resultado.borrados.length} elemento{resultado.borrados.length === 1 ? '' : 's'}).</strong>
            {resultado.errores.map((e, i) => (
              <span key={i}>• {e}</span>
            ))}
          </div>
          <span className="ag-espacio" />
          <button className="icono" onClick={() => setResultado(null)} aria-label="Cerrar aviso">
            <IconoCerrar />
          </button>
        </div>
      )}

      {!estado && !error && <Esqueletos forma="filas" cuantos={8} texto="Midiendo carpetas (puede tardar con cachés grandes)…" />}
      {estado &&
        GRUPOS.filter((g) => cats.some((c) => c.grupo === g.id)).map((g) => (
          <section key={g.id} className="cmp-almacen-grupo" aria-label={g.nombre}>
            <h4>{g.nombre}</h4>
            <ul>
              {cats
                .filter((c) => c.grupo === g.id)
                .map((c) => (
                  <li key={c.id} className="cmp-categoria">
                    <span className="cmp-categoria-icono">
                      <IconoDisco />
                    </span>
                    <div className="cmp-categoria-texto">
                      <div className="cmp-categoria-titulo">
                        <strong>{c.nombre}</strong>
                        <span className="cmp-categoria-tamano">{c.comando && !c.bytes ? '—' : tamanoTexto(c.bytes)}</span>
                      </div>
                      <span className="cmp-medidor">
                        <span className={c.bytes / maximo > 0.5 ? 'error' : ''} style={{ width: `${Math.max(c.bytes ? 1.5 : 0, (c.bytes / maximo) * 100)}%` }} />
                      </span>
                      <span className="ayuda">{c.descripcion}</span>
                    </div>
                    <button onClick={() => void abrirPrevia([c.id], c.nombre)} disabled={!c.disponible || (!c.bytes && !c.comando)}>
                      Limpiar…
                    </button>
                  </li>
                ))}
            </ul>
          </section>
        ))}
      {estado && <p className="ayuda cmp-nunca">Nunca se tocan: emuladores (AVD), el Android SDK, keystores, credenciales ni el código de tus proyectos. Lo borrado queda anotado en ~/.odesk-agent/compilaciones/borrados.log.</p>}

      {previa && (
        <div className="modal-fondo" onMouseDown={(e) => e.target === e.currentTarget && !limpiando && setPrevia(null)}>
          <div className="modal cmp-modal" role="dialog" aria-modal="true" aria-label={`Limpiar: ${previa.titulo}`}>
            <header className="cmp-modal-cab">
              <h3>Limpiar · {previa.titulo}</h3>
              <span className="ag-espacio" />
              <button className="icono" onClick={() => setPrevia(null)} aria-label="Cerrar" disabled={limpiando}>
                <IconoCerrar />
              </button>
            </header>
            <div className="cmp-previa">
              {!previa.elementos ? (
                <Esqueletos forma="filas" cuantos={4} texto="Calculando qué se borrará…" />
              ) : previa.elementos.length === 0 ? (
                <p className="ayuda">No hay nada que limpiar aquí.</p>
              ) : (
                <>
                  <p>
                    Se borrará{previa.elementos.length > 1 ? 'n' : ''} <strong>{previa.elementos.length}</strong> elemento{previa.elementos.length > 1 ? 's' : ''}, en total <strong>{tamanoTexto(totalPrevia)}</strong>:
                  </p>
                  <ul className="cmp-previa-lista">
                    {previa.elementos.map((e) => (
                      <li key={e.ruta}>
                        <code title={e.ruta}>{e.ruta}</code>
                        <span>{e.bytes ? tamanoTexto(e.bytes) : '—'}</span>
                        <small>{e.descripcion}</small>
                      </li>
                    ))}
                  </ul>
                  <div className="segmentado" role="radiogroup" aria-label="Cómo borrar">
                    {(['papelera', 'borrar'] as const).map((m) => (
                      <button key={m} role="radio" aria-checked={previa.modo === m} className={previa.modo === m ? 'on' : ''} onClick={() => setPrevia({ ...previa, modo: m })}>
                        {m === 'papelera' ? 'A la papelera' : 'Borrar definitivamente'}
                      </button>
                    ))}
                  </div>
                  {previa.modo === 'papelera' && <p className="ayuda">En la papelera siguen ocupando sitio hasta que la vacíes.</p>}
                </>
              )}
            </div>
            <footer className="cmp-modal-pie">
              <button onClick={() => setPrevia(null)} disabled={limpiando}>
                Cancelar
              </button>
              <button className="peligro-solido" onClick={() => void limpiar()} disabled={limpiando || !previa.elementos?.length}>
                {limpiando ? 'Limpiando…' : `${previa.modo === 'papelera' ? 'Mover a la papelera' : 'Borrar'} ${tamanoTexto(totalPrevia)}`}
              </button>
            </footer>
          </div>
        </div>
      )}
    </div>
  )
}
