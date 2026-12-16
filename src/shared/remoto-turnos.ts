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
  /** Archivos que se mandaron con el mensaje (solo nombre y tipo: el contenido se queda en el PC). */
  adjuntos?: AdjuntoTurno[]
}

/** Adjunto de un mensaje tal como se enseña en su burbuja. */
export interface AdjuntoTurno {
  nombre: string
  tipo: string
}

/** Solo lo que hace falta para pintarlo (nombre y tipo, acotados): el `Adjunto` del PC lleva id, tamaño, tokens… */
export function adjuntosDeTurno(l: readonly { nombre?: unknown; tipo?: unknown }[] | undefined): AdjuntoTurno[] | undefined {
  const r = (l ?? []).slice(0, 10).flatMap((a) => (typeof a?.nombre === 'string' ? [{ nombre: recortar(a.nombre, 200), tipo: typeof a.tipo === 'string' ? a.tipo.slice(0, 20) : 'archivo' }] : []))
  return r.length ? r : undefined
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
      // El `fin` de un subagente no termina el turno: el agente principal sigue trabajando.
      if (ev.profundidad) return t
      const bloques = t.bloques.map((b) => (b.t === 'herramienta' && b.estado === 'en_curso' ? { ...b, estado: 'error' as const } : b.t === 'solicitud' ? { ...b, resuelta: true } : b))
      const conParcial = t.parcial.trim() ? [...bloques, { t: 'texto' as const, texto: t.parcial }] : bloques
      return { ...t, bloques: conParcial, parcial: '', estado: ev.estado, ...(ev.error ? { error: ev.error } : {}) }
    }
  }
}

/**
 * Cómo encaja el evento número `n` de una ejecución con lo que ya se tiene (último aplicado: `ultimo`):
 * - `aplicar`: es el siguiente (o el escritorio no numera: versión antigua).
 * - `repetido`: ya está en el estado (llegó antes o venía en una instantánea): se descarta.
 * - `hueco`: faltan eventos (corte, segundo plano, suscripción tardía): se aplica igual y hay que pedir el estado completo.
 */
export function encajeSecuencia(ultimo: number | undefined, n: number | undefined): 'aplicar' | 'repetido' | 'hueco' {
  if (n === undefined) return 'aplicar'
  if (ultimo === undefined) return n <= 1 ? 'aplicar' : 'hueco'
  if (n <= ultimo) return 'repetido'
  return n === ultimo + 1 ? 'aplicar' : 'hueco'
}

/**
 * Si la transcripción guardada ya contiene el turno de una ejecución en vivo. Por id de ejecución o de mensaje; el prompt solo
 * sirve si ninguno de los dos lo tiene (comparar por texto confundía dos «continúa» seguidos y mostraba como final la respuesta
 * anterior).
 */
export function turnoYaGuardado(guardados: readonly TurnoRemoto[], vivo: TurnoRemoto): boolean {
  return guardados.some((g) => {
    if (g.estado === 'en_curso') return false
    if (g.ejecucionId && vivo.ejecucionId) return g.ejecucionId === vivo.ejecucionId
    if (g.mensajeId && vivo.mensajeId) return g.mensajeId === vivo.mensajeId
    return g.prompt === vivo.prompt
  })
}

/**
 * Lo que se pinta de una conversación: lo guardado y, detrás, lo que sigue en vivo, sin duplicar. Un turno en curso se ve en vivo
 * (aunque ya hubiera una copia guardada a medias); uno terminado y ya guardado se ve desde lo guardado.
 */
export function unirTurnos<T extends { turno: TurnoRemoto }>(guardados: readonly TurnoRemoto[], vivos: readonly T[]): { guardados: TurnoRemoto[]; vivos: T[] } {
  const enCurso = vivos.filter((v) => v.turno.estado === 'en_curso').map((v) => v.turno)
  const esEnCurso = (g: TurnoRemoto): boolean =>
    enCurso.some((v) => (g.ejecucionId && v.ejecucionId === g.ejecucionId) || (g.mensajeId && v.mensajeId === g.mensajeId))
  return {
    guardados: guardados.filter((g) => !esEnCurso(g)),
    vivos: vivos.filter((v) => v.turno.estado === 'en_curso' || !turnoYaGuardado(guardados, v.turno))
  }
}

/**
 * Clave estable de un turno en una lista: la misma para su versión en vivo y la guardada (el escritorio guarda los turnos sin su
 * evento `inicio`, así que lo guardado no trae `ejecucionId` pero sí `mensajeId`). Sin ninguno de los dos, `respaldo`.
 */
export const claveTurno = (t: TurnoRemoto, respaldo: string): string => t.mensajeId ?? t.ejecucionId ?? respaldo

/** Marca una solicitud como resuelta en el turno. */
export function resolverSolicitud(t: TurnoRemoto, solicitudId: string): TurnoRemoto {
  return { ...t, bloques: t.bloques.map((b) => (b.t === 'solicitud' && b.solicitudId === solicitudId ? { ...b, resuelta: true } : b)) }
}

/** Turno guardado (transcripción) → turno compacto. */
export function turnoDesdeGuardado(g: { prompt: string; estado: string; error?: string; eventos: unknown[]; lateral?: boolean; descartado?: boolean; mensajeId?: string; adjuntos?: readonly { nombre: string; tipo: string }[] }): TurnoRemoto {
  const adjuntos = adjuntosDeTurno(g.adjuntos)
  let t: TurnoRemoto = { ...turnoNuevo(g.prompt), ...(g.mensajeId ? { mensajeId: g.mensajeId } : {}), ...(g.lateral ? { lateral: true } : {}), ...(adjuntos ? { adjuntos } : {}) }
  for (const e of g.eventos) {
    const r = reducirEvento(e as never)
    if (r && r.tipo !== 'fin') t = aplicarEvento(t, r)
  }
  t = aplicarEvento(t, { ejecucionId: t.ejecucionId ?? '', tipo: 'fin', estado: g.estado, ...(g.error ? { error: g.error } : {}) })
  return t
}

/** Bytes en UTF-8 de un texto (sin depender de `Buffer` ni `TextEncoder`: este archivo también corre en la app móvil). */
export function bytesUtf8(s: string): number {
  let n = 0
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c < 0x80) n += 1
    else if (c < 0x800) n += 2
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      n += 4
      i++
    } else n += 3
  }
  return n
}

const pesoTurno = (t: TurnoRemoto): number => bytesUtf8(JSON.stringify(t))

/**
 * Deja un turno por debajo de `maxBytes` para mandarlo al celular: primero acorta los resultados de las herramientas, después
 * quita los pasos de herramientas más antiguos (con un aviso de cuántos) y, si aún no cabe, acorta los textos. Lo que ve la persona
 * (las respuestas) es lo último que se toca.
 */
export function aligerarTurno(t: TurnoRemoto, maxBytes: number): TurnoRemoto {
  if (pesoTurno(t) <= maxBytes) return t
  let r: TurnoRemoto = { ...t, bloques: t.bloques.map((b) => (b.t === 'herramienta' && b.resultado && b.resultado.length > 300 ? { ...b, resultado: recortar(b.resultado, 300) } : b)) }
  if (pesoTurno(r) <= maxBytes) return r
  const herramientas = r.bloques.filter((b) => b.t === 'herramienta').length
  for (let quedan = Math.min(herramientas, 60); quedan >= 0 && pesoTurno(r) > maxBytes; quedan = quedan > 10 ? Math.floor(quedan / 2) : quedan - 1) {
    let saltar = herramientas - quedan
    const omitidos = saltar
    const bloques = t.bloques.filter((b) => !(b.t === 'herramienta' && saltar-- > 0)).map((b) => (b.t === 'herramienta' && b.resultado && b.resultado.length > 300 ? { ...b, resultado: recortar(b.resultado, 300) } : b))
    r = { ...r, bloques: omitidos > 0 ? [{ t: 'aviso', texto: `${omitidos} pasos anteriores no se muestran aquí (la conversación es muy larga).` }, ...bloques] : bloques }
  }
  for (let max = 8000; pesoTurno(r) > maxBytes && max >= 500; max = Math.floor(max / 2))
    r = { ...r, prompt: recortar(r.prompt, max), parcial: recortar(r.parcial, max), bloques: r.bloques.map((b) => (b.t === 'texto' || b.t === 'aviso' ? { ...b, texto: recortar(b.texto, max) } : b.t === 'solicitud' ? { ...b, contenido: recortar(b.contenido, max) } : b)) }
  return r
}

/** Una página de la transcripción para el celular: los turnos y su posición (índice en la transcripción guardada). */
export interface PaginaTurnos {
  turnos: TurnoRemoto[]
  indices: number[]
  /** Hay turnos más antiguos: se piden con `antes` = este número. */
  antes?: number
}

/**
 * Elige qué turnos mandar al celular sin pasar de `maxBytes` (el sobre cifrado tiene un tope). `lista` lleva cada turno con su
 * índice en la transcripción guardada (estable: los turnos solo se añaden; los descartados se saltan pero no cambian los índices).
 * - `antes`: los más recientes con índice menor que ese (cargar anteriores).
 * - `desde`: todos desde ese índice hasta el final, si caben (refrescar sin dejar huecos con lo ya cargado); si no caben, la última página.
 * - Sin ninguno: la última página.
 * Siempre al menos un turno (aligerado si hace falta).
 */
export function paginarTurnos(lista: { i: number; t: TurnoRemoto }[], o: { antes?: number; desde?: number; maxBytes: number; maxTurnos: number }): PaginaTurnos {
  const porTurno = Math.floor(o.maxBytes / 2)
  const candidatos = o.antes !== undefined ? lista.filter((x) => x.i < o.antes!) : lista
  if (o.desde !== undefined && o.antes === undefined) {
    const todos = lista.filter((x) => x.i >= o.desde!).map((x) => ({ i: x.i, t: aligerarTurno(x.t, porTurno) }))
    const total = todos.reduce((s, x) => s + pesoTurno(x.t) + 1, 0)
    if (todos.length <= Math.max(o.maxTurnos, 1) * 4 && total <= o.maxBytes) {
      const previos = lista.filter((x) => x.i < o.desde!)
      return { turnos: todos.map((x) => x.t), indices: todos.map((x) => x.i), ...(previos.length ? { antes: todos[0]?.i ?? o.desde } : {}) }
    }
  }
  const elegidos: { i: number; t: TurnoRemoto }[] = []
  let usados = 0
  for (let k = candidatos.length - 1; k >= 0 && elegidos.length < o.maxTurnos; k--) {
    const t = aligerarTurno(candidatos[k]!.t, porTurno)
    const p = pesoTurno(t) + 1
    if (elegidos.length && usados + p > o.maxBytes) break
    elegidos.unshift({ i: candidatos[k]!.i, t })
    usados += p
  }
  const primero = elegidos[0]?.i
  const quedan = primero !== undefined && candidatos.some((x) => x.i < primero)
  return { turnos: elegidos.map((x) => x.t), indices: elegidos.map((x) => x.i), ...(quedan ? { antes: primero } : {}) }
}
