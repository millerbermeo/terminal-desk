import { useCallback, useEffect, useState } from 'react'
import type { ConfigAcceso, EstadoAcceso, ModoAislamiento, RespaldoAcceso } from '@shared/acceso-equipo'
import { confirmar } from '../confirmar'
import { IconoEscudo } from './Iconos'

const mensajeDe = (e: unknown): string => (e instanceof Error ? e.message : String(e))

const tamano = (b: number): string => (b < 1024 ? `${b} B` : b < 1024 ** 2 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1024 ** 2).toFixed(1)} MB`)

const fecha = (iso: string): string => new Date(iso).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })

const MODOS: { valor: ModoAislamiento; titulo: string; texto: string }[] = [
  { valor: 'autonomo', titulo: 'En modo «Autónomo»', texto: 'Recomendado: cuando nadie aprueba cada comando, los comandos corren aislados.' },
  { valor: 'siempre', titulo: 'Siempre', texto: 'También en «Preguntar» y «Ediciones». Lo más seguro; algún comando que escriba fuera fallará.' },
  { valor: 'apagado', titulo: 'Nunca', texto: 'Los comandos pueden escribir en cualquier sitio que tu usuario pueda.' }
]

/**
 * «Acceso del Asistente»: hasta dónde llega el Asistente fuera de la carpeta del proyecto. Toda la lógica y las comprobaciones viven
 * en main (`main/acceso-equipo.ts`); aquí solo se muestra y se cambia la configuración.
 */
export function AccesoEquipo() {
  const [estado, setEstado] = useState<EstadoAcceso | null>(null)
  const [respaldos, setRespaldos] = useState<RespaldoAcceso[]>([])
  const [error, setError] = useState('')
  const [aviso, setAviso] = useState('')
  const [ocupado, setOcupado] = useState(false)

  const cargar = useCallback(async () => {
    try {
      const [e, r] = await Promise.all([window.api.acceso.operar('estado', {}), window.api.acceso.operar('respaldos', { limite: 100 })])
      setEstado(e)
      setRespaldos(r)
    } catch (err) {
      setError(mensajeDe(err))
    }
  }, [])

  useEffect(() => {
    void cargar()
  }, [cargar])

  const guardar = async (config: ConfigAcceso): Promise<void> => {
    setOcupado(true)
    setError('')
    try {
      setEstado(await window.api.acceso.operar('guardar', { config }))
    } catch (err) {
      setError(mensajeDe(err))
    } finally {
      setOcupado(false)
    }
  }

  const agregarCarpeta = async (): Promise<void> => {
    if (!estado) return
    setError('')
    try {
      const ruta = await window.api.acceso.operar('elegirCarpeta', {})
      if (ruta) await guardar({ ...estado.config, carpetas: [...estado.config.carpetas, ruta] })
    } catch (err) {
      setError(mensajeDe(err))
    }
  }

  const restaurar = async (r: RespaldoAcceso): Promise<void> => {
    const ok = await confirmar({
      titulo: r.nuevo ? 'Quitar el archivo' : 'Restaurar el archivo',
      texto: r.nuevo
        ? `«${r.ruta}» no existía antes de que el Asistente lo creara. Se quitará (lo actual queda respaldado, así que también se puede deshacer).`
        : `«${r.ruta}» volverá a como estaba el ${fecha(r.fecha)}. Lo que tiene ahora queda respaldado, así que también se puede deshacer.`,
      etiqueta: r.nuevo ? 'Quitar' : 'Restaurar',
      tono: r.nuevo ? 'peligro' : undefined
    })
    if (!ok) return
    setError('')
    setAviso('')
    try {
      const res = await window.api.acceso.operar('restaurar', { id: r.id })
      setAviso(res.quitado ? `Quitado: ${res.ruta}` : `Restaurado: ${res.ruta}`)
      await cargar()
    } catch (err) {
      setError(mensajeDe(err))
    }
  }

  if (!estado) return <div className="config ae">{error ? <p className="vc-nota error">{error}</p> : <span className="spinner" />}</div>

  const { config } = estado
  return (
    <div className="config ae" data-testid="acceso-equipo">
      <div className="gc-cab">
        <span className="ae-icono"><IconoEscudo /></span>
        <div className="gc-cab-datos">
          <h2>Acceso del Asistente</h2>
          <p className="vc-nota">
            Hasta dónde llega el Asistente fuera de la carpeta del proyecto. Puede <b>leer</b> en todo el equipo (lo que tenga credenciales pide tu contraseña); para <b>escribir</b>{' '}
            fuera del proyecto solo usa las carpetas que elijas aquí, y antes de cambiar nada guarda una copia.
          </p>
        </div>
      </div>

      {error && <p className="vc-nota error" role="alert">{error}</p>}
      {aviso && <p className="vc-nota ok" role="status">{aviso}</p>}

      <div className="gc-rejilla">
        <section className="cfg-grupo gc-tarjeta">
          <div className="cfg-grupo-cab">
            <h3>Carpetas donde puede escribir</h3>
          </div>
          <div className="gc-cuerpo">
            <p className="vc-nota">
              Además del proyecto (y los de su grupo). Fuera de estas, cada cambio se te pregunta; en modo «Autónomo» se deniega. Las carpetas del sistema y las de
              credenciales (~/.ssh, ~/.aws, llaveros, navegadores…) siempre piden tu contraseña. No se puede elegir tu carpeta personal entera.
            </p>
            {config.carpetas.length ? (
              <ul className="ae-lista" data-testid="acceso-carpetas">
                {config.carpetas.map((c) => (
                  <li key={c}>
                    <span className="mono ae-ruta" title={c}>{c}</span>
                    <button className="peligro" disabled={ocupado} onClick={() => void guardar({ ...config, carpetas: config.carpetas.filter((x) => x !== c) })}>
                      Quitar
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="vc-nota">Ninguna: fuera del proyecto todo se pregunta.</p>
            )}
            <button className="primario" disabled={ocupado} onClick={() => void agregarCarpeta()} data-testid="acceso-agregar">
              Añadir carpeta…
            </button>
          </div>
        </section>

        <section className="cfg-grupo gc-tarjeta">
          <div className="cfg-grupo-cab">
            <h3>Comandos aislados</h3>
          </div>
          <div className="gc-cuerpo">
            <p className="vc-nota">
              Un comando aislado ve el disco en solo lectura: escribe solo en el proyecto, las carpetas de arriba, /tmp y las cachés de herramientas (npm, pnpm, gradle…). Las
              carpetas de credenciales se ven vacías. La red sigue funcionando.
            </p>
            {estado.aislamiento.disponible ? (
              <>
                <p className="vc-nota ok" data-testid="acceso-disponible">Disponible en este equipo: bubblewrap funciona.</p>
                {estado.aislamiento.landlock?.disponible ? (
                  <p className="vc-nota ok" data-testid="acceso-landlock">
                    Landlock activo: cada comando solo manda señales a sus propios procesos y no conecta a puertos de depuración (9222, 9229, 20000–29999).
                  </p>
                ) : (
                  <p className="vc-nota aviso" data-testid="acceso-sin-landlock">
                    Sin Landlock{estado.aislamiento.landlock?.motivo ? ` (${estado.aislamiento.landlock.motivo})` : ''}: un comando aislado puede mandar señales a tus
                    programas y conectar a sus puertos de depuración, y por ahí actuar fuera del aislamiento.
                  </p>
                )}
              </>
            ) : (
              <p className="vc-nota aviso" data-testid="acceso-no-disponible">No disponible: {estado.aislamiento.motivo}</p>
            )}
            <div className="ae-modos" role="radiogroup" aria-label="Cuándo aislar los comandos">
              {MODOS.map((m) => (
                <label key={m.valor} className={`ae-modo${config.aislamiento === m.valor ? ' activo' : ''}`}>
                  <input
                    type="radio"
                    name="acceso-aislamiento"
                    value={m.valor}
                    checked={config.aislamiento === m.valor}
                    disabled={ocupado || !estado.aislamiento.disponible}
                    onChange={() => void guardar({ ...config, aislamiento: m.valor })}
                  />
                  <span>
                    <b>{m.titulo}</b>
                    <small>{m.texto}</small>
                  </span>
                </label>
              ))}
            </div>
            <p className="vc-nota">Los comandos con <code>sudo</code> no se aíslan: ya piden tu contraseña cada vez.</p>
          </div>
        </section>

        <section className="cfg-grupo gc-tarjeta ae-ancha">
          <div className="cfg-grupo-cab">
            <h3>Copias de respaldo</h3>
            <span className="ag-espacio" />
            <label className="cr-interruptor">
              <input type="checkbox" checked={config.respaldos} disabled={ocupado} onChange={(e) => void guardar({ ...config, respaldos: e.target.checked })} data-testid="acceso-respaldos" />
              <span>{config.respaldos ? 'Activadas' : 'Desactivadas'}</span>
            </label>
          </div>
          <div className="gc-cuerpo">
            <p className="vc-nota">
              Antes de que el Asistente cambie un archivo fuera del proyecto se guarda cómo estaba ({estado.respaldos.total} copias, {tamano(estado.respaldos.bytes)}; se conservan 30 días
              y hasta 500 MB). Los cambios hechos con comandos no se copian: para eso, usa también copias del sistema (Timeshift, Time Machine…).
            </p>
            {respaldos.length ? (
              <ul className="ae-lista" data-testid="acceso-lista-respaldos">
                {respaldos.map((r) => (
                  <li key={r.id}>
                    <span className="ae-respaldo">
                      <span className="mono ae-ruta" title={r.ruta}>{r.ruta}</span>
                      <small className="vc-nota">
                        {fecha(r.fecha)} · {r.herramienta}
                        {r.nuevo ? ' · no existía' : ` · ${tamano(r.tamano)}`}
                        {r.omitido ? ' · demasiado grande, sin copia' : ''}
                        {r.restaurado ? ` · restaurado ${fecha(r.restaurado)}` : ''}
                      </small>
                    </span>
                    {!r.omitido && (
                      <button onClick={() => void restaurar(r)}>
                        {r.nuevo ? 'Quitar' : 'Restaurar'}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="vc-nota">Aún no hay copias.</p>
            )}
          </div>
        </section>
      </div>
    </div>
  )
}
