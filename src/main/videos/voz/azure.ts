import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ConfigVoz } from '@shared/videos'
import type { Cifrador } from '../../github/token'
import { escaparXml, ritmoSsml, type MotorVoz } from './proveedor'

/**
 * Voz en línea: Azure AI Speech (servicio oficial de Microsoft, mismas voces neuronales que Edge: `es-MX-JorgeNeural`…). El nivel
 * gratuito F0 da 500 000 caracteres al mes. Se usa la API REST documentada con la clave de la persona.
 * No se usa el endpoint de «Leer en voz alta» de Edge: desde 2026 exige un token ofuscado pensado para bloquear clientes no oficiales.
 * La clave se guarda cifrada con el llavero del sistema (`safeStorage`); sin llavero seguro solo vive en memoria. También
 * `AZURE_SPEECH_KEY` + `AZURE_SPEECH_REGION` en el entorno.
 */
export class VozAzure implements MotorVoz {
  readonly proveedor = 'azure' as const
  readonly externo = true
  private enMemoria?: string

  constructor(
    private readonly dir: string,
    private readonly cifrador: Cifrador,
    private readonly region: () => Promise<string>
  ) {}

  private get archivo(): string {
    return join(this.dir, 'voz-azure.json')
  }

  async clave(): Promise<string | undefined> {
    if (process.env.AZURE_SPEECH_KEY) return process.env.AZURE_SPEECH_KEY
    if (this.enMemoria) return this.enMemoria
    if (!existsSync(this.archivo) || !this.cifrador.disponible()) return undefined
    try {
      const j = JSON.parse(await readFile(this.archivo, 'utf8')) as { cifrada?: string }
      return j.cifrada ? this.cifrador.descifrar(j.cifrada) : undefined
    } catch {
      return undefined
    }
  }

  async fijarClave(clave: string | null): Promise<{ persistida: boolean }> {
    if (!clave) {
      this.enMemoria = undefined
      await rm(this.archivo, { force: true })
      return { persistida: true }
    }
    const limpia = clave.trim()
    if (!/^[A-Za-z0-9]{20,100}$/.test(limpia)) throw new Error('Esa no parece una clave de Azure Speech (32 u 84 caracteres alfanuméricos).')
    if (!this.cifrador.disponible()) {
      this.enMemoria = limpia
      return { persistida: false }
    }
    await mkdir(this.dir, { recursive: true })
    await writeFile(this.archivo, JSON.stringify({ cifrada: this.cifrador.cifrar(limpia) }), { mode: 0o600 })
    this.enMemoria = undefined
    return { persistida: true }
  }

  async regionActual(): Promise<string> {
    return process.env.AZURE_SPEECH_REGION || (await this.region())
  }

  async disponible(): Promise<{ ok: true } | { ok: false; motivo: string }> {
    return (await this.clave()) ? { ok: true } : { ok: false, motivo: 'Falta la clave de Azure Speech (Videos → Ajustes → Voz). El nivel gratuito F0 basta.' }
  }

  async sintetizar(texto: string, voz: ConfigVoz, salida: string, signal?: AbortSignal): Promise<void> {
    const clave = await this.clave()
    if (!clave) throw new Error('Falta la clave de Azure Speech.')
    const region = await this.regionActual()
    const idioma = /^[a-z]{2}-[A-Z]{2}/.exec(voz.voz)?.[0] ?? 'es-MX'
    const ssml = `<speak version='1.0' xml:lang='${idioma}'><voice name='${voz.voz}'><prosody rate='${ritmoSsml(voz.velocidad)}'>${escaparXml(texto)}</prosody></voice></speak>`
    const r = await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
      method: 'POST',
      headers: {
        'Ocp-Apim-Subscription-Key': clave,
        'Content-Type': 'application/ssml+xml',
        'X-Microsoft-OutputFormat': 'riff-48khz-16bit-mono-pcm',
        'User-Agent': 'OdeskCode-Videos'
      },
      body: ssml,
      ...(signal ? { signal } : {})
    })
    if (!r.ok) {
      const motivo =
        r.status === 401 ? 'la clave no es válida o no es de esa región' : r.status === 429 ? 'se alcanzó el límite de Azure (cuota del mes o peticiones por minuto)' : r.status === 400 ? 'la voz no existe en esa región' : `HTTP ${r.status}`
      throw new Error(`Azure Speech rechazó la petición: ${motivo}.`)
    }
    const b = Buffer.from(await r.arrayBuffer())
    if (b.length < 100) throw new Error('Azure Speech devolvió un audio vacío.')
    await writeFile(salida, b)
  }
}
