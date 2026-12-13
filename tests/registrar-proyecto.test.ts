import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type * as Proyectos from '../src/main/proyectos'
import { leerVinculo, vincularProyectoLocal } from '../src/main/servidor/vinculo'
import { ServidorFalso } from './servidor-falso'

const ANTIGUO = '1a2b3c4d-0000-4000-8000-000000000001'
const RECIENTE = '1a2b3c4d-0000-4000-8000-000000000002'
const POR_REPO = '1a2b3c4d-0000-4000-8000-000000000003'
const MONO_A = '1a2b3c4d-0000-4000-8000-000000000004'
const MONO_B = '1a2b3c4d-0000-4000-8000-000000000005'

async function repoGit(nombre: string, origen: string): Promise<string> {
  const dir = join(casa, nombre)
  await mkdir(dir)
  execFileSync('git', ['init', '-q'], { cwd: dir })
  execFileSync('git', ['remote', 'add', 'origin', origen], { cwd: dir })
  return dir
}

let srv: ServidorFalso
let proyectos: typeof Proyectos
let casa: string

beforeAll(async () => {
  casa = await mkdtemp(join(tmpdir(), 'home-registrar-'))
  vi.stubEnv('HOME', casa)
  await mkdir(join(casa, 'reciente'))
  // ANTIGUO es de la cuenta pero aún no tiene carpeta en este equipo; RECIENTE (creado después) sí.
  srv = await new ServidorFalso([
    { id: ANTIGUO, nombre: 'Antiguo', ruta: '' },
    { id: RECIENTE, nombre: 'Reciente', ruta: join(casa, 'reciente') },
    { id: POR_REPO, nombre: 'Por repo', ruta: '', repo: 'git@github-ana:Ana/Web.git' },
    { id: MONO_A, nombre: 'Mono A', ruta: '', repo: 'https://github.com/ana/mono.git' },
    { id: MONO_B, nombre: 'Mono B', ruta: '', repo: 'https://github.com/ana/mono' }
  ]).iniciar()
  srv.apuntar()
  proyectos = await import('../src/main/proyectos')
  proyectos.fijarEquipoActual(async () => '9a9a9a9a-0000-4000-8000-0000000000f1')
  await srv.entrar()
})
afterAll(() => srv.cerrar())

describe('registrarProyecto (lo usa «Clonar»)', () => {
  it('una carpeta que ya trae .odesk/project.json de un proyecto de la cuenta devuelve ESE proyecto, no el último de la lista', async () => {
    const clonada = join(casa, 'clonada')
    await mkdir(clonada)
    await vincularProyectoLocal(clonada, ANTIGUO) // el repo trae el enlace subido a git desde otro equipo
    const r = await proyectos.registrarProyecto(clonada, 'antiguo')
    expect(r.id).toBe(ANTIGUO)
    expect((await proyectos.leerProyectos()).proyectos.find((p) => p.id === ANTIGUO)?.ruta).toBe(clonada)
  })

  it('una carpeta nueva registra un proyecto nuevo y devuelve su id', async () => {
    const nueva = join(casa, 'nueva')
    await mkdir(nueva)
    const r = await proyectos.registrarProyecto(nueva, 'Nueva')
    expect([ANTIGUO, RECIENTE]).not.toContain(r.id)
    expect((await proyectos.leerProyectos()).proyectos.find((p) => p.id === r.id)?.ruta).toBe(nueva)
  })

  it('sin .odesk/project.json, un remoto que coincide con un proyecto de la cuenta lo reanuda (aunque el alias SSH o el .git difieran) y deja el enlace escrito', async () => {
    const dir = await repoGit('por-repo', 'https://github.com/ana/web.git')
    const r = await proyectos.registrarProyecto(dir, 'Web')
    expect(r.id).toBe(POR_REPO)
    expect(await leerVinculo(dir)).toBe(POR_REPO)
  })

  it('si el proyecto con ese repo ya tiene carpeta en este equipo, no se reutiliza: se crea uno nuevo', async () => {
    const otra = await repoGit('por-repo-2', 'git@github.com:ana/web.git')
    const r = await proyectos.registrarProyecto(otra, 'Web 2')
    expect(r.id).not.toBe(POR_REPO)
  })

  it('con varios proyectos del mismo repo (monorepo) no adivina: crea uno nuevo', async () => {
    const dir = await repoGit('mono', 'https://github.com/ana/mono.git')
    const r = await proyectos.registrarProyecto(dir, 'Mono')
    expect([MONO_A, MONO_B]).not.toContain(r.id)
  })
})

describe('claveRepo', () => {
  it('iguala https, ssh y alias SSH del mismo repositorio', () => {
    const k = 'ana/web'
    for (const u of ['https://github.com/Ana/Web.git', 'git@github.com:ana/web.git', 'git@github-miller:ana/web', 'ssh://git@github.com/ana/web.git/', 'https://github.com/ana/web']) expect(proyectos.claveRepo(u), u).toBe(k)
    expect(proyectos.claveRepo('')).toBeUndefined()
    expect(proyectos.claveRepo('solo-un-nombre')).toBeUndefined()
    expect(proyectos.claveRepo('/copias/Ana/web.git')).toBe('/copias/Ana/web') // una carpeta no es el «ana/web» de GitHub
    expect(proyectos.claveRepo('file:///copias/ana/web/')).toBe('/copias/ana/web')
    expect(proyectos.claveRepo('C:\\copias\\ana\\web')).toBe('C:\\copias\\ana\\web')
  })
})

describe('proyecto local (en la cuenta, solo visible en este equipo)', () => {
  it('se registra en la cuenta atado a este equipo, sin .odesk/project.json; quitarlo solo lo suelta de aquí', async () => {
    const dir = join(casa, 'solo-aqui')
    await mkdir(dir)
    const r = await proyectos.agregarProyectos({ modo: 'local', proyectos: [{ nombre: 'Solo aquí', ruta: dir }] })
    expect(r.errores).toEqual([])
    const p = r.datos.proyectos.find((x) => x.ruta === dir)
    expect(p?.local).toBe(true)
    expect(p?.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(srv.proyectos.find((x) => x.id === p!.id)?.equipo).toBe('9a9a9a9a-0000-4000-8000-0000000000f1')
    expect(existsSync(join(dir, '.odesk'))).toBe(false)
    expect(await proyectos.carpetaDeProyecto(p!.id)).toBe(dir)
    const repetido = await proyectos.agregarProyectos({ modo: 'local', proyectos: [{ nombre: 'Otra vez', ruta: dir }] })
    expect(repetido.errores[0]?.mensaje).toMatch(/Ya agregado/)
    const sin = await proyectos.eliminarProyecto(p!.id)
    expect(sin.proyectos.some((x) => x.id === p!.id)).toBe(false)
    expect(existsSync(dir)).toBe(true)
  })
})

describe('copia de la carpeta de un proyecto que ya está en este equipo', () => {
  it('no le quita el proyecto a su carpeta (un worktree o un segundo clon traen el mismo .odesk/project.json): error que sugiere «Cambiar carpeta»', async () => {
    const original = join(casa, 'copia-orig')
    await mkdir(original)
    const r = await proyectos.agregarProyectos({ proyectos: [{ nombre: 'Con copia', ruta: original }] })
    const id = r.datos.proyectos.find((p) => p.ruta === original)!.id
    const copia = join(casa, 'copia-dos')
    await mkdir(copia)
    await vincularProyectoLocal(copia, id)
    const c = await proyectos.agregarProyectos({ proyectos: [{ nombre: 'La copia', ruta: copia }] })
    expect(c.errores[0]?.mensaje).toMatch(/Cambiar carpeta/)
    expect(c.reanudados).toBeUndefined()
    expect((await proyectos.leerProyectos()).proyectos.find((p) => p.id === id)?.ruta).toBe(original)
  })
  it('si la carpeta anterior ya no lo tiene enlazado (se movió o se borró), la nueva retoma el proyecto', async () => {
    const original = join(casa, 'movida-orig')
    await mkdir(original)
    const r = await proyectos.agregarProyectos({ proyectos: [{ nombre: 'Movida', ruta: original }] })
    const id = r.datos.proyectos.find((p) => p.ruta === original)!.id
    const nueva = join(casa, 'movida-nueva')
    await mkdir(nueva)
    await vincularProyectoLocal(nueva, id)
    execFileSync('rm', ['-rf', original]) // se movió a mano a otra carpeta
    const c = await proyectos.agregarProyectos({ proyectos: [{ nombre: 'Movida', ruta: nueva }] })
    expect(c.errores).toEqual([])
    expect(c.reanudados).toEqual([id])
    expect((await proyectos.leerProyectos()).proyectos.find((p) => p.id === id)?.ruta).toBe(nueva)
  })
})

describe('nombres de proyecto únicos', () => {
  it('no deja crear un proyecto con el nombre de otro (sin importar mayúsculas) ni dos iguales en la misma solicitud', async () => {
    const a = join(casa, 'dup-a')
    const b = join(casa, 'dup-b')
    const c = join(casa, 'dup-c')
    for (const d of [a, b, c]) await mkdir(d)
    const uno = await proyectos.agregarProyectos({ modo: 'local', proyectos: [{ nombre: 'Tienda', ruta: a }] })
    expect(uno.errores).toEqual([])
    const igual = await proyectos.agregarProyectos({ modo: 'local', proyectos: [{ nombre: '  tienda ', ruta: b }] })
    expect(igual.errores[0]?.mensaje).toMatch(/Ya existe un proyecto llamado/)
    const mismaSolicitud = await proyectos.agregarProyectos({ modo: 'local', proyectos: [{ nombre: 'Blog', ruta: b }, { nombre: 'blog', ruta: c }] })
    expect(mismaSolicitud.errores[0]?.mensaje).toMatch(/repetido en el formulario/)
  })

  it('un nombre o un grupo nuevo de más de 120 caracteres se rechaza en español antes de llegar al servidor', async () => {
    const d = join(casa, 'largo')
    await mkdir(d)
    const largo = await proyectos.agregarProyectos({ proyectos: [{ nombre: 'x'.repeat(121), ruta: d }] })
    expect(largo.errores[0]?.mensaje).toMatch(/demasiado largo \(máximo 120/)
    const grupo = await proyectos.agregarProyectos({ grupoNuevo: 'g'.repeat(121), proyectos: [{ nombre: 'Corto', ruta: d }] })
    expect(grupo.errores[0]?.mensaje).toMatch(/grupo .*demasiado largo/)
    expect((await proyectos.leerProyectos()).proyectos.some((p) => p.ruta === d)).toBe(false)
  })

  it('renombrar: cambia el nombre (local y de la cuenta) y rechaza el de otro proyecto', async () => {
    const d = join(casa, 'ren-a')
    await mkdir(d)
    const r = await proyectos.agregarProyectos({ modo: 'local', proyectos: [{ nombre: 'Para renombrar', ruta: d }] })
    const id = r.datos.proyectos.find((p) => p.ruta === d)!.id
    await expect(proyectos.renombrarProyecto(id, 'Tienda')).rejects.toThrow(/Ya existe/)
    expect((await proyectos.renombrarProyecto(id, 'Nuevo nombre')).proyectos.find((p) => p.id === id)?.nombre).toBe('Nuevo nombre')
    expect((await proyectos.renombrarProyecto(id, 'Nuevo nombre')).proyectos.filter((p) => p.id === id)).toHaveLength(1)
  })
})
