import { isAbsolute, normalize, relative, resolve } from 'node:path'

/**
 * Coordinación entre conversaciones del Asistente que trabajan a la vez en el MISMO proyecto (cada una con su proceso del CLI).
 *
 * Una conversación no ve a las otras: dos podían editar el mismo archivo o rehacer lo que la otra estaba haciendo. El CLI ya impide
 * pisar un archivo a ciegas (`Edit` falla si cambió desde que lo leyó), pero no evita el choque de fondo. Aquí se lleva, solo en
 * memoria, qué ejecución está viva en cada proyecto y qué archivos escribió, y con eso:
 * - cada mensaje lleva en su contexto dinámico qué hacen las demás (`bloqueContexto`), con la regla de no tocar sus archivos y
 *   repartir el trabajo por el tablero de tareas;
 * - cuando una escribe un archivo que otra ya escribió, se avisa en las dos conversaciones (`anotarEscritura` → `alConflicto`),
 *   una sola vez por archivo y pareja.
 * Lo terminado se recuerda `RECUERDO_MS` para que la siguiente sepa qué se acaba de cambiar.
 */

export interface InfoEjecucion {
  sesionId: string
  proyectoId: string
  /** Cómo se llama la conversación para la persona (título o comienzo del mensaje). */
  titulo: string
  /** Carpeta del proyecto: las rutas se guardan relativas a ella. */
  raiz: string
}

export interface Conflicto {
  /** Título de la conversación que acaba de escribir (para avisar a la otra). */
  propia: string
  /** La otra ejecución (la que ya había escrito el archivo). */
  otra: { ejecucionId: string; sesionId: string; titulo: string; viva: boolean }
  archivo: string
}

interface Registro extends InfoEjecucion {
  inicio: number
  fin?: number
  /** ruta relativa → última escritura */
  archivos: Map<string, number>
}

export const RECUERDO_MS = 10 * 60_000
const MAX_ARCHIVOS_BLOQUE = 12
const MAX_OTRAS_BLOQUE = 4

export class CoordinadorTrabajo {
  private readonly registros = new Map<string, Registro>()
  /** Parejas ya avisadas: `ejecución|otra|archivo`. */
  private readonly avisados = new Set<string>()

  constructor(private readonly ahora: () => number = Date.now) {}

  iniciar(ejecucionId: string, info: InfoEjecucion): void {
    this.podar()
    this.registros.set(ejecucionId, { ...info, titulo: tituloCorto(info.titulo), inicio: this.ahora(), archivos: new Map() })
  }

  terminar(ejecucionId: string): void {
    const r = this.registros.get(ejecucionId)
    if (!r) return
    // Sin archivos escritos no hay nada que recordar a las demás.
    if (r.archivos.size === 0) this.registros.delete(ejecucionId)
    else r.fin = this.ahora()
    this.podar()
  }

  /**
   * Anota que la ejecución escribe `ruta` y devuelve con qué otras ejecuciones (de otra conversación del mismo proyecto) choca y
   * aún no se avisó. Una ruta fuera del proyecto no cuenta.
   */
  anotarEscritura(ejecucionId: string, ruta: string): Conflicto[] {
    const r = this.registros.get(ejecucionId)
    if (!r || r.fin) return []
    const rel = relativa(r.raiz, ruta)
    if (!rel) return []
    r.archivos.set(rel, this.ahora())
    const salida: Conflicto[] = []
    for (const [id, o] of this.registros) {
      if (id === ejecucionId || o.sesionId === r.sesionId || o.proyectoId !== r.proyectoId || !o.archivos.has(rel)) continue
      const clave = [ejecucionId, id, rel].join('|')
      if (this.avisados.has(clave)) continue
      this.avisados.add(clave)
      salida.push({ propia: r.titulo, otra: { ejecucionId: id, sesionId: o.sesionId, titulo: o.titulo, viva: !o.fin }, archivo: rel })
    }
    return salida
  }

  /** Otras conversaciones del proyecto (vivas o recién terminadas con cambios), sin la propia. */
  otras(sesionId: string, proyectoId: string): { titulo: string; viva: boolean; desde: number; archivos: string[] }[] {
    this.podar()
    const salida: { titulo: string; viva: boolean; desde: number; archivos: string[] }[] = []
    for (const o of this.registros.values()) {
      if (o.sesionId === sesionId || o.proyectoId !== proyectoId) continue
      const archivos = [...o.archivos.entries()].sort((a, b) => b[1] - a[1]).map(([a]) => a)
      salida.push({ titulo: o.titulo, viva: !o.fin, desde: o.fin ?? o.inicio, archivos })
    }
    return salida.sort((a, b) => Number(b.viva) - Number(a.viva) || b.desde - a.desde)
  }

  /**
   * Bloque para el contexto dinámico del mensaje (vacío si no hay nadie más). Solo nombres de archivo y títulos: el texto cambia
   * únicamente cuando cambia lo que hacen las demás, y el contexto dinámico solo se reenvía si cambió.
   */
  bloqueContexto(sesionId: string, proyectoId: string): string {
    const otras = this.otras(sesionId, proyectoId).slice(0, MAX_OTRAS_BLOQUE)
    if (!otras.length) return ''
    const lineas = otras.map((o) => {
      const estado = o.viva ? 'trabajando ahora' : `terminó hace ${Math.max(1, Math.round((this.ahora() - o.desde) / 60_000))} min`
      const lista = o.archivos.slice(0, MAX_ARCHIVOS_BLOQUE)
      const resto = o.archivos.length - lista.length
      const archivos = lista.length ? `; archivos que escribió: ${lista.join(', ')}${resto > 0 ? ` (y ${resto} más)` : ''}` : '; aún no ha escrito archivos'
      return `- «${o.titulo}» (${estado}${archivos})`
    })
    return [
      '<trabajo_en_paralelo>',
      'Otras conversaciones del Asistente trabajan en este mismo proyecto:',
      ...lineas,
      'Reglas: no edites los archivos que está escribiendo una conversación que sigue trabajando; si tu tarea los necesita, dilo y pregunta a la persona antes. Antes de editar un archivo de esta lista, vuelve a leerlo (pudo cambiar). No rehagas su trabajo. Para repartir o seguir trabajo entre conversaciones usa el tablero de tareas (tareas_*).',
      '</trabajo_en_paralelo>'
    ].join('\n')
  }

  private podar(): void {
    const limite = this.ahora() - RECUERDO_MS
    for (const [id, r] of this.registros) if (r.fin && r.fin < limite) this.registros.delete(id)
    for (const clave of this.avisados) {
      const [a, b] = clave.split('|')
      if (!this.registros.has(a!) || !this.registros.has(b!)) this.avisados.delete(clave)
    }
  }
}

/** Ruta relativa a la raíz del proyecto con `/`, o `undefined` si queda fuera. */
function relativa(raiz: string, ruta: string): string | undefined {
  const abs = isAbsolute(ruta) ? normalize(ruta) : resolve(raiz, ruta)
  const rel = relative(raiz, abs)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return undefined
  return rel.split(/[\\/]/).join('/')
}

function tituloCorto(t: string): string {
  const una = t.replace(/\s+/g, ' ').trim()
  return una.length > 60 ? `${una.slice(0, 59)}…` : una || 'sin título'
}
