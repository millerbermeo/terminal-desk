import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { ID_PROYECTO_ARRANQUE } from '@shared/arranque'
import type { AjusteNgrok } from '@shared/ngrok'

type Datos = Record<string, Record<string, AjusteNgrok>>

const limpio = (v: unknown): AjusteNgrok | undefined => {
  const o = v as Partial<AjusteNgrok> | null
  if (!o || typeof o.cuentaId !== 'string' || !o.cuentaId) return undefined
  return { cuentaId: o.cuentaId, exponer: o.exponer === true, ...(typeof o.dominio === 'string' && o.dominio ? { dominio: o.dominio } : {}) }
}

/**
 * Qué cuenta de ngrok usa cada servicio y si se expone, solo en ESTE equipo (`~/.odesk-agent/ngrok/servicios.json`): por
 * proyecto y comando de arranque. No guarda secretos (solo el id de la cuenta). Un archivo dañado se trata como vacío y se
 * aparta al escribir encima, para no perder los ajustes en silencio sin dejar rastro.
 */
export class AjustesNgrok {
  private cola: Promise<unknown> = Promise.resolve()

  constructor(private readonly ruta: string) {}

  private async leer(): Promise<Datos> {
    let texto: string
    try {
      texto = await readFile(this.ruta, 'utf8')
    } catch {
      return {}
    }
    try {
      const d = JSON.parse(texto) as unknown
      if (!d || typeof d !== 'object') return {}
      const out: Datos = {}
      for (const [p, porComando] of Object.entries(d as Record<string, unknown>)) {
        if (!ID_PROYECTO_ARRANQUE.test(p) || !porComando || typeof porComando !== 'object') continue
        for (const [c, a] of Object.entries(porComando as Record<string, unknown>)) {
          const l = limpio(a)
          if (l) (out[p] ??= {})[c] = l
        }
      }
      return out
    } catch {
      await rename(this.ruta, `${this.ruta}.danado-${Date.now()}`).catch(() => undefined)
      return {}
    }
  }

  async deProyecto(proyectoId: string): Promise<Record<string, AjusteNgrok>> {
    return (await this.leer())[proyectoId] ?? {}
  }

  async de(proyectoId: string, comandoId: string): Promise<AjusteNgrok | undefined> {
    return (await this.leer())[proyectoId]?.[comandoId]
  }

  /** Guarda el ajuste de un servicio; `null` lo quita. */
  fijar(proyectoId: string, comandoId: string, ajuste: AjusteNgrok | null): Promise<void> {
    const r = this.cola.then(async () => {
      const d = await this.leer()
      const p = { ...(d[proyectoId] ?? {}) }
      if (ajuste) p[comandoId] = ajuste
      else delete p[comandoId]
      if (Object.keys(p).length) d[proyectoId] = p
      else delete d[proyectoId]
      await mkdir(dirname(this.ruta), { recursive: true, mode: 0o700 })
      const tmp = `${this.ruta}.${process.pid}.tmp`
      await writeFile(tmp, JSON.stringify(d, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
      await rename(tmp, this.ruta)
    })
    this.cola = r.catch(() => undefined)
    return r
  }
}
