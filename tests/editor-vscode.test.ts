import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buscarEnTexto, crearPatron, filtroRutas, opcionesBusqueda, reemplazarEnTexto, vistaReemplazo } from '@shared/busqueda-proyecto'
import { atajoEditor, atajoGlobal } from '@shared/atajos'
import { GestorArchivos } from '../src/main/archivos'
import {
  PREFIJO_DIFF,
  PREFIJO_PREVIA,
  abrirPestana,
  apilarCerradas,
  filtrarPorTexto,
  finDeLinea,
  fijarPestana,
  grupoVacio,
  lineaColumna,
  marcasMargen,
  modoPaleta,
  moverPestana,
  pestanasACerrar,
  quitarPestanas,
  prefijoProyecto,
  rutaDePestana,
  rutaEnProyecto,
  textoDisco,
  textoEditor,
  sangriaDe,
  simbolosDe,
  tipoPestana,
  type Grupo
} from '../src/renderer/editor/vscode'
import { insigniaDe } from '../src/renderer/editor/lenguajes'

const re = (q: string, o = {}): RegExp => {
  const p = crearPatron(q, o)
  if (!(p instanceof RegExp)) throw new Error(p.error)
  return p
}

describe('buscar y reemplazar en el proyecto (lógica pura)', () => {
  it('mayúsculas, palabra completa y regex', () => {
    const t = 'Hola hola holanda\nHOLA'
    expect(buscarEnTexto(t, re('hola')).length).toBe(4)
    expect(buscarEnTexto(t, re('hola', { mayus: true })).length).toBe(2)
    expect(buscarEnTexto(t, re('hola', { palabra: true })).length).toBe(3)
    expect(buscarEnTexto(t, re('^HOLA$', { regex: true, mayus: true })).map((c) => c.linea)).toEqual([2])
  })
  it('las palabras completas valen con acentos y la consulta literal no interpreta símbolos', () => {
    expect(buscarEnTexto('canción cancion', re('cancion', { palabra: true })).map((c) => c.col)).toEqual([8])
    expect(buscarEnTexto('a.b axb', re('a.b')).length).toBe(1)
  })
  it('regex inválida, vacía o que casa con nada da un error legible', () => {
    expect(crearPatron('(', { regex: true })).toEqual({ error: expect.stringContaining('Expresión no válida') })
    expect(crearPatron('')).toEqual({ error: 'Escribe qué buscar' })
    expect(crearPatron('x*', { regex: true })).toEqual({ error: 'La expresión coincide con texto vacío' })
  })
  it('línea, columna, vista recortada y posición dentro de la vista', () => {
    const larga = `${'x'.repeat(300)}AQUI${'y'.repeat(300)}`
    const [c] = buscarEnTexto(`uno\n${larga}`, re('AQUI', { mayus: true }))
    expect(c).toMatchObject({ linea: 2, col: 300, largo: 4 })
    expect(c!.vista.slice(c!.inicioVista, c!.inicioVista + 4)).toBe('AQUI')
    expect(c!.vista.startsWith('…')).toBe(true)
    expect(c!.vista.length).toBeLessThanOrEqual(161)
    const [d] = buscarEnTexto('a\r\nbcd', re('c'))
    expect(d).toMatchObject({ linea: 2, col: 1, vista: 'bcd', inicioVista: 1 })
  })
  it('respeta el tope por archivo', () => {
    expect(buscarEnTexto('a '.repeat(500), re('a'), 10)).toHaveLength(10)
  })
  it('reemplazo literal no interpreta $ y con regex usa los grupos', () => {
    expect(reemplazarEnTexto('foo foo', re('foo'), '$1x', false)).toEqual({ texto: '$1x $1x', cuenta: 2 })
    expect(reemplazarEnTexto('a=1, b=2', re('(\\w)=(\\d)', { regex: true }), '$2=$1', true)).toEqual({ texto: '1=a, 2=b', cuenta: 2 })
    expect(reemplazarEnTexto('xfoo foo', re('(?<=x)foo', { regex: true }), 'BAR', true)).toEqual({ texto: 'xBAR foo', cuenta: 1 })
    expect(reemplazarEnTexto('nada', re('zzz'), 'y', false)).toEqual({ texto: 'nada', cuenta: 0 })
  })
  it('vista previa del reemplazo de una línea', () => {
    expect(vistaReemplazo('const a = 1', 6, 1, re('a'), 'b', false)).toBe('const b = 1')
    expect(vistaReemplazo('x=1', 0, 3, re('(\\w)=(\\d)', { regex: true }), '$2:$1', true)).toBe('1:x')
  })
  it('incluir y excluir como en VS Code: carpetas, extensiones en cualquier nivel y llaves', () => {
    const f = filtroRutas('src, *.md', 'dist, **/*.test.ts')
    expect(f('src/a.ts')).toBe(true)
    expect(f('src/a.test.ts')).toBe(false)
    expect(f('docs/guia.md')).toBe(true)
    expect(f('lib/x.ts')).toBe(false)
    expect(f('src/dist/x.ts')).toBe(false)
    expect(filtroRutas('', '')('cualquier/cosa')).toBe(true)
    expect(filtroRutas('*.{ts,tsx}')('a/b.tsx')).toBe(true)
    expect(filtroRutas('/src')('otro/src/a')).toBe(false)
  })
  it('las opciones que llegan por IPC se limpian', () => {
    expect(opcionesBusqueda({ mayus: 'si', regex: true, incluir: 5, extra: 1 })).toEqual({ mayus: false, palabra: false, regex: true, incluir: '', excluir: '' })
    expect(opcionesBusqueda(null)).toEqual({ mayus: false, palabra: false, regex: false, incluir: '', excluir: '' })
  })
})

describe('GestorArchivos: búsqueda, reemplazo, HEAD, rama e imágenes', () => {
  const repo = async (): Promise<{ d: string; g: GestorArchivos; anotados: string[] }> => {
    const d = await mkdtemp(join(tmpdir(), 'vsc-'))
    execFileSync('git', ['init', '-q', '-b', 'principal'], { cwd: d })
    execFileSync('git', ['config', 'user.email', 'a@b.c'], { cwd: d })
    execFileSync('git', ['config', 'user.name', 'a'], { cwd: d })
    await mkdir(join(d, 'src'))
    await mkdir(join(d, 'dist'))
    await writeFile(join(d, '.gitignore'), 'dist\n')
    await writeFile(join(d, 'src/a.ts'), 'const hola = 1\nhola()\n')
    await writeFile(join(d, 'src/b.ts'), 'adiós\n')
    await writeFile(join(d, 'dist/c.js'), 'hola\n')
    await writeFile(join(d, 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]))
    await writeFile(join(d, 'bin.dat'), Buffer.from([0, 1, 104, 111, 108, 97]))
    execFileSync('git', ['add', '.'], { cwd: d })
    execFileSync('git', ['commit', '-qm', 'base'], { cwd: d })
    const anotados: string[] = []
    const g = new GestorArchivos({
      raiz: async () => d,
      papelera: async () => undefined,
      historial: { antes: async (_p, r) => void anotados.push(`antes:${r}`), despues: async (_p, r) => void anotados.push(`despues:${r}`) }
    })
    return { d, g, anotados }
  }

  it('una expresión regular que no termina se corta y se explica, sin congelar la app', async () => {
    const { d, g } = await repo()
    await writeFile(join(d, 'src/largo.txt'), 'a'.repeat(40) + '!\n')
    const inicio = Date.now()
    const r = await g.buscarTexto('p', '(a+)+$', { regex: true, incluir: 'src/largo.txt' })
    expect(r.error).toMatch(/tarda demasiado.*largo\.txt/)
    const c = await g.reemplazarTexto('p', '(a+)+$', { regex: true }, 'x', ['src/largo.txt'])
    expect(c).toMatchObject({ archivos: 0, errores: [{ ruta: 'src/largo.txt' }] })
    expect(Date.now() - inicio).toBeLessThan(6_000)
    expect((await g.buscarTexto('p', 'h(o)la', { regex: true })).total).toBeGreaterThan(0)
  })

  it('busca en los archivos de texto, respeta .gitignore y salta binarios', async () => {
    const { g } = await repo()
    const r = await g.buscarTexto('p', 'hola', {})
    expect(r.archivos.map((a) => a.ruta)).toEqual(['src/a.ts'])
    expect(r.total).toBe(2)
    expect(r.archivos[0]!.coincidencias.map((c) => c.linea)).toEqual([1, 2])
    expect((await g.buscarTexto('p', 'hola', { excluir: 'src' })).total).toBe(0)
    expect((await g.buscarTexto('p', '(', { regex: true })).error).toMatch(/no válida/)
  })
  it('reemplaza, guarda en el historial y cuenta lo hecho', async () => {
    const { d, g, anotados } = await repo()
    const r = await g.reemplazarTexto('p', 'hola', { palabra: true }, 'chao', ['src/a.ts', 'src/b.ts', '../fuera.txt'])
    expect(r).toMatchObject({ archivos: 1, reemplazos: 2 })
    expect(r.errores.map((e) => e.ruta)).toEqual(['../fuera.txt'])
    expect(await readFile(join(d, 'src/a.ts'), 'utf8')).toBe('const chao = 1\nchao()\n')
    expect(anotados).toEqual(['antes:src/a.ts', 'despues:src/a.ts'])
  })
  it('contenido en HEAD, rama e imágenes', async () => {
    const { d, g } = await repo()
    await writeFile(join(d, 'src/a.ts'), 'cambiado\n')
    expect(await g.contenidoGit('p', 'src/a.ts')).toBe('const hola = 1\nhola()\n')
    await writeFile(join(d, 'nuevo.ts'), 'x')
    expect(await g.contenidoGit('p', 'nuevo.ts')).toBeNull()
    expect(await g.rama('p')).toBe('principal')
    const img = await g.leerImagen('p', 'logo.png')
    expect(img).toMatchObject({ ok: true, bytes: 7 })
    expect(img.ok && img.url.startsWith('data:image/png;base64,')).toBe(true)
    expect(await g.leerImagen('p', 'src/a.ts')).toEqual({ ok: false, motivo: 'no-es-imagen' })
    expect(await g.leerImagen('p', 'falta.png')).toEqual({ ok: false, motivo: 'no-existe' })
    await expect(g.leerImagen('p', '../x.png')).rejects.toThrow()
  })
  it('sin repositorio: sin rama ni HEAD', async () => {
    const d = await mkdtemp(join(tmpdir(), 'sin-git-'))
    await writeFile(join(d, 'a.txt'), 'x')
    const g = new GestorArchivos({ raiz: async () => d, papelera: async () => undefined })
    expect(await g.rama('p')).toBeNull()
    expect(await g.contenidoGit('p', 'a.txt')).toBeNull()
  })
})

describe('pestañas y columnas', () => {
  const g0 = (...pestanas: string[]): Grupo => ({ id: 0, pestanas, activa: pestanas.at(-1) ?? null, previa: null })

  it('un clic abre en vista previa y la siguiente la sustituye; editar o doble clic la fija', () => {
    let gs = abrirPestana([grupoVacio()], 0, 'a.ts', true).grupos
    expect(gs[0]).toMatchObject({ pestanas: ['a.ts'], previa: 'a.ts' })
    gs = abrirPestana(gs, 0, 'b.ts', true).grupos
    expect(gs[0]).toMatchObject({ pestanas: ['b.ts'], previa: 'b.ts', activa: 'b.ts' })
    gs = fijarPestana(gs, 'b.ts')
    gs = abrirPestana(gs, 0, 'c.ts', true).grupos
    expect(gs[0]!.pestanas).toEqual(['b.ts', 'c.ts'])
    gs = abrirPestana(gs, 0, 'c.ts', false).grupos
    expect(gs[0]!.previa).toBeNull()
  })
  it('se abre junto a la activa; un archivo ya abierto en otra columna se enfoca allí', () => {
    let gs: Grupo[] = [{ id: 0, pestanas: ['a', 'b', 'c'], activa: 'a', previa: null }]
    gs = abrirPestana(gs, 0, 'n', false).grupos
    expect(gs[0]!.pestanas).toEqual(['a', 'n', 'b', 'c'])
    const r = abrirPestana(gs, 1, 'x', false)
    expect(r.grupo).toBe(1)
    expect(r.grupos[1]).toMatchObject({ id: 1, pestanas: ['x'] })
    const otra = abrirPestana(r.grupos, 1, 'b', false)
    expect(otra.grupo).toBe(0)
    expect(otra.grupos[0]!.activa).toBe('b')
    expect(otra.grupos[1]!.pestanas).toEqual(['x'])
  })
  it('cerrar la activa pasa a la de la derecha; la columna vacía desaparece y conserva su id', () => {
    const gs: Grupo[] = [g0('a', 'b', 'c'), { id: 7, pestanas: ['z'], activa: 'z', previa: null }]
    gs[0]!.activa = 'b'
    const r = quitarPestanas(gs, new Set(['b']))
    expect(r[0]).toMatchObject({ pestanas: ['a', 'c'], activa: 'c' })
    const sinIzq = quitarPestanas(gs, new Set(['a', 'b', 'c']))
    expect(sinIzq).toEqual([{ id: 7, pestanas: ['z'], activa: 'z', previa: null }])
    expect(quitarPestanas([g0('a')], new Set(['a']))).toEqual([{ id: 0, pestanas: [], activa: null, previa: null }])
  })
  it('menú: cerrar otras, a la derecha, guardadas y todas', () => {
    const g = g0('a', 'b', 'c', 'd')
    expect(pestanasACerrar(g, 'b', 'otras', () => false)).toEqual(['a', 'c', 'd'])
    expect(pestanasACerrar(g, 'b', 'derecha', () => false)).toEqual(['c', 'd'])
    expect(pestanasACerrar(g, 'b', 'guardadas', (k) => k === 'c')).toEqual(['a', 'b', 'd'])
    expect(pestanasACerrar(g, 'b', 'todas', () => false)).toEqual(['a', 'b', 'c', 'd'])
  })
  it('mover a la otra columna (y volver deja una sola)', () => {
    let gs = moverPestana([g0('a', 'b')], 'b', 1)
    expect(gs.map((g) => g.pestanas)).toEqual([['a'], ['b']])
    gs = moverPestana(gs, 'b', 0)
    expect(gs.map((g) => g.pestanas)).toEqual([['a', 'b']])
    gs = moverPestana(moverPestana([g0('a', 'b')], 'b', 1), 'a', 1)
    expect(gs.map((g) => g.pestanas)).toEqual([['b', 'a']])
  })
  it('pila de cerradas sin repetidos y con tope', () => {
    expect(apilarCerradas(['a', 'b'], ['a', 'c'])).toEqual(['b', 'a', 'c'])
    expect(apilarCerradas([], Array.from({ length: 40 }, (_, i) => `f${i}`), 30)).toHaveLength(30)
  })
  it('claves especiales de diff y vista previa', () => {
    expect(tipoPestana(`${PREFIJO_DIFF}a/b.ts`)).toBe('diff')
    expect(tipoPestana(`${PREFIJO_PREVIA}r.md`)).toBe('previa')
    expect(tipoPestana('a.ts')).toBe('archivo')
    expect(rutaDePestana(`${PREFIJO_DIFF}a/b.ts`)).toBe('a/b.ts')
  })
})

describe('símbolos, margen, formato y paleta', () => {
  it('símbolos de TypeScript', () => {
    const ts = [
      'export interface Uno {}',
      'type Dos = string',
      'export default async function tres() {}',
      'const cuatro = async (a: number) => a',
      'export class Cinco {',
      '  private metodo(x: string): void {',
      '  if (x) {',
      '}',
      'export const LIMITE = 3',
      'export const Comp = forwardRef(() => null)',
      '// function comentada() {}'
    ].join('\n')
    expect(simbolosDe('a.ts', ts).map((s) => `${s.tipo}:${s.nombre}:${s.linea}`)).toEqual([
      'interfaz:Uno:1',
      'tipo:Dos:2',
      'función:tres:3',
      'función:cuatro:4',
      'clase:Cinco:5',
      'método:metodo:6',
      'variable:LIMITE:9',
      'variable:Comp:10'
    ])
  })
  it('símbolos de Python, Go y títulos de Markdown (sin los de bloques de código)', () => {
    expect(simbolosDe('a.py', 'class A:\n    def b(self):\n        pass\nasync def c():').map((s) => s.nombre)).toEqual(['A', 'b', 'c'])
    expect(simbolosDe('a.go', 'func (s *S) Hacer() {}\ntype S struct {}').map((s) => s.nombre)).toEqual(['Hacer', 'S'])
    expect(simbolosDe('r.md', '# Uno\n```\n# no\n```\n## Dos ##').map((s) => [s.nombre, s.nivel])).toEqual([['Uno', 0], ['Dos', 1]])
  })
  it('marcas del margen: añadidas, modificadas y borradas en líneas del texto actual', () => {
    const base = 'a\nb\nc\nd\ne'
    expect(marcasMargen(base, base)).toEqual([])
    expect(marcasMargen(base, 'a\nb\nNUEVA\nc\nd\ne')).toEqual([{ linea: 3, tipo: 'agregada' }])
    expect(marcasMargen(base, 'a\nB\nc\nd\ne')).toEqual([{ linea: 2, tipo: 'modificada' }])
    expect(marcasMargen(base, 'a\nb\nd\ne')).toEqual([{ linea: 2, tipo: 'borrada' }])
    expect(marcasMargen(base, 'x\na\nb\nc\nd')).toEqual([{ linea: 1, tipo: 'agregada' }, { linea: 5, tipo: 'borrada' }])
  })
  it('un archivo CRLF sin tocar no sale entero como modificado en el margen', () => {
    // el editor trabaja con «\n»; `git show` devuelve el texto de HEAD con sus «\r\n»
    expect(marcasMargen('a\r\nb\r\nc\r\n', 'a\nb\nc\n')).toEqual([])
    expect(marcasMargen('a\r\nb\r\nc\r\n', 'a\nB\nc\n')).toEqual([{ linea: 2, tipo: 'modificada' }])
  })
  it('rutas de git (desde la raíz del repositorio) en un proyecto que es una subcarpeta', () => {
    expect(prefijoProyecto('/r/mono', '/r/mono')).toBe('')
    expect(prefijoProyecto('/r/mono', '/r/mono/paquete')).toBe('paquete/')
    expect(prefijoProyecto('/r/mono/', '/r/mono/a/b/')).toBe('a/b/')
    expect(prefijoProyecto('C:\\r\\mono', 'C:\\r\\mono\\paquete')).toBe('paquete/')
    expect(prefijoProyecto('/r/mono', '/r/monorepo')).toBeNull() // no basta con que empiece igual
    expect(rutaEnProyecto('paquete/src/a.ts', 'paquete/')).toBe('src/a.ts')
    expect(rutaEnProyecto('fuera.txt', 'paquete/')).toBeNull()
    expect(rutaEnProyecto('src/a.ts', '')).toBe('src/a.ts')
  })
  it('fin de línea: el editor recibe «\\n» y al disco vuelve el del archivo', () => {
    const crlf = 'a\r\nb\r\nc\r\n'
    expect(textoEditor(crlf)).toBe('a\nb\nc\n')
    expect(textoEditor('a\rb\n')).toBe('a\nb\n') // CodeMirror también parte por «\r» suelto
    expect(textoEditor(crlf).length).toBe(6) // la longitud es la del documento del editor (el cursor se recorta con ella)
    expect(textoDisco(textoEditor(crlf) + 'X', finDeLinea(crlf))).toBe('a\r\nb\r\nc\r\nX')
    expect(textoDisco('a\nb\n', 'LF')).toBe('a\nb\n')
    expect(textoDisco('a\r\nb\n', 'CRLF')).toBe('a\r\nb\r\n') // nunca dobla un «\r» que ya estuviera
  })
  it('sangría y fin de línea', () => {
    expect(sangriaDe('a\n  b\n    c\n  d')).toEqual({ tipo: 'espacios', ancho: 2 })
    expect(sangriaDe('a\n    b\n        c\n    d')).toEqual({ tipo: 'espacios', ancho: 4 })
    expect(sangriaDe('a\n\tb\n\t\tc')).toEqual({ tipo: 'tabulaciones', ancho: 4 })
    expect(finDeLinea('a\r\nb\r\n')).toBe('CRLF')
    expect(finDeLinea('a\nb\n')).toBe('LF')
  })
  it('modo de la paleta, línea:columna y filtro de comandos sin acentos', () => {
    expect(modoPaleta('>guardar')).toEqual({ modo: 'comandos', consulta: 'guardar' })
    expect(modoPaleta('@ fn')).toEqual({ modo: 'simbolos', consulta: 'fn' })
    expect(modoPaleta(':12')).toEqual({ modo: 'linea', consulta: '12' })
    expect(modoPaleta('app')).toEqual({ modo: 'archivos', consulta: 'app' })
    expect(lineaColumna('12:5')).toEqual({ linea: 12, col: 5 })
    expect(lineaColumna('7')).toEqual({ linea: 7, col: 1 })
    expect(lineaColumna('x')).toBeNull()
    const cmds = ['Ver: Minimapa', 'Editor: Plegar todo', 'Archivo: Guardar', 'Línea nueva']
    expect(filtrarPorTexto(cmds, 'linea', (x) => x)).toEqual(['Línea nueva'])
    expect(filtrarPorTexto(cmds, 'ar', (x) => x)[0]).toBe('Archivo: Guardar')
    expect(filtrarPorTexto(cmds, 'plegar todo', (x) => x)).toEqual(['Editor: Plegar todo'])
  })
  it('iconos por nombre y por tipo', () => {
    expect(insigniaDe('package.json').txt).toBe('npm')
    expect(insigniaDe('.env.local').txt).toBe('⚿')
    expect(insigniaDe('vite.config.ts').txt).toBe('⚙')
    expect(insigniaDe('a.test.tsx').txt).toBe('✓')
    expect(insigniaDe('x.ts').txt).toBe('TS')
  })
})

describe('atajos del editor', () => {
  const tecla = (key: string, o: { ctrl?: boolean; shift?: boolean; alt?: boolean } = {}) => ({ key, ctrlKey: !!o.ctrl, metaKey: false, altKey: !!o.alt, shiftKey: !!o.shift })
  it('dentro del editor ganan a los globales con la misma tecla', () => {
    expect(atajoEditor(tecla('P', { ctrl: true, shift: true }))).toBe('ed-comandos')
    expect(atajoGlobal(tecla('P', { ctrl: true, shift: true }))).toBe('navegador-rapido')
    expect(atajoEditor(tecla('O', { ctrl: true, shift: true }))).toBe('ed-simbolos')
    expect(atajoEditor(tecla('T', { ctrl: true, shift: true }))).toBe('ed-reabrir')
    expect(atajoEditor(tecla('p', { ctrl: true }))).toBe('ed-abrir')
    expect(atajoEditor(tecla('g', { ctrl: true }))).toBe('ed-linea')
    expect(atajoEditor(tecla('\\', { ctrl: true }))).toBe('ed-dividir')
    expect(atajoEditor(tecla('z', { alt: true }))).toBe('ed-ajuste')
    expect(atajoEditor(tecla('F1'))).toBe('ed-comandos')
    expect(atajoEditor(tecla('s', { ctrl: true }))).toBeUndefined()
  })
  it('fuera del editor no son globales', () => {
    expect(atajoGlobal(tecla('b', { ctrl: true }))).toBeUndefined()
    expect(atajoGlobal(tecla('g', { ctrl: true }))).toBeUndefined()
  })
})
