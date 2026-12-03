import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Compilacion, ConfigCompilacion } from '@shared/compilaciones'

const LINUX = process.platform === 'linux'
mkdirSync(resolve('node_modules', '.cache'), { recursive: true })
const RAIZ = mkdtempSync(join(resolve('node_modules', '.cache'), 'odesk-motores-'))
const BIN = join(RAIZ, 'bin')
const INFORME = join(RAIZ, 'informe')
const sha = (r: string): string => createHash('sha256').update(readFileSync(r)).digest('hex')

// La compilación usa el PATH del shell de login: en la prueba, el de los binarios falsos primero.
vi.mock('../src/main/plataforma', async (original) => {
  const real: Record<string, unknown> = await original()
  return { ...real, entornoDeLogin: async () => ({ ...process.env, PATH: `${BIN}:${process.env.PATH}` }) }
})

const { AlmacenCompilaciones } = await import('../src/main/compilaciones/almacen')
const { ServicioCompilaciones } = await import('../src/main/compilaciones/servicio')
const { motorGradle, opcionesFirma, tareaGradle } = await import('../src/main/compilaciones/motores/gradle')
const { motorEasNube } = await import('../src/main/compilaciones/motores/eas-nube')
const { argumentosXcode, opcionesExportacion } = await import('../src/main/compilaciones/motores/xcode')

const script = (ruta: string, texto: string): void => {
  mkdirSync(join(ruta, '..'), { recursive: true })
  writeFileSync(ruta, texto)
  chmodSync(ruta, 0o755)
}

/** gradlew falso: log de Gradle realista y un APK/AAB en outputs; anota argv y JAVA_TOOL_OPTIONS. */
const GRADLEW = `#!/usr/bin/env node
const fs = require('fs'), path = require('path')
const tarea = process.argv[2]
fs.mkdirSync(${JSON.stringify(INFORME)}, { recursive: true })
fs.writeFileSync(path.join(${JSON.stringify(INFORME)}, 'gradlew-' + Date.now() + '.json'), JSON.stringify({ argv: process.argv, jto: process.env.JAVA_TOOL_OPTIONS, cwd: process.cwd() }))
console.log('Starting a Gradle Daemon (subsequent builds will be faster)')
console.log('> Task :app:compileReleaseKotlin')
console.log('> Task :app:validateSigningRelease')
console.log('> Task :app:packageRelease')
console.log('> Task ' + tarea)
const aab = tarea.includes('bundle')
const dir = path.join(process.cwd(), 'app', 'build', 'outputs', aab ? 'bundle' : 'apk', 'release')
fs.mkdirSync(dir, { recursive: true })
fs.writeFileSync(path.join(dir, aab ? 'app-release.aab' : 'app-release.apk'), 'GRADLE '.repeat(500))
console.log('BUILD SUCCESSFUL in 3s')
`

let servicio: InstanceType<typeof ServicioCompilaciones>
let almacen: InstanceType<typeof AlmacenCompilaciones>
let http: Server
let urlArtefacto = ''

async function esperarFin(id: string, ms = 40_000): Promise<Compilacion> {
  const fin = Date.now() + ms
  while (Date.now() < fin) {
    const c = (await servicio.historial()).find((x) => x.id === id)
    if (c && ['exito', 'error', 'cancelada'].includes(c.estado) && !(await servicio.estado()).some((x) => x.id === id)) return c
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error('no terminó')
}

const NATIVO = join(RAIZ, 'nativo') // RN bare con android/ propia
const CNG = join(RAIZ, 'cng') // Expo administrado (android/ ignorada) dentro de un repo git
const NUBE = join(RAIZ, 'nube')

beforeAll(async () => {
  // ── RN bare
  mkdirSync(join(NATIVO, 'node_modules'), { recursive: true })
  writeFileSync(join(NATIVO, 'package.json'), JSON.stringify({ name: 'nativa', version: '3.0.0', dependencies: { 'react-native': '0.83.0' } }))
  writeFileSync(join(NATIVO, 'package-lock.json'), '{}')
  script(join(NATIVO, 'android', 'gradlew'), GRADLEW)
  mkdirSync(join(NATIVO, 'android', 'app'), { recursive: true })
  writeFileSync(join(NATIVO, 'android', 'app', 'build.gradle'), 'android { defaultConfig { versionCode 7\n versionName "3.0.0" } }\n')
  writeFileSync(join(RAIZ, 'subida.jks'), 'KEYSTORE FALSO')

  // ── Expo CNG en git: android/ y un secreto ignorados
  mkdirSync(CNG, { recursive: true })
  writeFileSync(join(CNG, 'package.json'), JSON.stringify({ name: 'cng', version: '1.0.0', dependencies: { expo: '~58.1.0', 'react-native': '0.83.0' } }))
  writeFileSync(join(CNG, 'package-lock.json'), '{}')
  writeFileSync(join(CNG, 'app.json'), JSON.stringify({ expo: { name: 'cng', version: '1.0.0' } }))
  writeFileSync(join(CNG, '.gitignore'), '/android\n/ios\nsecreto.txt\nnode_modules\n.env*\n')
  writeFileSync(join(CNG, 'secreto.txt'), 'no debe copiarse')
  writeFileSync(join(CNG, 'App.tsx'), 'export default 1\n')
  mkdirSync(join(CNG, 'android'), { recursive: true })
  writeFileSync(join(CNG, 'android', 'viejo.txt'), 'restos')
  execFileSync('git', ['init', '-q'], { cwd: CNG })
  execFileSync('git', ['add', '.'], { cwd: CNG })
  // npm y npx falsos: «npm ci» crea node_modules; «npx expo prebuild» crea android/gradlew en la COPIA.
  script(join(BIN, 'npm'), `#!/usr/bin/env node
const fs = require('fs'); fs.mkdirSync('node_modules/expo', { recursive: true }); console.log('added 1342 packages in 2s')
fs.writeFileSync(${JSON.stringify(join(INFORME, 'npm.json'))}, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), secreto: fs.existsSync('secreto.txt'), android: fs.existsSync('android/viejo.txt') }))
`)
  script(join(BIN, 'npx'), `#!/usr/bin/env node
const fs = require('fs'), path = require('path')
if (process.argv[2] === '--no-install') { console.log('{}'); process.exit(0) }
fs.writeFileSync(${JSON.stringify(join(INFORME, 'npx.json'))}, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd() }))
console.log('✔ Created native directory')
fs.mkdirSync('android/app', { recursive: true })
fs.copyFileSync(${JSON.stringify(join(NATIVO, 'android', 'gradlew'))}, 'android/gradlew')
fs.chmodSync('android/gradlew', 0o755)
`)

  // ── EAS nube: servidor con el artefacto y eas falso con build + build:view
  http = createServer((_req, res) => {
    res.writeHead(200, { 'content-length': String(20_000) })
    res.end(Buffer.alloc(20_000, 65))
  })
  await new Promise<void>((r) => http.listen(0, '127.0.0.1', r))
  urlArtefacto = `http://127.0.0.1:${(http.address() as { port: number }).port}/app.aab`
  mkdirSync(NUBE, { recursive: true })
  writeFileSync(join(NUBE, 'package.json'), JSON.stringify({ name: 'nube', version: '5.0.0', dependencies: { expo: '~58.1.0' } }))
  writeFileSync(join(NUBE, 'app.json'), JSON.stringify({ expo: { name: 'nube', version: '5.0.0' } }))
  writeFileSync(join(NUBE, 'eas.json'), JSON.stringify({ build: { production: { autoIncrement: true } } }, null, 2) + '\n')
  writeFileSync(join(NUBE, '.env.appbuild.prod'), 'EXPO_PUBLIC_API_URL=https://api.ejemplo.com\n')
  script(join(BIN, 'eas'), `#!/usr/bin/env node
const fs = require('fs'), path = require('path')
const a = process.argv.slice(2)
const ID = '0b1e8d6c-1111-4a3b-9c1e-1234567890ab'
if (a[0] === 'build:view') { console.log(JSON.stringify({ id: ID, status: 'FINISHED', artifacts: { buildUrl: ${JSON.stringify(urlArtefacto)} } })); process.exit(0) }
if (a[0] === 'build:cancel') { process.exit(0) }
console.log('✔ Compressed project files 1s (12 MB)')
console.log('✔ Uploaded to EAS 2s')
console.log('See logs: https://expo.dev/accounts/prueba/projects/nube/builds/' + ID)
setTimeout(() => {
  fs.writeFileSync(${JSON.stringify(join(INFORME, 'eas-durante.json'))}, fs.readFileSync('eas.json', 'utf8'))
  console.log('Waiting for build to complete. You can press Ctrl+C to exit.')
  console.log('✔ Build finished')
}, 800)
`)

  almacen = new AlmacenCompilaciones(join(RAIZ, 'datos'), { carpetaArtefactos: join(RAIZ, 'Compilaciones'), carpetaTrabajo: join(RAIZ, 'cache') })
  await almacen.guardarAjustes({ discoMinimoGb: 1, ramMinimaGb: 1 })
  servicio = new ServicioCompilaciones({
    almacen,
    proyecto: async (id) => ({ ruta: id === 'nativo' ? NATIVO : id === 'cng' ? CNG : NUBE, nombre: id }),
    proyectos: async () => [],
    motores: { gradle: motorGradle, 'eas-nube': motorEasNube },
    alEvento: () => undefined,
    alDatos: () => undefined,
    so: 'linux'
  })
}, 30_000)

afterAll(() => {
  http?.close()
  rmSync(RAIZ, { recursive: true, force: true })
})

const gradle = (proyectoId: string, extra: Partial<ConfigCompilacion>): ConfigCompilacion => ({ proyectoId, app: '', plataforma: 'android', motor: 'gradle', entorno: 'prod', formato: 'apk', ...extra })
const informes = (prefijo: string): { argv: string[]; jto?: string; cwd: string }[] =>
  readdirSync(INFORME)
    .filter((f) => f.startsWith(prefijo))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(INFORME, f), 'utf8')))

describe('funciones puras de los motores', () => {
  it('tareas de Gradle', () => {
    expect(tareaGradle('apk', 'release')).toBe(':app:assembleRelease')
    expect(tareaGradle('aab', 'release')).toBe(':app:bundleRelease')
    expect(tareaGradle('apk', 'debug')).toBe(':app:assembleDebug')
  })
  it('firma por JAVA_TOOL_OPTIONS (nunca en argv) y rechaza espacios', () => {
    const o = opcionesFirma('-Djava.io.tmpdir=/t', { archivo: '/k/a.jks', claveAlmacen: 'clave123', alias: 'subida', claveLlave: 'clave456' })
    expect(o).toBe('-Djava.io.tmpdir=/t -Dorg.gradle.project.android.injected.signing.store.file=/k/a.jks -Dorg.gradle.project.android.injected.signing.store.password=clave123 -Dorg.gradle.project.android.injected.signing.key.alias=subida -Dorg.gradle.project.android.injected.signing.key.password=clave456')
    expect(() => opcionesFirma(undefined, { archivo: '/k/a.jks', claveAlmacen: 'con espacio', alias: 'a', claveLlave: 'x' })).toThrow(/espacios/)
  })
  it('xcodebuild: simulador, archive y exportOptions', () => {
    const base = { workspace: '/a/ios/App.xcworkspace', esquema: 'App', configuracion: 'Release' as const, derivados: '/t/dd', archivo: '/t/App.xcarchive' }
    expect(argumentosXcode({ ...base, formato: 'ios-simulador' })).toEqual(['-workspace', '/a/ios/App.xcworkspace', '-scheme', 'App', '-configuration', 'Release', '-derivedDataPath', '/t/dd', '-sdk', 'iphonesimulator', '-destination', 'generic/platform=iOS Simulator', 'build'])
    expect(argumentosXcode({ ...base, formato: 'ios-interna' })).toContain('archive')
    expect(argumentosXcode({ ...base, formato: 'ios-interna' })).toContain('-allowProvisioningUpdates')
    expect(opcionesExportacion('ios-tienda')).toContain('<string>app-store</string>')
    expect(opcionesExportacion('ios-interna')).toContain('<string>ad-hoc</string>')
  })
})

describe.skipIf(!LINUX)('Gradle directo', () => {
  it('release en su sitio: firma por el entorno, sin contraseñas en argv ni en el log', async () => {
    await almacen.guardarKeystore({ nombre: 'Subida', ruta: join(RAIZ, 'subida.jks'), alias: 'subida' })
    // Sin llavero en la prueba no hay contraseña cifrada: se inyecta con un cifrador de prueba.
    const conClave = new AlmacenCompilaciones(join(RAIZ, 'datos'), { carpetaArtefactos: join(RAIZ, 'Compilaciones'), carpetaTrabajo: join(RAIZ, 'cache') }, { disponible: () => true, cifrar: (t) => Buffer.from(t).toString('base64'), descifrar: (c) => Buffer.from(c, 'base64').toString() })
    const k = (await conClave.guardarKeystore({ id: (await conClave.keystores())[0]!.id, nombre: 'Subida', ruta: join(RAIZ, 'subida.jks'), alias: 'subida', claveAlmacen: 'claveAlmacen123' })).at(-1)!
    ;(servicio as unknown as { d: { almacen: unknown } }).d.almacen = conClave
    almacen = conClave
    const r = await servicio.iniciar(gradle('nativo', { keystoreId: k.id }), true)
    if (!r.ok) throw new Error(r.motivo)
    const c = await esperarFin(r.compilacion.id)
    expect(c.estado, c.error?.resumen).toBe('exito')
    expect(c.fases).toContain('firmar')
    expect(c.artefacto?.nombre).toMatch(/^nativa-prod-3\.0\.0\(7\)-\d{8}-\d{6}\.apk$/)
    const inf = informes('gradlew-').at(-1)!
    expect(inf.argv.slice(2)).toEqual([':app:assembleRelease', '--console=plain'])
    expect(inf.argv.join(' ')).not.toContain('claveAlmacen123')
    expect(inf.jto).toContain('-Dorg.gradle.project.android.injected.signing.store.password=claveAlmacen123')
    expect(inf.jto).toContain(`-Dorg.gradle.project.android.injected.signing.store.file=${join(RAIZ, 'subida.jks')}`)
    expect(inf.cwd).toBe(join(NATIVO, 'android'))
    expect(readFileSync(c.log, 'utf8')).not.toContain('claveAlmacen123')
    // en su sitio: la salida del proyecto se conserva (se copia, no se mueve)
    expect(existsSync(join(NATIVO, 'android', 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk'))).toBe(true)
  }, 40_000)

  it('release sin keystore: no empieza y lo explica', async () => {
    const r = await servicio.iniciar(gradle('nativo', {}), true)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.motivo).toMatch(/keystore/)
  })

  it('Expo administrado: copia respetando .gitignore, instala, prebuild y compila sin crear android/ en el proyecto', async () => {
    const r = await servicio.iniciar(gradle('cng', { variante: 'debug', formato: 'aab' }), true)
    if (!r.ok) throw new Error(r.motivo)
    const c = await esperarFin(r.compilacion.id)
    expect(c.estado, c.error?.resumen).toBe('exito')
    expect(c.fases).toEqual(expect.arrayContaining(['preparar', 'dependencias', 'prebuild', 'compilar']))
    const npm = JSON.parse(readFileSync(join(INFORME, 'npm.json'), 'utf8'))
    expect(npm.argv).toEqual(['ci', '--no-audit', '--no-fund'])
    expect(npm.cwd).toBe(join(RAIZ, 'cache', c.id, 'copia'))
    expect(npm.secreto).toBe(false) // ignorado por git: no se copia
    expect(npm.android).toBe(false) // la android/ ignorada tampoco
    const npx = JSON.parse(readFileSync(join(INFORME, 'npx.json'), 'utf8'))
    expect(npx.argv).toEqual(['expo', 'prebuild', '--platform', 'android'])
    expect(informes('gradlew-').at(-1)!.argv.slice(2)).toEqual([':app:bundleDebug', '--console=plain'])
    expect(readdirSync(join(CNG, 'android'))).toEqual(['viejo.txt']) // el proyecto del usuario no cambia
    expect(c.artefacto?.nombre).toMatch(/^cng-prod-debug-1\.0\.0-\d{8}-\d{6}\.aab$/)
    expect(existsSync(join(RAIZ, 'cache', c.id))).toBe(false)
  }, 40_000)
})

describe.skipIf(!LINUX)('EAS nube', () => {
  it('transmite el log, restaura eas.json en cuanto se crea la build y descarga el artefacto', async () => {
    const antes = sha(join(NUBE, 'eas.json'))
    const r = await servicio.iniciar({ proyectoId: 'nube', app: '', plataforma: 'android', motor: 'eas-nube', entorno: 'prod', formato: 'aab' }, true)
    if (!r.ok) throw new Error(r.motivo)
    const c = await esperarFin(r.compilacion.id)
    expect(c.estado, c.error?.resumen).toBe('exito')
    expect(c.urlNube).toBe('https://expo.dev/accounts/prueba/projects/nube/builds/0b1e8d6c-1111-4a3b-9c1e-1234567890ab')
    expect(c.fases).toEqual(['preparar', 'subir', 'nube', 'descargar'])
    // mientras EAS seguía esperando, eas.json ya era el original
    expect(createHash('sha256').update(readFileSync(join(INFORME, 'eas-durante.json'))).digest('hex')).toBe(antes)
    expect(sha(join(NUBE, 'eas.json'))).toBe(antes)
    expect(c.artefacto?.tamano).toBe(20_000)
    expect(c.artefacto?.nombre.endsWith('.aab')).toBe(true)
  }, 40_000)
})
