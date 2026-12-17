import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Recurso } from '@shared/modelos'

process.env.HOME = process.env.HOME ?? tmpdir()
const { archivosPlugin, escribirCarpetaPlugin, recursosDeCarpeta } = await import('../src/main/agentes')
const { configMcpTareas, configurarMcpTareas } = await import('../src/main/core/tareas/mcp-config')
const { esMarcaAutonomo, marcaAutonomo } = await import('../src/main/core/tareas/marca-autonomo')
const { argumentosCli, entornoEjecucion, herramientasCli, modeloSubagentes } = await import('../src/main/core/suscripcion')
const { guiaRecursos } = await import('../src/main/core/avisos')

let tmp: string
beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'recursos-'))
})
afterEach(() => rm(tmp, { recursive: true, force: true }))

describe('herramientas Agent y Skill del Asistente', () => {
  it('Agent va siempre (Claude crea sus propios subagentes); Skill solo si el proyecto tiene skills', () => {
    const env = {}
    expect(herramientasCli(undefined, env)).toContain('Agent')
    expect(herramientasCli(undefined, env)).not.toContain('Skill')
    expect(herramientasCli({ skills: true }, env)).toEqual(expect.arrayContaining(['Agent', 'Skill']))
    expect(herramientasCli({ skills: true }, { ODESK_HERRAMIENTAS: 'todas' })).toBeUndefined()
  })

  it('cambiar las skills cambia los argumentos (y por tanto lanza otro proceso persistente)', () => {
    const base = { autonomia: 'autonomo' as const, verificaciones: [], cwd: tmp }
    const tools = (a: string[]) => a[a.indexOf('--tools') + 1]
    expect(tools(argumentosCli({ ...base, recursos: { skills: true } }, true))).toMatch(/,Skill$/)
    expect(tools(argumentosCli(base, true))).not.toMatch(/Skill/)
  })

  it('deja libres general-purpose y Explore; bloquea los integrados que no aportan', () => {
    const a = argumentosCli({ autonomia: 'autonomo', verificaciones: [], cwd: tmp }, true)
    expect(a).not.toContain('Agent(general-purpose)')
    expect(a).not.toContain('Agent(Explore)')
    expect(a).toEqual(expect.arrayContaining(['Agent(Plan)', 'Agent(statusline-setup)', 'Agent(web-fetch)']))
  })

  it('los subagentes van con Sonnet salvo ODESK_MODELO_AGENTES (inherit = heredar el de la sesión)', () => {
    expect(modeloSubagentes({})).toBe('sonnet')
    expect(modeloSubagentes({ ODESK_MODELO_AGENTES: 'haiku' })).toBe('haiku')
    expect(modeloSubagentes({ ODESK_MODELO_AGENTES: 'inherit' })).toBeUndefined()
    expect(modeloSubagentes({ ODESK_MODELO_AGENTES: 'otro' })).toBe('sonnet')
  })

  it('sin las skills del propio CLI: solo las del proyecto', () => {
    expect(entornoEjecucion().CLAUDE_CODE_DISABLE_BUNDLED_SKILLS).toBe('1')
  })
})

describe('recursosDeCarpeta', () => {
  it('detecta las skills que el repo trae en .claude/skills (los agents del repo los describe el propio CLI)', async () => {
    expect(await recursosDeCarpeta(tmp)).toEqual({ skills: false })
    await mkdir(join(tmp, '.claude', 'skills', 'vacia'), { recursive: true }) // sin SKILL.md no cuenta
    await mkdir(join(tmp, '.claude', 'agents'), { recursive: true })
    await writeFile(join(tmp, '.claude', 'agents', 'revisor.md'), '---\nname: revisor\n---\n')
    expect(await recursosDeCarpeta(tmp)).toEqual({ skills: false })
    await mkdir(join(tmp, '.claude', 'skills', 'commit'))
    await writeFile(join(tmp, '.claude', 'skills', 'commit', 'SKILL.md'), '---\nname: commit\ndescription: "Úsala al escribir mensajes de commit"\n---\n')
    expect(await recursosDeCarpeta(tmp)).toEqual({ skills: true, lista: [{ nombre: 'commit', descripcion: 'Úsala al escribir mensajes de commit' }] })
  })

  it('lee las descripciones en varias líneas (>-, | o sangradas)', async () => {
    const casos: Record<string, string> = {
      a: 'description: >-\n  Úsala al revisar\n  una migración.\nname: a',
      b: 'name: b\ndescription: |\n  Úsala al desplegar.\n\n  Nunca los viernes.',
      c: 'name: c\ndescription: Úsala al tocar\n  el chat\nlicense: MIT'
    }
    for (const [n, cabecera] of Object.entries(casos)) {
      await mkdir(join(tmp, '.claude', 'skills', n), { recursive: true })
      await writeFile(join(tmp, '.claude', 'skills', n, 'SKILL.md'), `---\n${cabecera}\n---\n`)
    }
    const { lista } = await recursosDeCarpeta(tmp)
    expect(Object.fromEntries(lista!.map((r) => [r.nombre, r.descripcion]))).toEqual({ a: 'Úsala al revisar una migración.', b: 'Úsala al desplegar. Nunca los viernes.', c: 'Úsala al tocar el chat' })
  })
})

describe('guiaRecursos', () => {
  it('sin skills no añade nada al prompt; con ellas, solo el criterio de skills', () => {
    expect(guiaRecursos({ skills: false })).toBe('')
    const g = guiaRecursos({ skills: true })
    expect(g).toContain('Skill')
    expect(g).not.toMatch(/herramienta Agent|delega/)
  })

  it('con la lista, nombra cada skill con su «cuándo» para que el modelo decida contra una tabla', () => {
    const g = guiaRecursos({
      skills: true,
      lista: [
        { nombre: 'revisar', descripcion: 'Revisa cambios antes de confirmar.\nBusca errores' },
        { nombre: 'commit', descripcion: 'x'.repeat(400) }
      ]
    })
    expect(g).toContain('- revisar: Revisa cambios antes de confirmar. Busca errores')
    expect(g).toMatch(/- commit: x{100,179}…/)
    expect(g).toMatch(/Una sola vez por conversación/)
  })
})

describe('archivosPlugin', () => {
  it('genera el plugin con un archivo por skill, nombres en kebab-case y sin colisiones; nunca agents/', () => {
    const r = (id: string, nombre: string): Recurso => ({ id, tipo: 'skill', nombre, descripcion: 'd', contenido: 'c', ambito: 'proyecto', proyectoId: 'p' })
    const a = archivosPlugin('P', [r('1', 'Formato'), r('2', 'formato'), r('3', 'Revisar SQL')])
    expect(Object.keys(a).sort()).toEqual(['.claude-plugin/plugin.json', 'skills/formato-2/SKILL.md', 'skills/formato/SKILL.md', 'skills/revisar-sql/SKILL.md'])
    expect(a['skills/formato/SKILL.md']).toContain('name: "formato"')
  })

  it('terminales ✦: el .mcp.json lleva la marca de «Autónomo» y solo lo puede leer el usuario', async () => {
    await mkdir(join(tmp, 'out', 'main'), { recursive: true })
    await writeFile(join(tmp, 'out', 'main', 'mcp-tareas.js'), '')
    configurarMcpTareas({ raizApp: tmp, dirDatos: tmp })
    const dir = join(tmp, 'plugin')
    await escribirCarpetaPlugin(dir, archivosPlugin('P', [], configMcpTareas('p1', marcaAutonomo())))
    const mcp = JSON.parse(await readFile(join(dir, '.mcp.json'), 'utf8')) as { mcpServers: Record<string, { env: Record<string, string> }> }
    const env = Object.values(mcp.mcpServers)[0]!.env
    expect(env.ODESK_PROYECTO_ID).toBe('p1')
    expect(esMarcaAutonomo(env.ODESK_AUTONOMO)).toBe(true)
    if (process.platform !== 'win32') {
      expect((await stat(dir)).mode & 0o777).toBe(0o700)
      expect((await stat(join(dir, '.mcp.json'))).mode & 0o777).toBe(0o600)
    }
  })
})
