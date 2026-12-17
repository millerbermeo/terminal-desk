import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ConfigVoz } from '../src/shared/videos'
import { configKokoro, VozKokoro } from '../src/main/videos/voz/kokoro'
import { KokoroLocal } from '../src/main/videos/voz/kokoro-local'
import { duracionWav } from '../src/main/videos/voz/proveedor'

/**
 * La voz Kokoro de este equipo DE VERDAD (opt-in, descarga ~1,5 GB la primera vez):
 *   ODESK_KOKORO_REAL=<carpeta> pnpm exec vitest run tests/videos-kokoro-real.test.ts
 * Instala uv + Kokoro-FastAPI + Python + dependencias + modelo en <carpeta> (se reutiliza si ya está), arranca el servidor y narra
 * con Alex y Dora. `ODESK_KOKORO_SALIDA=<carpeta>` guarda los WAV para escucharlos o transcribirlos.
 */
const DIR = process.env.ODESK_KOKORO_REAL

describe.skipIf(!DIR)('voz Kokoro de este equipo, de verdad', () => {
  it('instala, arranca y narra con Alex y Dora', async () => {
    const g = new KokoroLocal({ dir: DIR as string, automatico: async () => true, registrar: (n, t, m) => console.log(`[${n}] ${t}: ${m}`) })
    const inicio = Date.now()
    const reloj = setInterval(() => {
      void g.estado().then((e) => console.log(`${Math.round((Date.now() - inicio) / 1000)} s · ${e.fase} · ${e.paso ?? ''} ${e.progreso !== undefined ? `${Math.round(e.progreso * 100)} %` : ''}`))
    }, 10_000)
    try {
      await g.instalar()
    } finally {
      clearInterval(reloj)
    }
    const e = await g.estado()
    console.log(`Instalada en ${Math.round((Date.now() - inicio) / 1000)} s; ocupa ${((e.bytes ?? 0) / 1e9).toFixed(2)} GB`)
    expect(e.fase, e.motivo).toBe('instalada')

    const voz = new VozKokoro({ config: () => configKokoro({}), local: g })
    const salida = process.env.ODESK_KOKORO_SALIDA ?? join(DIR as string, 'prueba')
    mkdirSync(salida, { recursive: true })
    const texto = '¡Hola! Soy la voz del narrador. ¿Empezamos? Tienes 1.500 productos, 3,5 estrellas y el 15 % de descuento en 21 días. Añade la canción de Peña.'
    for (const id of ['em_alex', 'ef_dora']) {
      const t0 = Date.now()
      const ruta = join(salida, `${id}.wav`)
      await voz.sintetizar(texto, { proveedor: 'kokoro', voz: id, velocidad: 1 } satisfies ConfigVoz, ruta)
      const ms = duracionWav(readFileSync(ruta))
      console.log(`${id}: ${ms} ms de audio en ${Date.now() - t0} ms`)
      expect(ms).toBeGreaterThan(5000)
    }
    expect(await voz.estado()).toMatchObject({ responde: true, local: { fase: 'en-marcha' } })
    await g.cerrar()
    expect((await g.estado()).fase).toBe('instalada')
  }, 40 * 60_000)
})
