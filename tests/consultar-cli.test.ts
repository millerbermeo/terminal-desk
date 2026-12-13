import { chmod, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { consultarCli } from '../src/main/core/suscripcion'

// `claude` falso en modo `--output-format json`: contesta con la carpeta en la que se ejecutó.
const FALSO = `#!/usr/bin/env node
process.stdin.resume()
process.stdin.on('end', () => console.log(JSON.stringify({ type: 'result', is_error: false, result: process.cwd(), modelUsage: {} })))
`

let dir: string
let proyecto: string
const cwdOriginal = process.cwd()

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'claude-falso-consulta-'))
  await writeFile(join(dir, 'claude'), FALSO)
  await chmod(join(dir, 'claude'), 0o755)
  process.env.PATH = `${dir}:${process.env.PATH}`
  proyecto = await mkdtemp(join(tmpdir(), 'proyecto-consulta-'))
  await writeFile(join(proyecto, 'CLAUDE.md'), '# Guía enorme del proyecto\n')
})

afterAll(async () => {
  process.chdir(cwdOriginal)
  await rm(dir, { recursive: true, force: true })
  await rm(proyecto, { recursive: true, force: true })
})

describe.skipIf(process.platform === 'win32')('consultarCli (títulos, resúmenes, clasificador)', () => {
  it('se ejecuta en una carpeta neutra y vacía: no carga el CLAUDE.md, los ajustes ni los ganchos del proyecto', async () => {
    process.chdir(proyecto) // la app arranca en cualquier carpeta; antes el CLI la heredaba
    const { texto } = await consultarCli('Resume.', 'hola')
    expect(texto).not.toBe(proyecto)
    expect(relative(homedir(), texto).startsWith('..')).toBe(true) // fuera de HOME: no sube a ~/.claude ni a un CLAUDE.md padre
    expect(await readdir(texto)).toEqual([])
    expect((await stat(texto)).mode & 0o077).toBe(0) // privada
    expect((await consultarCli('Resume.', 'otra')).texto).toBe(texto) // la misma en cada consulta: no deja una carpeta por llamada
  })
})
