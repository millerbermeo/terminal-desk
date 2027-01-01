import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { identidad } from '../src/main/compilaciones/procesos'
import { Registro } from '../src/main/registro'
import { contextoSeguro, MAX_MENSAJE, MAX_STACK, sanear, type EntradaRegistro } from '../src/shared/registro'

describe('sanear: lo que no debe salir del equipo', () => {
  it('quita la carpeta personal y los nombres de usuario de las rutas', () => {
    expect(sanear('Error en /home/ana/dev/app/src/x.ts:3', 500, '/home/ana')).toBe('Error en ~/dev/app/src/x.ts:3')
    expect(sanear('at /home/pedro/proyecto/a.js', 500)).toBe('at /home/~/proyecto/a.js')
    expect(sanear('at /Users/maria/code/a.js y C:\\Users\\Luis\\app\\b.js', 500)).toBe('at /Users/~/code/a.js y C:\\Users\\~\\app\\b.js')
  })
  it('oculta tokens, claves y contraseñas con forma conocida', () => {
    const t = sanear('Authorization: Bearer abcdefghijklmnop1234 · ghp_abcdefghijklmnopqrstuvwx · sk-abcdefghijklmnopqrstuv · GOCSPX-abc_DEF-123 · password=hunter2secret · https://ana:clave@host.com/x', 800)
    for (const secreto of ['abcdefghijklmnop1234', 'ghp_abcdefghijklmnopqrstuvwx', 'sk-abcdefghijklmnopqrstuv', 'abc_DEF-123', 'hunter2secret', 'ana:clave']) expect(t).not.toContain(secreto)
    expect(t).toContain('Bearer ***')
  })
  it('oculta también claves de AWS, GitHub (nuevas), GitLab, npm, Slack, Google, Stripe, privadas y las de una URL de base de datos', () => {
    const secretos = [
      'AKIA' + 'ABCDEFGHIJKLMNOP',
      'github_pat_' + '11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyz0123456789',
      'glpat-' + 'abcdefghij0123456789',
      'npm_' + 'abcdefghijklmnopqrstuvwxyz0123456789',
      'xoxb-' + '123456789012-abcdefghijkl',
      'AIza' + 'SyA1234567890abcdefghijklmnopqrstuv',
      'sk_live_' + 'abcdefghijklmnopqrstuvwx'
    ]
    const t = sanear(`fallo con ${secretos.join(' y ')} fin`, 2000)
    for (const s of secretos) expect(t, s).not.toContain(s.slice(-12))
    expect(t).toMatch(/fin$/)
    expect(sanear('conectar a postgres://ana:clave1234@db:5432/x y redis://:otraclave@cache', 500)).toBe('conectar a postgres://***@db:5432/x y redis://***@cache')
    expect(sanear('Authorization: Basic YW5hOmNsYXZl', 500)).not.toContain('YW5hOmNsYXZl')
    expect(sanear('antes -----BEGIN RSA PRIVATE KEY-----\nMIIabc\nxyz\n-----END RSA PRIVATE KEY----- después', 500)).toBe('antes [clave privada] después')
  })
  it('nunca pasa del máximo que admite el servidor, ni deja medio emoji, ni tarda con un volcado enorme', () => {
    expect(sanear('x'.repeat(5000), MAX_MENSAJE).length).toBeLessThanOrEqual(MAX_MENSAJE)
    expect(sanear('palabra '.repeat(5000), MAX_STACK).length).toBeLessThanOrEqual(MAX_STACK)
    expect(sanear('😀'.repeat(200), 64)).toMatch(/^(😀)*\uFFFD?…\[recortado\]$/u)
    expect(sanear('roto \uD83D aquí', 100)).toBe('roto \uFFFD aquí')
    const t0 = performance.now()
    for (const c of ['a', 'a.', 'eyJ-', 'token=']) sanear(c.repeat(2_000_000), MAX_STACK)
    expect(performance.now() - t0).toBeLessThan(1500)
  })
  it('oculta un JWT y recorta lo largo', () => {
    expect(sanear('token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.firmafirmafirma', 300)).not.toContain('eyJhbGci')
    const largo = sanear('x'.repeat(5000), 100)
    expect(largo.length).toBeLessThan(130)
    expect(largo.endsWith('[recortado]')).toBe(true)
  })
  it('acepta Error y valores raros', () => {
    expect(sanear(new Error('falló'), 100)).toBe('Error: falló')
    expect(sanear(undefined, 100)).toBe('')
    expect(sanear(42, 100)).toBe('42')
  })
  it('el contexto solo lleva escalares y sin rutas personales', () => {
    expect(contextoSeguro({ celdas: 4, ok: true, ruta: '/home/ana/x', obj: { a: 1 }, fn: () => 1 }, '/home/ana')).toEqual({ celdas: 4, ok: true, ruta: '~/x' })
  })
})

async function entorno(extra: { falla?: () => boolean; ahora?: () => number; dir?: string; subir?: (lote: EntradaRegistro[]) => Promise<void>; rechazado?: (err: unknown) => boolean } = {}) {
  const dir = extra.dir ?? (await mkdtemp(join(tmpdir(), 'registro-')))
  const subidos: EntradaRegistro[][] = []
  const r = new Registro({
    archivo: join(dir, 'logs', 'app.log'),
    carpetaPendientes: join(dir, 'logs', 'pendientes'),
    ...(extra.rechazado ? { rechazado: extra.rechazado } : {}),
    subir: async (lote) => {
      if (extra.falla?.()) throw new Error('sin sesión')
      await extra.subir?.(lote)
      subidos.push(lote)
    },
    version: '1.0.0',
    plataforma: 'linux',
    casa: '/home/ana',
    contexto: () => ({ electron: '44' }),
    ...(extra.ahora ? { ahora: extra.ahora } : {}),
    esperaErrorMs: 5,
    cadaMs: 20
  })
  return { r, dir, subidos }
}
const evento = (m = 'falló algo') => ({ level: 'error' as const, source: 'main', kind: 'prueba', message: m, stack: 'Error\n  at /home/ana/app/a.js:1' })

describe('Registro: archivo y cola de subida', () => {
  it('anota en el archivo sin datos personales, y sube el lote con su contexto', async () => {
    const { r, dir, subidos } = await entorno()
    r.registrar(evento('Falló /home/ana/proyecto'))
    await r.vaciar()
    await r.asentar()
    expect(subidos).toHaveLength(1)
    expect(subidos[0]![0]).toMatchObject({ level: 'error', source: 'main', kind: 'prueba', message: 'Falló ~/proyecto', context: { electron: '44' } })
    expect(subidos[0]![0]!.stack).toContain('~/app/a.js')
    const archivo = await readFile(join(dir, 'logs', 'app.log'), 'utf8')
    expect(archivo).toMatch(/ERROR \[main\/prueba\] Falló ~\/proyecto/)
    expect(archivo).not.toContain('/home/ana')
    expect(r.pendientes()).toBe(0)
  })

  it('si no se puede subir (sin sesión), se queda en cola y se reintenta; nunca lanza', async () => {
    let falla = true
    const { r, subidos } = await entorno({ falla: () => falla })
    r.registrar(evento('a'))
    await expect(r.vaciar()).resolves.toBeUndefined()
    expect(r.pendientes()).toBe(1)
    expect(subidos).toHaveLength(0)
    falla = false
    await r.vaciar()
    expect(subidos).toHaveLength(1)
    expect(r.pendientes()).toBe(0)
  })

  it('la cola sobrevive a un cierre: la siguiente vez se recupera y se sube', async () => {
    const a = await entorno({ falla: () => true })
    a.r.registrar(evento('se quedó sin subir'))
    await a.r.vaciar()
    await a.r.asentar()
    // «reinicio»: otra instancia sobre los mismos archivos
    const subidos: EntradaRegistro[][] = []
    const b = new Registro({ archivo: join(a.dir, 'logs', 'app.log'), carpetaPendientes: join(a.dir, 'logs', 'pendientes'), subir: async (l) => void subidos.push(l), version: '1', plataforma: 'linux', cadaMs: 10_000 })
    await b.iniciar()
    await b.vaciar()
    b.detener()
    expect(subidos.flat().map((e) => e.message)).toEqual(['se quedó sin subir'])
  })

  it('una ráfaga del mismo error no inunda: pasadas 3 repeticiones seguidas se descartan', async () => {
    let t = 1_000_000
    const { r, subidos } = await entorno({ ahora: () => t })
    for (let i = 0; i < 50; i++) r.registrar(evento('bucle de render'))
    await r.vaciar()
    expect(subidos.flat()).toHaveLength(3)
    t += 11_000 // pasó la ventana: vuelve a contar
    r.registrar(evento('bucle de render'))
    await r.vaciar()
    expect(subidos.flat()).toHaveLength(4)
  })

  it('sube por lotes de 50 y acota la cola a 200', async () => {
    const { r, subidos } = await entorno({ falla: () => false })
    for (let i = 0; i < 260; i++) r.registrar({ ...evento(`distinto ${i}`) })
    expect(r.pendientes()).toBe(200) // los más antiguos se descartan
    await r.vaciar()
    expect(subidos.map((l) => l.length)).toEqual([50, 50, 50, 50])
  })

  it('rota el archivo al pasar de 2 MB', async () => {
    const { r, dir } = await entorno()
    await writeFile(join(dir, 'logs-previo'), '')
    r.registrar(evento('primero'))
    await r.asentar()
    const archivo = join(dir, 'logs', 'app.log')
    await writeFile(archivo, 'x'.repeat(2 * 1024 * 1024 + 10))
    r.registrar(evento('después de rotar'))
    await r.asentar()
    expect(await readFile(`${archivo}.1`, 'utf8')).toMatch(/^x+/)
    expect(await readFile(archivo, 'utf8')).toContain('después de rotar')
  })

  it('un suceso que el servidor rechaza no deja a los demás sin subir: se descarta solo ese', async () => {
    const llegados: string[] = []
    const { r } = await entorno({
      rechazado: (err) => (err as Error).message === '400',
      subir: async (lote) => {
        if (lote.some((e) => e.message === 'malo')) throw new Error('400')
        llegados.push(...lote.map((e) => e.message))
      }
    })
    for (const m of ['a', 'b', 'malo', 'c', 'd']) r.registrar(evento(m))
    await r.vaciar()
    expect(llegados).toEqual(['a', 'b', 'c', 'd'])
    expect(r.pendientes()).toBe(0)
  })

  it('lo que se anota mientras se sube no borra de la cola nada sin enviar', async () => {
    const llegados: string[] = []
    let primera = true
    const b = await entorno({
      subir: async (lote) => {
        if (primera) {
          primera = false
          for (let i = 0; i < 60; i++) b.r.registrar(evento(`durante ${i}`)) // la cola pasa de 200 y se recorta por delante
        }
        llegados.push(...lote.map((e) => e.message))
      }
    })
    for (let i = 0; i < 200; i++) b.r.registrar(evento(`antes ${i}`))
    await b.r.vaciar()
    // Se recortaron los 60 más antiguos: 50 iban en el lote que se estaba enviando y 10 se pierden por el tope; ninguno más.
    expect(llegados).toHaveLength(250)
    expect(new Set(llegados).size).toBe(250)
    for (let i = 0; i < 60; i++) expect(llegados).toContain(`durante ${i}`)
  })

  it('una ráfaga deja dicho cuántas veces más pasó', async () => {
    let t = 1_000_000
    const { r, subidos } = await entorno({ ahora: () => t })
    for (let i = 0; i < 50; i++) r.registrar(evento('bucle'))
    await r.vaciar()
    expect(subidos.flat().map((e) => e.context?.repetidos)).toEqual([undefined, undefined, 47])
    for (let i = 0; i < 5; i++) r.registrar(evento('bucle')) // sigue, con lo anterior ya subido
    t += 11_000
    r.registrar(evento('bucle'))
    await r.vaciar()
    expect(subidos.flat().at(-1)!.context).toMatchObject({ repetidosAntes: 5 })
  })

  it('lo anotado antes de terminar de leer la cola de la vez anterior no se pierde (el arranque registra enseguida)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'registro-'))
    await mkdir(join(dir, 'logs'), { recursive: true })
    // Formato de versiones anteriores: un solo archivo con la lista.
    await writeFile(join(dir, 'logs', 'pendientes.json'), JSON.stringify([{ level: 'warn', source: 'main', kind: 'x', message: 'de la vez anterior', at: 5 }]))
    const { r, subidos } = await entorno({ dir })
    // 'warn': un 'error' programa la subida enseguida y, con el equipo cargado, se adelantaba a la lectura de la cola vieja.
    r.registrar({ ...evento('al arrancar'), level: 'warn' })
    await r.iniciar()
    await r.vaciar()
    await r.asentar()
    r.detener()
    expect(subidos.flat().map((e) => e.message)).toEqual(['de la vez anterior', 'al arrancar'])
    expect(await readdir(join(dir, 'logs'))).toEqual(['app.log', 'pendientes'])
    expect(await readdir(join(dir, 'logs', 'pendientes'))).toEqual([])
  })

  it('con dos Odesk abiertos cada uno sube lo suyo; lo del que se cerró lo adopta el siguiente', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'registro-'))
    const cola = join(dir, 'logs', 'pendientes')
    await mkdir(cola, { recursive: true })
    const otro = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'])
    const suceso = (message: string) => ({ level: 'warn', source: 'main', kind: 'x', message, at: 5 })
    await writeFile(join(cola, `${otro.pid}-aa.json`), JSON.stringify({ dueno: await identidad(otro.pid), entradas: [suceso('del otro')] }))
    const a = await entorno({ dir })
    await a.r.iniciar()
    await a.r.vaciar()
    a.r.detener()
    expect(a.subidos).toEqual([])
    const fin = new Promise((r) => otro.on('exit', r))
    otro.kill('SIGKILL')
    await fin
    const b = await entorno({ dir })
    await b.r.iniciar()
    await b.r.vaciar()
    b.r.detener()
    expect(b.subidos.flat().map((e) => e.message)).toEqual(['del otro'])
  })

  it('en pausa (se están moviendo los datos de la cuenta) ni escribe ni sube; al reanudar sigue', async () => {
    const { r, dir, subidos } = await entorno()
    await r.pausar()
    r.registrar(evento('durante el cambio'))
    await r.vaciar()
    await r.asentar()
    expect(subidos).toEqual([])
    await expect(readdir(join(dir, 'logs'))).rejects.toThrow()
    r.reanudar()
    await r.vaciar()
    expect(subidos.flat().map((e) => e.message)).toEqual(['durante el cambio'])
  })
})
