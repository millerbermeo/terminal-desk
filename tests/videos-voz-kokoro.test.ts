import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AJUSTES_VIDEOS_POR_DEFECTO, VOCES, VOZ_POR_DEFECTO } from '../src/shared/videos'
import { validarVoz, vozDelNarrador } from '../src/shared/videos-guion'
import { cifrasEnLetras, enteroEnLetras, prepararTextoVoz } from '../src/shared/videos-voz-texto'
import { CacheVideos } from '../src/main/videos/cache'
import { configKokoro, KOKORO_URL_POR_DEFECTO, VozKokoro } from '../src/main/videos/voz/kokoro'
import { duracionWav } from '../src/main/videos/voz/proveedor'
import { ServicioVoz } from '../src/main/videos/voz/servicio'
import type { VozAzure } from '../src/main/videos/voz/azure'
import type { VozPiper } from '../src/main/videos/voz/piper'
import { direccionApagada, KokoroFalso } from './kokoro-falso'

describe('cifras en palabras (español)', () => {
  it.each([
    ['Tienes 15 % de descuento', 'Tienes quince por ciento de descuento'],
    ['Sube al 15%.', 'Sube al quince por ciento.'],
    ['Baja un 20\u00a0% (espacio duro)', 'Baja un veinte por ciento (espacio duro)'],
    ['Hay 1.500 productos', 'Hay mil quinientos productos'],
    ['Cuesta 1.500,25 pesos', 'Cuesta mil quinientos coma veinticinco pesos'],
    ['3,5 estrellas', 'tres coma cinco estrellas'],
    ['3,05 segundos', 'tres coma cero cinco segundos'],
    ['Vale 3.14', 'Vale tres punto catorce'],
    ['Pulsa 1 botón', 'Pulsa un botón'],
    ['Paso 1.', 'Paso uno.'],
    ['1 de cada 10 personas', 'uno de cada diez personas'],
    ['En 21 días o 31 días', 'En veintiún días o treinta y un días'],
    ['101 dálmatas', 'ciento un dálmatas'],
    ['Desde 2026', 'Desde dos mil veintiséis'],
    ['1.000.000 de usuarios', 'un millón de usuarios'],
    ['21.000 descargas', 'veintiún mil descargas'],
    ['Agente 007', 'Agente cero cero siete'],
    ['¿Cuántos clientes? ¡25!', '¿Cuántos clientes? ¡veinticinco!'],
    ['Abre la v2 y la versión 1.2.3', 'Abre la v2 y la versión 1.2.3'],
    ['Añade la canción de Peña, ¿sí? ¡Ojalá!', 'Añade la canción de Peña, ¿sí? ¡Ojalá!']
  ])('%s', (texto, dicho) => {
    expect(cifrasEnLetras(texto)).toBe(dicho)
  })

  it('cantidades grandes y bordes', () => {
    expect(enteroEnLetras(0)).toBe('cero')
    expect(enteroEnLetras(100)).toBe('cien')
    expect(enteroEnLetras(100_000)).toBe('cien mil')
    expect(enteroEnLetras(1_000_000_000)).toBe('mil millones')
    expect(enteroEnLetras(2_000_001)).toBe('dos millones uno')
    expect(enteroEnLetras(999_999_999_999)).toBe('novecientos noventa y nueve mil novecientos noventa y nueve millones novecientos noventa y nueve mil novecientos noventa y nueve')
    // Más de 12 cifras (un código, un teléfono con prefijo): cifra a cifra.
    expect(cifrasEnLetras('1234567890123')).toBe('uno dos tres cuatro cinco seis siete ocho nueve cero uno dos tres')
  })

  it('solo el español pasa las cifras a palabras; todo se limpia de espacios', () => {
    expect(prepararTextoVoz('  Hola\n\n 2  ', 'e')).toBe('Hola dos')
    expect(prepararTextoVoz('Hello 5 apples', 'a')).toBe('Hello 5 apples')
  })
})

describe('voz del narrador: una sola lista y validación', () => {
  it('por defecto Alex (Kokoro), y Dora disponible', () => {
    expect(VOZ_POR_DEFECTO).toEqual({ proveedor: 'kokoro', voz: 'em_alex', velocidad: 1 })
    expect(VOCES.filter((v) => v.proveedor === 'kokoro').map((v) => [v.id, v.nombre])).toEqual([
      ['em_alex', 'Hombre (Alex)'],
      ['ef_dora', 'Mujer (Dora)']
    ])
  })

  it('sin voz usa Alex; una permitida se usa; otra da un error claro', () => {
    expect(vozDelNarrador(undefined)).toEqual(VOZ_POR_DEFECTO)
    expect(vozDelNarrador('')).toEqual(VOZ_POR_DEFECTO)
    expect(vozDelNarrador('ef_dora')).toEqual({ proveedor: 'kokoro', voz: 'ef_dora', velocidad: 1 })
    expect(vozDelNarrador('es_MX-ald-medium')).toEqual({ proveedor: 'piper', voz: 'es_MX-ald-medium', velocidad: 1 })
    expect(() => vozDelNarrador('em_santa')).toThrow(/«em_santa» no está permitida.*em_alex \(Hombre \(Alex\)\).*ef_dora \(Mujer \(Dora\)\)/)
    expect(() => vozDelNarrador(42)).toThrow(/de tipo number no está permitida/)
  })

  it('el guion y «Escuchar» solo aceptan voces de la lista y de su proveedor', () => {
    expect(validarVoz({ proveedor: 'kokoro', voz: 'ef_dora', velocidad: 1 })).toEqual({ proveedor: 'kokoro', voz: 'ef_dora', velocidad: 1 })
    expect(() => validarVoz({ proveedor: 'kokoro', voz: 'em_santa', velocidad: 1 })).toThrow(/em_santa» no está permitida para kokoro.*em_alex/)
    expect(() => validarVoz({ proveedor: 'kokoro', voz: 'es-MX-JorgeNeural', velocidad: 1 })).toThrow(/no está permitida para kokoro/)
    // Las voces de antes siguen valiendo: los videos ya hechos no se rompen.
    expect(() => validarVoz({ proveedor: 'azure', voz: 'es-MX-JorgeNeural', velocidad: 1 })).not.toThrow()
    expect(() => validarVoz({ proveedor: 'piper', voz: 'es_MX-ald-medium', velocidad: 1 })).not.toThrow()
  })
})

describe('KOKORO_URL', () => {
  it('por defecto, la voz de este equipo (la que instala Odesk; sin gestor, la dirección de siempre)', () => {
    expect(configKokoro({})).toEqual({ url: KOKORO_URL_POR_DEFECTO, externo: false, propia: true })
    expect(configKokoro({ KOKORO_URL: '  ' })).toMatchObject({ propia: true })
    expect(configKokoro({ KOKORO_URL: 'http://localhost:9000/', KOKORO_API_KEY: ' k1 ' })).toEqual({ url: 'http://localhost:9000', externo: false, clave: 'k1' })
    expect(configKokoro({ KOKORO_URL: 'http://[::1]:8880' })).toMatchObject({ externo: false })
  })

  it('en otra máquina: https obligatorio (salvo para pruebas) y cuenta como envío fuera del equipo', () => {
    expect(configKokoro({ KOKORO_URL: 'https://voz.ejemplo.com/kokoro/' })).toEqual({ url: 'https://voz.ejemplo.com/kokoro', externo: true })
    expect(configKokoro({ KOKORO_URL: 'http://192.168.1.20:8880' }).error).toMatch(/http hacia otra máquina \(192\.168\.1\.20\).*sin cifrar/)
    expect(configKokoro({ KOKORO_URL: 'http://192.168.1.20:8880', ODESK_PERMITIR_HTTP: '1' }).error).toBeUndefined()
  })

  it('direcciones que no sirven', () => {
    expect(configKokoro({ KOKORO_URL: 'no es una url' }).error).toMatch(/no es una dirección válida/)
    expect(configKokoro({ KOKORO_URL: 'ftp://127.0.0.1' }).error).toMatch(/http:\/\/ o https:\/\//)
    const conClave = configKokoro({ KOKORO_URL: 'https://yo:secreto@voz.ejemplo.com' })
    expect(conClave.error).toMatch(/KOKORO_API_KEY/)
    expect(conClave.url).not.toContain('secreto')
  })
})

describe('VozKokoro contra un servicio imitado', () => {
  const falso = new KokoroFalso()
  let dir = ''
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'kokoro-'))
    falso.peticiones = []
    falso.fallos = []
    falso.voces = ['em_alex', 'ef_dora', 'em_santa', 'af_heart']
    falso.clave = undefined
    await falso.iniciar()
  })
  afterEach(async () => {
    await falso.parar()
    rmSync(dir, { recursive: true, force: true })
  })
  const motor = (env: NodeJS.ProcessEnv = {}): VozKokoro => new VozKokoro({ config: () => configKokoro({ KOKORO_URL: falso.url, ...env }), pausasMs: [0, 0] })

  it('Alex: pide un WAV entero en español con los datos de la documentación', async () => {
    const salida = join(dir, 'a.wav')
    await motor().sintetizar('Hola, mundo.', VOZ_POR_DEFECTO, salida)
    expect(falso.habladas).toHaveLength(1)
    const p = falso.habladas[0]!
    expect(p.cuerpo).toEqual({ model: 'kokoro', input: 'Hola, mundo.', voice: 'em_alex', response_format: 'wav', speed: 1, stream: false, lang_code: 'e' })
    expect(p.cabeceras['content-type']).toBe('application/json')
    expect(p.cabeceras.authorization).toBeUndefined()
    expect(readFileSync(salida).toString('ascii', 0, 4)).toBe('RIFF')
  })

  it('Dora, con velocidad y la clave del servicio (Authorization: Bearer)', async () => {
    falso.clave = 'clave-de-prueba'
    await motor({ KOKORO_API_KEY: 'clave-de-prueba' }).sintetizar('Bienvenida.', { proveedor: 'kokoro', voz: 'ef_dora', velocidad: 1.25 }, join(dir, 'd.wav'))
    const p = falso.habladas[0]!
    expect(p.cuerpo).toMatchObject({ voice: 'ef_dora', speed: 1.25 })
    expect(p.cabeceras.authorization).toBe('Bearer clave-de-prueba')
  })

  it('tildes, ñ, ¿ ¡ y números llegan bien (UTF-8) y las cifras, en palabras', async () => {
    await motor().sintetizar('Añade 3 canciones de Peña: ¿están las 1.500? ¡Sí, el 15 %!', VOZ_POR_DEFECTO, join(dir, 't.wav'))
    expect(falso.habladas[0]!.cuerpo.input).toBe('Añade tres canciones de Peña: ¿están las mil quinientos? ¡Sí, el quince por ciento!')
  })

  it('reintenta los fallos pasajeros (503, 429) y sale bien', async () => {
    falso.fallos = [
      { status: 503, cuerpo: '{"detail":{"error":"server_error","message":"ocupado"}}' },
      { status: 429, cuerpo: 'despacio' }
    ]
    const salida = join(dir, 'r.wav')
    await motor().sintetizar('Hola.', VOZ_POR_DEFECTO, salida)
    expect(falso.habladas).toHaveLength(3)
    expect(duracionWav(readFileSync(salida))).toBeGreaterThan(200)
  })

  it('tres fallos seguidos: error claro, sin audio', async () => {
    falso.fallos = Array.from({ length: 3 }, () => ({ status: 500, cuerpo: '{"detail":{"error":"processing_error","message":"Fallo interno"}}' }))
    await expect(motor().sintetizar('Hola.', VOZ_POR_DEFECTO, join(dir, 'x.wav'))).rejects.toThrow(/falló 3 veces seguidas \(respondió HTTP 500: Fallo interno\).*no se generó sin voz/)
    expect(falso.habladas).toHaveLength(3)
  })

  it('lo que no se arregla reintentando falla a la primera: voz que el servicio no tiene, clave, otro servicio', async () => {
    falso.voces = ['ef_dora']
    await expect(motor().sintetizar('Hola.', VOZ_POR_DEFECTO, join(dir, 'v.wav'))).rejects.toThrow(/Kokoro \(http:\/\/127\.0\.0\.1:\d+\) rechazó la petición \(HTTP 400\): Voice 'em_alex' not found/)
    expect(falso.habladas).toHaveLength(1)

    falso.voces = ['em_alex']
    falso.clave = 'otra'
    await expect(motor().sintetizar('Hola.', VOZ_POR_DEFECTO, join(dir, 'c.wav'))).rejects.toThrow(/pide una clave válida: define KOKORO_API_KEY/)
    expect(falso.habladas).toHaveLength(2)

    falso.clave = undefined
    falso.fallos = [{ status: 200, cuerpo: '<html>hola</html>', tipo: 'text/html' }]
    await expect(motor().sintetizar('Hola.', VOZ_POR_DEFECTO, join(dir, 'h.wav'))).rejects.toThrow(/no devolvió un audio WAV \(text\/html/)
    expect(falso.habladas).toHaveLength(3)
  })

  it('servicio apagado: tres intentos y un mensaje que dice qué hacer', async () => {
    const apagada = await direccionApagada()
    const m = new VozKokoro({ config: () => configKokoro({ KOKORO_URL: apagada }), pausasMs: [0, 0] })
    await expect(m.sintetizar('Hola.', VOZ_POR_DEFECTO, join(dir, 'z.wav'))).rejects.toThrow(
      new RegExp(`Kokoro \\(${apagada.replace(/\./g, '\\.')}\\) falló 3 veces seguidas \\(no hay nada escuchando.*docker ps`)
    )
  })

  it('cancelar corta en el acto', async () => {
    const c = new AbortController()
    c.abort()
    await expect(motor().sintetizar('Hola.', VOZ_POR_DEFECTO, join(dir, 'k.wav'), c.signal)).rejects.toThrow()
    expect(falso.habladas).toHaveLength(0)
  })

  it('estado para Ajustes: responde, le faltan voces, pide clave o está apagado', async () => {
    expect(await motor().estado()).toEqual({ url: falso.url, externo: false, clave: false, responde: true })
    falso.voces = ['em_alex']
    expect(await motor().estado()).toMatchObject({ responde: true, motivo: 'Al servicio le faltan las voces: ef_dora.' })
    falso.clave = 'x'
    expect((await motor().estado()).motivo).toMatch(/KOKORO_API_KEY/)
    const apagada = await direccionApagada()
    const e = await new VozKokoro({ config: () => configKokoro({ KOKORO_URL: apagada }) }).estado()
    expect(e).toMatchObject({ responde: false })
    expect(e.motivo).toMatch(/No responde: no hay nada escuchando/)
  })
})

describe('ServicioVoz con Kokoro (ffmpeg real)', () => {
  const falso = new KokoroFalso()
  let dir = ''
  let piperUsado = 0
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'kokoro-voz-'))
    falso.peticiones = []
    piperUsado = 0
    await falso.iniciar()
  })
  afterEach(async () => {
    await falso.parar()
    rmSync(dir, { recursive: true, force: true })
  })
  const servicio = (url: string): ServicioVoz => {
    const piper = { proveedor: 'piper', externo: false, disponible: async () => ({ ok: true }), sintetizar: async () => void piperUsado++ } as unknown as VozPiper
    const azure = { proveedor: 'azure', externo: true } as unknown as VozAzure
    const kokoro = new VozKokoro({ config: () => configKokoro({ KOKORO_URL: url }), pausasMs: [0, 0] })
    return new ServicioVoz(new CacheVideos(join(dir, 'cache')), azure, piper, kokoro, async () => ({ ...AJUSTES_VIDEOS_POR_DEFECTO, respaldoSinConexion: true }))
  }

  it('guion largo: un WAV a 48 kHz con la duración real de la voz, y la segunda vez sale de la caché', async () => {
    const frase = 'En este paso abrimos la ventana de facturación, elegimos al cliente y revisamos que el importe sea correcto. '
    const largo = frase.repeat(17).trim()
    expect(largo.length).toBeGreaterThan(1800)
    const v = servicio(falso.url)
    const r = await v.generar(largo, VOZ_POR_DEFECTO)
    expect(r.proveedor).toBe('kokoro')
    const wav = readFileSync(r.ruta)
    expect(wav.readUInt32LE(24)).toBe(48_000)
    const esperado = String(falso.habladas[0]!.cuerpo.input).length * falso.msPorCaracter
    expect(Math.abs(r.ms - esperado)).toBeLessThan(60)
    await v.generar(largo, VOZ_POR_DEFECTO)
    expect(falso.habladas).toHaveLength(1)
  })

  it('Kokoro apagado: falla con el motivo y NO cae a piper aunque el respaldo esté activo', async () => {
    const v = servicio(await direccionApagada())
    await expect(v.generar('Hola.', { proveedor: 'kokoro', voz: 'ef_dora', velocidad: 1 })).rejects.toThrow(/Kokoro .* falló 3 veces/)
    expect(piperUsado).toBe(0)
  })

  it('una voz que no es de la lista no se pide', async () => {
    await expect(servicio(falso.url).generar('Hola.', { proveedor: 'kokoro', voz: 'em_santa', velocidad: 1 })).rejects.toThrow(/no es de kokoro/)
    expect(falso.habladas).toHaveLength(0)
  })
})
