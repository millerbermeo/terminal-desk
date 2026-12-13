import { useSyncExternalStore } from 'react'
import { agregarEventoEnVivo, type AvisoEnVivo, type EjecucionEnVivo, type InstantaneaEnVivo } from '@shared/core/en-vivo'
import type { EventoAgente } from '@shared/core/agente'
import type { TurnoGuardado } from '@shared/core/sesion'
import { aplicarEvento, type Turno } from './useAgente'

/**
 * Almacén de las ejecuciones del Asistente en vivo (todas: cualquier chat de este escritorio y el celular), alimentado por main
 * (`core:vivas` + `core:vivo`). Se conecta la primera vez que alguien lo usa y sigue vivo: la sección «Conversaciones» puede
 * abrirse a mitad de una tarea y ver también lo anterior.
 */

let mapa = new Map<string, EjecucionEnVivo>()
let lista: EjecucionEnVivo[] = []
let seq = -1 // -1: aún sin instantánea (los avisos se guardan)
let pendientesAntes: AvisoEnVivo[] = []
let iniciado = false
let pintado: ReturnType<typeof setTimeout> | undefined
const oyentes = new Set<() => void>()
let alCargar: (() => void) | undefined
const cargada = new Promise<void>((r) => (alCargar = r)) // la primera instantánea ya está en `mapa`

/** Aplica un aviso a un mapa (puro respecto a las ejecuciones: crea objetos nuevos para que los `memo` noten el cambio). */
export function aplicarAvisoEnVivo(m: Map<string, EjecucionEnVivo>, a: AvisoEnVivo): void {
  if (a.tipo === 'olvidada') return void m.delete(a.ejecucionId)
  if (a.tipo === 'ejecucion') {
    const previa = m.get(a.ejecucion.ejecucionId)
    m.set(a.ejecucion.ejecucionId, { ...a.ejecucion, eventos: previa?.eventos ?? [] })
    return
  }
  const v = m.get(a.evento.ejecucionId)
  if (!v) return
  const eventos = [...v.eventos]
  agregarEventoEnVivo(eventos, a.evento)
  m.set(v.ejecucionId, { ...v, eventos })
}

function avisar(inmediato: boolean): void {
  const pintar = (): void => {
    pintado = undefined
    lista = [...mapa.values()].sort((x, y) => y.inicio - x.inicio)
    for (const f of oyentes) f()
  }
  if (inmediato) {
    clearTimeout(pintado)
    return pintar()
  }
  pintado ??= setTimeout(pintar, 80) // el texto llega en decenas de trozos por segundo: se repinta como mucho cada 80 ms
}

function recibir(a: AvisoEnVivo): void {
  if (seq < 0) return void pendientesAntes.push(a)
  if (a.seq <= seq) return
  seq = a.seq
  aplicarAvisoEnVivo(mapa, a)
  avisar(a.tipo !== 'evento' || a.evento.tipo !== 'texto_delta')
}

function conectar(): void {
  if (iniciado) return
  iniciado = true
  window.api.core.onVivo(recibir)
  const cargar = (intento: number): void =>
    void window.api.core.vivas().then(
      (s: InstantaneaEnVivo) => {
        mapa = new Map(s.ejecuciones.map((e) => [e.ejecucionId, e]))
        seq = s.seq
        for (const a of pendientesAntes) {
          if (a.seq <= seq) continue // ya venía en la instantánea
          seq = a.seq
          aplicarAvisoEnVivo(mapa, a)
        }
        pendientesAntes = []
        avisar(true)
        alCargar?.()
      },
      () => (intento < 5 ? setTimeout(() => cargar(intento + 1), 1000 * (intento + 1)) : undefined)
    )
  cargar(0)
}

const suscribir = (f: () => void): (() => void) => {
  conectar()
  oyentes.add(f)
  return () => void oyentes.delete(f)
}

/** Avisa de cada cambio del almacén (como mucho cada 80 ms mientras llega texto). Devuelve la función para darse de baja. */
export const observarEnVivo = suscribir

/** Una ejecución tal como está ahora en el almacén (sin esperar al repintado). */
export const verEnVivo = (ejecucionId: string): EjecucionEnVivo | undefined => mapa.get(ejecucionId)

/** Ejecuciones conocidas, tras esperar la primera instantánea de main (como mucho `ms`; si no llega, lo que haya). */
export async function cargarEnVivo(ms = 5000): Promise<EjecucionEnVivo[]> {
  conectar()
  let espera: ReturnType<typeof setTimeout> | undefined
  await Promise.race([cargada, new Promise<void>((r) => (espera = setTimeout(r, ms)))])
  clearTimeout(espera)
  return [...mapa.values()]
}

/**
 * Ejecuciones de una conversación que siguen (o terminaron hace poco) en main sin que este chat las pinte: la ventana se
 * recargó a mitad de una respuesta, se cerró la ventana que la lanzó… Lo que está en curso aún no puede estar guardado (el
 * chat guarda al terminar); lo terminado, solo si no está ya en la transcripción. Sin preguntas laterales, por orden de inicio.
 */
export function ejecucionesPorAdoptar(
  vivas: readonly EjecucionEnVivo[],
  sesionId: string,
  transcripcion: readonly TurnoGuardado[],
  mostrada: (ejecucionId: string) => boolean
): EjecucionEnVivo[] {
  return vivas
    .filter((v) => v.sesionId === sesionId && !v.lateral && !mostrada(v.ejecucionId) && (v.estado === 'en_curso' || !yaGuardada(v, transcripcion)))
    .sort((a, b) => a.inicio - b.inicio)
}

/** Aprobaciones que una ejecución en curso sigue esperando (las respondidas en cualquier sitio están en `resueltas`). */
export function solicitudesEsperando(v: EjecucionEnVivo): Extract<EventoAgente, { tipo: 'solicitud_humana' }>[] {
  if (v.estado !== 'en_curso') return []
  return v.eventos.filter((e): e is Extract<EventoAgente, { tipo: 'solicitud_humana' }> => e.tipo === 'solicitud_humana' && !v.resueltas?.includes(e.solicitudId))
}

/** Ejecuciones en vivo y recién terminadas, las más nuevas primero. */
export function useEnVivo(): EjecucionEnVivo[] {
  return useSyncExternalStore(suscribir, () => lista)
}

/** El turno que se pinta para una ejecución en vivo (mismo reductor que el chat; el estado lo decide main). */
export function turnoEnVivo(v: EjecucionEnVivo, destino: string): Turno {
  const modo = v.modo ?? 'chat'
  const base: Turno = {
    clave: `vivo-${v.ejecucionId}`, ejecucionId: v.ejecucionId, prompt: v.prompt, modo, destino,
    raiz: v.raiz ?? (modo === 'flujo' ? 'flujo' : modo === 'grupo' ? 'coordinador' : 'asistente'),
    eventos: [], parcial: '', estado: 'en_curso', inicio: v.inicio, externo: true, ...(v.proyectoId ? { proyectoId: v.proyectoId } : {}), ...(v.lateral ? { lateral: true } : {})
  }
  const t = v.eventos.reduce(aplicarEvento, base)
  return { ...t, estado: v.estado, ...(v.estado === 'en_curso' ? {} : { parcial: '' }) }
}

/** ¿El turno de esta ejecución (ya terminada) está ya en lo guardado? Por el id del mensaje en el CLI o, sin él, por el texto. */
export function yaGuardada(v: EjecucionEnVivo, transcripcion: readonly TurnoGuardado[]): boolean {
  let mensajeId: string | undefined
  for (const e of v.eventos) if (e.tipo === 'inicio' && !e.profundidad && e.mensajeId) mensajeId = e.mensajeId
  const ultimos = transcripcion.slice(-4)
  if (mensajeId && ultimos.some((t) => t.mensajeId === mensajeId)) return true
  return transcripcion.length > 0 && transcripcion[transcripcion.length - 1]!.prompt.trim() === v.prompt.trim()
}
