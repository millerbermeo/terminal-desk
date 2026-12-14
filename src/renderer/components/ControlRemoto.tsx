import { useCallback, useEffect, useState } from 'react'
import { direccionControlWeb, enlaceControlWeb, vigenciaQr, VIGENCIAS_QR, type EstadoRemoto } from '@shared/remoto'
import { tipoControlador } from '@shared/control-pc'
import { IconoCelular } from './Iconos'

const mensajeDe = (e: unknown): string => (e instanceof Error ? e.message : String(e))

const relativa = (iso: string | number): string => {
  const ms = Date.now() - (typeof iso === 'number' ? iso : Date.parse(iso))
  if (ms < 60_000) return 'ahora'
  if (ms < 3_600_000) return `hace ${Math.round(ms / 60_000)} min`
  if (ms < 86_400_000) return `hace ${Math.round(ms / 3_600_000)} h`
  return new Date(typeof iso === 'number' ? iso : Date.parse(iso)).toLocaleDateString()
}

const CLAVE_VIGENCIA = 'odesk.remoto.vigenciaQr'
/** Lo último que eligió la persona en este equipo. */
const vigenciaGuardada = (): number => {
  try {
    return vigenciaQr(Number(localStorage.getItem(CLAVE_VIGENCIA)))
  } catch {
    return vigenciaQr(undefined)
  }
}

/** `4:05` o, desde una hora, `1:04:05`. */
const cuentaAtras = (s: number): string => {
  const dos = (n: number): string => String(n).padStart(2, '0')
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return h ? `${h}:${dos(m)}:${dos(s % 60)}` : `${m}:${dos(s % 60)}`
}

/**
 * «Control desde el celular»: activar el control remoto, vincular con un código de un solo uso (el celular escanea el QR; otro PC usa el
 * enlace en su navegador o pega el código en «Controlar otro PC» de su Odesk) y revocar lo vinculado.
 * Toda la lógica y la seguridad viven en main (`remoto/servicio.ts`); aquí solo se muestra el estado.
 */
export function ControlRemoto() {
  const [estado, setEstado] = useState<EstadoRemoto | null>(null)
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [copiado, setCopiado] = useState<'codigo' | 'enlace' | null>(null)
  const [minutos, setMinutos] = useState(vigenciaGuardada)
  const [, setReloj] = useState(0)

  const elegirVigencia = (valor: number) => {
    setMinutos(valor)
    try {
      localStorage.setItem(CLAVE_VIGENCIA, String(valor))
    } catch {
      // sin almacenamiento: vale para esta vez
    }
  }

  useEffect(() => {
    void window.api.remoto.operar('estado', {}).then(setEstado, (e) => setError(mensajeDe(e)))
    return window.api.remoto.onEstado(setEstado)
  }, [])

  // Cuenta atrás del QR.
  useEffect(() => {
    if (!estado?.qr) return
    const t = setInterval(() => setReloj((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [estado?.qr])

  const copiar = (que: 'codigo' | 'enlace', texto: string) => {
    void navigator.clipboard.writeText(texto)
    setCopiado(que)
    setTimeout(() => setCopiado(null), 1500)
  }

  const operar = useCallback(async (fn: () => Promise<EstadoRemoto>) => {
    setOcupado(true)
    setError('')
    try {
      setEstado(await fn())
    } catch (e) {
      setError(mensajeDe(e))
    } finally {
      setOcupado(false)
    }
  }, [])

  if (!estado) return <div className="config cr">{error ? <p className="vc-nota error">{error}</p> : <span className="spinner" />}</div>

  const restante = estado.qr ? Math.max(0, Math.round((estado.qr.expira - Date.now()) / 1000)) : 0
  const conectado = estado.conexion === 'conectado'

  return (
    <div className="config cr" data-testid="control-remoto">
      <div className="gc-cab">
        <span className="cr-icono"><IconoCelular /></span>
        <div className="gc-cab-datos">
          <h2>Control desde el celular</h2>
          <p className="vc-nota">Maneja este equipo y su Asistente desde la app móvil, desde un navegador o desde el Odesk de otro PC. Todo va cifrado de extremo a extremo.</p>
        </div>
        <span className="ag-espacio" />
        <label className="cr-interruptor">
          <input
            type="checkbox"
            checked={estado.activo}
            disabled={ocupado}
            onChange={(e) => void operar(() => window.api.remoto.operar('activar', { activo: e.target.checked }))}
            data-testid="remoto-activo"
          />
          <span>{estado.activo ? 'Activado' : 'Desactivado'}</span>
        </label>
      </div>

      {error && <p className="vc-nota error" role="alert">{error}</p>}
      {estado.error && <p className="vc-nota error">{estado.error}</p>}

      {estado.activo && (
        <p className="vc-nota" data-testid="remoto-conexion">
          <span className={`cr-punto ${conectado ? 'ok' : estado.conexion === 'conectando' ? 'aviso' : ''}`} />{' '}
          {conectado ? `Conectado como «${estado.nombre ?? 'este equipo'}»` : estado.conexion === 'conectando' ? 'Conectando con el servidor…' : 'Sin conexión con el servidor'}
        </p>
      )}

      <div className="gc-rejilla">
        <section className="cfg-grupo gc-tarjeta">
          <div className="cfg-grupo-cab">
            <h3>Vincular un celular u otro PC</h3>
          </div>
          <div className="gc-cuerpo">
            {estado.qr && restante > 0 ? (
              <div className="cr-qr">
                <img src={estado.qr.imagen} alt="Código QR de vinculación" width={240} height={240} data-testid="remoto-qr" />
                <p className="vc-nota">
                  Elige desde dónde. Con esta misma cuenta; caduca en <span data-testid="remoto-caduca">{cuentaAtras(restante)}</span> y sirve una sola vez.
                </p>
                <ul className="cr-opciones">
                  <li>
                    <b>Celular</b>
                    <p className="vc-nota">En la app Odesk → «Vincular equipo», escanea el código QR.</p>
                  </li>
                  <li data-testid="remoto-otro-odesk">
                    <b>Odesk de otro PC</b>
                    <p className="vc-nota">En su Odesk → «Controlar otro PC» → «Vincular otro equipo», pega el código.</p>
                    <button className="primario" onClick={() => copiar('codigo', estado.qr!.texto)} data-testid="remoto-copiar-codigo">
                      {copiado === 'codigo' ? 'Copiado ✓' : 'Copiar código'}
                    </button>
                  </li>
                  {enlaceControlWeb(estado.qr.texto) && (
                    <li data-testid="remoto-otro-pc">
                      <b>Navegador de otro PC</b>
                      <p className="vc-nota">
                        Sin instalar nada: abre el enlace e inicia sesión (o entra en <span className="mono">{direccionControlWeb(estado.qr.texto)}</span> y pega el código).
                      </p>
                      <button onClick={() => copiar('enlace', enlaceControlWeb(estado.qr!.texto)!)} data-testid="remoto-copiar-enlace">
                        {copiado === 'enlace' ? 'Copiado ✓' : 'Copiar enlace'}
                      </button>
                    </li>
                  )}
                </ul>
                <details>
                  <summary>Ver el código</summary>
                  <textarea readOnly className="cr-codigo mono" value={estado.qr.texto} data-testid="remoto-codigo" rows={3} />
                </details>
                <button onClick={() => void operar(() => window.api.remoto.operar('cancelarQr', {}))}>Cancelar</button>
              </div>
            ) : (
              <>
                <p className="vc-nota">Genera un código y úsalo en el celular, en el Odesk de otro PC o en su navegador. Lo vinculado queda autorizado solo para este equipo.</p>
                <label className="cr-vigencia">
                  <span>El código vale durante</span>
                  <select value={minutos} onChange={(e) => elegirVigencia(Number(e.target.value))} data-testid="remoto-vigencia">
                    {VIGENCIAS_QR.map((v) => (
                      <option key={v.minutos} value={v.minutos}>{v.etiqueta}</option>
                    ))}
                  </select>
                </label>
                <p className="vc-nota">Sirve una sola vez y solo con tu cuenta. Si cierras Odesk, deja de valer.</p>
                <button className="primario" disabled={ocupado} onClick={() => void operar(() => window.api.remoto.operar('nuevoQr', { minutos }))} data-testid="remoto-nuevo-qr">
                  {ocupado ? <span className="spinner" /> : 'Mostrar código QR'}
                </button>
              </>
            )}
          </div>
        </section>

        <section className="cfg-grupo gc-tarjeta">
          <div className="cfg-grupo-cab">
            <h3>Dispositivos vinculados</h3>
          </div>
          <div className="gc-cuerpo">
            {estado.vinculos.length === 0 ? (
              <p className="vc-nota gc-vacio">Ningún dispositivo vinculado todavía.</p>
            ) : (
              <ul className="cr-lista" data-testid="remoto-vinculos">
                {estado.vinculos.map((v) => (
                  <li key={v.id}>
                    <span className={`cr-punto ${v.enLinea ? 'ok' : ''}`} title={v.enLinea ? 'Conectado' : 'Desconectado'} />
                    <div className="cr-lista-datos">
                      <b>{v.nombre}</b>
                      <span className="vc-nota">
                        {tipoControlador(v.plataforma)} · {v.enLinea ? 'conectado' : `usado ${relativa(v.ultimoUso)}`}
                      </span>
                    </div>
                    <button className="peligro" disabled={ocupado} onClick={() => void operar(() => window.api.remoto.operar('revocar', { vinculoId: v.id }))}>
                      Desvincular
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        <section className="cfg-grupo gc-tarjeta ancha">
          <div className="cfg-grupo-cab">
            <h3>Actividad reciente</h3>
          </div>
          <div className="gc-cuerpo">
            {estado.actividad.length === 0 ? (
              <p className="vc-nota gc-vacio">Aquí verás lo que se haga desde un celular u otro PC.</p>
            ) : (
              <ul className="cr-actividad" data-testid="remoto-actividad">
                {estado.actividad.map((a, i) => (
                  <li key={`${a.cuando}-${i}`}>
                    <span className="vc-nota">{relativa(a.cuando)}</span> <b>{a.controlador}</b> · {a.accion}
                  </li>
                ))}
              </ul>
            )}
            <p className="vc-nota">Cada aprobación desde fuera pide la contraseña de este equipo. Tras 5 intentos fallidos se bloquea 5 minutos.</p>
          </div>
        </section>
      </div>
    </div>
  )
}
