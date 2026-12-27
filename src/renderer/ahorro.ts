/**
 * Modo ahorro: menos CPU, GPU y memoria en equipos justos, sin quitar ninguna función.
 *
 * Qué cambia (todo medido, ver `docs/rendimiento.md`):
 *  - las animaciones infinitas se quitan y los indicadores de carga giran a saltos (`scripts/postcss-ahorro.mjs` genera esas reglas
 *    bajo `:root.ahorro`): mientras hay una en pantalla Chromium pinta un fotograma por cada refresco del monitor;
 *  - las terminales guardan 3000 líneas en vez de 10000 y su cursor no parpadea (`TerminalPanel`, `TerminalCompilacion`).
 *
 * Se activa solo en equipos justos (pocos núcleos, poca memoria o sin tarjeta gráfica) y se puede forzar o apagar en
 * Ajustes → Rendimiento. La preferencia es de este equipo (`localStorage`), como la aceleración gráfica de las terminales.
 */
import { useSyncExternalStore } from 'react'
import { sinGpu } from './gpu'

export type PreferenciaAhorro = 'auto' | 'si' | 'no'

/** Lo que se sabe del equipo. `nucleos` y `memoriaGb` faltan si el navegador no los informa. */
export interface Equipo {
  nucleos?: number
  /** Aproximada por el navegador (`navigator.deviceMemory`, redondeada a una potencia de 2). */
  memoriaGb?: number
  sinGpu: boolean
}

export const NUCLEOS_JUSTOS = 4
export const MEMORIA_JUSTA_GB = 4
export const SCROLLBACK_AHORRO = 3_000
const CLAVE = 'interfaz:ahorro'
const EVENTO = 'odesk:ahorro'
const CLASE = 'ahorro'

/** ¿Es un equipo al que el modo ahorro le conviene sin que nadie lo pida? Lo desconocido no cuenta como justo. */
export function equipoJusto(e: Equipo): boolean {
  return e.sinGpu || (e.nucleos !== undefined && e.nucleos <= NUCLEOS_JUSTOS) || (e.memoriaGb !== undefined && e.memoriaGb <= MEMORIA_JUSTA_GB)
}

export function debeAhorrar(preferencia: PreferenciaAhorro, e: Equipo): boolean {
  return preferencia === 'si' || (preferencia === 'auto' && equipoJusto(e))
}

/** Líneas de historial de una terminal: en ahorro nunca más de `SCROLLBACK_AHORRO`. */
export function scrollbackTerminal(normal: number, ahorrando: boolean): number {
  return ahorrando ? Math.min(normal, SCROLLBACK_AHORRO) : normal
}

export function equipoActual(): Equipo {
  const nav = navigator as Navigator & { deviceMemory?: number }
  return {
    nucleos: nav.hardwareConcurrency > 0 ? nav.hardwareConcurrency : undefined,
    memoriaGb: typeof nav.deviceMemory === 'number' && nav.deviceMemory > 0 ? nav.deviceMemory : undefined,
    sinGpu: sinGpu()
  }
}

export function preferenciaAhorro(): PreferenciaAhorro {
  try {
    const v = localStorage.getItem(CLAVE)
    return v === 'si' || v === 'no' ? v : 'auto'
  } catch {
    return 'auto'
  }
}

/** ¿Está activo ahora en esta ventana? */
export function enAhorro(): boolean {
  return document.documentElement.classList.contains(CLASE)
}

function aplicar(): void {
  const activo = debeAhorrar(preferenciaAhorro(), equipoActual())
  if (activo === enAhorro()) return
  document.documentElement.classList.toggle(CLASE, activo)
  window.dispatchEvent(new Event(EVENTO))
}

export function fijarPreferenciaAhorro(preferencia: PreferenciaAhorro): void {
  try {
    if (preferencia === 'auto') localStorage.removeItem(CLAVE)
    else localStorage.setItem(CLAVE, preferencia)
  } catch {
    /* sin almacenamiento: la preferencia no se puede guardar y se sigue en automático */
  }
  aplicar()
}

/**
 * Pone o quita `<html class="ahorro">` según la preferencia y el equipo. Se llama antes de pintar; el evento `storage` trae el cambio
 * hecho en otra ventana (las separadas, el navegador integrado).
 */
export function marcarAhorro(): void {
  aplicar()
  window.addEventListener('storage', (e) => {
    if (e.key === CLAVE || e.key === null) aplicar()
  })
}

/** Avisa cuando el modo se activa o se apaga en esta ventana. Devuelve la función que deja de escuchar. */
export function alCambiarAhorro(fn: () => void): () => void {
  window.addEventListener(EVENTO, fn)
  return () => window.removeEventListener(EVENTO, fn)
}

export function useAhorro(): boolean {
  return useSyncExternalStore(alCambiarAhorro, enAhorro)
}
