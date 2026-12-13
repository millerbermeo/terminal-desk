import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { EventoAgente } from '@shared/core/agente'
import type { Nucleo as TipoNucleo } from '../src/main/core/index'
import type { ejecutarEnProceso as TipoEjecutarEnProceso, ProcesosCli as TipoProcesosCli } from '../src/main/core/proceso-cli'
import type { OpcionesEjecucion } from '../src/main/core/suscripcion'
import { ServidorFalso } from './servidor-falso'

// `claude` falso MULTI-TURNO (como el real con entrada stream-json): atiende todos los mensajes del usuario y las peticiones de control
// mientras su stdin siga abierto. El texto del mensaje decide qué hace: LENTO (tarda 4 s, se puede interrumpir) y BUCLE (muchos pasos).
// Cada línea recibida se anota en FALSO_VOLCADO con el pid, para comprobar qué proceso atendió qué.
const FALSO = String.raw`#!/usr/bin/env node
const fs = require('node:fs')
const path = require('node:path')
const a = process.argv.slice(2)
const dir = process.env.CLAUDE_CONFIG_DIR || path.join(process.env.HOME, '.claude')
if (a[0] === 'auth' && a[1] === 'status') {
  console.log(JSON.stringify({ loggedIn: fs.existsSync(path.join(dir, 'sesion')), authMethod: 'claude.ai', email: 'a@x.com' }))
  process.exit(0)
}
const anota = (o) => fs.appendFileSync(process.env.FALSO_VOLCADO, JSON.stringify({ pid: process.pid, ...o }) + '\n')
const l = (o) => console.log(JSON.stringify(o))
const i = a.indexOf('--resume')
const reanuda = i >= 0 ? a[i + 1] : null
const sid = reanuda || process.env.FALSO_SID || 'cli-' + process.pid
let entrada = ''
let pendiente = null // turno en marcha: { temporizador }
let acum = { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 0 }
let iniciado = false
const vistos = new Set()
let fantasma = false
let satura = 0 // turnos seguidos que se cortan por contexto saturado
anota({ arranque: true, reanuda, args: a, env: { checkpoints: process.env.CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING } })

// Como el CLI real: si ya no tiene la conversación lo dice al arrancar, sin leer nada, y sale.
if (reanuda === 'borrada') {
  l({ type: 'result', subtype: 'error_during_execution', is_error: true, num_turns: 0, session_id: reanuda, usage: {}, modelUsage: {}, errors: ['No conversation found with session ID: ' + reanuda] })
  process.stderr.write('No conversation found with session ID: ' + reanuda + '\\n')
  process.exit(1)
}

// Consulta de un solo uso (resumen/título): JSON y fin.
if (a.includes('--no-session-persistence')) {
  let t = ''
  process.stdin.on('data', (d) => (t += d))
  process.stdin.on('end', () => {
    anota({ consulta: true, texto: t.slice(0, 80) })
    console.log(JSON.stringify({ is_error: false, result: 'Título de prueba.', modelUsage: { 'claude-haiku-5-5': { inputTokens: 10, outputTokens: 5, costUSD: 0.0001 } } }))
    process.exit(0)
  })
} else if (!a.includes('--input-format')) {
  // Sin permisos por stdio (preguntas laterales): el mensaje llega como texto plano y el proceso responde una vez.
  process.stdin.on('data', (d) => (entrada += d))
  process.stdin.on('end', () => {
    anota({ usuario: entrada, uuid: null })
    l({ type: 'system', subtype: 'init', session_id: sid, model: 'claude-haiku-5-5' })
    paso('respuesta lateral')
    resultado(false)
  })
} else {
  process.stdin.on('data', (d) => {
    entrada += d
    let n
    while ((n = entrada.indexOf('\n')) >= 0) {
      const linea = entrada.slice(0, n)
      entrada = entrada.slice(n + 1)
      if (linea.trim()) recibir(JSON.parse(linea))
    }
  })
  process.stdin.on('end', () => process.exit(0))
}

function resultado(error) {
  acum.inputTokens += 5; acum.outputTokens += 2; acum.cacheReadInputTokens += 1000; acum.costUSD += 0.01
  l({ type: 'result', subtype: error ? 'error_during_execution' : 'success', is_error: Boolean(error), session_id: sid, ...(error ? {} : { result: 'ok' }), usage: { input_tokens: 5, cache_read_input_tokens: 1000, output_tokens: 2 }, modelUsage: { 'claude-sonnet-5-5': { ...acum, contextWindow: 1000000 } } })
}
function paso(texto) {
  l({ type: 'assistant', session_id: sid, parent_tool_use_id: null, message: { model: 'claude-sonnet-5-5', usage: { input_tokens: 5, cache_read_input_tokens: 1000, output_tokens: 2 }, content: [{ type: 'text', text: texto }] } })
}
function recibir(m) {
  if (!iniciado) { iniciado = true; l({ type: 'system', subtype: 'init', session_id: sid, model: 'claude-sonnet-5-5' }) }
  if (m.type === 'user') {
    const texto = typeof m.message.content === 'string' ? m.message.content : ''
    anota({ usuario: texto, uuid: m.uuid ?? null })
    // como el real: un uuid ya visto se ignora en silencio, y con --replay-user-messages repite el mensaje al tomarlo
    if (m.uuid && vistos.has(m.uuid)) return
    if (m.uuid) vistos.add(m.uuid)
    // MUDO: no lo toma nunca (ni eco ni salida). COMPACTA: trabaja 2,5 s (saca avisos) antes de tomarlo
    // MUDO1: solo el primer proceso no lo toma (el reintento en otro proceso sí)
    if (texto.includes('MUDO1')) {
      const marca = process.env.FALSO_VOLCADO + '.mudo1'
      if (!fs.existsSync(marca)) { fs.writeFileSync(marca, ''); return }
    } else if (texto.includes('MUDO')) return
    // COLGADO: toma el mensaje, da un paso y se queda callado (API que no responde), también en los procesos que reanuden (marca
    // .siempre). COLGADO1: solo el primer proceso se cuelga
    const siempre = process.env.FALSO_VOLCADO + '.siempre'
    if (texto.includes('COLGADO') && !texto.includes('COLGADO1')) fs.writeFileSync(siempre, '')
    if (texto.includes('COLGADO') || fs.existsSync(siempre)) {
      const marca = process.env.FALSO_VOLCADO + '.colgado1'
      if (!texto.includes('COLGADO1') || !fs.existsSync(marca)) {
        if (texto.includes('COLGADO1')) fs.writeFileSync(marca, '')
        l({ type: 'user', uuid: m.uuid, session_id: sid, message: m.message }); paso('empiezo')
        return
      }
    }
    // SATURA<n>: este turno y los siguientes, hasta n, terminan como el CLI real cuando el contexto se llena nada más compactar
    const saturado = /SATURA(\d)/.exec(texto)
    if (saturado) satura = Number(saturado[1])
    if (satura > 0) {
      satura--
      const aviso = 'Autocompact is thrashing: the context refilled to the limit within 3 turns of the previous compact, 3 times in a row.'
      l({ type: 'user', uuid: m.uuid, session_id: sid, message: m.message }); paso('trabajando')
      l({ type: 'assistant', session_id: sid, parent_tool_use_id: null, message: { model: '<synthetic>', usage: { input_tokens: 0, output_tokens: 0 }, content: [{ type: 'text', text: aviso }] } })
      acum.inputTokens += 5; acum.outputTokens += 2; acum.cacheReadInputTokens += 1000; acum.costUSD += 0.01
      l({ type: 'result', subtype: 'success', is_error: true, session_id: sid, result: aviso, usage: { input_tokens: 5, output_tokens: 2 }, modelUsage: { 'claude-sonnet-5-5': { ...acum, contextWindow: 1000000 } } })
      return
    }
    if (texto.includes('COMPACTA')) {
      const aviso = setInterval(() => l({ type: 'system', subtype: 'status', session_id: sid }), 300)
      setTimeout(() => { clearInterval(aviso); l({ type: 'user', uuid: m.uuid, session_id: sid, message: m.message }); paso('compactado'); resultado(false) }, 2500)
      return
    }
    // FANTASMA: deja pendiente un turno que el CLI abre solo (p. ej. al acabar una tarea en segundo plano) y que sale justo antes de tomar el siguiente mensaje
    if (texto.includes('FANTASMA')) fantasma = true
    else if (fantasma) { fantasma = false; paso('turno espontáneo'); resultado(false) }
    if (a.includes('--replay-user-messages')) l({ type: 'user', uuid: m.uuid, session_id: sid, message: m.message })
    if (texto.includes('LENTO')) {
      paso('empiezo')
      pendiente = setTimeout(() => { pendiente = null; paso('terminé'); resultado(false) }, 4000)
    } else if (texto.includes('BUCLE')) {
      for (let k = 0; k < 10; k++) paso('paso ' + k)
      resultado(false)
    } else {
      paso('hecho: ' + texto.slice(-20)); resultado(false)
    }
    return
  }
  if (m.type === 'control_request') {
    const sub = m.request.subtype
    anota({ control: sub })
    const ok = (response) => l({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response } })
    if (sub === 'interrupt') {
      if (pendiente) { clearTimeout(pendiente); pendiente = null; resultado(true) }
      ok({ still_queued: [] })
    } else if (sub === 'side_question') ok({ response: 'RESP-LATERAL: ' + m.request.question, synthetic: false })
    else if (sub === 'get_context_usage') ok({ totalTokens: 30000, maxTokens: 1000000, percentage: 3, categories: [{ name: 'System prompt', tokens: 3600, kind: 'used' }, { name: 'Messages', tokens: 400, kind: 'used' }, { name: 'Autocompact buffer', tokens: 33000, kind: 'buffer' }, { name: 'Free space', tokens: 900000, kind: 'free' }] })
    else if (sub === 'rewind_files') ok({ canRewind: true, filesChanged: ['/p/a.txt', '/p/b.txt'] })
    else ok({})
  }
}
`

let home: string
let volcado: string
let Nucleo: new () => TipoNucleo
let ejecutarEnProceso: typeof TipoEjecutarEnProceso
let ProcesosCli: typeof TipoProcesosCli
const nucleos: TipoNucleo[] = []

type Linea = { pid: number; arranque?: boolean; reanuda?: string | null; args?: string[]; usuario?: string; uuid?: string | null; control?: string; consulta?: boolean; env?: { checkpoints?: string } }
const lineas = async (): Promise<Linea[]> =>
  (await readFile(volcado, 'utf8').catch(() => ''))
    .split('\n')
    .filter(Boolean)
    .map((x) => JSON.parse(x))
const esperar = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

const opciones = (extra: Partial<OpcionesEjecucion> = {}, senal = new AbortController().signal): { o: OpcionesEjecucion; eventos: EventoAgente['tipo'][] } => {
  const eventos: EventoAgente['tipo'][] = []
  const o: OpcionesEjecucion = { prompt: 'hola', cwd: home, autonomia: 'preguntar', verificaciones: [], senal, alEvento: (e) => void eventos.push(e.tipo), ...extra }
  return { o, eventos }
}

beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), 'home-persistente-'))
  vi.stubEnv('HOME', home)
  vi.stubEnv('CLAUDE_CONFIG_DIR', '')
  vi.stubEnv('ODESK_SIN_CAVEMAN', '1')
  const bin = join(home, 'bin')
  await mkdir(bin)
  await writeFile(join(bin, 'claude'), FALSO)
  await chmod(join(bin, 'claude'), 0o755)
  vi.stubEnv('PATH', `${bin}:${process.env.PATH}`)
  volcado = join(home, 'volcado.jsonl')
  vi.stubEnv('FALSO_VOLCADO', volcado)
  vi.stubEnv('ODESK_MAX_PASOS', '4')
  vi.stubEnv('ODESK_ESPERA_ECO_S', '1')
  await mkdir(join(home, '.claude'), { recursive: true })
  await writeFile(join(home, '.claude', 'sesion'), '')
  const proyecto = join(home, 'proyecto')
  await mkdir(proyecto)
  await mkdir(join(home, '.odesk-agent'))
  const srv = await new ServidorFalso([{ id: 'p1', nombre: 'P', ruta: proyecto }]).iniciar()
  srv.apuntar()
  ;({ Nucleo } = await import('../src/main/core/index'))
  ;({ ejecutarEnProceso, ProcesosCli } = await import('../src/main/core/proceso-cli'))
  await srv.entrar()
})

afterAll(() => {
  for (const n of nucleos) n.cerrar()
})

describe('proceso persistente del CLI', () => {
  it('atiende varios mensajes con el mismo proceso, sin --resume ni nuevo arranque', async () => {
    await writeFile(volcado, '')
    const pool = new ProcesosCli(4, 60_000)
    const a = await ejecutarEnProceso(pool, 'c1', opciones({ prompt: 'uno', mensajeId: '11111111-1111-4111-8111-111111111111' }).o)
    const b = await ejecutarEnProceso(pool, 'c1', opciones({ prompt: 'dos' }).o)
    expect(a.resultado).toMatchObject({ estado: 'completado' })
    expect(b.resultado).toMatchObject({ estado: 'completado' })
    const l = await lineas()
    expect(l.filter((x) => x.arranque)).toHaveLength(1)
    expect(l.filter((x) => x.usuario).map((x) => x.pid)).toEqual([l[0]!.pid, l[0]!.pid])
    expect(l.find((x) => x.usuario === 'uno')?.uuid).toBe('11111111-1111-4111-8111-111111111111') // el CLI conoce el id (para deshacer cambios)
    expect(l[0]!.env?.checkpoints).toBe('true')
    expect(l[0]!.args).toEqual(expect.arrayContaining(['--input-format', 'stream-json', '--permission-prompt-tool', 'stdio', '--tools']))
    pool.cerrarTodos()
  })

  it('una conversación que el CLI ya borró sigue en una nueva, con un solo intento de reanudar', async () => {
    await writeFile(volcado, '')
    await writeFile(join(home, '.odesk-agent', 'sesiones-cli.json'), JSON.stringify({ vieja: 'borrada' }))
    process.env.ODESK_SIN_TITULO = '1' // el título se pide por detrás y su arranque se colaría en la prueba siguiente
    const nucleo = new Nucleo()
    nucleos.push(nucleo)
    const eventos: EventoAgente[] = []
    await new Promise<void>((ok) => void nucleo.ejecutar({ prompt: 'sigue con aquello', proyectoId: 'p1', sesionId: 'vieja' }, (e) => (eventos.push(e), e.tipo === 'fin' && ok())))
    expect(eventos.find((e) => e.tipo === 'fin')).toMatchObject({ resultado: { estado: 'completado' } })
    expect((await lineas()).filter((x) => x.arranque && x.args?.includes('--input-format')).map((x) => x.reanuda)).toEqual(['borrada', null])
    delete process.env.ODESK_SIN_TITULO
  })

  it('un cambio de configuración lanza otro proceso y reanuda la sesión', async () => {
    await writeFile(volcado, '')
    const pool = new ProcesosCli(4, 60_000)
    const a = await ejecutarEnProceso(pool, 'c2', opciones({ prompt: 'uno', modelo: 'haiku' }).o)
    await ejecutarEnProceso(pool, 'c2', opciones({ prompt: 'dos', modelo: 'opus', reanudar: a.sesionCli }).o)
    const l = await lineas()
    const arranques = l.filter((x) => x.arranque)
    expect(arranques).toHaveLength(2)
    expect(arranques[0]!.pid).not.toBe(arranques[1]!.pid)
    expect(arranques[1]!.reanuda).toBe(a.sesionCli)
    pool.cerrarTodos()
  })

  it('lo que el CLI emite antes de tomar el mensaje (un turno que abrió solo) no se cuela en el turno siguiente', async () => {
    await writeFile(volcado, '')
    const pool = new ProcesosCli(4, 60_000)
    await ejecutarEnProceso(pool, 'c-eco', opciones({ prompt: 'FANTASMA' }).o)
    const textos: string[] = []
    const r = await ejecutarEnProceso(pool, 'c-eco', opciones({ prompt: 'dos', alEvento: (e) => void (e.tipo === 'texto' && textos.push(String(e.texto))) }).o)
    expect(r.resultado).toMatchObject({ estado: 'completado', pasos: 1 })
    expect(textos).toEqual(['hecho: dos'])
    expect((await lineas()).find((x) => x.arranque)?.args).toContain('--replay-user-messages')
    pool.cerrarTodos()
  })

  it('si el CLI no toma el mensaje (ni eco ni salida), el turno termina con error en vez de quedarse esperando', async () => {
    const pool = new ProcesosCli(4, 60_000)
    const t0 = Date.now()
    const r = await ejecutarEnProceso(pool, 'c-mudo', opciones({ prompt: 'MUDO' }).o)
    expect(r.resultado.estado).toBe('error')
    expect(r.resultado.error).toMatch(/no tomó el mensaje/)
    expect(Date.now() - t0).toBeLessThan(8000)
    pool.cerrarTodos()
  })

  it('una continuación automática sin eco se reenvía una vez en un proceso nuevo, con otro uuid', async () => {
    await writeFile(volcado, '')
    const pool = new ProcesosCli(4, 60_000)
    const r = await ejecutarEnProceso(pool, 'c-mudo1', opciones({ prompt: 'MUDO1 continúa', omitirInicio: true, mensajeId: 'u-cont' }).o)
    expect(r.resultado.estado).toBe('completado')
    const l = await lineas()
    expect(l.filter((x) => x.arranque)).toHaveLength(2)
    const uuids = l.filter((x) => x.usuario).map((x) => x.uuid)
    expect(uuids).toHaveLength(2)
    expect(uuids[0]).toBe('u-cont')
    expect(uuids[1]).not.toBe('u-cont')
    pool.cerrarTodos()
  })

  it('el primer envío de un turno sin eco se reenvía una vez con otro uuid y vuelve a emitir `inicio` con él (para deshacer)', async () => {
    await writeFile(volcado, '')
    await rm(volcado + '.mudo1', { force: true })
    const pool = new ProcesosCli(4, 60_000)
    const inicios: (string | undefined)[] = []
    const r = await ejecutarEnProceso(pool, 'c-mudo-1o', opciones({ prompt: 'MUDO1 primero', mensajeId: 'u-primero', alEvento: (e) => void (e.tipo === 'inicio' && inicios.push((e as { mensajeId?: string }).mensajeId)) }).o)
    expect(r.resultado.estado).toBe('completado')
    const l = await lineas()
    expect(l.filter((x) => x.arranque)).toHaveLength(2)
    const uuids = l.filter((x) => x.usuario).map((x) => x.uuid)
    expect(uuids[0]).toBe('u-primero')
    expect(uuids[1]).not.toBe('u-primero')
    expect(inicios).toEqual(['u-primero', uuids[1]])
    pool.cerrarTodos()
  })

  it('si el reintento tampoco tiene eco, el turno termina con error (solo un reintento)', async () => {
    await writeFile(volcado, '')
    const pool = new ProcesosCli(4, 60_000)
    const r = await ejecutarEnProceso(pool, 'c-mudo-2', opciones({ prompt: 'MUDO' }).o)
    expect(r.resultado.estado).toBe('error')
    expect((await lineas()).filter((x) => x.arranque)).toHaveLength(2)
    pool.cerrarTodos()
  })

  it('tras un corte por el límite de pasos el proceso se cierra y el siguiente envío va a uno nuevo', async () => {
    await writeFile(volcado, '')
    const pool = new ProcesosCli(4, 60_000)
    const a = await ejecutarEnProceso(pool, 'c-bucle', opciones({ prompt: 'BUCLE' }).o)
    expect(a.resultado.estado).toBe('limite_pasos')
    await ejecutarEnProceso(pool, 'c-bucle', opciones({ prompt: 'sigue', reanudar: a.sesionCli }).o)
    const arranques = (await lineas()).filter((x) => x.arranque)
    expect(arranques).toHaveLength(2)
    expect(arranques[1]!.reanuda).toBe(a.sesionCli)
    pool.cerrarTodos()
  })

  it('mientras el CLI siga sacando algo antes de tomar el mensaje (p. ej. compactando), se le espera', async () => {
    const pool = new ProcesosCli(4, 60_000)
    const r = await ejecutarEnProceso(pool, 'c-compacta', opciones({ prompt: 'COMPACTA' }).o)
    expect(r.resultado).toMatchObject({ estado: 'completado', pasos: 1 })
    pool.cerrarTodos()
  })

  it('si el proceso murió entre mensajes, lanza otro y el mensaje no se pierde', async () => {
    await writeFile(volcado, '')
    const pool = new ProcesosCli(4, 60_000)
    const a = await ejecutarEnProceso(pool, 'c3', opciones({ prompt: 'uno' }).o)
    pool.get('c3')!.matar()
    await esperar(300)
    const b = await ejecutarEnProceso(pool, 'c3', opciones({ prompt: 'dos', reanudar: a.sesionCli }).o)
    expect(b.resultado).toMatchObject({ estado: 'completado' })
    const l = await lineas()
    expect(l.filter((x) => x.arranque)).toHaveLength(2)
    expect(l.find((x) => x.usuario === 'dos')?.pid).toBe(l.filter((x) => x.arranque)[1]!.pid)
    pool.cerrarTodos()
  })

  it('cancelar interrumpe el turno sin matar el proceso, que sigue atendiendo', async () => {
    await writeFile(volcado, '')
    const pool = new ProcesosCli(4, 60_000)
    const ctl = new AbortController()
    const t0 = Date.now()
    const p = ejecutarEnProceso(pool, 'c4', opciones({ prompt: 'LENTO' }, ctl.signal).o)
    await esperar(400)
    ctl.abort()
    const r = await p
    expect(r.resultado.estado).toBe('cancelado')
    expect(Date.now() - t0).toBeLessThan(3500) // no esperó los 4 s del turno
    const siguiente = await ejecutarEnProceso(pool, 'c4', opciones({ prompt: 'otra' }).o)
    expect(siguiente.resultado.estado).toBe('completado')
    const l = await lineas()
    expect(l.filter((x) => x.arranque)).toHaveLength(1) // el mismo proceso
    expect(l.some((x) => x.control === 'interrupt')).toBe(true)
    pool.cerrarTodos()
  })

  it('corta un turno que pasa del tope de pasos sin tratarlo como un fallo del CLI', async () => {
    await writeFile(volcado, '')
    const pool = new ProcesosCli(4, 60_000)
    const r = await ejecutarEnProceso(pool, 'c5', opciones({ prompt: 'BUCLE' }).o)
    expect(r.resultado.estado).toBe('limite_pasos')
    expect(r.resultado.error).toMatch(/pasó de 4 pasos/)
    pool.cerrarTodos()
  })

  it('con demasiados procesos cierra el más antiguo sin uso', async () => {
    await writeFile(volcado, '')
    const pool = new ProcesosCli(2, 60_000)
    for (const c of ['x1', 'x2', 'x3']) {
      await ejecutarEnProceso(pool, c, opciones({ prompt: c }).o)
      await esperar(20)
    }
    await esperar(200)
    expect(pool.tamano).toBe(2)
    expect(pool.get('x1')).toBeUndefined()
    expect(pool.get('x3')).toBeDefined()
    pool.cerrarTodos()
  })

  it('las peticiones de control (side_question, get_context_usage) llegan al mismo proceso', async () => {
    await writeFile(volcado, '')
    const pool = new ProcesosCli(4, 60_000)
    await ejecutarEnProceso(pool, 'c6', opciones({ prompt: 'uno' }).o)
    const p = pool.get('c6')!
    expect(await p.control({ subtype: 'side_question', question: '¿cómo vas?' })).toMatchObject({ response: 'RESP-LATERAL: ¿cómo vas?' })
    expect(await p.control({ subtype: 'get_context_usage' })).toMatchObject({ totalTokens: 30000 })
    pool.cerrarTodos()
  })

  it('se cierra solo tras un rato sin uso', async () => {
    const pool = new ProcesosCli(4, 150)
    await ejecutarEnProceso(pool, 'c7', opciones({ prompt: 'uno' }).o)
    expect(pool.get('c7')).toBeDefined()
    await esperar(700)
    expect(pool.get('c7')).toBeUndefined()
  })
})

describe('Nucleo con proceso persistente', () => {
  const ejecutar = async (nucleo: TipoNucleo, sesionId: string, prompt: string, alEvento: (e: EventoAgente) => void = () => undefined): Promise<EventoAgente[]> => {
    const eventos: EventoAgente[] = []
    await new Promise<void>((resolver) => {
      void nucleo.ejecutar({ prompt, proyectoId: 'p1', sesionId }, (e) => {
        eventos.push(e)
        alEvento(e)
        if (e.tipo === 'fin') resolver()
      })
    })
    return eventos
  }
  const nuevo = async (): Promise<TipoNucleo> => {
    const n = new Nucleo()
    nucleos.push(n)
    await n.preferencias.fijar('suscripcion')
    return n
  }

  it('si el CLI se cuelga tras tomar el mensaje, el vigía lo mata y la MISMA ejecución reanuda la sesión y termina bien', async () => {
    await writeFile(volcado, '')
    vi.stubEnv('ODESK_SIN_TITULO', '1')
    vi.stubEnv('ODESK_SILENCIO_TURNO_S', '1')
    try {
      const n = await nuevo()
      const ev = await ejecutar(n, 's-colgado', 'COLGADO1 tarea')
      const cont = ev.find((e) => e.tipo === 'continuacion_automatica')
      expect(cont).toMatchObject({ motivo: 'bloqueo', ronda: 1, max: 2 })
      expect(ev.filter((e) => e.tipo === 'inicio')).toHaveLength(1)
      expect(ev.at(-1)).toMatchObject({ tipo: 'fin', resultado: { estado: 'completado' } })
      const arranques = (await lineas()).filter((x) => x.arranque)
      expect(arranques).toHaveLength(2)
      expect(arranques[1]!.reanuda).toBeTruthy() // el proceso nuevo retoma la transcripción del colgado
      const reanudado = (await lineas()).filter((x) => x.pid === arranques[1]!.pid && x.usuario)
      expect(reanudado[0]!.usuario).toMatch(/Continúa exactamente donde quedaste/)
    } finally {
      vi.stubEnv('ODESK_SILENCIO_TURNO_S', '')
    }
  }, 30_000)

  it('si sigue colgado tras las reanudaciones permitidas, el turno termina con el error del vigía', async () => {
    await writeFile(volcado, '')
    vi.stubEnv('ODESK_SIN_TITULO', '1')
    vi.stubEnv('ODESK_SILENCIO_TURNO_S', '1')
    vi.stubEnv('ODESK_MAX_REANUDAR_BLOQUEO', '1')
    try {
      const n = await nuevo()
      const ev = await ejecutar(n, 's-colgado2', 'COLGADO siempre')
      expect(ev.filter((e) => e.tipo === 'continuacion_automatica')).toHaveLength(1)
      expect(ev.at(-1)).toMatchObject({ tipo: 'fin', resultado: { estado: 'error', error: expect.stringMatching(/dejó de responder/) } })
      expect((await lineas()).filter((x) => x.arranque)).toHaveLength(2)
    } finally {
      await rm(volcado + '.siempre', { force: true })
      vi.stubEnv('ODESK_SILENCIO_TURNO_S', '')
      vi.stubEnv('ODESK_MAX_REANUDAR_BLOQUEO', '')
    }
  }, 30_000)

  it('reutiliza el proceso entre mensajes y la traza guarda el consumo real y el estado', async () => {
    await writeFile(volcado, '')
    vi.stubEnv('ODESK_SIN_TITULO', '1')
    const n = await nuevo()
    const e1 = await ejecutar(n, 's-a', 'primero')
    await ejecutar(n, 's-a', 'segundo')
    const l = await lineas()
    expect(l.filter((x) => x.arranque)).toHaveLength(1)
    expect(e1.find((e) => e.tipo === 'inicio')).toMatchObject({ prompt: 'primero', mensajeId: expect.stringMatching(/^[0-9a-f-]{36}$/) })
    const trazas = await n.trazas.listar(5)
    expect(trazas[0]).toMatchObject({ estado: 'completado' })
    expect((await n.trazas.obtener(trazas[0]!.id))?.uso.tokensEntrada).toBeGreaterThan(0)
  })

  it('«Preguntar ahora» usa side_question del proceso en marcha, sin tocar la tarea', async () => {
    await writeFile(volcado, '')
    vi.stubEnv('ODESK_SIN_TITULO', '1')
    const n = await nuevo()
    let ejecucionId = ''
    const principal = ejecutar(n, 's-b', 'LENTO', (e) => void (ejecucionId = e.ejecucionId))
    await esperar(700)
    const lateral: EventoAgente[] = []
    await new Promise<void>((res) => {
      void n.preguntarLateral(ejecucionId, '¿qué haces ahora?', (e) => {
        lateral.push(e)
        if (e.tipo === 'fin') res()
      })
    })
    // La pregunta llega al CLI junto con el estado de la tarea en marcha.
    const respuesta = (lateral.find((e) => e.tipo === 'texto') as Extract<EventoAgente, { tipo: 'texto' }>).texto
    expect(respuesta).toContain('<tarea_en_marcha>')
    expect(respuesta).toContain('Petición original: LENTO')
    expect(respuesta).toContain('<pregunta>\n¿qué haces ahora?\n</pregunta>')
    expect(lateral.find((e) => e.tipo === 'inicio')).toMatchObject({ prompt: '¿qué haces ahora?' })
    expect(lateral.find((e) => e.tipo === 'fin')).toMatchObject({ resultado: { estado: 'completado' } })
    const fin = (await principal).find((e) => e.tipo === 'fin')
    expect(fin).toMatchObject({ resultado: { estado: 'completado' } }) // la tarea siguió y terminó
    expect((await lineas()).some((x) => x.control === 'side_question')).toBe(true)
  })

  it('«Preguntar ahora» con una indicación AJUSTA la tarea en marcha: corta el paso y la misma ejecución sigue con el cambio', async () => {
    await writeFile(volcado, '')
    vi.stubEnv('ODESK_SIN_TITULO', '1')
    const n = await nuevo()
    let ejecucionId = ''
    const fallos: unknown[] = []
    n.alFallo = (f) => void fallos.push(f)
    const principal = ejecutar(n, 's-ajuste', 'LENTO', (e) => void (ejecucionId = e.ejecucionId))
    await esperar(700)
    const lateral: EventoAgente[] = []
    await new Promise<void>((res) => {
      void n.preguntarLateral(ejecucionId, 'cambia el color del botón a azul', (e) => {
        lateral.push(e)
        if (e.tipo === 'fin') res()
      })
    })
    expect(lateral.find((e) => e.tipo === 'fin')).toMatchObject({ resultado: { estado: 'completado' } })
    expect((lateral.find((e) => e.tipo === 'texto') as Extract<EventoAgente, { tipo: 'texto' }>).texto).toMatch(/Cambio aplicado/)
    const eventos = await principal
    expect(eventos.find((e) => e.tipo === 'tarea_ajustada')).toMatchObject({ instrucciones: ['cambia el color del botón a azul'] })
    expect(eventos.filter((e) => e.tipo === 'fin')).toHaveLength(1) // una sola ejecución: no se partió en dos turnos
    expect(eventos.find((e) => e.tipo === 'fin')).toMatchObject({ resultado: { estado: 'completado' } })
    const todas = await lineas()
    expect(todas.some((x) => x.control === 'interrupt')).toBe(true)
    expect(todas.filter((x) => x.arranque && !x.consulta && x.args?.includes('--input-format'))).toHaveLength(1) // mismo proceso
    expect(todas.some((x) => x.usuario?.includes('<ajuste_de_la_tarea>\ncambia el color del botón a azul'))).toBe(true)
    expect(fallos).toEqual([]) // el paso cortado para aplicar el ajuste no se avisa como fallo
  })

  it('«Preguntar ahora» con una imagen la deja legible para el modelo y no usa side_question (solo admite texto)', async () => {
    await writeFile(volcado, '')
    vi.stubEnv('ODESK_SIN_TITULO', '1')
    const n = await nuevo()
    let ejecucionId = ''
    const principal = ejecutar(n, 's-img', 'LENTO', (e) => void (ejecucionId = e.ejecucionId))
    await esperar(700)
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
    const adjunto = await n.adjuntos.guardar('captura.png', png)
    const lateral: EventoAgente[] = []
    await new Promise<void>((res) => {
      void n.preguntarLateral(
        ejecucionId,
        '¿qué ves aquí?',
        (e) => {
          lateral.push(e)
          if (e.tipo === 'fin') res()
        },
        [adjunto.id]
      )
    })
    const finLateral = lateral.find((e) => e.tipo === 'fin') as Extract<EventoAgente, { tipo: 'fin' }>
    expect(finLateral.resultado.error).toBeUndefined()
    expect(finLateral.resultado.estado).toBe('completado')
    expect(lateral.filter((e) => e.tipo === 'inicio')).toHaveLength(1)
    expect(lateral.find((e) => e.tipo === 'inicio')).toMatchObject({ prompt: '¿qué ves aquí?' })
    await principal
    const todas = await lineas()
    expect(todas.some((x) => x.control === 'side_question')).toBe(false)
    const mensaje = todas.find((x) => x.usuario?.includes('<pregunta>\n¿qué ves aquí?'))!.usuario!
    expect(mensaje).toContain('<tarea_en_marcha>')
    const ruta = /Archivo adjunto «captura\.png» disponible en: (\S+)/.exec(mensaje)![1]!
    expect(todas.some((x) => x.args?.includes('--add-dir') && x.args.includes(dirname(ruta)))).toBe(true)
    await vi.waitFor(() => expect(existsSync(ruta)).toBe(false)) // la copia temporal se borra al terminar
  })

  it('informa el uso real del contexto y deshace los cambios de archivos avisando al modelo', async () => {
    await writeFile(volcado, '')
    vi.stubEnv('ODESK_SIN_TITULO', '1')
    const n = await nuevo()
    const eventos = await ejecutar(n, 's-c', 'edita algo')
    const mensajeId = (eventos.find((e) => e.tipo === 'inicio') as Extract<EventoAgente, { tipo: 'inicio' }>).mensajeId!
    expect(await n.contextoUso('s-c')).toMatchObject({ total: 30000, maximo: 1000000, porcentaje: 3, categorias: [{ nombre: 'System prompt', tokens: 3600, reservado: false }, { nombre: 'Messages', tokens: 400, reservado: false }, { nombre: 'Autocompact buffer', tokens: 33000, reservado: true }] })

    expect(await n.rebobinar('s-c', mensajeId, true)).toEqual({ puede: true, archivos: ['/p/a.txt', '/p/b.txt'] })
    expect((await lineas()).filter((x) => x.control === 'rewind_files')).toHaveLength(1)
    await expect(n.rebobinar('s-c', 'no-es-un-id', false)).rejects.toThrow(/no válido/)
    expect(await n.rebobinar('s-c', mensajeId, false)).toMatchObject({ puede: true })
    await ejecutar(n, 's-c', 'sigue')
    const ultimo = (await lineas()).filter((x) => x.usuario).at(-1)!
    expect(ultimo.usuario).toContain('<aviso>El usuario deshizo los cambios de archivos')
    expect(ultimo.usuario).toContain('a.txt, b.txt')
    // El aviso se da una sola vez
    await ejecutar(n, 's-c', 'otra más')
    expect((await lineas()).filter((x) => x.usuario).at(-1)!.usuario).not.toContain('<aviso>')
  })

  it('titula la conversación con el modelo barato y respeta un título puesto a mano', async () => {
    await writeFile(volcado, '')
    vi.stubEnv('ODESK_SIN_TITULO', '')
    const n = await nuevo()
    await ejecutar(n, 's-t', 'arregla el login que falla con el token')
    await esperar(600)
    // El renderer guarda la transcripción al terminar el turno; el título pendiente se aplica entonces.
    await n.sesiones.guardarTranscripcion('s-t', [{ prompt: 'arregla el login que falla con el token', modo: 'chat', destino: 'P', raiz: 'asistente', estado: 'completado', eventos: [] }], 'p1')
    await n.aplicarTitulo('s-t')
    expect((await n.sesiones.obtener('s-t'))?.titulo).toBe('Título de prueba')
    expect((await lineas()).some((x) => x.consulta)).toBe(true)
    // Un título puesto a mano no se pisa
    await n.sesiones.guardarTranscripcion('s-t2', [{ prompt: 'otra cosa', modo: 'chat', destino: 'P', raiz: 'asistente', estado: 'completado', eventos: [] }], 'p1')
    await n.sesiones.fijarTituloAuto('s-t2', 'Primer título')
    expect((await n.sesiones.obtener('s-t2'))?.titulo).toBe('Primer título')
  })

  it('una conversación sin guardar no se crea al anotar su uso ni su título', async () => {
    const n = await nuevo()
    await n.sesiones.anotarUso('no-existe', { tokensEntrada: 1, tokensSalida: 1 })
    expect(await n.sesiones.fijarTituloAuto('no-existe', 'x')).toBe(false)
    expect(await n.sesiones.obtener('no-existe')).toBeUndefined()
  })

  it('si el contexto se satura, sigue sola en la misma sesión sin mostrar el error, y no cuenta el gasto dos veces', async () => {
    await writeFile(volcado, '')
    vi.stubEnv('ODESK_SIN_TITULO', '1')
    const n = await nuevo()
    const ev = await ejecutar(n, 's-satura', 'SATURA1 tarea')
    expect(ev.filter((e) => e.tipo === 'continuacion_automatica')).toMatchObject([{ motivo: 'saturacion', ronda: 1, max: 2 }])
    expect(ev.filter((e) => e.tipo === 'inicio')).toHaveLength(1)
    expect(ev.some((e) => e.tipo === 'texto' && /thrashing/.test(e.texto))).toBe(false)
    // Solo lo de la última ejecución (5 nuevos + 1000 de caché), no lo acumulado con la anterior.
    expect(ev.at(-1)).toMatchObject({ tipo: 'fin', resultado: { estado: 'completado', uso: { tokensEntrada: 1005 } } })
    const l = await lineas()
    expect(l.filter((x) => x.arranque)).toHaveLength(1) // mismo proceso y sesión: conserva el último resumen del CLI
    const usuario = l.filter((x) => x.usuario)
    expect(usuario).toHaveLength(2)
    expect(usuario[1]!.usuario).toMatch(/Continúa exactamente donde quedaste.*grep -n/s)
    expect(usuario[1]!.uuid).not.toBe(usuario[0]!.uuid)
  })

  it('si se sigue saturando tras los intentos permitidos, el turno termina con el error y conserva el contexto medido', async () => {
    await writeFile(volcado, '')
    vi.stubEnv('ODESK_SIN_TITULO', '1')
    const n = await nuevo()
    const ev = await ejecutar(n, 's-satura2', 'SATURA3 tarea')
    expect(ev.filter((e) => e.tipo === 'continuacion_automatica')).toHaveLength(2)
    expect(ev.at(-1)).toMatchObject({ tipo: 'fin', resultado: { estado: 'error', error: expect.stringMatching(/thrashing/) } })
    // El mensaje sintético del CLI trae uso 0: no debe borrar lo medido en la última llamada real.
    expect(ev.filter((e) => e.tipo === 'uso_contexto').map((e) => (e as { tokens: number }).tokens)).toEqual([1005, 1005, 1005])
    const meta = JSON.parse(await readFile(join(home, '.odesk-agent', 'sesiones-cli-meta.json'), 'utf8'))
    expect(meta['s-satura2'].contexto).toBe(1005)
  })

  it('en modo autónomo, si topa el límite de pasos sigue sola hasta terminar: no hace falta que el usuario escriba «continúa»', async () => {
    await writeFile(volcado, '')
    vi.stubEnv('ODESK_SIN_TITULO', '1')
    const n = await nuevo()
    const eventos = await new Promise<EventoAgente[]>((resolver) => {
      const ev: EventoAgente[] = []
      void n.ejecutar({ prompt: 'BUCLE', proyectoId: 'p1', sesionId: 's-auto', autonomia: 'autonomo' }, (e) => {
        ev.push(e)
        if (e.tipo === 'fin') resolver(ev)
      })
    })
    expect(eventos.filter((e) => e.tipo === 'continuacion_automatica')).toMatchObject([{ tipo: 'continuacion_automatica', ronda: 1 }])
    expect(eventos.find((e) => e.tipo === 'fin')).toMatchObject({ resultado: { estado: 'completado' } })
    const usuario = (await lineas()).filter((x) => x.usuario)
    expect(usuario).toHaveLength(2) // el mensaje original (tope a los 10 pasos) + la continuación automática (termina en uno)
    expect(usuario[1]!.usuario).toMatch(/Continúa/)
  })

  it('fuera de autónomo, topar el límite de pasos para la tarea y espera a que el usuario la retome', async () => {
    await writeFile(volcado, '')
    vi.stubEnv('ODESK_SIN_TITULO', '1')
    const n = await nuevo()
    const eventos = await ejecutar(n, 's-manual', 'BUCLE')
    expect(eventos.filter((e) => e.tipo === 'continuacion_automatica')).toHaveLength(0)
    expect(eventos.find((e) => e.tipo === 'fin')).toMatchObject({ resultado: { estado: 'limite_pasos' } })
    expect((await lineas()).filter((x) => x.usuario)).toHaveLength(1)
  })

  // Un mensaje enviado mientras otro sigue en marcha en la misma conversación espera su turno (como la cola de Claude Code).
  const lanzar = (n: TipoNucleo, sol: Parameters<TipoNucleo['ejecutar']>[0]): { fin: Promise<EventoAgente[]>; iniciada: Promise<{ ejecucionId: string }> } => {
    const ev: EventoAgente[] = []
    let iniciada!: Promise<{ ejecucionId: string }>
    const fin = new Promise<EventoAgente[]>((resolver) => {
      iniciada = n.ejecutar(sol, (e) => {
        ev.push(Object.assign({ t: Date.now() }, e))
        if (e.tipo === 'fin') resolver(ev)
      })
    })
    return { fin, iniciada }
  }
  const instante = (ev: EventoAgente[], tipo: EventoAgente['tipo']): number => (ev.find((e) => e.tipo === tipo) as unknown as { t: number }).t

  it('un segundo mensaje con otra configuración espera a que termine la tarea en marcha en vez de matarla', async () => {
    await writeFile(volcado, '')
    vi.stubEnv('ODESK_SIN_TITULO', '1')
    const n = await nuevo()
    const primero = lanzar(n, { prompt: 'LENTO', proyectoId: 'p1', sesionId: 's-cola' })
    await esperar(600)
    const segundo = lanzar(n, { prompt: 'segundo', proyectoId: 'p1', sesionId: 's-cola', autonomia: 'autonomo' }) // otra firma de proceso
    const [e1, e2] = await Promise.all([primero.fin, segundo.fin])
    expect(e1.find((e) => e.tipo === 'fin')).toMatchObject({ resultado: { estado: 'completado', texto: 'ok' } })
    expect(e1.some((e) => e.tipo === 'texto' && e.texto === 'terminé')).toBe(true)
    expect(e2.find((e) => e.tipo === 'fin')).toMatchObject({ resultado: { estado: 'completado' } })
    expect(instante(e2, 'inicio')).toBeGreaterThanOrEqual(instante(e1, 'fin'))
    const usuario = (await lineas()).filter((x) => x.usuario)
    expect(usuario.map((x) => x.usuario?.trim().split('\n').pop())).toEqual(['LENTO', 'segundo'])
  })

  it('cancelar un mensaje que espera su turno lo descarta sin enviarlo; la tarea en marcha sigue', async () => {
    await writeFile(volcado, '')
    vi.stubEnv('ODESK_SIN_TITULO', '1')
    const n = await nuevo()
    const primero = lanzar(n, { prompt: 'LENTO', proyectoId: 'p1', sesionId: 's-cola2' })
    await esperar(600)
    const enCola = lanzar(n, { prompt: 'NO-ENVIAR', proyectoId: 'p1', sesionId: 's-cola2' })
    const { ejecucionId } = await enCola.iniciada
    const t0 = Date.now()
    n.cancelar(ejecucionId)
    const e2 = await enCola.fin
    expect(Date.now() - t0).toBeLessThan(1000)
    expect(e2.find((e) => e.tipo === 'fin')).toMatchObject({ resultado: { estado: 'cancelado' } })
    expect(e2.some((e) => e.tipo === 'inicio')).toBe(false)
    const e1 = await primero.fin
    expect(e1.find((e) => e.tipo === 'fin')).toMatchObject({ resultado: { estado: 'completado' } })
    expect((await lineas()).some((x) => x.usuario?.includes('NO-ENVIAR'))).toBe(false)
  })
})
