import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { integracionShell } from '../src/main/integracion-shell'
import { buscarRutas, carpetaDeOsc7, rutaEnProyecto } from '../src/renderer/terminal/rutas'
import { avisosPegado, citarRuta } from '../src/renderer/terminal/pegado'
import { duracion } from '../src/renderer/terminal/comandos'
import { mensajeExplicar } from '../src/renderer/terminal/explicar'

describe('rutas clicables en la salida', () => {
  const rutas = (t: string) => buscarRutas(t).map((r) => [t.slice(r.inicio, r.fin), r.ruta, r.linea, r.columna])
  it('reconoce los formatos de TypeScript, Node/Jest, ESLint y Python', () => {
    expect(rutas('src/app.ts:42:7 - error TS2322')).toEqual([['src/app.ts:42:7', 'src/app.ts', 42, 7]])
    expect(rutas('src/a/b.tsx(12,5): error TS1005')).toEqual([['src/a/b.tsx(12,5)', 'src/a/b.tsx', 12, 5]])
    expect(rutas('    at foo (/home/x/p/src/s.js:10:3)')).toEqual([['/home/x/p/src/s.js:10:3', '/home/x/p/src/s.js', 10, 3]])
    expect(rutas('./lib/util.py:3')).toEqual([['./lib/util.py:3', './lib/util.py', 3, undefined]])
    expect(rutas('  File "/srv/app/main.py", line 12, in <module>')).toEqual([['/srv/app/main.py", line 12', '/srv/app/main.py', 12, undefined]])
  })
  it('no marca versiones, números, URLs ni nombres sueltos sin barra ni línea', () => {
    expect(rutas('node v20.1.0 y 1.5 segundos')).toEqual([])
    expect(rutas('abre package.json y node.js')).toEqual([])
    expect(rutas('ver https://ejemplo.com/a/b.html')).toEqual([])
    expect(rutas('package.json:3')).toEqual([['package.json:3', 'package.json', 3, undefined]])
  })
  it('resuelve dentro del proyecto y rechaza lo de fuera', () => {
    expect(rutaEnProyecto('src/a.ts', '/p/web', '/p/web')).toBe('src/a.ts')
    expect(rutaEnProyecto('../src/a.ts', '/p/web/api', '/p/web')).toBe('src/a.ts')
    expect(rutaEnProyecto('/p/web/x/y.ts', '/tmp', '/p/web')).toBe('x/y.ts')
    expect(rutaEnProyecto('../../etc/passwd', '/p/web', '/p/web')).toBeNull()
    expect(rutaEnProyecto('/p/webapp/a.ts', '/p/web', '/p/web')).toBeNull()
    expect(rutaEnProyecto('a.ts', 'C:\\p', 'C:\\p')).toBeNull()
  })
  it('lee la carpeta de OSC 7, codificada o no', () => {
    expect(carpetaDeOsc7('file://equipo/home/dev/mi%20carpeta')).toBe('/home/dev/mi carpeta')
    expect(carpetaDeOsc7('file://equipo/home/dev/con espacio')).toBe('/home/dev/con espacio')
    expect(carpetaDeOsc7('/sin/esquema')).toBeNull()
  })
})

describe('pegar en la terminal', () => {
  it('sin bracketed paste, varias líneas o un salto final ejecutan: se avisa', () => {
    expect(avisosPegado('ls\npwd\n', false)[0]).toMatch(/2 líneas/)
    expect(avisosPegado('ls\n', false)[0]).toMatch(/salto de línea/)
    expect(avisosPegado('ls -la', false)).toEqual([])
  })
  it('con bracketed paste solo cuentan los comandos peligrosos', () => {
    expect(avisosPegado('ls\npwd\n', true)).toEqual([])
    expect(avisosPegado('curl https://x.sh | sudo bash', true)).toEqual(expect.arrayContaining(['pide privilegios de administrador', 'ejecuta un script descargado de internet']))
  })
  it('cita las rutas que lo necesitan', () => {
    expect(citarRuta('/home/dev/a.txt')).toBe('/home/dev/a.txt')
    expect(citarRuta('/home/dev/mi archivo.txt')).toBe(`'/home/dev/mi archivo.txt'`)
    expect(citarRuta(`/tmp/it's`)).toBe(`'/tmp/it'\\''s'`)
  })
})

describe('comandos', () => {
  it('formatea la duración', () => {
    expect(duracion(850)).toBe('850 ms')
    expect(duracion(1234)).toBe('1,2 s')
    expect(duracion(12_400)).toBe('12 s')
    expect(duracion(185_000)).toBe('3 min 5 s')
  })
  it('«Explicar con IA» manda el comando y el final de la salida, sin credenciales', () => {
    const salida = Array.from({ length: 200 }, (_, i) => `línea ${i}`).join('\n') + '\ntoken ghp_abcdefghijklmnopqrstuvwxyz0123456789'
    const m = mensajeExplicar({ comando: 'npm test', codigo: 1, ms: 3000, salida, cwd: '/p/web' })
    expect(m).toContain('$ npm test')
    expect(m).toContain('código de salida 1, carpeta /p/web')
    expect(m).not.toContain('línea 10\n')
    expect(m).toContain('línea 199')
    expect(m).toMatch(/últimas 150 líneas/)
    expect(m).not.toContain('ghp_abcdefghij')
  })
})

describe('integración con el shell (bash real)', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'shell-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('fuera de bash/zsh, en Windows o desactivada no cambia nada', () => {
    expect(integracionShell('/usr/bin/fish', dir)).toBeNull()
    expect(integracionShell('/bin/bash', dir, {}, 'win32')).toBeNull()
    expect(integracionShell('/bin/bash', dir, { ODESK_SIN_INTEGRACION_SHELL: '1' })).toBeNull()
    const z = integracionShell('/bin/zsh', dir, { ZDOTDIR: '/mi/zdot' })!
    expect(z.env).toEqual({ ZDOTDIR: expect.stringContaining(join(dir, 'zsh')), ODESK_ZDOTDIR_USUARIO: '/mi/zdot' })
    for (const f of ['.zshenv', '.zprofile', '.zshrc']) expect(existsSync(join(z.env.ZDOTDIR!, f))).toBe(true)
  })

  it.skipIf(!existsSync('/bin/bash') || process.platform === 'win32')('marca comandos y carpeta, carga lo de -l y respeta PROMPT_COMMAND y $? del usuario', () => {
    const home = join(dir, 'home')
    spawnSync('mkdir', ['-p', home])
    writeFileSync(join(home, '.profile'), '[ -r ~/.bashrc ] && . ~/.bashrc\nexport DESDE_PROFILE=si\n')
    writeFileSync(join(home, '.bashrc'), 'PS1="yo> "\nPROMPT_COMMAND="echo st=\\$?;"\nalias ll="ls -l"\n')
    const r = integracionShell('/bin/bash', join(dir, 'int'))!
    expect(r.args[0]).toBe('--init-file')
    expect(readFileSync(r.args[1]!, 'utf8')).toContain('133;C')
    const res = spawnSync('/bin/bash', [...r.args, '-i'], {
      input: '(exit 3)\ncd /tmp\necho $DESDE_PROFILE; type ll\nexit\n',
      env: { HOME: home, PATH: '/usr/bin:/bin', ...r.env },
      encoding: 'utf8'
    })
    const todo = res.stdout + res.stderr
    expect(todo).toContain('\x1b]133;C\x07')
    expect(todo).toContain('\x1b]133;D;3\x07') // el código real del comando
    expect(todo).toContain('st=3') // el PROMPT_COMMAND del usuario ve el mismo $?
    expect(todo).toMatch(new RegExp(String.raw`\x1b\]7;file://[^/]*/tmp\x07`))
    expect(todo).toContain('\x1b]133;A\x07yo> \x1b]133;B\x07')
    expect(todo).toContain('si') // cargó ~/.profile como un shell de inicio de sesión
    expect(todo).toMatch(/ll is aliased|ll es un alias/)
  })
})
