import type { ResumenTraza, Traza } from '@shared/core/traza'
import { AlmacenJson } from '../memory/almacen'

const MAX_TRAZAS = 200

export function resumir(t: Traza): ResumenTraza {
  return {
    id: t.id,
    inicio: t.inicio,
    ...(t.duracionMs !== undefined ? { duracionMs: t.duracionMs } : {}),
    prompt: t.prompt.slice(0, 200),
    agente: t.agente,
    modo: t.modo,
    estado: t.estado,
    llamadasLlm: t.spans.filter((s) => s.tipo === 'llm').length,
    herramientas: t.spans.filter((s) => s.tipo === 'herramienta').length,
    errores: t.spans.filter((s) => s.estado === 'error').length,
    uso: t.uso
  }
}

/** Una traza por archivo (0600: aunque se redactan credenciales, contienen prompts y salidas). Conserva las últimas 200. */
export class AlmacenTrazas {
  private readonly almacen: AlmacenJson<Traza>

  constructor(private readonly dir: string, alGuardar?: (id: string, nuevo: Traza | undefined, previo: Traza | undefined) => void) {
    this.almacen = new AlmacenJson<Traza>(dir, 0o600, alGuardar)
    this.resumenes = this.almacen.resumidor(resumir)
  }

  /** Resúmenes de todas las trazas; solo se vuelven a leer las que cambiaron. */
  private readonly resumenes: () => Promise<ResumenTraza[]>

  /**
   * Incorpora una traza de otra computadora si aún no está aquí (las trazas no cambian una vez terminadas). Una que ya está no se
   * reescribe, y con el almacén lleno no entra una más antigua que todas las que se conservan: ya se podó aquí y volvía en cada arranque.
   */
  async fusionar(remota: Traza): Promise<boolean> {
    if (await this.almacen.leer(remota.id)) return false
    const todas = await this.resumenes()
    if (todas.length >= MAX_TRAZAS && todas.every((r) => r.inicio >= remota.inicio)) return false
    let cambio = false
    await this.almacen.actualizar(remota.id, (local) => {
      if (local) return local
      cambio = true
      return remota
    })
    if (cambio) await this.podar()
    return cambio
  }

  async guardar(t: Traza): Promise<void> {
    await this.almacen.actualizar(t.id, () => t)
    await this.podar()
  }

  /**
   * Conserva las `MAX_TRAZAS` de inicio más reciente. Por fecha del archivo no: la hidratación las reescribía al arrancar y la
   * poda borraba justo la traza más nueva.
   */
  private async podar(): Promise<void> {
    const todas = await this.resumenes()
    if (todas.length <= MAX_TRAZAS) return
    for (const { id } of [...todas].sort((a, b) => a.inicio - b.inicio).slice(0, todas.length - MAX_TRAZAS)) await this.almacen.actualizar(id, () => undefined)
  }

  obtener(id: string): Promise<Traza | undefined> {
    return this.almacen.leer(id)
  }

  async eliminar(id: string): Promise<void> {
    await this.almacen.actualizar(id, () => undefined)
  }

  /** Resúmenes de las trazas más recientes primero. */
  async listar(limite = 50): Promise<ResumenTraza[]> {
    const trazas = await this.resumenes()
    return [...trazas].sort((a, b) => b.inicio - a.inicio).slice(0, limite).map((r) => ({ ...r, uso: { ...r.uso } })) // copias: la caché no se toca desde fuera
  }
}
