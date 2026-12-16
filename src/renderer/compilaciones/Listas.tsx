import { useMemo, useState } from 'react'
import { duracionTexto, esActiva, porcentaje, progreso, tamanoTexto, type Compilacion, type Plataforma } from '@shared/compilaciones'
import { confirmar } from '../confirmar'
import { EstadoVacio } from '../components/EstadoVacio'
import { Esqueletos } from '../components/Cargando'
import { IconoBasura, IconoBuscar } from '../components/Iconos'
import { Detalle, useAhora, type DestinoArreglo } from './Detalle'
import { IconoAndroid, IconoApple, IconoMartillo, IconoPin } from './Iconos'
import { claseEstado, descripcion, fechaCorta, NOMBRE_ESTADO, versionTexto } from './util'

interface Comunes {
  compilaciones: Compilacion[]
  cargado: boolean
  seleccion: string | null
  onSeleccion(id: string): void
  onIrA(p: DestinoArreglo, compilacionId?: string): void
  onNueva(): void
  onPedirAyuda(proyectoId: string, mensaje: string): void
}

function Fila({ c, activa, onClick }: { c: Compilacion; activa: boolean; onClick: () => void }) {
  const ahora = useAhora(esActiva(c.estado))
  const p = esActiva(c.estado) ? porcentaje(progreso(c, ahora)) : undefined
  return (
    <li>
      <button className={`cmp-fila${activa ? ' on' : ''}`} onClick={onClick} aria-current={activa || undefined}>
        <span className={`cmp-fila-icono ${claseEstado(c.estado)}`}>{c.config.plataforma === 'android' ? <IconoAndroid /> : <IconoApple />}</span>
        <span className="cmp-fila-texto">
          <span className="cmp-fila-titulo">
            {c.appNombre}
            {c.fijada && <IconoPin lleno />}
            <span className={`cmp-estado ${claseEstado(c.estado)}`}>{NOMBRE_ESTADO[c.estado]}</span>
          </span>
          <span className="cmp-fila-detalle">{descripcion(c)}</span>
          <span className="cmp-fila-detalle">
            {fechaCorta(c.creada)}
            {versionTexto(c) ? ` · v${versionTexto(c)}` : ''}
            {c.duracionMs ? ` · ${duracionTexto(c.duracionMs)}` : ''}
            {c.artefacto && !c.artefacto.borrado ? ` · ${tamanoTexto(c.artefacto.tamano)}` : ''}
          </span>
          {p !== undefined && (
            <span className="cmp-medidor-fila mini" aria-hidden="true">
              <span className="cmp-medidor mini">
                <span className="vivo" style={{ width: `${p}%` }} />
              </span>
              <span className="cmp-porcentaje">{p} %</span>
            </span>
          )}
        </span>
      </button>
    </li>
  )
}

/** «En curso»: la cola y lo que está compilando (más las últimas terminadas), con su terminal. */
export function EnCurso({ compilaciones, cargado, seleccion, onSeleccion, onIrA, onNueva, onPedirAyuda }: Comunes) {
  const activas = compilaciones.filter((c) => esActiva(c.estado)).sort((a, b) => a.creada - b.creada)
  const recientes = compilaciones.filter((c) => !esActiva(c.estado)).slice(0, 5)
  const elegida = compilaciones.find((c) => c.id === seleccion) ?? activas.find((c) => c.estado !== 'en-cola') ?? activas[0] ?? recientes[0]
  if (!cargado) return <Esqueletos forma="filas" cuantos={4} />
  if (!elegida)
    return (
      <EstadoVacio
        icono={<IconoMartillo tam={28} />}
        titulo="No hay compilaciones en curso"
        texto="Elige proyecto, plataforma, entorno y formato en «Nueva» y pulsa Compilar: aquí verás la cola, el progreso por fases y la terminal en vivo."
        accion={
          <button className="primario" onClick={onNueva}>
            Nueva compilación
          </button>
        }
      />
    )
  return (
    <div className="cmp-dividido">
      <aside className="cmp-lista" aria-label="Compilaciones">
        {activas.length > 0 && <h4>En cola y compilando</h4>}
        <ul>
          {activas.map((c) => (
            <Fila key={c.id} c={c} activa={c.id === elegida.id} onClick={() => onSeleccion(c.id)} />
          ))}
        </ul>
        {recientes.length > 0 && <h4>Recientes</h4>}
        <ul>
          {recientes.map((c) => (
            <Fila key={c.id} c={c} activa={c.id === elegida.id} onClick={() => onSeleccion(c.id)} />
          ))}
        </ul>
      </aside>
      <Detalle c={elegida} onIrA={onIrA} onRecompilada={onSeleccion} onPedirAyuda={onPedirAyuda} />
    </div>
  )
}

/** Historial: todas las compilaciones con filtros; desde cada una, su ficha (log, artefacto, recompilar, fijar, borrar). */
export function Historial({ compilaciones, cargado, seleccion, onSeleccion, onIrA, onNueva, onPedirAyuda }: Comunes) {
  const [proyecto, setProyecto] = useState('')
  const [plataforma, setPlataforma] = useState<Plataforma | ''>('')
  const [estado, setEstado] = useState('')
  const [texto, setTexto] = useState('')
  const lista = useMemo(
    () =>
      compilaciones.filter(
        (c) =>
          (!proyecto || c.config.proyectoId === proyecto) &&
          (!plataforma || c.config.plataforma === plataforma) &&
          (!estado || (estado === 'fijada' ? c.fijada : c.estado === estado)) &&
          (!texto || `${c.appNombre} ${c.proyectoNombre} ${c.config.entorno} ${c.version?.version ?? ''} ${c.artefacto?.nombre ?? ''}`.toLowerCase().includes(texto.toLowerCase()))
      ),
    [compilaciones, proyecto, plataforma, estado, texto]
  )
  const elegida = lista.find((c) => c.id === seleccion) ?? lista[0]

  const borrar = async (c: Compilacion): Promise<void> => {
    const conArtefacto = c.artefacto && !c.artefacto.borrado
    const ok = await confirmar({
      titulo: conArtefacto ? 'Borrar el artefacto' : 'Quitar del historial',
      texto: conArtefacto ? `${c.artefacto!.nombre} (${tamanoTexto(c.artefacto!.tamano)}) irá a la papelera. El registro queda en el historial.` : 'Se quita el registro de esta compilación del historial (el log se conserva hasta la próxima limpieza).',
      etiqueta: conArtefacto ? 'Mover a la papelera' : 'Quitar'
    })
    if (!ok) return
    if (conArtefacto) await window.api.compilaciones.operar('borrar', { ids: [c.id], modo: 'papelera' })
    else await window.api.compilaciones.operar('quitarDelHistorial', { ids: [c.id] })
  }

  if (!cargado) return <Esqueletos forma="filas" cuantos={6} />
  if (!compilaciones.length)
    return (
      <EstadoVacio
        icono={<IconoMartillo tam={28} />}
        titulo="Todavía no has compilado nada"
        texto="Cada compilación queda aquí con su proyecto, entorno, versión, commit, duración, artefacto y log."
        accion={
          <button className="primario" onClick={onNueva}>
            Nueva compilación
          </button>
        }
      />
    )
  return (
    <div className="cmp-dividido">
      <aside className="cmp-lista" aria-label="Historial">
        <div className="cmp-filtros">
          <span className="cmp-buscar-lista">
            <IconoBuscar />
            <input value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Buscar" aria-label="Buscar en el historial" />
          </span>
          <select value={proyecto} onChange={(e) => setProyecto(e.target.value)} aria-label="Proyecto">
            <option value="">Todos los proyectos</option>
            {[...new Map(compilaciones.map((c) => [c.config.proyectoId, c.proyectoNombre]))].map(([id, nombre]) => (
              <option key={id} value={id}>
                {nombre}
              </option>
            ))}
          </select>
          <select value={plataforma} onChange={(e) => setPlataforma(e.target.value as Plataforma | '')} aria-label="Plataforma">
            <option value="">Android e iOS</option>
            <option value="android">Android</option>
            <option value="ios">iOS</option>
          </select>
          <select value={estado} onChange={(e) => setEstado(e.target.value)} aria-label="Estado">
            <option value="">Cualquier estado</option>
            <option value="exito">Listas</option>
            <option value="error">Con error</option>
            <option value="cancelada">Canceladas</option>
            <option value="fijada">Fijadas</option>
          </select>
        </div>
        {!lista.length && <p className="ayuda cmp-sin">Nada coincide con los filtros.</p>}
        <ul>
          {lista.map((c) => (
            <Fila key={c.id} c={c} activa={c.id === elegida?.id} onClick={() => onSeleccion(c.id)} />
          ))}
        </ul>
      </aside>
      {elegida && (
        <div className="cmp-detalle-envoltura">
          <Detalle c={elegida} onIrA={onIrA} onRecompilada={onSeleccion} onPedirAyuda={onPedirAyuda} />
          {!esActiva(elegida.estado) && (
            <button className="peligro cmp-borrar" onClick={() => void borrar(elegida)}>
              <IconoBasura /> {elegida.artefacto && !elegida.artefacto.borrado ? 'Borrar artefacto' : 'Quitar del historial'}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
