import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import type { AvisoEquipo, PendienteClonar } from '@shared/equipos'
import { enCurso, type EstadoArranque } from '@shared/arranque'
import type { PestanaExtra, PestanaSuelta, TipoCelda } from '@shared/ipc'
import type { BibliotecaAgentes, DatosProyectos, Proyecto, ProveedorEstado } from '@shared/modelos'
import { EstadoVacio } from './components/EstadoVacio'
import { IconoCerrar, IconoMas, IconoPestanas, IconoRejilla, IconoReiniciar, IconoTerminal, IconoVentana } from './components/Iconos'
import { Sidebar, type Vista } from './components/Sidebar'
import { Asistente } from './components/Asistente'
import { Tareas } from './components/Tareas'
import { Chat } from './chat/Chat'
import { Llamada } from './chat/Llamada'
import { almacenChat } from './chat/almacen'
import { controlLlamada } from './chat/llamadas'
import { Inicio } from './components/Inicio'
import { Versiones } from './components/Versiones'
import { Api } from './components/Api'
import { Compilaciones, EVENTO_IR_COMPILACIONES } from './compilaciones/Compilaciones'
import { iniciarAlmacenCompilaciones } from './compilaciones/almacen'
import { Videos } from './videos/Videos'
import { iniciarAlmacenVideos } from './videos/almacen'
import { AcercaDe } from './components/AcercaDe'
import { Rendimiento } from './components/Rendimiento'
import { Navegador } from './components/Navegador'
import { NavegadorRapido, type ItemRapido } from './components/NavegadorRapido'
import { Notas } from './components/Notas'
import { useAtajosGlobales } from './atajos/useAtajosGlobales'
import { VISTAS_RAPIDAS, formatearCombo } from '@shared/atajos'
import { escucharSolicitudes, useSolicitudes } from './agente/solicitudes'
import { ContrasenaGlobal } from './components/ModalSolicitud'
import { atenderDecodificacionesRemotas } from './agente/grabadora'
import { ArranqueProyecto } from './components/ArranqueProyecto'
import { sinRaiz } from './raizGrupo'
import { EVENTO_IR_A_ARCHIVO, type DestinoArchivo } from './irArchivo'
import { Servicios } from './components/Servicios'
import { ModalAgregar } from './components/ModalAgregar'
import { ModalClonarPendientes } from './components/ModalClonarPendientes'
import { guardarVerSinEnlazar, leerVerSinEnlazar, ofrecerClonarPendientes } from './github/pendientes'
import { usePendientes } from './github/usePendientes'
import { ModalConfirmar } from './components/ModalConfirmar'
import { ModalMultiproyecto } from './components/ModalMultiproyecto'
import { TerminalGrid, type Modo } from './components/TerminalGrid'
import { transferidas } from './components/TerminalPanel'
import { encolarExterno } from './agente/externos'
import { EVENTO_EXPLICAR, type DetalleExplicar } from './terminal/explicar'
import type { AccionIa } from '@shared/control-app'
import { EVENTO_EJECUTAR_EN_TERMINAL, type DetalleEjecutarEnTerminal } from './components/Markdown'
import { aPayload, extrasSinPty, ptysDeExtras, reducirPestanas, reintegrarPestana, tituloPestana, type OperacionPestana } from './duplicar'
import { asistenteDe, avisarAsistenteTrabajando, celdaTrabajando, claveAsistente, conSesiones } from './agente/celdas'
import { cadaVisible } from './sondeo'

const Documentacion = lazy(() => import('./components/Documentacion').then((m) => ({ default: m.Documentacion })))
// Pantallas de configuración: solo se montan al abrirlas, así que se cargan en ese momento (arranque más ligero).
const ConfigProyectos = lazy(() => import('./components/ConfigProyectos').then((m) => ({ default: m.ConfigProyectos })))
const ConfigAgentes = lazy(() => import('./components/ConfigAgentes').then((m) => ({ default: m.ConfigAgentes })))
const AccesoEquipo = lazy(() => import('./components/AccesoEquipo').then((m) => ({ default: m.AccesoEquipo })))
const CuentasNgrok = lazy(() => import('./components/CuentasNgrok').then((m) => ({ default: m.CuentasNgrok })))
const ControlarPc = lazy(() => import('./components/ControlarPc').then((m) => ({ default: m.ControlarPc })))
const ControlRemoto = lazy(() => import('./components/ControlRemoto').then((m) => ({ default: m.ControlRemoto })))
const GitHubCuenta = lazy(() => import('./components/GitHubCuenta').then((m) => ({ default: m.GitHubCuenta })))
const ConfigProveedores = lazy(() => import('./components/ConfigProveedores').then((m) => ({ default: m.ConfigProveedores })))
const Atajos = lazy(() => import('./components/Atajos').then((m) => ({ default: m.Atajos })))

export interface TerminalInfo {
  id: string
  titulo: string
  cwd?: string
  proveedorId?: string
  proyectoId?: string // proyecto de origen (para no duplicar al hacer clic de nuevo)
  arranque?: { proyectoId: string; comandoId: string } // la abrió main para un comando de arranque: vive en la sección «Servicios», no en la rejilla del proyecto
  ptyId?: string // proceso real (lo informa el panel al crearlo; también viene así de otra ventana)
  vista?: 'terminal' | 'asistente' | 'archivos' // qué se muestra en la celda; la terminal sigue viva debajo
  extras?: PestanaExtra[] // pestañas duplicadas (hasta 3 por tipo) además de la original de cada tipo
  extraActiva?: string // pestaña duplicada a la vista; sin ella se ve la original de `vista`
  sesiones?: Record<string, string> // conversación de cada asistente de la celda al llegar de otra ventana (`base` o id de la duplicada)
  fuera?: string[] // pestañas que están solas en otra ventana (el tipo si es la original, el id si es duplicada): aquí, un aviso
  suelta?: PestanaSuelta // esta «celda» es solo una pestaña de otra celda (en una ventana separada)
}

/** Una pestaña de la app: normalmente un grupo de proyectos con sus terminales. */
interface Ventana {
  id: string // clave del grupo, '__sin-grupo__', '__libre__' o un id propio
  nombre: string
  terminales: TerminalInfo[]
  activa: string | null // terminal con foco
  modo: Modo
  reiniciarLayout: number
  personalizado: boolean
}

const SIN_GRUPO = '__sin-grupo__'
const LIBRE = '__libre__'

let contador = 0
const nuevaVentana = (id: string, nombre: string, terminales: TerminalInfo[] = []): Ventana => ({
  id,
  nombre,
  terminales,
  activa: terminales[0]?.id ?? null,
  modo: 'rejilla',
  reiniciarLayout: 0,
  personalizado: false
})
/** Carpeta padre común de varias rutas (o undefined si solo comparten la raíz). Admite rutas de Windows (`C:\…`, sin distinguir mayúsculas). */
const raizComun = (rutas: string[]): string | undefined => {
  const windows = rutas.some((r) => /^[a-zA-Z]:[\\/]|^\\\\/.test(r))
  const sep = windows ? '\\' : '/'
  const partes = rutas.map((r) => r.split(/[\\/]+/).filter(Boolean))
  const igual = (a?: string, b?: string): boolean => (windows ? a?.toLowerCase() === b?.toLowerCase() : a === b)
  const base = partes[0] ?? []
  let n = base.length
  for (const q of partes) {
    let i = 0
    while (i < n && i < q.length && igual(q[i], base[i])) i++
    n = i
  }
  if (n === 0) return undefined
  const unida = base.slice(0, n).join(sep)
  if (!windows) return '/' + unida
  if (rutas[0]?.startsWith('\\\\')) return n > 2 ? '\\\\' + unida : undefined // \\servidor\recurso es la raíz de una ruta UNC
  return n > 1 ? unida : undefined // «C:» solo es la raíz de la unidad
}

const nuevaTerminal = (titulo: string, cwd?: string, proveedorId?: string, proyectoId?: string): TerminalInfo => ({
  id: `t${++contador}`,
  titulo,
  cwd,
  proveedorId,
  proyectoId
})

/** "Backend", "Backend · 2", … para distinguir varias terminales del mismo proyecto. */
function tituloUnico(base: string, existentes: TerminalInfo[]): string {
  const usados = new Set(existentes.map((t) => t.titulo))
  if (!usados.has(base)) return base
  for (let n = 2; ; n++) if (!usados.has(`${base} · ${n}`)) return `${base} · ${n}`
}

interface PropsApp {
  email?: string
  /** Abre el panel de la cuenta (contraseña, cerrar sesión). */
  onCuenta: () => void
  /** El servidor rechazó el token: hay que volver a la pantalla de acceso. */
  onSesionPerdida: () => void
  /** Bloquea la app hasta escribir el PIN. Solo llega si hay PIN configurado. */
  onBloquear?: () => void
}

export function App({ email, onCuenta, onSesionPerdida, onBloquear }: PropsApp) {
  const [datos, setDatos] = useState<DatosProyectos>({ grupos: [], proyectos: [] })
  /** Ya llegó la lista de proyectos de este equipo (hasta entonces `datos` está vacío aunque haya proyectos). */
  const [proyectosCargados, setProyectosCargados] = useState(false)
  const [pendientes, setPendientes] = useState<PendienteClonar[]>([])
  const [clonarPend, setClonarPend] = useState(false)
  /** Proyecto sin enlazar elegido en la barra lateral: «Configurar proyectos» lo lleva a la vista. */
  const [pendienteEnfocado, setPendienteEnfocado] = useState<string | null>(null)
  const olvidarEnfocado = useCallback(() => setPendienteEnfocado(null), [])
  const [verSinEnlazar, setVerSinEnlazar] = useState(leerVerSinEnlazar)
  const [avisosEquipos, setAvisosEquipos] = useState<AvisoEquipo[]>([])
  // Proyectos en carpetas de red (SSH…) que ahora no responden: sus ventanas se cierran y no se abren hasta que vuelvan.
  const [caidos, setCaidos] = useState<ReadonlySet<string>>(new Set())
  const caidosRef = useRef(caidos)
  caidosRef.current = caidos
  const [avisoConexion, setAvisoConexion] = useState<string | null>(null)
  const [modalMulti, setModalMulti] = useState(false)
  const [modalAgregar, setModalAgregar] = useState<{ rutas: string[] } | null>(null)
  const [arranqueDe, setArranqueDe] = useState<Proyecto | null>(null)
  const [estadosArranque, setEstadosArranque] = useState<Record<string, EstadoArranque>>({})
  // Terminales de los comandos de arranque: sección aparte («Servicios»), no la rejilla de cada proyecto.
  // Cada grupo de proyectos tiene su pestaña dentro de «Servicios» (con su propia rejilla): ver `Servicios.tsx`.
  const [servicios, setServicios] = useState<TerminalInfo[]>([])

  /** «Abrir carpeta»: explorador nativo y, con lo elegido, el formulario ya relleno (grupo y nombre editables). */
  const abrirCarpeta = async (): Promise<void> => {
    const rutas = await window.api.proyectos.elegirCarpetas()
    if (rutas.length > 0) setModalAgregar({ rutas })
  }
  const [ventanas, setVentanas] = useState<Ventana[]>([])
  const [ventanaActiva, setVentanaActiva] = useState<string | null>(null)
  const [vista, setVista] = useState<Vista>('inicio')
  const [guiaAbierta, setGuiaAbierta] = useState(false)
  if (vista === 'guia' && !guiaAbierta) setGuiaAbierta(true)
  // Igual que la guía: se monta la primera vez que se abre y luego solo se oculta (no se corta lo que se hace en el otro PC).
  const [controlPcAbierto, setControlPcAbierto] = useState(false)
  if (vista === 'controlar-pc' && !controlPcAbierto) setControlPcAbierto(true)
  const solicitudes = useSolicitudes()
  useEffect(() => escucharSolicitudes(), [])
  useEffect(() => atenderDecodificacionesRemotas(), [])
  const [proveedores, setProveedores] = useState<ProveedorEstado[]>([])
  const [biblioteca, setBiblioteca] = useState<BibliotecaAgentes>({ recursos: [], activaciones: { proyectos: {}, grupos: {} } })
  const [porCerrar, setPorCerrar] = useState<string | null>(null)
  const [separando, setSeparando] = useState<{ id: string; x: number; y: number } | null>(null) // pestaña arrastrada fuera de la barra
  const drag = useRef<{ id: string; x0: number; y0: number; movido: boolean } | null>(null)
  const [menuNueva, setMenuNueva] = useState<string | null>(null) // id de la pestaña con el menú «+ Terminal» abierto

  // Proyectos de la cuenta con repositorio que aún no están en este equipo (se ofrecen para clonar).
  const cargarPendientes = useCallback(async (): Promise<void> => {
    try {
      setPendientes(await window.api.equipos.operar('pendientes', {}))
    } catch {
      // sin conexión o sin sesión: se vuelve a intentar en la próxima pasada
    }
  }, [])
  const gestorPendientes = usePendientes(pendientes, () => {
    void window.api.proyectos.listar().then(setDatos).catch(onSesionPerdida)
    void cargarPendientes()
  })
  // Otros equipos con trabajo sin subir en los proyectos de este equipo: se revisa cada 30 s y al volver a la ventana.
  const cargarAvisos = useCallback(async (): Promise<void> => {
    try {
      setAvisosEquipos(await window.api.equipos.operar('resumen', {}))
    } catch {
      // sin conexión o sin sesión: se queda lo último que se supo
    }
  }, [])
  useEffect(() => {
    void cargarAvisos()
    const parar = cadaVisible(() => void cargarAvisos(), 30_000)
    window.addEventListener('focus', cargarAvisos)
    return () => {
      parar()
      window.removeEventListener('focus', cargarAvisos)
    }
  }, [cargarAvisos, datos.proyectos.length])
  const avisosPorProyecto = avisosEquipos.reduce<Record<string, AvisoEquipo[]>>((m, a) => ((m[a.proyectoId] ??= []).push(a), m), {})

  // En un equipo recién estrenado (sin ningún proyecto) y con proyectos esperando en la cuenta, se ofrece clonarlos de entrada.
  const ofrecido = useRef(false)
  useEffect(() => {
    if (ofrecido.current || !ofrecerClonarPendientes({ pendientes: pendientes.length, proyectos: datos.proyectos.length, proyectosCargados })) return
    ofrecido.current = true
    setClonarPend(true)
  }, [pendientes, datos.proyectos.length, proyectosCargados])
  useEffect(() => {
    void cargarPendientes()
    return cadaVisible(() => void cargarPendientes(), 60_000)
  }, [cargarPendientes, datos.proyectos.length])

  useEffect(() => {
    void window.api.proyectos
      .listar()
      .then((d) => {
        setDatos(d)
        setProyectosCargados(true)
      })
      .catch(onSesionPerdida)
    void window.api.proveedores.listar().then(setProveedores).catch(() => undefined)
    void window.api.agentes.listar().then(setBiblioteca).catch(() => undefined)
  }, [onSesionPerdida])

  // Lo que otro equipo registró (proyectos, proveedores, skills y agentes) llega al disco con la sincronización de la cuenta; aquí se vuelve
  // a leer cada 20 s, al volver a la ventana y al cambiar de vista, sin tocar el estado si nada cambió (no pisa lo que se esté editando).
  const ultimoLeido = useRef({ datos: '', proveedores: '', biblioteca: '' })
  const refrescarDatos = useCallback(async (): Promise<void> => {
    const [d, p, b] = await Promise.all([
      window.api.proyectos.listar().catch(() => null),
      window.api.proveedores.listar().catch(() => null),
      window.api.agentes.listar().catch(() => null)
    ])
    const u = ultimoLeido.current
    if (d) {
      const j = JSON.stringify(d)
      if (j !== u.datos) {
        u.datos = j
        setDatos(d)
      }
    }
    if (p) {
      const j = JSON.stringify(p)
      if (j !== u.proveedores) {
        u.proveedores = j
        setProveedores(p)
      }
    }
    if (b) {
      const j = JSON.stringify(b)
      if (j !== u.biblioteca) {
        u.biblioteca = j
        setBiblioteca(b)
      }
    }
  }, [])
  useEffect(() => {
    const parar = cadaVisible(() => void refrescarDatos(), 20_000)
    const alEnfocar = (): void => void refrescarDatos()
    window.addEventListener('focus', alEnfocar)
    return () => {
      parar()
      window.removeEventListener('focus', alEnfocar)
    }
  }, [refrescarDatos])
  useEffect(() => {
    void refrescarDatos()
  }, [vista, refrescarDatos])

  const cambiar = useCallback((id: string, f: (v: Ventana) => Ventana): void => {
    // si `f` devuelve la misma pestaña no hay cambio: se conserva la lista para no volver a pintar toda la app
    setVentanas((vs) => {
      const i = vs.findIndex((v) => v.id === id)
      if (i < 0) return vs
      const nueva = f(vs[i])
      return nueva === vs[i] ? vs : vs.map((v, j) => (j === i ? nueva : v))
    })
  }, [])

  /** Añade terminales a la pestaña `id` (la crea si no existe) y la muestra. */
  const agregar = useCallback((id: string, nombre: string, terminales: TerminalInfo[]): void => {
    setVentanas((vs) =>
      vs.some((v) => v.id === id)
        ? vs.map((v) => (v.id === id ? { ...v, terminales: [...v.terminales, ...terminales], activa: terminales[0].id } : v))
        : [...vs, nuevaVentana(id, nombre, terminales)]
    )
    setVentanaActiva(id)
    setVista('terminales')
  }, [])

  const claveDe = useCallback(
    (p: Proyecto): { id: string; nombre: string } => {
      const g = datos.grupos.find((x) => x.id === p.grupo)
      return g ? { id: g.id, nombre: g.nombre } : { id: SIN_GRUPO, nombre: 'Sin grupo' }
    },
    [datos.grupos]
  )

  const enfocar = useCallback((ventanaId: string, termId: string): void => {
    cambiar(ventanaId, (v) => ({ ...v, activa: termId }))
    setVentanaActiva(ventanaId)
    setVista('terminales')
  }, [cambiar])

  // Comandos de arranque marcados «siempre»: se lanzan al abrir el proyecto (main no repite los que ya corren ni pisa puertos ajenos).
  const autoarrancar = useCallback((proyectoId: string): void => {
    void window.api.arranque.operar('autoarrancar', { proyectoId }).catch(() => undefined)
  }, [])

  // main abre una terminal por cada comando de arranque; aquí solo se muestra en «Servicios» (sin mover el foco de donde esté el usuario).
  const datosRef = useRef(datos)
  datosRef.current = datos
  useEffect(
    () =>
      window.api.arranque.onTerminal((t) => {
        void (async () => {
          let d = datosRef.current
          // el proyecto puede ser nuevo y la lista de la interfaz aún no lo traía: se vuelve a leer para ponerle nombre
          if (!d.proyectos.some((x) => x.id === t.proyectoId)) {
            d = await window.api.proyectos.listar().catch(() => d)
            setDatos(d) // así su servicio cae desde el principio en la pestaña de su grupo (cambiar de pestaña después lo movería de rejilla)
          }
          const p = d.proyectos.find((x) => x.id === t.proyectoId)
          const info: TerminalInfo = { ...nuevaTerminal(p ? `${p.nombre} · ${t.nombre}` : t.nombre, t.cwd), ptyId: t.ptyId, arranque: { proyectoId: t.proyectoId, comandoId: t.comandoId } }
          setServicios((s) => [...s, info])
        })()
      }),
    []
  )
  // Un servicio detenido: su celda desaparece (el proceso ya terminó). Además se lleva la cuenta de lo que está en marcha para la barra lateral.
  useEffect(() => {
    void window.api.arranque.operar('estados', {}).then((l) => setEstadosArranque(Object.fromEntries(l.map((e) => [`${e.proyectoId}|${e.comandoId}`, e])))).catch(() => undefined)
    return window.api.arranque.onEstado((e) => {
      setEstadosArranque((x) => ({ ...x, [`${e.proyectoId}|${e.comandoId}`]: e }))
      if (e.estado === 'detenido' && e.ptyId) {
        setServicios((s) => {
          const resto = s.filter((t) => t.ptyId !== e.ptyId)
          return resto.length === s.length ? s : resto
        })
      }
    })
  }, [])
  const detenerServicio = useCallback((proyectoId: string, comandoId: string): void => void window.api.arranque.operar('detener', { proyectoId, ids: [comandoId] }).catch(() => undefined), [])
  const grupoDeServicio = useCallback(
    (t: TerminalInfo): { id: string; nombre: string } => {
      const p = t.arranque && datos.proyectos.find((x) => x.id === t.arranque!.proyectoId)
      return p ? claveDe(p) : { id: SIN_GRUPO, nombre: 'Sin grupo' }
    },
    [datos.proyectos, claveDe]
  )
  const arranqueEnMarcha = new Set(Object.values(estadosArranque).filter((e) => enCurso(e.estado)).map((e) => e.proyectoId))

  // Clic en un proyecto: si ya tiene terminal en la pestaña de su grupo, se va a ella (no se abre otra).
  // Con proveedor de IA (✦) sí se abre una terminal nueva, porque es una acción explícita.
  const abrirProyecto = useCallback(
    (p: Proyecto, prov?: ProveedorEstado) => {
      if (caidosRef.current.has(p.id)) return setAvisoConexion(`«${p.nombre}» no tiene conexión (${p.ruta}). Vuelve a montar la carpeta y se podrá abrir.`)
      const { id, nombre } = claveDe(p)
      const ventana = ventanas.find((v) => v.id === id)
      if (!prov) {
        const existente = ventana?.terminales.find((t) => t.proyectoId === p.id && !t.proveedorId)
        if (ventana && existente) return enfocar(id, existente.id)
      }
      const titulo = tituloUnico(prov ? `${p.nombre} · ${prov.nombre}` : p.nombre, ventana?.terminales ?? [])
      agregar(id, nombre, [nuevaTerminal(titulo, p.ruta, prov?.id, p.id)])
      if (!prov) autoarrancar(p.id)
    },
    [agregar, autoarrancar, claveDe, enfocar, ventanas]
  )

  // «Asistente integrado»: una celda del proyecto que arranca en la vista del asistente (su terminal queda viva debajo).
  const abrirAsistente = useCallback(
    (p: Proyecto) => {
      if (caidosRef.current.has(p.id)) return setAvisoConexion(`«${p.nombre}» no tiene conexión (${p.ruta}). Vuelve a montar la carpeta y se podrá abrir.`)
      const { id, nombre } = claveDe(p)
      const ventana = ventanas.find((v) => v.id === id)
      const titulo = tituloUnico(`${p.nombre} · Asistente`, ventana?.terminales ?? [])
      agregar(id, nombre, [{ ...nuevaTerminal(titulo, p.ruta, undefined, p.id), vista: 'asistente' }])
    },
    [agregar, claveDe, ventanas]
  )

  // Un grupo: sin pestaña se abre con una terminal por proyecto; con pestaña se va a ella
  // y se reabren las terminales de los proyectos que hayan quedado sin ninguna.
  const abrirGrupo = useCallback(
    (clave: string, nombre: string, todos: Proyecto[]) => {
      const proyectos = todos.filter((p) => !caidosRef.current.has(p.id))
      if (proyectos.length < todos.length) setAvisoConexion(`Sin conexión, no se abren: ${todos.filter((p) => caidosRef.current.has(p.id)).map((p) => p.nombre).join(', ')}.`)
      const ventana = ventanas.find((v) => v.id === clave)
      if (!ventana) {
        if (proyectos.length > 0) {
          agregar(clave, nombre, proyectos.map((p) => nuevaTerminal(p.nombre, p.ruta, undefined, p.id)))
          proyectos.forEach((p) => autoarrancar(p.id))
        }
        return
      }
      const faltan = proyectos.filter((p) => !ventana.terminales.some((t) => t.proyectoId === p.id && !t.proveedorId))
      if (faltan.length > 0) {
        agregar(clave, nombre, faltan.map((p) => nuevaTerminal(tituloUnico(p.nombre, ventana.terminales), p.ruta, undefined, p.id)))
        faltan.forEach((p) => autoarrancar(p.id))
      } else enfocar(clave, ventana.activa ?? ventana.terminales[0]?.id ?? '')
    },
    [agregar, autoarrancar, enfocar, ventanas]
  )

  // Terminal extra dentro de una pestaña (botón «+ Terminal»): de un proyecto del grupo o vacía.
  const agregarEnVentana = useCallback(
    (v: Ventana, p?: Proyecto) => {
      setMenuNueva(null)
      const titulo = tituloUnico(p ? p.nombre : 'Terminal', v.terminales)
      agregar(v.id, v.nombre, [nuevaTerminal(titulo, p?.ruta, undefined, p?.id)])
    },
    [agregar]
  )

  // «Terminal general»: celda con terminal + asistente + archivos en la carpeta raíz común del grupo.
  // La raíz se registra como proyecto local (solo de este equipo) para que asistente y archivos funcionen como en cualquier proyecto.
  const agregarGeneral = useCallback(
    async (v: Ventana, raiz: string) => {
      setMenuNueva(null)
      try {
        let d = datos
        let p = d.proyectos.find((x) => x.ruta === raiz)
        if (!p) {
          const grupoId = d.grupos.some((g) => g.id === v.id) ? v.id : undefined
          const r = await window.api.proyectos.agregar({
            modo: 'local',
            ...(grupoId ? { grupoId } : {}),
            proyectos: [{ nombre: `Raíz · ${v.nombre}`, ruta: raiz }]
          })
          d = r.datos
          setDatos(d)
          p = d.proyectos.find((x) => x.ruta === raiz)
          if (!p) throw new Error(r.errores[0]?.mensaje ?? 'No se pudo crear la terminal general')
        }
        const existente = v.terminales.find((t) => t.proyectoId === p!.id && !t.proveedorId)
        if (existente) return enfocar(v.id, existente.id)
        agregar(v.id, v.nombre, [nuevaTerminal(tituloUnico(p.nombre, v.terminales), raiz, undefined, p.id)])
      } catch (err) {
        console.error(err)
      }
    },
    [agregar, datos, enfocar]
  )

  // Terminal suelta: en la pestaña activa (o en una pestaña "Terminales" si no hay ninguna).
  const abrirLibre = useCallback(() => {
    const destino = ventanas.find((v) => v.id === ventanaActiva)
    agregar(destino?.id ?? LIBRE, destino?.nombre ?? 'Terminales', [nuevaTerminal('Terminal')])
  }, [agregar, ventanas, ventanaActiva])

  // Pestaña propia con una terminal por proyecto elegido (de cualquier grupo).
  const abrirMulti = useCallback(
    (nombre: string, proyectos: Proyecto[]) => {
      const id = `m${++contador}`
      agregar(id, nombre, proyectos.map((p) => nuevaTerminal(p.nombre, p.ruta, undefined, p.id)))
      proyectos.forEach((p) => autoarrancar(p.id))
    },
    [agregar, autoarrancar]
  )

  const nuevaPestana = useCallback(() => {
    const id = `v${++contador}`
    agregar(id, 'Terminales', [nuevaTerminal('Terminal')])
  }, [agregar])

  // Pestañas extra dentro de la celda (terminal, asistente o archivos).
  const sobrePestanas = useCallback(
    (ventanaId: string, termId: string, op: OperacionPestana): void =>
      cambiar(ventanaId, (v) => ({ ...v, terminales: v.terminales.map((t) => (t.id === termId ? reducirPestanas(t, op) : t)) })),
    [cambiar]
  )

  const cerrarTerminal = useCallback(
    (ventanaId: string, termId: string) => {
      cambiar(ventanaId, (v) => {
        const resto = v.terminales.filter((t) => t.id !== termId)
        return { ...v, terminales: resto, activa: v.activa === termId ? (resto[resto.length - 1]?.id ?? null) : v.activa }
      })
    },
    [cambiar]
  )

  // Un asistente maneja Odesk por MCP (servidor «odesk»): main ya hizo lo suyo y aquí se refleja en la interfaz.
  const ventanasRef = useRef(ventanas)
  ventanasRef.current = ventanas

  // Una carpeta de red se cae: se cierran las terminales de esos proyectos (main ya mató sus ptys) y quedan bloqueados hasta que vuelva.
  useEffect(() => {
    void window.api.proyectos.caidos().then((ids) => setCaidos(new Set(ids))).catch(() => undefined)
    return window.api.proyectos.onConexion(({ proyectoIds, conectada, mensaje }) => {
      setCaidos((s) => {
        const n = new Set(s)
        for (const id of proyectoIds) conectada ? n.delete(id) : n.add(id)
        return n
      })
      setAvisoConexion(mensaje)
      if (conectada) return
      const caen = new Set(proyectoIds)
      setVentanas((vs) => {
        const nuevas = vs
          .map((v) => {
            const resto = v.terminales.filter((t) => !(t.proyectoId && caen.has(t.proyectoId)))
            if (resto.length === v.terminales.length) return v
            return { ...v, terminales: resto, activa: resto.some((t) => t.id === v.activa) ? v.activa : (resto[resto.length - 1]?.id ?? null) }
          })
          // la pestaña que se queda sin nada por esta caída se cierra entera
          .filter((v, i) => v.terminales.length > 0 || vs[i]!.terminales.length === 0)
        setVentanaActiva((a) => (a && nuevas.some((v) => v.id === a) ? a : (nuevas[nuevas.length - 1]?.id ?? null)))
        return nuevas
      })
    })
  }, [])
  const accionIa = useRef<(a: AccionIa) => Promise<void>>(async () => undefined)
  accionIa.current = async (a) => {
    if (a.tipo === 'proyectos-cambiados') return void (await window.api.proyectos.listar().then(setDatos).catch(() => undefined))
    if (a.tipo === 'compilaciones') {
      setVista('compilaciones')
      window.dispatchEvent(new CustomEvent(EVENTO_IR_COMPILACIONES, { detail: { pestana: a.pestana, ...(a.id ? { id: a.id } : {}) } }))
      return
    }
    if (a.tipo === 'cerrar-terminal') {
      for (const v of ventanasRef.current) {
        const t = v.terminales.find((x) => x.ptyId === a.ptyId)
        if (t) return cerrarTerminal(v.id, t.id)
      }
      return setServicios((x) => x.filter((t) => t.ptyId !== a.ptyId))
    }
    let d = datosRef.current
    if (!d.proyectos.some((x) => x.id === a.proyectoId)) {
      d = await window.api.proyectos.listar().catch(() => d)
      setDatos(d)
    }
    const p = d.proyectos.find((x) => x.id === a.proyectoId)
    if (!p) return
    const { id, nombre } = claveDe(p)
    const ventana = ventanasRef.current.find((v) => v.id === id)
    if (a.tipo === 'terminal') {
      agregar(id, nombre, [{ ...nuevaTerminal(tituloUnico(a.titulo, ventana?.terminales ?? []), p.ruta, undefined, p.id), ptyId: a.ptyId }])
      return
    }
    const vistaPedida = a.tipo === 'asistente-enviar' ? 'asistente' : a.vista
    if (vistaPedida === 'terminal') return abrirProyecto(p)
    // Asistente o archivos: en la celda del proyecto que ya exista; si no hay, una nueva.
    const celda = ventana?.terminales.find((t) => t.proyectoId === p.id && !t.proveedorId && !t.arranque)
    if (celda) {
      cambiar(id, (v) => ({ ...v, activa: celda.id, terminales: v.terminales.map((y) => (y.id === celda.id ? { ...y, vista: vistaPedida, extraActiva: undefined } : y)) }))
      setVentanaActiva(id)
      setVista('terminales')
    } else if (vistaPedida === 'asistente') abrirAsistente(p)
    else agregar(id, nombre, [{ ...nuevaTerminal(tituloUnico(p.nombre, ventana?.terminales ?? []), p.ruta, undefined, p.id), vista: 'archivos' }])
    if (a.tipo === 'asistente-enviar') encolarExterno(p.id, a.mensaje)
  }
  useEffect(() => window.api.ia.onAccion((a) => void accionIa.current(a)), [])
  // Compilaciones: el almacén vive aunque la sección esté cerrada (indicador de progreso en la barra lateral).
  useEffect(() => iniciarAlmacenCompilaciones(), [])
  // Videos: igual, para el progreso del montaje y la grabación en la barra lateral.
  useEffect(() => iniciarAlmacenVideos(), [])
  // «Ejecutar en terminal» de un bloque de código del Asistente (ya confirmado allí): se escribe en la terminal «⚡» del proyecto si sigue
  // viva y esperando órdenes; si no, se abre una nueva en la carpeta del proyecto. Nunca en la terminal de un CLI (Claude, Codex…).
  const terminalComandos = useRef(new Map<string, string>()) // proyectoId -> ptyId
  useEffect(() => {
    const alPedir = (e: Event): void => {
      const { proyectoId, comando, soloEscribir } = (e as CustomEvent<DetalleEjecutarEnTerminal>).detail
      const fin = soloEscribir ? '' : '\r'
      void (async () => {
        const p = datosRef.current.proyectos.find((x) => x.id === proyectoId)
        if (!p || !comando.trim()) return
        const { id, nombre } = claveDe(p)
        const previo = terminalComandos.current.get(proyectoId)
        const celda = previo ? ventanasRef.current.flatMap((v) => v.terminales.map((t) => ({ v, t }))).find((x) => x.t.ptyId === previo) : undefined
        if (celda && previo && (await window.api.terminal.enShell(previo).catch(() => false))) {
          cambiar(celda.v.id, (v) => ({ ...v, activa: celda.t.id }))
          setVentanaActiva(celda.v.id)
          setVista('terminales')
          window.api.terminal.escribir(previo, `${comando}${fin}`)
          return
        }
        const ptyId = await window.api.terminal.crear({ cwd: p.ruta, proyectoId: p.id, cols: 120, rows: 30 })
        terminalComandos.current.set(proyectoId, ptyId)
        const ventana = ventanasRef.current.find((v) => v.id === id)
        agregar(id, nombre, [{ ...nuevaTerminal(tituloUnico(`⚡ ${p.nombre}`, ventana?.terminales ?? []), p.ruta, undefined, p.id), ptyId }])
        // El shell lee lo que se escribe aunque aún esté cargando su configuración: se deja un margen para que el prompt salga antes.
        setTimeout(() => window.api.terminal.escribir(ptyId, `${comando}${fin}`), 600)
      })()
    }
    window.addEventListener(EVENTO_EJECUTAR_EN_TERMINAL, alPedir)
    return () => window.removeEventListener(EVENTO_EJECUTAR_EN_TERMINAL, alPedir)
  }, [agregar, cambiar, claveDe])
  // «Ir a la línea» del historial local: muestra la celda de archivos del proyecto; su `PanelArchivos` abre el archivo en esa línea.
  useEffect(() => {
    const alPedir = (e: Event): void => {
      const d = (e as CustomEvent<DestinoArchivo>).detail
      void accionIa.current({ tipo: 'abrir-proyecto', proyectoId: d.proyectoId, vista: 'archivos' })
    }
    window.addEventListener(EVENTO_IR_A_ARCHIVO, alPedir)
    return () => window.removeEventListener(EVENTO_IR_A_ARCHIVO, alPedir)
  }, [])

  // Clic en una notificación del Asistente: se va al chat de donde salió. La clave es la de su conversación: `<proyecto>` (celda del
  // proyecto), `<proyecto>#<pestaña duplicada>` o nada (pantalla «Asistente»). Si la celda ya no existe, se queda donde estaba.
  const irAChat = useRef<(clave: string | undefined) => void>(() => undefined)
  irAChat.current = (clave) => {
    if (!clave) return setVista('asistente')
    // Avisos del chat entre cuentas: `chat:<conversación>` abre ese chat; la llamada entrante solo trae la ventana al frente.
    if (clave.startsWith('chat:')) {
      setVista('chat')
      return void almacenChat.abrir(clave.slice(5))
    }
    if (clave === 'chat-llamada') return
    if (clave === 'contrasena') return // la contraseña ya está pedida encima de todo: solo hacía falta traer la ventana
    // Aviso de un comando largo de una terminal: se muestra esa terminal (o su pestaña duplicada).
    if (clave.startsWith('terminal:')) {
      const tid = clave.slice(9)
      for (const v of ventanasRef.current) {
        const t = v.terminales.find((x) => x.id === tid || x.extras?.some((e) => e.id === tid))
        if (!t) continue
        const extra = t.id === tid ? undefined : tid
        cambiar(v.id, (x) => ({ ...x, activa: t.id, terminales: x.terminales.map((y) => (y.id === t.id ? { ...y, vista: 'terminal', extraActiva: extra } : y)) }))
        setVentanaActiva(v.id)
        return setVista('terminales')
      }
      return
    }
    const [proyectoId, extraId] = clave.split('#')
    for (const v of ventanasRef.current) {
      const t = extraId
        ? v.terminales.find((x) => x.proyectoId === proyectoId && x.extras?.some((e) => e.id === extraId))
        : (v.terminales.find((x) => x.proyectoId === proyectoId && x.vista === 'asistente') ?? v.terminales.find((x) => x.proyectoId === proyectoId && !x.proveedorId && !x.arranque))
      if (!t) continue
      cambiar(v.id, (x) => ({ ...x, activa: t.id, terminales: x.terminales.map((y) => (y.id === t.id ? { ...y, vista: 'asistente', extraActiva: extraId } : y)) }))
      setVentanaActiva(v.id)
      return setVista('terminales')
    }
  }
  useEffect(() => window.api.notificaciones.onClic((clave) => irAChat.current(clave)), [])
  // «Explicar con IA» de una terminal: abre el chat del proyecto y le manda el comando que falló con su salida.
  useEffect(() => {
    const alPedir = (e: Event): void => {
      const d = (e as CustomEvent<DetalleExplicar>).detail
      void accionIa.current({ tipo: 'asistente-enviar', proyectoId: d.proyectoId, mensaje: d.mensaje })
    }
    window.addEventListener(EVENTO_EXPLICAR, alPedir)
    return () => window.removeEventListener(EVENTO_EXPLICAR, alPedir)
  }, [])
  // Chat entre cuentas: escucha al servidor y las llamadas entrantes aunque la sección no esté abierta.
  useEffect(() => {
    const dejarChat = almacenChat.iniciar()
    const dejarLlamadas = controlLlamada.iniciar()
    return () => {
      dejarLlamadas()
      dejarChat()
    }
  }, [])

  const cerrarVentana = useCallback(
    (id: string) => {
      setVentanas((vs) => {
        const i = vs.findIndex((v) => v.id === id)
        const resto = vs.filter((v) => v.id !== id)
        setVentanaActiva((a) => (a === id ? (resto[Math.min(i, resto.length - 1)]?.id ?? null) : a))
        return resto
      })
    },
    []
  )

  useEffect(() => {
    if (!menuNueva) return
    const cerrar = (): void => setMenuNueva(null)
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
  }, [menuNueva])

  const alPty = useCallback(
    (ventanaId: string, termId: string, ptyId: string) =>
      cambiar(ventanaId, (v) => ({ ...v, terminales: v.terminales.map((t) => (t.id === termId ? { ...t, ptyId } : t)) })),
    [cambiar]
  )

  // Pasa la pestaña a una ventana nueva: los procesos siguen vivos (se transfiere el pty, no se reinicia).
  const separar = useCallback(
    (v: Ventana, pos?: { x: number; y: number }) => {
      const terminales = v.terminales.filter((t): t is TerminalInfo & { ptyId: string } => !!t.ptyId).map(conSesiones)
      if (terminales.length === 0) return
      const ocupada = terminales.find((t) => celdaTrabajando(t.id))
      if (ocupada) return avisarAsistenteTrabajando(ocupada.titulo)
      if (v.terminales.some((t) => t.fuera?.length)) return // hay pestañas sueltas en otras ventanas: volverían a una pestaña que ya no está aquí
      terminales.forEach((t) => {
        transferidas.add(t.ptyId)
        ptysDeExtras(t).forEach((p) => transferidas.add(p)) // las terminales duplicadas también siguen vivas en la ventana nueva
      })
      window.api.ventana.separar(
        {
          ventanaId: v.id,
          nombre: v.nombre,
          modo: v.modo,
          terminales: terminales.map(aPayload)
        },
        pos
      )
      cerrarVentana(v.id)
    },
    [cerrarVentana]
  )

  // Tamaño con que se ve ahora una celda: la ventana separada se abre de ese tamaño (luego se ajusta libremente).
  const tamDe = (celda: string): { tam?: { ancho: number; alto: number } } => {
    const r = document.querySelector(`[data-celda="${CSS.escape(celda)}"]`)?.getBoundingClientRect()
    return r && r.width > 0 && r.height > 0 ? { tam: { ancho: r.width, alto: r.height } } : {}
  }

  // Pasa UNA celda a una ventana nueva (con sus pestañas duplicadas y sus conversaciones); el resto de la pestaña se queda.
  // «Devolver» la junta otra vez a la pestaña de su grupo. Lo que esté ejecutando la terminal sigue igual: se transfiere el pty.
  const separarCelda = useCallback(
    (v: Ventana, termId: string, pos?: { x: number; y: number }) => {
      const t = v.terminales.find((x) => x.id === termId)
      if (!t?.ptyId || extrasSinPty(t)) return
      if (celdaTrabajando(t.id)) return avisarAsistenteTrabajando(t.titulo)
      // con una pestaña suya en otra ventana no se separa; antes de marcar nada (un pty marcado ya no se mataría al cerrar la celda)
      if (t.fuera?.length) return
      transferidas.add(t.ptyId)
      ptysDeExtras(t).forEach((p) => transferidas.add(p))
      const posicion = v.terminales.indexOf(t)
      window.api.ventana.separar({ ventanaId: v.id, nombre: v.nombre, modo: v.modo, titulo: t.titulo, posicion, hija: true, ...tamDe(t.id), terminales: [aPayload(conSesiones({ ...t, ptyId: t.ptyId }))] }, pos)
      if (v.terminales.length === 1) cerrarVentana(v.id)
      else cerrarTerminal(v.id, termId)
    },
    [cerrarVentana, cerrarTerminal]
  )

  // Pasa UNA pestaña de una celda (Terminal, Asistente o Archivos, original o duplicada) a una ventana nueva. En la celda queda
  // un aviso en su sitio y vuelve ahí al devolverla. La terminal se transfiere viva; el Asistente se lleva su conversación.
  const separarPestana = useCallback(
    (v: Ventana, termId: string, pestana: string, pos?: { x: number; y: number }) => {
      const t = v.terminales.find((x) => x.id === termId)
      if (!t?.proyectoId || t.fuera?.includes(pestana)) return
      const x = t.extras?.find((e) => e.id === pestana)
      const tipo: TipoCelda = x ? x.tipo : (pestana as TipoCelda)
      const ptyId = tipo === 'terminal' ? (x ? x.ptyId : t.ptyId) : undefined
      if (tipo === 'terminal' && !ptyId) return
      const registro = claveAsistente(t.id, x ? x.id : 'base')
      if (tipo === 'asistente' && asistenteDe(registro)?.trabajando) return avisarAsistenteTrabajando(t.titulo)
      const sesion = tipo === 'asistente' ? (asistenteDe(registro)?.sesionId ?? t.sesiones?.[x ? x.id : 'base']) : undefined
      if (ptyId) transferidas.add(ptyId) // al desmontarse aquí no se mata: lo adopta la otra ventana
      const tituloCelda = t.titulo.split(' · ')[0] ?? t.titulo
      const titulo = `${tituloPestana(tipo, x?.n ?? 1)} · ${tituloCelda}`
      window.api.ventana.separar({
        ventanaId: v.id,
        nombre: v.nombre,
        modo: 'rejilla',
        titulo,
        hija: true,
        ...tamDe(t.id),
        suelta: { celda: t.id, pestana, tipo, tituloCelda, ...(x ? { n: x.n } : {}) },
        terminales: [
          {
            id: `${t.id}::${pestana}`,
            titulo,
            cwd: t.cwd,
            proyectoId: t.proyectoId,
            vista: tipo,
            ...(ptyId ? { ptyId } : {}),
            ...(tipo === 'terminal' && !x && t.proveedorId ? { proveedorId: t.proveedorId } : {}),
            ...(sesion ? { sesiones: { base: sesion } } : {})
          }
        ]
      }, pos)
      cambiar(v.id, (w) => ({ ...w, terminales: w.terminales.map((c) => (c.id === t.id ? { ...c, fuera: [...(c.fuera ?? []), pestana] } : c)) }))
    },
    [cambiar]
  )

  // Arrastrar una pestaña fuera de la barra la abre en una ventana aparte; un clic sin mover la activa.
  const barraPestanas = useRef<HTMLDivElement>(null)
  const fueraDeBarra = (e: React.PointerEvent): boolean => {
    const r = barraPestanas.current?.getBoundingClientRect()
    return !!r && (e.clientY > r.bottom + 30 || e.clientY < r.top - 30 || e.clientX < 0 || e.clientX > window.innerWidth || e.clientY < 0 || e.clientY > window.innerHeight)
  }
  const pestanaAbajo = (e: React.PointerEvent, v: Ventana): void => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return
    drag.current = { id: v.id, x0: e.clientX, y0: e.clientY, movido: false }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const pestanaMueve = (e: React.PointerEvent): void => {
    const d = drag.current
    if (!d) return
    if (!d.movido && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) > 6) d.movido = true
    setSeparando(d.movido && fueraDeBarra(e) ? { id: d.id, x: e.clientX, y: e.clientY } : null)
  }
  const pestanaSuelta = (e: React.PointerEvent, v: Ventana): void => {
    const d = drag.current
    drag.current = null
    setSeparando(null)
    if (!d) return
    if (!d.movido) setVentanaActiva(v.id)
    else if (fueraDeBarra(e)) separar(v, { x: e.screenX, y: e.screenY })
  }

  // Terminales devueltas desde una ventana separada: vuelven como pestaña (o se suman a la de su grupo).
  useEffect(
    () =>
      window.api.ventana.onRecibir((p) => {
        const terminales: TerminalInfo[] = p.terminales.map((t) => ({ ...t }))
        if (terminales.length === 0) return
        if (p.suelta) return recibirSuelta(p.suelta, p, terminales[0]!)
        setVentanas((vs) => {
          const existe = vs.some((v) => v.id === p.ventanaId)
          // una celda separada vuelve a su sitio; el resto, al final
          const juntar = (ts: TerminalInfo[]): TerminalInfo[] => {
            const i = p.posicion === undefined ? ts.length : Math.min(Math.max(p.posicion, 0), ts.length)
            return [...ts.slice(0, i), ...terminales, ...ts.slice(i)]
          }
          return existe
            ? vs.map((v) => (v.id === p.ventanaId ? { ...v, terminales: juntar(v.terminales), activa: terminales[0].id } : v))
            : [...vs, { ...nuevaVentana(p.ventanaId, p.nombre, terminales), modo: p.modo }]
        })
        setVentanaActiva(p.ventanaId)
        setVista('terminales')
      }),
    []
  )

  // Una pestaña suelta vuelve a su celda, a su sitio. Si la celda (o su pestaña) ya no está, vuelve como celda propia.
  const recibirSuelta = (s: PestanaSuelta, p: { ventanaId: string; nombre: string; modo: Modo }, r: TerminalInfo): void => {
    setVentanas((vs) => {
      const v = vs.find((w) => w.id === p.ventanaId)
      const c = v?.terminales.find((t) => t.id === s.celda && t.fuera?.includes(s.pestana))
      if (v && c) return vs.map((w) => (w.id !== v.id ? w : { ...w, activa: c.id, terminales: w.terminales.map((t) => (t.id === c.id ? reintegrarPestana(t, s, r) : t)) }))
      const nueva: TerminalInfo = {
        id: `${s.celda}-v${Date.now().toString(36)}`,
        titulo: s.tituloCelda,
        ...(r.cwd ? { cwd: r.cwd } : {}),
        ...(r.proyectoId ? { proyectoId: r.proyectoId } : {}),
        ...(r.ptyId ? { ptyId: r.ptyId } : {}),
        ...(r.proveedorId ? { proveedorId: r.proveedorId } : {}),
        ...(s.tipo !== 'terminal' ? { vista: s.tipo } : {}),
        ...(r.sesiones?.base ? { sesiones: { base: r.sesiones.base } } : {})
      }
      return v
        ? vs.map((w) => (w.id === v.id ? { ...w, terminales: [...w.terminales, nueva], activa: nueva.id } : w))
        : [...vs, { ...nuevaVentana(p.ventanaId, p.nombre, [nueva]), modo: p.modo }]
    })
    setVentanaActiva(p.ventanaId)
    setVista('terminales')
  }

  // Una ventana con una pestaña suelta se cerró sin devolverla (se colgó): la pestaña vuelve a su celda. Su terminal murió con
  // aquella ventana, así que aquí arranca una nueva; el Asistente y los archivos no pierden nada (están guardados).
  useEffect(
    () =>
      window.api.ventana.onHijaPerdida((s) => {
        setVentanas((vs) =>
          vs.map((w) =>
            w.id !== s.ventanaId
              ? w
              : {
                  ...w,
                  terminales: w.terminales.map((t) => {
                    if (t.id !== s.celda || !t.fuera?.includes(s.pestana)) return t
                    const c = reintegrarPestana(t, s, {})
                    if (s.tipo !== 'terminal') return c
                    if (s.pestana === 'terminal') {
                      const { ptyId: _muerto, ...sin } = c
                      return sin
                    }
                    return { ...c, extras: c.extras?.map((x) => (x.id === s.pestana ? { id: x.id, tipo: x.tipo, n: x.n } : x)) }
                  })
                }
          )
        )
      }),
    []
  )

  // ---- Atajos de teclado globales y navegador rápido (Ctrl+Mayús+P). Los atajos del chat viven en `ChatAgente`.
  const [paleta, setPaleta] = useState(false)
  // Notas de la cuenta (modal). Con el modal abierto, el propio modal atiende Ctrl+Shift+O para cerrar guardando antes.
  const [notasAbiertas, setNotasAbiertas] = useState(false)
  const recientes = useRef<string[]>([]) // `<ventana>|<terminal>`, la más reciente primero
  const activaDe = ventanas.find((v) => v.id === ventanaActiva)?.activa
  useEffect(() => {
    if (!ventanaActiva || !activaDe || vista !== 'terminales') return
    const clave = `${ventanaActiva}|${activaDe}`
    recientes.current = [clave, ...recientes.current.filter((c) => c !== clave)].slice(0, 100)
  }, [ventanaActiva, activaDe, vista])
  /** Muestra la terminal y le devuelve el foco (si ya era la activa, el panel no lo recupera solo). */
  const irATerminal = (ventanaId: string, termId: string): void => {
    enfocar(ventanaId, termId)
    window.setTimeout(() => document.querySelector<HTMLElement>('.panel.activa .xterm-helper-textarea, .panel.activa .ag-compositor textarea, .panel.activa textarea')?.focus(), 120)
  }
  const proyectoActivo = (): Proyecto | undefined => {
    const v = ventanas.find((x) => x.id === ventanaActiva)
    const t = v?.terminales.find((x) => x.id === v.activa)
    return t?.proyectoId ? datos.proyectos.find((p) => p.id === t.proyectoId) : undefined
  }
  const moverPestana = (paso: number): void => {
    if (ventanas.length === 0) return
    const i = Math.max(0, ventanas.findIndex((v) => v.id === ventanaActiva))
    setVentanaActiva(ventanas[(i + paso + ventanas.length) % ventanas.length]!.id)
    setVista('terminales')
  }
  const moverTerminal = (paso: number): void => {
    const v = ventanas.find((x) => x.id === ventanaActiva)
    if (!v || v.terminales.length === 0) return
    const i = Math.max(0, v.terminales.findIndex((t) => t.id === v.activa))
    irATerminal(v.id, v.terminales[(i + paso + v.terminales.length) % v.terminales.length]!.id)
  }
  const accionesAtajos: Record<string, () => void> = {
    ayuda: () => setVista('atajos'),
    'navegador-rapido': () => setPaleta((p) => !p),
    notas: () => setNotasAbiertas(true),
    'pestana-siguiente': () => moverPestana(1),
    'pestana-anterior': () => moverPestana(-1),
    'terminal-siguiente': () => moverTerminal(1),
    'terminal-anterior': () => moverTerminal(-1),
    'terminal-nueva': abrirLibre,
    'asistente-proyecto': () => {
      const p = proyectoActivo()
      if (p) void accionIa.current({ tipo: 'abrir-proyecto', proyectoId: p.id, vista: 'asistente' })
      else setVista('asistente')
    }
  }
  for (const v of VISTAS_RAPIDAS) accionesAtajos[`ir-${v}`] = () => setVista(v)
  accionesAtajos['ir-compilaciones'] = () => setVista('compilaciones')
  for (let n = 1; n <= 9; n++)
    accionesAtajos[`terminal-${n}`] = () => {
      const v = ventanas.find((x) => x.id === ventanaActiva)
      const t = v?.terminales[n - 1]
      if (v && t) irATerminal(v.id, t.id)
    }
  useAtajosGlobales(accionesAtajos)
  const itemsRapidos = (): ItemRapido[] => {
    const orden = (clave: string): number => {
      const i = recientes.current.indexOf(clave)
      return i < 0 ? 1e6 : i
    }
    const terminales: ItemRapido[] = ventanas.flatMap((v) =>
      v.terminales.map((t, n) => {
        const tipo = t.vista === 'asistente' ? 'asistente' : t.vista === 'archivos' ? 'archivos' : 'terminal'
        return {
          clave: `${v.id}|${t.id}`,
          titulo: t.titulo,
          detalle: v.nombre,
          tipo,
          activa: v.id === ventanaActiva && v.activa === t.id && vista === 'terminales',
          ...(v.id === ventanaActiva && n < 9 ? { atajo: formatearCombo(`Alt+${n + 1}`) } : {}),
          ir: () => irATerminal(v.id, t.id)
        } satisfies ItemRapido
      })
    )
    terminales.sort((a, b) => orden(a.clave) - orden(b.clave))
    const servs: ItemRapido[] = servicios.map((t) => ({ clave: `s|${t.id}`, titulo: t.titulo, detalle: 'Servicios', tipo: 'servicio', ir: () => setVista('servicios') }))
    const proyectos: ItemRapido[] = datos.proyectos.map((p) => ({ clave: `p|${p.id}`, titulo: p.nombre, detalle: p.ruta, tipo: 'proyecto', ir: () => abrirProyecto(p) }))
    return [...terminales, ...servs, ...proyectos]
  }

  // Cerrar una pestaña cierra también sus hijas: las celdas y pestañas sueltas que se separaron de ella.
  const cerrarConHijas = (id: string): void => {
    window.api.ventana.cerrarHijas({ ventanaId: id })
    cerrarVentana(id)
  }
  const pedirCierre = (v: Ventana): void => (v.terminales.length > 0 ? setPorCerrar(v.id) : cerrarConHijas(v.id))
  const abiertos = new Set(ventanas.map((v) => v.id))
  const terminalesPorProyecto: Record<string, number> = {}
  for (const v of ventanas) for (const t of v.terminales) if (t.proyectoId) terminalesPorProyecto[t.proyectoId] = (terminalesPorProyecto[t.proyectoId] ?? 0) + 1
  const ventanaConfirmar = ventanas.find((v) => v.id === porCerrar)

  return (
    <div className="app">
      <Sidebar
        datos={datos}
        onAbrir={(p) => abrirProyecto(p)}
        onAbrirGrupo={abrirGrupo}
        abiertos={abiertos}
        terminalesPorProyecto={terminalesPorProyecto}
        caidos={caidos}
        onNueva={abrirLibre}
        onMulti={() => setModalMulti(true)}
        onAbrirCarpeta={() => void abrirCarpeta()}
        onAgregarRuta={() => setModalAgregar({ rutas: [] })}
        proveedores={proveedores}
        onAbrirConProveedor={abrirProyecto}
        vista={vista}
        onVista={setVista}
        pendientesAsistente={solicitudes.length}
        onAbrirAsistente={abrirAsistente}
        onArranque={setArranqueDe}
        enMarcha={arranqueEnMarcha}
        serviciosActivos={servicios.length}
        email={email}
        onCuenta={onCuenta}
        onBloquear={onBloquear}
        onNotas={() => setNotasAbiertas(true)}
        pendientes={pendientes}
        avisosPorProyecto={avisosPorProyecto}
        verSinEnlazar={verSinEnlazar}
        proyectosCargados={proyectosCargados}
        onSinEnlazar={(id) => {
          setPendienteEnfocado(id ?? null)
          setVista('config')
        }}
      />
      {clonarPend && (
        <ModalClonarPendientes
          pendientes={pendientes}
          onCerrar={() => setClonarPend(false)}
          gestor={gestorPendientes}
        />
      )}
      {paleta && <NavegadorRapido items={itemsRapidos()} onCerrar={() => setPaleta(false)} />}
      {notasAbiertas && <Notas onCerrar={() => setNotasAbiertas(false)} />}
      {modalMulti && <ModalMultiproyecto datos={datos} onCerrar={() => setModalMulti(false)} onAbrir={abrirMulti} />}
      {modalAgregar && (
        <ModalAgregar
          datos={datos}
          rutasIniciales={modalAgregar.rutas}
          onCerrar={() => setModalAgregar(null)}
          onGuardado={(d) => {
            setDatos(d)
            setVista('terminales')
          }}
        />
      )}
      {arranqueDe && (
        <ArranqueProyecto
          proyecto={arranqueDe}
          onCerrar={() => setArranqueDe(null)}
          onVer={() => {
            setArranqueDe(null)
            setVista('servicios')
          }}
        />
      )}
      <Inicio
        datos={datos}
        visible={vista === 'inicio'}
        terminalesAbiertas={ventanas.reduce((a, v) => a + v.terminales.length, 0)}
        serviciosActivos={servicios.length}
        solicitudesAsistente={solicitudes.length}
        pendientesClonar={pendientes.length}
        {...(email ? { email } : {})}
        onVista={setVista}
        onAbrirProyecto={(p) => {
          abrirProyecto(p)
          setVista('terminales')
        }}
        onAgregar={() => setModalAgregar({ rutas: [] })}
      />
      <Suspense fallback={null}>
        {vista === 'config' && (
          <ConfigProyectos
            datos={datos}
            onDatos={setDatos}
            pendientes={pendientes}
            gestor={gestorPendientes}
            verSinEnlazar={verSinEnlazar}
            onVerSinEnlazar={(ver) => {
              guardarVerSinEnlazar(ver)
              setVerSinEnlazar(ver)
            }}
            {...(pendienteEnfocado ? { enfocar: pendienteEnfocado } : {})}
            onEnfocado={olvidarEnfocado}
          />
        )}
        {vista === 'agentes' && <ConfigAgentes datos={datos} biblioteca={biblioteca} onBiblioteca={setBiblioteca} />}
        {vista === 'github' && <GitHubCuenta datos={datos} onDatos={setDatos} />}
        {vista === 'remoto' && <ControlRemoto />}
        {vista === 'acceso' && <AccesoEquipo />}
        {vista === 'ngrok' && <CuentasNgrok />}
        {vista === 'proveedores' && <ConfigProveedores proveedores={proveedores} onProveedores={setProveedores} />}
      </Suspense>
      <Asistente datos={datos} visible={vista === 'asistente'} />
      <Tareas datos={datos} visible={vista === 'tareas'} />
      <Chat visible={vista === 'chat'} />
      <Llamada />
      <ContrasenaGlobal />
      <Versiones datos={datos} visible={vista === 'versiones'} onDatos={setDatos} avisos={avisosEquipos} />
      <Api visible={vista === 'api'} />
      <Compilaciones datos={datos} visible={vista === 'compilaciones'} onPedirAyuda={(proyectoId, mensaje) => void accionIa.current({ tipo: 'asistente-enviar', proyectoId, mensaje })} />
      <Videos datos={datos} visible={vista === 'videos'} />
      <Navegador visible={vista === 'navegador'} />
      {vista === 'rendimiento' && <Rendimiento />}
      {vista === 'acerca' && <AcercaDe />}
      <Servicios
        visible={vista === 'servicios'}
        terminales={servicios}
        grupoDe={grupoDeServicio}
        estados={estadosArranque}
        onCerrar={(id) => setServicios((x) => x.filter((t) => t.id !== id))}
        onPty={(id, ptyId) => setServicios((x) => x.map((t) => (t.id === id ? { ...t, ptyId } : t)))}
        onDetener={detenerServicio}
        onDetenerProyectos={(ids) => ids.forEach((proyectoId) => void window.api.arranque.operar('detener', { proyectoId }).catch(() => undefined))}
      />
      {vista === 'atajos' && (
        <Suspense fallback={null}>
          <Atajos />
        </Suspense>
      )}
      {controlPcAbierto && (
        <Suspense fallback={null}>
          <ControlarPc visible={vista === 'controlar-pc'} />
        </Suspense>
      )}
      {guiaAbierta && (
        <Suspense fallback={null}>
          <Documentacion visible={vista === 'guia'} />
        </Suspense>
      )}
      {/* siempre montado (oculto en las pantallas de configuración) para no matar los procesos de las terminales */}
      {avisoConexion && (
        <div className="aviso-conexion" role="alert">
          <span>{avisoConexion}</span>
          <button className="icono" onClick={() => setAvisoConexion(null)} aria-label="Cerrar aviso">
            ✕
          </button>
        </div>
      )}
      <main className="principal" style={{ display: vista !== 'terminales' ? 'none' : 'flex' }}>
        <div className="ventanas" role="tablist" ref={barraPestanas}>
          {ventanas.map((v) => (
            <div
              key={v.id}
              role="tab"
              aria-selected={v.id === ventanaActiva}
              tabIndex={0}
              className={`ventana-tab${v.id === ventanaActiva ? ' activa' : ''}${separando?.id === v.id ? ' arrastrada' : ''}`}
              title={`${v.nombre} · arrastra hacia abajo para abrirla en otra ventana`}
              onPointerDown={(e) => pestanaAbajo(e, v)}
              onPointerMove={pestanaMueve}
              onPointerUp={(e) => pestanaSuelta(e, v)}
              onPointerCancel={() => {
                drag.current = null
                setSeparando(null)
              }}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setVentanaActiva(v.id)}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault()
                  pedirCierre(v)
                }
              }}
            >
              <IconoTerminal />
              <span className="ventana-nombre">{v.nombre}</span>
              <span className="contador">{v.terminales.length}</span>
              <button
                className="cerrar separar"
                title="Abrir en una ventana nueva"
                disabled={v.terminales.length === 0 || v.terminales.some((t) => !t.ptyId || extrasSinPty(t) || !!t.fuera?.length)}
                onClick={(e) => {
                  e.stopPropagation()
                  separar(v)
                }}
              >
                <IconoVentana />
              </button>
              <button
                className="cerrar"
                title="Cerrar pestaña"
                onClick={(e) => {
                  e.stopPropagation()
                  pedirCierre(v)
                }}
              >
                <IconoCerrar />
              </button>
            </div>
          ))}
          <button className="icono nueva-pestana" title="Pestaña nueva con una terminal" onClick={nuevaPestana}>
            <IconoMas />
          </button>
        </div>

        {separando && (
          <div className="pestana-fantasma" style={{ left: separando.x, top: separando.y }}>
            <IconoVentana /> Soltar para abrir «{ventanas.find((v) => v.id === separando.id)?.nombre}» en una ventana nueva
          </div>
        )}

        {ventanas.length === 0 && (
          <EstadoVacio
            icono={<IconoTerminal />}
            titulo="Sin pestañas abiertas"
            texto="Abre un grupo con ▶ en la barra lateral (una pestaña por grupo), elige un proyecto o crea una pestaña nueva."
            accion={
              <button className="primario" onClick={nuevaPestana}>
                <IconoMas /> Nueva terminal
              </button>
            }
          />
        )}

        {ventanas.map((v) => (
          <section key={v.id} className="ventana" style={{ display: v.id === ventanaActiva ? 'flex' : 'none' }}>
            <div className="barra">
              <span className="barra-info">
                <span className="punto" /> {v.terminales.length} {v.terminales.length === 1 ? 'terminal' : 'terminales'}
              </span>
              <div className="barra-acciones">
                <div className="menu-nueva">
                  <button onClick={() => setMenuNueva(menuNueva === v.id ? null : v.id)} aria-haspopup="menu" aria-expanded={menuNueva === v.id}>
                    <IconoMas /> Terminal
                  </button>
                  {menuNueva === v.id && (
                    <div className="menu-ia menu-nueva-lista" role="menu" onMouseDown={(e) => e.stopPropagation()}>
                      <div className="menu-ia-tit">Nueva terminal en «{v.nombre}»</div>
                      {sinRaiz(datos.proyectos.filter((p) => claveDe(p).id === v.id))
                        .map((p) => (
                          <button key={p.id} role="menuitem" onClick={() => agregarEnVentana(v, p)} title={p.ruta}>
                            <IconoTerminal />
                            <span>{p.nombre}</span>
                          </button>
                        ))}
                      <button role="menuitem" onClick={() => agregarEnVentana(v)}>
                        <IconoTerminal />
                        <span>Terminal vacía (carpeta personal)</span>
                      </button>
                      {(() => {
                        const ps = datos.proyectos.filter((p) => claveDe(p).id === v.id)
                        const raiz = ps.length >= 2 ? raizComun(ps.map((p) => p.ruta)) : undefined
                        return raiz ? (
                          <button role="menuitem" onClick={() => void agregarGeneral(v, raiz)} title={`${raiz} · terminal, asistente y archivos`}>
                            <IconoTerminal />
                            <span>Terminal general (raíz: terminal, asistente y archivos)</span>
                          </button>
                        ) : null
                      })()}
                    </div>
                  )}
                </div>
                {v.modo === 'rejilla' && v.personalizado && (
                  <button onClick={() => cambiar(v.id, (x) => ({ ...x, reiniciarLayout: x.reiniciarLayout + 1 }))} title="Volver a la cuadrícula automática">
                    <IconoReiniciar /> Reorganizar
                  </button>
                )}
                <div className="segmentado" role="group" aria-label="Vista">
                  <button className={v.modo === 'rejilla' ? 'on' : ''} onClick={() => cambiar(v.id, (x) => ({ ...x, modo: 'rejilla' }))} title="Rejilla">
                    <IconoRejilla /> Rejilla
                  </button>
                  <button className={v.modo === 'pestanas' ? 'on' : ''} onClick={() => cambiar(v.id, (x) => ({ ...x, modo: 'pestanas' }))} title="Una terminal a la vez">
                    <IconoPestanas /> Pestañas
                  </button>
                </div>
              </div>
            </div>
            <TerminalGrid
              terminales={v.terminales}
              activa={v.activa}
              modo={v.modo}
              reiniciarLayout={v.reiniciarLayout}
              claveLayout={v.id}
              onPersonalizado={(p) => cambiar(v.id, (x) => (x.personalizado === p ? x : { ...x, personalizado: p }))}
              onActivar={(t) => cambiar(v.id, (x) => (x.activa === t ? x : { ...x, activa: t }))}
              onCerrar={(t) => {
                window.api.ventana.cerrarHijas({ celdas: [t] }) // sus pestañas sueltas en otras ventanas se cierran con ella
                cerrarTerminal(v.id, t)
              }}
              onPty={(t, pty) => alPty(v.id, t, pty)}
              onVista={(t, vis) => cambiar(v.id, (x) => ({ ...x, terminales: x.terminales.map((y) => (y.id === t ? { ...y, vista: vis, extraActiva: undefined } : y)) }))}
              onPestanas={(t, op) => sobrePestanas(v.id, t, op)}
              onSeparar={(t, pos) => separarCelda(v, t, pos)}
              onSepararPestana={(t, pestana, pos) => separarPestana(v, t, pestana, pos)}
            />
          </section>
        ))}
      </main>

      {ventanaConfirmar && (
        <ModalConfirmar
          titulo={`Cerrar «${ventanaConfirmar.nombre}»`}
          texto={`Se cerrarán sus ${ventanaConfirmar.terminales.length} terminal${ventanaConfirmar.terminales.length === 1 ? '' : 'es'} y los procesos que estén ejecutando, también los de las celdas o pestañas que separaste de ella en otras ventanas.`}
          etiqueta="Cerrar pestaña" tono="aviso"
          onConfirmar={() => cerrarConHijas(ventanaConfirmar.id)}
          onCerrar={() => setPorCerrar(null)}
        />
      )}
    </div>
  )
}
