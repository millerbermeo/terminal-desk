import type { OpcionesConfirmar } from '../components/ModalConfirmar'
import { confirmar } from '../confirmar'

/** Lo que se cortaría al cerrar: pestañas de terminal con un programa en primer plano y asistentes con una tarea en marcha. */
export interface EnMarcha {
  programas: string[]
  asistentes: string[]
}

const lista = (xs: string[]): string => {
  const c = xs.map((x) => `«${x}»`)
  return c.length > 1 ? `${c.slice(0, -1).join(', ')} y ${c.at(-1)}` : (c[0] ?? '')
}

/** Confirmación para cerrar `nombre` (una celda o una pestaña duplicada), o `null` si no se cortaría nada en marcha. */
export function avisoCierre(nombre: string, e: EnMarcha): OpcionesConfirmar | null {
  if (!e.programas.length && !e.asistentes.length) return null
  const partes: string[] = []
  if (e.programas.length) partes.push(`${e.programas.length > 1 ? 'Hay programas en marcha en' : 'Hay un programa en marcha en'} ${lista(e.programas)} (un servidor, un CLI de IA…). Al cerrar se detiene${e.programas.length > 1 ? 'n' : ''}.`)
  if (e.asistentes.length) partes.push(`${lista(e.asistentes)} ${e.asistentes.length > 1 ? 'tienen' : 'tiene'} una tarea en marcha que se cortará.`)
  return { titulo: `¿Cerrar «${nombre}»?`, texto: partes.join('\n\n'), etiqueta: 'Cerrar igual', cancelar: 'Cancelar', tono: 'aviso' }
}

/** Cierres que esperan respuesta (por clave): un doble clic en la ✕ no pregunta dos veces. */
const pendientes = new Set<string>()

/**
 * Antes de cerrar algo que tiene terminales o asistentes: si alguno está trabajando, pregunta. Resuelve `true` si se puede cerrar.
 * `terminales`: nombre de la pestaña y su pty (sin pty aún no hay nada que cortar).
 */
export async function confirmarCierre(clave: string, nombre: string, terminales: { nombre: string; ptyId?: string }[], asistentes: string[]): Promise<boolean> {
  if (pendientes.has(clave)) return false
  pendientes.add(clave)
  try {
    const ocupadas = await Promise.all(terminales.map(async (t) => (t.ptyId && (await window.api.terminal.ocupada(t.ptyId).catch(() => false)) ? t.nombre : null)))
    const aviso = avisoCierre(nombre, { programas: ocupadas.filter((n): n is string => n !== null), asistentes })
    return aviso ? await confirmar(aviso) : true
  } finally {
    pendientes.delete(clave)
  }
}
