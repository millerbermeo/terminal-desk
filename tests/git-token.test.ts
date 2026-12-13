import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EventoAgente } from '@shared/core/agente'

vi.mock('../src/main/autenticacion', () => ({ verificarPassword: async (p: string) => (p === 'buena' ? { ok: true } : { ok: false, motivo: 'incorrecta' }) }))
import { carpetasConfigGit, configConToken, motivoTokenGit } from '../src/main/core/guardrails/git-token'
import { crearPermisoCli } from '../src/main/core/hitl/permiso-cli'
import { PuertaHumana } from '../src/main/core/orchestrator/puerta'

const TOKEN = 'ghp_' + 'abcdefghijklmnopqrstuvwxyz0123456789'

describe('qué comandos enseñan la configuración de git', () => {
  it.each([
    'git remote -v',
    'git remote --verbose',
    'git -C api remote -v',
    'git remote get-url origin',
    'git remote show origin',
    'git ls-remote origin',
    'git config --list',
    'git config -l --show-origin',
    'git config list',
    'git config --get-regexp remote',
    'git config --get remote.origin.url',
    'git config remote.origin.url',
    'git var -l',
    'cat .git/config',
    'grep -r url .git',
    'cd api && git remote -v',
    'bash -c "git remote -v"',
    'cat ~/.gitconfig'
  ])('sí: %s', (c) => expect(carpetasConfigGit(c)).not.toBeNull())
  it.each(['git status', 'git remote', 'git remote add origin https://x/y.git', 'git config user.name ana', 'git config remote.origin.url https://x/y.git', 'git log --oneline', 'cat .gitignore', 'ls .github', 'git push -u origin main', 'git commit -m "remote; -v"'])(
    'no: %s',
    (c) => expect(carpetasConfigGit(c)).toBeNull()
  )
})

describe('configConToken', () => {
  it('reconoce token o contraseña en la dirección, y la cabecera de autorización', () => {
    expect(configConToken(`remote.origin.url=https://ana:${TOKEN}@github.com/a/b.git`)).toBe(true)
    expect(configConToken(`remote.origin.url=https://${TOKEN}@github.com/a/b.git`)).toBe(true)
    expect(configConToken('remote.origin.url=https://ana:clave1@git.empresa.com/a/b.git')).toBe(true)
    expect(configConToken('http.https://github.com/.extraheader=AUTHORIZATION: basic eDp5')).toBe(true)
  })
  it('un usuario suelto o SSH no son una credencial', () => {
    expect(configConToken('remote.origin.url=https://ana@github.com/a/b.git\nremote.b.url=ssh://git@github.com/a/b.git\nremote.c.url=git@github.com:a/b.git\nuser.email=a@b.c')).toBe(false)
  })
})

describe('con repositorios de verdad', () => {
  let dir = ''
  const git = (cwd: string, ...args: string[]): void => void execFileSync('git', args, { cwd, stdio: 'ignore' })
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'git-token-'))
    await mkdir(join(dir, 'api'))
    for (const c of [dir, join(dir, 'api')]) git(c, 'init', '-q')
    git(dir, 'remote', 'add', 'origin', 'https://github.com/a/b.git')
    git(join(dir, 'api'), 'remote', 'add', 'origin', `https://x:${TOKEN}@github.com/a/api.git`)
  })
  afterEach(() => rm(dir, { recursive: true, force: true }))

  it('solo avisa si el repositorio que se enseña lleva un token', async () => {
    expect(await motivoTokenGit('git remote -v', dir)).toBeNull()
    expect(await motivoTokenGit('git remote -v', join(dir, 'api'))).toMatch(/token/)
    expect(await motivoTokenGit('git -C api remote -v', dir)).toMatch(/token/)
    expect(await motivoTokenGit('cd api && git config --list', dir)).toMatch(/token/)
    expect(await motivoTokenGit('for d in */; do git -C "$d" remote -v; done', dir)).toMatch(/token/)
    expect(await motivoTokenGit('git status', join(dir, 'api'))).toBeNull()
  })

  it('pide la contraseña del equipo también en «autónomo»; sin token, pasa sin preguntar', async () => {
    const puerta = new PuertaHumana()
    const eventos: EventoAgente[] = []
    const permiso = (cwd: string) =>
      crearPermisoCli({ puerta, ejecucionId: 'e1', alEvento: (e) => void eventos.push(e), validar: async () => null, reglas: async () => [], guardarRegla: async () => undefined, autonomia: 'autonomo', cwd })({ herramienta: 'Bash', entrada: { command: 'git remote -v' } })
    expect(await permiso(dir)).toEqual({ permitir: true })
    expect(eventos).toEqual([])
    const r = permiso(join(dir, 'api'))
    await vi.waitFor(() => expect(eventos).toHaveLength(1))
    const s = eventos[0] as Extract<EventoAgente, { tipo: 'solicitud_humana' }>
    expect(s).toMatchObject({ tipo: 'solicitud_humana', credenciales: true })
    expect(JSON.stringify(s)).not.toContain(TOKEN)
    puerta.responder(s.solicitudId, { aprobado: false })
    expect(await r).toMatchObject({ permitir: false })
  })
})
