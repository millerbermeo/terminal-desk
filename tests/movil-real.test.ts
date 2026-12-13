import { tmpdir } from 'node:os'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

/**
 * Contra un Android de verdad (mejor un emulador: escribe, gira la pantalla y abre Ajustes). Se omite salvo que se pida:
 * `ODESK_MOVIL_REAL=emulator-5554 pnpm exec vitest run tests/movil-real.test.ts`
 */
const SERIE = process.env.ODESK_MOVIL_REAL
vi.mock('electron', () => ({
  app: {},
  nativeImage: { createFromBuffer: (b: Buffer) => ({ isEmpty: () => b.readUInt32BE(0) !== 0x89504e47, getSize: () => ({ width: b.readUInt32BE(16), height: b.readUInt32BE(20) }), resize: () => ({ getSize: () => ({ width: 1, height: 1 }), toJPEG: () => b }), toJPEG: () => b }) }
}))
const { MovilIA } = await import('../src/main/movil')
const { DiarioAjustes, OrigenAndroid } = await import('../src/main/videos/origenes/android')
const { infoMedio } = await import('../src/main/videos/ffmpeg')

describe.skipIf(!SERIE)('Android real', () => {
  const dir = mkdtempSync(join(tmpdir(), 'movil-real-'))
  const m = new MovilIA(dir)
  const usar = async (n: string, e: Record<string, unknown> = {}): Promise<string> => (await m.ejecutar(n, { dispositivo: SERIE, ...e })).texto
  const sh = (comando: string): Promise<string> => usar('movil_shell', { comando })
  /** El campo de texto de la pantalla: su ref y su valor. */
  const campo = async (): Promise<{ ref: string; valor: string }> => {
    const t = await usar('movil_instantanea')
    const l = t.split('\n').find((x) => x.includes('- textbox'))
    if (!l) throw new Error(`No hay campo de texto:\n${t}`)
    return { ref: /\[ref=(e\d+)\]/.exec(l)![1]!, valor: /valor=("(?:[^"\\]|\\.)*")/.exec(l) ? (JSON.parse(/valor=("(?:[^"\\]|\\.)*")/.exec(l)![1]!) as string) : '' }
  }

  beforeAll(async () => {
    await usar('movil_tecla', { tecla: 'despertar' })
    await sh('wm dismiss-keyguard; am force-stop com.android.settings')
  }, 60_000)
  afterAll(async () => {
    await sh('settings put system user_rotation 0; settings put system accelerometer_rotation 1; am force-stop com.android.settings').catch(() => undefined)
    rmSync(dir, { recursive: true, force: true })
  })

  it('escribe tal cual los caracteres especiales y vacía el campo antes', async () => {
    await sh('am start -W -a android.settings.APP_SEARCH_SETTINGS')
    await usar('movil_esperar', { segundos: 3 })
    // Sin palabras: el teclado del teléfono las corrige por su cuenta.
    for (const texto of ['100% de 50%s y %d', `7'8"9\\0 $9 & (2) ~ * ; | <3> #1`, 'x'.repeat(110), 'fin']) {
      await usar('movil_escribir', { ref: (await campo()).ref, texto, limpiar: true })
      expect((await campo()).valor).toBe(texto)
    }
  }, 180_000)

  it('con la pantalla girada usa las medidas giradas', async () => {
    await sh('settings put system accelerometer_rotation 0; settings put system user_rotation 1')
    await usar('movil_esperar', { segundos: 2 })
    const [, ancho, alto] = /pantalla (\d+)×(\d+)/.exec(await usar('movil_instantanea'))!.map(Number)
    expect(ancho).toBeGreaterThan(alto!)
    await usar('movil_tocar', { x: ancho! - 40, y: Math.round(alto! / 2) })
    await sh('settings put system user_rotation 0')
  }, 60_000)

  it('abrir una app no cambia el giro automático', async () => {
    await sh('settings put system accelerometer_rotation 0')
    expect(await usar('movil_abrir_app', { paquete: 'com.android.settings' })).toContain('Primer plano: com.android.settings/')
    expect((await sh('settings get system accelerometer_rotation')).trim()).toBe('0')
  }, 60_000)

  it('un cierre inesperado se avisa una vez, no en las acciones siguientes', async () => {
    await usar('movil_abrir_app', { paquete: 'com.android.settings' })
    await sh('am crash com.android.settings')
    await usar('movil_esperar', { segundos: 2 })
    await usar('movil_abrir_app', { paquete: 'com.android.settings' })
    const r = await usar('movil_tecla', { tecla: 'inicio' })
    expect(r).not.toContain('crash')
  }, 60_000)

  it('un enlace con la palabra «error» no se da por fallido', async () => {
    expect(await usar('movil_abrir_app', { enlace: 'https://localhost/error/1' })).toContain('Abierta https://localhost/error/1')
  }, 60_000)

  it('Videos graba la pantalla girada, con sus toques, y deja el teléfono como estaba', async () => {
    const archivo = join(dir, 'restaurar-telefono.json')
    await sh('settings put system show_touches 0; settings put system accelerometer_rotation 0; settings put system user_rotation 1')
    await usar('movil_abrir_app', { paquete: 'com.android.settings' })
    const o = new OrigenAndroid({ diario: new DiarioAjustes(archivo), observarMovil: (cb) => m.observar(cb), valoresSensibles: async () => [] }, SERIE)
    const { descripcion } = await o.iniciar(dir)
    const [, ancho, alto] = /(\d+)×(\d+)/.exec(descripcion)!.map(Number)
    expect(ancho).toBeGreaterThan(alto!)
    expect(Object.keys(JSON.parse(readFileSync(archivo, 'utf8')))).toEqual([SERIE])
    await usar('movil_tocar', { x: 1200, y: 540 })
    await usar('movil_esperar', { segundos: 2 })
    const r = await o.detener()
    expect(await infoMedio(r.archivos[0]!)).toMatchObject({ ancho, alto })
    const toque = r.eventos.find((e) => e.tipo === 'toque')!
    expect(toque.x).toBeCloseTo(0.5, 1)
    expect(toque.y).toBeCloseTo(0.5, 1)
    expect(JSON.parse(readFileSync(archivo, 'utf8'))).toEqual({})
    expect((await sh('settings get system show_touches; ls /sdcard/odesk-video-* 2>/dev/null | wc -l')).split(/\s+/).slice(0, 2)).toEqual(['0', '0'])
    await sh('settings put system user_rotation 0')
  }, 120_000)

  it('capturas e información', async () => {
    expect(await usar('movil_captura')).toContain('1080×2400')
    expect(await usar('movil_info')).toContain('ro.build.version.release=')
  }, 60_000)
})
