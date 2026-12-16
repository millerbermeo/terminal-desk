import type { DestinoActivacion } from '@shared/ipc'
import type { Proveedor, Recurso } from '@shared/modelos'
import type { EstadoRemoto } from '@shared/remoto'
import type { OperacionProgramadas } from '@shared/programadas'
import type { Nucleo } from '../core'
import type { GestorArchivos } from '../archivos'
import { opcionesBusqueda } from '@shared/busqueda-proyecto'

type E = Record<string, unknown>
type Operador = (op: string, entrada: E) => Promise<unknown>

/** Lo que el celular ve en vez del valor de una variable de entorno de un proveedor (al guardar, este valor conserva el anterior). */
export const VALOR_TAPADO = '••••••'

/**
 * Lo que necesitan los módulos remotos: los mismos servicios que atienden a la interfaz del escritorio por IPC. Así el celular hace
 * exactamente lo mismo que la ventana del PC (y pasa por las mismas validaciones), sin una segunda implementación.
 */
export interface DepsModulosRemotos {
  nucleo: Nucleo
  tareas: Operador
  git: Operador
  github: Operador
  api: Operador
  chat: Operador
  equipos: Operador
  historial: Operador
  arranque: Operador
  /** Exponer servicios con ngrok (cuentas, ajuste de cada servicio y túneles). */
  ngrok: Operador
  /** Compilaciones de apps móviles (más `descargar`: el artefacto al celular, con el tope de Ajustes). */
  compilaciones: Operador
  /** Videos tutoriales (más `descargar`: el MP4 al celular, con el tope de Videos → Ajustes). */
  videos: Operador
  credenciales: Operador
  chrome: Operador
  /** Operaciones de cuenta (`sesion:cuenta`) que tienen sentido desde el celular. */
  cuenta: Operador
  /** «Acceso al equipo» del Asistente (sin elegir carpeta: el diálogo es del PC). */
  acceso: Operador
  archivos(): GestorArchivos | undefined
  programadas(): { operar(o: OperacionProgramadas): Promise<unknown> } | undefined
  remoto: { estado(): EstadoRemoto; revocar(vinculoId: string): Promise<EstadoRemoto>; nuevoQr(minutos?: unknown): Promise<EstadoRemoto> }
  proyectos: {
    listar(): Promise<unknown>
    validarRuta(ruta: string): Promise<unknown>
    sugerirRutas(prefijo: string): Promise<unknown>
    agregar(sol: E): Promise<unknown>
    eliminar(id: string): Promise<unknown>
    moverGrupo(id: string, grupoId: string | null): Promise<unknown>
    renombrar(id: string, nombre: string): Promise<unknown>
    cambiarCarpeta(id: string, ruta: string, confirmar: boolean): Promise<unknown>
    eliminarGrupo(id: string): Promise<unknown>
    cambiarModo(grupoId: string | null, modo: string): Promise<unknown>
  }
  agentes: {
    listar(): Promise<unknown>
    guardar(r: Recurso): Promise<unknown>
    eliminar(id: string): Promise<unknown>
    activar(d: DestinoActivacion, id: string, activo: boolean): Promise<unknown>
    sugerir(id: string): Promise<unknown>
    carpeta(id: string): Promise<unknown>
    copiar(s: { origenId: string; destinoId: string; items: { tipo: 'skill'; clave: string }[]; sobrescribir: boolean }): Promise<unknown>
  }
  proveedores: {
    listar(): Promise<Proveedor[]>
    guardar(p: Proveedor): Promise<unknown>
    eliminar(id: string): Promise<unknown>
  }
  ajustes: { leer(clave: string): Promise<unknown>; fijar(clave: string, cambios: E): Promise<unknown> }
  mcpExterno: { estado(): Promise<unknown>; instalar(cliente: string, instalar: boolean): Promise<unknown> }
  puertos(): Promise<unknown>
  /** Dictado por voz: el celular sube su grabación y este equipo la transcribe con su Whisper (solo el texto, no envía nada). */
  voz: { estado(): unknown; transcribirAudio(audio: Uint8Array, idioma?: unknown): Promise<unknown> }
}

const t = (v: unknown, max = 4000): string => (typeof v === 'string' ? v.slice(0, max) : typeof v === 'number' ? String(v) : '')
const opcional = (v: unknown): string | undefined => (typeof v === 'string' && v ? v.slice(0, 200) : undefined)
const id = (v: unknown): string => {
  const s = t(v, 200)
  if (!s) throw new Error('Falta el identificador.')
  return s
}
const sinDatos = (): never => {
  throw new Error('Ese módulo no está disponible en este Odesk Code.')
}

/** Crea el despachador `operar(modulo, op, entrada)` del control remoto. La política (qué se permite y qué pide contraseña) va antes. */
export function crearModulosRemotos(d: DepsModulosRemotos): (modulo: string, op: string, entrada: E) => Promise<unknown> {
  const n = d.nucleo
  const ia = async (op: string, e: E): Promise<unknown> => {
    switch (op) {
      case 'modelos':
        return n.modelos()
      case 'uso':
        return n.medidor.resumen()
      case 'usoPlan':
        await n.actualizarPlan()
        return n.medidor.resumen()
      case 'bitacora':
        return n.bitacoraUso.leer(Math.min(Math.max(Math.floor(Number(e.dias) || 7), 1), 90))
      case 'cuentaEstado':
        return n.cuentaEstado()
      case 'cuentaProveedor':
        if (e.proveedor !== 'suscripcion' && e.proveedor !== 'api') throw new Error('Proveedor no válido.')
        return n.cuentaProveedor(e.proveedor)
      case 'cuentaIniciar':
        return n.cuentaIniciarSesion(opcional(e.id))
      case 'cuentaCerrar':
        return n.cuentaCerrarSesion(opcional(e.id))
      case 'cuentaAgregar':
        return n.cuentaAgregar(t(e.nombre, 80))
      case 'cuentaQuitar':
        return n.cuentaQuitar(id(e.id))
      case 'cuentaActivar':
        return n.cuentaActivar(id(e.id))
      case 'cuentaAuto':
        return n.cuentaCambioAutomatico(e.activo === true)
      case 'mcpEstado':
        return n.mcp.estado()
      case 'mcpReiniciar':
        return n.iniciarMcp()
      case 'memoriaListar':
        return n.memoria.listar(opcional(e.proyectoId))
      case 'memoriaGuardar':
        return n.memoria.guardar(e.entrada as never, opcional(e.proyectoId))
      case 'memoriaEliminar':
        return n.memoria.eliminar(id(e.id), opcional(e.proyectoId))
      case 'trazasListar':
        return n.listarTrazas(typeof e.limite === 'number' ? Math.min(Math.max(e.limite, 1), 200) : 50)
      case 'trazaObtener':
        return n.obtenerTraza(id(e.id))
      case 'trazaEliminar':
        return n.eliminarTraza(id(e.id))
      case 'evalsSuites':
        return n.evalsSuites()
      case 'evalsEjecutar':
        return n.ejecutarEvals(id(e.suiteId), Array.isArray(e.casos) ? e.casos.map(String).slice(0, 200) : undefined)
      case 'evalsInformes':
        return n.evalsInformes(id(e.suiteId))
      case 'permisosListar':
        return n.permisos.listar(opcional(e.ambito))
      case 'permisosAgregar':
        return n.permisos.agregar(e.regla as never, opcional(e.ambito))
      case 'permisosEliminar':
        return n.permisos.eliminar(id(e.id), opcional(e.ambito))
      case 'comandosListar':
        return n.comandos.listar(opcional(e.ambito))
      case 'comandosEfectivos':
        return n.comandos.efectivos(opcional(e.proyectoId))
      case 'comandosGuardar':
        return n.comandos.guardar(e.comando as never, opcional(e.ambito))
      case 'comandosEliminar':
        return n.comandos.eliminar(id(e.nombre), opcional(e.ambito))
      case 'programadasListar':
      case 'programadasGuardar':
      case 'programadasEliminar':
      case 'programadasDetener':
      case 'programadasEjecutar': {
        const p = d.programadas() ?? sinDatos()
        if (op === 'programadasListar') return p.operar({ op: 'listar', ...(opcional(e.proyectoId) ? { proyectoId: opcional(e.proyectoId)! } : {}) })
        if (op === 'programadasGuardar') return p.operar({ op: 'guardar', tarea: e.tarea as never })
        if (op === 'programadasEliminar') return p.operar({ op: 'eliminar', id: id(e.id) })
        return p.operar({ op: op === 'programadasDetener' ? 'detener' : 'ejecutar', id: id(e.id) })
      }
      case 'worktreesListar':
        return n.listarWorktrees(id(e.proyectoId))
      case 'worktreeDescartar':
        return n.descartarWorktree(id(e.proyectoId), id(e.id))
      case 'worktreePublicar':
        return n.publicarWorktree(id(e.proyectoId), id(e.id), () => undefined)
      case 'sesionesListar':
        return n.sesiones.listar(opcional(e.proyectoId))
      case 'sesionBorrar':
        return n.borrarSesion(id(e.id))
      case 'traspasar':
        return n.traspasarContexto(id(e.id))
      case 'contextoUso':
        return n.contextoUso(id(e.sesionId))
      case 'navegadorSesiones':
        return n.navegadorSesiones(e.accion === 'borrar' || e.accion === 'activar' || e.accion === 'desactivar' ? e.accion : 'estado')
      case 'navegadorSesion':
        return e.vaciar === true ? n.navegadorSesionVaciar(id(e.id)) : n.navegadorSesionTamano(id(e.id))
      case 'ajustesLeer':
        return d.ajustes.leer(t(e.clave, 100) || 'global')
      case 'ajustesFijar':
        return d.ajustes.fijar(t(e.clave, 100) || 'global', { ...(Object.hasOwn(e, 'modelo') ? { modelo: e.modelo } : {}), ...(Object.hasOwn(e, 'autonomia') ? { autonomia: e.autonomia } : {}), ...(Object.hasOwn(e, 'esfuerzo') ? { esfuerzo: e.esfuerzo } : {}) })
      default:
        throw new Error(`Operación desconocida: ${op}`)
    }
  }

  const archivos = async (op: string, e: E): Promise<unknown> => {
    const g = d.archivos() ?? sinDatos()
    const p = id(e.proyectoId)
    switch (op) {
      case 'listar':
        return g.listar(p, t(e.ruta, 2000))
      case 'listarTodos':
        return g.listarTodos(p)
      case 'leer': {
        const r = await g.leer(p, id(e.ruta))
        // Los sobres del relevo tienen tope: un archivo enorme llega cortado y el celular lo abre solo para leer.
        if (r.ok && r.contenido.length > 300_000) return { ...r, contenido: r.contenido.slice(0, 300_000), truncado: true }
        return r
      }
      case 'guardar':
        return g.guardar(p, id(e.ruta), typeof e.contenido === 'string' ? e.contenido : '', typeof e.mtime === 'number' ? e.mtime : undefined)
      case 'crear':
        return g.crear(p, id(e.ruta), e.tipo === 'carpeta' ? 'carpeta' : 'archivo')
      case 'renombrar':
        return g.renombrar(p, id(e.desde), id(e.hasta))
      case 'borrar':
        return g.borrar(p, id(e.ruta))
      case 'duplicar':
        return g.duplicar(p, id(e.ruta))
      case 'estadoGit':
        return g.estadoGit(p)
      case 'buscarTexto':
        return g.buscarTexto(p, t(e.consulta, 2000), opcionesBusqueda(e.opciones))
      case 'reemplazarTexto':
        return g.reemplazarTexto(p, t(e.consulta, 2000), opcionesBusqueda(e.opciones), t(e.reemplazo, 20_000), Array.isArray(e.rutas) ? e.rutas.map(String).slice(0, 5000) : [])
      case 'contenidoGit':
        return g.contenidoGit(p, id(e.ruta))
      case 'rama':
        return g.rama(p)
      default:
        throw new Error(`Operación desconocida: ${op}`)
    }
  }

  const proyectos = async (op: string, e: E): Promise<unknown> => {
    const p = d.proyectos
    switch (op) {
      case 'listar':
        return p.listar()
      case 'validarRuta':
        return p.validarRuta(id(e.ruta))
      case 'sugerirRutas':
        return p.sugerirRutas(t(e.prefijo, 2000))
      case 'agregar':
        return p.agregar(e)
      case 'eliminar':
        return p.eliminar(id(e.id))
      case 'moverGrupo':
        return p.moverGrupo(id(e.id), opcional(e.grupoId) ?? null)
      case 'renombrar':
        return p.renombrar(id(e.id), t(e.nombre, 200))
      case 'cambiarCarpeta':
        return p.cambiarCarpeta(id(e.id), id(e.ruta), e.confirmar === true)
      case 'eliminarGrupo':
        return p.eliminarGrupo(id(e.id))
      case 'cambiarModo':
        return p.cambiarModo(opcional(e.grupoId) ?? null, t(e.modo, 20))
      default:
        throw new Error(`Operación desconocida: ${op}`)
    }
  }

  const agentes = async (op: string, e: E): Promise<unknown> => {
    const a = d.agentes
    switch (op) {
      case 'listar':
        return a.listar()
      case 'guardar':
        return a.guardar(e.recurso as Recurso)
      case 'eliminar':
        return a.eliminar(id(e.id))
      case 'activar':
        return a.activar(e.destino as DestinoActivacion, id(e.id), e.activo === true)
      case 'sugerir':
        return a.sugerir(id(e.proyectoId))
      case 'carpeta':
        return a.carpeta(id(e.proyectoId))
      case 'copiar': {
        // Solo skills: un elemento de otro tipo (agentes de versiones anteriores del móvil) se descarta.
        const items = Array.isArray(e.items) ? (e.items as { tipo?: unknown; clave?: unknown }[]).filter((i) => i.tipo === 'skill').map((i) => ({ tipo: 'skill' as const, clave: t(i.clave, 200) })) : []
        return a.copiar({ origenId: id(e.origenId), destinoId: id(e.destinoId), items, sobrescribir: e.sobrescribir === true })
      }
      default:
        throw new Error(`Operación desconocida: ${op}`)
    }
  }

  const proveedores = async (op: string, e: E): Promise<unknown> => {
    const p = d.proveedores
    switch (op) {
      case 'listar':
        // Las variables de entorno (claves de API…) no salen del PC: el celular ve sus nombres.
        return (await p.listar()).map((x) => ({ ...x, env: Object.fromEntries(Object.keys(x.env ?? {}).map((k) => [k, VALOR_TAPADO])) }))
      case 'guardar': {
        const nuevo = e.proveedor as Proveedor | undefined
        if (!nuevo || typeof nuevo !== 'object') throw new Error('Falta el proveedor.')
        const previo = nuevo.id ? (await p.listar()).find((x) => x.id === nuevo.id) : undefined
        const env = Object.fromEntries(Object.entries(nuevo.env ?? {}).map(([k, v]) => [k, v === VALOR_TAPADO ? (previo?.env?.[k] ?? '') : String(v)]))
        return p.guardar({ ...nuevo, env })
      }
      case 'eliminar':
        return p.eliminar(id(e.id))
      default:
        throw new Error(`Operación desconocida: ${op}`)
    }
  }

  const remoto = async (op: string, e: E): Promise<unknown> => {
    // El QR vigente no viaja salvo que se pida uno nuevo (para vincular otro celular desde este).
    const sinQr = (x: EstadoRemoto) => ({ ...x, qr: undefined })
    if (op === 'estado') return sinQr(d.remoto.estado())
    if (op === 'revocar') return sinQr(await d.remoto.revocar(id(e.vinculoId)))
    if (op === 'nuevoQr') return d.remoto.nuevoQr(e.minutos)
    throw new Error(`Operación desconocida: ${op}`)
  }

  const mcpExterno = async (op: string, e: E): Promise<unknown> => {
    if (op === 'estado') return d.mcpExterno.estado()
    if (op === 'instalar' || op === 'quitar') return d.mcpExterno.instalar(id(e.cliente), op === 'instalar')
    throw new Error(`Operación desconocida: ${op}`)
  }

  const tabla: Record<string, Operador> = {
    tareas: d.tareas,
    git: d.git,
    github: d.github,
    api: d.api,
    chat: d.chat,
    equipos: d.equipos,
    historial: d.historial,
    arranque: d.arranque,
    ngrok: d.ngrok,
    compilaciones: d.compilaciones,
    videos: d.videos,
    credenciales: d.credenciales,
    chrome: d.chrome,
    cuenta: d.cuenta,
    acceso: d.acceso,
    ia,
    archivos,
    proyectos,
    agentes,
    proveedores,
    remoto,
    mcpExterno,
    navegador: async (op) => {
      if (op === 'puertos') return d.puertos()
      throw new Error(`Operación desconocida: ${op}`)
    },
    voz: async (op, e) => {
      if (op === 'estado') return d.voz.estado()
      if (op === 'transcribir') {
        // `datos` lo pone `operar` con el archivo subido antes (`subida`).
        if (!(e.datos instanceof Uint8Array)) throw new Error('Falta la grabación.')
        return d.voz.transcribirAudio(e.datos, e.idioma)
      }
      throw new Error(`Operación desconocida: ${op}`)
    }
  }
  return (modulo, op, entrada) => {
    const f = Object.hasOwn(tabla, modulo) ? tabla[modulo] : undefined
    if (!f) return Promise.reject(new Error(`Módulo desconocido: ${modulo}`))
    return f(op, entrada)
  }
}
