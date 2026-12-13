import { randomUUID } from 'node:crypto'
import type { DecisionHumana, EjecucionIniciada, EventoAgente, ResultadoAgente, SolicitudAgente } from '@shared/core/agente'
import type { TurnoGuardado } from '@shared/core/sesion'
import {
  MAX_PROGRAMADAS,
  MAX_PROMPT_PROGRAMADA,
  siguienteEjecucion,
  validarFrecuencia,
  type EjecucionProgramada,
  type NuevaTareaProgramada,
  type OperacionProgramadas,
  type TareaProgramada
} from '@shared/programadas'
import { AlmacenJson } from './memory/almacen'

/** Lo que el servicio necesita del núcleo (inyectado: así se prueba sin CLI ni Electron). */
export interface DependenciasProgramadas {
  ejecutar(sol: SolicitudAgente, alEvento: (e: EventoAgente) => void): Promise<EjecucionIniciada>
  responder(solicitudId: string, decision: DecisionHumana): boolean
  cancelar(ejecucionId: string): void
  guardarTranscripcion(sesionId: string, turnos: TurnoGuardado[], proyectoId: string): Promise<void>
  fijarTitulo(sesionId: string, titulo: string): Promise<void>
  nombreProyecto(proyectoId: string): Promise<string | undefined>
  avisar(titulo: string, cuerpo: string): void
  /** Hay sesión y se sabe qué proyectos hay. Si no, lo que toca queda pendiente hasta la siguiente revisión (no se da por hecho). */
  disponible?(): Promise<boolean>
  ahora?: () => Date
}

interface Documento {
  tareas: TareaProgramada[]
}

/** Una tarea en cola o ejecutándose. */
interface EnMarcha {
  /** La pidió la persona («Ejecutar ahora»): se ejecuta aunque no le toque o esté pausada. */
  aMano: boolean
  ejecucionId?: string
  detenida?: boolean
}

/** Va delante del prompt (no se muestra): sin nadie delante, el modelo no debe quedarse esperando una confirmación. */
export const AVISO_SIN_SUPERVISION =
  '<tarea_programada>Ejecución automática programada, sin nadie delante: no puedes pedir confirmaciones ni hacer preguntas (se deniegan solas). Si algo necesita permiso, no lo intentes: dilo en el informe. Termina con un resumen breve y claro de lo que encontraste o hiciste.</tarea_programada>'

const NEGADA: DecisionHumana = {
  aprobado: false,
  comentario: 'Tarea programada sin supervisión: no se puede confirmar nada. No lo intentes de nuevo; continúa sin esa acción e indícalo en el informe final.'
}

const DURACION_MAXIMA_MS = 30 * 60_000
const REVISION_MS = 30_000

const resumir = (t: string): string => {
  const limpio = t.replace(/\s+/g, ' ').trim()
  return limpio.length > 280 ? `${limpio.slice(0, 280)}…` : limpio
}

/**
 * Tareas programadas del Asistente («cada mañana revisa los PRs pendientes»): se guardan en la carpeta de datos (personal de la
 * cuenta), se comprueban cada 30 s mientras la app está abierta y se ejecutan de una en una. Si la app estuvo cerrada a la hora
 * prevista, se ejecuta una vez al abrirla. Cada ejecución deja una conversación en el historial del proyecto y un aviso del sistema.
 */
export class ServicioProgramadas {
  private readonly almacen: AlmacenJson<Documento>
  private readonly enMarcha = new Map<string, EnMarcha>()
  private cola: Promise<void> = Promise.resolve()
  private reloj: ReturnType<typeof setInterval> | undefined

  constructor(
    dir: string,
    private readonly deps: DependenciasProgramadas
  ) {
    this.almacen = new AlmacenJson<Documento>(dir, 0o600)
  }

  private ahora(): Date {
    return this.deps.ahora?.() ?? new Date()
  }

  private async leer(): Promise<TareaProgramada[]> {
    return (await this.almacen.leer('tareas').catch(() => undefined))?.tareas ?? []
  }

  private async escribir(f: (ts: TareaProgramada[]) => TareaProgramada[]): Promise<TareaProgramada[]> {
    let resultado: TareaProgramada[] = []
    await this.almacen.actualizar('tareas', (d) => {
      resultado = f(d?.tareas ?? [])
      return { tareas: resultado }
    })
    return resultado
  }

  /** Arranca el reloj (idempotente). La primera revisión espera una vuelta: al abrir la app aún no está lista la sesión ni el resto. */
  iniciar(): void {
    if (this.reloj) return
    this.reloj = setInterval(() => void this.revisar().catch(() => undefined), REVISION_MS)
    this.reloj.unref?.()
  }

  /** Corta la ejecución en marcha de una tarea, o la saca de la cola si aún esperaba. */
  private detener(id: string): void {
    const m = this.enMarcha.get(id)
    if (!m) return
    m.detenida = true
    if (m.ejecucionId) this.deps.cancelar(m.ejecucionId)
  }

  private toca(t: TareaProgramada): boolean {
    return t.activa && (!t.proxima || new Date(t.proxima).getTime() <= this.ahora().getTime())
  }

  async operar(o: OperacionProgramadas): Promise<TareaProgramada[] | TareaProgramada> {
    switch (o?.op) {
      case 'listar':
        return this.listar(o.proyectoId)
      case 'guardar':
        return this.guardar(o.tarea)
      case 'eliminar':
        await this.escribir((ts) => ts.filter((t) => t.id !== String(o.id)))
        this.detener(String(o.id))
        return this.listar()
      case 'detener':
        this.detener(String(o.id))
        return this.listar()
      case 'ejecutar': {
        const t = (await this.leer()).find((x) => x.id === String(o.id))
        if (!t) throw new Error('Esa tarea ya no existe.')
        if (this.enMarcha.has(t.id)) throw new Error('Esa tarea ya se está ejecutando.')
        this.encolar(t.id, true)
        return { ...t, ejecutando: true }
      }
      default:
        throw new Error('Operación no válida.')
    }
  }

  async listar(proyectoId?: string): Promise<TareaProgramada[]> {
    return (await this.leer()).filter((t) => !proyectoId || t.proyectoId === proyectoId).map((t) => (this.enMarcha.has(t.id) ? { ...t, ejecutando: true } : t))
  }

  async guardar(n: NuevaTareaProgramada): Promise<TareaProgramada> {
    const nombre = String(n?.nombre ?? '').trim().slice(0, 80)
    const prompt = String(n?.prompt ?? '').trim()
    const proyectoId = String(n?.proyectoId ?? '')
    if (!nombre) throw new Error('Ponle un nombre a la tarea.')
    if (!prompt) throw new Error('Escribe qué tiene que hacer el Asistente.')
    if (prompt.length > MAX_PROMPT_PROGRAMADA) throw new Error(`La instrucción es demasiado larga (máx. ${MAX_PROMPT_PROGRAMADA} caracteres).`)
    if (!/^[\w-]{1,64}$/.test(proyectoId)) throw new Error('Elige un proyecto.')
    const frecuencia = validarFrecuencia(n.frecuencia)
    const autonomia = n.autonomia === 'ediciones' || n.autonomia === 'autonomo' ? n.autonomia : 'preguntar'
    const modelo = typeof n.modelo === 'string' && /^[\w.[\]-]{1,80}$/.test(n.modelo) ? n.modelo : undefined
    const ahora = this.ahora()
    let guardada: TareaProgramada | undefined
    await this.escribir((ts) => {
      const previa = n.id ? ts.find((t) => t.id === n.id) : undefined
      if (!previa && ts.length >= MAX_PROGRAMADAS) throw new Error(`Puedes tener como mucho ${MAX_PROGRAMADAS} tareas programadas.`)
      const base = previa?.ultima ? new Date(previa.ultima.inicio) : ahora
      const cambioCuando = !previa || JSON.stringify(previa.frecuencia) !== JSON.stringify(frecuencia) || (!previa.activa && n.activa)
      guardada = {
        id: previa?.id ?? randomUUID(),
        nombre,
        proyectoId,
        prompt,
        frecuencia,
        autonomia,
        ...(modelo ? { modelo } : {}),
        activa: n.activa !== false,
        creada: previa?.creada ?? ahora.toISOString(),
        // Al cambiar la frecuencia (o reactivarla) se cuenta desde ahora: no debe dispararse de golpe por lo que pasó mientras estaba parada.
        proxima: (cambioCuando ? siguienteEjecucion(frecuencia, ahora, frecuencia.tipo === 'intervalo' ? ahora : undefined) : previa?.proxima ? new Date(previa.proxima) : siguienteEjecucion(frecuencia, ahora, base)).toISOString(),
        ...(previa?.ultima ? { ultima: previa.ultima } : {})
      }
      return previa ? ts.map((t) => (t.id === previa.id ? guardada! : t)) : [...ts, guardada]
    })
    return guardada!
  }

  /** Lanza las que ya tocan. Público para las pruebas. */
  async revisar(): Promise<void> {
    const tocan = (await this.leer()).filter((t) => this.toca(t) && !this.enMarcha.has(t.id))
    if (!tocan.length || (this.deps.disponible && !(await this.deps.disponible().catch(() => false)))) return
    for (const t of tocan) if (!this.enMarcha.has(t.id)) this.encolar(t.id, false)
  }

  /** De una en una: dos tareas a la vez competirían por la misma cuenta y el mismo proyecto. */
  private encolar(id: string, aMano: boolean): void {
    const m: EnMarcha = { aMano }
    this.enMarcha.set(id, m)
    this.cola = this.cola
      .then(() => this.correr(id, m))
      .catch(() => undefined)
      .finally(() => this.enMarcha.delete(id))
  }

  /** Espera a que terminen las encoladas (pruebas). */
  esperar(): Promise<void> {
    return this.cola
  }

  /**
   * Se queda con la ejecución: devuelve la tarea tal como está ahora (pudo esperar hasta media hora en la cola) o nada si ya no hay que
   * hacerla: la borraron, la pausaron, cambió de hora o ya la empezó otro Odesk abierto con estos mismos datos. La próxima se fija
   * ANTES de ejecutar: si la app se cierra a mitad, no se repite en bucle al abrirla.
   */
  private async tomar(id: string, m: EnMarcha, inicio: Date): Promise<TareaProgramada | undefined> {
    let tomada: TareaProgramada | undefined
    await this.almacen.actualizar('tareas', (d) => {
      const t = d?.tareas.find((x) => x.id === id)
      if (!d || !t || !(m.aMano || this.toca(t))) return d
      if (!m.detenida) tomada = t
      if (m.detenida && !this.toca(t)) return d
      return { tareas: d.tareas.map((x) => (x.id === id ? { ...x, proxima: siguienteEjecucion(x.frecuencia, inicio, inicio).toISOString() } : x)) }
    })
    return tomada
  }

  private async correr(id: string, m: EnMarcha): Promise<void> {
    const inicio = this.ahora()
    const tarea = await this.tomar(id, m, inicio)
    if (!tarea) return
    let ultima: EjecucionProgramada
    try {
      ultima = await this.ejecutarUna(tarea, m, inicio)
    } catch (err) {
      ultima = { inicio: inicio.toISOString(), estado: 'error', resumen: resumir((err as Error).message || 'No se pudo ejecutar.') }
    }
    const quedan = await this.escribir((ts) => ts.map((t) => (t.id === id ? { ...t, ultima } : t)))
    if (m.detenida || !quedan.some((t) => t.id === id)) return // la cortó la persona: no hace falta avisarle
    const ok = ultima.estado === 'completado'
    this.deps.avisar(`${ok ? '✓' : '⚠'} Tarea programada: ${tarea.nombre}`, ultima.resumen || (ok ? 'Terminó.' : 'No terminó bien.'))
  }

  private async ejecutarUna(tarea: TareaProgramada, m: EnMarcha, inicio: Date): Promise<EjecucionProgramada> {
    const destino = await this.deps.nombreProyecto(tarea.proyectoId)
    if (!destino) throw new Error('El proyecto ya no está en este equipo: elige otro en la tarea o elimínala.')
    const eventos: EventoAgente[] = []
    let mensajeId: string | undefined
    let resolver!: (r: ResultadoAgente) => void
    const terminado = new Promise<ResultadoAgente>((r) => (resolver = r))
    const alEvento = (e: EventoAgente): void => {
      if (e.tipo === 'texto_delta') return
      eventos.push(e)
      if (e.tipo === 'inicio' && e.mensajeId) mensajeId = e.mensajeId
      if (e.tipo === 'solicitud_humana') this.deps.responder(e.solicitudId, NEGADA)
      if (e.tipo === 'fin' && e.profundidad === 0) resolver(e.resultado)
    }
    const { ejecucionId, sesionId } = await this.deps.ejecutar(
      {
        prompt: `${AVISO_SIN_SUPERVISION}\n\n${tarea.prompt}`,
        proyectoId: tarea.proyectoId,
        ...(tarea.autonomia !== 'preguntar' ? { autonomia: tarea.autonomia } : {}),
        ...(tarea.modelo ? { modelo: tarea.modelo } : {})
      },
      alEvento
    )
    m.ejecucionId = ejecucionId
    if (m.detenida) this.deps.cancelar(ejecucionId)
    let tope: ReturnType<typeof setTimeout> | undefined
    const resultado = await Promise.race([
      terminado,
      new Promise<ResultadoAgente>((r) => {
        tope = setTimeout(() => {
          this.deps.cancelar(ejecucionId)
          r({ estado: 'cancelado', texto: '', mensajes: [], uso: { tokensEntrada: 0, tokensSalida: 0 }, pasos: 0, error: 'Superó los 30 minutos y se canceló.' })
        }, DURACION_MAXIMA_MS)
        tope.unref?.()
      })
    ])
    clearTimeout(tope)
    const turno: TurnoGuardado = {
      prompt: tarea.prompt,
      modo: 'chat',
      destino,
      raiz: 'asistente',
      eventos,
      estado: resultado.estado,
      ...(resultado.error ? { error: resultado.error } : {}),
      proyectoId: tarea.proyectoId,
      ...(tarea.autonomia !== 'preguntar' ? { autonomia: tarea.autonomia } : {}),
      ...(mensajeId ? { mensajeId } : {})
    }
    await this.deps.guardarTranscripcion(sesionId, [turno], tarea.proyectoId)
    const fecha = inicio.toLocaleString(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
    await this.deps.fijarTitulo(sesionId, `⏱ ${tarea.nombre} · ${fecha}`).catch(() => undefined)
    return {
      inicio: inicio.toISOString(),
      estado: resultado.estado,
      sesionId,
      resumen: resumir((resultado.estado === 'completado' ? resultado.texto : (resultado.error ?? resultado.texto)) || (m.detenida ? 'La detuviste antes de que terminara.' : 'Sin respuesta.'))
    }
  }
}
