/**
 * Exponer servicios con ngrok: cada servicio (comando de arranque con puerto) puede tener una cuenta de ngrok vinculada y el
 * interruptor «Exponer con ngrok». Con él activo, cuando el servicio queda listo main abre un túnel público hacia su puerto
 * (`main/ngrok/`); al detenerse, lo cierra.
 *
 * - Las cuentas (nombre + authtoken) se guardan cifradas con el llavero del sistema y viajan entre equipos por la bóveda E2E
 *   (sección `ngrok`). El token nunca llega a la interfaz: solo `pista` (los 4 últimos caracteres).
 * - Lo que elige cada servicio (cuenta, exponer, dominio) es de ESTE equipo (`ngrok/servicios.json`): así dos equipos no
 *   intentan publicar el mismo servicio con el mismo dominio a la vez.
 * - Una sesión de ngrok por cuenta (el plan gratis admite una sola a la vez); los servicios que comparten cuenta comparten sesión.
 *
 * Aquí está la parte pura (validación, normalización y traducción de errores) para usarla igual desde main y desde la interfaz.
 */

export const MAX_NOMBRE_CUENTA = 60
export const MAX_CUENTAS_NGROK = 50
/** Los authtokens de ngrok son letras, cifras y `_` (unos 49 caracteres); se deja margen. */
const TOKEN = /^[A-Za-z0-9_-]{20,200}$/
const DOMINIO = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/
export const ID_CUENTA_NGROK = /^[A-Za-z0-9_-]{1,80}$/

/** Cuenta tal como la ve la interfaz: sin el token. */
export interface CuentaNgrok {
  id: string
  nombre: string
  creada: number
  /** Últimos 4 caracteres del token, para reconocerla. */
  pista: string
  /** Guardada cifrada en el disco (y en la bóveda); si no hay llavero seguro, solo vive en memoria hasta cerrar la app. */
  persistente: boolean
}

/** Lo que elige un servicio en este equipo. */
export interface AjusteNgrok {
  cuentaId: string
  /** Abrir el túnel solo cuando el servicio queda listo (y cerrarlo al detenerse). */
  exponer: boolean
  /** Dominio propio de la cuenta (p. ej. el dominio fijo gratuito `xxx.ngrok-free.app`); vacío = el que dé ngrok. */
  dominio?: string
}

export type EstadoTunel = 'abriendo' | 'abierto' | 'reconectando' | 'error' | 'cerrado'

export interface TunelNgrok {
  proyectoId: string
  comandoId: string
  cuentaId: string
  puerto: number
  estado: EstadoTunel
  /** URL pública (con `abierto` y `reconectando`). */
  url?: string
  mensaje?: string
  desde: number
}

export const claveServicio = (proyectoId: string, comandoId: string): string => `${proyectoId}|${comandoId}`
export const pistaToken = (token: string): string => token.slice(-4)

/** Dominio escrito a mano: sin `https://`, sin barra final, en minúsculas. `''` si viene vacío. */
export function normalizarDominio(d: string): string {
  return d.trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/\/.*$/, '').replace(/\.$/, '')
}

export type Validacion<T> = { ok: true; valor: T } | { ok: false; mensaje: string }

/** Nombre + token de una cuenta. `token` puede faltar al editar (se conserva el guardado). */
export function validarCuenta(entrada: unknown, otras: readonly Pick<CuentaNgrok, 'id' | 'nombre'>[], id: string, exigeToken: boolean): Validacion<{ nombre: string; token?: string }> {
  if (!entrada || typeof entrada !== 'object') return { ok: false, mensaje: 'Cuenta no válida' }
  const o = entrada as Record<string, unknown>
  const nombre = (typeof o.nombre === 'string' ? o.nombre : '').trim().replace(/\s+/g, ' ')
  if (!nombre) return { ok: false, mensaje: 'Pon un nombre a la cuenta' }
  if (nombre.length > MAX_NOMBRE_CUENTA) return { ok: false, mensaje: `El nombre admite ${MAX_NOMBRE_CUENTA} caracteres como máximo` }
  const repetida = otras.find((c) => c.id !== id && c.nombre.toLowerCase() === nombre.toLowerCase())
  if (repetida) return { ok: false, mensaje: `Ya hay una cuenta llamada «${repetida.nombre}»` }
  const token = (typeof o.token === 'string' ? o.token : '').trim()
  if (!token) return exigeToken ? { ok: false, mensaje: 'Pega el authtoken de la cuenta (dashboard.ngrok.com → Your Authtoken)' } : { ok: true, valor: { nombre } }
  if (!TOKEN.test(token)) return { ok: false, mensaje: 'Eso no parece un authtoken de ngrok: cópialo entero desde dashboard.ngrok.com → Your Authtoken' }
  return { ok: true, valor: { nombre, token } }
}

/** Ajuste de un servicio. `cuentas`: ids de las cuentas que existen. */
export function validarAjuste(entrada: unknown, cuentas: readonly string[]): Validacion<AjusteNgrok> {
  if (!entrada || typeof entrada !== 'object') return { ok: false, mensaje: 'Ajuste de ngrok no válido' }
  const o = entrada as Record<string, unknown>
  const cuentaId = typeof o.cuentaId === 'string' ? o.cuentaId : ''
  if (!cuentaId) return { ok: false, mensaje: 'Elige la cuenta de ngrok de este servicio' }
  if (!cuentas.includes(cuentaId)) return { ok: false, mensaje: 'Esa cuenta de ngrok ya no existe' }
  const dominio = normalizarDominio(typeof o.dominio === 'string' ? o.dominio : '')
  if (dominio && !DOMINIO.test(dominio)) return { ok: false, mensaje: 'El dominio no es válido (p. ej. mi-app.ngrok-free.app, sin https://)' }
  return { ok: true, valor: { cuentaId, exponer: o.exponer === true, ...(dominio ? { dominio } : {}) } }
}

/** Código `ERR_NGROK_123` de un error del SDK (lo trae en `errorCode` o al final del mensaje). */
export function codigoErrorNgrok(err: unknown): string | undefined {
  const e = err as { errorCode?: unknown; message?: unknown } | undefined
  if (typeof e?.errorCode === 'string' && /^ERR_NGROK_\d+$/.test(e.errorCode)) return e.errorCode
  const m = String(e?.message ?? err ?? '').match(/ERR_NGROK_\d+/)
  return m?.[0]
}

/** Mensaje en español para la persona; los códigos que no se conocen se dan tal cual con el enlace a su explicación. */
export function mensajeErrorNgrok(err: unknown, dominio?: string): string {
  const codigo = codigoErrorNgrok(err)
  switch (codigo) {
    case 'ERR_NGROK_105':
    case 'ERR_NGROK_107':
      return 'ngrok rechazó el authtoken de esta cuenta: cópialo de nuevo desde dashboard.ngrok.com → Your Authtoken'
    case 'ERR_NGROK_108':
      return 'Esta cuenta de ngrok ya tiene una sesión abierta en otro sitio (otro equipo o el programa ngrok) y su plan no admite más: ciérrala o usa otra cuenta'
    case 'ERR_NGROK_334':
      return `${dominio ? `El dominio ${dominio}` : 'El dominio de esta cuenta'} ya está en uso por otro túnel: ciérralo, pon otro dominio o usa otra cuenta`
    case 'ERR_NGROK_4018':
      return 'ngrok pide una cuenta verificada con authtoken: revisa la cuenta en dashboard.ngrok.com'
  }
  const texto = String((err as { message?: unknown })?.message ?? err ?? 'Error desconocido').replace(/\s*error_code: ERR_NGROK_\d+$/, '').trim()
  return codigo ? `${texto} (${codigo}: https://ngrok.com/docs/errors/${codigo.toLowerCase()})` : texto
}

// ---------- Operaciones (IPC) ----------

export type ResultadoNgrok<T> = { ok: true; valor: T } | { ok: false; mensaje: string }

export interface OperacionesNgrok {
  cuentas: { entrada: Record<string, never>; salida: CuentaNgrok[] }
  /** Crea (sin `id`) o edita (sin `token` se conserva el guardado). */
  guardarCuenta: { entrada: { id?: string; nombre: string; token?: string }; salida: ResultadoNgrok<CuentaNgrok[]> }
  /** Quita la cuenta de este equipo (cierra sus túneles); en la bóveda sigue para los demás equipos. */
  eliminarCuenta: { entrada: { id: string }; salida: CuentaNgrok[] }
  /** Abre y cierra una sesión con la cuenta para comprobar el token. */
  probarCuenta: { entrada: { id: string }; salida: ResultadoNgrok<true> }
  /** Ajustes de los servicios de un proyecto, por id de comando. */
  ajustes: { entrada: { proyectoId: string }; salida: Record<string, AjusteNgrok> }
  /** Guarda (o quita, con `ajuste: null`) el de un servicio y abre o cierra su túnel si el servicio está en marcha. */
  ajustar: { entrada: { proyectoId: string; comandoId: string; ajuste: AjusteNgrok | null }; salida: ResultadoNgrok<AjusteNgrok | null> }
  tuneles: { entrada: { proyectoId?: string }; salida: TunelNgrok[] }
  /** Abre (o reabre) a mano el túnel de un servicio en marcha que tiene cuenta. */
  abrir: { entrada: { proyectoId: string; comandoId: string }; salida: ResultadoNgrok<TunelNgrok> }
  cerrar: { entrada: { proyectoId: string; comandoId: string }; salida: TunelNgrok[] }
}
export type NombreOperacionNgrok = keyof OperacionesNgrok
