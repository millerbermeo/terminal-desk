import { writeFile } from 'node:fs/promises'
import { setTimeout as esperar } from 'node:timers/promises'
import { VOCES, type ConfigVoz, type EstadoVoz } from '@shared/videos'
import { prepararTextoVoz } from '@shared/videos-voz-texto'
import { KokoroNoListo, type KokoroGestionado } from './kokoro-local'
import type { MotorVoz } from './proveedor'

/**
 * Voz con Kokoro-82M a través de Kokoro-FastAPI (Apache-2.0), un servicio propio con API compatible con la de OpenAI:
 * `POST {KOKORO_URL}/v1/audio/speech` con `{model:"kokoro", input, voice, response_format:"wav", speed, stream:false, lang_code}`
 * devuelve un WAV mono a 24 kHz (lo pasa a 48 kHz `ServicioVoz`). Se piden los bytes enteros (`stream:false`), no por trozos.
 *
 * - Dirección: sin `KOKORO_URL`, la voz que instala y arranca Odesk en este equipo (`kokoro-local.ts`, sin Docker; en las pruebas
 *   sin ella, `http://127.0.0.1:8880`). Con `KOKORO_URL`, ese servicio (Docker, otra máquina). Por http solo a este equipo: a otra
 *   máquina hace falta https, porque el texto y la clave irían sin cifrar (`ODESK_PERMITIR_HTTP=1` solo para pruebas).
 * - Clave: si el servicio tiene `API_KEYS`, `KOKORO_API_KEY` se manda como `Authorization: Bearer` (la de Odesk la pone él).
 * - Fallos de red, tiempo agotado, 5xx y 429 se reintentan (`INTENTOS`, con pausas crecientes); lo demás (voz desconocida, clave,
 *   dirección equivocada) falla al momento con un mensaje claro. Nunca cae a otra voz en silencio.
 */
export const KOKORO_URL_POR_DEFECTO = 'http://127.0.0.1:8880'
export const INTENTOS_KOKORO = 3
const PAUSAS_MS = [1000, 3000]
/** Tope de una consulta del estado (Ajustes, «Escuchar»): que un servidor caído no deje la pantalla esperando. */
const TOPE_ESTADO_MS = 2500

export interface ConfigKokoro {
  url: string
  clave?: string
  /** La dirección no sirve (mal escrita, http a otra máquina…): por qué. */
  error?: string
  /** Está en otra máquina: el texto sale de este equipo. */
  externo: boolean
  /** Sin `KOKORO_URL`: la voz es la que instala Odesk en este equipo (si hay gestor; si no, la dirección por defecto). */
  propia?: boolean
}

const esLocal = (host: string): boolean => host === 'localhost' || host === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(host)

/** Lee `KOKORO_URL` y `KOKORO_API_KEY` (cada vez: las pruebas los cambian; en la app no cambian sin reiniciar). */
export function configKokoro(env: NodeJS.ProcessEnv = process.env): ConfigKokoro {
  const propia = !env.KOKORO_URL?.trim()
  const crudo = env.KOKORO_URL?.trim() || KOKORO_URL_POR_DEFECTO
  const clave = env.KOKORO_API_KEY?.trim() || undefined
  let u: URL
  try {
    u = new URL(crudo)
  } catch {
    return { url: crudo, externo: false, error: `KOKORO_URL no es una dirección válida («${crudo.slice(0, 120)}»). Ejemplo: ${KOKORO_URL_POR_DEFECTO}` }
  }
  const url = `${u.origin}${u.pathname.replace(/\/+$/, '')}`
  const base = { url, externo: !esLocal(u.hostname), ...(clave ? { clave } : {}), ...(propia ? { propia } : {}) }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ...base, error: `KOKORO_URL tiene que empezar por http:// o https:// («${url}»).` }
  if (u.username || u.password) return { ...base, url: `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}`, error: 'KOKORO_URL no puede llevar usuario ni contraseña: pon la clave en KOKORO_API_KEY.' }
  if (u.protocol === 'http:' && base.externo && env.ODESK_PERMITIR_HTTP !== '1')
    return { ...base, error: `KOKORO_URL usa http hacia otra máquina (${u.hostname}): la narración y la clave irían sin cifrar. Usa https (un proxy con TLS delante del servicio) o el servicio en este equipo (${KOKORO_URL_POR_DEFECTO}).` }
  return base
}

/** Error que ya no merece reintento (el servicio contestó que no). */
class Definitivo extends Error {}

/** El `message` que da Kokoro-FastAPI en sus errores (`{detail:{error,message,type}}`) o, si no, el texto recortado. */
function detalleError(cuerpo: string): string {
  try {
    const j = JSON.parse(cuerpo) as { detail?: unknown; message?: unknown }
    const d = j.detail
    if (d && typeof d === 'object' && typeof (d as { message?: unknown }).message === 'string') return (d as { message: string }).message
    if (typeof d === 'string') return d
    if (Array.isArray(d)) return d.map((x: { msg?: string }) => x?.msg ?? '').filter(Boolean).join('; ')
    if (typeof j.message === 'string') return j.message
  } catch {
    /* no era JSON */
  }
  return cuerpo.replace(/\s+/g, ' ').trim().slice(0, 300)
}

/** Fallo de red en palabras (fetch de Node da «fetch failed» con el código de verdad en `cause`). */
function motivoRed(e: unknown, topeMs: number): string {
  const err = e as { name?: string; message?: string; cause?: { code?: string; message?: string } }
  if (err.name === 'TimeoutError') return `tardó más de ${Math.round(topeMs / 1000)} s en responder`
  const codigo = err.cause?.code ?? ''
  const motivos: Record<string, string> = {
    ECONNREFUSED: 'no hay nada escuchando en esa dirección (¿el servicio está apagado?)',
    ENOTFOUND: 'no se encuentra ese servidor (revisa KOKORO_URL)',
    EAI_AGAIN: 'no se pudo resolver el nombre del servidor (¿sin red?)',
    ECONNRESET: 'el servicio cortó la conexión',
    EHOSTUNREACH: 'no se llega a esa máquina',
    ETIMEDOUT: 'la conexión tardó demasiado',
    UND_ERR_SOCKET: 'el servicio cortó la conexión'
  }
  return motivos[codigo] ?? err.cause?.message ?? err.message ?? String(e)
}

/** Tiempo máximo de una petición: 30 s más 60 ms por carácter (2000 caracteres ≈ 2,5 min en CPU), con un tope de 5 min. */
export const topeKokoroMs = (caracteres: number): number => Math.min(300_000, 30_000 + 60 * caracteres)

export interface OpcionesKokoro {
  config?: () => ConfigKokoro
  /** La voz instalada por Odesk en este equipo: se usa cuando no hay `KOKORO_URL`. */
  local?: KokoroGestionado
  /** Pausas entre intentos (las pruebas las ponen a 0). */
  pausasMs?: readonly number[]
}

export class VozKokoro implements MotorVoz {
  readonly proveedor = 'kokoro' as const
  private readonly config: () => ConfigKokoro
  private readonly pausas: readonly number[]
  private readonly local?: KokoroGestionado

  constructor(o: OpcionesKokoro = {}) {
    this.config = o.config ?? (() => configKokoro())
    this.pausas = o.pausasMs ?? PAUSAS_MS
    if (o.local) this.local = o.local
  }

  /** El gestor de la voz de este equipo, si es la que toca (sin `KOKORO_URL`). */
  private propia(c: ConfigKokoro): KokoroGestionado | undefined {
    return c.propia ? this.local : undefined
  }

  /** En otra máquina el texto sale de este equipo: `ServicioVoz` pide antes la aceptación (`envioExternoAceptado`). */
  get externo(): boolean {
    return this.config().externo
  }

  private cabeceras(c: ConfigKokoro, json: boolean): Record<string, string> {
    return { ...(json ? { 'Content-Type': 'application/json' } : {}), Accept: json ? 'audio/wav' : 'application/json', 'User-Agent': 'OdeskCode-Videos', ...(c.clave ? { Authorization: `Bearer ${c.clave}` } : {}) }
  }

  async disponible(voz: string): Promise<{ ok: true } | { ok: false; motivo: string }> {
    const c = this.config()
    if (c.error) return { ok: false, motivo: c.error }
    if (!VOCES.some((v) => v.proveedor === 'kokoro' && v.id === voz)) return { ok: false, motivo: `Voz de Kokoro no permitida: ${voz}.` }
    const sin = this.propia(c)?.motivoSinSoporte()
    return sin ? { ok: false, motivo: sin } : { ok: true }
  }

  /** Consulta corta (`GET /v1/audio/voices`) para Ajustes: si responde y si tiene todas las voces de `VOCES`. */
  async estado(): Promise<EstadoVoz['kokoro']> {
    const c = this.config()
    const local = this.propia(c)
    if (local) {
      // La de este equipo: no se arranca solo para consultar; si ya está en marcha, se le pregunta como a cualquier servicio.
      const l = await local.estado()
      const vivo = l.fase === 'en-marcha' ? local.enMarcha() : undefined
      if (!vivo) return { url: l.url ?? 'en este equipo (la instala Odesk)', externo: false, clave: false, responde: false, local: l, ...(l.motivo ? { motivo: l.motivo } : {}) }
      return { ...(await this.consultar({ ...vivo, externo: false })), clave: false, local: l }
    }
    return this.consultar(c)
  }

  private async consultar(c: ConfigKokoro): Promise<EstadoVoz['kokoro']> {
    const base = { url: c.url, externo: c.externo, clave: !!c.clave }
    if (c.error) return { ...base, responde: false, motivo: c.error }
    try {
      const r = await fetch(`${c.url}/v1/audio/voices`, { headers: this.cabeceras(c, false), signal: AbortSignal.timeout(TOPE_ESTADO_MS) })
      if (r.status === 401 || r.status === 403) return { ...base, responde: false, motivo: 'El servicio pide una clave válida: define KOKORO_API_KEY con una de las de su API_KEYS.' }
      if (!r.ok) return { ...base, responde: false, motivo: `El servicio respondió HTTP ${r.status}: ${detalleError(await r.text())}` }
      const j = (await r.json().catch(() => ({}))) as { voices?: unknown[] }
      const ids = new Set((Array.isArray(j.voices) ? j.voices : []).map((v) => (typeof v === 'string' ? v : (v as { id?: string; name?: string })?.id ?? (v as { name?: string })?.name)))
      const faltan = VOCES.filter((v) => v.proveedor === 'kokoro' && !ids.has(v.id)).map((v) => v.id)
      return faltan.length ? { ...base, responde: true, motivo: `Al servicio le faltan las voces: ${faltan.join(', ')}.` } : { ...base, responde: true }
    } catch (e) {
      return { ...base, responde: false, motivo: `No responde: ${motivoRed(e, TOPE_ESTADO_MS)}.` }
    }
  }

  async sintetizar(texto: string, voz: ConfigVoz, salidaWav: string, signal?: AbortSignal): Promise<void> {
    const c0 = this.config()
    if (c0.error) throw new Error(c0.error)
    const local = this.propia(c0)
    // El idioma lo da la primera letra del id (`e` = español), como hace el propio servicio; se manda explícito por si acaso.
    const idioma = voz.voz.charAt(0)
    const input = prepararTextoVoz(texto, idioma)
    if (!input) throw new Error('No hay texto que decir.')
    const cuerpo = JSON.stringify({ model: 'kokoro', input, voice: voz.voz, response_format: 'wav', speed: Math.min(2, Math.max(0.5, voz.velocidad)), stream: false, lang_code: idioma })
    const tope = topeKokoroMs(input.length)
    let ultimo = ''
    for (let intento = 1; intento <= INTENTOS_KOKORO; intento++) {
      signal?.throwIfAborted()
      // La de este equipo se (re)arranca en cada intento: si el servidor se cayó, el siguiente lo levanta de nuevo.
      let c = c0
      try {
        if (local) c = { ...c0, ...(await local.asegurar(signal)) }
      } catch (e) {
        if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new Error('Cancelado.')
        if (e instanceof KokoroNoListo) throw e
        ultimo = (e as Error).message
        await this.pausa(intento, signal)
        continue
      }
      try {
        const r = await fetch(`${c.url}/v1/audio/speech`, {
          method: 'POST',
          headers: this.cabeceras(c, true),
          body: cuerpo,
          signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(tope)]) : AbortSignal.timeout(tope)
        })
        if (!r.ok) {
          const detalle = detalleError(await r.text().catch(() => ''))
          if (r.status === 401 || r.status === 403) throw new Definitivo('el servicio pide una clave válida: define KOKORO_API_KEY con una de las de su API_KEYS')
          if (r.status === 404) throw new Definitivo(`en ${c.url} no está la API de Kokoro (HTTP 404): revisa KOKORO_URL`)
          if (r.status === 413) throw new Definitivo('la narración es demasiado larga para el servicio (HTTP 413): pártela en varios tramos')
          if (r.status !== 429 && r.status < 500) throw new Definitivo(`rechazó la petición (HTTP ${r.status}): ${detalle}`)
          throw new Error(`HTTP ${r.status}${detalle ? `: ${detalle}` : ''}`)
        }
        const b = Buffer.from(await r.arrayBuffer())
        if (b.length < 44 || b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE')
          throw new Definitivo(`no devolvió un audio WAV (${r.headers.get('content-type') ?? 'sin tipo'}, ${b.length} bytes): ¿KOKORO_URL apunta a otro servicio?`)
        if (b.length < 100) throw new Definitivo('devolvió un audio vacío')
        await writeFile(salidaWav, b)
        return
      } catch (e) {
        if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new Error('Cancelado.')
        if (e instanceof Definitivo) throw new Error(local ? `La voz Kokoro de este equipo ${e.message}.` : `El servicio de voz Kokoro (${c.url}) ${e.message}.`, { cause: e })
        ultimo = e instanceof Error && e.message.startsWith('HTTP ') ? `respondió ${e.message}` : motivoRed(e, tope)
      } finally {
        local?.soltar()
      }
      await this.pausa(intento, signal)
    }
    if (local)
      throw new Error(
        `No se pudo generar la voz: la voz Kokoro de este equipo falló ${INTENTOS_KOKORO} veces seguidas (${ultimo}). ` +
          `Mira su estado en Videos → Ajustes → Voz y vuelve a generar. El video no se generó sin voz.`
      )
    throw new Error(
      `No se pudo generar la voz: el servicio Kokoro (${c0.url}) falló ${INTENTOS_KOKORO} veces seguidas (${ultimo}). ` +
        `Comprueba que está en marcha (docker ps; Videos → Ajustes → Voz) y vuelve a generar. El video no se generó sin voz.`
    )
  }

  private async pausa(intento: number, signal?: AbortSignal): Promise<void> {
    const pausa = this.pausas[intento - 1] ?? this.pausas.at(-1) ?? 0
    if (intento < INTENTOS_KOKORO && pausa > 0) await esperar(pausa, undefined, signal ? { signal } : {}).catch(() => undefined)
  }
}
