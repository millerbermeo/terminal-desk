import { existsSync } from 'node:fs'
import { basename, extname } from 'node:path'
import type { EventoClip } from '@shared/videos'
import type { OrigenGrabacion, ResultadoGrabacion } from './tipo'

export const EXTENSIONES_IMPORTAR = ['mp4', 'mkv', 'mov', 'webm', 'm4v']

/** Un video ya grabado (MP4, MKV, MOV…): se monta igual que los demás (narración, capas), sin eventos (los toques se marcan en el editor). */
export class OrigenArchivo implements OrigenGrabacion {
  readonly tipo = 'archivo' as const
  private readonly lista: EventoClip[] = []

  constructor(private readonly ruta: string) {}

  async iniciar(): Promise<{ descripcion: string }> {
    if (!existsSync(this.ruta)) throw new Error('Ese archivo no existe.')
    if (!EXTENSIONES_IMPORTAR.includes(extname(this.ruta).slice(1).toLowerCase())) throw new Error(`Formato no admitido: usa ${EXTENSIONES_IMPORTAR.join(', ')}.`)
    return { descripcion: basename(this.ruta) }
  }

  marcar(): void {}

  eventos(): EventoClip[] {
    return this.lista
  }

  async detener(): Promise<ResultadoGrabacion> {
    return { archivos: [this.ruta], nombre: basename(this.ruta).slice(0, 80), marco: 'ninguno', eventos: [], sensibles: [], avisos: [] }
  }

  async descartar(): Promise<void> {}
}
