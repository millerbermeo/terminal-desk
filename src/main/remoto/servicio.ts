import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { AUTONOMIA_POR_DEFECTO, ESFUERZO_POR_DEFECTO, sonnetMasAvanzado, type AjustesAsistente } from '@shared/ajustes'
import { HERRAMIENTAS_APP, confirmacionApp } from '@shared/app-herramientas'
import type { DecisionHumana, EjecucionIniciada, EventoAgente, SolicitudAgente } from '@shared/core/agente'
import type { ResumenSesion, SesionGuardada, TurnoGuardado } from '@shared/core/sesion'
import type { ResultadoHerramienta } from '@shared/core/herramientas'
import type { Adjunto } from '@shared/core/adjuntos'
import type { ComandoUsuario } from '@shared/core/comandos'
import { HERRAMIENTAS_GIT } from '@shared/git-herramientas'
import { HERRAMIENTAS_GITHUB } from '@shared/github-herramientas'
import { HERRAMIENTAS_MEMORIA } from '@shared/memoria-herramientas'
import { HERRAMIENTAS_TAREAS } from '@shared/tareas-herramientas'
import { HERRAMIENTAS_NAVEGADOR } from '@shared/navegador-herramientas'
import { NAVEGADOR_REMOTO, avisoPolitica, politicaRemota } from '@shared/remoto-modulos'
import {
  BLOQUEO_CONTRASENA_MS,
  MAX_FALLOS_CONTRASENA,
  DESBLOQUEO_TERMINALES_MS,
  HERRAMIENTAS_CON_DESBLOQUEO,
  METODOS_REMOTOS,
  vigenciaQr,
  type ActividadRemota,
  type CambioPregunta,
  type CanalRemoto,
  type CodigoErrorRemoto,
  type EjecucionRemota,
  type EstadoRemoto,
  type MensajeRemoto,
  type MetodoRemoto,
  type PreguntaOdesk,
  type SolicitudPendiente,
  type VinculoRemoto
} from '@shared/remoto'
import {
  FiltroRepeticion,
  abrirSobre,
  azar,
  cifrarSobre,
  claveDePareja,
  codificarQr,
  igualesSeguro,
  nuevaIdentidad,
  publicaDe,
  pruebaVinculacion
} from '@shared/remoto-cripto'
import { adjuntosDeTurno, aligerarTurno, aplicarEvento, bytesUtf8, paginarTurnos, reducirEvento, resolverSolicitud, turnoDesdeGuardado, turnoNuevo, type EventoRemoto, type TurnoRemoto } from '@shared/remoto-turnos'
import type { Cifrador } from '../github/token'
import { esDestructiva } from '../core/guardrails/destructivo'
import { interpretarComando, listaComandos } from './comandos'
import { busAsistente, type AvisoBus } from './bus'
import { ConexionRemota, type DepsConexionRemota, type EstadoConexion, type MensajeServidor } from './conexion'

type ResultadoAuth = { ok: true } | { ok: false; motivo: string }
type ControlApp = { ejecutar(nombre: string, e: Record<string, unknown>, ctx: { proyectoId?: string; cliente?: string }): Promise<ResultadoHerramienta> }

export interface DepsRemoto {
  /** Archivo donde se guarda la identidad y los celulares autorizados (cifrado con el llavero del sistema). */
  archivo: string
  cifrador: Cifrador
  equipo(): Promise<{ id: string; nombre: string }>
  plataforma: string
  version: string
  servidor: { url(): string; token(): Promise<string | undefined>; get<T>(ruta: string): Promise<T>; delete(ruta: string): Promise<unknown> }
  nucleo: {
    ejecutar(sol: SolicitudAgente, alEvento: (e: EventoAgente) => void): Promise<EjecucionIniciada>
    cancelar(id: string): void
    responder(solicitudId: string, d: DecisionHumana): boolean
    sesiones: {
      listar(proyectoId?: string): Promise<ResumenSesion[]>
      transcripcion(id: string): Promise<SesionGuardada | undefined>
      /** Reemplaza la transcripción visible (la interfaz guarda la suya; las ejecuciones del celular se guardan aquí). */
      guardarTranscripcion(id: string, turnos: readonly TurnoGuardado[], proyectoId?: string): Promise<void>
    }
    modelos(): Promise<readonly { id: string }[]>
    registrarArchivoTocado?(proyectoId: string | undefined, ev: EventoAgente): void
    /** Comandos «/» del usuario (globales + los del proyecto). */
    comandos?(proyectoId?: string): Promise<ComandoUsuario[]>
    ejecutarComando?(proyectoId: string, nombre: string, argumentos: string, alEvento: (e: EventoAgente) => void): Promise<{ ejecucionId: string }>
    preguntarLateral?(ejecucionId: string, prompt: string, alEvento: (e: EventoAgente) => void, adjuntos?: string[]): Promise<EjecucionIniciada>
    rebobinar?(sesionId: string, mensajeId: string, soloVer: boolean): Promise<unknown>
    adjuntos?: { guardar(nombre: string, datos: Uint8Array): Promise<Adjunto>; obtener?(id: string): Promise<Adjunto | undefined> }
    /** Herramientas del MCP `odesk` (tareas, git, GitHub, memoria y navegador integrado). */
    ejecutarOdesk?(nombre: string, entrada: unknown, ctx: { proyectoId?: string; cliente?: string }): Promise<ResultadoHerramienta>
  }
  /**
   * Módulos de la interfaz del escritorio (`@shared/remoto-modulos`): las mismas operaciones que usa la ventana del PC. Sin esto el
   * celular solo tiene el Asistente y las herramientas.
   */
  modulos?(modulo: string, op: string, entrada: Record<string, unknown>, ctx: { cliente: string }): Promise<unknown>
  proyectos(): Promise<{ id: string; nombre: string; ruta: string; grupoId?: string | null }[]>
  ajustes(clave: string): Promise<AjustesAsistente>
  control(): ControlApp | undefined
  ejecutarHerramienta(control: ControlApp | undefined, nombre: string, entrada: unknown, ctx: { cliente: string }, confirmar: (pregunta: string) => Promise<boolean>): Promise<ResultadoHerramienta>
  verificarPassword(password: string): Promise<ResultadoAuth>
  verificarSudo(solicitudId: string, password: string): Promise<ResultadoAuth>
  generarQr(texto: string): Promise<string>
  alCambio(e: EstadoRemoto): void
  /** Aviso visible en el escritorio (lo hace la interfaz o una notificación del sistema). */
  avisar?(texto: string): void
  crearConexion?(deps: DepsConexionRemota): ConexionRemota
  /** Confirmaciones de Odesk (diálogos nativos del escritorio) que también se contestan desde el celular (`main/preguntas-odesk.ts`). */
  preguntas?: {
    pendientes(): PreguntaOdesk[]
    responder(id: string, boton: number): boolean
    alCambio(fn: (c: CambioPregunta) => void): () => void
  }
  ahora?(): number
}

interface Autorizado {
  publica: string
  nombre: string
  plataforma?: string
  desde: number
}

interface Guardado {
  secreta: string
  activo: boolean
  autorizados: Record<string, Autorizado>
}

interface Viva extends EjecucionRemota {
  turno: TurnoRemoto
  /** Último número de evento enviado a los celulares (ver `EjecucionRemota.seq`). */
  seq: number
}

class ErrorRemoto extends Error {
  constructor(
    mensaje: string,
    readonly codigo: CodigoErrorRemoto
  ) {
    super(mensaje)
  }
}

const ID_CONTROLADOR = /^[A-Za-z0-9._-]{8,64}$/
/**
 * Tope (bytes UTF-8 del JSON) de una respuesta al celular. El sobre cifrado va en base64 (×4/3) y el relevo admite 512 KB: con
 * 400.000 *caracteres* (lo de antes) una conversación larga con acentos pasaba del tope y el celular solo recibía un error.
 */
const MAX_RESPUESTA = 340_000
/** Presupuesto de una página de la transcripción (deja sitio para la ejecución en vivo en la misma respuesta). */
const MAX_PAGINA_TRANSCRIPCION = 200_000
const MAX_TURNOS_PAGINA = 30
/** Una ejecución en vivo que viaja dentro de una respuesta (transcripción, lista de ejecuciones). */
const MAX_VIVA_RESPUESTA = 100_000
const pesoJson = (v: unknown): number => bytesUtf8(JSON.stringify(v) ?? '')
/** Tope de un adjunto subido desde el celular y de cada trozo (los sobres del relevo tienen 512 KB en base64 cifrado). */
const MAX_ADJUNTO_BYTES = 20 * 1024 * 1024
const TROZO_ADJUNTO_BYTES = 256 * 1024
/** Lo que un módulo devuelve en binario (un adjunto del chat) se baja por trozos con `descarga`; caduca a los 10 min. */
const MAX_DESCARGA_BYTES = 30 * 1024 * 1024
/** Múltiplo de 3: el base64 de cada trozo no lleva relleno y el celular puede juntarlos tal cual. */
const TROZO_DESCARGA_BYTES = 255 * 1024
/**
 * Del MCP `odesk`, además de las de la app: tablero de tareas, git, GitHub, memoria y el navegador integrado (este, con el
 * desbloqueo de 15 min: la página puede tener sesiones abiertas). Nunca credenciales.
 */
const HERRAMIENTAS_EXTRA = [...HERRAMIENTAS_TAREAS, ...HERRAMIENTAS_GIT, ...HERRAMIENTAS_GITHUB, ...HERRAMIENTAS_MEMORIA, ...HERRAMIENTAS_NAVEGADOR.filter((h) => NAVEGADOR_REMOTO.has(h.nombre))]
const idsAdjuntos = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && /^[A-Za-z0-9_.-]{1,100}$/.test(x)).slice(0, 5) : [])
const MAX_ACTIVIDAD = 40
/** Los trozos de texto del Asistente se juntan antes de cifrarlos y mandarlos (menos sobres, mismo efecto en pantalla). */
const AGRUPAR_DELTAS_MS = 120

const texto = (v: unknown, max: number): string | undefined => (typeof v === 'string' ? v.slice(0, max) : undefined)

/**
 * Acota una respuesta que no cabe en un sobre: textos larguísimos (diffs, cuerpos de respuesta) y listas enormes se cortan con
 * una marca, así el celular ve lo principal en vez de un error.
 */
function recortar(v: unknown, prof = 0): unknown {
  if (typeof v === 'string') return v.length > 60_000 ? `${v.slice(0, 60_000)}\n… (recortado: ${v.length - 60_000} caracteres más; ábrelo en el PC)` : v
  if (Array.isArray(v)) return (v.length > 300 ? v.slice(0, 300) : v).map((x) => recortar(x, prof + 1))
  if (v && typeof v === 'object' && prof < 12) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, recortar(x, prof + 1)]))
  return v
}

/**
 * Control remoto de este escritorio desde celulares vinculados. Apagado por defecto: la persona lo activa en el panel «Control
 * desde el celular» y vincula cada celular escaneando un QR (de un solo uso; caduca a los minutos elegidos, 30 por defecto).
 *
 * Seguridad:
 * - Solo se obedece a celulares autorizados AQUÍ (su clave pública, guardada cifrada con el llavero). Lo que diga el servidor no
 *   basta: un sobre que no abra con la clave de la pareja se descarta.
 * - Métodos en lista cerrada (`METODOS_REMOTOS`), entradas validadas, respuestas acotadas.
 * - Toda aprobación desde el celular (y toda herramienta que cierra, para, quita…) exige la contraseña del usuario del sistema,
 *   verificada aquí con `sudo -S -k -v` (o la de Windows). Tras 5 fallos, bloqueado 5 min para ese celular.
 */
export class ServicioRemoto {
  private datos?: Guardado
  private persistente = false
  private escrituras: Promise<void> = Promise.resolve()
  private conexion: ConexionRemota
  private estadoConexion: EstadoConexion = 'desconectado'
  private equipo?: { id: string; nombre: string }
  private qr?: { vinculacionId: string; secreto: string; expira: number; texto: string; imagen: string }
  private vinculos: Omit<VinculoRemoto, 'enLinea'>[] = []
  private readonly enLinea = new Set<string>()
  private readonly suscritos = new Set<string>()
  private readonly claves = new Map<string, Uint8Array>()
  private readonly filtro: FiltroRepeticion
  private readonly vivas = new Map<string, Viva>()
  private readonly huerfanos = new Map<string, EventoRemoto[]>()
  private readonly fallos = new Map<string, { n: number; hasta: number }>()
  private readonly colaContrasena = new Map<string, Promise<void>>()
  /** Turnos de «Preguntar ahora» que esperan a que se guarde el turno de su tarea (conversación aún sin guardar). */
  private readonly lateralesPendientes = new Map<string, TurnoGuardado[]>()
  /** Adjuntos que un celular está subiendo por trozos. */
  private readonly subidas = new Map<string, { de: string; nombre: string; bytes: number; trozos: Buffer[]; recibidos: number; caduca: number }>()
  /** Subidas terminadas que esperan a que un módulo las use (`subida` en la entrada de `operar`, p. ej. un archivo del chat). */
  private readonly listas = new Map<string, { de: string; nombre: string; datos: Buffer; caduca: number }>()
  /** Binarios que devolvió un módulo y el celular baja por trozos. */
  private readonly descargas = new Map<string, { de: string; datos: Buffer; caduca: number }>()
  /**
   * Hasta cuándo puede cada celular, sin volver a dar la contraseña, escribir en las terminales y usar lo que va desbloqueado
   * (archivos, cliente API, credenciales, navegador…).
   */
  private readonly desbloqueadoHasta = new Map<string, number>()
  private readonly deltas = new Map<string, { ev: EventoRemoto & { tipo: 'texto_delta' }; proyectoId?: string; t: ReturnType<typeof setTimeout> }>()
  private actividad: ActividadRemota[] = []
  private error?: string
  private quitarBus?: () => void
  private quitarPreguntas?: () => void

  constructor(private readonly d: DepsRemoto) {
    this.filtro = new FiltroRepeticion(() => this.ahora())
    this.conexion = (d.crearConexion ?? ((x) => new ConexionRemota(x)))({
      url: () => d.servidor.url(),
      token: () => d.servidor.token(),
      identificacion: async () => {
        const e = await this.miEquipo()
        return { rol: 'equipo', dispositivo: { id: e.id, nombre: e.nombre, plataforma: d.plataforma, version: d.version }, clavePublica: this.publica() }
      },
      alMensaje: (m) => void this.alMensaje(m),
      alEstado: (e) => {
        this.estadoConexion = e
        if (e !== 'conectado') this.enLinea.clear()
        this.cambio()
      }
    })
  }

  private ahora(): number {
    return this.d.ahora?.() ?? Date.now()
  }

  // --- Persistencia ---

  private cargar(): Guardado {
    if (this.datos) return this.datos
    this.persistente = this.d.cifrador.disponible()
    if (this.persistente && existsSync(this.d.archivo)) {
      try {
        const g = JSON.parse(this.d.cifrador.descifrar(readFileSync(this.d.archivo, 'utf8'))) as Guardado
        if (typeof g.secreta === 'string') {
          publicaDe(g.secreta) // valida la clave
          this.datos = { secreta: g.secreta, activo: g.activo === true, autorizados: g.autorizados && typeof g.autorizados === 'object' ? g.autorizados : {} }
          return this.datos
        }
      } catch {
        // archivo dañado o de otro llavero: se empieza de cero (los celulares tendrán que volver a vincularse)
      }
    }
    this.datos = { secreta: nuevaIdentidad().secreta, activo: false, autorizados: {} }
    return this.datos
  }

  private async guardar(): Promise<void> {
    const g = this.cargar()
    if (!this.persistente) return // sin llavero seguro: solo en memoria (no se deja la clave privada en claro en el disco)
    // En cola y con renombrado: un corte a mitad de la escritura dejaba el archivo a medias y se perdían todos los celulares.
    const escribir = async (): Promise<void> => {
      await mkdir(dirname(this.d.archivo), { recursive: true })
      const tmp = `${this.d.archivo}.${process.pid}.tmp`
      await writeFile(tmp, this.d.cifrador.cifrar(JSON.stringify(g)), { mode: 0o600 })
      await rename(tmp, this.d.archivo)
    }
    const turno = this.escrituras.then(escribir)
    this.escrituras = turno.catch(() => undefined)
    await turno
  }

  private publica(): string {
    return publicaDe(this.cargar().secreta)
  }

  private async miEquipo(): Promise<{ id: string; nombre: string }> {
    this.equipo ??= await this.d.equipo()
    return this.equipo
  }

  // --- Ciclo de vida ---

  /** Se llama al haber sesión: si la persona dejó activado el control, conecta. */
  iniciar(): void {
    this.quitarBus ??= busAsistente.oir((a) => this.alBus(a))
    this.quitarPreguntas ??= this.d.preguntas?.alCambio((c) => this.alPregunta(c))
    if (this.cargar().activo) this.conexion.iniciar()
    this.cambio()
  }

  /** Sin sesión (o cerrando la app): desconecta y olvida lo que estaba en vuelo. */
  detener(): void {
    this.conexion.detener()
    this.suscritos.clear()
    this.enLinea.clear()
    this.qr = undefined
  }

  /**
   * El equipo volvió de suspensión, se desbloqueó o recuperó la red: comprueba ya que la conexión siga viva y, si no, reconecta sin
   * esperar la pausa de reintento.
   */
  reconectarYa(): void {
    if (this.cargar().activo) this.conexion.reconectarYa()
  }

  /**
   * Para el bucle de la cuenta (cada 30 s): con el control activado, reanuda la conexión si se paró por la sesión. No la reanuda si
   * se apagó a mano o si otra instancia de Odesk de este equipo tomó el relevo.
   */
  mantener(): void {
    if (this.cargar().activo) this.conexion.reanudar()
  }

  /** Cambió la cuenta o el servidor: se reconecta con el token nuevo. */
  reiniciar(): void {
    this.equipo = undefined
    this.detener()
    this.iniciar()
  }

  async activar(activo: boolean): Promise<EstadoRemoto> {
    const g = this.cargar()
    g.activo = activo
    await this.guardar()
    if (activo) {
      this.error = undefined
      this.conexion.iniciar()
    } else this.detener()
    return this.cambio()
  }

  /** Código de vinculación nuevo (el anterior deja de valer). `minutos`: lo que dura, de `VIGENCIAS_QR`. */
  async nuevoQr(minutos?: unknown): Promise<EstadoRemoto> {
    if (!this.cargar().activo) await this.activar(true)
    if (this.estadoConexion !== 'conectado') throw new Error('Sin conexión con el servidor. Revisa tu conexión e inténtalo en unos segundos.')
    const e = await this.miEquipo()
    const vinculacionId = azar(12)
    const secreto = azar(32)
    const textoQr = codificarQr({ servidor: this.d.servidor.url(), equipoId: e.id, nombre: e.nombre, clavePublica: this.publica(), vinculacionId, secreto })
    this.qr = { vinculacionId, secreto, expira: this.ahora() + vigenciaQr(minutos) * 60_000, texto: textoQr, imagen: await this.d.generarQr(textoQr) }
    return this.cambio()
  }

  cancelarQr(): EstadoRemoto {
    this.qr = undefined
    return this.cambio()
  }

  async revocar(vinculoId: string): Promise<EstadoRemoto> {
    const v = this.vinculos.find((x) => x.id === vinculoId)
    // Primero aquí: desde ya no se le obedece, aunque no haya red. Si el servidor no responde, `refrescarVinculos` borra su vínculo
    // en cuanto vuelva la conexión (no está autorizado en este equipo).
    if (v) {
      await this.olvidarControlador(v.controladorId)
      this.vinculos = this.vinculos.filter((x) => x.id !== vinculoId)
    }
    try {
      await this.d.servidor.delete(`/remoto/vinculos/${encodeURIComponent(vinculoId)}`)
    } catch (e) {
      if (!v) throw e
    }
    await this.refrescarVinculos()
    return this.cambio()
  }

  estado(): EstadoRemoto {
    const g = this.cargar()
    const qr = this.qr && this.qr.expira > this.ahora() ? this.qr : undefined
    if (!qr) this.qr = undefined
    return {
      activo: g.activo,
      conexion: g.activo ? this.estadoConexion : 'desconectado',
      ...(this.equipo ? { equipoId: this.equipo.id, nombre: this.equipo.nombre } : {}),
      vinculos: this.vinculos.map((v) => ({ ...v, enLinea: this.enLinea.has(v.controladorId) })),
      ...(qr ? { qr: { texto: qr.texto, imagen: qr.imagen, expira: qr.expira } } : {}),
      actividad: this.actividad,
      ...this.avisoEstado(g.activo)
    }
  }

  private avisoEstado(activo: boolean): { error?: string } {
    if (this.error) return { error: this.error }
    if (!activo) return {}
    if (this.conexion.motivoParada === 'otra-instancia') return { error: 'Otro Odesk Code abierto en este equipo tomó el control remoto. Ciérralo y vuelve a activar el control aquí.' }
    return this.persistente ? {} : { error: 'Sin llavero seguro del sistema: las vinculaciones se pierden al cerrar Odesk.' }
  }

  private cambio(): EstadoRemoto {
    const e = this.estado()
    this.d.alCambio(e)
    return e
  }

  private anotar(controladorId: string, accion: string): void {
    const nombre = this.cargar().autorizados[controladorId]?.nombre ?? 'Celular'
    this.actividad = [{ cuando: this.ahora(), controlador: nombre, accion }, ...this.actividad].slice(0, MAX_ACTIVIDAD)
    this.cambio()
  }

  private async refrescarVinculos(): Promise<void> {
    try {
      const e = await this.miEquipo()
      const l = await this.d.servidor.get<{ id: string; controladorId: string; nombre: string; plataforma: string | null; creado: string; ultimoUso: string }[]>(
        `/remoto/vinculos?equipo=${encodeURIComponent(e.id)}`
      )
      // Solo los que este equipo autorizó de verdad: un vínculo del servidor sin clave aquí (equipo reinstalado) no sirve.
      const aut = this.cargar().autorizados
      this.vinculos = l.filter((v) => aut[v.controladorId]).map(({ id, controladorId, nombre, plataforma, creado, ultimoUso }) => ({ id, controladorId, nombre, plataforma, creado, ultimoUso }))
      for (const v of l.filter((x) => !aut[x.controladorId])) void this.d.servidor.delete(`/remoto/vinculos/${encodeURIComponent(v.id)}`).catch(() => undefined)
    } catch {
      // sin red: se queda la última lista
    }
  }

  private async olvidarControlador(id: string): Promise<void> {
    const g = this.cargar()
    if (!g.autorizados[id]) return
    delete g.autorizados[id]
    this.claves.delete(id)
    this.suscritos.delete(id)
    this.enLinea.delete(id)
    // Los fallos de contraseña no: volver a vincular no puede levantar el bloqueo.
    this.desbloqueadoHasta.delete(id)
    await this.guardar()
  }

  // --- Mensajes del servidor ---

  private async alMensaje(m: MensajeServidor): Promise<void> {
    switch (m.t) {
      case 'listo':
        await this.refrescarVinculos()
        return void this.cambio()
      case 'controlador':
        if (typeof m.id !== 'string') return
        if (m.enLinea === true) {
          this.enLinea.add(m.id)
          // Recién vinculado: el servidor lo confirma después de guardar el vínculo; ahora sí aparece en la lista.
          if (this.cargar().autorizados[m.id] && !this.vinculos.some((v) => v.controladorId === m.id)) await this.refrescarVinculos()
        } else {
          this.enLinea.delete(m.id)
          this.suscritos.delete(m.id)
        }
        return void this.cambio()
      case 'vinculo.revocado':
        if (typeof m.controlador === 'string') {
          await this.olvidarControlador(m.controlador)
          await this.refrescarVinculos()
          this.cambio()
        }
        return
      case 'vincular':
        return this.vincular(m)
      case 'sobre':
        return this.alSobre(m)
    }
  }

  /** Pedido de vinculación reenviado por el servidor: se acepta solo con la prueba del QR vigente (que el servidor no conoce). */
  private async vincular(m: MensajeServidor): Promise<void> {
    const responder = (ok: boolean, motivo?: string) => this.conexion.enviar({ t: 'vincular.res', ref: m.ref, ok, ...(motivo ? { motivo } : {}) })
    const c = m.controlador as { id?: unknown; nombre?: unknown; plataforma?: unknown; clavePublica?: unknown } | undefined
    const qr = this.qr
    if (!qr || qr.expira <= this.ahora()) return void responder(false, 'El código QR caducó. Genera uno nuevo en Odesk Code.')
    if (m.vinculacion !== qr.vinculacionId) return void responder(false, 'Ese código QR ya no es el vigente. Escanea el que muestra Odesk Code.')
    if (!c || typeof c.id !== 'string' || !ID_CONTROLADOR.test(c.id) || typeof c.clavePublica !== 'string' || typeof m.prueba !== 'string')
      return void responder(false, 'Datos de vinculación incompletos.')
    const esperada = pruebaVinculacion(qr.secreto, qr.vinculacionId, c.id, c.clavePublica)
    if (!igualesSeguro(esperada, m.prueba)) return void responder(false, 'El código no coincide. Escanea de nuevo el QR.')
    this.qr = undefined // de un solo uso
    const g = this.cargar()
    g.autorizados[c.id] = { publica: c.clavePublica, nombre: texto(c.nombre, 120) ?? 'Celular', ...(typeof c.plataforma === 'string' ? { plataforma: c.plataforma.slice(0, 32) } : {}), desde: this.ahora() }
    this.claves.delete(c.id)
    await this.guardar()
    responder(true)
    this.enLinea.add(c.id)
    await this.refrescarVinculos()
    this.anotar(c.id, 'Se vinculó')
    this.d.avisar?.(`«${g.autorizados[c.id].nombre}» ya puede controlar este equipo.`)
  }

  private clave(controladorId: string): Uint8Array | undefined {
    const a = this.cargar().autorizados[controladorId]
    if (!a) return undefined
    let k = this.claves.get(controladorId)
    if (!k) {
      k = claveDePareja(this.cargar().secreta, a.publica, this.publica(), a.publica)
      this.claves.set(controladorId, k)
    }
    return k
  }

  private async alSobre(m: MensajeServidor): Promise<void> {
    if (typeof m.de !== 'string' || typeof m.d !== 'string') return
    const k = this.clave(m.de)
    if (!k) return // no es un celular autorizado aquí: se ignora
    const e = await this.miEquipo()
    let msg: MensajeRemoto
    try {
      msg = abrirSobre<MensajeRemoto>(k, 'c2e', e.id, m.de, m.d)
    } catch {
      return // alterado o cifrado con otra clave
    }
    if (!this.filtro.aceptar(msg.id, msg.ts)) return
    if (msg.k === 'suscribir') {
      if (msg.activo === true) this.suscritos.add(m.de)
      else this.suscritos.delete(m.de)
      return
    }
    if (msg.k !== 'req') return
    const ref = msg.id
    try {
      if (!(METODOS_REMOTOS as readonly string[]).includes(msg.metodo)) throw new ErrorRemoto('Método no permitido.', 'metodo')
      const datos = await this.atender(m.de, msg.metodo, msg.params && typeof msg.params === 'object' ? msg.params : {})
      this.enviarA(m.de, { k: 'res', ref, ok: true, datos })
    } catch (err) {
      const codigo = err instanceof ErrorRemoto ? err.codigo : 'interno'
      this.enviarA(m.de, { k: 'res', ref, ok: false, error: (err as Error).message || 'Error', codigo })
    }
  }

  private enviarA(controladorId: string, m: DistributiveOmit<MensajeRemoto, 'id' | 'ts'>): boolean {
    const k = this.clave(controladorId)
    if (!k || !this.equipo) return false
    let cuerpo = { ...m, id: azar(9), ts: this.ahora() } as MensajeRemoto
    let sobre = cifrarSobre(k, 'e2c', this.equipo.id, controladorId, cuerpo)
    if (sobre.length > 500_000 && m.k === 'res') {
      cuerpo = { k: 'res', ref: m.ref, ok: false, error: 'La respuesta es demasiado grande.', codigo: 'interno', id: azar(9), ts: this.ahora() }
      sobre = cifrarSobre(k, 'e2c', this.equipo.id, controladorId, cuerpo)
    }
    return this.conexion.enviar({ t: 'sobre', para: controladorId, d: sobre })
  }

  private difundir(canal: CanalRemoto, datos: unknown): void {
    for (const id of this.suscritos) if (this.enLinea.has(id)) this.enviarA(id, { k: 'evt', canal, datos })
  }

  // --- Métodos ---

  private async atender(controladorId: string, metodo: MetodoRemoto, p: Record<string, unknown>): Promise<unknown> {
    switch (metodo) {
      case 'info': {
        const e = await this.miEquipo()
        return { equipoId: e.id, nombre: e.nombre, plataforma: this.d.plataforma, version: this.d.version, protocolo: 1, metodos: METODOS_REMOTOS }
      }
      case 'proyectos':
        return (await this.d.proyectos()).map((x) => ({ id: x.id, nombre: x.nombre, carpeta: x.ruta.split(/[\\/]/).filter(Boolean).pop() ?? x.ruta, ...(x.grupoId ? { grupoId: x.grupoId } : {}) }))
      case 'conversaciones': {
        const proyectoId = texto(p.proyectoId, 64)
        const limite = Math.min(Math.max(Number(p.limite) || 30, 1), 100)
        const l = await this.d.nucleo.sesiones.listar(proyectoId || undefined)
        return l.slice(0, limite).map((s) => ({ id: s.id, titulo: s.titulo, ...(s.proyectoId ? { proyectoId: s.proyectoId } : {}), actualizada: s.actualizada, turnos: s.turnos }))
      }
      case 'transcripcion': {
        const id = texto(p.sesionId, 100)
        if (!id) throw new ErrorRemoto('Falta la conversación.', 'entrada')
        const s = await this.d.nucleo.sesiones.transcripcion(id)
        if (!s) throw new ErrorRemoto('No existe esa conversación.', 'no-encontrado')
        // Paginada: la última página (o los anteriores a `antes`, o desde `desde` si cabe). Índices de la transcripción guardada, estables.
        const lista = s.transcripcion.flatMap((t, i) => (t.descartado ? [] : [{ i, t }]))
        const indice = (v: unknown): number | undefined => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : undefined)
        const antes = indice(p.antes)
        const desde = indice(p.desde)
        const pagina = paginarTurnos(
          lista.map((x) => ({ i: x.i, t: turnoDesdeGuardado(x.t) })),
          { ...(antes !== undefined ? { antes } : {}), ...(desde !== undefined ? { desde } : {}), maxBytes: MAX_PAGINA_TRANSCRIPCION, maxTurnos: MAX_TURNOS_PAGINA }
        )
        // Pidiendo anteriores no hace falta la ejecución en vivo (ya la tiene la pantalla).
        const viva = antes === undefined ? [...this.vivas.values()].find((v) => v.sesionId === id) : undefined
        return { id: s.id, titulo: s.titulo, ...(s.proyectoId ? { proyectoId: s.proyectoId } : {}), ...pagina, total: lista.length, ...(viva ? { viva: this.vistaLigera(viva) } : {}) }
      }
      case 'ejecuciones': {
        const lista = [...this.vivas.values()].map((v) => this.vistaLigera(v))
        // Muchas a la vez: cada una con menos sitio, para no pasar del tope de la respuesta.
        return pesoJson(lista) <= MAX_RESPUESTA ? lista : lista.map((v) => ({ ...v, turno: aligerarTurno(v.turno, Math.floor(MAX_RESPUESTA / Math.max(lista.length, 1) / 1.2)) }))
      }
      case 'enviar':
        return this.enviar(controladorId, p)
      case 'cancelar': {
        const id = texto(p.ejecucionId, 100)
        if (!id || !this.vivas.has(id)) throw new ErrorRemoto('Esa ejecución ya terminó.', 'no-encontrado')
        this.d.nucleo.cancelar(id)
        this.anotar(controladorId, 'Detuvo al Asistente')
        return { ok: true }
      }
      case 'responder':
        return this.responder(controladorId, p)
      case 'herramientas':
        return [...HERRAMIENTAS_APP, ...HERRAMIENTAS_EXTRA].map((h) => ({ nombre: h.nombre, descripcion: h.descripcion, riesgo: h.riesgo, esquema: h.esquema }))
      case 'opciones':
        return this.opciones(p)
      case 'adjunto':
        return this.adjunto(controladorId, p)
      case 'lateral':
        return this.lateral(controladorId, p)
      case 'deshacer':
        return this.deshacer(controladorId, p)
      case 'herramienta':
        return this.herramienta(controladorId, p)
      case 'operar':
        return this.operar(controladorId, p)
      case 'preguntas':
        return this.d.preguntas?.pendientes() ?? []
      case 'contestar':
        return this.contestar(controladorId, p)
      case 'descarga':
        return this.descarga(controladorId, p)
    }
  }

  /**
   * Instantánea de una ejecución para el celular. Antes suelta el texto agrupado pendiente (ya aplicado a `turno`): así `turno`
   * refleja exactamente los eventos hasta `seq`, y lo que llegue después lleva un número mayor.
   */
  private vista(v: Viva) {
    this.soltarDelta(v.ejecucionId)
    const { turno, ...resto } = v
    return { ...resto, turno }
  }

  /** La ejecución en vivo con su turno aligerado para que quepa en una respuesta (la viva completa sigue llegando por eventos). */
  private vistaLigera(v: Viva) {
    const x = this.vista(v)
    return { ...x, turno: aligerarTurno(x.turno, MAX_VIVA_RESPUESTA) }
  }

  /** Envía un evento del Asistente numerado dentro de su ejecución. */
  private difundirEvento(ev: EventoRemoto, v: Viva | undefined, proyectoId?: string): void {
    const pid = v?.proyectoId ?? proyectoId
    this.difundir('asistente', { ...(v?.sesionId ? { sesionId: v.sesionId } : {}), ...(pid ? { proyectoId: pid } : {}), ...(v ? { n: ++v.seq } : {}), evento: ev })
  }

  private async enviar(controladorId: string, p: Record<string, unknown>): Promise<EjecucionIniciada> {
    const adjuntos = idsAdjuntos(p.adjuntos)
    let prompt = texto(p.prompt, 100_000)?.trim() || (adjuntos.length ? 'Revisa los archivos adjuntos.' : '')
    if (!prompt) throw new ErrorRemoto('El mensaje está vacío.', 'entrada')
    const proyectoId = texto(p.proyectoId, 64) || undefined
    const grupoId = texto(p.grupoId, 64) || undefined
    const sesionId = texto(p.sesionId, 100) || undefined
    // «Nueva conversación con contexto» (`ia.traspasar`): el resumen va oculto en el primer mensaje, como en el escritorio.
    const contextoPrevio = (!sesionId && texto(p.contextoPrevio, 40_000)?.trim()) || undefined
    const proyectos = await this.d.proyectos()
    if (proyectoId && grupoId) throw new ErrorRemoto('Elige un proyecto o un grupo, no los dos.', 'entrada')
    if (proyectoId && !proyectos.some((x) => x.id === proyectoId)) throw new ErrorRemoto('Ese proyecto no está en este equipo.', 'no-encontrado')
    if (grupoId && !proyectos.some((x) => x.grupoId === grupoId)) throw new ErrorRemoto('Ese grupo no tiene proyectos en este equipo.', 'no-encontrado')
    let modo: 'chat' | 'flujo' = p.modo === 'flujo' ? 'flujo' : 'chat'
    let linea: string | undefined
    if (/^\/[a-z0-9_-]+(\s|$)/i.test(prompt)) {
      const c = interpretarComando(prompt, { proyecto: !!proyectoId, grupo: !!grupoId, comandos: (await this.d.nucleo.comandos?.(proyectoId).catch(() => [])) ?? [] })
      if (c.tipo === 'error') throw new ErrorRemoto(c.mensaje, 'entrada')
      if (c.tipo === 'ejecutable') return this.ejecutarComando(controladorId, proyectoId!, c.nombre, c.argumentos, prompt)
      linea = prompt
      prompt = c.prompt
      if (c.modo) modo = c.modo
    }
    if (modo === 'flujo' && !proyectoId) throw new ErrorRemoto('El flujo necesita un proyecto.', 'entrada')
    const aj = await this.d.ajustes(proyectoId ?? 'global').catch((): AjustesAsistente => ({}))
    const modelo = aj.modelo || sonnetMasAvanzado(await this.d.nucleo.modelos().catch(() => [])) || 'auto'
    const autonomia = aj.autonomia ?? AUTONOMIA_POR_DEFECTO
    const esfuerzo = aj.esfuerzo ?? ESFUERZO_POR_DEFECTO
    const sol: SolicitudAgente = {
      prompt,
      ...(proyectoId ? { proyectoId } : {}),
      ...(grupoId ? { grupoId } : {}),
      ...(sesionId ? { sesionId } : {}),
      ...(modo === 'flujo' ? { modo } : {}),
      ...(adjuntos.length ? { adjuntos } : {}),
      ...(contextoPrevio ? { contextoPrevio } : {}),
      ...(autonomia !== 'preguntar' ? { autonomia } : {}),
      ...(modelo !== 'auto' ? { modelo } : {}),
      ...(esfuerzo !== 'auto' ? { esfuerzo } : {})
    }
    const visible = linea ?? prompt
    const destino = proyectoId ? proyectos.find((x) => x.id === proyectoId)?.nombre : grupoId ? `grupo ${grupoId}` : undefined
    const seguir = this.seguidor({ prompt: visible, modo, destino, proyectoId, autonomia, grupo: !!grupoId, adjuntos: await this.datosAdjuntos(adjuntos) })
    const r = await this.d.nucleo.ejecutar(sol, seguir.alEvento)
    seguir.iniciada(r.ejecucionId, r.sesionId)
    this.anotar(controladorId, `Envió un mensaje al Asistente: «${visible.slice(0, 60)}${visible.length > 60 ? '…' : ''}»`)
    return r
  }

  /**
   * Lleva los eventos de una ejecución lanzada desde el celular al bus (para los celulares suscritos y el registro de archivos) y,
   * al terminar, guarda su turno en la transcripción antes de avisar del fin (así el celular lo encuentra al releer).
   */
  private seguidor(o: { prompt: string; modo: 'chat' | 'flujo'; destino?: string | undefined; proyectoId?: string | undefined; autonomia?: string; lateral?: boolean; sesionId?: string; grupo?: boolean; adjuntos?: Adjunto[] }) {
    const eventos: EventoAgente[] = []
    let sesionFinal = o.sesionId
    const guardar = async (fin: Extract<EventoAgente, { tipo: 'fin' }>): Promise<void> => {
      if (!sesionFinal) return
      const mensajeId = eventos.find((e): e is Extract<EventoAgente, { tipo: 'inicio' }> => e.tipo === 'inicio' && !e.profundidad)?.mensajeId
      const turno: TurnoGuardado = {
        prompt: o.prompt,
        modo: o.modo,
        destino: o.destino ?? 'general',
        raiz: 'asistente',
        eventos: eventos.filter((e) => e.tipo !== 'texto_delta'),
        estado: fin.resultado.estado,
        ...(fin.resultado.error ? { error: fin.resultado.error } : {}),
        ...(o.proyectoId ? { proyectoId: o.proyectoId } : {}),
        ...(o.autonomia && o.autonomia !== 'preguntar' ? { autonomia: o.autonomia as never } : {}),
        ...(mensajeId && !o.lateral ? { mensajeId } : {}),
        ...(o.lateral ? { lateral: true } : {}),
        ...(o.adjuntos?.length ? { adjuntos: o.adjuntos } : {})
      }
      const previa = await this.d.nucleo.sesiones.transcripcion(sesionFinal).catch(() => undefined)
      // Una pregunta lateral suele acabar antes que la tarea a la que pregunta: si la conversación aún no está guardada, espera y
      // se guarda tras el turno de la tarea (si no, abriría la conversación con su título y saldría antes que la tarea).
      if (o.lateral && !previa?.transcripcion.length) {
        this.lateralesPendientes.set(sesionFinal, [...(this.lateralesPendientes.get(sesionFinal) ?? []), turno])
        return
      }
      const laterales = o.lateral ? [] : (this.lateralesPendientes.get(sesionFinal) ?? [])
      this.lateralesPendientes.delete(sesionFinal)
      await this.d.nucleo.sesiones.guardarTranscripcion(sesionFinal, [...(previa?.transcripcion ?? []), turno, ...laterales], o.proyectoId)
    }
    return {
      alEvento: (ev: EventoAgente): void => {
        if (!o.lateral) this.d.nucleo.registrarArchivoTocado?.(o.proyectoId, ev)
        eventos.push(ev)
        const emitir = () => busAsistente.emitir({ tipo: 'evento', evento: ev, origen: 'celular', ...(o.proyectoId ? { proyectoId: o.proyectoId } : {}) })
        if (ev.tipo === 'fin' && !ev.profundidad) void guardar(ev).catch(() => undefined).finally(emitir)
        else emitir()
      },
      iniciada: (ejecucionId: string, sesionId: string | undefined): void => {
        sesionFinal = sesionId || sesionFinal
        busAsistente.emitir({
          tipo: 'iniciada', ejecucionId, sesionId: sesionFinal ?? '', prompt: o.prompt, origen: 'celular', modo: o.grupo ? 'grupo' : o.modo,
          ...(o.proyectoId ? { proyectoId: o.proyectoId } : {}), ...(o.destino ? { destino: o.destino } : {}), ...(o.lateral ? { lateral: true } : {}),
          ...(o.autonomia === 'ediciones' || o.autonomia === 'autonomo' ? { autonomia: o.autonomia } : {}),
          ...(o.adjuntos?.length ? { adjuntos: o.adjuntos } : {})
        })
      }
    }
  }

  /** `/nombre` de un comando ejecutable del proyecto: la misma tubería que en el escritorio (lo destructivo pide aprobación). */
  private async ejecutarComando(controladorId: string, proyectoId: string, nombre: string, argumentos: string, linea: string): Promise<EjecucionIniciada> {
    if (!this.d.nucleo.ejecutarComando) throw new ErrorRemoto('Este Odesk Code no puede ejecutar comandos desde el celular.', 'metodo')
    const seguir = this.seguidor({ prompt: linea, modo: 'chat', proyectoId })
    const r = await this.d.nucleo.ejecutarComando(proyectoId, nombre, argumentos, seguir.alEvento)
    seguir.iniciada(r.ejecucionId, undefined)
    this.anotar(controladorId, `Ejecutó /${nombre}`)
    return { ejecucionId: r.ejecucionId, sesionId: '' }
  }

  /**
   * Nombre, tipo y tamaño de los adjuntos de un mensaje, para pintarlos en su burbuja (aquí y en el chat del escritorio) y guardarlos
   * con el turno. Los que no se encuentren se omiten: el núcleo es quien decide si el mensaje puede salir sin ellos.
   */
  private async datosAdjuntos(ids: string[]): Promise<Adjunto[]> {
    const obtener = this.d.nucleo.adjuntos?.obtener
    if (!ids.length || !obtener) return []
    const l = await Promise.all(ids.map((id) => obtener.call(this.d.nucleo.adjuntos, id).catch(() => undefined)))
    return l.filter((a): a is Adjunto => !!a)
  }

  /** «Preguntar ahora»: responde sobre la tarea en marcha sin pararla (o la ajusta). Se guarda como turno lateral. */
  private async lateral(controladorId: string, p: Record<string, unknown>): Promise<EjecucionIniciada> {
    const ejecucionId = texto(p.ejecucionId, 100)
    const prompt = texto(p.prompt, 20_000)?.trim()
    if (!ejecucionId || !prompt) throw new ErrorRemoto('Falta la pregunta o la tarea.', 'entrada')
    const viva = this.vivas.get(ejecucionId)
    if (!viva) throw new ErrorRemoto('Esa tarea ya terminó: envíalo como mensaje normal.', 'no-encontrado')
    if (!this.d.nucleo.preguntarLateral) throw new ErrorRemoto('Este Odesk Code no admite preguntas laterales.', 'metodo')
    const adjuntos = idsAdjuntos(p.adjuntos)
    const seguir = this.seguidor({ prompt, modo: 'chat', proyectoId: viva.proyectoId, lateral: true, ...(viva.sesionId ? { sesionId: viva.sesionId } : {}), adjuntos: await this.datosAdjuntos(adjuntos) })
    let r: EjecucionIniciada
    try {
      r = await this.d.nucleo.preguntarLateral(ejecucionId, prompt, seguir.alEvento, adjuntos)
    } catch (e) {
      throw new ErrorRemoto((e as Error).message, 'entrada')
    }
    seguir.iniciada(r.ejecucionId, viva.sesionId)
    this.anotar(controladorId, `Preguntó sobre la tarea: «${prompt.slice(0, 60)}»`)
    return r
  }

  /**
   * «Deshacer cambios» de un turno: sin `confirmar` solo informa de qué archivos cambiarían; con `confirmar` (y la contraseña del
   * equipo) devuelve los archivos a como estaban antes de ese mensaje.
   */
  private async deshacer(controladorId: string, p: Record<string, unknown>): Promise<unknown> {
    const sesionId = texto(p.sesionId, 100)
    const mensajeId = texto(p.mensajeId, 100)
    if (!sesionId || !mensajeId) throw new ErrorRemoto('Falta la conversación o el mensaje.', 'entrada')
    if (!this.d.nucleo.rebobinar) throw new ErrorRemoto('Este Odesk Code no puede deshacer cambios desde el celular.', 'metodo')
    if ([...this.vivas.values()].some((v) => v.sesionId === sesionId)) throw new ErrorRemoto('Esa conversación sigue trabajando: detenla antes de deshacer.', 'entrada')
    if (p.confirmar !== true) return this.d.nucleo.rebobinar(sesionId, mensajeId, true)
    if (p.password === undefined) throw new ErrorRemoto('Deshacer devuelve archivos del proyecto a como estaban antes de ese mensaje.', 'confirmar')
    await this.comprobarContrasena(controladorId, p.password, (pw) => this.d.verificarPassword(pw))
    const r = await this.d.nucleo.rebobinar(sesionId, mensajeId, false)
    this.anotar(controladorId, 'Deshizo los cambios de un mensaje')
    return r
  }

  /** Subida de un adjunto por trozos (los sobres del relevo tienen tope): inicio → trozos en orden → fin. */
  private async adjunto(controladorId: string, p: Record<string, unknown>): Promise<unknown> {
    const ahora = this.ahora()
    for (const [id, s] of this.subidas) if (s.caduca < ahora) this.subidas.delete(id)
    if (p.accion === 'inicio') {
      const nombre = texto(p.nombre, 200)?.replace(/[\\/]/g, '_')
      const bytes = Number(p.bytes)
      if (!nombre || !Number.isInteger(bytes) || bytes <= 0) throw new ErrorRemoto('Falta el nombre o el tamaño del archivo.', 'entrada')
      if (bytes > MAX_ADJUNTO_BYTES) throw new ErrorRemoto(`El archivo es demasiado grande (máximo ${MAX_ADJUNTO_BYTES / 1024 / 1024} MB).`, 'entrada')
      if ([...this.subidas.values()].filter((s) => s.de === controladorId).length >= 5) throw new ErrorRemoto('Hay demasiadas subidas a medias.', 'entrada')
      const id = randomUUID()
      this.subidas.set(id, { de: controladorId, nombre, bytes, trozos: [], recibidos: 0, caduca: ahora + 10 * 60_000 })
      return { id, trozo: TROZO_ADJUNTO_BYTES }
    }
    const id = texto(p.id, 64)
    const s = id ? this.subidas.get(id) : undefined
    if (!id || !s || s.de !== controladorId) throw new ErrorRemoto('Esa subida no existe o caducó.', 'no-encontrado')
    if (p.accion === 'trozo') {
      if (Number(p.n) !== s.trozos.length) throw new ErrorRemoto('Trozo fuera de orden.', 'entrada')
      const datos = Buffer.from(String(p.datos ?? ''), 'base64')
      if (!datos.length || datos.length > TROZO_ADJUNTO_BYTES || s.recibidos + datos.length > s.bytes) throw new ErrorRemoto('Trozo no válido.', 'entrada')
      s.trozos.push(datos)
      s.recibidos += datos.length
      return { recibidos: s.recibidos }
    }
    if (p.accion === 'fin') {
      this.subidas.delete(id)
      if (s.recibidos !== s.bytes) throw new ErrorRemoto('El archivo llegó incompleto.', 'entrada')
      // Para un módulo (archivo del chat…): se guarda aquí hasta que `operar` lo pida con `subida`.
      if (p.para === 'modulo') {
        for (const [otra, l] of this.listas) if (l.caduca < ahora) this.listas.delete(otra)
        if ([...this.listas.values()].filter((l) => l.de === controladorId).length >= 10) throw new ErrorRemoto('Hay demasiados archivos subidos sin usar.', 'entrada')
        this.listas.set(id, { de: controladorId, nombre: s.nombre, datos: Buffer.concat(s.trozos), caduca: ahora + 10 * 60_000 })
        return { id, nombre: s.nombre, bytes: s.bytes }
      }
      if (!this.d.nucleo.adjuntos) throw new ErrorRemoto('Este Odesk Code no admite adjuntos desde el celular.', 'metodo')
      try {
        return await this.d.nucleo.adjuntos.guardar(s.nombre, new Uint8Array(Buffer.concat(s.trozos)))
      } catch (e) {
        throw new ErrorRemoto((e as Error).message, 'entrada')
      }
    }
    throw new ErrorRemoto('Acción desconocida.', 'entrada')
  }

  /** Lo que necesita el chat del celular: modelos, ajustes del ámbito y comandos «/». */
  private async opciones(p: Record<string, unknown>): Promise<unknown> {
    const proyectoId = texto(p.proyectoId, 64) || undefined
    const [modelos, ajustes, comandos] = await Promise.all([
      this.d.nucleo.modelos().catch(() => []),
      this.d.ajustes(proyectoId ?? 'global').catch((): AjustesAsistente => ({})),
      this.d.nucleo.comandos?.(proyectoId).catch(() => []) ?? Promise.resolve([])
    ])
    return {
      modelos: modelos.map((m) => ({ id: m.id, ...('nombre' in m && typeof m.nombre === 'string' ? { nombre: m.nombre } : {}) })),
      ajustes: { modelo: ajustes.modelo ?? null, autonomia: ajustes.autonomia ?? AUTONOMIA_POR_DEFECTO, esfuerzo: ajustes.esfuerzo ?? ESFUERZO_POR_DEFECTO },
      comandos: listaComandos(comandos)
    }
  }

  /**
   * Verifica la contraseña del equipo con freno de fuerza bruta por celular. Una a la vez: varias en paralelo leían el mismo número
   * de fallos y ninguna llegaba a bloquear.
   */
  private comprobarContrasena(controladorId: string, password: unknown, verificar: (pw: string) => Promise<ResultadoAuth>): Promise<void> {
    const turno = (this.colaContrasena.get(controladorId) ?? Promise.resolve()).then(() => this.comprobarUna(controladorId, password, verificar))
    this.colaContrasena.set(
      controladorId,
      turno.catch(() => undefined)
    )
    return turno
  }

  private async comprobarUna(controladorId: string, password: unknown, verificar: (pw: string) => Promise<ResultadoAuth>): Promise<void> {
    const f = this.fallos.get(controladorId)
    if (f && f.hasta > this.ahora()) throw new ErrorRemoto(`Demasiados intentos. Espera ${Math.ceil((f.hasta - this.ahora()) / 60_000)} min.`, 'bloqueado')
    if (typeof password !== 'string' || !password || password.length > 1024) throw new ErrorRemoto('Escribe la contraseña de este equipo.', 'contrasena')
    const r = await verificar(password)
    if (r.ok) {
      this.fallos.delete(controladorId)
      return
    }
    if (r.motivo === 'no-disponible') throw new ErrorRemoto('Este equipo no puede verificar contraseñas (sin sudo).', 'contrasena')
    if (r.motivo === 'expirada') throw new ErrorRemoto('Esa solicitud ya no está esperando.', 'no-encontrado')
    const n = (f && f.hasta <= this.ahora() && f.n >= MAX_FALLOS_CONTRASENA ? 0 : (f?.n ?? 0)) + 1
    this.fallos.set(controladorId, { n, hasta: n >= MAX_FALLOS_CONTRASENA ? this.ahora() + BLOQUEO_CONTRASENA_MS : 0 })
    this.anotar(controladorId, 'Contraseña incorrecta')
    throw new ErrorRemoto(n >= MAX_FALLOS_CONTRASENA ? 'Contraseña incorrecta. Bloqueado 5 min.' : 'Contraseña incorrecta.', n >= MAX_FALLOS_CONTRASENA ? 'bloqueado' : 'contrasena')
  }

  private async responder(controladorId: string, p: Record<string, unknown>): Promise<{ ok: true }> {
    const solicitudId = texto(p.solicitudId, 100)
    if (!solicitudId) throw new ErrorRemoto('Falta la solicitud.', 'entrada')
    const pendiente = [...this.vivas.values()].flatMap((v) => v.pendientes).find((s) => s.solicitudId === solicitudId)
    if (!pendiente) throw new ErrorRemoto('Esa solicitud ya no está esperando.', 'no-encontrado')
    const aprobado = p.aprobado === true
    // Aprobar exige la contraseña del equipo; rechazar no (no puede hacer daño).
    if (aprobado) {
      const conSudo = pendiente.sudo || pendiente.credenciales
      await this.comprobarContrasena(controladorId, p.password, (pw) => (conSudo ? this.d.verificarSudo(solicitudId, pw) : this.d.verificarPassword(pw)))
    }
    const respuestas =
      p.respuestas && typeof p.respuestas === 'object' ? Object.fromEntries(Object.entries(p.respuestas as Record<string, unknown>).filter(([, v]) => typeof v === 'string').slice(0, 20)) : undefined
    const comentario = texto(p.comentario, 4000)
    const decision: DecisionHumana = { aprobado, ...(comentario ? { comentario } : {}), ...(respuestas ? { respuestas: respuestas as Record<string, string> } : {}) }
    if (!this.d.nucleo.responder(solicitudId, decision)) throw new ErrorRemoto('Esa solicitud ya no está esperando.', 'no-encontrado')
    busAsistente.emitir({ tipo: 'resuelta', solicitudId })
    this.anotar(controladorId, `${aprobado ? 'Aprobó' : 'Rechazó'}: ${pendiente.contenido.slice(0, 80)}`)
    return { ok: true }
  }

  /** Respuesta a una confirmación de Odesk: negar (botón 0) no pide nada; cualquier otro botón exige la contraseña del equipo. */
  private async contestar(controladorId: string, p: Record<string, unknown>): Promise<{ ok: true }> {
    const id = texto(p.preguntaId, 100)
    const pregunta = id ? this.d.preguntas?.pendientes().find((x) => x.id === id) : undefined
    if (!id || !pregunta) throw new ErrorRemoto('Esa pregunta ya no está esperando.', 'no-encontrado')
    const boton = p.boton
    if (typeof boton !== 'number' || !Number.isInteger(boton) || boton < 0 || boton >= pregunta.botones.length) throw new ErrorRemoto('Respuesta no válida.', 'entrada')
    if (boton > 0) await this.comprobarContrasena(controladorId, p.password, (pw) => this.d.verificarPassword(pw))
    if (!this.d.preguntas!.responder(id, boton)) throw new ErrorRemoto('Esa pregunta ya no está esperando.', 'no-encontrado')
    this.anotar(controladorId, `${pregunta.botones[boton]}: ${pregunta.detalle.split('\n')[0]!.slice(0, 80)}`)
    return { ok: true }
  }

  /** Un celular puede contestar las confirmaciones de Odesk: el control está activado y hay alguno vinculado. */
  puedeContestar(): boolean {
    const g = this.cargar()
    return g.activo && Object.keys(g.autorizados).length > 0
  }

  private alPregunta(c: CambioPregunta): void {
    if (c.accion === 'nueva' && this.puedeContestar()) this.avisarCelulares('Odesk pide tu confirmación')
    if (this.suscritos.size) this.difundir('pregunta', c)
  }

  private async herramienta(controladorId: string, p: Record<string, unknown>): Promise<ResultadoHerramienta> {
    const nombre = texto(p.nombre, 64)
    const args = p.args && typeof p.args === 'object' ? (p.args as Record<string, unknown>) : {}
    const extra = HERRAMIENTAS_EXTRA.find((h) => h.nombre === nombre)
    // El navegador integrado puede tener sesiones abiertas: va con el desbloqueo de 15 min.
    if (nombre && extra && NAVEGADOR_REMOTO.has(nombre)) await this.exigirDesbloqueo(controladorId, p.password, 'Manejar el navegador integrado del PC da acceso a las páginas con sesión abierta.', 'Desbloqueó el navegador')
    if (nombre && extra) return this.herramientaExtra(controladorId, extra, args, p.password)
    const def = HERRAMIENTAS_APP.find((h) => h.nombre === nombre)
    if (!nombre || !def) throw new ErrorRemoto('Herramienta no permitida.', 'metodo')
    // Lo que cierra, para, quita… pide la contraseña del equipo (antes de tocar nada).
    const pregunta = confirmacionApp(nombre, args)
    if (pregunta) {
      if (p.password === undefined) throw new ErrorRemoto(pregunta, 'confirmar')
      await this.comprobarContrasena(controladorId, p.password, (pw) => this.d.verificarPassword(pw))
    }
    // Escribir en una terminal es ejecutar cualquier comando en este equipo: contraseña la primera vez y queda abierto un rato.
    const motivo = Object.hasOwn(HERRAMIENTAS_CON_DESBLOQUEO, nombre) ? HERRAMIENTAS_CON_DESBLOQUEO[nombre] : undefined
    if (motivo && !pregunta) await this.exigirDesbloqueo(controladorId, p.password, motivo, nombre === 'terminal_escribir' ? 'Desbloqueó las terminales' : 'Desbloqueó el acceso completo')
    const nombreCel = this.cargar().autorizados[controladorId]?.nombre ?? 'Celular'
    const r = await this.d.ejecutarHerramienta(this.d.control(), nombre, args, { cliente: `Celular «${nombreCel}»` }, async () => !!pregunta)
    // Lo que solo lee no se anota: el celular relee algunas cosas solo (la terminal abierta, cada segundo) y taparía lo que importa.
    if (def.riesgo !== 'lectura') this.anotar(controladorId, `Usó ${nombre}`)
    return r
  }

  /**
   * Tareas, git, GitHub y memoria (las del MCP `odesk` que no son de la app). Lo que publica o es destructivo
   * (`esDestructiva`) y lo de riesgo «ejecucion» (enviar, traer) piden la contraseña del equipo.
   */
  private async herramientaExtra(controladorId: string, def: (typeof HERRAMIENTAS_EXTRA)[number], args: Record<string, unknown>, password: unknown): Promise<ResultadoHerramienta> {
    if (!this.d.nucleo.ejecutarOdesk) throw new ErrorRemoto('Este Odesk Code no expone esa herramienta al celular.', 'metodo')
    const pregunta = esDestructiva(def.nombre, args) ?? (def.riesgo === 'ejecucion' ? `${def.descripcion.split('.')[0]}.` : null)
    if (pregunta) {
      if (password === undefined) throw new ErrorRemoto(pregunta, 'confirmar')
      await this.comprobarContrasena(controladorId, password, (pw) => this.d.verificarPassword(pw))
    }
    const proyectoId = typeof args.proyecto_id === 'string' && args.proyecto_id ? args.proyecto_id : undefined
    const nombreCel = this.cargar().autorizados[controladorId]?.nombre ?? 'Celular'
    const r = await this.d.nucleo.ejecutarOdesk(def.nombre, args, { ...(proyectoId ? { proyectoId } : {}), cliente: `Celular «${nombreCel}»` })
    if (def.riesgo !== 'lectura') this.anotar(controladorId, `Usó ${def.nombre}`)
    return r
  }

  /**
   * Lo que va desbloqueado (terminales, archivos, cliente API, navegador…): la contraseña la primera vez y ese celular queda
   * desbloqueado `DESBLOQUEO_TERMINALES_MS`; después se vuelve a pedir.
   */
  private async exigirDesbloqueo(controladorId: string, password: unknown, motivo: string, actividad: string): Promise<void> {
    if ((this.desbloqueadoHasta.get(controladorId) ?? 0) > this.ahora()) return
    if (password === undefined) throw new ErrorRemoto(`${motivo} Escribe la contraseña (queda desbloqueado ${DESBLOQUEO_TERMINALES_MS / 60_000} min).`, 'confirmar')
    await this.comprobarContrasena(controladorId, password, (pw) => this.d.verificarPassword(pw))
    this.desbloqueadoHasta.set(controladorId, this.ahora() + DESBLOQUEO_TERMINALES_MS)
    this.anotar(controladorId, actividad)
  }

  /**
   * Una operación de un módulo de la interfaz del escritorio (`@shared/remoto-modulos`): tareas, git, GitHub, cliente API, chat,
   * archivos… Lista cerrada por módulo y operación; lo que borra o publica pide la contraseña cada vez y lo que da acceso a
   * secretos o ejecuta, el desbloqueo de 15 min. Un archivo subido antes (`adjunto` con `para: 'modulo'`) se pasa con `subida`, y
   * un binario que devuelva el módulo se baja por trozos con `descarga`.
   */
  private async operar(controladorId: string, p: Record<string, unknown>): Promise<unknown> {
    const modulo = texto(p.modulo, 40)
    const op = texto(p.op, 60)
    if (!modulo || !op) throw new ErrorRemoto('Falta el módulo o la operación.', 'entrada')
    if (!this.d.modulos) throw new ErrorRemoto('Este Odesk Code no expone sus módulos al celular: actualízalo.', 'metodo')
    const entrada: Record<string, unknown> = p.entrada && typeof p.entrada === 'object' && !Array.isArray(p.entrada) ? { ...(p.entrada as Record<string, unknown>) } : {}
    const politica = politicaRemota(modulo, op, entrada)
    if (!politica) throw new ErrorRemoto('Esa operación no está disponible desde el celular.', 'metodo')
    if (politica.nivel === 'contrasena') {
      if (p.password === undefined) throw new ErrorRemoto(avisoPolitica(politica, entrada), 'confirmar')
      await this.comprobarContrasena(controladorId, p.password, (pw) => this.d.verificarPassword(pw))
    } else if (politica.nivel === 'desbloqueo') {
      await this.exigirDesbloqueo(controladorId, p.password, 'Esto da acceso a datos sensibles o ejecuta en este equipo.', 'Desbloqueó el acceso completo')
    }
    if (typeof entrada.subida === 'string') {
      const ahora = this.ahora()
      for (const [id, l] of this.listas) if (l.caduca < ahora) this.listas.delete(id)
      const l = this.listas.get(entrada.subida)
      if (!l || l.de !== controladorId) throw new ErrorRemoto('El archivo subido caducó: vuelve a enviarlo.', 'no-encontrado')
      this.listas.delete(entrada.subida)
      delete entrada.subida
      entrada.datos = new Uint8Array(l.datos)
    }
    const nombreCel = this.cargar().autorizados[controladorId]?.nombre ?? 'Celular'
    let r: unknown
    try {
      r = await this.d.modulos(modulo, op, entrada, { cliente: `Celular «${nombreCel}»` })
    } catch (e) {
      if (e instanceof ErrorRemoto) throw e
      throw new ErrorRemoto((e as Error)?.message || 'No se pudo completar.', 'entrada')
    }
    if (politica.nivel !== 'libre') this.anotar(controladorId, `${modulo} · ${op}`)
    r = this.binarioADescarga(controladorId, r)
    if (r === undefined) return null
    if (pesoJson(r) > MAX_RESPUESTA) r = recortar(r)
    if (pesoJson(r) > MAX_RESPUESTA) throw new ErrorRemoto('La respuesta es demasiado grande para el celular.', 'interno')
    return r
  }

  /** `{ datos: Uint8Array, … }` → `{ descarga: { id, bytes, trozo }, … }`: el celular lo baja por trozos (los sobres tienen tope). */
  private binarioADescarga(controladorId: string, r: unknown): unknown {
    if (!r || typeof r !== 'object' || !((r as { datos?: unknown }).datos instanceof Uint8Array)) return r
    const { datos, limite, ...resto } = r as { datos: Uint8Array; limite?: unknown } & Record<string, unknown>
    // Un módulo puede pedir un tope propio (las compilaciones: el de sus Ajustes), nunca más de 512 MB.
    const tope = typeof limite === 'number' && limite > 0 ? Math.min(limite, 512 * 1024 * 1024) : MAX_DESCARGA_BYTES
    if (datos.length > tope) throw new ErrorRemoto('El archivo es demasiado grande para bajarlo al celular.', 'entrada')
    const ahora = this.ahora()
    for (const [id, d] of this.descargas) if (d.caduca < ahora) this.descargas.delete(id)
    while (this.descargas.size >= 20) this.descargas.delete(this.descargas.keys().next().value as string)
    const id = randomUUID()
    this.descargas.set(id, { de: controladorId, datos: Buffer.from(datos), caduca: ahora + 10 * 60_000 })
    return { ...resto, descarga: { id, bytes: datos.length, trozo: TROZO_DESCARGA_BYTES } }
  }

  /** Un trozo (`n`, desde 0) de un binario preparado por `operar`. Tras el último, se olvida. */
  private descarga(controladorId: string, p: Record<string, unknown>): { n: number; datos: string; fin: boolean } {
    const id = texto(p.id, 64)
    const d = id ? this.descargas.get(id) : undefined
    if (!id || !d || d.de !== controladorId || d.caduca < this.ahora()) throw new ErrorRemoto('Esa descarga no existe o caducó.', 'no-encontrado')
    const n = Number(p.n)
    const total = Math.max(1, Math.ceil(d.datos.length / TROZO_DESCARGA_BYTES))
    if (!Number.isInteger(n) || n < 0 || n >= total) throw new ErrorRemoto('Trozo fuera de rango.', 'entrada')
    const fin = n === total - 1
    if (fin) this.descargas.delete(id)
    return { n, datos: d.datos.subarray(n * TROZO_DESCARGA_BYTES, (n + 1) * TROZO_DESCARGA_BYTES).toString('base64'), fin }
  }

  /**
   * Eventos de los módulos para los celulares que miran este equipo: los del chat entre cuentas (sin la señalización de llamadas,
   * que no sale del PC) y avisos de «algo cambió» (`modulo`) para releer.
   */
  emitirModulo(canal: 'chat' | 'modulo', datos: unknown): void {
    if (canal === 'chat' && (datos as { t?: unknown } | null)?.t === 'llamada.senal') return
    if (!this.suscritos.size) return
    this.difundir(canal, datos)
  }

  // --- Eventos del Asistente → celulares suscritos ---

  private alBus(a: AvisoBus): void {
    if (a.tipo === 'iniciada') {
      const v = this.viva(a.ejecucionId, a.prompt, a.proyectoId)
      Object.assign(v, { sesionId: a.sesionId, origen: a.origen, prompt: a.prompt })
      const adjuntos = adjuntosDeTurno(a.adjuntos)
      v.turno = { ...v.turno, prompt: a.prompt, ...(adjuntos ? { adjuntos } : {}) }
      for (const ev of this.huerfanos.get(a.ejecucionId) ?? []) this.aplicar(v, ev)
      this.huerfanos.delete(a.ejecucionId)
      this.difundir('ejecucion', { accion: 'iniciada', ejecucion: this.vista(v) })
      return
    }
    if (a.tipo === 'resuelta') {
      for (const v of this.vivas.values()) {
        if (!v.pendientes.some((s) => s.solicitudId === a.solicitudId)) continue
        v.pendientes = v.pendientes.filter((s) => s.solicitudId !== a.solicitudId)
        v.turno = resolverSolicitud(v.turno, a.solicitudId)
        this.difundir('resuelta', { ejecucionId: v.ejecucionId, solicitudId: a.solicitudId })
      }
      return
    }
    const ev = reducirEvento(a.evento as never)
    if (!ev) return
    // Las ejecuciones de la interfaz emiten antes de que se sepa su sesión: se guarda lo suyo hasta `iniciada`.
    let v = this.vivas.get(ev.ejecucionId)
    if (!v) {
      if (ev.tipo === 'inicio') v = this.viva(ev.ejecucionId, ev.prompt, a.proyectoId)
      else {
        const l = this.huerfanos.get(ev.ejecucionId) ?? []
        if (l.length < 500) l.push(ev)
        this.huerfanos.set(ev.ejecucionId, l)
        if (this.huerfanos.size > 50) this.huerfanos.delete(this.huerfanos.keys().next().value as string)
        return
      }
    }
    this.aplicar(v, ev)
    if (ev.tipo === 'texto_delta') return this.agruparDelta(ev, v.proyectoId)
    this.soltarDelta(ev.ejecucionId)
    this.difundirEvento(ev, v)
    if (ev.tipo === 'solicitud_humana') this.notificar('El Asistente pide tu aprobación', v)
    // Solo el `fin` del agente principal cierra la ejecución: el de un subagente la dejaba sin seguimiento a mitad de la tarea.
    if (ev.tipo === 'fin' && !ev.profundidad) {
      if (v.origen === 'celular') this.notificar(ev.estado === 'completado' ? 'El Asistente terminó' : `El Asistente se detuvo (${ev.estado})`, v)
      this.vivas.delete(v.ejecucionId)
    }
  }

  private viva(ejecucionId: string, prompt: string, proyectoId?: string): Viva {
    let v = this.vivas.get(ejecucionId)
    if (!v) {
      v = { ejecucionId, prompt, origen: 'escritorio', inicio: this.ahora(), pendientes: [], seq: 0, turno: turnoNuevo(prompt, ejecucionId), ...(proyectoId ? { proyectoId } : {}) }
      this.vivas.set(ejecucionId, v)
    }
    return v
  }

  private aplicar(v: Viva, ev: EventoRemoto): void {
    v.turno = aplicarEvento(v.turno, ev)
    if (ev.tipo === 'solicitud_humana') {
      const s: SolicitudPendiente = {
        solicitudId: ev.solicitudId,
        ejecucionId: ev.ejecucionId,
        clase: ev.clase,
        contenido: ev.contenido,
        ...(ev.detalle ? { detalle: ev.detalle } : {}),
        ...(ev.destructivo ? { destructivo: true } : {}),
        ...(ev.herramienta ? { herramienta: ev.herramienta } : {}),
        ...(ev.sudo ? { sudo: true } : {}),
        ...(ev.credenciales ? { credenciales: true } : {}),
        ...(ev.preguntas ? { preguntas: ev.preguntas } : {})
      }
      v.pendientes = [...v.pendientes.filter((x) => x.solicitudId !== s.solicitudId), s]
    }
    if (ev.tipo === 'fin' && !ev.profundidad) v.pendientes = []
  }

  private agruparDelta(ev: EventoRemoto & { tipo: 'texto_delta' }, proyectoId?: string): void {
    const ya = this.deltas.get(ev.ejecucionId)
    if (ya) {
      ya.ev = { ...ya.ev, texto: ya.ev.texto + ev.texto }
      return
    }
    const t = setTimeout(() => this.soltarDelta(ev.ejecucionId), AGRUPAR_DELTAS_MS)
    t.unref?.()
    this.deltas.set(ev.ejecucionId, { ev, ...(proyectoId ? { proyectoId } : {}), t })
  }

  private soltarDelta(ejecucionId: string): void {
    const d = this.deltas.get(ejecucionId)
    if (!d) return
    clearTimeout(d.t)
    this.deltas.delete(ejecucionId)
    this.difundirEvento(d.ev, this.vivas.get(ejecucionId), d.proyectoId)
  }

  /** Aviso push a los celulares vinculados por algo del equipo que no es una conversación (p. ej. una compilación que terminó). */
  avisarCelulares(cuerpo: string): void {
    if (!this.vinculos.length || !this.equipo) return
    this.conexion.enviar({ t: 'notificar', titulo: `Odesk · ${this.equipo.nombre}`, cuerpo: cuerpo.slice(0, 200) })
  }

  /** Aviso push a los celulares vinculados (el servidor solo ve este texto genérico, nunca la conversación). */
  private notificar(cuerpo: string, v: Viva): void {
    if (!this.vinculos.length || !this.equipo) return
    this.conexion.enviar({ t: 'notificar', titulo: `Odesk · ${this.equipo.nombre}`, cuerpo, ...(v.sesionId ? { sesion: v.sesionId } : {}) })
  }
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never
