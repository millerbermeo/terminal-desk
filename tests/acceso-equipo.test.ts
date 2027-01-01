import { spawn, spawnSync } from 'node:child_process'
import { createServer, type Server } from 'node:net'
import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EventoAgente } from '@shared/core/agente'
import {
  PUERTOS_DEPURACION,
  SCRIPT_ABI_LANDLOCK,
  aislaEn,
  clasificarEscritura,
  comandoAislado, comandoProtegido,
  guiaAcceso,
  leerConfigGuardada,
  motivoCarpetaNoValida,
  normalizarRuta,
  validarConfigAcceso,
  type AccesoEjecucion,
  type ClaseEscritura
} from '@shared/acceso-equipo'

vi.mock('../src/main/autenticacion', () => ({ verificarPassword: async (p: string) => (p === 'buena' ? { ok: true } : { ok: false, motivo: 'incorrecta' }) }))
import { SCRIPT_ACCESO, ServicioAcceso, archivosAcceso, carpetaDeSesion, ejecutarOperacionAcceso, entornoAislado, gitProtegido } from '../src/main/acceso-equipo'
import { crearPermisoCli } from '../src/main/core/hitl/permiso-cli'
import { verificarSudo } from '../src/main/core/hitl/sudo'
import { PuertaHumana } from '../src/main/core/orchestrator/puerta'
import { MODULOS_REMOTOS } from '@shared/remoto-modulos'

const HOME = '/home/ana'
const temporales: string[] = []
const temporal = async (): Promise<string> => {
  const d = await mkdtemp(join(tmpdir(), 'odesk-acceso-'))
  temporales.push(d)
  return d
}
afterEach(async () => {
  for (const d of temporales.splice(0)) await rm(d, { recursive: true, force: true })
})

describe('carpetas permitidas', () => {
  it.each([
    ['/', 'raíz'],
    ['/home/ana', 'personal'],
    ['/home', 'personal'],
    ['/home/ana/.ssh', 'es ~/.ssh'],
    ['/home/ana/.ssh/claves', '.ssh'],
    ['/home/ana/.config', '.config/gcloud'],
    ['/home/ana/.odesk-agent/general', '.odesk-agent'],
    ['/etc', 'sistema'],
    ['/usr/local/bin', 'sistema'],
    ['proyectos/web', 'absoluta'],
    ['C:\\', 'raíz']
  ])('rechaza %s', (ruta, motivo) => {
    expect(motivoCarpetaNoValida(ruta, HOME)).toContain(motivo)
  })

  it.each(['/home/ana/dev/web', '/home/ana/Documentos/notas', '/srv/datos', '/opt/mi-app', '/home/ana/.config/nvim'])('acepta %s', (ruta) => {
    expect(motivoCarpetaNoValida(ruta, HOME)).toBeNull()
  })

  it('valida y quita repetidas y anidadas', () => {
    const c = validarConfigAcceso({ carpetas: ['/srv/a/b', '/srv/a/', '/srv/a', '/srv/c/./d/../e'], aislamiento: 'siempre', respaldos: false }, HOME)
    expect(c).toEqual({ carpetas: ['/srv/a', '/srv/c/e'], aislamiento: 'siempre', respaldos: false })
    expect(() => validarConfigAcceso({ carpetas: ['/home/ana'], aislamiento: 'autonomo', respaldos: true }, HOME)).toThrow(/carpeta personal/)
    expect(() => validarConfigAcceso({ carpetas: [], aislamiento: 'todo', respaldos: true }, HOME)).toThrow(/aislamiento/)
    expect(() => validarConfigAcceso({ carpetas: [1], aislamiento: 'autonomo', respaldos: true }, HOME)).toThrow()
  })

  it('lo guardado roto vuelve a los valores iniciales', () => {
    expect(leerConfigGuardada({ carpetas: ['/'], aislamiento: 'siempre', respaldos: true }, HOME)).toEqual({ carpetas: [], aislamiento: 'autonomo', respaldos: true })
    expect(leerConfigGuardada(null, HOME).aislamiento).toBe('autonomo')
  })

  it('normaliza rutas', () => {
    expect(normalizarRuta('/a//b/./c/../d/')).toBe('/a/b/d')
    expect(normalizarRuta('C:\\Users\\x\\..\\y')).toBe('c:/Users/y')
  })
})

describe('clasificarEscritura', () => {
  const raices = { home: HOME, proyecto: ['/home/ana/dev/web', '/home/ana/.odesk-agent/worktrees/w1'], temporales: ['/tmp'], permitidas: ['/home/ana/Documentos'] }
  it.each<[string, ClaseEscritura]>([
    ['/home/ana/dev/web/src/a.ts', 'proyecto'],
    ['/home/ana/.odesk-agent/worktrees/w1/a.ts', 'proyecto'],
    ['/home/ana/.odesk-agent/proveedores.json', 'protegida'],
    ['/home/ana/.ssh/authorized_keys', 'protegida'],
    ['/home/ana/.git-credentials', 'protegida'],
    ['/etc/hosts', 'protegida'],
    ['/tmp/x.txt', 'temporal'],
    ['/home/ana/Documentos/informe.md', 'permitida'],
    ['/home/ana/.bashrc', 'fuera'],
    ['/home/ana/dev/otro/a.ts', 'fuera'],
    ['/home/ana/dev/web2/a.ts', 'fuera'],
    // Dentro del proyecto, lo que ejecuta programas o da permisos al Asistente no es «editar el proyecto».
    ['/home/ana/dev/web/.git/config', 'protegida'],
    ['/home/ana/dev/web/.git/hooks/pre-commit', 'protegida'],
    ['/home/ana/dev/web/sub/.git', 'protegida'],
    ['/home/ana/dev/web/.claude/settings.json', 'protegida'],
    ['/home/ana/dev/web/.claude/settings.local.json', 'protegida'],
    ['/home/ana/dev/web/.claude/hooks/antes.sh', 'protegida'],
    ['/home/ana/dev/web/.claude/skills/x/SKILL.md', 'proyecto'],
    ['/home/ana/dev/web/.github/workflows/ci.yml', 'proyecto'],
    ['/home/ana/dev/web/.gitignore', 'proyecto'],
    ['/home/ana/dev/web/docs/.git-notas.md', 'proyecto']
  ])('%s → %s', (ruta, clase) => {
    expect(clasificarEscritura(ruta, raices).clase).toBe(clase)
  })

  it('cuándo aísla', () => {
    expect(aislaEn('autonomo', 'autonomo')).toBe(true)
    expect(aislaEn('autonomo', 'ediciones')).toBe(false)
    expect(aislaEn('siempre', 'preguntar')).toBe(true)
    expect(aislaEn('apagado', 'autonomo')).toBe(false)
  })

  it('la guía del prompt nombra las carpetas y el aislamiento', () => {
    const g = guiaAcceso({ carpetas: ['/srv/a'], aislamiento: 'autonomo', respaldos: true }, true)
    expect(g).toContain('/srv/a')
    expect(g).toContain('Read-only file system')
    expect(guiaAcceso({ carpetas: [], aislamiento: 'apagado', respaldos: true }, false)).not.toContain('aislados')
  })
})

describe('comandoAislado', () => {
  it('monta en orden: raíz de solo lectura, escribibles, tapadas y escribibles dentro de tapadas', () => {
    const c = comandoAislado("echo 'hola' && pwd", { bwrap: '/usr/bin/bwrap', escribibles: ['/p', '/h/.odesk-agent/general', '/tmp'], ocultarCarpetas: ['/h/.odesk-agent', '/h/.ssh'], ocultarArchivos: ['/h/.netrc'] })
    expect(c.startsWith("'/usr/bin/bwrap' '--ro-bind' '/' '/'")).toBe(true)
    const i = (t: string): number => c.indexOf(t)
    expect(i("'--bind' '/p' '/p'")).toBeLessThan(i("'--tmpfs' '/h/.odesk-agent'"))
    expect(i("'--tmpfs' '/h/.odesk-agent'")).toBeLessThan(i("'--bind' '/h/.odesk-agent/general' '/h/.odesk-agent/general'"))
    // `--ro-bind /dev/null` daba «Permiso denegado» (nodev): el archivo se rellena con un descriptor vacío.
    expect(c).toContain("'--ro-bind-data' '3' '/h/.netrc'")
    expect(c.endsWith(" 3</dev/null")).toBe(true)
    expect(c).toContain(`--chdir "$PWD" -- /bin/bash -c 'echo '\\''hola'\\'' && pwd'`)
  })

  it.runIf(process.platform === 'linux' && spawnSync('bwrap', ['--ro-bind', '/', '/', '--dev-bind', '/dev', '/dev', '--proc', '/proc', '--', '/bin/true']).status === 0)(
    'proyecto de otro grupo: no se escribe ni con la ruta calculada, con o sin aislamiento',
    async () => {
      const raiz = await temporal()
      const [propio, otro] = [join(raiz, 'propio'), join(raiz, 'otro')]
      for (const d of [propio, otro, join(otro, '.git')]) await mkdir(d, { recursive: true })
      const cmd = 'n=tro; echo x > "$(dirname "$PWD")/o$n/a"; echo x > ../o$n/.git/b; echo y > propio.txt'
      const protegido = comandoProtegido(cmd, { bwrap: 'bwrap', soloLectura: [otro], escribibles: [propio] })
      const aislado = comandoAislado(cmd, { bwrap: 'bwrap', escribibles: [raiz], soloLectura: [otro], ocultarCarpetas: [], ocultarArchivos: [], git: { carpetas: [join(otro, '.git')], soloLectura: [] } })
      for (const c of [protegido, aislado]) {
        const r = spawnSync('bash', ['-c', c], { cwd: propio, encoding: 'utf8', env: { ...process.env, PWD: propio } })
        expect(r.status, r.stderr).toBe(0)
        expect(existsSync(join(otro, 'a'))).toBe(false)
        expect(existsSync(join(otro, '.git', 'b'))).toBe(false)
        expect(await readFile(join(propio, 'propio.txt'), 'utf8')).toBe('y\n')
      }
    }
  )

  it('los sockets de «conservar» se vuelven a montar tras tapar su carpeta; fuera de una tapada no hace falta', () => {
    const c = comandoAislado('true', { bwrap: 'bwrap', escribibles: [], ocultarCarpetas: ['/run/user/1000'], ocultarArchivos: [], conservar: ['/run/user/1000/gcr/ssh', '/tmp/ssh-x/agent.1'] })
    expect(c.indexOf("'--tmpfs' '/run/user/1000'")).toBeLessThan(c.indexOf("'--bind' '/run/user/1000/gcr/ssh' '/run/user/1000/gcr/ssh'"))
    expect(c).not.toContain('/tmp/ssh-x/agent.1')
    expect(c).not.toContain('</dev/null')
  })

  it('carpetaDeSesion: tapa XDG_RUNTIME_DIR y conserva el agente SSH y Wayland que existan', async () => {
    const raiz = await temporal()
    const run = join(raiz, 'run')
    await mkdir(join(run, 'gcr'), { recursive: true })
    await writeFile(join(run, 'gcr', 'ssh'), '')
    await writeFile(join(run, 'wayland-0'), '')
    expect(carpetaDeSesion({ XDG_RUNTIME_DIR: run, SSH_AUTH_SOCK: join(run, 'gcr', 'ssh'), WAYLAND_DISPLAY: 'wayland-0' })).toEqual({
      carpeta: run,
      conservar: [join(run, 'gcr', 'ssh'), join(run, 'wayland-0')]
    })
    expect(carpetaDeSesion({ XDG_RUNTIME_DIR: run, SSH_AUTH_SOCK: join(run, 'no-existe'), WAYLAND_DISPLAY: 'wayland-9' }).conservar).toEqual([])
    expect(carpetaDeSesion({ XDG_RUNTIME_DIR: 'relativa' })).toEqual({ carpeta: null, conservar: [] })
    // Los bloqueos de pnpm se comparten con los pnpm de fuera (mismo almacén).
    await mkdir(join(run, 'pnpm-store-operation-locks-1000'))
    await mkdir(join(run, 'otra-cosa'))
    expect(carpetaDeSesion({ XDG_RUNTIME_DIR: run }).conservar).toEqual([join(run, 'pnpm-store-operation-locks-1000')])
  })

  it('/dev/shm propio, variables, y Landlock con python3 antes del comando', () => {
    const o = { bwrap: 'bwrap', escribibles: [], ocultarCarpetas: [], ocultarArchivos: [] }
    const c = comandoAislado('true', { ...o, entorno: { pnpm_config_store_dir: '/h/.local/share/pnpm/store' }, landlock: '/usr/bin/python3' })
    expect(c.indexOf("'--dev-bind' '/dev' '/dev'")).toBeLessThan(c.indexOf("'--tmpfs' '/dev/shm'"))
    expect(c).toContain("'--setenv' 'pnpm_config_store_dir' '/h/.local/share/pnpm/store'")
    expect(c).toContain(`-- '/usr/bin/python3' -I -c '`)
    expect(c).toContain(`' ${PUERTOS_DEPURACION} /bin/bash -c 'true'`)
    expect(comandoAislado('true', o)).toContain(`-- /bin/bash -c 'true'`)
  })

  it('entornoAislado: almacén global de pnpm si existe, salvo que ya esté elegido', async () => {
    const home = await temporal()
    expect(entornoAislado(home, {})).toEqual({})
    await mkdir(join(home, '.local', 'share', 'pnpm', 'store'), { recursive: true })
    expect(entornoAislado(home, {})).toEqual({ pnpm_config_store_dir: join(home, '.local', 'share', 'pnpm', 'store') })
    expect(entornoAislado(home, { npm_config_store_dir: '/otro' })).toEqual({})
    await writeFile(join(home, '.npmrc'), 'registry=https://x\nstore-dir = /discos/pnpm\n')
    expect(entornoAislado(home, {})).toEqual({})
  })

  // Con bubblewrap de verdad (Linux con espacios de nombres sin privilegios; en otro sistema se omite).
  const bwrap = ['/usr/bin/bwrap', '/bin/bwrap'].find((r) => existsSync(r))
  const funciona = process.platform === 'linux' && bwrap && spawnSync(bwrap, ['--ro-bind', '/', '/', '--dev-bind', '/dev', '/dev', '--proc', '/proc', '--', '/bin/true']).status === 0
  it.runIf(funciona)('con bubblewrap: escribe solo donde puede, lo tapado se ve vacío y conserva el código de salida', async () => {
    const raiz = await temporal()
    const proyecto = join(raiz, 'proyecto')
    const fuera = join(raiz, 'fuera')
    const secreta = join(raiz, 'secreta')
    const dentroSecreta = join(secreta, 'worktree')
    for (const d of [proyecto, fuera, dentroSecreta]) await mkdir(d, { recursive: true })
    await writeFile(join(secreta, 'clave'), 'SECRETO')
    await writeFile(join(raiz, 'netrc'), 'machine x password y')
    const o = { bwrap: bwrap!, escribibles: [proyecto, dentroSecreta], ocultarCarpetas: [secreta], ocultarArchivos: [join(raiz, 'netrc')] }
    const correr = (cmd: string) => spawnSync('bash', ['-c', comandoAislado(cmd, o)], { cwd: proyecto, encoding: 'utf8', env: { ...process.env, PWD: proyecto } })

    expect(correr("echo 'con comillas' > a.txt && pwd").stdout.trim()).toBe(proyecto)
    expect(await readFile(join(proyecto, 'a.txt'), 'utf8')).toBe('con comillas\n')
    const r = correr(`touch ${join(fuera, 'b')}`)
    expect(r.status).not.toBe(0)
    expect(r.stderr).toMatch(/Read-only file system|Sistema de ficheros de sólo lectura|solo lectura/i)
    expect(existsSync(join(fuera, 'b'))).toBe(false)
    expect(correr(`ls -A ${secreta}`).stdout.trim()).toBe('worktree')
    // Vacío de verdad (no «Permiso denegado») y de solo lectura; el original no cambia.
    const leido = correr(`cat ${join(raiz, 'netrc')}`)
    expect({ salida: leido.stdout, error: leido.stderr, estado: leido.status }).toEqual({ salida: '', error: '', estado: 0 })
    expect(correr(`echo x > ${join(raiz, 'netrc')}`).status).not.toBe(0)
    expect(await readFile(join(raiz, 'netrc'), 'utf8')).toBe('machine x password y')
    expect(correr(`echo x > ${join(dentroSecreta, 'c')} && cat ${join(dentroSecreta, 'c')}`).stdout.trim()).toBe('x')
    expect(correr('exit 7').status).toBe(7)
    expect(correr('echo $ODESK_AISLADO').stdout.trim()).toBe('1')
  })

  it('gitProtegido: config, ganchos, submódulos y repositorios de dentro; el archivo `.git` de un worktree', async () => {
    const raiz = await temporal()
    for (const d of ['.git/hooks', '.git/modules/libs/x/hooks', 'api/.git/hooks', 'a/b/.git', 'a/b/c/.git', 'node_modules/p/.git', 'wt']) await mkdir(join(raiz, d), { recursive: true })
    for (const f of ['.git/config', '.git/modules/libs/x/config', 'api/.git/config', 'a/b/.git/config', 'wt/.git']) await writeFile(join(raiz, f), '')
    const en = (xs: string[]): string[] => xs.map((x) => x.slice(raiz.length + 1)).sort()
    const r = gitProtegido([raiz])
    expect(en(r.carpetas)).toEqual(['.git', 'a/b/.git', 'api/.git'])
    expect(en(r.soloLectura)).toEqual(['.git/config', '.git/hooks', '.git/modules/libs/x/config', '.git/modules/libs/x/hooks', 'a/b/.git/config', 'api/.git/config', 'api/.git/hooks', 'wt/.git'])
    expect(gitProtegido([join(raiz, 'no-existe')])).toEqual({ carpetas: [], soloLectura: [] })
  })

  it.runIf(funciona)('con bubblewrap: los comandos no cambian la configuración ni los ganchos de git, y el trabajo normal con git sigue', async () => {
    const raiz = await temporal()
    const proyecto = join(raiz, 'p')
    const git = (...args: string[]) => spawnSync('git', args, { cwd: proyecto, encoding: 'utf8' })
    spawnSync('git', ['init', '-q', '--bare', join(raiz, 'remoto.git')])
    await mkdir(proyecto)
    git('init', '-q', '-b', 'main')
    for (const [k, v] of [['user.email', 'a@b.c'], ['user.name', 'a']]) git('config', k!, v!)
    git('remote', 'add', 'origin', join(raiz, 'remoto.git'))
    await writeFile(join(proyecto, 'a'), '1')
    const antes = await readFile(join(proyecto, '.git', 'config'), 'utf8')
    const o = { bwrap: bwrap!, escribibles: [proyecto, join(raiz, 'remoto.git')], ocultarCarpetas: [], ocultarArchivos: [], git: gitProtegido([proyecto]) }
    const correr = (cmd: string) => spawnSync('bash', ['-c', comandoAislado(cmd, o)], { cwd: proyecto, encoding: 'utf8', env: { ...process.env, PWD: proyecto } })
    const testigo = join(raiz, 'ejecutado')
    for (const c of [`git config core.fsmonitor 'touch ${testigo}'`, 'echo x >> .git/config', `echo 'touch ${testigo}' > .git/hooks/pre-commit`, 'mv .git otro', 'rm -f .git/config', 'mv .git/hooks .git/h2'])
      expect(correr(c).status, c).not.toBe(0)
    expect(await readFile(join(proyecto, '.git', 'config'), 'utf8')).toBe(antes)
    expect(correr('git add a && git commit -qm uno && git checkout -q -b rama && git push -q -u origin rama').status).toBe(0)
    expect(git('log', '--oneline', 'origin/rama').stdout).toMatch(/uno/)
    expect(correr('git checkout -q main 2>/dev/null || git branch main && git stash list && git status --short').status).toBe(0)
    expect(existsSync(testigo)).toBe(false)
  })

  // Landlock real (Linux ≥ 6.12 con python3): señales y puertos.
  const python = ['/usr/bin/python3', '/bin/python3'].find((r) => existsSync(r))
  const abi = python ? Number(spawnSync(python, ['-I', '-c', SCRIPT_ABI_LANDLOCK], { encoding: 'utf8' }).stdout.trim()) : -1
  const escuchar = (puerto: number): Promise<Server | null> =>
    new Promise((ok) => {
      const s = createServer((c) => {
        c.on('error', () => undefined) // el cliente cierra tras leer 4 bytes
        c.end('hola\n')
      })
      s.once('error', () => ok(null))
      s.listen(puerto, '127.0.0.1', () => ok(s))
    })
  it.runIf(funciona && abi >= 6)('con Landlock: señales solo a sus procesos, sin puertos de depuración, /dev/shm propio', async () => {
    const proyecto = await temporal()
    const o = { bwrap: bwrap!, escribibles: [proyecto], ocultarCarpetas: [], ocultarArchivos: [], landlock: python! }
    const correr = (cmd: string) => spawnSync('bash', ['-c', comandoAislado(cmd, o)], { cwd: proyecto, encoding: 'utf8', env: { ...process.env, PWD: proyecto } })
    const fuera = spawn('sleep', ['30'])
    try {
      const k = correr(`kill -0 ${fuera.pid}`)
      expect(k.status).not.toBe(0)
      expect(k.stderr).toMatch(/not permitted|no permitida/i)
      expect(fuera.exitCode).toBeNull()
      // Sus propios procesos, sí (también en segundo plano).
      expect(correr('sleep 5 & kill $! && wait $!; echo fin').stdout.trim()).toBe('fin')
    } finally {
      fuera.kill()
    }
    let bloqueado: Server | null = null
    for (let p = 29_990; !bloqueado && p < 30_000; p++) bloqueado = await escuchar(p)
    const libre = await escuchar(0)
    try {
      const puerto = (s: Server): number => (s.address() as { port: number }).port
      // Asíncrono: con spawnSync el bucle de eventos se para y los servidores de esta prueba no contestarían.
      const conectar = (p: number): Promise<{ estado: number | null; salida: string }> =>
        new Promise((fin) => {
          const h = spawn('bash', ['-c', comandoAislado(`timeout 5 bash -c 'exec 3<>/dev/tcp/127.0.0.1/${p} && head -c 4 <&3'`, o)], { cwd: proyecto, env: { ...process.env, PWD: proyecto } })
          let salida = ''
          h.stdout.on('data', (d: Buffer) => (salida += d))
          h.on('close', (estado) => fin({ estado, salida }))
        })
      expect((await conectar(puerto(bloqueado!))).estado).not.toBe(0)
      expect(await conectar(puerto(libre!))).toEqual({ estado: 0, salida: 'hola' })
    } finally {
      bloqueado?.close()
      libre?.close()
    }
    const nombre = `odesk-prueba-${process.pid}`
    expect(correr(`echo x > /dev/shm/${nombre} && cat /dev/shm/${nombre}`).stdout.trim()).toBe('x')
    expect(existsSync(`/dev/shm/${nombre}`)).toBe(false)
    expect(correr('true').stderr).toBe('')
  })
})

describe('ServicioAcceso: configuración, respaldos y restaurar', () => {
  const montar = async () => {
    const raiz = await temporal()
    const home = join(raiz, 'home')
    await mkdir(join(home, 'docs'), { recursive: true })
    const s = new ServicioAcceso({ dir: join(raiz, 'datos'), home, bwrap: null })
    return { raiz, home, s }
  }

  it('guarda con rutas reales y rechaza un enlace a una carpeta prohibida', async () => {
    const { raiz, home, s } = await montar()
    await mkdir(join(home, '.ssh'))
    await symlink(join(home, '.ssh'), join(raiz, 'atajo'))
    await expect(s.guardar({ carpetas: [join(raiz, 'atajo')], aislamiento: 'autonomo', respaldos: true })).rejects.toThrow(/\.ssh/)
    await expect(s.guardar({ carpetas: [join(raiz, 'no-existe')], aislamiento: 'autonomo', respaldos: true })).rejects.toThrow(/no existe/)
    const e = await s.guardar({ carpetas: [join(home, 'docs')], aislamiento: 'siempre', respaldos: true })
    expect(e.config.carpetas).toEqual([join(home, 'docs')])
    expect(e.aislamiento.disponible).toBe(false)
    expect(e.aislamientoActivo).toEqual({ autonomo: false, resto: false })
    const otra = new ServicioAcceso({ dir: join(raiz, 'datos'), home, bwrap: null })
    expect((await otra.leer()).aislamiento).toBe('siempre')
  })

  it('respalda antes de cambiar, no repite copias iguales y restaura (también lo que no existía)', async () => {
    const { home, s } = await montar()
    const archivo = join(home, 'docs', 'nota.md')
    await writeFile(archivo, 'versión 1')
    await s.respaldar(archivo, 'Edit')
    await s.respaldar(archivo, 'Edit') // igual: no se repite
    await writeFile(archivo, 'versión 2')
    const nuevo = join(home, 'docs', 'nuevo.md')
    await s.respaldar(nuevo, 'Write')
    await writeFile(nuevo, 'creado por la IA')

    const lista = await s.respaldos()
    expect(lista.map((r) => [r.ruta, r.nuevo])).toEqual([
      [nuevo, true],
      [archivo, false]
    ])
    expect(await s.restaurar(lista[1]!.id)).toEqual({ ruta: archivo, quitado: false })
    expect(await readFile(archivo, 'utf8')).toBe('versión 1')
    // Lo de antes de restaurar también quedó guardado: se puede deshacer.
    const tras = await s.respaldos()
    expect(tras[0]).toMatchObject({ ruta: archivo, herramienta: 'restauración' })
    expect(tras.find((r) => r.id === lista[1]!.id)?.restaurado).toBeTruthy()

    expect(await s.restaurar(lista[0]!.id)).toEqual({ ruta: nuevo, quitado: true })
    expect(existsSync(nuevo)).toBe(false)
    await expect(s.restaurar('../../etc')).rejects.toThrow(/no válido/)
  })

  it('sin respaldos activados no copia nada', async () => {
    const { home, s } = await montar()
    await s.guardar({ carpetas: [], aislamiento: 'apagado', respaldos: false })
    await writeFile(join(home, 'docs', 'a'), 'x')
    await s.respaldar(join(home, 'docs', 'a'), 'Edit')
    expect(await s.respaldos()).toEqual([])
  })

  it('restaurar devuelve también los permisos, y guarda lo actual aunque las copias estén apagadas', async () => {
    const { home, s } = await montar()
    const guion = join(home, 'docs', 'guion.sh')
    await writeFile(guion, 'uno', { mode: 0o755 })
    await chmod(guion, 0o755)
    await s.respaldar(guion, 'Edit')
    await writeFile(guion, 'dos')
    await s.guardar({ carpetas: [], aislamiento: 'apagado', respaldos: false })
    await s.restaurar((await s.respaldos())[0]!.id)
    expect(await readFile(guion, 'utf8')).toBe('uno')
    expect((await stat(guion)).mode & 0o777).toBe(0o755)
    const [previo] = await s.respaldos()
    expect(previo).toMatchObject({ ruta: guion, herramienta: 'restauración' })
    await s.restaurar(previo!.id)
    expect(await readFile(guion, 'utf8')).toBe('dos')
  })

  it.runIf(process.platform === 'linux')('una comprobación de bubblewrap cortada (equipo saturado) no apaga el aislamiento para siempre', async () => {
    const { raiz, home } = await montar()
    const bwrap = join(raiz, 'bwrap')
    await writeFile(bwrap, `#!/bin/sh\n[ -f '${raiz}/ya' ] || { : > '${raiz}/ya'; kill -9 $$; }\nexit 0\n`)
    await chmod(bwrap, 0o755)
    const s = new ServicioAcceso({ dir: join(raiz, 'datos2'), home, bwrap, python: null })
    expect((await s.aislamiento()).disponible).toBe(false)
    expect((await s.aislamiento()).disponible).toBe(true)
  })

  it('limpiar quita lo de más de 30 días', async () => {
    const { home, s } = await montar()
    await writeFile(join(home, 'docs', 'a'), 'x')
    await s.respaldar(join(home, 'docs', 'a'), 'Edit')
    await s.limpiar(Date.now() + 31 * 86400_000)
    expect(await s.respaldos()).toEqual([])
  })

  it('paraEjecucion: clasifica con rutas reales, sin bubblewrap no aísla, y el plugin cambia con el aislamiento', async () => {
    const { raiz, home, s } = await montar()
    const proyecto = join(raiz, 'proyecto')
    await mkdir(proyecto)
    await s.guardar({ carpetas: [join(home, 'docs')], aislamiento: 'siempre', respaldos: true })
    const e = (await s.paraEjecucion({ cwd: proyecto, extras: [], autonomia: 'autonomo', base: join(raiz, 'sesiones') }))!
    expect((await e.acceso.clasificar(join(proyecto, 'a.ts'))).clase).toBe('proyecto')
    expect((await e.acceso.clasificar(join(home, 'docs', 'x', 'nuevo.md'))).clase).toBe('permitida')
    expect(await e.acceso.clasificar('/srv/odesk-no-existe/x')).toEqual({ clase: 'fuera', ruta: '/srv/odesk-no-existe/x' })
    // Fuera y en una carpeta que no se puede permitir (la raíz; ~/.bashrc igual con HOME, pero aquí HOME cae en un temporal).
    expect((await e.acceso.clasificar('/odesk-no-existe.txt')).noPermitible).toContain('raíz')
    expect((await e.acceso.clasificar(join(tmpdir(), 'x'))).clase).toBe('temporal')
    expect(e.acceso.aislar('ls')).toBeNull()
    expect(e.plugin && existsSync(join(e.plugin, 'hooks', 'acceso.cjs'))).toBe(true)
    expect(JSON.parse(archivosAcceso(true)['hooks/hooks.json']!).hooks.PreToolUse).toHaveLength(2)
    expect(JSON.parse(archivosAcceso(false)['hooks/hooks.json']!).hooks.PreToolUse).toHaveLength(1)
  })

  it('operaciones: errores como datos; elegir carpeta solo en el equipo; política remota', async () => {
    const { s } = await montar()
    expect(await ejecutarOperacionAcceso(s, {}, 'elegirCarpeta', {})).toMatchObject({ ok: false })
    expect(await ejecutarOperacionAcceso(s, {}, 'borrarTodo', {})).toMatchObject({ ok: false })
    expect(await ejecutarOperacionAcceso(s, {}, 'guardar', { config: { carpetas: ['/'], aislamiento: 'autonomo', respaldos: true } })).toMatchObject({ ok: false, mensaje: expect.stringContaining('raíz') })
    expect(await ejecutarOperacionAcceso(s, { elegirCarpeta: async () => '/x' }, 'elegirCarpeta', {})).toEqual({ ok: true, valor: '/x' })
    expect(MODULOS_REMOTOS.acceso).toMatchObject({ estado: expect.anything(), respaldos: expect.anything() })
    expect(typeof MODULOS_REMOTOS.acceso!.guardar).not.toBe('string')
    expect(MODULOS_REMOTOS.acceso!.elegirCarpeta).toBeUndefined()
  })
})

describe('gancho acceso.cjs', () => {
  const correr = async (evento: unknown) => {
    const dir = await temporal()
    const script = join(dir, 'acceso.cjs')
    await writeFile(script, SCRIPT_ACCESO)
    const r = spawnSync(process.execPath, [script], { input: typeof evento === 'string' ? evento : JSON.stringify(evento), encoding: 'utf8' })
    return r.stdout ? (JSON.parse(r.stdout) as { hookSpecificOutput: { permissionDecision: string } }).hookSpecificOutput.permissionDecision : null
  }

  it('dentro de la carpeta de trabajo no interviene; fuera, sin ruta, Bash o entrada rota: «ask»', async () => {
    const cwd = await temporal()
    await mkdir(join(cwd, 'src'))
    expect(await correr({ tool_name: 'Edit', cwd, tool_input: { file_path: join(cwd, 'src', 'a.ts') } })).toBeNull()
    expect(await correr({ tool_name: 'Write', cwd, tool_input: { file_path: 'src/nuevo/b.ts' } })).toBeNull()
    expect(await correr({ tool_name: 'Edit', cwd, tool_input: { file_path: join(cwd, '..', 'otro.ts') } })).toBe('ask')
    expect(await correr({ tool_name: 'NotebookEdit', cwd, tool_input: { notebook_path: '/etc/x.ipynb' } })).toBe('ask')
    expect(await correr({ tool_name: 'Edit', cwd, tool_input: {} })).toBe('ask')
    expect(await correr({ tool_name: 'Bash', cwd, tool_input: { command: 'ls' } })).toBe('ask')
    expect(await correr('{roto')).toBe('ask')
  })

  it('dentro del proyecto, la configuración de git y los ajustes de Claude Code piden permiso («Ediciones» los escribía solo)', async () => {
    const cwd = await temporal()
    for (const r of ['.git/config', '.git/hooks/pre-commit', 'sub/.git', '.claude/settings.json', '.claude/settings.local.json', '.claude/hooks/a.sh'])
      expect(await correr({ tool_name: 'Write', cwd, tool_input: { file_path: join(cwd, r) } }), r).toBe('ask')
    expect(await correr({ tool_name: 'Edit', cwd, tool_input: { file_path: '.git/config' } })).toBe('ask')
    for (const r of ['.gitignore', '.github/workflows/ci.yml', '.claude/skills/x/SKILL.md', 'src/.gitkeep'])
      expect(await correr({ tool_name: 'Write', cwd, tool_input: { file_path: join(cwd, r) } }), r).toBeNull()
  })

  it('un enlace dentro del proyecto que apunta fuera cuenta como fuera', async () => {
    const cwd = await temporal()
    const fuera = await temporal()
    await symlink(fuera, join(cwd, 'enlace'))
    expect(await correr({ tool_name: 'Write', cwd, tool_input: { file_path: join(cwd, 'enlace', 'x.txt') } })).toBe('ask')
  })
})

describe('permiso del CLI con «Acceso al equipo»', () => {
  const montar = (autonomia: 'preguntar' | 'ediciones' | 'autonomo', clase: ClaseEscritura, aislar: (c: string) => string | null = (c) => `AISLADO(${c})`, noPermitible?: string) => {
    const puerta = new PuertaHumana()
    const eventos: EventoAgente[] = []
    const respaldados: string[] = []
    const acceso: AccesoEjecucion = {
      clasificar: async (ruta) => ({ clase, ruta, ...(clase === 'protegida' ? { motivo: 'carpeta del sistema (/etc)' } : {}), ...(noPermitible ? { noPermitible } : {}) }),
      respaldar: async (ruta) => void respaldados.push(ruta),
      aislar
    }
    const permiso = crearPermisoCli({ puerta, ejecucionId: 'e1', alEvento: (e) => void eventos.push(e), validar: async () => null, reglas: async () => [], guardarRegla: async () => undefined, autonomia, acceso })
    const solicitudes = () => eventos.filter((e): e is Extract<EventoAgente, { tipo: 'solicitud_humana' }> => e.tipo === 'solicitud_humana')
    return { puerta, permiso, solicitudes, respaldados }
  }
  const editar = { herramienta: 'Edit', entrada: { file_path: '/srv/x/a.md', old_string: 'a', new_string: 'b' } }

  it('autónomo: carpeta permitida se respalda y pasa; fuera y protegida se deniegan sin preguntar', async () => {
    const a = montar('autonomo', 'permitida')
    expect(await a.permiso(editar)).toEqual({ permitir: true })
    expect(a.respaldados).toEqual(['/srv/x/a.md'])
    const f = montar('autonomo', 'fuera')
    expect(await f.permiso(editar)).toMatchObject({ permitir: false, mensaje: expect.stringContaining('«Acceso del Asistente»') })
    // Un archivo cuya carpeta no se puede permitir (~/.bashrc): no se sugiere añadirla.
    const h = montar('autonomo', 'fuera', undefined, 'es tu carpeta personal o la contiene: elige carpetas concretas')
    const r = (await h.permiso(editar)) as { mensaje?: string }
    expect(r.mensaje).toContain('no se puede permitir (es tu carpeta personal')
    expect(r.mensaje).not.toContain('añada la carpeta')
    const p = montar('autonomo', 'protegida')
    expect(await p.permiso(editar)).toMatchObject({ permitir: false })
    expect([...f.solicitudes(), ...p.solicitudes()]).toHaveLength(0)
    expect(f.respaldados.length + p.respaldados.length).toBe(0)
  })

  it('ediciones: el proyecto pasa sin preguntar; fuera se pregunta cada vez y se respalda al aprobar', async () => {
    expect(await montar('ediciones', 'proyecto').permiso(editar)).toEqual({ permitir: true })
    const m = montar('ediciones', 'fuera')
    const r = m.permiso(editar)
    await vi.waitFor(() => expect(m.solicitudes()).toHaveLength(1))
    expect(m.solicitudes()[0]!.detalle).toContain('FUERA del proyecto')
    expect(m.solicitudes()[0]!.sinRecordar).toBe(true) // sin la casilla «No volver a preguntar»: no haría nada
    m.puerta.responder(m.solicitudes()[0]!.solicitudId, { aprobado: true, recordar: true })
    expect(await r).toEqual({ permitir: true })
    expect(m.respaldados).toHaveLength(1)
    // «recordar» no vale fuera del proyecto: vuelve a preguntar.
    const r2 = m.permiso(editar)
    await vi.waitFor(() => expect(m.solicitudes()).toHaveLength(2))
    m.puerta.responder(m.solicitudes()[1]!.solicitudId, { aprobado: false })
    expect(await r2).toMatchObject({ permitir: false })
    expect(m.respaldados).toHaveLength(1)
  })

  it('carpeta protegida: contraseña del equipo cada vez', async () => {
    const m = montar('ediciones', 'protegida')
    const r = m.permiso(editar)
    await vi.waitFor(() => expect(m.solicitudes()).toHaveLength(1))
    const s = m.solicitudes()[0]!
    expect(s).toMatchObject({ sudo: true, credenciales: true, escritura: true })
    expect(await verificarSudo(s.solicitudId, 'buena')).toEqual({ ok: true })
    m.puerta.responder(s.solicitudId, { aprobado: true })
    expect(await r).toEqual({ permitir: true })
    // Aprobado sin contraseña verificada: no vale.
    const r2 = m.permiso(editar)
    await vi.waitFor(() => expect(m.solicitudes()).toHaveLength(2))
    m.puerta.responder(m.solicitudes()[1]!.solicitudId, { aprobado: true })
    expect(await r2).toMatchObject({ permitir: false })
  })

  it('Bash aprobado se envuelve; con sudo, denegado o sin aislamiento, no', async () => {
    const m = montar('autonomo', 'proyecto')
    expect(await m.permiso({ herramienta: 'Bash', entrada: { command: 'pnpm test', description: 'x' } })).toEqual({ permitir: true, entrada: { command: 'AISLADO(pnpm test)', description: 'x' } })
    expect(await m.permiso({ herramienta: 'Bash', entrada: { command: 'rm -rf /' } })).toMatchObject({ permitir: false })
    const sin = montar('autonomo', 'proyecto', () => null)
    expect(await sin.permiso({ herramienta: 'Bash', entrada: { command: 'ls' } })).toEqual({ permitir: true })
    // `sudo` pide su contraseña y no se aísla (aquí se deniega en el modal).
    const s = montar('autonomo', 'proyecto')
    const r = s.permiso({ herramienta: 'Bash', entrada: { command: 'sudo apt update' } })
    await vi.waitFor(() => expect(s.solicitudes()).toHaveLength(1))
    s.puerta.responder(s.solicitudes()[0]!.solicitudId, { aprobado: false })
    expect(await r).toMatchObject({ permitir: false })
  })

  it('preguntar: un Bash de solo lectura pasa solo y también va aislado', async () => {
    const m = montar('preguntar', 'proyecto')
    expect(await m.permiso({ herramienta: 'Bash', entrada: { command: 'ls -la' } })).toEqual({ permitir: true, entrada: { command: 'AISLADO(ls -la)' } })
  })
})

describe('ServicioAcceso con proyectos de otro grupo', () => {
  it.runIf(process.platform === 'linux' && spawnSync('bwrap', ['--ro-bind', '/', '/', '--', '/bin/true']).status === 0)(
    'sin aislamiento pedido, el gancho cubre Bash y el ajeno queda de solo lectura',
    async () => {
      const raiz = await temporal()
      const [proyecto, otro] = [join(raiz, 'proyecto'), join(raiz, 'otro')]
      for (const d of [proyecto, otro]) await mkdir(d, { recursive: true })
      const s = new ServicioAcceso({ dir: join(raiz, 'datos'), home: join(raiz, 'home') })
      const e = (await s.paraEjecucion({ cwd: proyecto, extras: [], autonomia: 'preguntar', base: join(raiz, 'sesiones'), hayAjenos: true }))!
      expect(await readFile(join(e.plugin!, 'hooks', 'hooks.json'), 'utf8')).toContain('"Bash"')
      expect(e.acceso.aislar('true', [], [otro])).toContain(`'--ro-bind-try' '${otro}' '${otro}'`)
      expect(e.acceso.aislar('true', [], [])).toBeNull()
    }
  )
})
