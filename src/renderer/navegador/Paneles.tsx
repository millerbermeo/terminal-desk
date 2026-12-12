import { useEffect, useMemo, useState } from 'react'
import { BUSCADORES, diaDeVisita, type Buscador, type DescargaNavegador, type Marcador, type ServidorLocal, type Sugerencia, type Visita } from '@shared/navegador'
import { IconoEstrella } from '../components/Iconos'
import { confirmar } from '../confirmar'
import { cadaVisible } from '../sondeo'
import { borrarHistorial, fijarBarraMarcadores, fijarBuscador, guardarMarcadores, quitarVisitas } from './almacen'
import { IcAbajo, IcArriba, IcCarpeta, IcCerrar, IcGlobo, IcLupa, IcPausa, IcPlay, IcReloj } from './iconos'

/** Abrir una dirección: en la pestaña actual o, con Ctrl/clic central, en una nueva. */
export type Abrir = (url: string, nueva?: boolean) => void

const sinEsquema = (u: string): string => u.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '')
const quiereNueva = (e: React.MouseEvent): boolean => e.ctrlKey || e.metaKey || e.button === 1

const tamano = (b: number): string =>
  b < 1024 ? `${b} B` : b < 1024 ** 2 ? `${(b / 1024).toFixed(0)} KB` : b < 1024 ** 3 ? `${(b / 1024 ** 2).toFixed(1)} MB` : `${(b / 1024 ** 3).toFixed(2)} GB`

/** Inicial del sitio en un círculo (los marcadores no guardan icono). */
export function Inicial({ url }: { url: string }) {
  const host = sinEsquema(url).split(/[/:]/)[0] ?? '?'
  const letra = (host.replace(/^\d+\.\d+\.\d+\.\d+$/, '#')[0] ?? '?').toUpperCase()
  let h = 0
  for (const c of host) h = (h * 31 + c.charCodeAt(0)) % 360
  return (
    <span className="nav-inicial" style={{ background: `hsl(${h} 45% 38%)` }} aria-hidden="true">
      {letra}
    </span>
  )
}

function Enlace({ url, titulo, abrir, extra }: { url: string; titulo: string; abrir: Abrir; extra?: React.ReactNode }) {
  return (
    <div className="nav-enlace">
      <button
        type="button"
        className="nav-enlace-principal"
        title={url}
        onClick={(e) => abrir(url, quiereNueva(e))}
        onAuxClick={(e) => e.button === 1 && abrir(url, true)}
      >
        <Inicial url={url} />
        <span className="nav-enlace-textos">
          <strong>{titulo || sinEsquema(url)}</strong>
          <small>{sinEsquema(url)}</small>
        </span>
      </button>
      {extra}
    </div>
  )
}

/** Página de una pestaña nueva: servidores locales en marcha, marcadores y lo visitado hace poco. */
export function Inicio({ marcadores, historial, abrir }: { marcadores: Marcador[]; historial: Visita[]; abrir: Abrir }) {
  const [servidores, setServidores] = useState<ServidorLocal[] | null>(null)
  useEffect(() => {
    let vigente = true
    const buscar = (): void => void window.api.navegador.puertos().then((s) => vigente && setServidores(s), () => undefined)
    buscar()
    const parar = cadaVisible(buscar, 6000)
    return () => {
      vigente = false
      parar()
    }
  }, [])
  const recientes = historial.slice(0, 8)
  return (
    <div className="nav-inicio">
      <div className="nav-inicio-contenido">
        <h1>Pestaña nueva</h1>
        <p className="nav-inicio-ayuda">Escribe una dirección (localhost:3000, 5173, ejemplo.com) o lo que quieras buscar en la barra de arriba.</p>
        <section>
          <h2>Servidores locales {servidores && <small>{servidores.length}</small>}</h2>
          {servidores === null ? (
            <p className="nav-vacio">Buscando…</p>
          ) : servidores.length === 0 ? (
            <p className="nav-vacio">No hay ninguno en marcha. Arranca tu proyecto (por ejemplo, pnpm dev) y aparecerá aquí.</p>
          ) : (
            <div className="nav-rejilla">
              {servidores.map((s) => (
                <Enlace key={s.url} url={s.url} titulo={s.titulo ?? `Puerto ${s.puerto}`} abrir={abrir} />
              ))}
            </div>
          )}
        </section>
        {marcadores.length > 0 && (
          <section>
            <h2>
              Marcadores <small>{marcadores.length}</small>
            </h2>
            <div className="nav-rejilla">
              {marcadores.slice(0, 24).map((m) => (
                <Enlace key={m.url} url={m.url} titulo={m.titulo} abrir={abrir} />
              ))}
            </div>
          </section>
        )}
        {recientes.length > 0 && (
          <section>
            <h2>Visitado hace poco</h2>
            <div className="nav-rejilla">
              {recientes.map((v) => (
                <Enlace key={v.url} url={v.url} titulo={v.titulo} abrir={abrir} />
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  )
}

/** Desplegable de la barra de direcciones. `-1` = la primera opción es lo escrito tal cual. */
export function ListaSugerencias({ texto, lista, elegida, abrir, buscador }: { texto: string; lista: Sugerencia[]; elegida: number; abrir: Abrir; buscador: Buscador }) {
  return (
    <div className="nav-sugerencias" role="listbox" aria-label="Sugerencias">
      <button type="button" role="option" aria-selected={elegida === -1} className={elegida === -1 ? 'elegida' : ''} onMouseDown={(e) => (e.preventDefault(), abrir(texto, quiereNueva(e)))}>
        <IcLupa t={14} />
        <span className="nav-sug-texto">
          <strong>{texto}</strong>
          <small>{/[\s]/.test(texto.trim()) || !/[./:]/.test(texto) ? `Buscar con ${BUSCADORES[buscador].nombre}` : 'Ir a la dirección'}</small>
        </span>
      </button>
      {lista.map((s, i) => (
        <button
          type="button"
          role="option"
          aria-selected={elegida === i}
          key={s.url}
          className={elegida === i ? 'elegida' : ''}
          onMouseDown={(e) => (e.preventDefault(), abrir(s.url, quiereNueva(e)))}
        >
          {s.tipo === 'marcador' ? <IconoEstrella llena /> : <IcReloj />}
          <span className="nav-sug-texto">
            <strong>{s.titulo || sinEsquema(s.url)}</strong>
            <small>{sinEsquema(s.url)}</small>
          </span>
        </button>
      ))}
    </div>
  )
}

function Cajon({ titulo, cerrar, children, acciones }: { titulo: string; cerrar: () => void; children: React.ReactNode; acciones?: React.ReactNode }) {
  return (
    <aside className="nav-cajon" role="dialog" aria-label={titulo}>
      <header>
        <h2>{titulo}</h2>
        {acciones}
        <button type="button" className="icono" onClick={cerrar} title="Cerrar (Esc)" aria-label="Cerrar">
          <IcCerrar t={16} />
        </button>
      </header>
      <div className="nav-cajon-cuerpo">{children}</div>
    </aside>
  )
}

export function PanelHistorial({ historial, abrir, cerrar, alBorrarDatos }: { historial: Visita[]; abrir: Abrir; cerrar: () => void; alBorrarDatos: () => void }) {
  const [q, setQ] = useState('')
  const grupos = useMemo(() => {
    const t = q.trim().toLowerCase()
    const filtradas = t ? historial.filter((v) => `${v.titulo} ${v.url}`.toLowerCase().includes(t)) : historial
    const ahora = Date.now()
    const g = new Map<string, Visita[]>()
    for (const v of filtradas.slice(0, 600)) {
      const d = diaDeVisita(v.ultima, ahora)
      g.set(d, [...(g.get(d) ?? []), v])
    }
    return [...g.entries()]
  }, [historial, q])
  const borrarTodo = async (): Promise<void> => {
    if (await confirmar({ titulo: 'Borrar el historial', texto: 'Se quitan todas las visitas de este navegador. Las cookies y sesiones iniciadas no cambian (para eso, «Borrar datos de navegación» en el menú).', etiqueta: 'Borrar historial', tono: 'peligro' }))
      borrarHistorial()
  }
  return (
    <Cajon
      titulo="Historial"
      cerrar={cerrar}
      acciones={
        <>
          <button type="button" onClick={alBorrarDatos}>Datos de navegación…</button>
          <button type="button" className="peligro" disabled={!historial.length} onClick={() => void borrarTodo()}>
            Borrar historial
          </button>
        </>
      }
    >
      <div className="nav-cajon-busca">
        <IcLupa t={14} />
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar en el historial" aria-label="Buscar en el historial" />
      </div>
      {grupos.length === 0 && <p className="nav-vacio">{q ? 'Nada coincide.' : 'Aún no hay visitas.'}</p>}
      {grupos.map(([dia, visitas]) => (
        <section key={dia} className="nav-dia">
          <h3>{dia}</h3>
          {visitas.map((v) => (
            <Enlace
              key={v.url}
              url={v.url}
              titulo={v.titulo}
              abrir={abrir}
              extra={
                <span className="nav-enlace-meta">
                  <time>{new Date(v.ultima).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })}</time>
                  <button type="button" className="icono" title="Quitar del historial" aria-label="Quitar del historial" onClick={() => quitarVisitas([v.url])}>
                    <IcCerrar t={12} />
                  </button>
                </span>
              }
            />
          ))}
        </section>
      ))}
    </Cajon>
  )
}

const ETIQUETA_DESCARGA: Record<DescargaNavegador['estado'], string> = {
  en_curso: 'Descargando',
  pausada: 'En pausa',
  completada: 'Completada',
  cancelada: 'Cancelada',
  fallida: 'Falló'
}

export function PanelDescargas({ descargas, operar, cerrar }: { descargas: DescargaNavegador[]; operar: (id: number, op: 'abrir' | 'carpeta' | 'cancelar' | 'pausar' | 'reanudar' | 'quitar') => void; cerrar: () => void }) {
  return (
    <Cajon titulo="Descargas" cerrar={cerrar}>
      {descargas.length === 0 && <p className="nav-vacio">Lo que descargues aparece aquí. Se guarda en tu carpeta de descargas.</p>}
      {descargas.map((d) => {
        const vivo = d.estado === 'en_curso' || d.estado === 'pausada'
        const pct = d.total > 0 ? Math.min(100, Math.round((d.recibidos / d.total) * 100)) : undefined
        return (
          <div key={d.id} className={`nav-descarga ${d.estado}`}>
            <button type="button" className="nav-descarga-nombre" disabled={d.estado !== 'completada'} onClick={() => operar(d.id, 'abrir')} title={d.estado === 'completada' ? `Abrir ${d.ruta}` : d.ruta}>
              {d.nombre}
            </button>
            <small>
              {ETIQUETA_DESCARGA[d.estado]}
              {vivo ? ` · ${tamano(d.recibidos)}${d.total ? ` de ${tamano(d.total)}` : ''}` : d.estado === 'completada' ? ` · ${tamano(d.recibidos)}` : ''} · {sinEsquema(d.url).split('/')[0]}
            </small>
            {vivo && (
              <div className="nav-progreso-descarga" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                <span style={pct === undefined ? undefined : { width: `${pct}%` }} className={pct === undefined ? 'indeterminado' : ''} />
              </div>
            )}
            <span className="nav-descarga-acciones">
              {d.estado === 'en_curso' && (
                <button type="button" className="icono" title="Pausar" aria-label="Pausar" onClick={() => operar(d.id, 'pausar')}>
                  <IcPausa />
                </button>
              )}
              {(d.estado === 'pausada' || d.estado === 'fallida') && (
                <button type="button" className="icono" title="Reanudar" aria-label="Reanudar" onClick={() => operar(d.id, 'reanudar')}>
                  <IcPlay />
                </button>
              )}
              <button type="button" className="icono" title="Mostrar en la carpeta" aria-label="Mostrar en la carpeta" onClick={() => operar(d.id, 'carpeta')}>
                <IcCarpeta />
              </button>
              <button type="button" className="icono" title={vivo ? 'Cancelar' : 'Quitar de la lista (el archivo se queda)'} aria-label={vivo ? 'Cancelar' : 'Quitar de la lista'} onClick={() => operar(d.id, vivo ? 'cancelar' : 'quitar')}>
                <IcCerrar t={14} />
              </button>
            </span>
          </div>
        )
      })}
    </Cajon>
  )
}

export function PanelMarcadores({ marcadores, abrir, cerrar }: { marcadores: Marcador[]; abrir: Abrir; cerrar: () => void }) {
  const [editando, setEditando] = useState<string | null>(null)
  const [titulo, setTitulo] = useState('')
  const mover = (i: number, paso: number): void => {
    const j = i + paso
    if (j < 0 || j >= marcadores.length) return
    const m = [...marcadores]
    ;[m[i], m[j]] = [m[j]!, m[i]!]
    guardarMarcadores(m)
  }
  const guardarTitulo = (url: string): void => {
    guardarMarcadores(marcadores.map((m) => (m.url === url ? { ...m, titulo: titulo.trim().slice(0, 300) } : m)))
    setEditando(null)
  }
  return (
    <Cajon titulo="Marcadores" cerrar={cerrar}>
      {marcadores.length === 0 && <p className="nav-vacio">Pulsa la estrella de la barra (o Ctrl+D) para guardar la página que estás viendo.</p>}
      {marcadores.map((m, i) =>
        editando === m.url ? (
          <form key={m.url} className="nav-marcador-editar" onSubmit={(e) => (e.preventDefault(), guardarTitulo(m.url))}>
            <input autoFocus value={titulo} onChange={(e) => setTitulo(e.target.value)} aria-label="Nombre del marcador" onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setEditando(null))} />
            <button type="submit" className="primario">Guardar</button>
          </form>
        ) : (
          <Enlace
            key={m.url}
            url={m.url}
            titulo={m.titulo}
            abrir={abrir}
            extra={
              <span className="nav-enlace-meta">
                <button type="button" className="icono" title="Subir" aria-label="Subir" disabled={i === 0} onClick={() => mover(i, -1)}>
                  <IcArriba />
                </button>
                <button type="button" className="icono" title="Bajar" aria-label="Bajar" disabled={i === marcadores.length - 1} onClick={() => mover(i, 1)}>
                  <IcAbajo />
                </button>
                <button type="button" onClick={() => (setEditando(m.url), setTitulo(m.titulo))}>
                  Renombrar
                </button>
                <button type="button" className="icono" title="Quitar marcador" aria-label="Quitar marcador" onClick={() => guardarMarcadores(marcadores.filter((x) => x.url !== m.url))}>
                  <IcCerrar t={12} />
                </button>
              </span>
            }
          />
        )
      )}
    </Cajon>
  )
}

export interface OpcionesMenu {
  zoom: number
  barraMarcadores: boolean
  buscador: Buscador
  hayCerradas: boolean
  hayPagina: boolean
  hacer: (o: 'nueva' | 'reabrir' | 'historial' | 'descargas' | 'marcadores' | 'buscar' | 'imprimir' | 'zoom-mas' | 'zoom-menos' | 'zoom-normal' | 'externo' | 'devtools' | 'datos') => void
}

/** Menú «⋯» de la cabecera. */
export function MenuNavegador({ zoom, barraMarcadores, buscador, hayPagina, hacer }: OpcionesMenu) {
  const item = (texto: string, o: Parameters<OpcionesMenu['hacer']>[0], atajo?: string, deshabilitado = false) => (
    <button type="button" role="menuitem" disabled={deshabilitado} onClick={() => hacer(o)}>
      <span>{texto}</span>
      {atajo && <kbd>{atajo}</kbd>}
    </button>
  )
  return (
    <div className="nav-menu" role="menu" aria-label="Menú del navegador">
      {item('Pestaña nueva', 'nueva', 'Ctrl T')}
      {item('Reabrir pestaña cerrada', 'reabrir', 'Ctrl ⇧ T')}
      <hr />
      {item('Historial', 'historial', 'Ctrl H')}
      {item('Descargas', 'descargas', 'Ctrl J')}
      {item('Marcadores', 'marcadores')}
      <button type="button" role="menuitemcheckbox" aria-checked={barraMarcadores} onClick={() => fijarBarraMarcadores(!barraMarcadores)}>
        <span>{barraMarcadores ? '✓ ' : ''}Mostrar barra de marcadores</span>
        <kbd>Ctrl ⇧ B</kbd>
      </button>
      <hr />
      <div className="nav-menu-zoom">
        <span>Zoom</span>
        <button type="button" className="icono" aria-label="Reducir" disabled={!hayPagina} onClick={() => hacer('zoom-menos')}>
          −
        </button>
        <button type="button" className="nav-menu-zoom-valor" disabled={!hayPagina} title="Restablecer (Ctrl 0)" onClick={() => hacer('zoom-normal')}>
          {Math.round(zoom * 100)} %
        </button>
        <button type="button" className="icono" aria-label="Ampliar" disabled={!hayPagina} onClick={() => hacer('zoom-mas')}>
          +
        </button>
      </div>
      {item('Buscar en la página', 'buscar', 'Ctrl F', !hayPagina)}
      {item('Imprimir…', 'imprimir', 'Ctrl P', !hayPagina)}
      {item('Herramientas de desarrollo', 'devtools', 'F12', !hayPagina)}
      {item('Abrir en el navegador del sistema', 'externo', undefined, !hayPagina)}
      <hr />
      <div className="nav-menu-buscador" role="group" aria-label="Buscador">
        <span>Buscar con</span>
        {(Object.keys(BUSCADORES) as Buscador[]).map((b) => (
          <button type="button" key={b} role="menuitemradio" aria-checked={buscador === b} className={buscador === b ? 'activo' : ''} onClick={() => fijarBuscador(b)}>
            {BUSCADORES[b].nombre}
          </button>
        ))}
      </div>
      <hr />
      {item('Borrar datos de navegación…', 'datos')}
    </div>
  )
}

export { IcGlobo }
