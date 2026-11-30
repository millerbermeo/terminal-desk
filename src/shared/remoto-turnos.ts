/**
 * Turnos del Asistente en una forma compacta para el celular. Mismo archivo en el escritorio (`src/shared/remoto-turnos.ts`) y en
 * la app móvil (`src/features/remoto/turnos.ts`): si cambias uno, cambia el otro. Puro y sin dependencias.
 *
 * El escritorio reduce los eventos (`reducirEvento`) antes de cifrarlos: sin entradas enormes ni resultados completos de
 * herramientas. Los dos lados construyen los turnos con el mismo `aplicarEvento`.
 */

/** Subconjunto de `EventoAgente` que viaja al celular. */
export type EventoRemoto = { ejecucionId: string; agente?: string; profundidad?: number } & (
  | { tipo: 'inicio'; prompt: string; mensajeId?: string }
  | { tipo: 'texto'; texto: string }
  | { tipo: 'texto_delta'; texto: string }
  | { tipo: 'herramienta_inicio'; id: string; nombre: string; resumen: string; plan?: PasoPlan[] }
  | { tipo: 'herramienta_fin'; id: string; nombre: string; ok: boolean; resultado: string }
  | {
      tipo: 'solicitud_humana'
      solicitudId: string
      clase: string
      contenido: string
      detalle?: string
      destructivo?: boolean
      herramienta?: string
      sudo?: boolean
      credenciales?: boolean
      preguntas?: { pregunta: string; encabezado?: string; opciones: { etiqueta: string; descripcion?: string }[]; multiple?: boolean }[]
    }
  | { tipo: 'aviso'; texto: string }
  | { tipo: 'fin'; estado: string; error?: string }
)

/** Una etapa del plan del Asistente (`TodoWrite`). */
export interface PasoPlan {
  texto: string
  estado: 'pendiente' | 'en_curso' | 'hecho'
}

export type BloqueTurno =
  | { t: 'texto'; texto: string }
  | { t: 'herramienta'; id: string; nombre: string; resumen: string; estado: 'en_curso' | 'ok' | 'error'; resultado?: string; profundidad: number }
  | { t: 'aviso'; texto: string }
  | { t: 'solicitud'; solicitudId: string; contenido: string; resuelta?: boolean }

export interface TurnoRemoto {
  ejecucionId?: string
  prompt: string
  estado: 'en_curso' | 'completado' | 'cancelado' | 'error' | 'limite_pasos' | string
  bloques: BloqueTurno[]
  /** Texto que se está escribiendo (se reemplaza por el bloque de texto al terminar el paso). */
  parcial: string
  error?: string
  /** Id del mensaje en el CLI: con él se deshacen los cambios de archivos del turno. */
  mensajeId?: string
  /** Respuesta de «Preguntar ahora» (no forma parte de la tarea). */
  lateral?: boolean
  /** Plan más reciente del turno (`TodoWrite`). */
  plan?: PasoPlan[]
}

const MAX_RESULTADO = 2000
const MAX_RESUMEN = 300
const MAX_TEXTO = 40_000

const recortar = (t: string, n: number): string => (t.length > n ? `${t.slice(0, n)}…` : t)

/** Una línea legible de lo que hace una herramienta (comando, archivo, patrón…). */
export function resumenHerramienta(nombre: string, entrada: Record<string, unknown> | undefined): string {
  const e = entrada ?? {}
  const v = e.command ?? e.comando ?? e.file_path ?? e.path ?? e.ruta ?? e.pattern ?? e.url ?? e.query ?? e.description ?? e.prompt
  if (typeof v === 'string' && v.trim()) return recortar(v.trim().replace(/\s+/g, ' '), MAX_RESUMEN)
  const claves = Object.keys(e).slice(0, 3)
  return claves.length ? recortar(claves.map((k) => `${k}: ${JSON.stringify(e[k])}`).join(', '), MAX_RESUMEN) : nombre
}

/**
 * Convierte un `EventoAgente` (tipado como desconocido para no arrastrar sus tipos al celular) en lo que viaja al celular, o
 * `undefined` si no hace falta allí (rutas del router, uso de contexto…).
 */
type PreguntasRemotas = Extract<EventoRemoto, { tipo: 'solicitud_humana' }>['preguntas']

/** Forma laxa de un `EventoAgente` (todo opcional y sin tipar): lo que llega se valida al leerlo. */
export interface EventoCrudo {
  tipo: string
  ejecucionId: string
  agente?: string
  profundidad?: number
  prompt?: unknown
  mensajeId?: unknown
  texto?: unknown
  llamada?: { id?: unknown; nombre?: unknown; entrada?: Record<string, unknown> }
  resultado?: { texto?: unknown; error?: unknown; estado?: unknown }
  solicitudId?: unknown
  clase?: unknown
  contenido?: unknown
  detalle?: unknown
  destructivo?: unknown
  herramienta?: unknown
  sudo?: unknown
  credenciales?: unknown
  preguntas?: unknown
  motivo?: unknown
  a?: unknown
}

/** Etapas de un `TodoWrite` ({ todos: [{ content, status }] }), acotadas. */
function planDe(entrada: Record<string, unknown> | undefined): PasoPlan[] | undefined {
  const todos = entrada?.todos
  if (!Array.isArray(todos)) return undefined
  const estados: Record<string, PasoPlan['estado']> = { pending: 'pendiente', in_progress: 'en_curso', completed: 'hecho' }
  return todos.slice(0, 30).map((x) => {
    const o = (x ?? {}) as Record<string, unknown>
    return { texto: recortar(String(o.activeForm && o.status === 'in_progress' ? o.activeForm : (o.content ?? '')), 200), estado: estados[String(o.status)] ?? 'pendiente' }
  })
}

export function reducirEvento(ev: EventoCrudo): EventoRemoto | undefined {
  const base = { ejecucionId: ev.ejecucionId, ...(ev.agente ? { agente: ev.agente } : {}), ...(ev.profundidad ? { profundidad: ev.profundidad } : {}) }
  switch (ev.tipo) {
    case 'inicio':
      return { ...base, tipo: 'inicio', prompt: recortar(String(ev.prompt ?? ''), MAX_TEXTO), ...(typeof ev.mensajeId === 'string' && !ev.profundidad ? { mensajeId: ev.mensajeId } : {}) }
    case 'texto':
    case 'texto_delta':
      if (ev.profundidad) return undefined // el texto de los subagentes no se pinta en la respuesta
      return { ...base, tipo: ev.tipo, texto: String(ev.texto ?? '') }
    case 'herramienta_inicio': {
      const plan = ev.llamada?.nombre === 'TodoWrite' && !ev.profundidad ? planDe(ev.llamada.entrada) : undefined
      return {
        ...base,
        tipo: 'herramienta_inicio',
        id: String(ev.llamada?.id ?? ''),
        nombre: String(ev.llamada?.nombre ?? ''),
        resumen: resumenHerramienta(String(ev.llamada?.nombre ?? ''), ev.llamada?.entrada),
        ...(plan ? { plan } : {})
      }
    }
    case 'herramienta_fin':
      return {
        ...base,
        tipo: 'herramienta_fin',
        id: String(ev.llamada?.id ?? ''),
        nombre: String(ev.llamada?.nombre ?? ''),
        ok: !ev.resultado?.error,
        resultado: recortar(String(ev.resultado?.texto ?? ''), MAX_RESULTADO)
      }
    case 'solicitud_humana':
      return {
        ...base,
        tipo: 'solicitud_humana',
        solicitudId: String(ev.solicitudId),
        clase: String(ev.clase),
        contenido: recortar(String(ev.contenido ?? ''), 4000),
        ...(ev.detalle ? { detalle: recortar(String(ev.detalle), 8000) } : {}),
        ...(ev.destructivo ? { destructivo: true } : {}),
        ...(ev.herramienta ? { herramienta: String(ev.herramienta) } : {}),
        ...(ev.sudo ? { sudo: true } : {}),
        ...(ev.credenciales ? { credenciales: true } : {}),
        ...(Array.isArray(ev.preguntas) ? { preguntas: ev.preguntas as PreguntasRemotas } : {})
      }
    case 'guardrail':
      return { ...base, tipo: 'aviso', texto: `Bloqueado: ${ev.herramienta} — ${ev.motivo}` }
    case 'cuenta_cambiada':
      return { ...base, tipo: 'aviso', texto: `Siguió con otra cuenta (${ev.a})` }
    case 'continuacion_automatica':
      return { ...base, tipo: 'aviso', texto: ev.motivo === 'bloqueo' ? 'Se reanudó tras quedarse trabado' : ev.motivo === 'saturacion' ? 'Continúa sola tras llenarse el contexto' : 'Continúa sola tras el límite de pasos' }
    case 'contexto_compactado':
      return { ...base, tipo: 'aviso', texto: 'Contexto compactado' }
    case 'fin':
      return { ...base, tipo: 'fin', estado: String(ev.resultado?.estado ?? 'completado'), ...(ev.resultado?.error ? { error: String(ev.resultado.error) } : {}) }
    default:
      return undefined
  }
}

export const turnoNuevo = (prompt: string, ejecucionId?: string): TurnoRemoto => ({ ...(ejecucionId ? { ejecucionId } : {}), prompt, estado: 'en_curso', bloques: [], parcial: '' })

/** Aplica un evento a un turno (sin mutarlo). */
export function aplicarEvento(t: TurnoRemoto, ev: EventoRemoto): TurnoRemoto {
  switch (ev.tipo) {
    case 'inicio':
      return { ...t, ejecucionId: ev.ejecucionId, prompt: t.prompt || ev.prompt, ...(ev.mensajeId && !t.mensajeId ? { mensajeId: ev.mensajeId } : {}) }
    case 'texto_delta':
      return { ...t, parcial: recortar(t.parcial + ev.texto, MAX_TEXTO) }
    case 'texto':
      return ev.texto.trim() ? { ...t, parcial: '', bloques: [...t.bloques, { t: 'texto', texto: recortar(ev.texto, MAX_TEXTO) }] } : { ...t, parcial: '' }
    case 'herramienta_inicio':
      return {
        ...t,
        ...(ev.plan ? { plan: ev.plan } : {}),
        bloques: [...t.bloques, { t: 'herramienta', id: ev.id, nombre: ev.nombre, resumen: ev.resumen, estado: 'en_curso', profundidad: ev.profundidad ?? 0 }]
      }
    case 'herramienta_fin': {
      let hecho = false
      const bloques = t.bloques.map((b) => {
        if (hecho || b.t !== 'herramienta' || b.id !== ev.id) return b
        hecho = true
        return { ...b, estado: ev.ok ? ('ok' as const) : ('error' as const), resultado: ev.resultado }
      })
      return { ...t, bloques }
    }
    case 'solicitud_humana':
      return { ...t, bloques: [...t.bloques, { t: 'solicitud', solicitudId: ev.solicitudId, contenido: ev.contenido }] }
    case 'aviso':
      return { ...t, bloques: [...t.bloques, { t: 'aviso', texto: ev.texto }] }
    case 'fin': {
      const bloques = t.bloques.map((b) => (b.t === 'herramienta' && b.estado === 'en_curso' ? { ...b, estado: 'error' as const } : b.t === 'solicitud' ? { ...b, resuelta: true } : b))
      const conParcial = t.parcial.trim() ? [...bloques, { t: 'texto' as const, texto: t.parcial }] : bloques
      return { ...t, bloques: conParcial, parcial: '', estado: ev.estado, ...(ev.error ? { error: ev.error } : {}) }
    }
  }
}

/** Marca una solicitud como resuelta en el turno. */
export function resolverSolicitud(t: TurnoRemoto, solicitudId: string): TurnoRemoto {
  return { ...t, bloques: t.bloques.map((b) => (b.t === 'solicitud' && b.solicitudId === solicitudId ? { ...b, resuelta: true } : b)) }
}

/** Turno guardado (transcripción) → turno compacto. */
export function turnoDesdeGuardado(g: { prompt: string; estado: string; error?: string; eventos: unknown[]; lateral?: boolean; descartado?: boolean; mensajeId?: string }): TurnoRemoto {
  let t: TurnoRemoto = { ...turnoNuevo(g.prompt), ...(g.mensajeId ? { mensajeId: g.mensajeId } : {}), ...(g.lateral ? { lateral: true } : {}) }
  for (const e of g.eventos) {
    const r = reducirEvento(e as never)
    if (r && r.tipo !== 'fin') t = aplicarEvento(t, r)
  }
  t = aplicarEvento(t, { ejecucionId: t.ejecucionId ?? '', tipo: 'fin', estado: g.estado, ...(g.error ? { error: g.error } : {}) })
  return t
}
