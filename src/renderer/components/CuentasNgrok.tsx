import { useCallback, useEffect, useState } from 'react'
import { validarCuenta, type CuentaNgrok } from '@shared/ngrok'
import { confirmar } from '../confirmar'
import { IconoGlobo } from './Iconos'

const mensajeDe = (e: unknown): string => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '').replace(/^ngrok: /, '')

interface Formulario {
  id: string
  nombre: string
  token: string
}

const VACIO: Formulario = { id: '', nombre: '', token: '' }

/**
 * Ajustes → ngrok: cuentas con las que se publican los servicios en internet. Cada servicio elige la suya en su ventana de comandos
 * de arranque. El token nunca vuelve a la interfaz: se escribe aquí, main lo cifra y solo se ve su final.
 */
export function CuentasNgrok() {
  const [cuentas, setCuentas] = useState<CuentaNgrok[] | null>(null)
  const [f, setF] = useState<Formulario>(VACIO)
  const [error, setError] = useState('')
  const [aviso, setAviso] = useState('')
  const [ocupado, setOcupado] = useState('')

  const cargar = useCallback(async () => {
    try {
      setCuentas(await window.api.ngrok.operar('cuentas', {}))
    } catch (e) {
      setError(mensajeDe(e))
    }
  }, [])

  useEffect(() => {
    void cargar()
    // Las cuentas también llegan de otros equipos por la bóveda.
    window.addEventListener('focus', cargar)
    return () => window.removeEventListener('focus', cargar)
  }, [cargar])

  const editando = cuentas?.find((c) => c.id === f.id)
  const previa = f.nombre.trim() || f.token.trim() ? validarCuenta(f, cuentas ?? [], f.id, !editando) : null

  const guardar = async (): Promise<void> => {
    setError('')
    setAviso('')
    setOcupado('guardar')
    try {
      const r = await window.api.ngrok.operar('guardarCuenta', { ...(f.id ? { id: f.id } : {}), nombre: f.nombre, ...(f.token.trim() ? { token: f.token.trim() } : {}) })
      if (!r.ok) return setError(r.mensaje)
      setCuentas(r.valor)
      setAviso(editando ? `Cuenta «${f.nombre.trim()}» actualizada.` : `Cuenta «${f.nombre.trim()}» añadida: elígela en los comandos de arranque del servicio que quieras publicar.`)
      setF(VACIO)
    } catch (e) {
      setError(mensajeDe(e))
    } finally {
      setOcupado('')
    }
  }

  const probar = async (c: CuentaNgrok): Promise<void> => {
    setError('')
    setAviso('')
    setOcupado(`probar:${c.id}`)
    try {
      const r = await window.api.ngrok.operar('probarCuenta', { id: c.id })
      if (r.ok) setAviso(`«${c.nombre}»: ngrok aceptó el authtoken.`)
      else setError(`«${c.nombre}»: ${r.mensaje}`)
    } catch (e) {
      setError(mensajeDe(e))
    } finally {
      setOcupado('')
    }
  }

  const quitar = async (c: CuentaNgrok): Promise<void> => {
    const ok = await confirmar({
      titulo: `¿Quitar la cuenta «${c.nombre}»?`,
      texto: 'Se cierran los túneles que la usan y los servicios vinculados dejan de publicarse en este equipo. En tus otros equipos sigue (está en la bóveda cifrada).',
      etiqueta: 'Quitar',
      tono: 'peligro'
    })
    if (!ok) return
    setError('')
    setAviso('')
    try {
      setCuentas(await window.api.ngrok.operar('eliminarCuenta', { id: c.id }))
      if (f.id === c.id) setF(VACIO)
    } catch (e) {
      setError(mensajeDe(e))
    }
  }

  if (!cuentas) return <div className="config ae">{error ? <p className="vc-nota error">{error}</p> : <span className="spinner" />}</div>

  return (
    <div className="config ae ngrok-cuentas" data-testid="cuentas-ngrok">
      <div className="gc-cab">
        <span className="ae-icono"><IconoGlobo /></span>
        <div className="gc-cab-datos">
          <h2>ngrok</h2>
          <p className="vc-nota">
            Cuentas para publicar tus servicios en internet con una URL https de ngrok. Cada servicio (comando de arranque con puerto) elige su cuenta y si se expone, en su ventana de
            comandos de arranque (el ⚡ del proyecto); con «Exponer con ngrok» activo, el túnel se abre cuando el servicio queda en marcha y se cierra cuando se detiene.
          </p>
        </div>
      </div>

      {error && <p className="vc-nota error" role="alert">{error}</p>}
      {aviso && <p className="vc-nota ok" role="status">{aviso}</p>}

      <div className="gc-rejilla">
        <section className="cfg-grupo gc-tarjeta">
          <div className="cfg-grupo-cab">
            <h3>Cuentas <small>{cuentas.length}</small></h3>
          </div>
          <div className="gc-cuerpo">
            {cuentas.length === 0 ? (
              <p className="vc-nota">Aún no hay ninguna. Añade una con su authtoken.</p>
            ) : (
              <ul className="ae-lista" data-testid="ngrok-lista">
                {cuentas.map((c) => (
                  <li key={c.id}>
                    <span className="ngrok-cuenta">
                      <strong>{c.nombre}</strong> <span className="mono vc-nota">…{c.pista}</span>
                      {!c.persistente && <span className="chip" title="Sin llavero seguro en este equipo: no se guarda en el disco ni se sincroniza">solo hasta cerrar la app</span>}
                    </span>
                    <button disabled={!!ocupado} onClick={() => void probar(c)} title="Abrir y cerrar una sesión de ngrok con esta cuenta">{ocupado === `probar:${c.id}` ? 'Probando…' : 'Probar'}</button>
                    <button disabled={!!ocupado} onClick={() => { setF({ id: c.id, nombre: c.nombre, token: '' }); setError(''); setAviso('') }}>Editar</button>
                    <button className="peligro" disabled={!!ocupado} onClick={() => void quitar(c)}>Quitar</button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        <section className="cfg-grupo gc-tarjeta">
          <div className="cfg-grupo-cab">
            <h3>{editando ? `Editar «${editando.nombre}»` : 'Añadir cuenta'}</h3>
            {editando && <button onClick={() => setF(VACIO)}>Cancelar</button>}
          </div>
          <div className="gc-cuerpo mem-form">
            <input placeholder="Nombre (p. ej. Personal, API del cliente…)" value={f.nombre} onChange={(e) => setF({ ...f, nombre: e.target.value })} aria-label="Nombre de la cuenta" />
            <input
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder={editando ? 'Authtoken nuevo (vacío = conservar el guardado)' : 'Authtoken'}
              value={f.token}
              onChange={(e) => setF({ ...f, token: e.target.value })}
              aria-label="Authtoken de ngrok"
            />
            {previa && !previa.ok && (f.nombre.trim() || f.token.trim()) && <p className="vc-nota error">{previa.mensaje}</p>}
            <div className="cfg-acciones">
              <button className="primario" disabled={!!ocupado || !previa || !previa.ok} onClick={() => void guardar()}>{editando ? 'Guardar' : 'Añadir'}</button>
            </div>
            <p className="vc-nota">
              El authtoken está en <a href="https://dashboard.ngrok.com/get-started/your-authtoken" target="_blank" rel="noreferrer">dashboard.ngrok.com → Your Authtoken</a>. Se guarda cifrado con el llavero
              del sistema y viaja a tus otros equipos por la bóveda cifrada de la cuenta.
            </p>
            <p className="vc-nota">
              El plan gratis de ngrok admite una sola sesión a la vez por cuenta: Odesk abre una sesión por cuenta y los servicios que comparten cuenta comparten esa sesión. Si la misma cuenta
              está abierta en otro equipo o en el programa ngrok, aquí fallará: usa una cuenta por servicio o por equipo. Tu dominio fijo gratuito (<span className="mono">xxx.ngrok-free.app</span>) se
              pone en el servicio.
            </p>
            <p className="vc-nota">
              Si el servidor rechaza la URL pública (Vite: «Blocked request. This host is not allowed»), añade el dominio de ngrok a <span className="mono">server.allowedHosts</span> de su configuración.
            </p>
          </div>
        </section>
      </div>
    </div>
  )
}
