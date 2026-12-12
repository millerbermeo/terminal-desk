import { useCallback, useEffect, useRef, useState } from 'react'
import { IconoMas, IconoPestanas, IconoRejilla, IconoReiniciar, IconoVolver } from './components/Iconos'
import { TerminalGrid, type Modo } from './components/TerminalGrid'
import type { TerminalInfo } from './App'
import type { PestanaSuelta } from '@shared/ipc'
import { aPayload, reducirPestanas } from './duplicar'
import { escucharSolicitudes } from './agente/solicitudes'
import { avisarAsistenteTrabajando, celdaTrabajando, conSesiones } from './agente/celdas'
import { ContrasenaGlobal } from './components/ModalSolicitud'

let contador = 0

/** Ventana aparte con las terminales de una pestaña: sin barra lateral ni pestañas. */
export function VentanaSeparada({ token }: { token: string }) {
  const [nombre, setNombre] = useState('')
  const [titulo, setTitulo] = useState<string | undefined>() // solo se separó una celda: su nombre
  const [posicion, setPosicion] = useState<number | undefined>() // y el sitio que tenía en su pestaña
  const [hija, setHija] = useState(false) // se separó una celda o una pestaña suya: se cierra con su padre
  const [suelta, setSuelta] = useState<PestanaSuelta | undefined>() // solo una pestaña de una celda: vuelve a esa celda
  const [ventanaId, setVentanaId] = useState('')
  const [terminales, setTerminales] = useState<TerminalInfo[] | null>(null)
  const [activa, setActiva] = useState<string | null>(null)
  const [modo, setModo] = useState<Modo>('rejilla')
  const [reiniciarLayout, setReiniciarLayout] = useState(0)
  const [personalizado, setPersonalizado] = useState(false)

  useEffect(() => escucharSolicitudes(), [])

  useEffect(() => {
    void window.api.ventana.tomar(token).then((p) => {
      if (!p) return setTerminales([])
      setNombre(p.nombre)
      setTitulo(p.titulo)
      setPosicion(p.posicion)
      setHija(!!p.hija)
      setSuelta(p.suelta)
      setVentanaId(p.ventanaId)
      setModo(p.modo)
      setTerminales(p.suelta ? p.terminales.map((t) => ({ ...t, suelta: p.suelta })) : p.terminales)
      setActiva(p.terminales[0]?.id ?? null)
      document.title = `${p.titulo ?? p.nombre} · Odesk Code`
    })
  }, [token])

  const agregar = useCallback(() => {
    const id = `s${++contador}`
    setTerminales((ts) => [...(ts ?? []), { id, titulo: `Terminal ${contador}` }])
    setActiva(id)
  }, [])

  const alPty = useCallback((id: string, ptyId: string) => {
    setTerminales((ts) => (ts ?? []).map((t) => (t.id === id ? { ...t, ptyId } : t)))
  }, [])

  // Devuelve las terminales a la ventana principal, a la pestaña de su grupo (los procesos siguen vivos), y esta ventana se cierra.
  // Cada celda se lleva su conversación del Asistente; con una tarea suya en marcha no se devuelve (se cortaría).
  const devuelta = useRef(false) // ya se mandaron a la principal: cerrar la ventana no debe mandarlas otra vez
  const enviarDevolucion = (lista: (TerminalInfo & { ptyId: string })[]): void => {
    if (devuelta.current || lista.length === 0) return
    devuelta.current = true
    window.api.ventana.devolver({
      ventanaId: ventanaId || 'devueltas',
      nombre,
      modo,
      ...(posicion !== undefined ? { posicion } : {}),
      ...(hija ? { hija } : {}),
      ...(suelta ? { suelta } : {}),
      terminales: lista.map(aPayload)
    })
  }
  // Una pestaña suelta de asistente o archivos no tiene proceso, pero vuelve igual.
  const conProceso = (): (TerminalInfo & { ptyId: string })[] =>
    (terminales ?? []).filter((t): t is TerminalInfo & { ptyId: string } => !!t.ptyId || !!t.suelta).map(conSesiones)
  const devolver = (): void => {
    const lista = conProceso()
    const ocupada = lista.find((t) => celdaTrabajando(t.id))
    if (ocupada) return avisarAsistenteTrabajando(ocupada.titulo)
    enviarDevolucion(lista)
  }
  // Cerrar la ventana con la ✕ del sistema (o recargarla) no mata lo que se está ejecutando: las terminales vuelven solas a la
  // principal. No se impide el cierre aunque el Asistente trabaje: bloquearía también el cierre de toda la app.
  const alCerrar = useRef(() => {})
  alCerrar.current = () => enviarDevolucion(conProceso())
  useEffect(() => {
    const f = (): void => alCerrar.current()
    window.addEventListener('beforeunload', f)
    return () => window.removeEventListener('beforeunload', f)
  }, [])

  const cerrar = useCallback((id: string) => {
    setTerminales((ts) => {
      const resto = (ts ?? []).filter((t) => t.id !== id)
      setActiva((a) => (a === id ? (resto[resto.length - 1]?.id ?? null) : a))
      return resto
    })
  }, [])

  if (!terminales) return <div className="app ventana-sola" />

  return (
    <div className="app ventana-sola">
      <ContrasenaGlobal />
      <main className="principal">
        <div className="barra">
          <span className="barra-info">
            <span className="punto" />{' '}
            {suelta
              ? `${titulo ?? ''} · de «${nombre}»`
              : titulo
                ? `${titulo.split(' · ')[0]} · de «${nombre}»`
                : `${nombre} · ${terminales.length} ${terminales.length === 1 ? 'terminal' : 'terminales'}`}
          </span>
          <div className="barra-acciones">
            <button onClick={devolver} title={`Volver a juntar con la pestaña «${nombre}» de la ventana principal (lo que esté ejecutando sigue igual)`}>
              <IconoVolver /> {suelta ? `Devolver a «${suelta.tituloCelda}»` : titulo ? `Devolver a «${nombre}»` : 'Devolver a la principal'}
            </button>
            {!suelta && (
              <button onClick={agregar} title="Terminal nueva (carpeta personal)">
                <IconoMas /> Terminal
              </button>
            )}
            {!suelta && modo === 'rejilla' && personalizado && (
              <button onClick={() => setReiniciarLayout((n) => n + 1)} title="Volver a la cuadrícula automática">
                <IconoReiniciar /> Reorganizar
              </button>
            )}
            {!suelta && (
            <div className="segmentado" role="group" aria-label="Vista">
              <button className={modo === 'rejilla' ? 'on' : ''} onClick={() => setModo('rejilla')} title="Rejilla">
                <IconoRejilla /> Rejilla
              </button>
              <button className={modo === 'pestanas' ? 'on' : ''} onClick={() => setModo('pestanas')} title="Una terminal a la vez">
                <IconoPestanas /> Pestañas
              </button>
            </div>
            )}
          </div>
        </div>
        <TerminalGrid
          terminales={terminales}
          activa={activa}
          modo={modo}
          reiniciarLayout={reiniciarLayout}
          onPersonalizado={setPersonalizado}
          onActivar={setActiva}
          onCerrar={suelta ? devolver : cerrar} // la ✕ de una pestaña suelta la devuelve a su celda (no la mata)
          onPty={alPty}
          onVista={(id, vista) => setTerminales((ts) => (ts ?? []).map((t) => (t.id === id ? { ...t, vista, extraActiva: undefined } : t)))}
          onPestanas={(id, op) => setTerminales((ts) => (ts ?? []).map((t) => (t.id === id ? reducirPestanas(t, op) : t)))}
        />
      </main>
    </div>
  )
}
