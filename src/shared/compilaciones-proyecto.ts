/**
 * Detección de apps móviles dentro de la carpeta de un proyecto de Odesk: Expo administrado (sin android/ ni ios/, o con ellas
 * ignoradas por git), Expo con carpetas nativas, React Native «bare» sin Expo, monorepos y gestor de paquetes por lockfile. Puro: main
 * le pasa lo que encontró en disco.
 */
import type { GestorPaquetes, TipoProyecto } from './compilaciones'

export interface PackageJson {
  name?: string
  version?: string
  packageManager?: string
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  workspaces?: unknown
}

export interface DatosCarpeta {
  /** Nombres de archivo y carpeta de primer nivel. */
  entradas: readonly string[]
  packageJson?: PackageJson
  /** ¿Están android/ o ios/ ignoradas por git (Expo CNG: se generan en cada compilación)? */
  androidIgnorado?: boolean
  iosIgnorado?: boolean
}

const dep = (p: PackageJson | undefined, nombre: string): string | undefined => p?.dependencies?.[nombre] ?? p?.devDependencies?.[nombre]

/** ¿Esta carpeta es una app móvil (eas.json, app.json/app.config.* de Expo o package.json con react-native)? */
export function esCarpetaApp(d: DatosCarpeta): boolean {
  const e = new Set(d.entradas)
  if (e.has('eas.json')) return true
  const reactNative = !!dep(d.packageJson, 'react-native')
  const expo = !!dep(d.packageJson, 'expo')
  if ((e.has('app.json') || [...e].some((x) => /^app\.config\.(js|cjs|mjs|ts)$/.test(x))) && (expo || reactNative)) return true
  return reactNative && (expo || e.has('android') || e.has('ios'))
}

export function tipoProyecto(d: DatosCarpeta): TipoProyecto {
  const e = new Set(d.entradas)
  const expo = !!dep(d.packageJson, 'expo')
  if (!expo) return 'rn-bare'
  const androidReal = e.has('android') && !d.androidIgnorado
  const iosReal = e.has('ios') && !d.iosIgnorado
  return androidReal || iosReal ? 'expo-nativo' : 'expo-administrado'
}

/** Gestor por lockfile (y si no hay, por el campo `packageManager`). `yarn.lock` + `.yarnrc.yml` = yarn berry. */
export function gestorPaquetes(entradas: readonly string[], packageManager?: string): GestorPaquetes {
  const e = new Set(entradas)
  if (e.has('bun.lockb') || e.has('bun.lock')) return 'bun'
  if (e.has('pnpm-lock.yaml')) return 'pnpm'
  if (e.has('yarn.lock')) return e.has('.yarnrc.yml') || /^yarn@[2-9]/.test(packageManager ?? '') ? 'yarn-berry' : 'yarn'
  if (e.has('package-lock.json') || e.has('npm-shrinkwrap.json')) return 'npm'
  const pm = (packageManager ?? '').split('@')[0]
  if (pm === 'pnpm' || pm === 'bun' || pm === 'npm') return pm
  if (pm === 'yarn') return /^yarn@[2-9]/.test(packageManager ?? '') ? 'yarn-berry' : 'yarn'
  return 'npm'
}

export const LOCKFILES = ['bun.lockb', 'bun.lock', 'pnpm-lock.yaml', 'yarn.lock', 'package-lock.json', 'npm-shrinkwrap.json'] as const
export const tieneLockfile = (entradas: readonly string[]): boolean => LOCKFILES.some((l) => entradas.includes(l))

/** Orden para instalar dependencias en una copia limpia (respetando el lockfile si lo hay). */
export function comandoInstalar(g: GestorPaquetes, conLock: boolean): { bin: string; args: string[] } {
  switch (g) {
    case 'pnpm':
      return { bin: 'pnpm', args: ['install', ...(conLock ? ['--frozen-lockfile'] : [])] }
    case 'yarn':
      return { bin: 'yarn', args: ['install', ...(conLock ? ['--frozen-lockfile'] : []), '--non-interactive'] }
    case 'yarn-berry':
      return { bin: 'yarn', args: ['install', ...(conLock ? ['--immutable'] : [])] }
    case 'bun':
      return { bin: 'bun', args: ['install', ...(conLock ? ['--frozen-lockfile'] : [])] }
    default:
      return { bin: 'npm', args: conLock ? ['ci', '--no-audit', '--no-fund'] : ['install', '--no-audit', '--no-fund'] }
  }
}

/** Carpetas que nunca se recorren buscando apps (ni se copian). */
export const CARPETAS_OMITIDAS = new Set(['node_modules', '.git', 'build', 'dist', 'out', '.expo', '.gradle', 'Pods', 'DerivedData', '.next', '.turbo', 'coverage', 'android', 'ios', 'vendor', '.venv', 'venv', 'target'])

/** Nombre legible de una app: el `name` de su package.json o el de la carpeta. */
export function nombreApp(ruta: string, p: PackageJson | undefined, carpetaProyecto: string): string {
  const n = (p?.name ?? '').replace(/^@[^/]+\//, '').trim()
  if (n) return n
  const partes = ruta.split(/[\\/]/).filter(Boolean)
  return partes.at(-1) ?? carpetaProyecto.split(/[\\/]/).filter(Boolean).at(-1) ?? 'app'
}

/** Versión de Expo SDK por la dependencia `expo` (`~58.1.0` → 58; `^50.0.0` → 50). */
export function sdkExpo(p: PackageJson | undefined): number | undefined {
  const v = dep(p, 'expo')
  const m = v ? /(\d+)/.exec(v) : null
  return m ? Number(m[1]) : undefined
}

export const versionReactNative = (p: PackageJson | undefined): string | undefined => dep(p, 'react-native')

/** versionName / versionCode de `android/app/build.gradle` (proyectos con carpeta nativa). */
export function versionGradle(texto: string): { version?: string; versionCode?: number } {
  const nombre = /versionName\s*[= ]\s*["']([^"']+)["']/.exec(texto)?.[1]
  const codigo = /versionCode\s*[= ]\s*(\d+)/.exec(texto)?.[1]
  return { ...(nombre ? { version: nombre } : {}), ...(codigo ? { versionCode: Number(codigo) } : {}) }
}

/** Datos de versión y paquete de la salida de `expo config --json --type public`. */
export function versionExpo(config: unknown): { version?: string; versionCode?: number; buildNumber?: string; paquete?: string; bundle?: string; cleartext?: boolean } {
  const c = config && typeof config === 'object' ? (config as Record<string, unknown>) : {}
  const android = (c.android && typeof c.android === 'object' ? c.android : {}) as Record<string, unknown>
  const ios = (c.ios && typeof c.ios === 'object' ? c.ios : {}) as Record<string, unknown>
  const texto = JSON.stringify(config ?? {})
  const cleartext = /"usesCleartextTraffic"\s*:\s*true/.test(texto) ? true : /"usesCleartextTraffic"\s*:\s*false/.test(texto) ? false : undefined
  return {
    ...(typeof c.version === 'string' ? { version: c.version } : {}),
    ...(typeof android.versionCode === 'number' ? { versionCode: android.versionCode } : {}),
    ...(typeof ios.buildNumber === 'string' ? { buildNumber: ios.buildNumber } : {}),
    ...(typeof android.package === 'string' ? { paquete: android.package } : {}),
    ...(typeof ios.bundleIdentifier === 'string' ? { bundle: ios.bundleIdentifier } : {}),
    ...(cleartext !== undefined ? { cleartext } : {})
  }
}
