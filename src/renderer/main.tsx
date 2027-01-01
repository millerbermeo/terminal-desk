import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import type { EstadoSesion } from '@shared/sesion'
import type { EstadoPin } from '@shared/pin'
import { Acceso } from './components/Acceso'
import { DesbloqueoPin } from './components/DesbloqueoPin'
import { Cuenta } from './components/Cuenta'
import { confirmar } from './confirmar'
import { App } from './App'
import { AnfitrionConfirmar } from './confirmar'
import { VentanaNavegador } from './VentanaNavegador'
import { VentanaSeparada } from './VentanaSeparada'
import { LimiteErrores } from './components/LimiteErrores'
import { IndicadorZoom } from './components/IndicadorZoom'
import { capturarErroresGlobales, vigilarVistaVacia } from './vigilancia'
import { marcarSinGpu } from './gpu'
import { marcarAhorro } from './ahorro'
import { fuentesListas } from './diseno/fuentes'
import './diseno/tokens.css'
import './estilos.css'
import './estilos-mejoras.css'
import './estilos-apple.css'
import './diseno/sistema.css'
import './diseno/barra-lateral.css'
import './diseno/modulos.css'
import './diseno/proyectos.css'
import './diseno/inicio.css'
import './diseno/agentes.css'
import './diseno/tareas.css'
import './diseno/chat.css'
import './diseno/notas.css'
import './diseno/asistente-actividad.css'
import './diseno/compositor.css'
import './diseno/proveedores.css'
import './diseno/asistente-pro.css'
import './diseno/trabajo.css'
import './diseno/trabajo-futurista.css'
import './diseno/compilaciones.css'
import './diseno/videos.css'
import './diseno/conversaciones.css'
import './diseno/navegador.css'
import './diseno/editor.css'
import './diseno/ahorro.css'
import { Cargando } from './components/Cargando'

// ?ventana=<token> => ventana separada (solo terminales); sin parámetro => ventana principal
const parametros = new URLSearchParams(location.search)
const token = parametros.get('ventana')
// ?navegador=<id> => barra de direcciones de una ventana del navegador integrado
const navegador = Number(parametros.get('navegador') ?? 0)
// ?control-pc=1 => ventana dedicada a un PC remoto (main sabe a cuál): solo «Controlar otro PC», sin barra lateral
const esControlPc = parametros.has('control-pc')
const ControlarPc = lazy(() => import('./components/ControlarPc').then((m) => ({ default: m.ControlarPc })))
const VentanaControlPc = () => (
  <div className="app ventana-sola">
    <Suspense fallback={<Cargando variante="pantalla" />}>
      <ControlarPc visible />
    </Suspense>
  </div>
)

/** `<dialog>` modal: queda encima de todo (también de los portales) y el resto de la página no recibe foco ni clics. */
function CapaBloqueo({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => ref.current?.showModal(), [])
  return (
    // Escape no la cierra; si el navegador la cierra igualmente (segundo Escape), se vuelve a abrir.
    <dialog ref={ref} className="bloqueo" onCancel={(e) => e.preventDefault()} onClose={() => ref.current?.showModal()}>
      {children}
    </dialog>
  )
}

/** Ventana principal: sin sesión en el servidor solo se ve el acceso; con sesión y PIN de inicio, primero el PIN; si no, la app. */
function Raiz() {
  const [sesion, setSesion] = useState<EstadoSesion | null>(null)
  const [pin, setPin] = useState<EstadoPin | null>(null)
  const [bloqueadaEnUso, setBloqueadaEnUso] = useState(false)
  const [cuenta, setCuenta] = useState(false)
  const [agregando, setAgregando] = useState(false) // acceso para añadir otra cuenta sin cerrar la actual
  const [fallo, setFallo] = useState(false)
  /** Toda sesión nueva pasa por aquí: con sesión abierta se mira antes si hay que pedir el PIN (nunca se pinta la app sin saberlo). */
  const aplicar = useCallback(async (s: EstadoSesion): Promise<void> => {
    try {
      const p = s.activa ? await window.api.sesion.pin('estado', {}) : null
      setPin(p)
      setSesion(s)
    } catch (err) {
      // antes, un fallo aquí dejaba la pantalla en blanco para siempre
      window.api.registro.enviar({ kind: 'sesion-estado', message: err instanceof Error ? err.message : String(err) })
      setSesion(null)
      setFallo(true)
    }
  }, [])
  const refrescar = useCallback(() => {
    setFallo(false)
    window.api.sesion.estado().then(aplicar, (err: unknown) => {
      window.api.registro.enviar({ kind: 'sesion-estado', message: err instanceof Error ? err.message : String(err) })
      setFallo(true)
    })
  }, [aplicar])
  useEffect(refrescar, [refrescar])
  // En «Cuenta» se puede activar o quitar el PIN: al cerrarla se vuelve a mirar, para mostrar u ocultar «Bloquear».
  useEffect(() => {
    if (!cuenta && sesion?.activa) void window.api.sesion.pin('estado', {}).then(setPin, () => undefined)
  }, [cuenta, sesion])
  const bloquear = (): void => void window.api.sesion.pin('bloquear', {}).then((r) => {
    if (r.ok) setBloqueadaEnUso(true)
    setPin(r.estado)
  }, () => undefined)
  useEffect(() => window.api.sesion.onPerdida(refrescar), [refrescar]) // el token venció: vuelve el acceso

  const cerrarSesion = async (todas: boolean): Promise<void> => {
    const ok = await confirmar({
      titulo: todas ? 'Cerrar sesión en todos los equipos' : 'Cerrar sesión',
      texto:
        (todas ? 'Tu cuenta dejará de estar abierta en cualquier equipo, también en este. ' : '') +
        'Se cerrarán todas las terminales abiertas. Tus proyectos y agentes siguen en el servidor.',
      etiqueta: 'Cerrar sesión',
      tono: 'aviso'
    })
    if (!ok) return
    setCuenta(false)
    if (!todas) return aplicar(await window.api.sesion.cerrar())
    for (;;) {
      const r = await window.api.sesion.cuenta('cerrarTodas', {})
      if (r.ok) return aplicar(r.estado)
      // Sin servidor no se cerró en ninguno: decirlo, porque esto se usa justo al perder un equipo.
      if (!(await confirmar({ titulo: 'No se cerró la sesión', texto: `${r.mensaje} Tu cuenta sigue abierta en todos tus equipos.`, etiqueta: 'Reintentar', tono: 'aviso' }))) return
    }
  }

  if (!sesion) {
    return fallo ? (
      <div className="limite-errores" role="alert">
        <strong>No se pudo comprobar tu sesión.</strong>
        <span>Puede ser un fallo momentáneo del servidor o de la red.</span>
        <span className="limite-acciones">
          <button type="button" onClick={refrescar}>
            Reintentar
          </button>
        </span>
      </div>
    ) : (
      <Cargando variante="pantalla" />
    )
  }
  const conSesion = (e: EstadoSesion): void => void aplicar(e)
  if (!sesion.activa) return <Acceso servidor={sesion.servidor} servidorPendiente={sesion.servidorPendiente} onEntrar={conSesion} onServidor={conSesion} />
  const desbloqueo = pin?.bloqueado && <DesbloqueoPin email={sesion.email} estado={pin} onDesbloqueado={(p) => (setBloqueadaEnUso(false), setPin(p))} onSesion={(s) => (setBloqueadaEnUso(false), conSesion(s))} />
  // Al arrancar bloqueada no se monta nada; bloqueada a mano, la app sigue montada debajo (las terminales no se cierran).
  if (desbloqueo && !bloqueadaEnUso) return desbloqueo
  if (agregando)
    return (
      <Acceso
        servidor={sesion.servidor}
        onEntrar={(e) => (setAgregando(false), conSesion(e))}
        onServidor={conSesion}
        onCancelar={() => setAgregando(false)}
      />
    )
  return (
    <>
      <App key={sesion.email} email={sesion.email} onCuenta={() => setCuenta(true)} onSesionPerdida={refrescar} onBloquear={pin?.configurado ? bloquear : undefined} />
      {desbloqueo && <CapaBloqueo>{desbloqueo}</CapaBloqueo>}
      {cuenta && (
        <Cuenta
          email={sesion.email}
          onCerrarSesion={() => void cerrarSesion(false)}
          onCerrarTodas={() => void cerrarSesion(true)}
          onCerrar={() => setCuenta(false)}
          onAgregarCuenta={() => (setCuenta(false), setAgregando(true))}
          onCambioCuenta={(e) => (setCuenta(false), conSesion(e))}
        />
      )}
    </>
  )
}

capturarErroresGlobales()
marcarSinGpu()
marcarAhorro()
// las terminales miden la letra al abrirse: se pinta con las fuentes ya cargadas
void fuentesListas().then(() => {
  createRoot(document.getElementById('root')!).render(
    <>
      <LimiteErrores zona="ventana">{navegador > 0 ? <VentanaNavegador id={navegador} /> : token ? <VentanaSeparada token={token} /> : esControlPc ? <VentanaControlPc /> : <Raiz />}</LimiteErrores>
      <AnfitrionConfirmar />
      <IndicadorZoom />
    </>
  )
  vigilarVistaVacia()
})
