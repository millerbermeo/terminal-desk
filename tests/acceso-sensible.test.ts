import { spawn, spawnSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EventoAgente } from '@shared/core/agente'

vi.mock('../src/main/autenticacion', () => ({ verificarPassword: async (p: string) => (p === 'buena' ? { ok: true } : { ok: false, motivo: 'incorrecta' }) }))
import { grepSensible, motivoBashSensible } from '../src/main/core/guardrails/acceso-sensible'
import { crearPermisoCli } from '../src/main/core/hitl/permiso-cli'
import { verificarSudo } from '../src/main/core/hitl/sudo'
import { PuertaHumana } from '../src/main/core/orchestrator/puerta'
import { permisosCli } from '../src/main/core/suscripcion'
import { archivosGuardia } from '../src/main/guardia'

describe('motivoBashSensible', () => {
  it.each([
    'cat .env',
    'cat apps/api/.env.production',
    'grep DATABASE .env.local',
    'source .env && npm start',
    'printenv',
    'env | grep KEY',
    'export -p',
    'echo $OPENAI_API_KEY',
    'echo "${DB_PASSWORD}"',
    'node -e "console.log(process.env)"',
    'vercel env pull',
    'heroku config -a mi-app',
    'kubectl get secret db -o yaml',
    'aws secretsmanager get-secret-value --secret-id prod/db',
    'gcloud secrets versions access latest --secret=x',
    'cat ~/.aws/credentials',
    'cat ~/.ssh/id_ed25519',
    'cat /proc/1/environ',
    'gh auth token',
    'docker inspect api',
    // Volcados del entorno que se colaban (`jq` es de solo lectura: pasaba sin preguntar nada).
    'jq -n env',
    "jq -n '$ENV'",
    "jq -n 'env.HOME'",
    "jq -n '$ENV | keys'",
    '/usr/bin/env',
    'command env',
    'env -0',
    'env -u PATH',
    '/usr/bin/printenv HOME',
    'export',
    'declare -p',
    'typeset -px',
    "awk 'BEGIN{for(k in ENVIRON) print k, ENVIRON[k]}'",
    "perl -e 'print %ENV'",
    "perl -le 'print $ENV{HOME}'",
    "ruby -e 'p ENV'",
    "php -r 'print_r(getenv());'",
    'ps eww',
    'ps auxe'
  ])('pide contraseña: %s', (c) => expect(motivoBashSensible(c)).not.toBeNull())

  it.each([
    'ls src',
    'cat .env.example',
    'git status',
    'grep -rn "process.env" src',
    'pnpm test',
    'env NODE_ENV=test pnpm test',
    'set -e; pnpm build',
    'cat ~/.ssh/id_ed25519.pub',
    'echo $PATH',
    'gh secret list',
    "jq '.scripts' package.json",
    'jq -r .version package.json',
    'ps aux',
    'ps -ef',
    'ps -o pid,user,etime',
    'export FOO=1 && pnpm test',
    "awk '{print $1}' x.txt",
    "perl -pe 's/a/b/' x.txt",
    'declare -a lista'
  ])('no pide: %s', (c) => expect(motivoBashSensible(c)).toBeNull())
})

describe('grepSensible', () => {
  it('detecta rutas y filtros de archivos de credenciales', () => {
    expect(grepSensible({ pattern: 'DB', path: '.env' })).not.toBeNull()
    expect(grepSensible({ pattern: 'DB', glob: '**/.env*' })).not.toBeNull()
    expect(grepSensible({ pattern: 'DB', path: 'src' })).toBeNull()
    expect(grepSensible({ pattern: 'DB', glob: '.env.example' })).toBeNull()
  })
})

describe('permiso del CLI: acceso a credenciales con la contraseña del equipo', () => {
  const montar = (autonomia?: 'autonomo') => {
    const puerta = new PuertaHumana()
    const eventos: EventoAgente[] = []
    const permiso = crearPermisoCli({ puerta, ejecucionId: 'e1', alEvento: (e) => void eventos.push(e), validar: async () => null, reglas: async () => [], guardarRegla: async () => undefined, ...(autonomia ? { autonomia } : {}) })
    const solicitudes = () => eventos.filter((e): e is Extract<EventoAgente, { tipo: 'solicitud_humana' }> => e.tipo === 'solicitud_humana')
    return { puerta, solicitudes, permiso }
  }
  const autorizar = async (m: ReturnType<typeof montar>, n: number) => {
    await vi.waitFor(() => expect(m.solicitudes()).toHaveLength(n))
    const s = m.solicitudes()[n - 1]!
    expect(s).toMatchObject({ sudo: true, credenciales: true })
    expect(await verificarSudo(s.solicitudId, 'buena')).toEqual({ ok: true })
    m.puerta.responder(s.solicitudId, { aprobado: true })
  }

  it('Bash de solo lectura sobre .env: pregunta (también en autónomo) y deja pasar con la contraseña', async () => {
    for (const autonomia of [undefined, 'autonomo'] as const) {
      const m = montar(autonomia)
      const r = m.permiso({ herramienta: 'Bash', entrada: { command: 'cat .env' } })
      await autorizar(m, 1)
      expect(await r).toEqual({ permitir: true })
    }
  })

  it('`jq -n env` (de solo lectura) pide la contraseña en vez de pasar solo', async () => {
    const m = montar()
    const r = m.permiso({ herramienta: 'Bash', entrada: { command: 'jq -n env' } })
    await vi.waitFor(() => expect(m.solicitudes()).toHaveLength(1))
    expect(m.solicitudes()[0]).toMatchObject({ sudo: true, credenciales: true })
    m.puerta.responder(m.solicitudes()[0]!.solicitudId, { aprobado: false })
    expect((await r).permitir).toBe(false)
  })

  it('con la contraseña una vez, la misma conversación no la vuelve a pedir; otra conversación sí', async () => {
    const autorizadas = new Set<string>()
    const conversacion = (sid: string) => {
      const puerta = new PuertaHumana()
      const eventos: EventoAgente[] = []
      const permiso = crearPermisoCli({ puerta, ejecucionId: sid, alEvento: (e) => void eventos.push(e), validar: async () => null, reglas: async () => [], guardarRegla: async () => undefined, credenciales: { autorizadas: () => autorizadas.has(sid), autorizar: () => void autorizadas.add(sid) } })
      const solicitudes = () => eventos.filter((e): e is Extract<EventoAgente, { tipo: 'solicitud_humana' }> => e.tipo === 'solicitud_humana')
      return { puerta, solicitudes, permiso }
    }
    const a = conversacion('a')
    // Denegar no deja nada autorizado.
    const negada = a.permiso({ herramienta: 'Bash', entrada: { command: 'printenv' } })
    await vi.waitFor(() => expect(a.solicitudes()).toHaveLength(1))
    a.puerta.responder(a.solicitudes()[0]!.solicitudId, { aprobado: false })
    expect((await negada).permitir).toBe(false)
    const r1 = a.permiso({ herramienta: 'Bash', entrada: { command: 'cat .env' } })
    await autorizar(a, 2)
    expect(await r1).toEqual({ permitir: true })
    expect(await a.permiso({ herramienta: 'Bash', entrada: { command: 'printenv' } })).toEqual({ permitir: true })
    expect(await a.permiso({ herramienta: 'Grep', entrada: { pattern: 'KEY', path: '.env' } })).toEqual({ permitir: true })
    expect(a.solicitudes()).toHaveLength(2)
    const b = conversacion('b')
    const r2 = b.permiso({ herramienta: 'Bash', entrada: { command: 'cat .env' } })
    await autorizar(b, 1)
    expect(await r2).toEqual({ permitir: true })
  })

  it('denegar o aprobar sin contraseña verificada no deja pasar', async () => {
    const m = montar()
    const r = m.permiso({ herramienta: 'Bash', entrada: { command: 'printenv' } })
    await vi.waitFor(() => expect(m.solicitudes()).toHaveLength(1))
    m.puerta.responder(m.solicitudes()[0]!.solicitudId, { aprobado: true })
    expect((await r).permitir).toBe(false)
  })

  it('Grep sobre .env y credenciales_obtener piden la contraseña', async () => {
    const m = montar()
    const g = m.permiso({ herramienta: 'Grep', entrada: { pattern: 'KEY', path: '.env' } })
    await autorizar(m, 1)
    expect(await g).toEqual({ permitir: true })
    const c = m.permiso({ herramienta: 'mcp__odesk__credenciales_obtener', entrada: { nombre: 'admin' } })
    await autorizar(m, 2)
    expect(await c).toEqual({ permitir: true })
  })

  it('un comando normal de solo lectura sigue sin preguntar', async () => {
    const m = montar()
    expect(await m.permiso({ herramienta: 'Bash', entrada: { command: 'ls src' } })).toEqual({ permitir: true })
    expect(m.solicitudes()).toHaveLength(0)
  })

  it('credenciales_obtener no va en las herramientas permitidas del CLI en ningún modo', () => {
    for (const a of ['preguntar', 'ediciones', 'autonomo'] as const) expect(permisosCli(a, [], true)).not.toContain('mcp__odesk__credenciales_obtener')
  })
})

describe('gancho de la guardia: archivos de credenciales por nombre y Grep', () => {
  let dir = ''
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true })
    dir = ''
  })
  const ejecutar = async (evento: unknown) => {
    dir = await mkdtemp(join(tmpdir(), 'gancho-sensible-'))
    const script = join(dir, 'secretos.cjs')
    await writeFile(script, archivosGuardia()['hooks/secretos.cjs']!)
    await writeFile(join(dir, '.env'), 'PUERTO=3000\n')
    const r = spawnSync(process.execPath, [script], { input: JSON.stringify({ cwd: dir, ...(evento as object) }), encoding: 'utf8' })
    expect(r.status).toBe(0)
    return r.stdout.trim() ? (JSON.parse(r.stdout) as { hookSpecificOutput: { permissionDecision: string } }).hookSpecificOutput.permissionDecision : undefined
  }

  it('Read de .env (aunque no tenga secretos visibles) y Grep sobre .env contestan «ask»; lo demás no interfiere', async () => {
    expect(await ejecutar({ tool_name: 'Read', tool_input: { file_path: '.env' } })).toBe('ask')
    expect(await ejecutar({ tool_name: 'Grep', tool_input: { pattern: 'x', path: '.env' } })).toBe('ask')
    expect(await ejecutar({ tool_name: 'Grep', tool_input: { pattern: 'x', glob: '**/.env*' } })).toBe('ask')
    expect(await ejecutar({ tool_name: 'Grep', tool_input: { pattern: 'x', path: 'src' } })).toBeUndefined()
    expect(await ejecutar({ tool_name: 'Read', tool_input: { file_path: '.env.example' } })).toBeUndefined()
  })

  it('una ruta con acentos partida entre dos trozos de la entrada sigue siendo la misma', async () => {
    dir = await mkdtemp(join(tmpdir(), 'gancho-trozos-'))
    const script = join(dir, 'secretos.cjs')
    await writeFile(script, archivosGuardia()['hooks/secretos.cjs']!)
    await writeFile(join(dir, 'año.txt'), `clave = ${'sk-ant-' + 'api03-'}${'a1B2'.repeat(12)}\n`)
    const entrada = Buffer.from(JSON.stringify({ cwd: dir, tool_name: 'Read', tool_input: { file_path: 'año.txt' } }))
    const corte = entrada.indexOf(Buffer.from('ñ')) + 1 // a mitad de la «ñ»
    const h = spawn(process.execPath, [script])
    let salida = ''
    h.stdout.on('data', (d) => (salida += d))
    h.stdin.write(entrada.subarray(0, corte))
    await new Promise((r) => setTimeout(r, 300))
    h.stdin.end(entrada.subarray(corte))
    await new Promise((r) => h.on('close', r))
    expect(salida).toContain('"ask"')
  })

  it('el gancho de secretos también está en Grep', () => {
    const hooks = JSON.parse(archivosGuardia()['hooks/hooks.json']!) as { hooks: { PreToolUse: { matcher: string }[] } }
    expect(hooks.hooks.PreToolUse.map((h) => h.matcher)).toEqual(['Read', 'Grep'])
  })
})
