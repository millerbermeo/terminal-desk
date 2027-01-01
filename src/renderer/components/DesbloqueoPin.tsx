import { useEffect, useRef, useState, type Ref } from 'react'
import { MAX_FALLOS_PIN, limpiarPin, type EstadoPin } from '@shared/pin'
import type { EstadoSesion } from '@shared/sesion'

/** Campo de 4 cifras (solo números, oculto). */
export function CampoPin({ valor, onCambio, autoFocus, etiqueta, entrada }: { valor: string; onCambio: (v: string) => void; autoFocus?: boolean; etiqueta: string; entrada?: Ref<HTMLInputElement> }) {
  return (
    <input
      ref={entrada}
      className="pin-campo"
      type="password"
      inputMode="numeric"
      autoComplete="off"
      maxLength={4}
      pattern="\d{4}"
      placeholder="••••"
      aria-label={etiqueta}
      autoFocus={autoFocus}
      value={valor}
      onChange={(e) => onCambio(limpiarPin(e.target.value))}
    />
  )
}

interface Props {
  email?: string
  estado: EstadoPin
  onDesbloqueado: (estado: EstadoPin) => void
  /** La sesión se cerró (a petición o por agotar los intentos): vuelve el acceso con correo y contraseña. */
  onSesion: (estado: EstadoSesion) => void
}

/** Se muestra al abrir la app con la sesión iniciada y un PIN configurado: sin él no se monta nada de la app. */
export function DesbloqueoPin({ email, estado, onDesbloqueado, onSesion }: Props) {
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [restantes, setRestantes] = useState(estado.restantes)
  const [olvidado, setOlvidado] = useState(false)
  const campo = useRef<HTMLInputElement>(null)

  const enviar = async (valor: string): Promise<void> => {
    if (enviando) return
    setEnviando(true)
    try {
      const r = await window.api.sesion.pin('desbloquear', { pin: valor })
      if (r.ok) return onDesbloqueado(r.estado)
      if (r.sesion) return onSesion(r.sesion)
      setRestantes(r.estado.restantes)
      setError(r.mensaje)
    } catch {
      setError('No se pudo comprobar el PIN. Vuelve a intentarlo.')
    } finally {
      setEnviando(false)
      setPin('')
    }
  }

  useEffect(() => {
    if (!enviando) campo.current?.focus()
  }, [enviando])

  // La confirmación va dentro del propio formulario: con la app bloqueada a mano, nada de fuera de esta capa se puede pulsar.
  const olvido = async (): Promise<void> => {
    setEnviando(true)
    try {
      onSesion(await window.api.sesion.cerrar())
    } catch {
      setError('No se pudo cerrar la sesión. Vuelve a intentarlo.')
      setEnviando(false)
    }
  }

  return (
    <div className="modal-fondo">
      <form
        className="modal modal-chico acc-form pin-form"
        aria-label="Desbloquear Odesk Code"
        onSubmit={(ev) => {
          ev.preventDefault()
          if (pin.length === 4) void enviar(pin)
        }}
      >
        <div className="modal-cab">
          <h3>Escribe tu PIN</h3>
        </div>
        <p className="modal-texto">
          {email ? (
            <>
              Sesión abierta como <strong>{email}</strong>.
            </>
          ) : (
            'Tu sesión sigue abierta.'
          )}{' '}
          Escribe el PIN de 4 cifras de este equipo.
        </p>
        <CampoPin entrada={campo} etiqueta="PIN" autoFocus valor={pin} onCambio={(v) => {
            setError('')
            setPin(v)
            if (v.length === 4) void enviar(v) // al escribir la cuarta cifra se comprueba solo
          }}
        />
        {error ? (
          <p className="tareas-error-texto" role="alert">
            {error}
          </p>
        ) : (
          restantes < MAX_FALLOS_PIN && <p className="ayuda">{restantes === 1 ? 'Queda 1 intento' : `Quedan ${restantes} intentos`} antes de cerrar la sesión.</p>
        )}
        <div className="cfg-acciones">
          <button className="primario" type="submit" disabled={pin.length !== 4 || enviando}>
            {enviando ? 'Comprobando…' : 'Desbloquear'}
          </button>
        </div>
        {olvidado ? (
          <>
            <p className="modal-texto" role="alert">
              Se cerrará la sesión en este equipo, se cerrarán las terminales abiertas y entrarás con tu correo y tu contraseña. Después puedes quitar o cambiar el PIN en Cuenta sin escribir el actual.
            </p>
            <div className="cfg-acciones">
              <button type="button" disabled={enviando} onClick={() => setOlvidado(false)}>
                Cancelar
              </button>
              <button type="button" className="peligro" disabled={enviando} onClick={() => void olvido()}>
                Cerrar sesión
              </button>
            </div>
          </>
        ) : (
          <button type="button" className="enlace pin-olvido" disabled={enviando} onClick={() => setOlvidado(true)}>
            ¿Olvidaste el PIN? Cierra sesión y entra con tu contraseña
          </button>
        )}
      </form>
    </div>
  )
}
