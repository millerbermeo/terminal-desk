/**
 * Reglas puras del almacenamiento del módulo Compilaciones: la lista blanca de borrado (nada fuera de ella se puede borrar, nunca `/`,
 * el home ni la raíz de un proyecto) y la retención de artefactos (últimas N por proyecto/plataforma/entorno y un tope total; las
 * fijadas nunca). Main resuelve los symlinks (`realpath`) ANTES de preguntar aquí.
 */
import type { Compilacion } from './compilaciones'

export interface Rutas {
  /** `true` en Windows: sin distinguir mayúsculas y con `\`. */
  windows: boolean
}

const normalizar = (ruta: string, r: Rutas): string => {
  let p = ruta.replace(/[\\/]+/g, '/')
  // resolver . y .. sin tocar el disco
  const partes: string[] = []
  const absoluta = p.startsWith('/')
  const unidad = /^[A-Za-z]:/.exec(p)?.[0]
  if (unidad) p = p.slice(2)
  for (const s of p.split('/')) {
    if (!s || s === '.') continue
    if (s === '..') partes.pop()
    else partes.push(s)
  }
  const base = `${unidad ?? ''}${absoluta || unidad ? '/' : ''}${partes.join('/')}`
  return r.windows ? base.toLowerCase() : base
}

const esRaiz = (n: string): boolean => n === '/' || /^[a-z]:\/?$/i.test(n) || n === ''
const dentroDe = (n: string, base: string): boolean => n === base || n.startsWith(base.endsWith('/') ? base : base + '/')

export interface ListaBlanca {
  /** Carpetas dentro de las cuales (o iguales a las cuales) se puede borrar. */
  permitidas: readonly string[]
  /** Carpetas que nunca se borran ni se tocan por dentro (SDK, AVD, keystores, ~/.ssh…). */
  protegidas: readonly string[]
  /** Rutas que nunca se borran enteras (home, raíces de proyectos), aunque se pueda borrar dentro. */
  intocables: readonly string[]
}

/**
 * ¿Se puede borrar `ruta`? Debe ser absoluta, no ser la raíz, el home ni la raíz de un proyecto, estar dentro de una permitida y fuera
 * de toda protegida. Devuelve el motivo si no.
 */
export function motivoNoBorrable(ruta: string, l: ListaBlanca, r: Rutas): string | undefined {
  if (!ruta || (!ruta.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(ruta) && !ruta.startsWith('\\\\'))) return 'La ruta no es absoluta.'
  if (/(^|[\\/])\.\.([\\/]|$)/.test(ruta)) return 'La ruta tiene «..».'
  const n = normalizar(ruta, r)
  if (esRaiz(n)) return 'Nunca se borra la raíz del disco.'
  for (const i of l.intocables) if (n === normalizar(i, r)) return 'Nunca se borra el home ni la raíz de un proyecto.'
  for (const p of l.protegidas) {
    const np = normalizar(p, r)
    if (dentroDe(n, np) || dentroDe(np, n)) return `Está protegida (${p}): SDK, emuladores, keystores y credenciales no se tocan.`
  }
  const permitida = l.permitidas.some((p) => {
    const np = normalizar(p, r)
    return !esRaiz(np) && dentroDe(n, np)
  })
  if (!permitida) return 'Está fuera de las carpetas que el módulo puede limpiar.'
  return undefined
}

// ───────────────────────────── Retención ─────────────────────────────

export interface ReglasRetencion {
  /** Últimas N con artefacto por proyecto + plataforma + entorno. */
  porGrupo: number
  /** Tope total (bytes) de todos los artefactos. */
  totalBytes: number
}

type ParaRetencion = Pick<Compilacion, 'id' | 'config' | 'fin' | 'creada' | 'fijada' | 'artefacto' | 'estado'>

/**
 * Qué artefactos borrar para cumplir la retención: por cada proyecto/plataforma/entorno se conservan los N más recientes (los fijados
 * no cuentan y nunca se borran); después, si el total pasa del tope, se borran los más viejos hasta quedar debajo.
 */
export function aBorrarPorRetencion(lista: readonly ParaRetencion[], reglas: ReglasRetencion): string[] {
  const conArtefacto = lista.filter((c) => c.artefacto && !c.artefacto.borrado).sort((a, b) => (b.fin ?? b.creada) - (a.fin ?? a.creada))
  const borrar = new Set<string>()
  const vistos = new Map<string, number>()
  for (const c of conArtefacto) {
    if (c.fijada) continue
    const clave = `${c.config.proyectoId}|${c.config.app}|${c.config.plataforma}|${c.config.entorno}`
    const n = (vistos.get(clave) ?? 0) + 1
    vistos.set(clave, n)
    if (n > Math.max(1, reglas.porGrupo)) borrar.add(c.id)
  }
  let total = conArtefacto.filter((c) => !borrar.has(c.id)).reduce((s, c) => s + (c.artefacto?.tamano ?? 0), 0)
  for (const c of [...conArtefacto].reverse()) {
    if (total <= reglas.totalBytes) break
    if (c.fijada || borrar.has(c.id)) continue
    borrar.add(c.id)
    total -= c.artefacto?.tamano ?? 0
  }
  return [...borrar]
}

/** Distribuciones de Gradle en `wrapper/dists` que se pueden borrar: todas menos las que usa algún proyecto conocido. */
export function distribucionesViejas(instaladas: readonly string[], enUso: readonly string[]): string[] {
  const uso = new Set(enUso)
  return instaladas.filter((d) => !uso.has(d))
}

/** Nombre de la distribución (`gradle-8.13-bin`) a partir de `distributionUrl` de gradle-wrapper.properties. */
export function distribucionDeWrapper(propiedades: string): string | undefined {
  const url = /distributionUrl\s*=\s*(.+)/.exec(propiedades)?.[1]?.trim().replace(/\\:/g, ':')
  const archivo = url?.split('/').pop()
  return archivo?.replace(/\.zip$/, '')
}
