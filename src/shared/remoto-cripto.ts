/**
 * Cifrado de extremo a extremo del control remoto (celular ↔ escritorio). Mismo archivo en la app de escritorio
 * (`terminal-desk/src/shared/remoto-cripto.ts`) y en la móvil (`terminal-desk-mobile/src/features/remoto/cripto.ts`): si cambias
 * uno, cambia el otro. Solo usa @noble (JS puro y auditado), así da lo mismo en Node, Hermes y el navegador.
 *
 * - Identidad de cada dispositivo: un par X25519 estático. La pública viaja en base64url.
 * - Vinculación por QR: el escritorio muestra su clave pública, un id de vinculación y un secreto aleatorio. El celular manda su
 *   clave pública con una prueba `HMAC-SHA256(secreto, contexto)`. El servidor reenvía pero nunca ve el secreto: no puede
 *   colar su propia clave (MITM) ni vincular nada sin haber visto el QR.
 * - Clave de la pareja: HKDF-SHA256 del secreto X25519, con las dos públicas en `info`.
 * - Sobres: AES-256-GCM, IV aleatorio de 12 bytes y AAD `dirección|equipo|controlador` (un sobre no se puede reenviar en la otra
 *   dirección ni a otra pareja). Dentro va JSON con `id` y `ts`: el receptor descarta lo repetido o fuera de tiempo (repetición).
 */
import { gcm } from '@noble/ciphers/aes.js'
import { x25519 } from '@noble/curves/ed25519.js'
import { hkdf } from '@noble/hashes/hkdf.js'
import { hmac } from '@noble/hashes/hmac.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { randomBytes } from '@noble/hashes/utils.js'

export const VERSION_SOBRE = 'r1'
/** Margen de reloj aceptado entre los dos dispositivos. */
export const MARGEN_TIEMPO_MS = 5 * 60_000

const ALFABETO = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
const INVERSO: Record<string, number> = Object.fromEntries([...ALFABETO].map((c, i) => [c, i]))

export function aBase64url(b: Uint8Array): string {
  let s = ''
  let i = 0
  for (; i + 2 < b.length; i += 3) {
    const n = (b[i] << 16) | (b[i + 1] << 8) | b[i + 2]
    s += ALFABETO[(n >> 18) & 63] + ALFABETO[(n >> 12) & 63] + ALFABETO[(n >> 6) & 63] + ALFABETO[n & 63]
  }
  if (i < b.length) {
    const n = (b[i] << 16) | ((b[i + 1] ?? 0) << 8)
    s += ALFABETO[(n >> 18) & 63] + ALFABETO[(n >> 12) & 63]
    if (i + 1 < b.length) s += ALFABETO[(n >> 6) & 63]
  }
  return s
}

export function deBase64url(s: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(s) || s.length % 4 === 1) throw new Error('base64url no válido')
  const out = new Uint8Array(Math.floor((s.length * 3) / 4))
  let o = 0
  for (let i = 0; i < s.length; i += 4) {
    const n = (INVERSO[s[i]] << 18) | (INVERSO[s[i + 1]] << 12) | ((INVERSO[s[i + 2]] ?? 0) << 6) | (INVERSO[s[i + 3]] ?? 0)
    out[o++] = (n >> 16) & 255
    if (i + 2 < s.length) out[o++] = (n >> 8) & 255
    if (i + 3 < s.length) out[o++] = n & 255
  }
  return out
}

// Hermes (React Native) puede no traer TextEncoder/TextDecoder: con ellos se usan, sin ellos se codifica a mano.
const utf8 = (s: string): Uint8Array => {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s)
  const bin = unescape(encodeURIComponent(s))
  return Uint8Array.from(bin, (c) => c.charCodeAt(0))
}
const deUtf8 = (b: Uint8Array): string => {
  if (typeof TextDecoder !== 'undefined') return new TextDecoder().decode(b)
  let bin = ''
  for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return decodeURIComponent(escape(bin))
}

export interface Identidad {
  secreta: string
  publica: string
}

export function nuevaIdentidad(): Identidad {
  const secreta = x25519.utils.randomSecretKey()
  return { secreta: aBase64url(secreta), publica: aBase64url(x25519.getPublicKey(secreta)) }
}

export function publicaDe(secreta: string): string {
  return aBase64url(x25519.getPublicKey(deBase64url(secreta)))
}

export const azar = (n: number): string => aBase64url(randomBytes(n))

/** Clave AES de la pareja. Los dos lados llegan a la misma con su secreta y la pública del otro. */
export function claveDePareja(miSecreta: string, suPublica: string, publicaEquipo: string, publicaControlador: string): Uint8Array {
  const compartido = x25519.getSharedSecret(deBase64url(miSecreta), deBase64url(suPublica))
  return hkdf(sha256, compartido, utf8('odesk-remoto-v1'), utf8(`par|${publicaEquipo}|${publicaControlador}`), 32)
}

export type Direccion = 'c2e' | 'e2c'

const aad = (direccion: Direccion, equipoId: string, controladorId: string): Uint8Array => utf8(`${direccion}|${equipoId}|${controladorId}`)

export function cifrarSobre(clave: Uint8Array, direccion: Direccion, equipoId: string, controladorId: string, datos: unknown): string {
  const iv = randomBytes(12)
  const cifrado = gcm(clave, iv, aad(direccion, equipoId, controladorId)).encrypt(utf8(JSON.stringify(datos)))
  return `${VERSION_SOBRE}.${aBase64url(iv)}.${aBase64url(cifrado)}`
}

/** Abre un sobre. Lanza si la clave, la dirección o la pareja no coinciden, o si alguien lo alteró. */
export function abrirSobre<T = unknown>(clave: Uint8Array, direccion: Direccion, equipoId: string, controladorId: string, sobre: string): T {
  const [v, iv, cifrado] = sobre.split('.')
  if (v !== VERSION_SOBRE || !iv || !cifrado) throw new Error('sobre no válido')
  const claro = gcm(clave, deBase64url(iv), aad(direccion, equipoId, controladorId)).decrypt(deBase64url(cifrado))
  return JSON.parse(deUtf8(claro)) as T
}

/** Prueba de que el celular vio el QR (conoce el secreto) y de que la clave pública que manda es la suya. */
export function pruebaVinculacion(secreto: string, vinculacionId: string, controladorId: string, publicaControlador: string): string {
  return aBase64url(hmac(sha256, deBase64url(secreto), utf8(`vincular|${vinculacionId}|${controladorId}|${publicaControlador}`)))
}

/** Comparación en tiempo constante (las pruebas no se comparan con `===`). */
export function igualesSeguro(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return d === 0
}

/** Lo que muestra el QR del escritorio. */
export interface DatosQr {
  servidor: string
  equipoId: string
  nombre: string
  clavePublica: string
  vinculacionId: string
  secreto: string
}

export function codificarQr(d: DatosQr): string {
  const p = new URLSearchParams({ v: '1', s: d.servidor, e: d.equipoId, n: d.nombre, k: d.clavePublica, i: d.vinculacionId, x: d.secreto })
  return `odesk://vincular?${p.toString()}`
}

export function leerQr(texto: string): DatosQr | undefined {
  const t = texto.trim()
  const i = t.indexOf('?')
  if (!/^odesk:\/\/vincular\?/.test(t) || i < 0) return undefined
  const p = new URLSearchParams(t.slice(i + 1))
  const d = { servidor: p.get('s') ?? '', equipoId: p.get('e') ?? '', nombre: p.get('n') ?? '', clavePublica: p.get('k') ?? '', vinculacionId: p.get('i') ?? '', secreto: p.get('x') ?? '' }
  if (p.get('v') !== '1' || !/^https?:\/\//.test(d.servidor) || !/^[A-Za-z0-9._-]{8,64}$/.test(d.equipoId)) return undefined
  if (!/^[A-Za-z0-9_-]{43}$/.test(d.clavePublica) || !/^[A-Za-z0-9_-]{8,64}$/.test(d.vinculacionId) || !/^[A-Za-z0-9_-]{43}$/.test(d.secreto)) return undefined
  return { ...d, nombre: d.nombre.slice(0, 120) || 'Equipo' }
}

/**
 * Filtro de repeticiones: recuerda los ids vistos durante el margen de tiempo. Un sobre con `ts` fuera del margen o con un id ya
 * visto se descarta (aunque esté bien cifrado: alguien pudo grabarlo y reenviarlo).
 */
export class FiltroRepeticion {
  private readonly vistos = new Map<string, number>()
  private readonly ahora: () => number
  constructor(ahora: () => number = Date.now) {
    this.ahora = ahora
  }

  aceptar(id: unknown, ts: unknown): boolean {
    if (typeof id !== 'string' || id.length > 64 || typeof ts !== 'number') return false
    const t = this.ahora()
    if (Math.abs(t - ts) > MARGEN_TIEMPO_MS) return false
    if (this.vistos.has(id)) return false
    this.vistos.set(id, ts)
    if (this.vistos.size > 5000) for (const [k, v] of this.vistos) if (Math.abs(t - v) > MARGEN_TIEMPO_MS) this.vistos.delete(k)
    return true
  }
}
