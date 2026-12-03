import { useCallback, useEffect, useState } from 'react'
import { esClaveSecreta, ID_ENTORNO, MASCARA, type AppDetectada, type Entorno, type Variable } from '@shared/compilaciones'
import { motivoVariablesInvalidas } from '@shared/compilaciones-perfiles'
import { confirmar } from '../confirmar'
import { Esqueletos } from '../components/Cargando'
import { IconoAlerta, IconoBasura, IconoCerrar, IconoMas } from '../components/Iconos'

interface Props {
  proyectoId: string
  app: AppDetectada
  entornoInicial: string
  onCerrar(): void
}

interface Fila extends Variable {
  id: number
  visible?: boolean
}

let siguiente = 1

/**
 * Entornos (Local, Producción y los que cree el usuario: staging, QA…) y sus variables. Cada entorno es un nombre + un perfil base de
 * eas.json + las variables de `.env.appbuild.<entorno>` de la app (compatible con el script appbuild), editadas en una tabla.
 */
export function Entornos({ proyectoId, app, entornoInicial, onCerrar }: Props) {
  const [entornos, setEntornos] = useState<Entorno[]>([])
  const [actual, setActual] = useState(entornoInicial)
  const [filas, setFilas] = useState<Fila[] | null>(null)
  const [info, setInfo] = useState<{ archivo: string; existe: boolean; enGitignore: boolean } | null>(null)
  const [cambiado, setCambiado] = useState(false)
  const [error, setError] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [nuevo, setNuevo] = useState<{ id: string; nombre: string; perfilBase: string } | null>(null)

  const base = { proyectoId, app: app.ruta }

  const cargarVariables = useCallback(
    async (entorno: string): Promise<void> => {
      setFilas(null)
      setError('')
      try {
        const r = await window.api.compilaciones.operar('variables', { proyectoId, app: app.ruta, entorno })
        setFilas(r.variables.map((v) => ({ ...v, id: siguiente++ })))
        setInfo({ archivo: r.archivo, existe: r.existe, enGitignore: r.enGitignore })
        setCambiado(false)
      } catch (err) {
        setError((err as Error).message)
        setFilas([])
      }
    },
    [proyectoId, app.ruta]
  )

  useEffect(() => {
    void window.api.compilaciones.operar('entornos', base).then(setEntornos).catch((err: Error) => setError(err.message))
  }, [proyectoId, app.ruta]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    void cargarVariables(actual)
  }, [actual, cargarVariables])

  useEffect(() => {
    const tecla = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') void salir()
    }
    window.addEventListener('keydown', tecla)
    return () => window.removeEventListener('keydown', tecla)
  })

  const salir = async (): Promise<void> => {
    if (cambiado && !(await confirmar({ titulo: 'Descartar cambios', texto: 'Hay variables sin guardar. ¿Salir sin guardarlas?', etiqueta: 'Descartar', tono: 'aviso' }))) return
    onCerrar()
  }

  const cambiarA = async (id: string): Promise<void> => {
    if (id === actual) return
    if (cambiado && !(await confirmar({ titulo: 'Descartar cambios', texto: 'Hay variables sin guardar en este entorno. ¿Cambiar de entorno sin guardarlas?', etiqueta: 'Descartar', tono: 'aviso' }))) return
    setActual(id)
  }

  const editar = (id: number, parche: Partial<Fila>): void => {
    setFilas((f) => f?.map((x) => (x.id === id ? { ...x, ...parche } : x)) ?? null)
    setCambiado(true)
  }

  const guardar = async (): Promise<void> => {
    if (!filas) return
    const variables = filas.filter((f) => f.clave.trim() || f.valor).map((f) => ({ clave: f.clave.trim(), valor: f.valor }))
    const motivo = motivoVariablesInvalidas(variables)
    if (motivo) return setError(motivo)
    setGuardando(true)
    try {
      await window.api.compilaciones.operar('guardarVariables', { ...base, entorno: actual, variables })
      await cargarVariables(actual)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setGuardando(false)
    }
  }

  const crear = async (): Promise<void> => {
    if (!nuevo) return
    const id = nuevo.id.trim().toLowerCase()
    if (!ID_ENTORNO.test(id)) return setError('El id del entorno solo admite minúsculas, números, - y _ (p. ej. staging).')
    try {
      const lista = await window.api.compilaciones.operar('guardarEntorno', { ...base, entorno: { id, nombre: nuevo.nombre.trim() || id, ...(nuevo.perfilBase ? { perfilBase: nuevo.perfilBase } : {}) } })
      setEntornos(lista)
      setNuevo(null)
      setActual(id)
    } catch (err) {
      setError((err as Error).message)
    }
  }

  const cambiarPerfil = async (e: Entorno, perfilBase: string): Promise<void> => {
    try {
      setEntornos(await window.api.compilaciones.operar('guardarEntorno', { ...base, entorno: { id: e.id, nombre: e.nombre, ...(perfilBase ? { perfilBase } : {}) } }))
    } catch (err) {
      setError((err as Error).message)
    }
  }

  const eliminar = async (e: Entorno): Promise<void> => {
    if (!(await confirmar({ titulo: `Quitar el entorno «${e.nombre}»`, texto: `Se quita de la lista de Odesk. El archivo .env.appbuild.${e.id} de la app no se borra.`, etiqueta: 'Quitar' }))) return
    try {
      setEntornos(await window.api.compilaciones.operar('eliminarEntorno', { ...base, id: e.id }))
      if (actual === e.id) setActual('local')
    } catch (err) {
      setError((err as Error).message)
    }
  }

  const ent = entornos.find((e) => e.id === actual)

  return (
    <div className="modal-fondo" onMouseDown={(e) => e.target === e.currentTarget && void salir()}>
      <div className="modal cmp-modal" role="dialog" aria-modal="true" aria-label="Entornos y variables">
        <header className="cmp-modal-cab">
          <h3>Entornos y variables · {app.nombre}</h3>
          <span className="ag-espacio" />
          <button className="icono" onClick={() => void salir()} aria-label="Cerrar">
            <IconoCerrar />
          </button>
        </header>
        <div className="cmp-entornos">
          <nav className="cmp-entornos-lista" aria-label="Entornos">
            {entornos.map((e) => (
              <div key={e.id} className={`cmp-entorno${e.id === actual ? ' on' : ''}`}>
                <button onClick={() => void cambiarA(e.id)} aria-current={e.id === actual}>
                  <strong>{e.nombre}</strong>
                  <span>.env.appbuild.{e.id}</span>
                </button>
                {!e.deSerie && (
                  <button className="icono peligro" onClick={() => void eliminar(e)} aria-label={`Quitar ${e.nombre}`} title="Quitar de la lista">
                    <IconoBasura />
                  </button>
                )}
              </div>
            ))}
            {nuevo ? (
              <div className="cmp-entorno-nuevo">
                <input autoFocus placeholder="id (p. ej. staging)" value={nuevo.id} onChange={(e) => setNuevo({ ...nuevo, id: e.target.value })} aria-label="Id del entorno" />
                <input placeholder="Nombre visible" value={nuevo.nombre} onChange={(e) => setNuevo({ ...nuevo, nombre: e.target.value })} aria-label="Nombre del entorno" />
                <select value={nuevo.perfilBase} onChange={(e) => setNuevo({ ...nuevo, perfilBase: e.target.value })} aria-label="Perfil base">
                  <option value="">Perfil base: automático</option>
                  {app.perfiles.map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </select>
                <div className="cmp-fila-botones">
                  <button onClick={() => setNuevo(null)}>Cancelar</button>
                  <button className="primario" onClick={() => void crear()} disabled={!nuevo.id.trim()}>
                    Crear
                  </button>
                </div>
              </div>
            ) : (
              <button className="cmp-enlace" onClick={() => setNuevo({ id: '', nombre: '', perfilBase: '' })}>
                <IconoMas /> Nuevo entorno
              </button>
            )}
          </nav>

          <section className="cmp-variables" aria-label={`Variables de ${ent?.nombre ?? actual}`}>
            {ent && app.perfiles.length > 0 && (
              <label className="cmp-linea">
                <span>Perfil base de eas.json</span>
                <select className="cmp-select chico" value={ent.perfilBase ?? ''} onChange={(e) => void cambiarPerfil(ent, e.target.value)}>
                  <option value="">Automático ({ent.id === 'prod' ? 'production' : 'preview o production'})</option>
                  {app.perfiles.map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </select>
              </label>
            )}
            {info && (
              <p className="ayuda">
                {info.existe ? 'Archivo' : 'Se creará'}: <code>{info.archivo}</code>. Sobrescriben las variables del perfil base. <code>{'{{LAN_IP}}'}</code> se cambia al compilar por la IP de este PC en la red.
              </p>
            )}
            {info?.existe && !info.enGitignore && (
              <p className="cmp-nota aviso">
                <IconoAlerta /> Este archivo no está en .gitignore: podrías subir sus valores al repositorio. Añade <code>.env*</code> al .gitignore de la app.
              </p>
            )}
            {error && (
              <div className="vc-banner error" role="alert">
                {error}
              </div>
            )}
            {!filas ? (
              <Esqueletos forma="filas" cuantos={4} />
            ) : (
              <table className="cmp-tabla-editar">
                <thead>
                  <tr>
                    <th>Variable</th>
                    <th>Valor</th>
                    <th aria-label="Acciones" />
                  </tr>
                </thead>
                <tbody>
                  {filas.map((f) => {
                    const secreta = esClaveSecreta(f.clave)
                    return (
                      <tr key={f.id}>
                        <td>
                          <input value={f.clave} onChange={(e) => editar(f.id, { clave: e.target.value })} placeholder="EXPO_PUBLIC_API_URL" aria-label="Nombre de la variable" spellCheck={false} />
                        </td>
                        <td>
                          <span className="cmp-valor">
                            <input
                              type={secreta && !f.visible ? 'password' : 'text'}
                              value={f.valor}
                              onChange={(e) => editar(f.id, { valor: e.target.value })}
                              placeholder={secreta ? MASCARA : 'http://{{LAN_IP}}:3000/api'}
                              aria-label={`Valor de ${f.clave || 'la variable'}`}
                              spellCheck={false}
                            />
                            {secreta && (
                              <button className="cmp-enlace" onClick={() => setFilas((x) => x?.map((y) => (y.id === f.id ? { ...y, visible: !y.visible } : y)) ?? null)}>
                                {f.visible ? 'ocultar' : 'ver'}
                              </button>
                            )}
                          </span>
                        </td>
                        <td>
                          <button className="icono peligro" onClick={() => (setFilas((x) => x?.filter((y) => y.id !== f.id) ?? null), setCambiado(true))} aria-label={`Quitar ${f.clave || 'la fila'}`}>
                            <IconoBasura />
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
            <div className="cmp-fila-botones">
              <button onClick={() => (setFilas((f) => [...(f ?? []), { id: siguiente++, clave: '', valor: '' }]), setCambiado(true))} disabled={!filas}>
                <IconoMas /> Variable
              </button>
              <button
                onClick={() => (setFilas((f) => [...(f ?? []), { id: siguiente++, clave: 'EXPO_PUBLIC_API_URL', valor: 'http://{{LAN_IP}}:3000/api' }]), setCambiado(true))}
                disabled={!filas || filas.some((f) => f.clave === 'EXPO_PUBLIC_API_URL')}
                title="Añade la URL del backend con la IP de este PC"
              >
                + URL con {'{{LAN_IP}}'}
              </button>
              <span className="ag-espacio" />
              <button className="primario" onClick={() => void guardar()} disabled={!cambiado || guardando}>
                {guardando ? 'Guardando…' : 'Guardar'}
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}
