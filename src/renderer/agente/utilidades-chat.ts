import type { EventoAgente, Uso } from '@shared/core/agente'
import type { TurnoGuardado } from '@shared/core/sesion'
import { compararTextos } from '@shared/diff'

/** Lo mínimo de un turno que usan estas utilidades (sirve tanto para `Turno` como para `TurnoGuardado`). */
export type TurnoBasico = Pick<TurnoGuardado, 'prompt' | 'eventos' | 'estado' | 'destino'> & { lateral?: boolean; parcial?: string }

// ───────────────────────────── Texto de la respuesta ─────────────────────────────

/** Lo que el Asistente respondió en un turno (solo el agente principal), en el orden en que lo escribió. */
export function textoRespuesta(t: Pick<TurnoBasico, 'eventos' | 'parcial'>): string {
  const partes: string[] = t.eventos.flatMap((e: EventoAgente) => (e.tipo === 'texto' && e.profundidad === 0 ? [e.texto.trim()] : []))
  const texto = partes.filter(Boolean).join('\n\n')
  return texto || (t.parcial ?? '').trim()
}

// ───────────────────────────── Historial de prompts (flecha arriba) ─────────────────────────────

/** Lo que enviaste antes, del más viejo al más nuevo, sin vacíos ni repetidos seguidos ni preguntas laterales. */
export function promptsEnviados(turnos: readonly Pick<TurnoBasico, 'prompt' | 'lateral'>[]): string[] {
  const salida: string[] = []
  for (const t of turnos) {
    const p = t.prompt.trim()
    if (!p || t.lateral || salida.at(-1) === p) continue
    salida.push(p)
  }
  return salida
}

/**
 * Navega por el historial como una consola. `pasos` = cuántos mensajes atrás se está (0 = el borrador que se estaba escribiendo).
 * Devuelve los pasos nuevos y el texto a mostrar (`undefined` = no hay nada que navegar en esa dirección).
 */
export function navegarPrompts(prompts: readonly string[], pasos: number, direccion: 'arriba' | 'abajo', borrador: string): { pasos: number; texto: string } | undefined {
  if (prompts.length === 0) return undefined
  const nuevos = direccion === 'arriba' ? Math.min(prompts.length, pasos + 1) : Math.max(0, pasos - 1)
  if (nuevos === pasos) return undefined
  return { pasos: nuevos, texto: nuevos === 0 ? borrador : prompts[prompts.length - nuevos]! }
}

/** La flecha solo navega si el cursor está en la primera línea (arriba) o en la última (abajo): no estorba al editar texto largo. */
export function cursorEnBorde(texto: string, inicio: number, fin: number, direccion: 'arriba' | 'abajo'): boolean {
  if (inicio !== fin) return false
  return direccion === 'arriba' ? !texto.slice(0, inicio).includes('\n') : !texto.slice(inicio).includes('\n')
}

// ───────────────────────────── Buscar ─────────────────────────────

/** Sin mayúsculas ni acentos: «configuracion» encuentra «Configuración». */
export const normalizar = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Texto donde se busca de un turno: lo que pediste y lo que respondió (no la salida de las herramientas). */
export const textoBuscable = (t: Pick<TurnoBasico, 'prompt' | 'eventos' | 'parcial'>): string => `${t.prompt}\n${textoRespuesta(t)}`

/** Posiciones de los turnos que contienen todas las palabras de la consulta. */
export function buscarEnTurnos(turnos: readonly Pick<TurnoBasico, 'prompt' | 'eventos' | 'parcial'>[], consulta: string): number[] {
  const palabras = normalizar(consulta).split(/\s+/).filter(Boolean)
  if (palabras.length === 0) return []
  const coincidencias: number[] = []
  turnos.forEach((t, i) => {
    const texto = normalizar(textoBuscable(t))
    if (palabras.every((p) => texto.includes(p))) coincidencias.push(i)
  })
  return coincidencias
}

// ───────────────────────────── Exportar ─────────────────────────────

const ETIQUETA_ESTADO: Record<string, string> = {
  en_curso: 'en curso',
  completado: 'completado',
  limite_pasos: 'límite de pasos',
  cancelado: 'cancelado',
  error: 'error',
  rechazado: 'rechazado',
  fallido: 'fallido'
}

/** La conversación como Markdown: lo que pediste y lo que respondió el Asistente (sin la salida de las herramientas). */
export function exportarMarkdown(opciones: { titulo: string; turnos: readonly TurnoBasico[]; fecha?: Date }): string {
  const fecha = (opciones.fecha ?? new Date()).toISOString().slice(0, 10)
  const lineas = [`# ${opciones.titulo.replace(/\s+/g, ' ').trim() || 'Conversación'}`, '', `_Exportada el ${fecha} · ${opciones.turnos.length} ${opciones.turnos.length === 1 ? 'mensaje' : 'mensajes'}_`, '']
  for (const t of opciones.turnos) {
    lineas.push(`## Tú${t.lateral ? ' (pregunta lateral)' : ''}`, '', t.prompt.trim() || '_(sin texto)_', '')
    const herramientas = t.eventos.filter((e) => e.tipo === 'herramienta_inicio').length
    const respuesta = textoRespuesta(t)
    lineas.push('## Asistente', '')
    lineas.push(respuesta || '_(sin respuesta de texto)_', '')
    const notas = [herramientas ? `${herramientas} ${herramientas === 1 ? 'acción' : 'acciones'}` : '', t.estado !== 'completado' ? (ETIQUETA_ESTADO[t.estado] ?? t.estado) : ''].filter(Boolean)
    if (notas.length) lineas.push(`_${notas.join(' · ')}_`, '')
  }
  return lineas.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n'
}

/** Nombre de archivo seguro para guardar la conversación. */
export function nombreArchivoExportado(titulo: string, fecha = new Date()): string {
  const base = normalizar(titulo).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'conversacion'
  return `${base}-${fecha.toISOString().slice(0, 10)}.md`
}

// ───────────────────────────── Costo antes de enviar ─────────────────────────────

/** Aproximación habitual: 4 caracteres por token. */
export const estimarTokens = (texto: string): number => Math.ceil(texto.length / 4)

export interface EstimacionEnvio {
  /** Tokens del mensaje nuevo. */
  entrada: number
  /** % de la ventana que ocupará el contexto después de enviarlo (sin la respuesta). */
  porcentajeDespues?: number
}

/** Cuántos tokens añade este mensaje y cuánto contexto quedará. No hay precio: el consumo real lo mide la barra de uso. */
export function estimarEnvio(texto: string, contexto?: { tokens: number; ventana?: number }): EstimacionEnvio {
  const entrada = estimarTokens(texto)
  return {
    entrada,
    ...(contexto?.ventana ? { porcentajeDespues: Math.min(100, Math.round(((contexto.tokens + entrada) / contexto.ventana) * 100)) } : {})
  }
}

// ───────────────────────────── Diff de las ediciones ─────────────────────────────

export interface CambioArchivo {
  /** Ruta tal como la pasó el modelo (normalmente absoluta). */
  ruta: string
  antes: string
  despues: string
  /** `Write` reemplaza el archivo entero: no se puede revertir sin conocer lo anterior. */
  reescribe: boolean
}

const cadena = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)

/** Cambios que describe la llamada a `Edit`, `MultiEdit` o `Write` (la entrada viene del modelo: se lee con cuidado). */
export function cambiosDeEdicion(nombre: string, entrada: Record<string, unknown>): CambioArchivo[] {
  const ruta = cadena(entrada.file_path)
  if (!ruta) return []
  if (nombre === 'Edit') {
    const antes = cadena(entrada.old_string)
    const despues = cadena(entrada.new_string)
    return antes !== undefined && despues !== undefined ? [{ ruta, antes, despues, reescribe: false }] : []
  }
  if (nombre === 'MultiEdit' && Array.isArray(entrada.edits)) {
    return entrada.edits.flatMap((x): CambioArchivo[] => {
      const o = (x ?? {}) as Record<string, unknown>
      const antes = cadena(o.old_string)
      const despues = cadena(o.new_string)
      return antes !== undefined && despues !== undefined ? [{ ruta, antes, despues, reescribe: false }] : []
    })
  }
  if (nombre === 'Write') {
    const contenido = cadena(entrada.content)
    return contenido !== undefined ? [{ ruta, antes: '', despues: contenido, reescribe: true }] : []
  }
  return []
}

export type ResultadoReversion = { ok: true; contenido: string } | { ok: false; motivo: 'ya-cambiado' | 'ambiguo' | 'sin-referencia' }

/** Deshace un cambio puntual sobre el contenido actual: solo si lo que puso el modelo aparece una única vez (si no, no adivina). */
export function revertirCambio(actual: string, antes: string, despues: string): ResultadoReversion {
  if (!despues) return { ok: false, motivo: 'sin-referencia' } // se borró texto: no hay dónde ponerlo de vuelta con seguridad
  const primero = actual.indexOf(despues)
  if (primero === -1) return { ok: false, motivo: 'ya-cambiado' }
  if (actual.indexOf(despues, primero + 1) !== -1) return { ok: false, motivo: 'ambiguo' }
  return { ok: true, contenido: actual.slice(0, primero) + antes + actual.slice(primero + despues.length) }
}

// ───────────────────────────── Revisión de los cambios de un turno ─────────────────────────────

export interface ArchivoDelTurno {
  ruta: string
  /** En el orden en que se aplicaron. */
  cambios: CambioArchivo[]
  agregadas: number
  quitadas: number
  /** Algún `Write` lo reescribió entero: no se puede devolver trozo a trozo (solo con «Deshacer cambios» del mensaje). */
  reescribe: boolean
}

/** Archivos que cambió un turno con las herramientas de edición (solo las llamadas que terminaron bien), agrupados por ruta. */
export function cambiosDelTurno(eventos: readonly EventoAgente[]): ArchivoDelTurno[] {
  const fallidas = new Set(eventos.flatMap((e) => (e.tipo === 'herramienta_fin' && e.resultado.error ? [e.llamada.id] : [])))
  const terminadas = new Set(eventos.flatMap((e) => (e.tipo === 'herramienta_fin' ? [e.llamada.id] : [])))
  const porRuta = new Map<string, ArchivoDelTurno>()
  for (const e of eventos) {
    if (e.tipo !== 'herramienta_inicio' || fallidas.has(e.llamada.id) || !terminadas.has(e.llamada.id)) continue
    for (const c of cambiosDeEdicion(e.llamada.nombre, e.llamada.entrada)) {
      const a = porRuta.get(c.ruta) ?? { ruta: c.ruta, cambios: [], agregadas: 0, quitadas: 0, reescribe: false }
      const d = compararTextos(c.antes, c.despues, 0)
      a.cambios.push(c)
      a.agregadas += d.agregadas + d.modificadas
      a.quitadas += d.quitadas + d.modificadas
      a.reescribe ||= c.reescribe
      porRuta.set(c.ruta, a)
    }
  }
  return [...porRuta.values()]
}

/**
 * Devuelve un archivo a como estaba antes del turno deshaciendo sus cambios del último al primero. Si alguno ya no se puede (se editó
 * después, aparece dos veces…), no toca nada: todo o nada.
 */
export function revertirArchivo(actual: string, cambios: readonly CambioArchivo[]): ResultadoReversion {
  if (cambios.some((c) => c.reescribe)) return { ok: false, motivo: 'sin-referencia' }
  let contenido = actual
  for (let i = cambios.length - 1; i >= 0; i--) {
    const r = revertirCambio(contenido, cambios[i]!.antes, cambios[i]!.despues)
    if (!r.ok) return r
    contenido = r.contenido
  }
  return { ok: true, contenido }
}

/** Ruta relativa a la carpeta del proyecto, o `undefined` si el archivo está fuera de ella. */
export function rutaRelativa(absoluta: string, raiz: string): string | undefined {
  const limpia = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '')
  const a = limpia(absoluta)
  const r = limpia(raiz)
  if (!r) return undefined
  if (a === r) return undefined
  return a.startsWith(r + '/') ? a.slice(r.length + 1) : undefined
}

// ───────────────────────────── Leer en voz alta ─────────────────────────────

/** Quita lo que suena mal al leerlo: código, enlaces y marcas de Markdown. */
export function limpiarParaVoz(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, ' (bloque de código) ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' (enlace) ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/[*_~>|]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

// ───────────────────────────── Fijar y etiquetar conversaciones ─────────────────────────────

export interface Organizacion {
  fijadas: string[]
  etiquetas: Record<string, string[]>
}

export const MAX_ETIQUETAS = 5
export const MAX_LARGO_ETIQUETA = 24
const CLAVE_ORGANIZACION = 'asistente:organizacion'

export const organizacionVacia = (): Organizacion => ({ fijadas: [], etiquetas: {} })

/** Lee lo guardado en este equipo (cualquier dato raro se ignora). */
export function leerOrganizacion(): Organizacion {
  try {
    const crudo = JSON.parse(localStorage.getItem(CLAVE_ORGANIZACION) ?? 'null') as Partial<Organizacion> | null
    const fijadas = Array.isArray(crudo?.fijadas) ? crudo.fijadas.filter((x): x is string => typeof x === 'string') : []
    const etiquetas: Record<string, string[]> = {}
    for (const [id, lista] of Object.entries(crudo?.etiquetas ?? {})) {
      if (Array.isArray(lista)) etiquetas[id] = lista.filter((x): x is string => typeof x === 'string').slice(0, MAX_ETIQUETAS)
    }
    return { fijadas, etiquetas }
  } catch {
    return organizacionVacia()
  }
}

export function guardarOrganizacion(o: Organizacion): void {
  try {
    localStorage.setItem(CLAVE_ORGANIZACION, JSON.stringify(o))
  } catch {
    /* sin almacenamiento: vale hasta cerrar la app */
  }
}

export const alternarFijada = (o: Organizacion, id: string): Organizacion => ({ ...o, fijadas: o.fijadas.includes(id) ? o.fijadas.filter((x) => x !== id) : [id, ...o.fijadas] })

/** «trabajo, Urgente ,trabajo» -> ['trabajo','urgente']: sin repetidos, en minúscula, con tope de cantidad y de largo. */
export function parsearEtiquetas(texto: string): string[] {
  const vistas = new Set<string>()
  for (const parte of texto.split(/[,;\n]/)) {
    const e = parte.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, MAX_LARGO_ETIQUETA)
    if (e) vistas.add(e)
    if (vistas.size >= MAX_ETIQUETAS) break
  }
  return [...vistas]
}

export function ponerEtiquetas(o: Organizacion, id: string, texto: string): Organizacion {
  const lista = parsearEtiquetas(texto)
  const { [id]: _quitada, ...resto } = o.etiquetas
  return { ...o, etiquetas: lista.length ? { ...resto, [id]: lista } : resto }
}

/** Quita lo guardado de conversaciones que ya no existen. */
export function olvidarSesion(o: Organizacion, id: string): Organizacion {
  const { [id]: _quitada, ...resto } = o.etiquetas
  return { fijadas: o.fijadas.filter((x) => x !== id), etiquetas: resto }
}

interface SesionListable {
  id: string
  titulo: string
}

/** Fijadas primero (en el orden en que se fijaron, la última arriba); el resto conserva su orden. */
export function ordenarSesiones<T extends SesionListable>(lista: readonly T[], o: Organizacion): T[] {
  const rango = (id: string): number => {
    const i = o.fijadas.indexOf(id)
    return i === -1 ? Infinity : i
  }
  return lista.map((s, i) => ({ s, i })).sort((a, b) => rango(a.s.id) - rango(b.s.id) || a.i - b.i).map((x) => x.s)
}

/** Filtra por texto (título, etiquetas y, si se conoce, el contenido de la conversación) y por una etiqueta. */
export function filtrarSesiones<T extends SesionListable>(lista: readonly T[], o: Organizacion, filtro: { texto?: string; etiqueta?: string; contenido?: ReadonlyMap<string, string> }): T[] {
  const palabras = normalizar(filtro.texto ?? '').split(/\s+/).filter(Boolean)
  return lista.filter((s) => {
    if (filtro.etiqueta && !(o.etiquetas[s.id] ?? []).includes(filtro.etiqueta)) return false
    if (palabras.length === 0) return true
    const pajar = normalizar(`${s.titulo} ${(o.etiquetas[s.id] ?? []).join(' ')} ${filtro.contenido?.get(s.id) ?? ''}`)
    return palabras.every((p) => pajar.includes(p))
  })
}

/** Todas las etiquetas en uso, ordenadas. */
export const etiquetasEnUso = (o: Organizacion): string[] => [...new Set(Object.values(o.etiquetas).flat())].sort((a, b) => a.localeCompare(b))

// ───────────────────────────── Consumo por conversación ─────────────────────────────

/** 950 → «950», 12_340 → «12,3 k», 1_250_000 → «1,25 M». */
export function formatoTokens(n: number): string {
  if (n < 1000) return String(Math.round(n))
  if (n < 1_000_000) return `${(n / 1000).toLocaleString('es', { maximumFractionDigits: n < 10_000 ? 1 : 0 })} k`
  return `${(n / 1_000_000).toLocaleString('es', { maximumFractionDigits: 2 })} M`
}

/** 0.004 → «< 0,01 US$», 1.237 → «1,24 US$». */
export const formatoUsd = (usd: number): string => (usd > 0 && usd < 0.01 ? '< 0,01 US$' : `${usd.toLocaleString('es', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} US$`)

/** Más caras primero: por coste conocido y, sin coste (modo API), por tokens. */
export function ordenarPorConsumo<T extends { costo?: number; tokens: number }>(lista: readonly T[]): T[] {
  return [...lista].sort((a, b) => (b.costo ?? 0) - (a.costo ?? 0) || b.tokens - a.tokens)
}

// ───────────────────────────── Editar el mensaje enviado ─────────────────────────────

/**
 * Tiempo para editar en su sitio el último mensaje enviado (como en claude.ai): editar cancela la respuesta en marcha, deshace sus
 * cambios de archivos y la vuelve a pedir con el texto nuevo. Pasado este tiempo queda «Editar y reenviar» (mensaje nuevo): una
 * respuesta vieja ya puede tener encima trabajo del usuario que no conviene descartar.
 */
export const LIMITE_EDICION_MS = 2 * 60_000

/** Hasta cuándo (ms epoch) se puede editar en su sitio este turno, o `undefined` si no se puede. Solo el último mensaje vigente del chat. */
export function editableHasta(
  t: { modo: string; lateral?: boolean; heredado?: boolean; descartado?: boolean; inicio?: number; prompt: string },
  esUltimoMensaje: boolean,
  ahora: number
): number | undefined {
  if (!esUltimoMensaje || t.modo !== 'chat' || t.lateral || t.heredado || t.descartado || !t.inicio || !t.prompt.trim()) return undefined
  const hasta = t.inicio + LIMITE_EDICION_MS
  return hasta > ahora ? hasta : undefined
}

/**
 * Pie de una respuesta terminada: «asistente · 2 pasos · 60.373 tokens (505 nuevos · 59.868 de caché)». Sin pasos o sin consumo
 * informado (una pregunta lateral por `side_question`: el CLI no da su uso) se omite esa parte en vez de decir «0 tokens».
 */
export function pieUso(agente: string, pasos: number, uso: Uso): string {
  const total = uso.tokensEntrada + uso.tokensSalida
  const partes = [agente]
  if (pasos > 0) partes.push(`${pasos} ${pasos === 1 ? 'paso' : 'pasos'}`)
  if (total > 0) partes.push(`${total.toLocaleString()} tokens` + (uso.tokensCache ? ` (${(total - uso.tokensCache).toLocaleString()} nuevos · ${uso.tokensCache.toLocaleString()} de caché)` : ''))
  return partes.join(' · ')
}

/** Turnos que se llevan a una rama desde el índice `i` (incluido): sin preguntas laterales, descartados ni lo que sigue en curso. */
export function turnosParaRama<T extends Pick<TurnoBasico, 'estado'> & { lateral?: boolean; descartado?: boolean }>(turnos: readonly T[], i: number): T[] {
  return turnos.slice(0, i + 1).filter((t) => !t.lateral && !t.descartado && t.estado !== 'en_curso')
}

/** Texto del aviso antes de ramificar. */
export function textoRamificar(n: number): string {
  return `Se abre otra conversación con ${n === 1 ? 'el primer mensaje' : `los ${n} primeros mensajes`}. Esta queda intacta en el historial.\n\nEl Asistente recibe un resumen de lo anterior con tu primer mensaje en la rama.`
}

/** Título de la rama: el primer mensaje en una línea, con «…» si se corta. */
export function tituloRama(prompt: string, max = 60): string {
  const t = prompt.replace(/\s+/g, ' ').trim() || 'conversación'
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t
}

/**
 * «Deshacer todo» desde el turno `i` devuelve los archivos a como estaban antes de él: quedan deshechos ese turno y todos los
 * posteriores del hilo (no las preguntas laterales, lo heredado de otra conversación ni lo que sigue en curso).
 */
export function marcarDeshechosDesde<T extends Pick<TurnoBasico, 'estado'> & { lateral?: boolean; heredado?: boolean; archivosDeshechos?: boolean }>(turnos: readonly T[], i: number): T[] {
  return turnos.map((t, j) => (j >= i && !t.lateral && !t.heredado && t.estado !== 'en_curso' && !t.archivosDeshechos ? { ...t, archivosDeshechos: true } : t))
}

/** Texto del chat vacío: dice lo que hará el Asistente con la configuración actual (autonomía, modelo, si hay «Flujo»). */
export function textoBienvenida(o: { autonomia: 'preguntar' | 'ediciones' | 'autonomo'; modeloAuto: boolean; flujo: boolean }): string {
  const partes = ['Elige un proyecto y pregunta.']
  if (o.modeloAuto) partes.push('El router escoge el modelo según la complejidad.')
  partes.push(
    o.autonomia === 'preguntar'
      ? 'Escribir archivos o ejecutar comandos te pide confirmación.'
      : o.autonomia === 'ediciones'
        ? 'Edita archivos sin preguntar; los comandos que cambian algo te piden confirmación.'
        : 'Edita y ejecuta sin pedir confirmación (lo catastrófico se bloquea igual).'
  )
  if (o.flujo) partes.push('«Flujo» planifica, te pide aprobar el plan, genera en una rama aislada, verifica y te pide aceptar el resultado.')
  return partes.join(' ')
}
