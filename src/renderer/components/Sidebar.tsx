import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { trabajandoAhora, type AvisoEquipo, type PendienteClonar } from '@shared/equipos'
import { proyectosConNombreRepetido, type DatosProyectos, type Proyecto, type ProveedorEstado } from '@shared/modelos'
import { grupoEnBarra } from '../github/pendientes'
import { sinRaiz } from '../raizGrupo'
import logo from '../assets/logo.png'
import { useChat } from '../chat/almacen'
import { IndicadorCompilaciones } from '../compilaciones/Indicador'
import { resumenVideosActivos, useVideos } from '../videos/almacen'
import { IconoMartillo } from '../compilaciones/Iconos'
import { IconoCarpeta, IconoAbrirTodas, IconoCandado, IconoChevron, IconoChispa, IconoEngranaje, IconoApi, IconoBuscar, IconoChat, IconoGitHub, IconoCelular, IconoEscudo, IconoGlobo, IconoInicio, IconoLibro, IconoMas, IconoMonitor, IconoNota, IconoNube, IconoPanelLateral, IconoRama, IconoRayo, IconoTareas, IconoTeclado, IconoUsuario } from './Iconos'

interface Props {
  datos: DatosProyectos
  onAbrir: (p: Proyecto) => void
  /** clave de grupo, nombre y proyectos: abre (o enfoca) la pestaña de ese grupo */
  onAbrirGrupo: (clave: string, nombre: string, p: Proyecto[]) => void
  abiertos: Set<string> // claves de grupo con pestaña abierta
  terminalesPorProyecto: Record<string, number> // terminales abiertas de cada proyecto
  caidos: ReadonlySet<string> // proyectos cuya carpeta de red (SSH…) no responde
  onNueva: () => void
  onMulti: () => void
  /** Diálogo nativo para elegir carpetas y agregarlas como proyectos. */
  onAbrirCarpeta: () => void
  /** Formulario para escribir o pegar una ruta. */
  onAgregarRuta: () => void
  proveedores: ProveedorEstado[]
  onAbrirConProveedor: (p: Proyecto, prov: ProveedorEstado) => void
  vista: Vista
  onVista: (v: Vista) => void
  /** Confirmaciones que el asistente está esperando (insignia en el acceso al asistente). */
  pendientesAsistente: number
  /** Abre una celda del proyecto con el asistente integrado. */
  onAbrirAsistente: (p: Proyecto) => void
  /** Abre los comandos de arranque del proyecto. */
  onArranque: (p: Proyecto) => void
  /** Proyectos con algún comando de arranque en marcha (para el indicador). */
  enMarcha: ReadonlySet<string>
  /** Servicios abiertos en la sección «Servicios» (insignia del acceso). */
  serviciosActivos: number
  /** Cuenta con la que se entró al servidor; abre su panel (contraseña, cerrar sesión). */
  email?: string
  onCuenta: () => void
  /** Sin PIN configurado no llega y no se muestra el botón. */
  onBloquear?: () => void
  /** Abre el modal de notas de la cuenta. */
  onNotas: () => void
  /** Proyectos de la cuenta que aún no tienen carpeta en este equipo: solo se listan aquí con `verSinEnlazar`. */
  pendientes: PendienteClonar[]
  /** Otros equipos con trabajo sin subir, por id de proyecto: se marca el proyecto en la lista. */
  avisosPorProyecto: Record<string, AvisoEquipo[]>
  verSinEnlazar: boolean
  /** Ya llegó la lista de proyectos (antes, una barra vacía no significa que no haya). */
  proyectosCargados: boolean
  /** Abre la sección de «Configurar proyectos» para clonarlos o enlazarlos. */
  onSinEnlazar: (id?: string) => void
}

interface ItemNav {
  vista: Vista
  icono: ReactNode
  texto: string
  titulo?: string
}

const IconoVideo = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="2.5" y="5" width="14" height="14" rx="2.5" />
    <path d="m16.5 10 5-3v10l-5-3z" />
  </svg>
)
const IconoInfoChico = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9" />
    <path d="M12 16v-4M12 8h.01" />
  </svg>
)

const NAV: { grupo: string; items: ItemNav[] }[] = [
  {
    grupo: 'Herramientas',
    items: [
      { vista: 'servicios', icono: <IconoRayo />, texto: 'Servicios', titulo: 'Los comandos de arranque de tus proyectos en marcha (API, frontend, base de datos…), cada uno en su terminal' },
      { vista: 'asistente', icono: <IconoChispa />, texto: 'Asistente' },
      { vista: 'tareas', icono: <IconoTareas />, texto: 'Tareas' },
      { vista: 'chat', icono: <IconoChat />, texto: 'Chat', titulo: 'Chat con otras cuentas: mensajes, archivos, notas de voz y llamadas' },
      { vista: 'versiones', icono: <IconoRama />, texto: 'Versiones' },
      { vista: 'compilaciones', icono: <IconoMartillo />, texto: 'Compilaciones', titulo: 'Compilar apps móviles (Expo y React Native) para Android e iOS, instalarlas y gestionar el espacio' },
      { vista: 'videos', icono: <IconoVideo />, texto: 'Videos', titulo: 'Tutoriales en video de cualquier app: grabar, narrar y exportar a MP4' },
      { vista: 'api', icono: <IconoApi />, texto: 'Cliente API' },
      { vista: 'navegador', icono: <IconoGlobo />, texto: 'Navegador' },
      { vista: 'controlar-pc', icono: <IconoMonitor />, texto: 'Controlar otro PC', titulo: 'Maneja desde aquí otro PC tuyo con Odesk abierto: su Asistente, proyectos, terminales y archivos' }
    ]
  },
  {
    grupo: 'Ajustes',
    items: [
      { vista: 'github', icono: <IconoGitHub />, texto: 'GitHub', titulo: 'Tu cuenta de GitHub: perfil, permisos, organizaciones, repositorios y lo pendiente' },
      { vista: 'remoto', icono: <IconoCelular />, texto: 'Control desde el celular', titulo: 'Manejar este equipo y su Asistente desde el celular, desde el navegador o desde el Odesk de otro PC' },
      { vista: 'acceso', icono: <IconoEscudo />, texto: 'Acceso del Asistente', titulo: 'Dónde puede escribir el Asistente fuera del proyecto, comandos aislados y copias de respaldo' },
      { vista: 'ngrok', icono: <IconoGlobo />, texto: 'ngrok', titulo: 'Cuentas de ngrok para publicar tus servicios en internet' },
      { vista: 'agentes', icono: <IconoChispa />, texto: 'Skills', titulo: 'Skills de Claude Code por grupo o proyecto (los subagentes los crea Claude solo)' },
      { vista: 'proveedores', icono: <IconoChispa />, texto: 'Proveedores de IA' },
      { vista: 'config', icono: <IconoEngranaje />, texto: 'Configurar proyectos' },
      { vista: 'rendimiento', icono: <IconoRayo />, texto: 'Rendimiento', titulo: 'Modo ahorro: menos procesador, tarjeta gráfica y memoria en equipos justos' },
      { vista: 'guia', icono: <IconoLibro />, texto: 'Guía de la app', titulo: 'Qué trae la app, para qué sirve cada herramienta y cómo se usa' },
      { vista: 'atajos', icono: <IconoTeclado />, texto: 'Atajos de teclado', titulo: 'Todos los atajos de teclado (F1)' },
      { vista: 'acerca', icono: <IconoInfoChico />, texto: 'Acerca de', titulo: 'Acerca de Odesk Code y licencias de terceros (FFmpeg)' }
    ]
  }
]

const CLAVE_MINI = 'odesk.sidebar.mini'
const CLAVE_NAV = 'odesk.sidebar.nav-cerrados'
const ESTRECHO = '(max-width: 760px)'

/** Barra lateral compacta (solo iconos): a mano, o sola cuando la ventana es estrecha. */
function useBarraCompacta(): [boolean, boolean, () => void] {
  const [manual, setManual] = useState(() => {
    try {
      return localStorage.getItem(CLAVE_MINI) === '1'
    } catch {
      return false
    }
  })
  const [estrecho, setEstrecho] = useState(() => window.matchMedia(ESTRECHO).matches)
  useEffect(() => {
    const mq = window.matchMedia(ESTRECHO)
    const alCambiar = (e: MediaQueryListEvent): void => setEstrecho(e.matches)
    mq.addEventListener('change', alCambiar)
    return () => mq.removeEventListener('change', alCambiar)
  }, [])
  const alternar = (): void =>
    setManual((m) => {
      try {
        localStorage.setItem(CLAVE_MINI, m ? '0' : '1')
      } catch {
        // sin almacenamiento: solo dura esta sesión
      }
      return !m
    })
  return [manual || estrecho, estrecho, alternar]
}

export type Vista = 'inicio' | 'chat' | 'terminales' | 'servicios' | 'config' | 'github' | 'remoto' | 'controlar-pc' | 'acceso' | 'ngrok' | 'proveedores' | 'agentes' | 'asistente' | 'tareas' | 'versiones' | 'compilaciones' | 'videos' | 'rendimiento' | 'acerca' | 'api' | 'navegador' | 'guia' | 'atajos'

interface MenuIA {
  proyecto: Proyecto
  top: number
  left: number
}

export function Sidebar({ datos, onAbrir, onAbrirGrupo, abiertos, terminalesPorProyecto, caidos, onNueva, onMulti, onAbrirCarpeta, onAgregarRuta, proveedores, onAbrirConProveedor, vista, onVista, pendientesAsistente, onAbrirAsistente, onArranque, enMarcha, serviciosActivos, email, onCuenta, onBloquear, onNotas, pendientes, avisosPorProyecto, verSinEnlazar, proyectosCargados, onSinEnlazar }: Props) {
  const chatNoLeidos = useChat().noLeidos
  const videosActivos = resumenVideosActivos(useVideos())
  const [cerrados, setCerrados] = useState<Set<string>>(new Set())
  const [menu, setMenu] = useState<MenuIA | null>(null)
  const [compacta, forzada, alternarCompacta] = useBarraCompacta()
  const [filtro, setFiltro] = useState('')
  const [soloMovilesPedido, setSoloMoviles] = useState(false)
  // En la barra compacta el botón del filtro no se ve: no se aplica, para no esconder proyectos sin que se sepa por qué.
  const soloMoviles = soloMovilesPedido && !compacta
  const pie = useRef<HTMLElement>(null)
  // grupos de navegación plegados (se recuerda): deja más sitio a la lista de proyectos; el grupo de la vista abierta nunca se oculta
  const [navCerrados, setNavCerrados] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(CLAVE_NAV) ?? '[]') as string[])
    } catch {
      return new Set()
    }
  })
  const alternarNav = (grupo: string): void =>
    setNavCerrados((c) => {
      const n = new Set(c)
      if (!n.delete(grupo)) n.add(grupo)
      try {
        localStorage.setItem(CLAVE_NAV, JSON.stringify([...n]))
      } catch {
        // sin almacenamiento: solo dura esta sesión
      }
      return n
    })

  // El menú de abajo tiene su propio scroll (con la ventana baja no cabe entero): la herramienta abierta siempre queda a la vista.
  useEffect(() => {
    pie.current?.querySelector('.item-config.activo')?.scrollIntoView({ block: 'nearest' })
  }, [vista])

  useEffect(() => {
    if (!menu) return
    const cerrar = (): void => setMenu(null)
    const tecla = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') cerrar()
    }
    window.addEventListener('mousedown', cerrar)
    window.addEventListener('keydown', tecla)
    window.addEventListener('blur', cerrar)
    return () => {
      window.removeEventListener('mousedown', cerrar)
      window.removeEventListener('keydown', tecla)
      window.removeEventListener('blur', cerrar)
    }
  }, [menu])
  const sinGrupo = datos.proyectos.filter((p) => !p.grupo || !datos.grupos.some((g) => g.id === p.grupo))
  const repetidos = useMemo(() => proyectosConNombreRepetido(datos.proyectos), [datos.proyectos])
  // Lo que no tiene carpeta aquí no se lista (se clona o enlaza en «Configurar proyectos»), salvo que se pida: entonces va en SU grupo de la cuenta.
  const faltan = verSinEnlazar ? pendientes : []
  const faltanSinGrupo = faltan.filter((p) => !p.grupoId || !datos.grupos.some((g) => g.id === p.grupoId))
  const grupos = datos.grupos
    .map((g) => ({ ...g, proyectos: sinRaiz(datos.proyectos.filter((p) => p.grupo === g.id)) }))
    .filter((g) => grupoEnBarra({ proyectos: g.proyectos.length, abierto: abiertos.has(g.id), verSinEnlazar }))
  const vacia = proyectosCargados && grupos.length === 0 && sinGrupo.length === 0 && faltanSinGrupo.length === 0

  const alternar = (id: string): void =>
    setCerrados((c) => {
      const n = new Set(c)
      if (!n.delete(id)) n.add(id)
      return n
    })

  const q = filtro.trim().toLowerCase()
  const filtrando = !!q || soloMoviles
  const sinMoviles = soloMoviles && !vacia && !datos.proyectos.some((p) => p.movil) && !faltan.some((p) => p.movil)
  const seccion = (id: string, nombre: string, todos: Proyecto[], faltan: PendienteClonar[] = []) => {
    const pasa = (p: { nombre: string; movil?: boolean }): boolean => (!q || p.nombre.toLowerCase().includes(q)) && (!soloMoviles || p.movil === true)
    const proyectos = filtrando ? todos.filter(pasa) : todos
    const sinCarpeta = filtrando ? faltan.filter(pasa) : faltan
    if (filtrando && proyectos.length === 0 && sinCarpeta.length === 0) return null
    return (
    <section key={id} className={cerrados.has(id) && !filtrando ? 'cerrada' : ''}>
      <div className="seccion-cab">
        <button className="seccion-toggle" onClick={() => alternar(id)} aria-expanded={!cerrados.has(id)}>
          <span className="chevron"><IconoChevron /></span>
          <span className="seccion-nombre">{nombre}</span>
          {abiertos.has(id) && <span className="punto-abierto" title="Pestaña abierta" />}
          <span className="contador">{proyectos.length}</span>
        </button>
        <button
          className="icono abrir-todas"
          disabled={proyectos.length === 0}
          title={abiertos.has(id) ? 'Ir a la pestaña de este grupo' : `Abrir ${proyectos.length} terminal${proyectos.length === 1 ? '' : 'es'} en una pestaña nueva (una por proyecto)`}
          aria-label={`Abrir una terminal por cada proyecto de ${nombre}`}
          onClick={() => onAbrirGrupo(id, nombre, proyectos)}
        >
          <IconoAbrirTodas />
        </button>
      </div>
      <div className="seccion-cuerpo">
        <ul>
          {proyectos.map((p) => (
            <li key={p.id}>
              <div className="fila-proyecto">
                <button className={`item${repetidos.has(p.id) ? ' nombre-repetido' : ''}`} title={repetidos.has(p.id) ? `${p.ruta}\nNombre repetido: edítalo en Configurar proyectos (Editar)` : p.ruta} onClick={() => onAbrir(p)}>
                  <IconoCarpeta />
                  <span className="item-nombre">{p.nombre}</span>
                  {repetidos.has(p.id) && <span className="chip chip-repetido">repetido</span>}
                  {caidos.has(p.id) && <span className="chip chip-repetido" title="La carpeta está en un montaje de red (SSH) que no responde">sin conexión</span>}
                  {avisosPorProyecto[p.id]?.length > 0 && (
                    <span
                      className={`aviso-equipo${avisosPorProyecto[p.id]!.some((a) => trabajandoAhora(a)) ? ' vivo' : ''}`}
                      title={avisosPorProyecto[p.id]!.map((a) => `${a.equipo}: ${[a.cambios > 0 ? `${a.cambios} sin guardar` : '', a.adelante > 0 ? `${a.adelante} sin enviar` : ''].filter(Boolean).join(', ')}${a.rama ? ` (${a.rama})` : ''}`).join('\n')}
                    />
                  )}
                  {terminalesPorProyecto[p.id] > 0 && (
                    <span
                      key={terminalesPorProyecto[p.id]}
                      className="insignia"
                      title={`${terminalesPorProyecto[p.id]} terminal${terminalesPorProyecto[p.id] === 1 ? '' : 'es'} abierta${terminalesPorProyecto[p.id] === 1 ? '' : 's'}`}
                    >
                      {terminalesPorProyecto[p.id]}
                    </span>
                  )}
                </button>
                <button
                  className={`icono abrir-arranque${enMarcha.has(p.id) ? ' en-marcha' : ''}`}
                  title={enMarcha.has(p.id) ? 'Comandos de arranque (hay servicios en marcha)' : 'Comandos de arranque'}
                  aria-label={`Comandos de arranque de ${p.nombre}`}
                  onClick={() => onArranque(p)}
                >
                  <IconoRayo />
                </button>
                <button
                  className="icono abrir-ia"
                  title="Abrir con un proveedor de IA"
                  aria-label={`Abrir ${p.nombre} con un proveedor de IA`}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect()
                    setMenu({ proyecto: p, top: r.bottom + 4, left: r.left })
                  }}
                >
                  <IconoChispa />
                </button>
              </div>
            </li>
          ))}
          {sinCarpeta.map((p) => (
            <li key={`pend-${p.id}`}>
              <button
                className="item item-pendiente"
                title={`${p.nombre}: ya está en este grupo de tu cuenta pero aún no tiene carpeta en este equipo. Clic para ${p.repo ? 'clonarlo o enlazar su carpeta' : 'enlazar su carpeta'}.`}
                onClick={() => onSinEnlazar(p.id)}
              >
                <IconoNube />
                <span className="item-nombre">{p.nombre}</span>
                <span className="chip item-clonar">{p.repo ? 'clonar' : 'enlazar'}</span>
              </button>
            </li>
          ))}
          {proyectos.length === 0 && sinCarpeta.length === 0 && <li className="item-vacio">Sin proyectos</li>}
        </ul>
      </div>
    </section>
    )
  }

  return (
    <aside className={`sidebar${compacta ? ' compacta' : ''}`}>
      <header className="marca">
        <img className="logo" src={logo} alt="Odesk Code" />
        <h1>Odesk Code</h1>
        <button
          className="icono sidebar-toggle"
          onClick={alternarCompacta}
          disabled={forzada}
          title={compacta ? 'Expandir la barra lateral' : 'Contraer la barra lateral'}
          aria-label={compacta ? 'Expandir la barra lateral' : 'Contraer la barra lateral'}
          aria-pressed={compacta}
        >
          <IconoPanelLateral />
        </button>
      </header>
      <div className="acciones">
        <button className="btn-nueva" onClick={onNueva} title="Nueva terminal" aria-label="Nueva terminal">
          <IconoMas /> <span className="txt">Nueva terminal</span>
        </button>
        <button className="accion-icono" onClick={onMulti} title="Multiproyecto: abrir una pestaña con terminales de 2 o más proyectos" aria-label="Terminal multiproyecto">
          <IconoAbrirTodas />
        </button>
      </div>
      <button className={`item item-config item-inicio${vista === 'inicio' ? ' activo' : ''}`} onClick={() => onVista('inicio')} title="Resumen general: tareas, cambios, servicios y consumo de IA" aria-current={vista === 'inicio' ? 'page' : undefined}>
        <span className="item-icono"><IconoInicio /></span>
        <span className="txt">Inicio</span>
      </button>
      <button className="item item-config item-notas" onClick={onNotas} title="Notas de tu cuenta: las mismas en todos tus equipos y en el celular (Ctrl+Shift+O)">
        <span className="item-icono"><IconoNota /></span>
        <span className="txt">Notas</span>
      </button>
      <div className="proyectos-cab">
        <span className="nav-etiqueta">Proyectos</span>
        <button className="icono" onClick={onAbrirCarpeta} title="Abrir carpeta: elegirla con el explorador de archivos y agregarla como proyecto" aria-label="Abrir carpeta">
          <IconoCarpeta />
        </button>
        <button className="icono" onClick={onAgregarRuta} title="Agregar ruta: escribir o pegar la ruta de un proyecto (con autocompletado)" aria-label="Agregar ruta">
          <IconoMas />
        </button>
      </div>
      <div className="buscar con-filtro">
        <IconoBuscar />
        <input
          type="search"
          value={filtro}
          onChange={(e) => setFiltro(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && setFiltro('')}
          placeholder="Filtrar proyectos…"
          aria-label="Filtrar proyectos"
          spellCheck={false}
        />
        <button
          type="button"
          className="icono filtro-movil"
          aria-pressed={soloMovilesPedido}
          aria-label="Ver solo los proyectos móviles"
          title={soloMovilesPedido ? 'Viendo solo los proyectos móviles: clic para verlos todos' : 'Ver solo los proyectos móviles (se marcan en Configurar proyectos)'}
          onClick={() => setSoloMoviles((v) => !v)}
        >
          <IconoCelular />
        </button>
      </div>
      <nav className="lista">
        {grupos.map((g) =>
          seccion(g.id, g.nombre, g.proyectos, faltan.filter((p) => p.grupoId === g.id))
        )}
        {(sinGrupo.length > 0 || faltanSinGrupo.length > 0) && seccion('__sin-grupo__', 'Sin grupo', sinGrupo, faltanSinGrupo)}
        {sinMoviles && <div className="item-vacio">Ningún proyecto está marcado como móvil. Márcalo en «Configurar proyectos».</div>}
        {vacia && (
          <div className="item-vacio">
            Ningún proyecto en este equipo.
            {pendientes.length > 0 && (
              <button className="lista-enlazar" onClick={() => onSinEnlazar()}>
                Clonar o enlazar {pendientes.length === 1 ? 'el de tu cuenta' : `los ${pendientes.length} de tu cuenta`}
              </button>
            )}
          </div>
        )}
      </nav>
      <footer ref={pie}>
        {NAV.map((g) => (
          <div className={`nav-grupo${navCerrados.has(g.grupo) && !g.items.some((i) => i.vista === vista) ? ' cerrado' : ''}`} key={g.grupo}>
            <button className="nav-etiqueta" onClick={() => alternarNav(g.grupo)} aria-expanded={!navCerrados.has(g.grupo)}>
              <span className="chevron"><IconoChevron /></span>
              {g.grupo}
            </button>
            <div className="nav-items">
            {g.items.map((i) => (
              <button
                key={i.vista}
                className={`item item-config${vista === i.vista ? ' activo' : ''}`}
                onClick={() => onVista(vista === i.vista ? 'inicio' : i.vista)}
                title={i.titulo ?? i.texto}
                aria-current={vista === i.vista ? 'page' : undefined}
              >
                <span className="item-icono">{i.icono}</span>
                <span className="txt">{i.texto}</span>
                {i.vista === 'servicios' && serviciosActivos > 0 && <span className="insignia" title="Servicios abiertos">{serviciosActivos}</span>}
                {i.vista === 'config' && pendientes.length > 0 && <span className="insignia" title={`${pendientes.length} de tu cuenta sin enlazar en este equipo`}>{pendientes.length}</span>}
                {i.vista === 'compilaciones' && <IndicadorCompilaciones />}
                {i.vista === 'videos' && videosActivos.grabando && <span className="vd-punto-rec" title="Grabando" role="status" aria-label="Grabando" />}
                {i.vista === 'videos' && !videosActivos.grabando && videosActivos.activos > 0 && (
                  <span className="cmp-indicador" title={`${videosActivos.titulo ?? 'En cola'}${videosActivos.progreso !== undefined ? ` · ${Math.round(videosActivos.progreso * 100)} %` : ''}`} role="status" aria-label={`Montando: ${Math.round((videosActivos.progreso ?? 0) * 100)} %`}>
                    <svg viewBox="0 0 20 20" aria-hidden="true">
                      <circle cx="10" cy="10" r="8" className="pista" />
                      <circle cx="10" cy="10" r="8" className="avance" style={{ strokeDashoffset: 50.27 * (1 - (videosActivos.progreso ?? 0)) }} />
                    </svg>
                    {videosActivos.activos > 1 && <span>{videosActivos.activos}</span>}
                  </span>
                )}
                {i.vista === 'chat' && chatNoLeidos > 0 && <span className="insignia" title="Mensajes sin leer">{chatNoLeidos > 99 ? '99+' : chatNoLeidos}</span>}
                {i.vista === 'asistente' && pendientesAsistente > 0 && <span className="insignia" title="El asistente espera tu confirmación">{pendientesAsistente}</span>}
              </button>
            ))}
            </div>
          </div>
        ))}
        {onBloquear && (
          <button className="item item-config" onClick={onBloquear} title="Bloquear Odesk Code: pide el PIN para volver (las terminales siguen abiertas)">
            <span className="item-icono"><IconoCandado /></span>
            <span className="txt">Bloquear</span>
          </button>
        )}
        <button className="cuenta-tarjeta" onClick={onCuenta} title={`Cuenta${email ? ` · ${email}` : ''}: cambiar de cuenta, contraseña o cerrar sesión`}>
          <span className="avatar" aria-hidden="true">{(email ?? '?').charAt(0).toUpperCase()}</span>
          <span className="cuenta-datos txt">
            <strong>Mi cuenta</strong>
            {email && <small>{email}</small>}
          </span>
          <span className="cuenta-chev"><IconoChevron /></span>
        </button>
      </footer>
      {menu && (
        <div className="menu-ia" style={{ top: menu.top, left: menu.left }} onMouseDown={(e) => e.stopPropagation()} role="menu">
          <div className="menu-ia-tit">Abrir «{menu.proyecto.nombre}» con</div>
          <button
            role="menuitem"
            onClick={() => {
              onAbrirAsistente(menu.proyecto)
              setMenu(null)
            }}
          >
            <IconoChispa />
            <span className="txt" title="Asistente integrado">Asistente integrado</span>
          </button>
          {proveedores.map((prov) => (
            <button
              key={prov.id}
              role="menuitem"
              onClick={() => {
                onAbrirConProveedor(menu.proyecto, prov)
                setMenu(null)
              }}
            >
              <IconoChispa />
              <span className="txt" title={prov.nombre}>{prov.nombre}</span>
              {!prov.disponible && <small title="No encontrado en el PATH de la app">?</small>}
            </button>
          ))}
          {proveedores.length === 0 && (
            <button onClick={() => { onVista('proveedores'); setMenu(null) }}>Configurar proveedores…</button>
          )}
        </div>
      )}
    </aside>
  )
}
