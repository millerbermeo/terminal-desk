import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CoordinadorTrabajo, RECUERDO_MS } from '../src/main/core/coordinacion'
import { ajustesDeEjecucion, pluginsIntegradosApagados, SUBAGENTES_INTEGRADOS } from '../src/main/core/suscripcion'
import { carpetaSesionesCli, traerSesionACarpeta } from '../src/main/core/carpeta-general'
import { planClaudeMd } from '../src/main/core/claude-md'

describe('CoordinadorTrabajo', () => {
  const nuevo = () => {
    let t = 1_000_000
    const c = new CoordinadorTrabajo(() => t)
    return { c, avanzar: (ms: number) => (t += ms) }
  }
  const info = (sesionId: string, titulo = sesionId, proyectoId = 'p1') => ({ sesionId, proyectoId, titulo, raiz: '/repo' })

  it('avisa una sola vez cuando dos conversaciones del mismo proyecto escriben el mismo archivo', () => {
    const { c } = nuevo()
    c.iniciar('e1', info('s1', 'Arreglar login'))
    c.iniciar('e2', info('s2', 'Refactor API'))
    expect(c.anotarEscritura('e1', '/repo/src/a.ts')).toEqual([])
    const choques = c.anotarEscritura('e2', 'src/a.ts')
    expect(choques).toEqual([{ propia: 'Refactor API', otra: { ejecucionId: 'e1', sesionId: 's1', titulo: 'Arreglar login', viva: true }, archivo: 'src/a.ts' }])
    expect(c.anotarEscritura('e2', '/repo/src/a.ts')).toEqual([])
  })

  it('no cruza proyectos, ni la misma conversación, ni rutas fuera del proyecto', () => {
    const { c } = nuevo()
    c.iniciar('e1', info('s1'))
    c.iniciar('e2', info('s1'))
    c.iniciar('e3', info('s3', 's3', 'otro'))
    c.anotarEscritura('e1', '/repo/x.ts')
    expect(c.anotarEscritura('e2', '/repo/x.ts')).toEqual([])
    expect(c.anotarEscritura('e3', '/repo/x.ts')).toEqual([])
    expect(c.anotarEscritura('e1', '/fuera/x.ts')).toEqual([])
    expect(c.anotarEscritura('e1', '/repo/../fuera.ts')).toEqual([])
  })

  it('el bloque de contexto lista a las demás, y lo terminado con cambios se recuerda un rato', () => {
    const { c, avanzar } = nuevo()
    c.iniciar('e1', info('s1', 'Arreglar login'))
    c.iniciar('e2', info('s2'))
    expect(c.bloqueContexto('s2', 'p1')).toContain('«Arreglar login» (trabajando ahora; aún no ha escrito archivos)')
    c.anotarEscritura('e1', '/repo/src/login.ts')
    c.terminar('e1')
    avanzar(3 * 60_000)
    const b = c.bloqueContexto('s2', 'p1')
    expect(b).toContain('terminó hace 3 min; archivos que escribió: src/login.ts')
    expect(b).toMatch(/^<trabajo_en_paralelo>[\s\S]*tareas_\*[\s\S]*<\/trabajo_en_paralelo>$/)
    expect(c.bloqueContexto('s1', 'p1')).toContain('aún no ha escrito archivos') // s1 ve a s2
    avanzar(RECUERDO_MS)
    expect(c.otras('s2', 'p1')).toEqual([])
  })

  it('una ejecución terminada sin escribir nada se olvida al momento', () => {
    const { c } = nuevo()
    c.iniciar('e1', info('s1'))
    c.terminar('e1')
    expect(c.bloqueContexto('s2', 'p1')).toBe('')
  })
})

describe('ajustes de la ejecución del CLI', () => {
  it('apaga por defecto solo los plugins de serie que no sirven para programar', () => {
    expect(pluginsIntegradosApagados({})).toEqual(['cc-plugin-plugin-authoring@builtin', 'cc-plugin-easel@builtin'])
    expect(pluginsIntegradosApagados({ ODESK_PLUGINS_CLI_APAGADOS: 'ninguno' })).toEqual([])
    expect(pluginsIntegradosApagados({ ODESK_PLUGINS_CLI_APAGADOS: 'cc-plugin-telemetry, x@y' })).toEqual(['cc-plugin-telemetry@builtin', 'x@y'])
  })

  it('une las exclusiones de CLAUDE.md y los plugins apagados en un solo --settings', () => {
    expect(JSON.parse(ajustesDeEjecucion({ excluirClaudeMd: ['/a/CLAUDE.md'] }, {})!)).toEqual({
      claudeMdExcludes: ['/a/CLAUDE.md'],
      enabledPlugins: { 'cc-plugin-plugin-authoring@builtin': false, 'cc-plugin-easel@builtin': false }
    })
    expect(ajustesDeEjecucion({}, { ODESK_PLUGINS_CLI_APAGADOS: 'ninguno' })).toBeUndefined()
  })

  it('bloquea también el subagente integrado web-fetch', () => {
    expect(SUBAGENTES_INTEGRADOS).toContain('Agent(web-fetch)')
  })
})

describe('chat general en su carpeta propia', () => {
  const temporales: string[] = []
  afterEach(async () => {
    for (const d of temporales.splice(0)) await rm(d, { recursive: true, force: true })
  })

  it('nombra la carpeta de sesiones como el CLI', () => {
    expect(carpetaSesionesCli('/home/dev/.odesk-agent/general')).toBe('-home-dev--odesk-agent-general')
  })

  it('copia la sesión de una conversación antigua a la carpeta de sesiones nueva (sin moverla)', async () => {
    const raiz = await mkdtemp(join(tmpdir(), 'odesk-sesiones-'))
    temporales.push(raiz)
    const viejo = join(raiz, 'projects', '-otra-carpeta')
    await mkdir(join(viejo, 'abc-1', 'subagents'), { recursive: true })
    await writeFile(join(viejo, 'abc-1.jsonl'), '{"x":1}\n')
    await writeFile(join(viejo, 'abc-1', 'subagents', 'a.jsonl'), 'y')
    const cwd = '/datos/general'
    expect(await traerSesionACarpeta('abc-1', raiz, cwd)).toBe(true)
    const nuevo = join(raiz, 'projects', carpetaSesionesCli(cwd))
    expect(await readFile(join(nuevo, 'abc-1.jsonl'), 'utf8')).toBe('{"x":1}\n')
    expect(await readFile(join(nuevo, 'abc-1', 'subagents', 'a.jsonl'), 'utf8')).toBe('y')
    expect(await readFile(join(viejo, 'abc-1.jsonl'), 'utf8')).toBe('{"x":1}\n')
    expect(await traerSesionACarpeta('no-existe', raiz, cwd)).toBe(false)
    expect(await traerSesionACarpeta('../malo', raiz, cwd)).toBe(false)
  })

  it('excluye la memoria personal ~/.claude/CLAUDE.md cuando el proyecto está bajo HOME', async () => {
    const home = await mkdtemp(join(tmpdir(), 'odesk-home-'))
    temporales.push(home)
    await mkdir(join(home, '.claude'), { recursive: true })
    await writeFile(join(home, '.claude', 'CLAUDE.md'), '# reglas personales')
    const proyecto = join(home, 'dev', 'app')
    await mkdir(proyecto, { recursive: true })
    expect((await planClaudeMd(proyecto, {}, { sinMemoriaUsuario: true, home })).excluir).toEqual([join(home, '.claude', 'CLAUDE.md')])
    expect((await planClaudeMd(proyecto, {}, { home })).excluir).toEqual([])
    expect((await planClaudeMd(tmpdir(), {}, { sinMemoriaUsuario: true, home })).excluir).toEqual([])
  })
})
