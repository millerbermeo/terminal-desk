import { useSyncExternalStore } from 'react'
import { esActiva, progreso, type AjustesCompilaciones, type Compilacion, type EventoCompilaciones } from '@shared/compilaciones'

/**
 * Estado de las compilaciones en la interfaz: las activas (cola y en marcha) y el historial reciente. Vive fuera de la pantalla
 * (como el almacén del chat) para que la barra lateral muestre el progreso aunque la sección esté cerrada.
 */
interface Estado {
  compilaciones: Compilacion[]
  ajustes?: AjustesCompilaciones
  cargado: boolean
}

let estado: Estado = { compilaciones: [], cargado: false }
const oyentes = new Set<() => void>()
let iniciado = false

const avisar = (): void => oyentes.forEach((f) => f())

function aplicar(e: EventoCompilaciones): void {
  if (e.tipo === 'compilacion') {
    const i = estado.compilaciones.findIndex((c) => c.id === e.compilacion.id)
    const lista = [...estado.compilaciones]
    if (i >= 0) lista[i] = e.compilacion
    else lista.unshift(e.compilacion)
    estado = { ...estado, compilaciones: lista.sort((a, b) => b.creada - a.creada).slice(0, 300) }
  } else if (e.tipo === 'quitada') {
    estado = { ...estado, compilaciones: estado.compilaciones.filter((c) => c.id !== e.id) }
  } else estado = { ...estado, ajustes: e.ajustes }
  avisar()
}

/** Carga inicial y suscripción a los eventos de main. Se llama una vez desde `App`. */
export function iniciarAlmacenCompilaciones(): () => void {
  if (iniciado) return () => undefined
  iniciado = true
  const quitar = window.api.compilaciones.onEvento(aplicar)
  void recargarCompilaciones()
  return () => {
    quitar()
    iniciado = false
  }
}

export async function recargarCompilaciones(): Promise<void> {
  const [historial, activas, ajustes] = await Promise.all([
    window.api.compilaciones.operar('historial', { limite: 200 }).catch(() => [] as Compilacion[]),
    window.api.compilaciones.operar('estado', {}).catch(() => [] as Compilacion[]),
    window.api.compilaciones.operar('ajustes', {}).catch(() => undefined)
  ])
  const mapa = new Map(historial.map((c) => [c.id, c]))
  for (const a of activas) mapa.set(a.id, a)
  estado = { compilaciones: [...mapa.values()].sort((a, b) => b.creada - a.creada), ...(ajustes ? { ajustes } : {}), cargado: true }
  avisar()
}

const suscribir = (f: () => void): (() => void) => {
  oyentes.add(f)
  return () => oyentes.delete(f)
}

export function useCompilaciones(): Estado {
  return useSyncExternalStore(suscribir, () => estado)
}

/** Para el indicador de la barra lateral: cuántas hay activas y el progreso de la que está compilando. */
export function resumenActivas(lista: readonly Compilacion[], ahora = Date.now()): { activas: number; progreso?: number; titulo?: string } {
  const activas = lista.filter((c) => esActiva(c.estado))
  const enMarcha = activas.find((c) => c.estado !== 'en-cola')
  if (!activas.length) return { activas: 0 }
  return { activas: activas.length, ...(enMarcha ? { progreso: progreso(enMarcha, ahora), titulo: `${enMarcha.appNombre} · ${enMarcha.config.plataforma}` } : {}) }
}

/** Para las pruebas. */
export function _aplicarEvento(e: EventoCompilaciones): void {
  aplicar(e)
}
export function _estado(): Estado {
  return estado
}
