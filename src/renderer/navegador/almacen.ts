import { useEffect, useState } from 'react'
import { anotarVisita, tituloVisita, type Buscador, type Marcador, type Visita } from '@shared/navegador'

/**
 * Marcadores, historial y preferencias del navegador integrado. Viven en el `localStorage` de la interfaz (lo comparten la ventana
 * principal y todas las ventanas del navegador, y el evento `storage` las mantiene al día entre sí). Son de este equipo y de la cuenta:
 * al cambiar de cuenta se limpia el almacenamiento de la interfaz (`perfiles.ts`).
 */

const CLAVE_MARCADORES = 'navegador:marcadores'
/** Formato antiguo del lanzador (solo direcciones): se migra una vez a marcadores. */
const CLAVE_FAVORITOS = 'navegador:favoritos'
const CLAVE_HISTORIAL = 'navegador:historial'
const CLAVE_BUSCADOR = 'navegador:buscador'
const CLAVE_BARRA = 'navegador:barra-marcadores'
export const MAX_MARCADORES = 200

const leerJson = (clave: string): unknown => {
  try {
    return JSON.parse(localStorage.getItem(clave) ?? 'null') as unknown
  } catch {
    return null
  }
}
const escribir = (clave: string, v: unknown): void => {
  try {
    localStorage.setItem(clave, JSON.stringify(v))
  } catch {
    /* sin espacio: se pierde lo último, no se rompe nada */
  }
  // El evento `storage` solo llega a las OTRAS ventanas: esta se avisa a sí misma.
  for (const f of oyentes) f(clave)
}

const oyentes = new Set<(clave: string) => void>()
if (typeof window !== 'undefined') window.addEventListener('storage', (e) => e.key && oyentes.forEach((f) => f(e.key!)))

const esWeb = (u: unknown): u is string => typeof u === 'string' && /^https?:\/\//i.test(u) && u.length <= 4096

export function leerMarcadores(): Marcador[] {
  const v = leerJson(CLAVE_MARCADORES)
  if (Array.isArray(v))
    return v
      .filter((m): m is Marcador => !!m && typeof m === 'object' && esWeb((m as Marcador).url))
      .map((m) => ({ url: m.url, titulo: typeof m.titulo === 'string' ? m.titulo.slice(0, 300) : '' }))
  const viejos = leerJson(CLAVE_FAVORITOS)
  return Array.isArray(viejos) ? viejos.filter(esWeb).map((url) => ({ url, titulo: '' })) : []
}

export function guardarMarcadores(m: Marcador[]): void {
  escribir(CLAVE_MARCADORES, m.slice(0, MAX_MARCADORES))
}

/** Añade o quita el marcador de esa dirección. Devuelve si queda marcado. */
export function alternarMarcador(url: string, titulo: string): boolean {
  const m = leerMarcadores()
  if (m.some((x) => x.url === url)) {
    guardarMarcadores(m.filter((x) => x.url !== url))
    return false
  }
  guardarMarcadores([...m, { url, titulo }])
  return true
}

export function leerHistorial(): Visita[] {
  const v = leerJson(CLAVE_HISTORIAL)
  return Array.isArray(v)
    ? v.filter((x): x is Visita => !!x && typeof x === 'object' && esWeb((x as Visita).url) && typeof (x as Visita).ultima === 'number')
    : []
}

export function registrarVisita(url: string, titulo: string): void {
  escribir(CLAVE_HISTORIAL, anotarVisita(leerHistorial(), url, titulo, Date.now()))
}

export function actualizarTituloVisita(url: string, titulo: string): void {
  const h = leerHistorial()
  const n = tituloVisita(h, url, titulo)
  if (n.some((v, i) => v !== h[i])) escribir(CLAVE_HISTORIAL, n)
}

export function quitarVisitas(urls: string[]): void {
  const fuera = new Set(urls)
  escribir(CLAVE_HISTORIAL, leerHistorial().filter((v) => !fuera.has(v.url)))
}

export function borrarHistorial(): void {
  escribir(CLAVE_HISTORIAL, [])
}

export function leerBuscador(): Buscador {
  const v = leerJson(CLAVE_BUSCADOR)
  return v === 'duckduckgo' || v === 'bing' ? v : 'google'
}

export function fijarBuscador(b: Buscador): void {
  escribir(CLAVE_BUSCADOR, b)
}

/** La barra de marcadores se ve salvo que se haya ocultado (Ctrl+Mayús+B). */
export function leerBarraMarcadores(): boolean {
  return leerJson(CLAVE_BARRA) !== false
}

export function fijarBarraMarcadores(v: boolean): void {
  escribir(CLAVE_BARRA, v)
}

/** Valor del almacén que se repinta cuando cambia (en esta ventana o en otra). */
function useAlmacen<T>(claves: string[], leer: () => T): T {
  const [v, setV] = useState(leer)
  useEffect(() => {
    const f = (clave: string): void => {
      if (claves.includes(clave)) setV(leer())
    }
    oyentes.add(f)
    return () => void oyentes.delete(f)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return v
}

export const useMarcadores = (): Marcador[] => useAlmacen([CLAVE_MARCADORES, CLAVE_FAVORITOS], leerMarcadores)
export const useHistorial = (): Visita[] => useAlmacen([CLAVE_HISTORIAL], leerHistorial)
export const useBuscador = (): Buscador => useAlmacen([CLAVE_BUSCADOR], leerBuscador)
export const useBarraMarcadores = (): boolean => useAlmacen([CLAVE_BARRA], leerBarraMarcadores)
