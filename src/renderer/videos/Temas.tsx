import { useEffect, useState } from 'react'
import { nuevoId, type Tema } from '@shared/videos'
import { confirmar } from '../confirmar'
import { mensajeError } from './almacen'

const COLORES: { clave: keyof Tema['colores']; nombre: string }[] = [
  { clave: 'fondo1', nombre: 'Fondo (arriba)' },
  { clave: 'fondo2', nombre: 'Fondo (abajo)' },
  { clave: 'acento', nombre: 'Acento (pasos y anillo de los toques)' },
  { clave: 'texto', nombre: 'Texto' },
  { clave: 'textoSuave', nombre: 'Texto secundario' },
  { clave: 'subtituloFondo', nombre: 'Fondo del subtítulo' },
  { clave: 'marco', nombre: 'Marco (celular, ventana)' }
]
const esHex = (c: string): boolean => /^#[0-9a-f]{6}$/i.test(c)

/** Temas del video: los tres incluidos (no se editan) y los propios (colores, tipografía y logo). */
export function Temas() {
  const [temas, setTemas] = useState<Tema[] | null>(null)
  const [editando, setEditando] = useState<Tema | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    window.api.videos
      .operar('temas', {})
      .then(setTemas)
      .catch((err) => setError(mensajeError(err)))
  }, [])

  const guardar = async (t: Tema): Promise<void> => {
    try {
      setTemas(await window.api.videos.operar('guardarTema', { tema: t }))
      setEditando(null)
      setError(null)
    } catch (err) {
      setError(mensajeError(err))
    }
  }
  const eliminar = async (t: Tema): Promise<void> => {
    if (!(await confirmar({ titulo: `Borrar el tema «${t.nombre}»`, texto: 'Los videos que lo usen pasan al tema oscuro al montar.', etiqueta: 'Borrar', tono: 'peligro' }))) return
    try {
      setTemas(await window.api.videos.operar('eliminarTema', { id: t.id }))
    } catch (err) {
      setError(mensajeError(err))
    }
  }

  if (!temas) return error ? <p className="vd-error-linea">{error}</p> : <p className="vd-vacio">Cargando…</p>
  return (
    <div className="vd-temas">
      {error && <p className="vd-error-linea" role="alert">{error}</p>}
      <ul className="vd-temas-lista">
        {temas.map((t) => (
          <li key={t.id} className="vd-tema">
            <MuestraTema tema={t} />
            <div className="vd-linea">
              <strong>{t.nombre}</strong>
              {t.incluido && <span className="ayuda">incluido</span>}
              <span className="vd-espacio" />
              <button onClick={() => setEditando({ ...t, id: `tema-${nuevoId().slice(0, 6)}`, nombre: `${t.nombre} (copia)`, colores: { ...t.colores }, tipografia: { ...t.tipografia }, incluido: false })}>Duplicar</button>
              {!t.incluido && (
                <>
                  <button onClick={() => setEditando({ ...t, colores: { ...t.colores }, tipografia: { ...t.tipografia } })}>Editar</button>
                  <button className="peligro" onClick={() => void eliminar(t)}>
                    Borrar
                  </button>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
      {editando && <EditorTema tema={editando} onCancelar={() => setEditando(null)} onGuardar={(t) => void guardar(t)} />}
    </div>
  )
}

function MuestraTema({ tema: t }: { tema: Tema }) {
  return (
    <div className="vd-muestra" style={{ background: `linear-gradient(160deg, ${t.colores.fondo1}, ${t.colores.fondo2})`, color: t.colores.texto, fontFamily: `${t.tipografia.familia}, system-ui, sans-serif` }} aria-hidden="true">
      <span className="vd-muestra-paso" style={{ background: t.colores.acento }}>
        1
      </span>
      <span className="vd-muestra-titulo" style={{ fontWeight: t.tipografia.pesoTitulo }}>
        Paso de ejemplo
      </span>
      <span className="vd-muestra-pantalla" style={{ borderColor: t.colores.marco }}>
        <span className="vd-muestra-anillo" style={{ borderColor: t.colores.acento }} />
      </span>
      <span className="vd-muestra-sub" style={{ background: t.colores.subtituloFondo, color: '#fff' }}>
        Toca «Nueva factura»
      </span>
    </div>
  )
}

function EditorTema({ tema, onCancelar, onGuardar }: { tema: Tema; onCancelar(): void; onGuardar(t: Tema): void }) {
  const [t, setT] = useState(tema)
  const color = (clave: keyof Tema['colores'], valor: string): void => setT((x) => ({ ...x, colores: { ...x.colores, [clave]: valor } }))
  const elegirLogo = async (): Promise<void> => {
    const { ruta } = await window.api.videos.operar('elegirLogo', {})
    if (ruta) setT((x) => ({ ...x, logo: ruta }))
  }
  return (
    <div className="modal-fondo" onMouseDown={(e) => e.target === e.currentTarget && onCancelar()}>
      <form
        className="modal vd-modal vd-modal-tema"
        role="dialog"
        aria-modal="true"
        aria-label="Editar tema"
        onSubmit={(e) => {
          e.preventDefault()
          onGuardar(t)
        }}
        onKeyDown={(e) => e.key === 'Escape' && onCancelar()}
      >
        <h3>Tema</h3>
        <MuestraTema tema={t} />
        <label>
          Nombre
          <input autoFocus value={t.nombre} maxLength={60} onChange={(e) => setT({ ...t, nombre: e.target.value })} />
        </label>
        <div className="vd-rejilla">
          {COLORES.map((c) => (
            <label key={c.clave} className="vd-color">
              {c.nombre}
              <span className="vd-linea">
                {esHex(t.colores[c.clave]) && <input type="color" value={t.colores[c.clave]} onChange={(e) => color(c.clave, e.target.value)} aria-label={c.nombre} />}
                <input value={t.colores[c.clave]} maxLength={64} onChange={(e) => color(c.clave, e.target.value)} spellCheck={false} />
              </span>
            </label>
          ))}
          <label>
            Tipografía
            <input value={t.tipografia.familia} maxLength={40} onChange={(e) => setT({ ...t, tipografia: { ...t.tipografia, familia: e.target.value } })} />
          </label>
          <label>
            Peso de los títulos
            <select value={t.tipografia.pesoTitulo} onChange={(e) => setT({ ...t, tipografia: { ...t.tipografia, pesoTitulo: Number(e.target.value) } })}>
              {[400, 500, 600, 700, 800, 900].map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="ayuda">Inter va incluida; otra tipografía tiene que estar instalada en este equipo.</p>
        <div className="vd-linea">
          <span className="vd-etiqueta">Logo</span>
          {t.logo ? <code>{t.logo.split(/[\\/]/).pop()}</code> : <span className="ayuda">sin logo</span>}
          <button type="button" onClick={() => void elegirLogo()}>
            Elegir…
          </button>
          {t.logo && (
            <button
              type="button"
              onClick={() => {
                const { logo: _l, ...resto } = t
                setT(resto)
              }}
            >
              Quitar
            </button>
          )}
        </div>
        <div className="modal-acciones">
          <button type="button" onClick={onCancelar}>
            Cancelar
          </button>
          <button type="submit" className="primario" disabled={!t.nombre.trim()}>
            Guardar tema
          </button>
        </div>
      </form>
    </div>
  )
}
