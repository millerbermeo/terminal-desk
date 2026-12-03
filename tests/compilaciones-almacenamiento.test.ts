import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AJUSTES_POR_DEFECTO, type AjustesCompilaciones, type Compilacion } from '@shared/compilaciones'
import { bloqueGradle, quitarBloque, ServicioAlmacenamiento, tamano } from '../src/main/compilaciones/almacenamiento'

const POSIX = process.platform !== 'win32'
const RAIZ = mkdtempSync(join(tmpdir(), 'odesk-almacen-'))
const CASA = join(RAIZ, 'casa')
const FUERA = join(RAIZ, 'fuera-de-la-lista')
const PROYECTO = join(CASA, 'dev', 'tienda')
const APP = join(PROYECTO, 'movil')
const ajustes: AjustesCompilaciones = { ...AJUSTES_POR_DEFECTO, carpetaArtefactos: join(CASA, 'Compilaciones'), carpetaTrabajo: join(CASA, '.cache', 'odesk-compilaciones') }
const historial: Compilacion[] = []
let activas: string[] = []
const archivo = (ruta: string, bytes = 1000): void => {
  mkdirSync(join(ruta, '..'), { recursive: true })
  writeFileSync(ruta, 'x'.repeat(bytes))
}

let s: ServicioAlmacenamiento

beforeAll(() => {
  archivo(join(CASA, '.gradle', 'caches', 'modules-2', 'a.jar'), 50_000)
  archivo(join(CASA, '.gradle', 'daemon', '9.3.1', 'daemon.log'), 2000)
  archivo(join(CASA, '.gradle', 'wrapper', 'dists', 'gradle-9.3.1-bin', 'x', 'g.zip'), 3000)
  archivo(join(CASA, '.gradle', 'wrapper', 'dists', 'gradle-8.10-bin', 'x', 'g.zip'), 4000)
  writeFileSync(join(CASA, '.gradle', 'gradle.properties'), 'org.gradle.caching=true\nsystemProp.http.proxyHost=proxy\n')
  archivo(join(CASA, '.npm', '_cacache', 'index', 'a'), 7000)
  archivo(join(CASA, '.android', 'avd', 'pixel.avd', 'disco.img'), 9000)
  archivo(join(CASA, '.android', 'build-cache', 'x'), 1000)
  archivo(join(CASA, 'Android', 'Sdk', 'platform-tools', 'adb'), 100)
  archivo(join(CASA, 'keys', 'subida.jks'), 100)
  archivo(join(APP, 'android', 'app', 'build', 'outputs', 'a.apk'), 6000)
  archivo(join(APP, 'android', 'app', 'src', 'main', 'AndroidManifest.xml'), 100)
  writeFileSync(join(APP, 'android', 'gradle-wrapper.properties'), '')
  mkdirSync(join(APP, 'android', 'gradle', 'wrapper'), { recursive: true })
  writeFileSync(join(APP, 'android', 'gradle', 'wrapper', 'gradle-wrapper.properties'), 'distributionUrl=https\\://services.gradle.org/distributions/gradle-9.3.1-bin.zip\n')
  archivo(join(APP, '.expo', 'web', 'cache'), 500)
  archivo(join(APP, 'src', 'App.tsx'), 500)
  archivo(join(ajustes.carpetaTrabajo, '11111111-2222-4333-8444-555555555555', 'tmp', 'x'), 800)
  archivo(join(ajustes.carpetaTrabajo, 'aaaaaaaa-2222-4333-8444-555555555555', 'tmp', 'x'), 800)
  archivo(join(ajustes.carpetaTrabajo, 'herramientas', 'bundletool.jar'), 800)
  archivo(join(CASA, 'eas-tmp', 'x'), 700)
  archivo(join(FUERA, 'importante.txt'), 100)
  archivo(join(ajustes.carpetaArtefactos, 'movil', 'android', 'a.apk'), 3000)
  archivo(join(ajustes.carpetaArtefactos, 'movil', 'android', 'fijada.apk'), 3000)
  const base: Omit<Compilacion, 'id'> = { config: { proyectoId: 'p', app: 'movil', plataforma: 'android', motor: 'eas-local', entorno: 'local', formato: 'apk' }, proyectoNombre: 'T', appNombre: 'movil', estado: 'exito', fases: [], creada: 1, log: join(ajustes.carpetaArtefactos, '.registros', 'x.log') }
  historial.push({ ...base, id: 'a', artefacto: { ruta: join(ajustes.carpetaArtefactos, 'movil', 'android', 'a.apk'), nombre: 'a.apk', tamano: 3000 } })
  historial.push({ ...base, id: 'f', fijada: true, artefacto: { ruta: join(ajustes.carpetaArtefactos, 'movil', 'android', 'fijada.apk'), nombre: 'fijada.apk', tamano: 3000 } })
  if (POSIX) {
    // Un symlink DENTRO de una carpeta permitida que apunta FUERA de la lista: borrar la caché no debe tocar su destino.
    symlinkSync(FUERA, join(CASA, '.gradle', 'caches', 'enlace-fuera'))
    // Y una carpeta permitida que en realidad es un enlace a otra parte.
    symlinkSync(FUERA, join(CASA, '.npm', '_logs'))
  }
  s = new ServicioAlmacenamiento({
    ajustes: async () => ajustes,
    historial: async () => historial,
    apps: async () => [{ proyecto: PROYECTO, app: 'movil' }],
    keystores: async () => [join(CASA, 'keys', 'subida.jks')],
    activas: () => activas,
    borrarArtefactos: async (ids) => {
      const borrados = historial.filter((c) => ids.includes(c.id) && c.artefacto).map((c) => {
        rmSync(c.artefacto!.ruta, { force: true })
        c.artefacto!.borrado = true
        return { categoria: 'artefactos' as const, ruta: c.artefacto!.ruta, bytes: c.artefacto!.tamano, descripcion: c.artefacto!.nombre }
      })
      return { liberado: borrados.reduce((x, b) => x + b.bytes, 0), borrados, errores: [] }
    },
    entorno: async () => ({ PATH: process.env.PATH, GRADLE_USER_HOME: join(CASA, '.gradle'), ANDROID_HOME: join(CASA, 'Android', 'Sdk') }),
    dirDatos: join(CASA, '.odesk-agent', 'compilaciones'),
    casa: CASA
  })
})

afterAll(() => rmSync(RAIZ, { recursive: true, force: true }))

describe('lista blanca con rutas reales', () => {
  it('permite las cachés y salidas de compilación; nunca el home, el SDK, los AVD, keystores ni código fuente', async () => {
    const ok = [join(CASA, '.gradle', 'caches'), join(APP, 'android', 'app', 'build'), join(APP, '.expo'), join(ajustes.carpetaArtefactos, 'movil'), join(CASA, '.android', 'build-cache')]
    for (const r of ok) expect(await s.comprobar(r), r).toBeUndefined()
    const no = [
      CASA,
      '/',
      PROYECTO,
      APP,
      join(APP, 'android'),
      join(APP, 'src'),
      join(APP, 'android', 'app', 'src'),
      join(CASA, '.android', 'avd'),
      join(CASA, '.android'),
      join(CASA, 'Android', 'Sdk'),
      join(CASA, 'keys', 'subida.jks'),
      join(CASA, '.gradle'),
      join(CASA, '.gradle', 'gradle.properties'),
      join(CASA, '.ssh'),
      FUERA,
      join(FUERA, 'importante.txt'),
      join(CASA, '.gradle', 'caches', '..', '..', 'Documentos')
    ]
    for (const r of no) expect(await s.comprobar(r), r).toBeTruthy()
  })
  it.skipIf(!POSIX)('no sigue symlinks que salen de la lista', async () => {
    // a través del enlace se llegaría a FUERA: se rechaza
    expect(await s.comprobar(join(CASA, '.gradle', 'caches', 'enlace-fuera', 'importante.txt'))).toBeTruthy()
    // ~/.npm/_logs es un enlace a FUERA: aunque su nombre está permitido, su contenido real no
    expect(await s.comprobar(join(CASA, '.npm', '_logs', 'importante.txt'))).toBeTruthy()
  })
})

describe('categorías, vista previa y limpieza', () => {
  it('mide cada categoría', async () => {
    const c = Object.fromEntries((await s.categorias(true)).map((x) => [x.id, x]))
    expect(c['gradle-caches']!.bytes).toBeGreaterThanOrEqual(50_000)
    expect(c['artefactos']!.bytes).toBe(3000) // la fijada no cuenta
    expect(c['npm']!.bytes).toBeGreaterThanOrEqual(7000)
    expect(c['proyectos-android']!.disponible).toBe(true)
    expect(await tamano(join(RAIZ, 'no-existe'))).toBe(0)
  })
  it('la vista previa lista rutas concretas y respeta lo que está en uso', async () => {
    activas = ['aaaaaaaa-2222-4333-8444-555555555555']
    const p = await s.previa(['trabajo', 'gradle-wrapper', 'proyectos-android', 'proyectos-js'])
    const rutas = p.map((e) => e.ruta)
    expect(rutas).toContain(join(ajustes.carpetaTrabajo, '11111111-2222-4333-8444-555555555555'))
    expect(rutas).not.toContain(join(ajustes.carpetaTrabajo, 'aaaaaaaa-2222-4333-8444-555555555555')) // la compilación en marcha
    expect(rutas).not.toContain(join(ajustes.carpetaTrabajo, 'herramientas'))
    expect(rutas).toContain(join(CASA, 'eas-tmp'))
    expect(rutas).toContain(join(CASA, '.gradle', 'wrapper', 'dists', 'gradle-8.10-bin'))
    expect(rutas).not.toContain(join(CASA, '.gradle', 'wrapper', 'dists', 'gradle-9.3.1-bin')) // la que usa el proyecto
    expect(rutas).toContain(join(APP, 'android', 'app', 'build'))
    expect(rutas).toContain(join(APP, '.expo'))
    expect(p.every((e) => e.bytes >= 0)).toBe(true)
  })
  it('con una compilación en marcha no toca Gradle, pero sí lo demás', async () => {
    activas = ['aaaaaaaa-2222-4333-8444-555555555555']
    const r = await s.limpiar(['gradle-caches', 'proyectos-js'], 'borrar')
    expect(r.errores[0]).toMatch(/compilación en marcha/)
    expect(existsSync(join(CASA, '.gradle', 'caches', 'modules-2', 'a.jar'))).toBe(true)
    expect(existsSync(join(APP, '.expo'))).toBe(false)
  })
  it('limpia dentro de la lista blanca, sin seguir enlaces y anotando lo borrado', async () => {
    activas = []
    const r = await s.limpiar(['gradle-caches', 'gradle-daemon', 'gradle-wrapper', 'trabajo', 'proyectos-android', 'artefactos', 'npm', 'android-build-cache'], 'borrar')
    expect(r.errores).toEqual([])
    expect(existsSync(join(CASA, '.gradle', 'caches'))).toBe(false)
    expect(existsSync(join(FUERA, 'importante.txt'))).toBe(true) // el destino del enlace sigue ahí
    expect(existsSync(join(CASA, '.gradle', 'gradle.properties'))).toBe(true)
    expect(existsSync(join(CASA, '.gradle', 'wrapper', 'dists', 'gradle-9.3.1-bin'))).toBe(true)
    expect(existsSync(join(APP, 'android', 'app', 'build'))).toBe(false)
    expect(existsSync(join(APP, 'android', 'app', 'src', 'main', 'AndroidManifest.xml'))).toBe(true)
    expect(existsSync(join(CASA, '.android', 'avd', 'pixel.avd', 'disco.img'))).toBe(true)
    expect(existsSync(join(CASA, 'keys', 'subida.jks'))).toBe(true)
    expect(existsSync(join(ajustes.carpetaArtefactos, 'movil', 'android', 'fijada.apk'))).toBe(true)
    expect(existsSync(join(ajustes.carpetaArtefactos, 'movil', 'android', 'a.apk'))).toBe(false)
    expect(existsSync(join(ajustes.carpetaTrabajo, 'herramientas', 'bundletool.jar'))).toBe(true)
    expect(r.liberado).toBeGreaterThan(60_000)
    const registro = readFileSync(join(CASA, '.odesk-agent', 'compilaciones', 'borrados.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    expect(registro.some((x) => x.ruta === join(CASA, '.gradle', 'caches') && x.modo === 'borrar')).toBe(true)
  })
})

describe('memoria de Gradle en gradle.properties (solo con consentimiento)', () => {
  it('añade un bloque marcado con respaldo y lo quita dejando el archivo como estaba', async () => {
    const archivoGradle = join(CASA, '.gradle', 'gradle.properties')
    const original = readFileSync(archivoGradle, 'utf8')
    expect((await s.gradleBloque()).aplicado).toBe(false)
    const r = await s.gradleBloque(true)
    expect(r.aplicado).toBe(true)
    const con = readFileSync(archivoGradle, 'utf8')
    expect(con).toContain('org.gradle.caching=true')
    expect(con).toContain('org.gradle.jvmargs=-Xmx4g -XX:MaxMetaspaceSize=1g')
    expect(readFileSync(archivoGradle + '.odesk-bak', 'utf8')).toBe(original)
    await s.gradleBloque(true) // dos veces no lo duplica
    expect(readFileSync(archivoGradle, 'utf8').match(/>>> odesk-compilaciones/g)?.length).toBe(1)
    await s.gradleBloque(false)
    expect(readFileSync(archivoGradle, 'utf8')).toBe(original)
  })
  it('bloque y quitarBloque puros', () => {
    const b = bloqueGradle({ ...ajustes, gradle: { xmx: '6g', metaspace: '2g', workers: 4, daemon: true } })
    expect(b).toContain('org.gradle.workers.max=4')
    expect(b).toContain('org.gradle.daemon=true')
    expect(quitarBloque(`a=1\n\n${b}\n`)).toBe('a=1\n\n')
  })
})
