import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, extname, join, relative, resolve, isAbsolute } from 'node:path'
import { servidorSeguro } from '@shared/sesion'
import { RUTA_CONTROL_WEB } from '@shared/remoto'
import { PARTICION_CONTROL_PC, type DatosControlPc, type EstadoControlPc } from '@shared/control-pc'
import type { Cifrador } from '../github/token'

/**
 * Parte sin Electron de «Controlar otro PC» (la ventana y los permisos, en `control-pc-vista.ts`).
 *
 * La app de control es la del celular compilada para web (`control-web/`, va con la instalación). Se sirve en `<servidor>/control` pero
 * **desde el disco**: así el origen es el del API (sin CORS, como en el navegador) y, a la vez, el servidor no puede cambiar el código
 * que tiene la clave privada ni hace falta que tenga publicada esa versión.
 */

/** La misma CSP con la que el API sirve `/control` (`terminal-desk-api/src/control-web.ts`). */
export const CSP_CONTROL = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' blob: data:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'"
].join('; ')

const TIPOS: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav'
}

/** Id de equipo (el mismo formato que exige el API): va en la ruta de la página de control. */
const ID_EQUIPO = /^[A-Za-z0-9._-]{8,64}$/

/** Tope de lo que guarda la app de control (identidad + PCs vinculados). */
const MAX_VINCULOS = 256 * 1024

/** Carpeta con la app de control: junto al programa instalado o en el repositorio. */
export function carpetaControlPc(o: { empaquetada: boolean; recursos: string; rutaApp: string }): string {
  return o.empaquetada ? join(o.recursos, 'control-web') : join(o.rutaApp, 'control-web')
}

export const esRutaControl = (ruta: string): boolean => ruta === RUTA_CONTROL_WEB || ruta.startsWith(`${RUTA_CONTROL_WEB}/`)

/** Origen de una dirección http(s); `undefined` si no lo es. */
export function origenDe(url: string): string | undefined {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.origin : undefined
  } catch {
    return undefined
  }
}

/** ¿Es `url` una página de la app de control de ese servidor? (a dónde puede navegar el `<webview>`). */
export function esPaginaDeControl(url: string, servidor: string): boolean {
  const origen = origenDe(url)
  return !!origen && origen === origenDe(servidor) && esRutaControl(new URL(url).pathname)
}

/** ¿Puede la interfaz montar este `<webview>`? Solo la app de control, en su partición. */
export function webviewPermitido(params: { src?: string; partition?: string }, servidor: string): boolean {
  return params.partition === PARTICION_CONTROL_PC && typeof params.src === 'string' && esPaginaDeControl(params.src, servidor)
}

/** Archivo de la app de control para una ruta `/control/…`. Las rutas del enrutador devuelven `index.html`; un recurso que falta, 404. */
export async function servirArchivoControl(carpeta: string, ruta: string): Promise<{ estado: number; cabeceras: Record<string, string>; cuerpo?: Uint8Array<ArrayBuffer> }> {
  const base = { 'Content-Security-Policy': CSP_CONTROL, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-cache' }
  const no = { estado: 404, cabeceras: base }
  let pedido: string
  try {
    pedido = decodeURIComponent(ruta.slice(RUTA_CONTROL_WEB.length)).replace(/^\/+/, '')
  } catch {
    return no
  }
  const recurso = /\.[a-z0-9]{1,8}$/i.test(pedido)
  const archivo = resolve(carpeta, recurso ? pedido : 'index.html')
  const dentro = relative(resolve(carpeta), archivo)
  if (pedido.includes('\0') || dentro.startsWith('..') || isAbsolute(dentro)) return no
  try {
    const datos = await readFile(archivo)
    return { estado: 200, cabeceras: { ...base, 'Content-Type': TIPOS[extname(archivo).toLowerCase()] ?? 'application/octet-stream' }, cuerpo: new Uint8Array(datos) }
  } catch {
    return no
  }
}

export interface DepsControlPc {
  /** `control-pc.json`: identidad y PCs vinculados, cifrados con el llavero. Es personal de la cuenta (se aparta al cambiar de cuenta). */
  archivo: string
  cifrador: Cifrador
  carpeta: string
  servidor: { url(): string; token(): Promise<string | undefined>; estado(): Promise<{ activa: boolean; email?: string; usuarioId?: string }> }
  equipo: () => Promise<{ id: string; nombre: string }>
  plataforma: string
  version: string
}

/** Datos de «Controlar otro PC»: si se puede mostrar, qué recibe la app de control al arrancar y dónde guarda su vinculación. */
export class ServicioControlPc {
  private vinculos: string | null | undefined
  private escrituras: Promise<void> = Promise.resolve()

  constructor(private readonly d: DepsControlPc) {}

  get servidor(): string {
    return this.d.servidor.url()
  }

  get carpeta(): string {
    return this.d.carpeta
  }

  /** `equipoId`: la ventana que pregunta está dedicada a ese PC y abre directamente su página. */
  async estado(equipoId?: string): Promise<EstadoControlPc> {
    const servidor = this.servidor
    const origen = origenDe(servidor)
    if (!origen) return { ok: false, mensaje: 'La dirección del servidor no es válida.' }
    if (!servidorSeguro(servidor) && process.env.ODESK_PERMITIR_HTTP !== '1') return { ok: false, mensaje: `El servidor ${servidor} no usa https: no se envía tu sesión sin cifrar.` }
    if (!existsSync(join(this.d.carpeta, 'index.html'))) return { ok: false, mensaje: 'A esta instalación le falta la pantalla de control (carpeta «control-web»). Reinstala Odesk Code.' }
    if (!(await this.d.servidor.token())) return { ok: false, mensaje: 'Inicia sesión en Odesk para controlar otro PC.' }
    const persistente = this.d.cifrador.disponible()
    if (!equipoId) return { ok: true, url: `${origen}${RUTA_CONTROL_WEB}/`, persistente }
    return { ok: true, url: `${origen}${RUTA_CONTROL_WEB}/equipo/${equipoId}`, persistente, equipo: { id: equipoId, nombre: this.vinculado(equipoId)?.nombre ?? 'Otro PC' } }
  }

  /** Lo que recibe la app de control. El token solo sale hacia ese `<webview>` (código de la instalación, CSP cerrada), nunca a la interfaz. */
  async inicial(ventanas: { propia?: string; abiertas: () => string[] } = { abiertas: () => [] }): Promise<DatosControlPc> {
    if (!(await this.estado()).ok) throw new Error('No disponible')
    const [token, sesion, equipo] = await Promise.all([this.d.servidor.token(), this.d.servidor.estado(), this.d.equipo()])
    return {
      servidor: this.servidor,
      sesion: token && sesion.activa ? { token, user: { id: sesion.usuarioId ?? '', email: sesion.email ?? '' } } : null,
      equipo: { id: equipo.id, nombre: equipo.nombre, plataforma: this.d.plataforma, version: this.d.version },
      vinculos: this.leerVinculos(),
      ventana: ventanas.propia ? { equipoId: ventanas.propia } : null,
      ventanas: ventanas.abiertas()
    }
  }

  /** Ese PC, si este equipo lo tiene vinculado (los únicos que pueden tener ventana propia). */
  vinculado(equipoId: unknown): { nombre: string } | undefined {
    if (typeof equipoId !== 'string' || !ID_EQUIPO.test(equipoId)) return undefined
    const guardado = JSON.parse(this.leerVinculos() ?? 'null') as { state?: { equipos?: Record<string, { nombre?: unknown }> } } | null
    const equipos = guardado?.state?.equipos
    if (!equipos || !Object.hasOwn(equipos, equipoId)) return undefined
    const nombre = equipos[equipoId]?.nombre
    return { nombre: typeof nombre === 'string' && nombre.trim() ? nombre.trim().slice(0, 120) : 'Otro PC' }
  }

  private leerVinculos(): string | null {
    if (this.vinculos !== undefined) return this.vinculos
    this.vinculos = null
    if (this.d.cifrador.disponible() && existsSync(this.d.archivo)) {
      try {
        const t = this.d.cifrador.descifrar(readFileSync(this.d.archivo, 'utf8'))
        JSON.parse(t)
        this.vinculos = t
      } catch {
        // archivo dañado o de otro llavero: se empieza de cero (habrá que volver a vincular los PCs)
      }
    }
    return this.vinculos
  }

  /** Devuelve si cambió algo (las demás ventanas tienen que enterarse). */
  async guardarVinculos(valor: unknown): Promise<boolean> {
    if (valor !== null && (typeof valor !== 'string' || valor.length > MAX_VINCULOS)) throw new Error('Datos no válidos')
    if (typeof valor === 'string') JSON.parse(valor)
    if (valor === this.leerVinculos()) return false
    this.vinculos = valor
    if (!this.d.cifrador.disponible()) return true // sin llavero seguro, solo en memoria: la clave privada no se deja en claro en el disco
    // En cola y con renombrado: un corte a mitad de la escritura dejaría el archivo a medias y se perderían los PCs vinculados.
    const turno = this.escrituras.then(async () => {
      if (valor === null) return void (await rm(this.d.archivo, { force: true }))
      await mkdir(dirname(this.d.archivo), { recursive: true })
      const tmp = `${this.d.archivo}.${process.pid}.tmp`
      await writeFile(tmp, this.d.cifrador.cifrar(valor), { mode: 0o600 })
      await rename(tmp, this.d.archivo)
    })
    this.escrituras = turno.catch(() => undefined)
    await turno
    return true
  }
}
