import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import { argsMedirFlujo, leerFotogramas, leerInfo, leerTiempo, progresoFfmpeg, type InfoMedio } from '@shared/videos-ffmpeg'
import { lanzar } from '../plataforma'

/**
 * ffmpeg empaquetado con la app (`ffmpeg-static`, compilación GPL): se ejecuta SIEMPRE como proceso aparte (nunca se enlaza), sin shell
 * y con la lista de argumentos. Va en `asarUnpack` (un ejecutable dentro de `app.asar` no se puede lanzar). `ODESK_FFMPEG` lo sustituye.
 */
export function rutaFfmpeg(): string {
  if (process.env.ODESK_FFMPEG) return process.env.ODESK_FFMPEG
  const nombre = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
  const base = app?.getAppPath?.() ?? process.cwd()
  const candidatos = [join(base, 'node_modules', 'ffmpeg-static', nombre).replace(`app.asar${process.platform === 'win32' ? '\\' : '/'}`, `app.asar.unpacked${process.platform === 'win32' ? '\\' : '/'}`), join(process.cwd(), 'node_modules', 'ffmpeg-static', nombre)]
  const r = candidatos.find((c) => existsSync(c))
  if (!r) throw new Error('No encuentro el ffmpeg incluido con Odesk Code (node_modules/ffmpeg-static). Reinstala la app o define ODESK_FFMPEG con la ruta de un ffmpeg.')
  return r
}

export class Cancelado extends Error {
  constructor() {
    super('Cancelado.')
  }
}

export interface OpcionesFfmpeg {
  signal?: AbortSignal
  /** Fotogramas esperados: con ellos se informa el progreso (0..1). */
  totalF?: number
  alProgreso?(p: number): void
  /** Errores esperables (exit ≠ 0) que no deben lanzar: se devuelve la salida igual. */
  tolerante?: boolean
}

/** Lanza ffmpeg y espera. Devuelve stderr (ffmpeg escribe ahí la información y los errores). */
export function ffmpeg(args: readonly string[], o: OpcionesFfmpeg = {}): Promise<{ stderr: string; stdout: string }> {
  return new Promise((resolver, rechazar) => {
    if (o.signal?.aborted) return rechazar(new Cancelado())
    const p = lanzar(rutaFfmpeg(), args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let stderr = ''
    let stdout = ''
    const matar = (): void => {
      p.kill('SIGKILL')
    }
    o.signal?.addEventListener('abort', matar, { once: true })
    p.stdout.on('data', (b: Buffer) => {
      stdout = (stdout + b.toString()).slice(-4000)
      if (o.totalF && o.alProgreso) {
        const pr = progresoFfmpeg(stdout, o.totalF)
        if (pr !== undefined) o.alProgreso(pr)
      }
    })
    p.stderr.on('data', (b: Buffer) => {
      stderr += b.toString()
      if (stderr.length > 2_000_000) stderr = stderr.slice(-1_000_000)
    })
    p.on('error', (e) => {
      o.signal?.removeEventListener('abort', matar)
      rechazar(e)
    })
    p.on('close', (codigo) => {
      o.signal?.removeEventListener('abort', matar)
      if (o.signal?.aborted) return rechazar(new Cancelado())
      if (codigo !== 0 && !o.tolerante) return rechazar(new Error(`ffmpeg falló (código ${codigo}): ${ultimasLineas(stderr)}`))
      resolver({ stderr, stdout })
    })
  })
}

/** Lo útil del stderr de un ffmpeg fallido: primero las líneas con la causa (no las genéricas de «terminando») y luego el final. */
export const ultimasLineas = (t: string, n = 6): string => {
  const utiles = t
    .trim()
    .split('\n')
    .filter((l) => l.trim() && !/^\s*(frame|fps|stream_|bitrate|total_size|out_time|dup_frames|drop_frames|speed|progress)=/.test(l))
  const generica = /Task finished|Terminating thread|Could not open encoder|Nothing was written|Conversion failed|Error while (filtering|processing)/
  const causa = utiles.filter((l) => !generica.test(l)).slice(0, 3)
  return [...new Set([...causa, ...utiles.slice(-Math.max(1, n - causa.length))])].join(' | ').slice(0, 1200)
}

/** Duración, tamaño y fps de un medio (`ffmpeg -i`, que sale con código 1 porque no hay salida: es lo esperado). */
export async function infoMedio(ruta: string): Promise<InfoMedio> {
  const { stderr } = await ffmpeg(['-hide_banner', '-nostdin', '-i', ruta], { tolerante: true })
  return leerInfo(stderr)
}

/** Duración REAL de un flujo decodificándolo entero (la de la cabecera puede mentir). */
export async function duracionFlujo(ruta: string, flujo: 'v' | 'a', signal?: AbortSignal): Promise<{ ms: number; fotogramas?: number }> {
  const { stderr } = await ffmpeg(argsMedirFlujo(ruta, flujo), { ...(signal ? { signal } : {}) })
  return { ms: leerTiempo(stderr) ?? 0, ...(flujo === 'v' ? { fotogramas: leerFotogramas(stderr) ?? 0 } : {}) }
}
