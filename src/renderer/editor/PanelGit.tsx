import { useCallback, useEffect, useState } from 'react'
import type { ArchivoCambio, EstadoGit } from '@shared/versiones'
import { git } from '../versiones/useGit'
import { revisarSecretosAntesDeCommit } from '../versiones/secretos'
import { insigniaDe } from './lenguajes'
import { prefijoProyecto, rutaEnProyecto } from './vscode'

interface Props {
  proyectoId: string
  /** Cambia cuando el editor guarda o el disco cambia: se vuelve a leer el estado. */
  version: number
  onDiff: (ruta: string) => void
  onAbrir: (ruta: string) => void
  onCambio: () => void
}

const limpiar = (m: string): string => m.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
const COLOR: Record<string, string> = { M: '#fbbf24', A: '#34d399', D: '#f87171', R: '#67e8f9', C: '#67e8f9', U: '#34d399', '!': '#ef4444' }

const letraDe = (a: ArchivoCambio, preparado: boolean): string => (a.conflicto ? '!' : a.sinSeguimiento ? 'U' : (preparado ? a.indice : a.trabajo) === 'T' ? 'M' : preparado ? a.indice : a.trabajo)

/** Vista «Control de código» (como el SCM de VS Code): cambios preparados y sin preparar, diff con HEAD y commit. */
export function PanelGit({ proyectoId, version, onDiff, onAbrir, onCambio }: Props) {
  const [estado, setEstado] = useState<EstadoGit | null>(null)
  const [error, setError] = useState('')
  const [mensaje, setMensaje] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [aviso, setAviso] = useState('')
  // Dónde está el proyecto dentro del repositorio (un proyecto puede ser una subcarpeta): las rutas de git van desde la raíz
  // del repositorio y abrir o comparar necesita la ruta del proyecto. `undefined` mientras se averigua.
  const [prefijo, setPrefijo] = useState<string | null | undefined>(undefined)

  const leer = useCallback(() => {
    git('estado', { proyectoId })
      .then((e) => (setEstado(e), setError('')))
      .catch((e: Error) => setError(limpiar(e.message)))
  }, [proyectoId])
  useEffect(() => {
    const t = window.setTimeout(leer, 250)
    return () => window.clearTimeout(t)
  }, [leer, version])
  const raizRepo = estado?.raiz
  useEffect(() => {
    if (!raizRepo) return
    let vigente = true
    void window.api.archivos.rutaAbsoluta(proyectoId, '').then(
      (abs) => vigente && setPrefijo(prefijoProyecto(raizRepo, abs)),
      () => vigente && setPrefijo(null)
    )
    return () => {
      vigente = false
    }
  }, [proyectoId, raizRepo])

  const correr = async <T,>(f: () => Promise<T>): Promise<T | undefined> => {
    setOcupado(true)
    setAviso('')
    try {
      return await f()
    } catch (e) {
      setAviso(limpiar((e as Error).message))
      return undefined
    } finally {
      setOcupado(false)
    }
  }
  const preparar = (rutas: string[], si: boolean): void =>
    void correr(() => git(si ? 'preparar' : 'despreparar', { proyectoId, rutas })).then((e) => e && (setEstado(e), onCambio()))

  const confirmar = async (): Promise<void> => {
    if (!estado) return
    // Como VS Code: sin nada preparado, se confirman todos los cambios.
    const preparados = estado.archivos.filter((a) => a.indice !== '.' && !a.sinSeguimiento)
    if (!preparados.length) {
      const e = await correr(() => git('preparar', { proyectoId }))
      if (!e) return
    }
    const extra = await revisarSecretosAntesDeCommit(proyectoId)
    if (!extra) return
    const r = await correr(() => git('commit', { proyectoId, mensaje, ...extra }))
    if (!r) return
    setEstado(r.estado)
    setMensaje('')
    setAviso(`Commit creado: ${r.hash}`)
    onCambio()
  }

  if (error) return <div className="ed-git"><div className="ed-git-vacio">{error}</div></div>
  if (!estado) return <div className="ed-git"><div className="ed-git-vacio">Leyendo cambios…</div></div>
  if (!estado.repo) return <div className="ed-git"><div className="ed-git-vacio">Esta carpeta no es un repositorio git. Inicialízalo desde la sección «Versiones».</div></div>

  const preparados = estado.archivos.filter((a) => a.indice !== '.' && !a.sinSeguimiento && !a.conflicto)
  const conflictos = estado.archivos.filter((a) => a.conflicto)
  const cambios = estado.archivos.filter((a) => !a.conflicto && (a.trabajo !== '.' || a.sinSeguimiento))

  const Fila = ({ a, preparado }: { a: ArchivoCambio; preparado: boolean }) => {
    const nombre = a.ruta.split('/').pop() ?? a.ruta
    const dir = a.ruta.slice(0, Math.max(0, a.ruta.length - nombre.length - 1))
    const letra = letraDe(a, preparado)
    const ins = insigniaDe(nombre)
    const propia = estado.raiz ? (prefijo == null ? null : rutaEnProyecto(a.ruta, prefijo)) : a.ruta
    return (
      <li className="ed-fila ed-git-fila" title={propia === null && prefijo !== undefined ? `${a.ruta} (fuera de este proyecto)` : a.ruta} onClick={() => propia !== null && onDiff(propia)}>
        <span className="ed-ico ed-ins" style={{ color: ins.color }}>{ins.txt}</span>
        <span className="ed-nombre" style={{ color: COLOR[letra] }}>{nombre} <small>{dir}</small></span>
        <span className="ed-git-acciones">
          <button className="icono" title={propia === null ? 'Está fuera de este proyecto' : 'Abrir el archivo'} disabled={propia === null} onClick={(e) => (e.stopPropagation(), propia !== null && onAbrir(propia))}>↗</button>
          {!a.conflicto && (
            <button className="icono" title={preparado ? 'Quitar de lo preparado' : 'Preparar (git add)'} disabled={ocupado} onClick={(e) => (e.stopPropagation(), preparar([a.ruta], !preparado))}>
              {preparado ? '−' : '+'}
            </button>
          )}
        </span>
        <span className="ed-marca" style={{ color: COLOR[letra] }}>{letra}</span>
      </li>
    )
  }

  return (
    <div className="ed-git">
      <div className="ed-git-commit">
        <textarea
          value={mensaje}
          rows={2}
          placeholder={`Mensaje (Ctrl+Enter para confirmar en «${estado.rama ?? estado.desacoplado ?? 'HEAD'}»)`}
          aria-label="Mensaje del commit"
          onChange={(e) => setMensaje(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) (e.preventDefault(), mensaje.trim() && void confirmar())
          }}
        />
        <button className="primario" disabled={ocupado || !mensaje.trim() || conflictos.length > 0 || estado.archivos.length === 0} onClick={() => void confirmar()}>
          ✓ Confirmar{preparados.length ? '' : ' todo'}
        </button>
        {aviso && <div className="ed-git-aviso">{aviso}</div>}
      </div>
      <div className="ed-git-listas">
        {conflictos.length > 0 && (
          <section>
            <h4>Conflictos <span>{conflictos.length}</span></h4>
            <ul>{conflictos.map((a) => <Fila key={a.ruta} a={a} preparado={false} />)}</ul>
          </section>
        )}
        {preparados.length > 0 && (
          <section>
            <h4>
              Cambios preparados <span>{preparados.length}</span>
              <button className="icono" title="Quitar todo de lo preparado" disabled={ocupado} onClick={() => preparar(preparados.map((a) => a.ruta), false)}>−</button>
            </h4>
            <ul>{preparados.map((a) => <Fila key={a.ruta} a={a} preparado />)}</ul>
          </section>
        )}
        <section>
          <h4>
            Cambios <span>{cambios.length}</span>
            {cambios.length > 0 && <button className="icono" title="Preparar todo" disabled={ocupado} onClick={() => preparar(cambios.map((a) => a.ruta), true)}>+</button>}
          </h4>
          {cambios.length === 0 ? <div className="ed-git-vacio">Sin cambios en el árbol de trabajo.</div> : <ul>{cambios.map((a) => <Fila key={a.ruta} a={a} preparado={false} />)}</ul>}
        </section>
      </div>
    </div>
  )
}
