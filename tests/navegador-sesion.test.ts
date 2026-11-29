import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readdir, realpath, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { borrarNavegadorSesion, dirSalidaSesion, limpiarNavegadores, nombreCarpeta, tamanoNavegadorSesion, vaciarNavegadorSesion } from '../src/main/core/mcp/navegador-sesion'
import { entradaCli, LANZADOR_CWD } from '../src/main/core/tareas/mcp-config'

const existe = (r: string): Promise<boolean> => stat(r).then(() => true, () => false)

describe('carpeta del navegador por conversación', () => {
  it('vaciar borra la salida y devuelve los bytes; borrar quita todo', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'navs-'))
    const salida = dirSalidaSesion('s1', dir)
    await mkdir(salida, { recursive: true })
    await writeFile(join(salida, 'a.png'), Buffer.alloc(1000))
    await writeFile(join(salida, '..', 'playwright.json'), '{}')
    expect(await tamanoNavegadorSesion('s1', dir)).toBe(1000)
    expect(await vaciarNavegadorSesion('s1', dir)).toBe(1000)
    expect(await existe(salida)).toBe(false)
    expect(await existe(join(dir, 'navegador', 's1', 'playwright.json'))).toBe(true)
    await borrarNavegadorSesion('s1', dir)
    expect(await existe(join(dir, 'navegador', 's1'))).toBe(false)
  })

  it('una clave rara no escapa de la carpeta', () => {
    expect(nombreCarpeta('../../etc')).toMatch(/^[0-9a-f]{20}$/)
  })

  it('limpieza: quita conversaciones borradas, vacía lo viejo y los restos antiguos de mcp/', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'navs-'))
    const ahora = Date.now()
    for (const id of ['viva', 'vieja', 'borrada', 'nucleo-api']) {
      await mkdir(dirSalidaSesion(id, dir), { recursive: true })
      await writeFile(join(dirSalidaSesion(id, dir), 'x.png'), 'x')
    }
    const hace = new Date(ahora - 5 * 24 * 60 * 60_000)
    await utimes(dirSalidaSesion('vieja', dir), hace, hace)
    await mkdir(join(dir, 'mcp'), { recursive: true })
    await writeFile(join(dir, 'mcp', 'playwright-cdp-20013.json'), '{}')
    await writeFile(join(dir, 'mcp', 'tareas-abc123.json'), '{}')
    await writeFile(join(dir, 'mcp', 'tareas-def456.json'), '{}')
    await utimes(join(dir, 'mcp', 'tareas-abc123.json'), new Date(ahora - 10 * 86_400_000), new Date(ahora - 10 * 86_400_000))
    // «nueva»: conversación sin guardar aún (primer turno en marcha): no se toca aunque no esté en la lista.
    await mkdir(dirSalidaSesion('nueva', dir), { recursive: true })
    await writeFile(join(dirSalidaSesion('nueva', dir), 'x.png'), 'x')
    const viejo = new Date(ahora - 7 * 60 * 60_000)
    await utimes(dirSalidaSesion('borrada', dir), viejo, viejo)
    await utimes(join(dir, 'navegador', 'borrada'), viejo, viejo)
    // Un archivo suelto en navegador/ no es de nadie conocido: no se borra.
    await writeFile(join(dir, 'navegador', 'nota.txt'), 'x')
    await limpiarNavegadores(new Set(['viva', 'vieja']), dir, ahora)
    expect((await readdir(join(dir, 'navegador'))).sort()).toEqual(['nota.txt', 'nucleo-api', 'nueva', 'viva', 'vieja'].sort())
    expect(await existe(dirSalidaSesion('viva', dir))).toBe(true)
    expect(await existe(dirSalidaSesion('vieja', dir))).toBe(false)
    expect(await readdir(join(dir, 'mcp'))).toEqual(['tareas-def456.json'])
  })
})

describe('cwd de los servidores MCP (el CLI lo ignora)', () => {
  it('sin cwd la entrada queda igual', () => {
    expect(entradaCli({ comando: 'npx', args: ['x'], env: { A: '1' }, deshabilitado: false, riesgo: 'lectura' })).toEqual({ command: 'npx', args: ['x'], env: { A: '1' } })
  })

  it('el lanzador ejecuta el comando dentro de la carpeta pedida', async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'cwd-')))
    const e = entradaCli({ comando: process.execPath, args: ['-e', 'process.stdout.write(process.cwd())'], env: {}, cwd: dir, deshabilitado: false, riesgo: 'lectura' })
    expect(e.args[1]).toBe(LANZADOR_CWD)
    expect(execFileSync('node', e.args, { encoding: 'utf8' })).toBe(dir)
  })
})
