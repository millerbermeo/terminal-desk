import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ConfigVoz } from '@shared/videos'
import { lanzar } from '../../plataforma'
import { escribirEntero } from '../cache'
import { Cancelado } from '../ffmpeg'
import type { MotorVoz } from './proveedor'

/**
 * Voz sin conexión: piper (MIT, versión 2023.11.14-2). El binario y las voces se descargan la primera vez a la caché de Videos y se
 * comprueba su SHA-256 (fijado aquí): si no coincide, no se ejecuta nada. Nada del texto sale del equipo.
 */
const VERSION = '2023.11.14-2'
const BIN: Record<string, { archivo: string; sha256: string }> = {
  'linux-x64': { archivo: 'piper_linux_x86_64.tar.gz', sha256: 'a50cb45f355b7af1f6d758c1b360717877ba0a398cc8cbe6d2a7a3a26e225992' },
  'linux-arm64': { archivo: 'piper_linux_aarch64.tar.gz', sha256: 'fea0fd2d87c54dbc7078d0f878289f404bd4d6eea6e7444a77835d1537ab88eb' },
  'darwin-x64': { archivo: 'piper_macos_x64.tar.gz', sha256: 'ced85c0a3df13945b1e623b878a48fdc2854d5c485b4b67f62857cf551deaf8b' },
  'darwin-arm64': { archivo: 'piper_macos_aarch64.tar.gz', sha256: '6b1eb03b3735946cb35216e063e7eebcc33a6bbf5dd96ec0217959bf1cdcb0cc' },
  'win32-x64': { archivo: 'piper_windows_amd64.zip', sha256: 'f3c58906402b24f3a96d92145f58acba6d86c9b5db896d207f78dc80811efcea' }
}
export const VOCES_PIPER: Record<string, { ruta: string; onnx: string; json: string }> = {
  'es_MX-ald-medium': { ruta: 'es/es_MX/ald/medium', onnx: '019b3803293c93e34a206dd2e53a3889209a514e786fd7144f7b70196c579b63', json: 'efab736e62e5321dd5d063d1b46e63c59ce655419816355b81d025c1a8d6b03c' },
  'es_ES-davefx-medium': { ruta: 'es/es_ES/davefx/medium', onnx: '6658b03b1a6c316ee4c265a9896abc1393353c2d9e1bca7d66c2c442e222a917', json: '0e0dda87c732f6f38771ff274a6380d9252f327dca77aa2963d5fbdf9ec54842' },
  'es_ES-sharvard-medium': { ruta: 'es/es_ES/sharvard/medium', onnx: '40febfb1679c69a4505ff311dc136e121e3419a13a290ef264fdf43ddedd0fb1', json: '7438c9b699c72b0c3388dae1b68d3f364dc66a2150fe554a1c11f03372957b2c' }
}

const sha256 = (ruta: string): Promise<string> =>
  new Promise((r, x) => {
    const h = createHash('sha256')
    createReadStream(ruta)
      .on('data', (d) => h.update(d))
      .on('end', () => r(h.digest('hex')))
      .on('error', x)
  })

async function descargar(url: string, destino: string, esperado: string, signal?: AbortSignal): Promise<void> {
  const r = await fetch(url, { redirect: 'follow', ...(signal ? { signal } : {}) })
  if (!r.ok) throw new Error(`No se pudo descargar ${url.split('/').pop()} (HTTP ${r.status}).`)
  await escribirEntero(destino, async (tmp) => {
    await writeFile(tmp, Buffer.from(await r.arrayBuffer()))
    if ((await sha256(tmp)) !== esperado) throw new Error(`La descarga de ${url.split('/').pop()} no coincide con su huella SHA-256: no se usa.`)
  })
}

const correr = (bin: string, args: string[], cwd?: string, entrada?: string, signal?: AbortSignal): Promise<string> =>
  new Promise((resolver, rechazar) => {
    if (signal?.aborted) return rechazar(new Cancelado())
    const p = lanzar(bin, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, ...(cwd ? { cwd } : {}) })
    let err = ''
    p.stderr.on('data', (b: Buffer) => (err = (err + b.toString()).slice(-4000)))
    p.stdout.on('data', () => undefined)
    signal?.addEventListener('abort', () => p.kill('SIGKILL'), { once: true })
    // Si el programa muere antes de leer el texto, escribirle falla (EPIPE): el motivo lo da `close`.
    p.stdin.on('error', () => undefined)
    p.on('error', rechazar)
    p.on('close', (c) => (c === 0 ? resolver(err) : rechazar(new Error(`${args[0] === '-xzf' || args[0] === '-xf' ? 'tar' : 'piper'} falló (código ${c}): ${err.trim().split('\n').slice(-3).join(' | ')}`))))
    if (entrada !== undefined) p.stdin.end(entrada)
    else p.stdin.end()
  })

export class VozPiper implements MotorVoz {
  readonly proveedor = 'piper' as const
  readonly externo = false
  private preparando?: Promise<void>

  constructor(private readonly dir: string) {}

  private get plataforma(): string {
    return `${process.platform}-${process.arch}`
  }
  private get binario(): string {
    return join(this.dir, VERSION, 'piper', process.platform === 'win32' ? 'piper.exe' : 'piper')
  }
  private modelo(voz: string): string {
    return join(this.dir, 'voces', `${voz}.onnx`)
  }

  binarioListo(): boolean {
    return existsSync(this.binario)
  }
  vocesListas(): string[] {
    return Object.keys(VOCES_PIPER).filter((v) => existsSync(this.modelo(v)) && existsSync(`${this.modelo(v)}.json`))
  }

  async disponible(voz: string): Promise<{ ok: true } | { ok: false; motivo: string }> {
    if (!BIN[this.plataforma]) return { ok: false, motivo: `piper no tiene binario para ${this.plataforma}.` }
    if (!VOCES_PIPER[voz]) return { ok: false, motivo: `Voz de piper desconocida: ${voz}.` }
    return { ok: true }
  }

  /** Descarga (una vez) el binario y la voz, comprobando sus huellas. */
  async preparar(voz: string, signal?: AbortSignal): Promise<void> {
    const v = VOCES_PIPER[voz]
    if (!v) throw new Error(`Voz de piper desconocida: ${voz}.`)
    // Una descarga a la vez, también con varias narraciones esperando.
    while (this.preparando) await this.preparando.catch(() => undefined)
    if (this.binarioListo() && this.vocesListas().includes(voz)) return
    this.preparando = (async () => {
      if (!this.binarioListo()) {
        const b = BIN[this.plataforma]
        if (!b) throw new Error(`piper no tiene binario para ${this.plataforma}.`)
        // Se descomprime aparte y se renombra entera: cortarlo a mitad dejaba el binario sin sus bibliotecas y ya contaba como listo.
        await mkdir(this.dir, { recursive: true })
        const carpeta = await mkdtemp(join(this.dir, '.instalando-'))
        const paquete = join(carpeta, b.archivo)
        try {
          await descargar(`https://github.com/rhasspy/piper/releases/download/${VERSION}/${b.archivo}`, paquete, b.sha256, signal)
          // tar viene con Linux, macOS y Windows 10+ (bsdtar también abre .zip).
          await correr(process.platform === 'win32' ? 'tar.exe' : 'tar', [b.archivo.endsWith('.zip') ? '-xf' : '-xzf', paquete, '-C', carpeta], carpeta)
          await rm(paquete, { force: true })
          if (process.platform !== 'win32') await chmod(join(carpeta, 'piper', 'piper'), 0o755)
          await rm(join(this.dir, VERSION), { recursive: true, force: true })
          await rename(carpeta, join(this.dir, VERSION))
        } finally {
          await rm(carpeta, { recursive: true, force: true })
        }
      }
      const voces = join(this.dir, 'voces')
      await mkdir(voces, { recursive: true })
      const base = `https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/${v.ruta}/${voz}`
      if (!existsSync(this.modelo(voz))) await descargar(`${base}.onnx`, this.modelo(voz), v.onnx, signal)
      if (!existsSync(`${this.modelo(voz)}.json`)) await descargar(`${base}.onnx.json`, `${this.modelo(voz)}.json`, v.json, signal)
    })()
    try {
      await this.preparando
    } finally {
      this.preparando = undefined
    }
  }

  async sintetizar(texto: string, voz: ConfigVoz, salida: string, signal?: AbortSignal): Promise<void> {
    await this.preparar(voz.voz, signal)
    const escala = (1 / Math.min(2, Math.max(0.5, voz.velocidad))).toFixed(3)
    await correr(this.binario, ['--model', this.modelo(voz.voz), '--output_file', salida, '--length_scale', escala, '--sentence_silence', '0.25'], join(this.dir, VERSION, 'piper'), texto.replace(/\s+/g, ' ').trim(), signal)
    if (!existsSync(salida)) throw new Error('piper no generó el audio.')
  }
}
