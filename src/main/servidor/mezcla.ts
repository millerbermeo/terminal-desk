import { hashDe } from './sync-cuenta'

/** Mezclas de la bóveda cuando una sección cambió en dos equipos (o un equipo la ve por primera vez): nada se pierde por el camino. */

const esObjeto = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

export interface MezclaNombres {
  /** Lo que debe quedar en la bóveda. */
  data: Record<string, unknown>
  /** Lo que falta en este equipo o llega más nuevo. */
  aplicar: Record<string, unknown>
  /** La bóveda no tiene todavía algo de aquí. */
  subir: boolean
}

/**
 * Secciones «nombre → claves» (proveedores, servidores MCP). `base`: huella de cada nombre tal como quedó aquí en la última pasada.
 * Un nombre que la bóveda tiene y este equipo nunca ha tenido se ofrece siempre: el proveedor puede llegar después que sus claves
 * (espera a que la persona acepte su comando). Si estaba y ya no, la persona lo quitó aquí: no vuelve, y en la bóveda sigue; con
 * `quitadoEsDefinitivo` ni siquiera cuando otro equipo lo renueva (cuentas de GitHub: su token cambia solo cada 8 h).
 */
export function mezclarNombres(
  base: Record<string, string> | undefined,
  local: Record<string, unknown>,
  remoto: Record<string, unknown>,
  { mandaRemoto = false, quitadoEsDefinitivo = false }: { mandaRemoto?: boolean; quitadoEsDefinitivo?: boolean } = {}
): MezclaNombres {
  const r: MezclaNombres = { data: { ...remoto }, aplicar: {}, subir: false }
  for (const nombre of new Set([...Object.keys(remoto), ...Object.keys(local)])) {
    const aqui = local[nombre]
    const alli = remoto[nombre]
    if (aqui === undefined) {
      if (base?.[nombre] === undefined || (!quitadoEsDefinitivo && base[nombre] !== hashDe(alli))) r.aplicar[nombre] = alli
    } else if (alli !== undefined && hashDe(aqui) === hashDe(alli)) continue
    else if (alli !== undefined && (base?.[nombre] === undefined ? mandaRemoto : base[nombre] === hashDe(aqui))) r.aplicar[nombre] = alli
    else {
      r.data[nombre] = aqui
      r.subir = true
    }
  }
  return r
}

/**
 * Cuentas de GitHub de la sección `github` por usuario (`''` = token sin nombre). La bóveda las guarda como «la activa» + la lista
 * completa, pero cuál está activa es cosa de cada equipo: comparar la sección entera hacía que dos equipos con distinta cuenta activa
 * se la pisaran (y volvieran a subir) sin parar.
 */
export function cuentasGithub(data: unknown): Record<string, unknown> {
  const r: Record<string, unknown> = {}
  if (!esObjeto(data)) return r
  for (const c of [...lista(data.cuentas), data]) {
    if (!esObjeto(c) || typeof c.token !== 'string') continue
    const { token, usuario, refresh, expira, refrescaHasta } = c
    r[typeof usuario === 'string' ? usuario : ''] = JSON.parse(JSON.stringify({ token, usuario, refresh, expira, refrescaHasta }))
  }
  return r
}

/** Lo contrario: la sección tal como la esperan todas las versiones de la app. `activa`: el usuario que va como principal. */
export function seccionGithub(cuentas: Record<string, unknown>, activa?: string): Record<string, unknown> {
  const principal = activa !== undefined && cuentas[activa] ? activa : Object.keys(cuentas)[0]
  if (principal === undefined) return {}
  const todas = Object.values(cuentas)
  return { ...(cuentas[principal] as Record<string, unknown>), ...(todas.length > 1 ? { cuentas: todas } : {}) }
}

/** Identificador de un elemento del cliente API (los que no traen `id` se reconocen por su contenido). */
const idDe = (v: unknown): string => (esObjeto(v) && typeof v.id === 'string' ? v.id : `#${hashDe(v)}`)
const lista = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

/** Ids de todo lo que hay en los datos del cliente API: sirven en la pasada siguiente para saber si lo que falta se borró o es nuevo. */
export function idsApi(datos: unknown): string[] {
  const d = esObjeto(datos) ? datos : {}
  const de = (l: unknown, hijos?: string): string[] => lista(l).flatMap((x) => [idDe(x), ...(hijos && esObjeto(x) ? lista(x[hijos]).map(idDe) : [])])
  return [...new Set([...de(d.colecciones, 'peticiones'), ...de(d.entornos, 'variables'), ...de(d.historial)])]
}

/**
 * Datos del cliente API (colecciones, entornos, historial). `conocidos`: ids que había en la última pasada. Lo que está en un solo lado
 * es nuevo si nadie lo conocía, y se conserva; si se conocía, el otro lado lo borró. Lo que está en los dos y difiere: gana lo de aquí.
 */
export function mezclarApi(conocidos: readonly string[] | undefined, local: unknown, remoto: unknown): Record<string, unknown> {
  const sabidos = new Set(conocidos)
  const l = esObjeto(local) ? local : {}
  const r = esObjeto(remoto) ? remoto : {}
  const unir = (a: unknown, b: unknown, hijos?: string): unknown[] => {
    const deAlli = new Map(lista(b).map((x) => [idDe(x), x]))
    const deAqui = new Set(lista(a).map(idDe))
    const propios = lista(a).flatMap((x) => {
      const otro = deAlli.get(idDe(x))
      if (otro === undefined) return sabidos.has(idDe(x)) ? [] : [x]
      return hijos && esObjeto(x) && esObjeto(otro) ? [{ ...x, [hijos]: unir(x[hijos], otro[hijos]) }] : [x]
    })
    return [...propios, ...[...deAlli].filter(([id]) => !deAqui.has(id) && !sabidos.has(id)).map(([, x]) => x)]
  }
  const fecha = (x: unknown): number => (esObjeto(x) && typeof x.fecha === 'number' ? x.fecha : 0)
  const entornos = unir(l.entornos, r.entornos, 'variables')
  const activo = l.entornoActivo ?? r.entornoActivo
  return {
    colecciones: unir(l.colecciones, r.colecciones, 'peticiones'),
    entornos,
    historial: unir(l.historial, r.historial).sort((a, b) => fecha(b) - fecha(a)).slice(0, 100),
    ...(activo && entornos.some((e) => idDe(e) === activo) ? { entornoActivo: activo } : {})
  }
}
