import { execFileSync } from 'node:child_process'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { VigilanteGit } from '../src/main/git-vigilante'

describe('cambios de git en tiempo real', () => {
  it('avisa al editar y al preparar, y calla al soltarlo', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vgit-'))
    execFileSync('git', ['init', '-q'], { cwd: dir })
    const avisos: string[] = []
    const v = new VigilanteGit(async () => dir, (w, id) => avisos.push(`${w}:${id}`), 30)
    await v.vigilar(1, 'p')
    await writeFile(join(dir, 'a.txt'), 'hola')
    await vi.waitFor(() => expect(avisos).toContain('1:p'), 3000)

    await new Promise((r) => setTimeout(r, 150))
    avisos.length = 0
    execFileSync('git', ['add', 'a.txt'], { cwd: dir })
    await vi.waitFor(() => expect(avisos).toContain('1:p'), 3000)

    v.soltar(1, 'p')
    avisos.length = 0
    await writeFile(join(dir, 'b.txt'), 'x')
    await new Promise((r) => setTimeout(r, 200))
    expect(avisos).toEqual([])
  })
})
