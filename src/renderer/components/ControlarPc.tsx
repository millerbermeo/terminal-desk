import { useCallback, useEffect, useRef, useState } from 'react'
import { PARTICION_CONTROL_PC, type EstadoControlPc } from '@shared/control-pc'
import { mensajeDe } from '../tareas/useTareas'
import { EstadoVacio } from './EstadoVacio'
import { IconoMonitor, IconoReiniciar } from './Iconos'

/** Error de carga «se canceló»: otra navegación la sustituyó, no es un fallo. */
const ERR_ABORTED = -3

/**
 * «Controlar otro PC»: maneja otro Odesk de la misma cuenta desde esta ventana. Muestra la app de control (la del celular y el navegador,
 * incluida en la instalación) en un `<webview>` aislado; la sesión y las claves se las da main, esta interfaz no las ve
 * (`main/remoto/control-pc{,-vista}.ts`). Una vez abierta sigue montada al cambiar de pantalla: no se pierde lo que se estaba haciendo.
 * También es todo el contenido de la ventana dedicada a un PC (`main.tsx`): entonces `estado.equipo` dice cuál.
 */
export function ControlarPc({ visible }: { visible: boolean }) {
  const [estado, setEstado] = useState<EstadoControlPc | null>(null)
  const [fallo, setFallo] = useState('')
  const [cargando, setCargando] = useState(true)
  /** Cambia para volver a montar el `<webview>` desde cero. */
  const [intento, setIntento] = useState(0)
  const hueco = useRef<HTMLDivElement>(null)
  const vista = useRef<Electron.WebviewTag | null>(null)

  const recargar = useCallback(() => {
    setFallo('')
    setCargando(true)
    setEstado(null)
    setIntento((n) => n + 1)
  }, [])

  useEffect(() => {
    let vigente = true
    window.api.controlPc.estado().then(
      (e) => vigente && setEstado(e),
      (e) => vigente && setEstado({ ok: false, mensaje: mensajeDe(e) })
    )
    return () => {
      vigente = false
    }
  }, [intento])

  const url = estado?.ok ? estado.url : undefined
  const equipo = estado?.ok ? estado.equipo : undefined
  useEffect(() => {
    if (equipo) document.title = `${equipo.nombre} · Odesk Code`
  }, [equipo])
  useEffect(() => {
    const donde = hueco.current
    if (!url || !donde) return
    // A mano y no con JSX: `partition` tiene que estar puesta antes de conectar el elemento y `src` no se puede volver a escribir.
    const w = document.createElement('webview') as Electron.WebviewTag
    w.setAttribute('partition', PARTICION_CONTROL_PC)
    w.setAttribute('allowpopups', 'true') // los enlaces externos llegan a main, que los abre en el navegador del sistema
    w.setAttribute('src', url)
    w.setAttribute('data-testid', 'control-pc-webview')
    const lista = (): void => setCargando(false)
    const mal = (e: Electron.DidFailLoadEvent): void => {
      if (!e.isMainFrame || e.errorCode === ERR_ABORTED) return
      setCargando(false)
      setFallo(`No se pudo abrir la pantalla de control (${e.errorDescription || e.errorCode}).`)
    }
    const caida = (): void => setFallo('La pantalla de control se cerró inesperadamente.')
    w.addEventListener('dom-ready', lista)
    w.addEventListener('did-fail-load', mal)
    w.addEventListener('render-process-gone', caida)
    donde.append(w)
    vista.current = w
    return () => {
      vista.current = null
      w.remove()
    }
  }, [url, intento])

  // Al mostrarla, el teclado va a la página.
  useEffect(() => {
    if (visible && !cargando && !fallo) vista.current?.focus()
  }, [visible, cargando, fallo])

  const error = fallo || (estado && !estado.ok ? estado.mensaje : '')
  return (
    <main className="control-pc" style={{ display: visible ? 'flex' : 'none' }} data-testid="control-pc">
      <header className="barra control-pc-barra">
        <IconoMonitor />
        <h2>{equipo ? equipo.nombre : 'Controlar otro PC'}</h2>
        <span className="ag-espacio" />
        {estado?.ok && !estado.persistente && (
          <span className="vc-nota" title="Este sistema no tiene un llavero seguro (gnome-keyring, kwallet…): la clave no se guarda en el disco.">
            La vinculación dura mientras Odesk esté abierto
          </span>
        )}
        <button className="icono" onClick={recargar} title="Recargar" aria-label="Recargar" data-testid="control-pc-recargar">
          <IconoReiniciar />
        </button>
      </header>
      {error ? (
        <EstadoVacio
          icono={<IconoMonitor />}
          titulo="No se puede controlar otro PC ahora"
          texto={error}
          accion={
            <button className="primario" onClick={recargar}>
              Reintentar
            </button>
          }
        />
      ) : (
        <div className="control-pc-hueco" ref={hueco}>
          {cargando && <span className="spinner" role="status" aria-label="Cargando" />}
        </div>
      )}
    </main>
  )
}
