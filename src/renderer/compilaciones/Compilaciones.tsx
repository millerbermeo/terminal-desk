import { useEffect, useState } from 'react'
import { esActiva } from '@shared/compilaciones'
import type { DatosProyectos } from '@shared/modelos'
import { useCompilaciones } from './almacen'
import { Ajustes } from './Ajustes'
import { Almacenamiento } from './Almacenamiento'
import { Diagnostico } from './Diagnostico'
import { Dispositivos } from './Dispositivos'
import type { DestinoArreglo } from './Detalle'
import { EnCurso, Historial } from './Listas'
import { Nueva } from './Nueva'

export type PestanaCompilaciones = 'nueva' | 'curso' | 'historial' | 'dispositivos' | 'almacenamiento' | 'diagnostico' | 'ajustes'

interface Props {
  datos: DatosProyectos
  visible: boolean
  /** Manda un mensaje al Asistente del proyecto (lo abre). */
  onPedirAyuda(proyectoId: string, mensaje: string): void
}

const PESTANAS: PestanaCompilaciones[] = ['nueva', 'curso', 'historial', 'dispositivos', 'almacenamiento', 'diagnostico', 'ajustes']

const NOMBRES: Record<PestanaCompilaciones, string> = {
  nueva: 'Nueva',
  curso: 'En curso',
  historial: 'Historial',
  dispositivos: 'Dispositivos',
  almacenamiento: 'Almacenamiento',
  diagnostico: 'Diagnóstico',
  ajustes: 'Ajustes'
}

/**
 * Módulo Compilaciones: compilar apps móviles (Expo / React Native) para Android e iOS sin escribir comandos. Siempre montado (como las
 * terminales): la terminal de una compilación sigue viva aunque se cambie de sección.
 */
export function Compilaciones({ datos, visible, onPedirAyuda }: Props) {
  const { compilaciones, cargado } = useCompilaciones()
  const [pestana, setPestana] = useState<PestanaCompilaciones>('nueva')
  const [seleccion, setSeleccion] = useState<string | null>(null)
  const [paraDispositivos, setParaDispositivos] = useState<string | undefined>()
  const activas = compilaciones.filter((c) => esActiva(c.estado)).length
  const pestanas = PESTANAS

  const irA = (p: PestanaCompilaciones | DestinoArreglo, compilacionId?: string): void => {
    if (p === 'dispositivos') setParaDispositivos(compilacionId)
    setPestana(p)
  }

  // Al pedir una pestaña desde fuera (atajo, barra lateral) se respeta; si llega una compilación nueva, se muestra.
  useEffect(() => {
    const ir = (e: Event): void => {
      const d = (e as CustomEvent<{ pestana?: PestanaCompilaciones; id?: string }>).detail
      if (d?.pestana) setPestana(d.pestana)
      if (d?.id) setSeleccion(d.id)
    }
    window.addEventListener(EVENTO_IR_COMPILACIONES, ir)
    return () => window.removeEventListener(EVENTO_IR_COMPILACIONES, ir)
  }, [])

  return (
    <main className="compilaciones" style={{ display: visible ? 'flex' : 'none' }} data-visible={visible ? 'si' : 'no'}>
      <header className="tareas-barra cmp-barra-modulo">
        <h2 className="cmp-titulo">Compilaciones</h2>
        <span className="ayuda">Expo y React Native · Android e iOS</span>
      </header>
      <nav className="vc-tabs" aria-label="Secciones de Compilaciones">
        <div className="segmentado" role="tablist">
          {pestanas.map((p) => (
            <button key={p} role="tab" aria-selected={pestana === p} className={pestana === p ? 'on' : ''} onClick={() => setPestana(p)}>
              {NOMBRES[p]}
              {p === 'curso' && activas > 0 && <span className="vc-cuenta">{activas}</span>}
            </button>
          ))}
        </div>
      </nav>
      <div className="cmp-contenido" role="tabpanel" aria-label={NOMBRES[pestana]}>
        {pestana === 'nueva' && (
          <Nueva
            proyectos={datos.proyectos}
            onIniciada={(id) => {
              setSeleccion(id)
              setPestana('curso')
            }}
            onIrA={irA}
          />
        )}
        {pestana === 'curso' && <EnCurso compilaciones={compilaciones} cargado={cargado} seleccion={seleccion} onSeleccion={setSeleccion} onIrA={irA} onNueva={() => setPestana('nueva')} onPedirAyuda={onPedirAyuda} />}
        {pestana === 'dispositivos' && <Dispositivos visible={visible} {...(paraDispositivos ? { compilacionInicial: paraDispositivos } : {})} />}
        {pestana === 'almacenamiento' && <Almacenamiento />}
        {pestana === 'diagnostico' && <Diagnostico proyectos={datos.proyectos} />}
        {pestana === 'ajustes' && <Ajustes />}
        {pestana === 'historial' && <Historial compilaciones={compilaciones} cargado={cargado} seleccion={seleccion} onSeleccion={setSeleccion} onIrA={irA} onNueva={() => setPestana('nueva')} onPedirAyuda={onPedirAyuda} />}
      </div>
    </main>
  )
}

/** Evento para abrir el módulo en una pestaña o compilación concreta (barra lateral, atajos, notificaciones). */
export const EVENTO_IR_COMPILACIONES = 'odesk:compilaciones-ir'
