import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { ResumenSesionesNavegador } from '@shared/navegador'
import { DIR } from '../../proyectos'

/**
 * Sesiones guardadas del navegador de Playwright de la IA.
 *
 * Cada conversación lanza su propio Chromium aislado (`--isolated`: varias a la vez sin chocar por el perfil). Para que no haya que
 * iniciar sesión en cada conversación, Odesk guarda las cookies en `~/.odesk-agent/navegador-ia/estado.json` (0600; personal de la
 * cuenta: no está en `COMPARTIDOS`) y cada Chromium nuevo arranca con ellas (`contextOptions.storageState` en la config de Playwright).
 * Se leen de vuelta por CDP (`Storage.getCookies`) del puerto de depuración de cada conversación al acabar cada turno y cada 2 min
 * mientras su navegador siga abierto. Nunca toca el Chrome personal del usuario.
 */

export const DIR_SESIONES = 'navegador-ia'

/** Cookie en el formato de `storageState` de Playwright. */
export interface CookieGuardada {
  name: string
  value: string
  domain: string
  path: string
  /** Segundos desde 1970; -1 = cookie de sesión. */
  expires: number
  httpOnly: boolean
  secure: boolean
  sameSite: 'Strict' | 'Lax' | 'None'
}

export interface EstadoGuardado {
  cookies: CookieGuardada[]
  origins: { origin: string; localStorage: { name: string; value: string }[] }[]
}

/** Tope de cookies guardadas (las de caducidad más lejana se conservan). */
export const MAX_COOKIES = 3000
const CADA_SONDEO_MS = 2 * 60_000
const TIEMPO_CDP_MS = 3000

const claveCookie = (c: Pick<CookieGuardada, 'name' | 'domain' | 'path'>): string => `${c.name}\u0000${c.domain}\u0000${c.path}`

const caducada = (c: CookieGuardada, ahoraSeg: number): boolean => c.expires > 0 && c.expires <= ahoraSeg

/** Valida y normaliza una cookie de CDP (`Network.Cookie`) o de un archivo. `undefined` si no sirve. */
export function normalizarCookie(c: unknown): CookieGuardada | undefined {
  if (!c || typeof c !== 'object') return undefined
  const o = c as Record<string, unknown>
  if (typeof o.name !== 'string' || typeof o.value !== 'string' || typeof o.domain !== 'string' || !o.domain) return undefined
  if (o.name.length > 4096 || o.value.length > 8192 || o.domain.length > 255) return undefined
  const ss = typeof o.sameSite === 'string' ? o.sameSite.toLowerCase() : ''
  const expires = typeof o.expires === 'number' && Number.isFinite(o.expires) && o.expires > 0 && o.session !== true ? o.expires : -1
  return {
    name: o.name,
    value: o.value,
    domain: o.domain,
    path: typeof o.path === 'string' && o.path ? o.path : '/',
    expires,
    httpOnly: o.httpOnly === true,
    secure: o.secure === true,
    sameSite: ss === 'strict' ? 'Strict' : ss === 'none' ? 'None' : 'Lax'
  }
}

/**
 * Une lo guardado con lo que tiene ahora el navegador de una conversación (puro).
 * - Lo que tiene el navegador manda (valor y caducidad nuevos).
 * - Una cookie que el navegador tenía en la lectura anterior (`previa`) y ya no tiene se borra: cerró sesión o la caducó el sitio.
 *   Sin lectura anterior no se borra nada: otra conversación pudo iniciar sesión después de que arrancara este navegador.
 * - Las caducadas se quitan y, pasado el tope, se quedan las de caducidad más lejana.
 */
export function mezclarCookies(guardadas: CookieGuardada[], previa: CookieGuardada[] | undefined, actual: CookieGuardada[], ahoraSeg: number): CookieGuardada[] {
  const mapa = new Map(guardadas.map((c) => [claveCookie(c), c]))
  const ahora = new Set(actual.map(claveCookie))
  for (const c of previa ?? []) if (!ahora.has(claveCookie(c))) mapa.delete(claveCookie(c))
  for (const c of actual) mapa.set(claveCookie(c), c)
  const vivas = [...mapa.values()].filter((c) => !caducada(c, ahoraSeg))
  if (vivas.length <= MAX_COOKIES) return vivas
  const peso = (c: CookieGuardada): number => (c.expires < 0 ? Number.MAX_SAFE_INTEGER : c.expires)
  return vivas.sort((a, b) => peso(b) - peso(a)).slice(0, MAX_COOKIES)
}

/** Sitios (dominio sin punto inicial ni `www.`) con alguna cookie, ordenados. */
export function sitiosDe(cookies: CookieGuardada[]): string[] {
  return [...new Set(cookies.map((c) => c.domain.replace(/^\./, '').replace(/^www\./, '')))].sort()
}

const igualesCookies = (a: CookieGuardada[], b: CookieGuardada[]): boolean => {
  if (a.length !== b.length) return false
  const m = new Map(a.map((c) => [claveCookie(c), c]))
  return b.every((c) => {
    const x = m.get(claveCookie(c))
    return !!x && x.value === c.value && x.expires === c.expires && x.httpOnly === c.httpOnly && x.secure === c.secure && x.sameSite === c.sameSite
  })
}

/** Lee todas las cookies del Chromium que escucha en `puerto` (solo 127.0.0.1). `undefined` si no hay navegador ahí. */
export async function leerCookiesCdp(puerto: number, tiempoMs = TIEMPO_CDP_MS): Promise<CookieGuardada[] | undefined> {
  const corte = AbortSignal.timeout(tiempoMs)
  let url: string
  try {
    const r = await fetch(`http://127.0.0.1:${puerto}/json/version`, { signal: corte })
    if (!r.ok) return undefined
    const v = (await r.json()) as { webSocketDebuggerUrl?: unknown }
    if (typeof v.webSocketDebuggerUrl !== 'string' || !/^ws:\/\/(127\.0\.0\.1|localhost)[:/]/.test(v.webSocketDebuggerUrl)) return undefined
    url = v.webSocketDebuggerUrl
  } catch {
    return undefined
  }
  // Playwright trabaja en un contexto propio (no el por defecto): se piden los contextos y luego las cookies de cada uno.
  return await new Promise<CookieGuardada[] | undefined>((resolver) => {
    let hecho = false
    let ws: WebSocket
    let siguiente = 1
    const pendientes = new Map<number, (r: Record<string, unknown> | undefined) => void>()
    const fin = (v: CookieGuardada[] | undefined): void => {
      if (hecho) return
      hecho = true
      clearTimeout(reloj)
      try {
        ws.close()
      } catch {
        /* ya cerrado */
      }
      resolver(v)
    }
    const reloj = setTimeout(() => fin(undefined), tiempoMs)
    const pedir = (method: string, params?: Record<string, unknown>): Promise<Record<string, unknown> | undefined> =>
      new Promise((r) => {
        const id = siguiente++
        pendientes.set(id, r)
        ws.send(JSON.stringify({ id, method, ...(params ? { params } : {}) }))
      })
    try {
      ws = new WebSocket(url)
    } catch {
      fin(undefined)
      return
    }
    ws.onopen = async () => {
      const ctx = await pedir('Target.getBrowserContexts')
      const ids = Array.isArray(ctx?.browserContextIds) ? ctx.browserContextIds.filter((x): x is string => typeof x === 'string') : []
      const todas: CookieGuardada[] = []
      for (const id of [undefined, ...ids]) {
        const r = await pedir('Storage.getCookies', id ? { browserContextId: id } : undefined)
        if (Array.isArray(r?.cookies)) for (const c of r.cookies) {
          const n = normalizarCookie(c)
          if (n) todas.push(n)
        }
      }
      fin(todas)
    }
    ws.onerror = () => fin(undefined)
    ws.onclose = () => fin(undefined)
    ws.onmessage = (ev) => {
      try {
        const m = JSON.parse(String(ev.data)) as { id?: number; result?: Record<string, unknown>; error?: unknown }
        const r = m.id !== undefined ? pendientes.get(m.id) : undefined
        if (!r) return
        pendientes.delete(m.id!)
        r(m.error ? undefined : m.result)
      } catch {
        fin(undefined)
      }
    }
  })
}

export interface DepsSesionesNavegador {
  dir?: string
  leerCookies?: (puerto: number) => Promise<CookieGuardada[] | undefined>
  ahora?: () => number
}

/** Guarda y sirve las sesiones del navegador de la IA. Nunca lanza hacia fuera salvo `borrar`/`fijarActivo`. */
export class SesionesNavegador {
  private readonly dir: string
  private readonly leer: (puerto: number) => Promise<CookieGuardada[] | undefined>
  private readonly ahora: () => number
  /** Última lectura del navegador de cada conversación (para saber qué cookies borró). */
  private readonly previas = new Map<string, CookieGuardada[]>()
  /** Conversaciones con un navegador abierto que vigilar (clave → puerto). */
  private readonly abiertos = new Map<string, number>()
  /** Navegadores que estaban abiertos al borrar: no vuelven a guardar nada hasta que se cierren (traen lo borrado). */
  private readonly vetados = new Set<string>()
  private cola: Promise<unknown> = Promise.resolve()
  private reloj?: NodeJS.Timeout

  constructor(deps: DepsSesionesNavegador = {}) {
    this.dir = join(deps.dir ?? DIR, DIR_SESIONES)
    this.leer = deps.leerCookies ?? ((p) => leerCookiesCdp(p))
    this.ahora = deps.ahora ?? Date.now
  }

  get archivoEstado(): string {
    return join(this.dir, 'estado.json')
  }

  private get archivoAjustes(): string {
    return join(this.dir, 'ajustes.json')
  }

  private enCola<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.cola.then(fn, fn)
    this.cola = p.catch(() => undefined)
    return p
  }

  async activo(): Promise<boolean> {
    try {
      return (JSON.parse(await readFile(this.archivoAjustes, 'utf8')) as { guardar?: unknown }).guardar !== false
    } catch {
      return true
    }
  }

  async leerEstado(): Promise<EstadoGuardado> {
    try {
      const v = JSON.parse(await readFile(this.archivoEstado, 'utf8')) as { cookies?: unknown[] }
      const cookies = (Array.isArray(v.cookies) ? v.cookies : []).map(normalizarCookie).filter((c): c is CookieGuardada => !!c)
      return { cookies, origins: [] }
    } catch {
      return { cookies: [], origins: [] }
    }
  }

  private async escribir(ruta: string, datos: unknown): Promise<void> {
    await mkdir(dirname(ruta), { recursive: true, mode: 0o700 })
    const tmp = `${ruta}.${process.pid}.tmp`
    await writeFile(tmp, JSON.stringify(datos) + '\n', { encoding: 'utf8', mode: 0o600 })
    if (process.platform !== 'win32') await chmod(tmp, 0o600)
    await rename(tmp, ruta)
  }

  /** Ruta del estado para la config de Playwright, o `undefined` si está apagado o aún no hay nada guardado. */
  async rutaParaNavegador(): Promise<string | undefined> {
    if (!(await this.activo())) return undefined
    return (await this.leerEstado()).cookies.length ? this.archivoEstado : undefined
  }

  /** Lee las cookies del navegador de una conversación y las guarda. `false` si no había navegador abierto (deja de vigilarlo). */
  capturar(clave: string, puerto: number): Promise<boolean> {
    return this.enCola(async () => {
      if (!(await this.activo())) return false
      const actual = await this.leer(puerto).catch(() => undefined)
      if (!actual) {
        this.abiertos.delete(clave)
        this.previas.delete(clave)
        this.vetados.delete(clave)
        return false
      }
      if (this.vetados.has(clave)) {
        this.abiertos.set(clave, puerto) // se sigue sondeando para saber cuándo se cierra
        this.programar()
        return false
      }
      this.abiertos.set(clave, puerto)
      this.programar()
      const ahoraSeg = this.ahora() / 1000
      const guardado = await this.leerEstado()
      const nuevas = mezclarCookies(guardado.cookies, this.previas.get(clave), actual, ahoraSeg)
      this.previas.set(clave, actual)
      if (!igualesCookies(guardado.cookies, nuevas)) await this.escribir(this.archivoEstado, { cookies: nuevas, origins: [] })
      return true
    }).catch(() => false)
  }

  /** Mientras haya navegadores abiertos, los lee cada 2 min (un inicio de sesión hecho a mano entre turnos también se guarda). */
  private programar(): void {
    if (this.reloj) return
    this.reloj = setInterval(() => {
      if (this.abiertos.size === 0) {
        clearInterval(this.reloj)
        this.reloj = undefined
        return
      }
      for (const [clave, puerto] of this.abiertos) void this.capturar(clave, puerto)
    }, CADA_SONDEO_MS)
    this.reloj.unref?.()
  }

  private vetarAbiertos(): void {
    for (const k of [...this.abiertos.keys(), ...this.previas.keys()]) this.vetados.add(k)
    this.previas.clear()
  }

  /** Deja de vigilar el navegador de una conversación (borrada). */
  olvidar(clave: string): void {
    this.abiertos.delete(clave)
    this.previas.delete(clave)
    this.vetados.delete(clave)
  }

  async resumen(): Promise<ResumenSesionesNavegador> {
    const { cookies } = await this.leerEstado()
    return { activo: await this.activo(), sitios: sitiosDe(cookies), cookies: cookies.length }
  }

  /** Borra todas las sesiones guardadas. Los navegadores ya abiertos conservan las suyas hasta cerrarse, pero ya no las guardan. */
  borrar(): Promise<ResumenSesionesNavegador> {
    return this.enCola(async () => {
      await rm(this.archivoEstado, { force: true })
      this.vetarAbiertos()
      return await this.resumen()
    })
  }

  /** Apagado: no se guarda ni se carga nada (cada conversación empieza sin sesiones) y se borra lo guardado. */
  fijarActivo(activo: boolean): Promise<ResumenSesionesNavegador> {
    return this.enCola(async () => {
      await this.escribir(this.archivoAjustes, { guardar: activo })
      if (!activo) {
        await rm(this.archivoEstado, { force: true })
        this.vetarAbiertos()
      }
      return await this.resumen()
    })
  }

  detener(): void {
    if (this.reloj) clearInterval(this.reloj)
    this.reloj = undefined
  }
}
