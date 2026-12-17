import type { ChildProcess } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import { chmod, mkdir, open, readdir, readFile, rename, rm, stat, statfs, unlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { delimiter, join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as FlujoWeb } from 'node:stream/web'
import { setTimeout as esperar } from 'node:timers/promises'
import type { EstadoKokoroLocal } from '@shared/videos'
import { identidad, sigueVivo, type ProcesoRegistrado } from '../../compilaciones/procesos'
import { lanzar } from '../../plataforma'

/**
 * La voz Kokoro instalada por Odesk en este equipo, sin Docker y sin que la persona haga nada (se usa cuando no hay `KOKORO_URL`).
 *
 * Instalación (una vez por versión de esta receta, en `<caché de Videos>/modelos/kokoro/<VERSION_KOKORO_LOCAL>/`, fuera de
 * `~/.odesk-agent` y fuera de la caché LRU que vacía «Vaciar caché»):
 * 1. `uv` (Astral, MIT/Apache-2.0) fijado a una versión, comprobado con su SHA-256;
 * 2. el código de Kokoro-FastAPI (Apache-2.0) de una etiqueta fija, comprobado con su SHA-256;
 * 3. `uv sync --frozen`: Python 3.12 propio (python-build-standalone) y las dependencias exactas del `uv.lock` del proyecto, cada
 *    paquete comprobado con el hash del lock; torch en su versión para CPU. Sin `pyopenjtalk` (solo japonés y obligaría a compilar);
 * 4. el modelo Kokoro-82M (Apache-2.0) de una revisión fija de Hugging Face (o la copia de GitHub), comprobado con su SHA-256.
 * Cada paso se puede retomar: cerrar Odesk a mitad sigue donde quedó en el siguiente arranque. `listo.json` se escribe lo último.
 * Una sola instalación a la vez entre varios Odesk abiertos (`instalando.json` con su dueño). Al cambiar la receta (actualizar
 * Odesk) se instala la nueva y se borra la anterior en cuanto nadie la usa.
 *
 * Servidor: se arranca al narrar (no al abrir Odesk), escucha solo en 127.0.0.1 en un puerto libre con una clave aleatoria de esta
 * ejecución (`API_KEYS`), y se apaga tras `INACTIVIDAD_MS` sin uso y al cerrar Odesk. Si Odesk muere de golpe, el propio servidor
 * se cierra al ver cerrada su entrada estándar (`GUION_SERVIDOR`): no quedan procesos huérfanos ocupando memoria.
 */
export const KOKORO_FASTAPI = '0.10.0'
export const UV_VERSION = '0.13.17'
/** Cambiarla (otra versión, otro paso de la receta) reinstala en una carpeta nueva y borra la anterior. */
export const VERSION_KOKORO_LOCAL = `fastapi-${KOKORO_FASTAPI}-uv-${UV_VERSION}-r1`
/** Lo que ocupa más o menos ya instalada (para avisar antes) y lo libre que hace falta para instalar (descargas + caché de uv). */
export const BYTES_INSTALADA = 2.2e9
const LIBRE_NECESARIO = 5e9
/** Lo que escribe `uv sync` (Python + paquetes descomprimidos en su caché): solo para la barra de progreso. */
const BYTES_DEPENDENCIAS = 2.0e9
export const INACTIVIDAD_KOKORO_MS = 10 * 60_000
/** Cargar torch y el modelo tarda ~15 s en un equipo normal; en uno lento o con el disco ocupado, bastante más. */
const ESPERA_ARRANQUE_MS = 180_000

const WINDOWS = process.platform === 'win32'

const UV: Record<string, { archivo: string; sha256: string }> = {
  'linux-x64': { archivo: 'uv-x86_64-unknown-linux-gnu.tar.gz', sha256: 'aed32e5d7f83da8d91dc5cd266791282eb2c4d0393ae825d26786d1cf72ac55c' },
  'linux-arm64': { archivo: 'uv-aarch64-unknown-linux-gnu.tar.gz', sha256: '2eefc2d3869caf3d37b709ac7c06b5edf41fedae286a0c0d98f62ee20f8980b4' },
  'darwin-arm64': { archivo: 'uv-aarch64-apple-darwin.tar.gz', sha256: '12d7e5283a4107716389940d8b7b9eff3e5e8152edf3cf51b26d3a7b6736b4ab' },
  'win32-x64': { archivo: 'uv-x86_64-pc-windows-msvc.zip', sha256: '36f0b1614657755db8782842a627bc56f293a6275cfc5d14fa2d62b215646a55' }
}
/** Sistemas sin paquetes de torch 2.8 para su procesador: Mac con Intel y Windows en ARM. */
const SIN_SOPORTE: Record<string, string> = {
  'darwin-x64': 'en un Mac con procesador Intel no hay paquetes de torch para Kokoro',
  'win32-arm64': 'en Windows sobre ARM no están todos los paquetes que necesita Kokoro'
}
const FUENTE = {
  url: `https://codeload.github.com/remsky/Kokoro-FastAPI/tar.gz/refs/tags/v${KOKORO_FASTAPI}`,
  sha256: 'e1e6cd02f56be8571d06df1bc1c1ac761641497bfeb98572c56fd9d5a61fb6a7',
  carpeta: `Kokoro-FastAPI-${KOKORO_FASTAPI}`
}
/** Las mismas direcciones y huellas que `docker/scripts/download_model.py` de esa versión de Kokoro-FastAPI. */
const MODELO = {
  bases: ['https://huggingface.co/hexgrad/Kokoro-82M/resolve/41e5892b9d8b43e56fc560f892312a328a410973', 'https://github.com/remsky/Kokoro-FastAPI/releases/download/v0.1.4'],
  archivos: [
    { nombre: 'kokoro-v1_0.pth', sha256: '496dba118d1a58f5f3db2efc88dbdc216e0483fc89fe6e47ee1f2c53f18ad1e4', bytes: 327_212_226 },
    { nombre: 'config.json', sha256: '5abb01e2403b072bf03d04fde160443e209d7a0dad49a423be15196b9b43c17f', bytes: 2_351 }
  ]
}

/**
 * Arranca uvicorn con la app de Kokoro-FastAPI y se cierra solo cuando se cierra su entrada estándar (Odesk terminó, aunque sea
 * de golpe): funciona igual en Linux, macOS y Windows, sin depender de señales.
 */
const GUION_SERVIDOR = [
  'import os, sys, threading',
  'def _vigilar():',
  '    try:',
  '        while sys.stdin.buffer.read(1024):',
  '            pass',
  '    except Exception:',
  '        pass',
  '    os._exit(0)',
  'threading.Thread(target=_vigilar, daemon=True).start()',
  'import uvicorn',
  'uvicorn.run("api.src.main:app", host="127.0.0.1", port=int(sys.argv[1]), log_level="warning", access_log=False)'
].join('\n')

export const plataformaActual = (): string => `${process.platform}-${process.arch}`

/** Por qué no se puede instalar aquí, o nada si se puede. */
export function motivoSinSoporte(plataforma: string): string | undefined {
  if (UV[plataforma]) return undefined
  const m = SIN_SOPORTE[plataforma] ?? `no hay paquetes de Kokoro para este sistema (${plataforma})`
  return `No se puede instalar la voz Kokoro en este equipo: ${m}. Usa un servicio Kokoro en otra máquina (KOKORO_URL) o elige una voz de Azure o piper.`
}

/** Error que no se arregla reintentando la petición: la voz aún no está (instalándose, sin instalar, falló la instalación). */
export class KokoroNoListo extends Error {}

/** Lo que el resto del código necesita de la voz de este equipo (`VozKokoro`); las pruebas lo sustituyen. */
export interface KokoroGestionado {
  /** Dirección y clave del servidor en marcha (lo arranca si hace falta). Lanza `KokoroNoListo` si aún no está instalada. */
  asegurar(signal?: AbortSignal): Promise<{ url: string; clave: string }>
  /** Fin de un uso de `asegurar`: tras un rato sin ninguno, el servidor se apaga. */
  soltar(): void
  estado(): Promise<EstadoKokoroLocal>
  /** Dirección y clave si ya está en marcha, sin arrancarlo ni contar como uso (para consultar el estado sin retrasar su apagado). */
  enMarcha(): { url: string; clave: string } | undefined
  motivoSinSoporte(): string | undefined
}

export type Avance = (paso: string, progreso: number) => void

/** Hace la instalación en `dir` (la carpeta de la versión). Tiene que poder retomarse si se cortó a medias. */
export interface InstaladorKokoro {
  instalar(dir: string, avance: Avance, signal: AbortSignal): Promise<void>
}

/** Lanza el servidor ya instalado en `dir`, escuchando en 127.0.0.1:`puerto` y aceptando solo `clave`. */
export interface LanzadorKokoro {
  lanzar(dir: string, puerto: number, clave: string): ChildProcess
}

export interface OpcionesKokoroLocal {
  /** `<caché de Videos>/modelos/kokoro` */
  dir: string
  automatico(): Promise<boolean>
  registrar?(nivel: 'info' | 'warn' | 'error', tipo: string, mensaje: string): void
  notificar?(titulo: string, cuerpo: string): void
  instalador?: InstaladorKokoro
  lanzador?: LanzadorKokoro
  plataforma?: string
  inactividadMs?: number
  esperaArranqueMs?: number
  /** Espacio libre mínimo para empezar a instalar (las pruebas lo bajan). */
  libreNecesario?: number
}

interface Servidor {
  proceso: ChildProcess
  url: string
  clave: string
}

interface Bloqueo {
  dueno: ProcesoRegistrado
  version: string
  paso?: string
  progreso?: number
}

const GB = 1e9
const gb = (b: number): string => `${(b / GB).toFixed(1).replace('.', ',')} GB`

// ─── Instalación real ──────────────────────────────────────────────────────────────────────────────────────────────────────────

const sha256 = (ruta: string): Promise<string> =>
  new Promise((r, x) => {
    const h = createHash('sha256')
    createReadStream(ruta)
      .on('data', (d) => h.update(d))
      .on('end', () => r(h.digest('hex')))
      .on('error', x)
  })

/** Descarga a un parcial comprobando la huella mientras llega, y solo si coincide lo renombra al destino. */
async function descargarVerificado(url: string, destino: string, esperado: string, avance: (f: number) => void, signal: AbortSignal): Promise<void> {
  const nombre = url.split('/').pop()
  const r = await fetch(url, { redirect: 'follow', signal, headers: { 'User-Agent': 'OdeskCode-Videos' } })
  if (!r.ok || !r.body) throw new Error(`No se pudo descargar ${nombre} (HTTP ${r.status}).`)
  const total = Number(r.headers.get('content-length')) || 0
  const h = createHash('sha256')
  let llevado = 0
  let ultimo = 0
  const contar = new Transform({
    transform(trozo: Buffer, _c, listo) {
      h.update(trozo)
      llevado += trozo.length
      if (total && Date.now() - ultimo > 250) {
        ultimo = Date.now()
        avance(Math.min(1, llevado / total))
      }
      listo(null, trozo)
    }
  })
  const parcial = `${destino}.parcial`
  try {
    await pipeline(Readable.fromWeb(r.body as FlujoWeb), contar, createWriteStream(parcial), { signal })
    if (h.digest('hex') !== esperado) throw new Error(`La descarga de ${nombre} no coincide con su huella SHA-256: no se usa.`)
    await rename(parcial, destino)
    avance(1)
  } finally {
    await rm(parcial, { force: true })
  }
}

/** Ejecuta un programa sin shell; si falla, el error lleva las últimas líneas de su salida. */
function correr(bin: string, args: string[], o: { cwd?: string; env?: NodeJS.ProcessEnv; signal: AbortSignal; nombre: string }): Promise<void> {
  return new Promise((resolver, rechazar) => {
    if (o.signal.aborted) return rechazar(o.signal.reason instanceof Error ? o.signal.reason : new Error('Cancelado.'))
    const p = lanzar(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, ...(o.cwd ? { cwd: o.cwd } : {}), ...(o.env ? { env: o.env } : {}) })
    let cola = ''
    const anotar = (b: Buffer): void => {
      cola = (cola + b.toString()).slice(-6000)
    }
    p.stdout.on('data', anotar)
    p.stderr.on('data', anotar)
    const cortar = (): void => void p.kill('SIGKILL')
    o.signal.addEventListener('abort', cortar, { once: true })
    p.on('error', (e) => {
      o.signal.removeEventListener('abort', cortar)
      rechazar(e)
    })
    p.on('close', (c) => {
      o.signal.removeEventListener('abort', cortar)
      if (o.signal.aborted) return rechazar(o.signal.reason instanceof Error ? o.signal.reason : new Error('Cancelado.'))
      if (c === 0) return resolver()
      const lineas = cola.trim().split('\n').map((l) => l.trim()).filter(Boolean).slice(-4).join(' | ')
      rechazar(new Error(`${o.nombre} falló (código ${c})${lineas ? `: ${lineas}` : ''}`))
    })
  })
}

/** El entorno del usuario sin lo que cambiaría qué Python, qué paquetes o qué configuración usan uv y el servidor. */
function entornoLimpio(extra: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(process.env)) if (!/^(PYTHON|UV_|VIRTUAL_ENV|CONDA|PIP_|HF_|TRANSFORMERS_|TORCH|ELECTRON_|NODE_OPTIONS)/i.test(k)) env[k] = v
  return { ...env, PYTHONNOUSERSITE: '1', PYTHONUNBUFFERED: '1', NO_COLOR: '1', ...extra }
}

const rutaUv = (dir: string): string => join(dir, 'uv', WINDOWS ? 'uv.exe' : 'uv')
export const rutaPython = (dir: string): string => (WINDOWS ? join(dir, 'app', '.venv', 'Scripts', 'python.exe') : join(dir, 'app', '.venv', 'bin', 'python'))

async function buscarBinario(carpeta: string, nombre: string, nivel = 0): Promise<string | undefined> {
  for (const e of await readdir(carpeta, { withFileTypes: true })) {
    if (e.isFile() && e.name === nombre) return join(carpeta, e.name)
    if (e.isDirectory() && nivel < 2) {
      const r = await buscarBinario(join(carpeta, e.name), nombre, nivel + 1)
      if (r) return r
    }
  }
  return undefined
}

const libre = async (dir: string): Promise<number> => {
  const s = await statfs(dir)
  return s.bavail * s.bsize
}

/** Los cuatro pasos de verdad (descargas comprobadas + `uv sync`). Pesos de la barra: 2 + 4 + 72 + 20 + 2. */
export function instaladorReal(plataforma = plataformaActual()): InstaladorKokoro {
  return {
    async instalar(dir, avance, signal) {
      const uv = UV[plataforma]
      if (!uv) throw new Error(motivoSinSoporte(plataforma))
      const tar = WINDOWS ? 'tar.exe' : 'tar'
      await mkdir(dir, { recursive: true })

      // 1. uv
      if (!existsSync(join(dir, 'uv', '.listo'))) {
        const paso = 'Descargando el instalador de Python (uv)'
        avance(paso, 0)
        const paquete = join(dir, uv.archivo)
        const tmp = join(dir, 'uv-tmp')
        await rm(tmp, { recursive: true, force: true })
        await mkdir(tmp, { recursive: true })
        try {
          await descargarVerificado(`https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/${uv.archivo}`, paquete, uv.sha256, (f) => avance(paso, 0.02 * f), signal)
          // tar viene con Linux, macOS y Windows 10+ (bsdtar también abre .zip).
          await correr(tar, [uv.archivo.endsWith('.zip') ? '-xf' : '-xzf', paquete, '-C', tmp], { signal, nombre: 'tar' })
          const bin = await buscarBinario(tmp, WINDOWS ? 'uv.exe' : 'uv')
          if (!bin) throw new Error('El paquete de uv no trae el programa uv.')
          await rm(join(dir, 'uv'), { recursive: true, force: true })
          await mkdir(join(dir, 'uv'), { recursive: true })
          await rename(bin, rutaUv(dir))
          if (!WINDOWS) await chmod(rutaUv(dir), 0o755)
          await writeFile(join(dir, 'uv', '.listo'), UV_VERSION)
        } finally {
          await rm(tmp, { recursive: true, force: true })
          await rm(paquete, { force: true })
        }
      }

      // 2. Código de Kokoro-FastAPI
      const app = join(dir, 'app')
      if (!existsSync(join(app, '.fuente-lista'))) {
        const paso = 'Descargando Kokoro-FastAPI'
        avance(paso, 0.02)
        const paquete = join(dir, 'fuente.tar.gz')
        const tmp = join(dir, 'fuente-tmp')
        await rm(tmp, { recursive: true, force: true })
        await mkdir(tmp, { recursive: true })
        try {
          await descargarVerificado(FUENTE.url, paquete, FUENTE.sha256, (f) => avance(paso, 0.02 + 0.04 * f), signal)
          await correr(tar, ['-xzf', paquete, '-C', tmp], { signal, nombre: 'tar' })
          if (!existsSync(join(tmp, FUENTE.carpeta, 'uv.lock'))) throw new Error('El paquete de Kokoro-FastAPI no trae lo esperado (uv.lock).')
          // Sin `.fuente-lista` no se llegó a instalar nada dentro: se sustituye entera.
          await rm(app, { recursive: true, force: true })
          await rename(join(tmp, FUENTE.carpeta), app)
          await writeFile(join(app, '.fuente-lista'), KOKORO_FASTAPI)
        } finally {
          await rm(tmp, { recursive: true, force: true })
          await rm(paquete, { force: true })
        }
      }

      // 3. Python y dependencias exactas del uv.lock (cada paquete se comprueba con su hash del lock).
      const cacheUv = join(dir, '.uv-cache')
      {
        const paso = 'Instalando Python y las dependencias (torch…)'
        avance(paso, 0.06)
        const libre0 = await libre(dir)
        const reloj = setInterval(() => {
          void libre(dir)
            .then((l) => avance(paso, 0.06 + 0.72 * Math.min(0.98, Math.max(0, libre0 - l) / BYTES_DEPENDENCIAS)))
            .catch(() => undefined)
        }, 2000)
        try {
          const env = entornoLimpio({
            UV_CACHE_DIR: cacheUv,
            UV_PYTHON_INSTALL_DIR: join(dir, 'python'),
            UV_PYTHON_PREFERENCE: 'only-managed',
            // torch 2.8 no tiene paquetes para Python 3.13+.
            UV_PYTHON: '3.12',
            UV_NO_CONFIG: '1',
            UV_NO_PROGRESS: '1'
          })
          const args = ['sync', '--frozen', '--extra', 'cpu', '--no-install-project', '--no-default-groups', '--no-install-package', 'pyopenjtalk', '--color', 'never']
          await correr(rutaUv(dir), args, { cwd: app, env, signal, nombre: 'uv sync' })
        } finally {
          clearInterval(reloj)
        }
        if (!existsSync(rutaPython(dir))) throw new Error('uv terminó sin dejar el entorno de Python.')
      }

      // 4. Modelo
      const dm = join(app, 'api', 'src', 'models', 'v1_0')
      if (!existsSync(join(dm, '.modelo-listo'))) {
        const paso = 'Descargando el modelo Kokoro-82M (330 MB)'
        await mkdir(dm, { recursive: true })
        const total = MODELO.archivos.reduce((s, a) => s + a.bytes, 0)
        let hecho = 0
        for (const a of MODELO.archivos) {
          const destino = join(dm, a.nombre)
          if (existsSync(destino) && (await sha256(destino)) === a.sha256) {
            hecho += a.bytes
            continue
          }
          let error: unknown
          for (const base of MODELO.bases) {
            try {
              await descargarVerificado(`${base}/${a.nombre}`, destino, a.sha256, (f) => avance(paso, 0.78 + (0.2 * (hecho + f * a.bytes)) / total), signal)
              error = undefined
              break
            } catch (e) {
              if (signal.aborted) throw e
              error = e
            }
          }
          if (error) throw error
          hecho += a.bytes
        }
        await writeFile(join(dm, '.modelo-listo'), '1')
      }

      // 5. La caché de uv solo hacía falta para instalar (o retomar): ~1 GB menos en disco.
      avance('Terminando', 0.98)
      await rm(cacheUv, { recursive: true, force: true })
    }
  }
}

export const lanzadorReal: LanzadorKokoro = {
  lanzar(dir, puerto, clave) {
    const app = join(dir, 'app')
    const env = entornoLimpio({
      PYTHONPATH: [app, join(app, 'api')].join(delimiter),
      USE_GPU: 'false',
      MODEL_DIR: join(app, 'api', 'src', 'models'),
      VOICES_DIR: join(app, 'api', 'src', 'voices', 'v1_0'),
      ENABLE_WEB_PLAYER: 'false',
      CORS_ENABLED: 'false',
      ENABLE_WEBSOCKET_TTS: 'false',
      DEFAULT_VOICE: 'em_alex',
      API_KEYS: JSON.stringify([clave]),
      // Todo está ya en disco: que no intente bajar nada.
      HF_HUB_OFFLINE: '1',
      TRANSFORMERS_OFFLINE: '1'
    })
    return lanzar(rutaPython(dir), ['-c', GUION_SERVIDOR, String(puerto)], { cwd: app, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  }
}

/** Un puerto libre de 127.0.0.1 (el sistema lo elige). */
export function puertoLibre(): Promise<number> {
  return new Promise((resolver, rechazar) => {
    const s = createServer()
    s.unref()
    s.on('error', rechazar)
    s.listen(0, '127.0.0.1', () => {
      const a = s.address()
      s.close(() => (a && typeof a === 'object' ? resolver(a.port) : rechazar(new Error('Sin puerto libre.'))))
    })
  })
}

async function tamanoCarpeta(ruta: string): Promise<number> {
  let total = 0
  for (const e of await readdir(ruta, { withFileTypes: true }).catch(() => [])) {
    const r = join(ruta, e.name)
    if (e.isDirectory()) total += await tamanoCarpeta(r)
    else if (e.isFile()) total += (await stat(r).catch(() => undefined))?.size ?? 0
  }
  return total
}

const leerJson = <T>(ruta: string): Promise<T | undefined> =>
  readFile(ruta, 'utf8')
    .then((t) => JSON.parse(t) as T)
    .catch(() => undefined)

// ─── Gestor ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export class KokoroLocal implements KokoroGestionado {
  private readonly instalador: InstaladorKokoro
  private readonly lanzador: LanzadorKokoro
  private readonly plataforma: string
  private instalando?: Promise<void>
  private control?: AbortController
  private paso?: string
  private progreso?: number
  private error?: string
  private otroOdesk = false
  private servidor?: Servidor
  private arrancando?: Promise<Servidor>
  private enUso = 0
  private apagado?: NodeJS.Timeout
  private cerrado = false
  private ultimoGuardado = 0

  constructor(private readonly o: OpcionesKokoroLocal) {
    this.instalador = o.instalador ?? instaladorReal(o.plataforma)
    this.lanzador = o.lanzador ?? lanzadorReal
    this.plataforma = o.plataforma ?? plataformaActual()
  }

  get carpeta(): string {
    return join(this.o.dir, VERSION_KOKORO_LOCAL)
  }
  private get rutaBloqueo(): string {
    return join(this.o.dir, 'instalando.json')
  }
  private get rutaEnUso(): string {
    return join(this.carpeta, 'en-uso', `${process.pid}.json`)
  }

  motivoSinSoporte(): string | undefined {
    return motivoSinSoporte(this.plataforma)
  }
  instalada(): boolean {
    return existsSync(join(this.carpeta, 'listo.json'))
  }

  async estado(): Promise<EstadoKokoroLocal> {
    const base = { automatico: await this.o.automatico(), version: VERSION_KOKORO_LOCAL, carpeta: this.carpeta }
    const sin = this.motivoSinSoporte()
    if (sin) return { ...base, fase: 'no-disponible', motivo: sin }
    const progreso = (): Partial<EstadoKokoroLocal> => ({ ...(this.paso ? { paso: this.paso } : {}), ...(this.progreso !== undefined ? { progreso: this.progreso } : {}) })
    if (this.instalando) {
      if (this.otroOdesk) {
        const b = await leerJson<Bloqueo>(this.rutaBloqueo)
        return { ...base, fase: 'instalando', otroOdesk: true, paso: b?.paso ?? 'La está instalando otro Odesk abierto', ...(b?.progreso !== undefined ? { progreso: b.progreso } : {}) }
      }
      return { ...base, fase: 'instalando', ...progreso() }
    }
    if (this.instalada()) {
      const listo = await leerJson<{ bytes?: number }>(join(this.carpeta, 'listo.json'))
      const bytes = listo?.bytes ? { bytes: listo.bytes } : {}
      if (this.servidor) return { ...base, ...bytes, fase: 'en-marcha', url: this.servidor.url }
      if (this.arrancando) return { ...base, ...bytes, fase: 'arrancando' }
      return { ...base, ...bytes, fase: 'instalada' }
    }
    if (this.error) return { ...base, fase: 'error', motivo: this.error }
    // Otro Odesk abierto puede estar instalándola sin que este lo haya pedido.
    const b = await leerJson<Bloqueo>(this.rutaBloqueo)
    if (b && b.version === VERSION_KOKORO_LOCAL && b.dueno.pid !== process.pid && (await sigueVivo(b.dueno)))
      return { ...base, fase: 'instalando', otroOdesk: true, paso: b.paso ?? 'La está instalando otro Odesk abierto', ...(b.progreso !== undefined ? { progreso: b.progreso } : {}) }
    return { ...base, fase: 'sin-instalar' }
  }

  /** Empieza la instalación (o se une a la que está en marcha). No lanza: el fallo queda en `estado().motivo`. */
  instalar(): Promise<void> {
    if (this.instalando) return this.instalando
    if (this.cerrado || this.instalada() || this.motivoSinSoporte()) return Promise.resolve()
    const control = new AbortController()
    this.control = control
    this.error = undefined
    this.paso = 'Preparando'
    this.progreso = 0
    this.instalando = this.instalarYa(control.signal)
      .then(() => {
        this.o.registrar?.('info', 'videos-kokoro', `Voz Kokoro instalada (${VERSION_KOKORO_LOCAL}).`)
        this.o.notificar?.('Voz Kokoro lista', 'Ya puedes narrar los videos con Alex y Dora en este equipo.')
      })
      .catch((e: Error) => {
        if (control.signal.aborted) return
        this.error = `No se pudo instalar la voz Kokoro: ${e.message}`
        this.o.registrar?.('warn', 'videos-kokoro', this.error)
        this.o.notificar?.('No se pudo instalar la voz Kokoro', `${e.message} Se reintenta al narrar o con «Reintentar» en Videos → Ajustes → Voz.`)
      })
      .finally(() => {
        this.instalando = undefined
        this.control = undefined
        this.paso = undefined
        this.progreso = undefined
        this.otroOdesk = false
      })
    return this.instalando
  }

  private avance(paso: string, progreso: number): void {
    this.paso = paso
    this.progreso = Math.max(this.progreso ?? 0, Math.min(1, progreso))
    // Para que otro Odesk abierto pueda enseñar el mismo avance (como mucho cada 2 s).
    if (Date.now() - this.ultimoGuardado < 2000) return
    this.ultimoGuardado = Date.now()
    void this.dueno().then((dueno) => (dueno ? writeFile(this.rutaBloqueo, JSON.stringify({ dueno, version: VERSION_KOKORO_LOCAL, paso, progreso: this.progreso })).catch(() => undefined) : undefined))
  }

  private propio?: ProcesoRegistrado
  private async dueno(): Promise<ProcesoRegistrado | undefined> {
    return (this.propio ??= await identidad())
  }

  /** Toma `instalando.json`; si lo tiene otro Odesk vivo, espera a que termine. Devuelve `false` si al final ya está instalada. */
  private async tomarBloqueo(signal: AbortSignal): Promise<boolean> {
    const dueno = (await this.dueno()) ?? { pid: process.pid, inicio: 'desconocido' }
    await mkdir(this.o.dir, { recursive: true })
    for (;;) {
      signal.throwIfAborted()
      if (this.instalada()) return false
      try {
        const f = await open(this.rutaBloqueo, 'wx')
        await f.writeFile(JSON.stringify({ dueno, version: VERSION_KOKORO_LOCAL } satisfies Bloqueo))
        await f.close()
        this.otroOdesk = false
        return true
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
      }
      const b = await leerJson<Bloqueo>(this.rutaBloqueo)
      if (b && b.dueno.pid !== process.pid && (await sigueVivo(b.dueno))) {
        this.otroOdesk = true
        await esperar(3000, undefined, { signal })
        continue
      }
      // De un Odesk que ya no está (o ilegible a medio escribir, que se rehace): se recoge.
      await unlink(this.rutaBloqueo).catch(() => undefined)
    }
  }

  private async instalarYa(signal: AbortSignal): Promise<void> {
    if (!(await this.tomarBloqueo(signal))) return
    try {
      await mkdir(this.carpeta, { recursive: true })
      const hay = await libre(this.carpeta)
      const necesario = this.o.libreNecesario ?? LIBRE_NECESARIO
      if (hay < necesario) throw new Error(`hacen falta unos ${gb(necesario)} libres en el disco de ${this.o.dir} para instalarla y hay ${gb(hay)}. Libera espacio y reintenta.`)
      signal.throwIfAborted()
      await this.instalador.instalar(this.carpeta, (p, f) => this.avance(p, f), signal)
      const bytes = await tamanoCarpeta(this.carpeta)
      await writeFile(join(this.carpeta, 'listo.json'), JSON.stringify({ version: VERSION_KOKORO_LOCAL, fecha: new Date().toISOString(), bytes }))
    } finally {
      await unlink(this.rutaBloqueo).catch(() => undefined)
    }
    await this.limpiarVersiones()
  }

  /** Corta la instalación en marcha (se retoma donde quedó la próxima vez). */
  cancelar(): void {
    this.control?.abort(new Error('Instalación cancelada.'))
  }

  /** Al abrir Odesk: borra versiones viejas sin uso y, si está activado, instala o actualiza. */
  async alArrancar(): Promise<void> {
    await this.limpiarVersiones().catch(() => undefined)
    if (!this.motivoSinSoporte() && !this.instalada() && (await this.o.automatico())) void this.instalar()
  }

  /** Borra las carpetas de recetas anteriores que no use ningún Odesk abierto. */
  private async limpiarVersiones(): Promise<void> {
    for (const e of await readdir(this.o.dir, { withFileTypes: true }).catch(() => [])) {
      if (!e.isDirectory() || e.name === VERSION_KOKORO_LOCAL) continue
      if (await this.usadaPorOtro(join(this.o.dir, e.name))) continue
      await rm(join(this.o.dir, e.name), { recursive: true, force: true }).catch(() => undefined)
    }
  }

  private async usadaPorOtro(carpeta: string): Promise<boolean> {
    for (const f of await readdir(join(carpeta, 'en-uso')).catch(() => [] as string[])) {
      const d = await leerJson<ProcesoRegistrado>(join(carpeta, 'en-uso', f))
      if (d && d.pid !== process.pid && (await sigueVivo(d))) return true
    }
    return false
  }

  /** Para el servidor y borra la instalación entera (todas las versiones). */
  async quitar(): Promise<void> {
    this.cancelar()
    await this.instalando?.catch(() => undefined)
    await this.detenerServidor()
    for (const e of await readdir(this.o.dir, { withFileTypes: true }).catch(() => []))
      if (e.isDirectory() && (await this.usadaPorOtro(join(this.o.dir, e.name)))) throw new Error('La voz Kokoro la está usando otro Odesk abierto en este equipo: ciérralo y vuelve a quitarla.')
    await rm(this.o.dir, { recursive: true, force: true })
    this.error = undefined
  }

  async asegurar(signal?: AbortSignal): Promise<{ url: string; clave: string }> {
    this.enUso++
    if (this.apagado) clearTimeout(this.apagado)
    this.apagado = undefined
    try {
      const sin = this.motivoSinSoporte()
      if (sin) throw new KokoroNoListo(sin)
      if (!this.instalada()) throw new KokoroNoListo(await this.mensajeSinInstalar())
      const s = await this.arrancar(signal)
      return { url: s.url, clave: s.clave }
    } catch (e) {
      this.soltar()
      throw e
    }
  }

  private async mensajeSinInstalar(): Promise<string> {
    const previo = this.error
    if (!this.instalando && !(await this.o.automatico()))
      return 'La voz Kokoro no está instalada en este equipo. Instálala en Videos → Ajustes → Voz (unos 2 GB, una sola vez) o elige otra voz.'
    void this.instalar()
    const e = await this.estado()
    const pct = e.progreso !== undefined ? `, ${Math.round(e.progreso * 100)} %` : ''
    const fallo = previo ? ` La instalación anterior falló (${previo.replace(/^No se pudo instalar la voz Kokoro: /, '')}); se reintenta ahora.` : ''
    return (
      `La voz Kokoro se está instalando en este equipo (${e.paso ?? 'preparando'}${pct}).${fallo} ` +
      'Solo la primera vez: tarda unos minutos según la conexión. Cuando termine, vuelve a generar, o elige otra voz mientras tanto. El video no se generó sin voz.'
    )
  }

  enMarcha(): { url: string; clave: string } | undefined {
    const s = this.servidor
    return s && s.proceso.exitCode === null && s.proceso.signalCode === null ? { url: s.url, clave: s.clave } : undefined
  }

  soltar(): void {
    this.enUso = Math.max(0, this.enUso - 1)
    if (this.enUso > 0 || !this.servidor) return
    if (this.apagado) clearTimeout(this.apagado)
    this.apagado = setTimeout(() => {
      this.apagado = undefined
      if (this.enUso === 0) void this.detenerServidor()
    }, this.o.inactividadMs ?? INACTIVIDAD_KOKORO_MS)
    this.apagado.unref()
  }

  private arrancar(signal?: AbortSignal): Promise<Servidor> {
    const s = this.servidor
    if (s && s.proceso.exitCode === null && s.proceso.signalCode === null) return Promise.resolve(s)
    this.arrancando ??= this.arrancarYa().finally(() => (this.arrancando = undefined))
    if (!signal) return this.arrancando
    // Cancelar una narración no corta el arranque (lo aprovecha la siguiente).
    return Promise.race([
      this.arrancando,
      new Promise<never>((_, x) => {
        if (signal.aborted) x(signal.reason)
        signal.addEventListener('abort', () => x(signal.reason), { once: true })
      })
    ])
  }

  private async arrancarYa(): Promise<Servidor> {
    let motivo = ''
    // Dos intentos: el puerto pudo ocuparlo otro programa entre elegirlo y usarlo.
    for (let intento = 1; intento <= 2; intento++) {
      if (this.cerrado) throw new KokoroNoListo('Odesk se está cerrando.')
      const puerto = await puertoLibre()
      const clave = randomBytes(24).toString('hex')
      const url = `http://127.0.0.1:${puerto}`
      let p: ChildProcess
      try {
        p = this.lanzador.lanzar(this.carpeta, puerto, clave)
      } catch (e) {
        motivo = (e as Error).message
        continue
      }
      let cola = ''
      const anotar = (b: Buffer): void => {
        cola = (cola + b.toString()).slice(-4000)
      }
      p.stdout?.on('data', anotar)
      p.stderr?.on('data', anotar)
      // Su entrada estándar es el «cordón»: si se rompe, el servidor se cierra (ver GUION_SERVIDOR).
      p.stdin?.on('error', () => undefined)
      const salida = new Promise<string>((r) => {
        p.once('error', (e) => r(e.message))
        p.once('exit', (c, s) => r(`se cerró al arrancar (${s ?? `código ${c}`})`))
      })
      try {
        await this.esperarSalud(url, salida)
        const s: Servidor = { proceso: p, url, clave }
        p.once('exit', (c, sen) => {
          if (this.servidor !== s) return
          this.servidor = undefined
          void unlink(this.rutaEnUso).catch(() => undefined)
          if (!this.cerrado) this.o.registrar?.('warn', 'videos-kokoro', `El servidor de la voz Kokoro se cerró solo (${sen ?? `código ${c}`}). ${ultimas(cola)}`)
        })
        this.servidor = s
        const dueno = await this.dueno()
        if (dueno) await mkdir(join(this.carpeta, 'en-uso'), { recursive: true }).then(() => writeFile(this.rutaEnUso, JSON.stringify(dueno))).catch(() => undefined)
        return s
      } catch (e) {
        motivo = `${(e as Error).message}${cola.trim() ? `. ${ultimas(cola)}` : ''}`
        await matar(p)
      }
    }
    throw new Error(`No arrancó la voz Kokoro de este equipo: ${motivo}`)
  }

  private async esperarSalud(url: string, salida: Promise<string>): Promise<void> {
    const tope = Date.now() + (this.o.esperaArranqueMs ?? ESPERA_ARRANQUE_MS)
    let fin: string | undefined
    void salida.then((m) => (fin = m))
    while (Date.now() < tope) {
      if (fin) throw new Error(fin)
      if (this.cerrado) throw new KokoroNoListo('Odesk se está cerrando.')
      const ok = await fetch(`${url}/health`, { signal: AbortSignal.timeout(1500) })
        .then((r) => r.ok)
        .catch(() => false)
      if (ok) return
      await esperar(400)
    }
    throw new Error(`no respondió en ${Math.round((this.o.esperaArranqueMs ?? ESPERA_ARRANQUE_MS) / 1000)} s`)
  }

  async detenerServidor(): Promise<void> {
    if (this.apagado) clearTimeout(this.apagado)
    this.apagado = undefined
    await this.arrancando?.catch(() => undefined)
    const s = this.servidor
    this.servidor = undefined
    await unlink(this.rutaEnUso).catch(() => undefined)
    if (s) await matar(s.proceso)
  }

  async cerrar(): Promise<void> {
    this.cerrado = true
    this.cancelar()
    await Promise.race([this.instalando?.catch(() => undefined), esperar(5000)])
    await this.detenerServidor()
  }
}

const ultimas = (cola: string): string =>
  cola
    .trim()
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(-3)
    .join(' | ')

/** Cierra la entrada (el servidor sale solo), luego SIGTERM y, si a los 5 s sigue, SIGKILL. */
async function matar(p: ChildProcess): Promise<void> {
  if (p.exitCode !== null || p.signalCode !== null) return
  const fin = new Promise<void>((r) => p.once('exit', () => r()))
  p.stdin?.end()
  p.kill('SIGTERM')
  const a = await Promise.race([fin.then(() => true), esperar(5000).then(() => false)])
  if (!a) {
    p.kill('SIGKILL')
    await Promise.race([fin, esperar(2000)])
  }
}
