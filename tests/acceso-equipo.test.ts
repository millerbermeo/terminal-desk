import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EventoAgente } from '@shared/core/agente'
import {
  aislaEn,
  clasificarEscritura,
  comandoAislado,
  guiaAcceso,
  leerConfigGuardada,
  motivoCarpetaNoValida,
  normalizarRuta,
  validarConfigAcceso,
  type AccesoEjecucion,
  type ClaseEscritura
} from '@shared/acceso-equipo'

vi.mock('../src/main/autenticacion', () => ({ verificarPassword: async (p: string) => (p === 'buena' ? { ok: true } : { ok: false, motivo: 'incorrecta' }) }))
import { SCRIPT_ACCESO, ServicioAcceso, archivosAcceso, ejecutarOperacionAcceso } from '../src/main/acceso-equipo'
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
    ['/home/ana/.ssh', '.ssh'],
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
    ['/home/ana/dev/web2/a.ts', 'fuera']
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
    expect(c).toContain("'--ro-bind' '/dev/null' '/h/.netrc'")
    expect(c).toContain(`--chdir "$PWD" -- /bin/bash -c 'echo '\\''hola'\\'' && pwd'`)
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
    expect(correr(`cat ${join(raiz, 'netrc')}`).stdout).toBe('')
    expect(correr(`echo x > ${join(dentroSecreta, 'c')} && cat ${join(dentroSecreta, 'c')}`).stdout.trim()).toBe('x')
    expect(correr('exit 7').status).toBe(7)
    expect(correr('echo $ODESK_AISLADO').stdout.trim()).toBe('1')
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
    expect((await e.acceso.clasificar('/srv/odesk-no-existe/x')).clase).toBe('fuera')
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

  it('un enlace dentro del proyecto que apunta fuera cuenta como fuera', async () => {
    const cwd = await temporal()
    const fuera = await temporal()
    await symlink(fuera, join(cwd, 'enlace'))
    expect(await correr({ tool_name: 'Write', cwd, tool_input: { file_path: join(cwd, 'enlace', 'x.txt') } })).toBe('ask')
  })
})

describe('permiso del CLI con «Acceso al equipo»', () => {
  const montar = (autonomia: 'preguntar' | 'ediciones' | 'autonomo', clase: ClaseEscritura, aislar: (c: string) => string | null = (c) => `AISLADO(${c})`) => {
    const puerta = new PuertaHumana()
    const eventos: EventoAgente[] = []
    const respaldados: string[] = []
    const acceso: AccesoEjecucion = {
      clasificar: async (ruta) => ({ clase, ruta, ...(clase === 'protegida' ? { motivo: 'carpeta del sistema (/etc)' } : {}) }),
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
    expect(await f.permiso(editar)).toMatchObject({ permitir: false, mensaje: expect.stringContaining('Acceso al equipo') })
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
