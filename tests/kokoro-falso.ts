import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

/** WAV PCM 16 bits mono con un tono (no silencio: `argsVozA48k` recorta el silencio de los bordes). */
export function wavTono(ms: number, muestreo = 24_000): Buffer {
  const n = Math.round((ms / 1000) * muestreo)
  const datos = Buffer.alloc(n * 2)
  for (let i = 0; i < n; i++) datos.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 220 * i) / muestreo) * 0.3 * 32767), i * 2)
  const c = Buffer.alloc(44)
  c.write('RIFF', 0, 'ascii')
  c.writeUInt32LE(36 + datos.length, 4)
  c.write('WAVE', 8, 'ascii')
  c.write('fmt ', 12, 'ascii')
  c.writeUInt32LE(16, 16)
  c.writeUInt16LE(1, 20)
  c.writeUInt16LE(1, 22)
  c.writeUInt32LE(muestreo, 24)
  c.writeUInt32LE(muestreo * 2, 28)
  c.writeUInt16LE(2, 32)
  c.writeUInt16LE(16, 34)
  c.write('data', 36, 'ascii')
  c.writeUInt32LE(datos.length, 40)
  return Buffer.concat([c, datos])
}

export interface PeticionKokoro {
  metodo: string
  ruta: string
  cabeceras: IncomingHttpHeaders
  cuerpo: Record<string, unknown>
}

/**
 * Imitación de Kokoro-FastAPI con lo que dicen su `schemas.py`, su router y `core/auth.py`: `POST /v1/audio/speech` (WAV a 24 kHz),
 * `GET /v1/audio/voices`, errores `{detail:{error,message,type}}` y `Authorization: Bearer` si tiene `clave`. La voz dura
 * `msPorCaracter` por carácter del texto (a velocidad 1), así las pruebas saben cuánto tiene que durar.
 */
export class KokoroFalso {
  peticiones: PeticionKokoro[] = []
  /** Respuestas forzadas para las próximas peticiones de voz; después, audio normal. */
  fallos: { status: number; cuerpo: string; tipo?: string }[] = []
  voces = ['em_alex', 'ef_dora', 'em_santa', 'af_heart']
  msPorCaracter = 50
  clave?: string
  url = ''
  private server?: Server

  get habladas(): PeticionKokoro[] {
    return this.peticiones.filter((p) => p.ruta === '/v1/audio/speech')
  }

  async iniciar(): Promise<string> {
    this.server = createServer((req, res) => {
      const trozos: Buffer[] = []
      req.on('data', (t: Buffer) => trozos.push(t))
      req.on('end', () => {
        const texto = Buffer.concat(trozos).toString('utf8')
        const cuerpo = texto ? (JSON.parse(texto) as Record<string, unknown>) : {}
        this.peticiones.push({ metodo: req.method ?? '', ruta: req.url ?? '', cabeceras: req.headers, cuerpo })
        const json = (status: number, j: unknown): void => {
          res.writeHead(status, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify(j))
        }
        if (this.clave && req.headers.authorization !== `Bearer ${this.clave}`)
          return json(401, { detail: { error: 'unauthorized', message: 'A valid API key is required', type: 'authentication_error' } })
        if (req.method === 'GET' && req.url === '/v1/audio/voices') return json(200, { voices: this.voces.map((id) => ({ id, name: id })), default_voice: 'af_heart' })
        if (req.method !== 'POST' || req.url !== '/v1/audio/speech') return json(404, { detail: 'Not Found' })
        const f = this.fallos.shift()
        if (f) {
          res.writeHead(f.status, { 'Content-Type': f.tipo ?? 'application/json' })
          return res.end(f.cuerpo)
        }
        const voz = String(cuerpo.voice)
        if (!this.voces.includes(voz))
          return json(400, { detail: { error: 'validation_error', message: `Voice '${voz}' not found. Available voices: ${this.voces.join(', ')}`, type: 'invalid_request_error' } })
        const ms = Math.max(300, (String(cuerpo.input).length * this.msPorCaracter) / Number(cuerpo.speed ?? 1))
        res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Disposition': 'attachment; filename=speech.wav' })
        res.end(wavTono(ms))
      })
    })
    await new Promise<void>((ok) => this.server!.listen(0, '127.0.0.1', ok))
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`
    return this.url
  }

  async parar(): Promise<void> {
    await new Promise<void>((ok) => (this.server ? this.server.close(() => ok()) : ok()))
    this.server = undefined
  }
}

/** Una dirección donde no escucha nadie (el servicio de voz apagado). */
export async function direccionApagada(): Promise<string> {
  const f = new KokoroFalso()
  const url = await f.iniciar()
  await f.parar()
  return url
}
