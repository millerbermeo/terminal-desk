import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import type { AppDetectada, InfoGit, InfoVersion } from '@shared/compilaciones'
import { leerEasJson, perfilesDe } from '@shared/compilaciones-perfiles'
import { CARPETAS_OMITIDAS, esCarpetaApp, gestorPaquetes, nombreApp, sdkExpo, tieneLockfile, tipoProyecto, versionExpo, versionGradle, versionReactNative, type PackageJson } from '@shared/compilaciones-proyecto'
import { lanzar } from '../plataforma'

const PROFUNDIDAD = 3
const MAX_CARPETAS = 400

async function leerJson<T>(ruta: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(ruta, 'utf8')) as T
  } catch {
    return undefined
  }
}

const entradasDe = (dir: string): Promise<string[]> => readdir(dir).catch(() => [] as string[])

/** `git check-ignore`: ¿ignora git esa ruta (relativa a `dir`)? `false` si no es un repo o git no está. */
export function ignoradoPorGit(dir: string, ruta: string): Promise<boolean> {
  return new Promise((resolver) => {
    execFile('git', ['check-ignore', '-q', '--', ruta], { cwd: dir, timeout: 5000, windowsHide: true }, (err) => resolver(!err))
  })
}

/** Datos de una carpeta que parece app. */
async function describir(carpetaProyecto: string, dir: string): Promise<AppDetectada | undefined> {
  const entradas = await entradasDe(dir)
  const packageJson = await leerJson<PackageJson>(join(dir, 'package.json'))
  // Si la propia carpeta de la app está ignorada (vive dentro de un repo ajeno que la ignora entera), sus reglas no cuentan.
  const appIgnorada = await ignoradoPorGit(dir, '.')
  const [androidIgnorado, iosIgnorado] = await Promise.all([
    entradas.includes('android') && !appIgnorada ? ignoradoPorGit(dir, 'android') : Promise.resolve(false),
    entradas.includes('ios') && !appIgnorada ? ignoradoPorGit(dir, 'ios') : Promise.resolve(false)
  ])
  const datos = { entradas, ...(packageJson ? { packageJson } : {}), androidIgnorado, iosIgnorado }
  if (!esCarpetaApp(datos)) return undefined
  // El lockfile puede estar en la carpeta de la app o más arriba (monorepo), sin salir del proyecto.
  let raiz = dir
  for (let d = dir; ; d = dirname(d)) {
    if (tieneLockfile(await entradasDe(d))) {
      raiz = d
      break
    }
    if (resolve(d) === resolve(carpetaProyecto) || dirname(d) === d) break
  }
  const entradasRaiz = await entradasDe(raiz)
  const rootPkg = raiz === dir ? packageJson : await leerJson<PackageJson>(join(raiz, 'package.json'))
  let perfiles: string[] = []
  let versionEasCli: string | undefined
  if (entradas.includes('eas.json')) {
    try {
      const eas = leerEasJson(await readFile(join(dir, 'eas.json'), 'utf8'))
      perfiles = perfilesDe(eas)
      versionEasCli = typeof eas.cli?.version === 'string' ? eas.cli.version : undefined
    } catch {
      perfiles = []
    }
  }
  const ruta = relative(carpetaProyecto, dir).split(sep).join('/')
  return {
    ruta,
    nombre: nombreApp(ruta, packageJson, carpetaProyecto),
    tipo: tipoProyecto(datos),
    gestor: gestorPaquetes(entradasRaiz, rootPkg?.packageManager ?? packageJson?.packageManager),
    raizPaquetes: relative(carpetaProyecto, raiz).split(sep).join('/'),
    tieneEasJson: entradas.includes('eas.json'),
    perfiles,
    androidNativo: entradas.includes('android') && !androidIgnorado,
    iosNativo: entradas.includes('ios') && !iosIgnorado,
    ...(versionEasCli ? { versionEasCli } : {})
  }
}

/** Apps móviles dentro de la carpeta del proyecto: la raíz y subcarpetas hasta 3 niveles (monorepo), sin node_modules ni ocultas. */
export async function detectarApps(carpetaProyecto: string): Promise<AppDetectada[]> {
  const apps: AppDetectada[] = []
  let vistas = 0
  const recorrer = async (dir: string, nivel: number): Promise<void> => {
    if (vistas++ > MAX_CARPETAS) return
    const app = await describir(carpetaProyecto, dir)
    if (app) {
      apps.push(app)
      return // una app no contiene otra
    }
    if (nivel >= PROFUNDIDAD) return
    const hijos = await readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const h of hijos) {
      if (!h.isDirectory() || h.name.startsWith('.') || CARPETAS_OMITIDAS.has(h.name)) continue
      await recorrer(join(dir, h.name), nivel + 1)
    }
  }
  await recorrer(carpetaProyecto, 0)
  return apps.sort((a, b) => a.ruta.localeCompare(b.ruta))
}

/** Carpeta absoluta de una app, comprobando que no sale del proyecto. */
export function carpetaDeApp(carpetaProyecto: string, app: string): string {
  const abs = resolve(carpetaProyecto, app)
  const rel = relative(resolve(carpetaProyecto), abs)
  if (rel.startsWith('..') || resolve(rel) === rel) throw new Error('La carpeta de la app está fuera del proyecto.')
  return abs
}

/** Rama, commit y si hay cambios sin commit (del repo que contenga la app). */
export async function infoGit(dir: string): Promise<InfoGit | undefined> {
  const git = (args: string[]): Promise<string | undefined> =>
    new Promise((r) => execFile('git', args, { cwd: dir, timeout: 8000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, out) => r(err ? undefined : String(out).trim())))
  const commit = await git(['rev-parse', '--short', 'HEAD'])
  if (commit === undefined) return undefined
  const rama = await git(['rev-parse', '--abbrev-ref', 'HEAD'])
  const estado = await git(['status', '--porcelain', '--untracked-files=no', '--', '.'])
  return { ...(rama && rama !== 'HEAD' ? { rama } : {}), commit, sucio: !!estado }
}

const COMMIT = /^[0-9a-f]{4,40}$/i

/**
 * Títulos de los commits que hay en `hasta` y no en `desde` (sin fusiones, los más recientes primero) y que tocan la carpeta de la app:
 * en un monorepo no cuentan los del backend. `undefined` si git no puede compararlos (un commit que ya no existe, sin repositorio…).
 */
export async function commitsEntre(dir: string, desde: string, hasta: string): Promise<string[] | undefined> {
  if (!COMMIT.test(desde) || !COMMIT.test(hasta)) return undefined
  const salida = await new Promise<string | undefined>((r) =>
    execFile('git', ['log', '--no-merges', '--format=%s', '-n', '500', `${desde}..${hasta}`, '--', '.'], { cwd: dir, timeout: 8000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, out) => r(err ? undefined : String(out)))
  )
  return salida
    ?.split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
}

/**
 * Versión, versionCode/buildNumber, paquete y si permite tráfico http (usesCleartextTraffic). En Expo se pide a `expo config` con las
 * variables del entorno aplicadas (app.config.js puede cambiar según APP_VARIANT); en RN bare se lee android/app/build.gradle.
 */
export async function infoVersion(dir: string, env: NodeJS.ProcessEnv, tipo: AppDetectada['tipo']): Promise<InfoVersion & { cleartext?: boolean; sdkExpo?: number; reactNative?: string }> {
  const pkg = await leerJson<PackageJson>(join(dir, 'package.json'))
  const base = { ...(sdkExpo(pkg) !== undefined ? { sdkExpo: sdkExpo(pkg) } : {}), ...(versionReactNative(pkg) ? { reactNative: versionReactNative(pkg) } : {}) }
  if (tipo !== 'rn-bare' && existsSync(join(dir, 'node_modules', 'expo'))) {
    const salida = await new Promise<string | undefined>((r) => {
      const hijo = lanzar('npx', ['--no-install', 'expo', 'config', '--json', '--type', 'public'], { cwd: dir, env: { ...env, EXPO_NO_TELEMETRY: '1', CI: '1' }, stdio: ['ignore', 'pipe', 'ignore'] })
      let out = ''
      const t = setTimeout(() => hijo.kill(), 30_000)
      hijo.stdout?.on('data', (d: Buffer) => (out += d))
      hijo.on('error', () => r(undefined))
      hijo.on('close', (codigo) => {
        clearTimeout(t)
        r(codigo === 0 ? out : undefined)
      })
    })
    const json = salida ? salida.slice(salida.indexOf('{')) : ''
    try {
      const v = versionExpo(JSON.parse(json))
      return { ...base, ...(v.version ? { version: v.version } : {}), ...(v.versionCode !== undefined ? { versionCode: v.versionCode } : {}), ...(v.buildNumber ? { buildNumber: v.buildNumber } : {}), ...(v.paquete ? { paquete: v.paquete } : {}), ...(v.cleartext !== undefined ? { cleartext: v.cleartext } : {}) }
    } catch {
      // sigue con lo que se pueda leer a mano
    }
  }
  const gradle = await readFile(join(dir, 'android', 'app', 'build.gradle'), 'utf8').catch(() => '')
  const manifiesto = await readFile(join(dir, 'android', 'app', 'src', 'main', 'AndroidManifest.xml'), 'utf8').catch(() => '')
  const v = versionGradle(gradle)
  const app = await leerJson<{ expo?: { version?: string; android?: { package?: string; versionCode?: number }; ios?: { buildNumber?: string } } }>(join(dir, 'app.json'))
  const deApp = app?.expo
  const cleartext = /usesCleartextTraffic="true"/.test(manifiesto) ? true : manifiesto ? false : undefined
  const versionCode = v.versionCode ?? deApp?.android?.versionCode
  const paquete = /applicationId\s*[= ]\s*["']([^"']+)["']/.exec(gradle)?.[1] ?? deApp?.android?.package
  return {
    ...base,
    ...(v.version ?? deApp?.version ?? pkg?.version ? { version: v.version ?? deApp?.version ?? pkg?.version } : {}),
    ...(versionCode !== undefined ? { versionCode } : {}),
    ...(deApp?.ios?.buildNumber ? { buildNumber: deApp.ios.buildNumber } : {}),
    ...(paquete ? { paquete } : {}),
    ...(cleartext !== undefined ? { cleartext } : {})
  }
}

/** Fecha de modificación (para cachés). */
export const mtime = async (ruta: string): Promise<number> => (await stat(ruta).catch(() => undefined))?.mtimeMs ?? 0
