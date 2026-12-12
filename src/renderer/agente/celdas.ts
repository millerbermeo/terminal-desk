import { confirmar } from '../confirmar'

/**
 * Estado del Asistente de cada pestaña de celda en ESTA ventana (clave `<celda>|<pestaña>`, `base` = la original).
 * Lo usa separar/devolver una celda: la conversación viaja con ella y no se separa mientras el Asistente trabaja
 * (sus eventos solo llegan a la ventana que lanzó la ejecución: desmontarlo la cancelaría).
 */
export interface EstadoAsistenteCelda {
  sesionId?: string
  trabajando: boolean
}

const estados = new Map<string, EstadoAsistenteCelda>()
const partir = (clave: string): [string, string] => {
  const i = clave.lastIndexOf('|')
  return [clave.slice(0, i), clave.slice(i + 1)]
}

export const claveAsistente = (celda: string, pestana = 'base'): string => `${celda}|${pestana}`

export function anotarAsistente(clave: string, estado: EstadoAsistenteCelda): void {
  estados.set(clave, estado)
}

export function olvidarAsistente(clave: string): void {
  estados.delete(clave)
}

/** Estado de un asistente concreto (`claveAsistente(celda, pestaña)`). */
export const asistenteDe = (clave: string): EstadoAsistenteCelda | undefined => estados.get(clave)

/** Conversación abierta en cada pestaña de asistente de la celda (`base` o id de la duplicada). */
export function sesionesDeCelda(celda: string): Record<string, string> {
  const fuera: Record<string, string> = {}
  for (const [clave, e] of estados) {
    const [c, pestana] = partir(clave)
    if (c === celda && e.sesionId) fuera[pestana] = e.sesionId
  }
  return fuera
}

/** ¿Algún asistente de la celda está ejecutando algo lanzado desde aquí? */
export const celdaTrabajando = (celda: string): boolean => [...estados].some(([clave, e]) => e.trabajando && partir(clave)[0] === celda)

/** La celda con la conversación actual de cada asistente suyo (lo que no se llegó a montar conserva la que traía). */
export function conSesiones<T extends { id: string; sesiones?: Record<string, string> }>(t: T): T {
  const sesiones = { ...t.sesiones, ...sesionesDeCelda(t.id) }
  return Object.keys(sesiones).length ? { ...t, sesiones } : t
}

/** No se separa ni se devuelve una celda con el Asistente trabajando: se explica por qué y qué hacer. */
export function avisarAsistenteTrabajando(titulo: string): void {
  void confirmar({
    titulo: 'El Asistente está trabajando',
    tono: 'aviso',
    etiqueta: 'Entendido',
    cancelar: 'Cerrar',
    texto: `El Asistente de «${titulo.split(' · ')[0]}» tiene una tarea en marcha. Si la celda cambia de ventana ahora, esa tarea se cortaría.\n\nEspera a que termine (o detenla) y vuelve a intentarlo. Lo que se esté ejecutando en la terminal no es problema: sigue igual al separarla.`
  })
}
