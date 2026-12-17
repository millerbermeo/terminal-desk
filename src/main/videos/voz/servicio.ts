import { readFile, rm } from 'node:fs/promises'
import { argsVozA48k } from '@shared/videos-ffmpeg'
import { VOCES, vozRespaldo, type AjustesVideos, type ConfigVoz, type EstadoVoz, type ProveedorVoz } from '@shared/videos'
import { escribirEntero, huella, type CacheVideos } from '../cache'
import { ffmpeg } from '../ffmpeg'
import { duracionWav, type MotorVoz } from './proveedor'
import type { VozAzure } from './azure'
import type { VozKokoro } from './kokoro'
import type { VozPiper } from './piper'

/** La persona aún no aceptó enviar la narración al servicio en línea. La interfaz lo pide con un aviso; la IA, con un diálogo. */
export class SinConsentimiento extends Error {
  readonly codigo = 'VOZ_SIN_CONSENTIMIENTO'
  constructor() {
    super('Para usar una voz que envía el texto fuera de este equipo (Azure Speech, o Kokoro en otra máquina) hay que aceptar antes que el texto de la narración salga hacia ese servicio (Videos → Ajustes → Voz).')
  }
}

export interface VozGenerada {
  /** WAV PCM 48 kHz mono en la caché. */
  ruta: string
  ms: number
  proveedor: ProveedorVoz
  voz: string
  /** Se usó el respaldo sin conexión: por qué. */
  aviso?: string
}

/**
 * Narraciones con caché por huella (texto + proveedor + voz + velocidad): solo se regenera lo que cambió. Si Azure falla y el
 * respaldo está activado, se usa piper con la voz equivalente y se avisa. Kokoro no tiene respaldo: si falla tras sus reintentos, el
 * montaje se detiene con el motivo (piper solo tiene voces de hombre: Dora saldría con otra voz sin que nadie lo pidiera).
 */
export class ServicioVoz {
  constructor(
    private readonly cache: CacheVideos,
    readonly azure: VozAzure,
    readonly piper: VozPiper,
    readonly kokoro: VozKokoro,
    private readonly ajustes: () => Promise<AjustesVideos>
  ) {}

  private motor(p: ProveedorVoz): MotorVoz {
    return p === 'kokoro' ? this.kokoro : p === 'azure' ? this.azure : this.piper
  }

  /** ¿Ese proveedor manda el texto fuera de este equipo? (Azure siempre; Kokoro si `KOKORO_URL` es de otra máquina). */
  externo(p: ProveedorVoz): boolean {
    return this.motor(p).externo
  }

  async estado(): Promise<EstadoVoz> {
    const a = await this.ajustes()
    return {
      kokoro: await this.kokoro.estado(),
      azure: { clave: !!(await this.azure.clave()), region: await this.azure.regionActual(), aceptado: a.envioExternoAceptado },
      piper: { binario: this.piper.binarioListo(), voces: this.piper.vocesListas() }
    }
  }

  private async sintetizar(texto: string, voz: ConfigVoz, signal?: AbortSignal): Promise<VozGenerada> {
    const clave = huella({ v: 2, t: texto.replace(/\s+/g, ' ').trim(), p: voz.proveedor, voz: voz.voz, s: voz.velocidad })
    const ruta = this.cache.ruta('voz', clave, '.wav')
    if (await this.cache.tomar(ruta)) return { ruta, ms: duracionWav(await readFile(ruta)), proveedor: voz.proveedor, voz: voz.voz }
    const motor = this.motor(voz.proveedor)
    if (motor.externo && !(await this.ajustes()).envioExternoAceptado) throw new SinConsentimiento()
    const d = await motor.disponible(voz.voz)
    if (!d.ok) throw new Error(d.motivo)
    await escribirEntero(ruta, async (parcial) => {
      const crudo = `${parcial}.crudo.wav`
      try {
        // La velocidad ya la aplica el motor (prosody / length_scale): aquí solo se pasa a 48 kHz y se quitan los silencios de los bordes.
        await motor.sintetizar(texto, voz, crudo, signal)
        await ffmpeg(argsVozA48k(crudo, parcial), signal ? { signal } : {})
      } finally {
        await rm(crudo, { force: true })
      }
    })
    return { ruta, ms: duracionWav(await readFile(ruta)), proveedor: voz.proveedor, voz: voz.voz }
  }

  async generar(texto: string, voz: ConfigVoz, signal?: AbortSignal): Promise<VozGenerada> {
    if (!VOCES.some((v) => v.id === voz.voz && v.proveedor === voz.proveedor)) throw new Error(`La voz ${voz.voz} no es de ${voz.proveedor}.`)
    try {
      return await this.sintetizar(texto, voz, signal)
    } catch (err) {
      // Sin consentimiento no se cae al respaldo en silencio: la persona tiene que decidir (aceptar o elegir la voz sin conexión).
      if (err instanceof SinConsentimiento || signal?.aborted || voz.proveedor !== 'azure' || !(await this.ajustes()).respaldoSinConexion) throw err
      const respaldo: ConfigVoz = { proveedor: 'piper', voz: vozRespaldo(voz.voz), velocidad: voz.velocidad }
      const r = await this.sintetizar(texto, respaldo, signal)
      return { ...r, aviso: `La voz en línea no estuvo disponible (${(err as Error).message}); se usó la voz sin conexión «${respaldo.voz}».` }
    }
  }
}
