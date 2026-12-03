import { existsSync } from 'node:fs'
import { readFile, statfs } from 'node:fs/promises'
import { freemem, homedir, totalmem } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import type { AjustesCompilaciones } from '@shared/compilaciones'
import { buscarEnPath, buscarHabitual, entornoDeLogin } from '../plataforma'
import { VARIABLE_MARCA } from './procesos'

const LINUX = process.platform === 'linux'
const MAC = process.platform === 'darwin'
const WINDOWS = process.platform === 'win32'

/** Carpetas por defecto: artefactos en `~/Compilaciones`; trabajo en la caché del sistema en disco (nunca en tmpfs ni en ~/.odesk-agent). */
export function carpetasPorDefecto(casa = homedir()): { carpetaArtefactos: string; carpetaTrabajo: string } {
  const cache = WINDOWS
    ? join(process.env.LOCALAPPDATA ?? join(casa, 'AppData', 'Local'), 'odesk-compilaciones')
    : MAC
      ? join(casa, 'Library', 'Caches', 'odesk-compilaciones')
      : join(process.env.XDG_CACHE_HOME && process.env.XDG_CACHE_HOME.startsWith('/') ? process.env.XDG_CACHE_HOME : join(casa, '.cache'), 'odesk-compilaciones')
  return { carpetaArtefactos: join(casa, 'Compilaciones'), carpetaTrabajo: cache }
}

interface Montaje {
  punto: string
  tipo: string
}

async function montajes(): Promise<Montaje[]> {
  if (!LINUX) return []
  const texto = await readFile('/proc/mounts', 'utf8').catch(() => '')
  return texto
    .split('\n')
    .map((l) => l.split(' '))
    .filter((c) => c.length > 2)
    .map((c) => ({ punto: c[1]!.replace(/\\040/g, ' '), tipo: c[2]! }))
}

/** Tipo de sistema de archivos de una ruta (el montaje más largo que la contiene). Solo Linux; en el resto, `undefined`. */
export async function tipoSistemaArchivos(ruta: string): Promise<string | undefined> {
  const abs = resolve(ruta)
  const lista = await montajes()
  const m = lista.filter((x) => abs === x.punto || abs.startsWith(x.punto.endsWith('/') ? x.punto : x.punto + '/')).sort((a, b) => b.punto.length - a.punto.length)[0]
  return m?.tipo
}

/** ¿Vive esa ruta en RAM (tmpfs/ramfs)? Ahí nunca se compila. */
export const enRam = async (ruta: string): Promise<boolean> => ['tmpfs', 'ramfs'].includes((await tipoSistemaArchivos(ruta)) ?? '')

/** Bytes libres en el volumen de la ruta (subiendo hasta una carpeta que exista). */
export async function discoLibre(ruta: string): Promise<number> {
  let r = resolve(ruta)
  while (!existsSync(r) && r !== resolve(r, '..')) r = resolve(r, '..')
  try {
    const s = await statfs(r)
    return Number(s.bavail) * Number(s.bsize)
  } catch {
    return Number.POSITIVE_INFINITY
  }
}

/** RAM disponible (en Linux `MemAvailable`, que cuenta la caché que el sistema puede soltar; `freemem` la subestima). */
export async function ramDisponible(): Promise<number> {
  if (LINUX) {
    const m = /MemAvailable:\s+(\d+) kB/.exec(await readFile('/proc/meminfo', 'utf8').catch(() => ''))
    if (m) return Number(m[1]) * 1024
  }
  return freemem()
}

export async function swap(): Promise<{ total: number; libre: number } | undefined> {
  if (!LINUX) return undefined
  const t = await readFile('/proc/meminfo', 'utf8').catch(() => '')
  const total = /SwapTotal:\s+(\d+) kB/.exec(t)
  const libre = /SwapFree:\s+(\d+) kB/.exec(t)
  return total && libre ? { total: Number(total[1]) * 1024, libre: Number(libre[1]) * 1024 } : undefined
}

export const ramTotal = (): number => totalmem()

/** Entorno base del usuario (shell de login) con las rutas manuales de Ajustes delante. */
export async function entornoBase(a: AjustesCompilaciones): Promise<NodeJS.ProcessEnv> {
  const env = { ...(await entornoDeLogin()) }
  // Lo que hereda la app de quien la lanzó (pnpm, electron-vite, vitest) no debe cambiar la compilación: Expo detecta el gestor de
  // paquetes por npm_config_user_agent y NODE_ENV/BABEL_ENV cambian Babel y Metro.
  for (const k of Object.keys(env)) if (/^(npm_|VITEST|VITE_|ELECTRON_|PNPM_SCRIPT)/i.test(k)) delete env[k]
  for (const k of ['NODE_ENV', 'BABEL_ENV', 'NODE_OPTIONS', 'INIT_CWD', 'TEST', 'CI']) delete env[k]
  const extra: string[] = []
  if (a.rutas.node) extra.push(resolve(a.rutas.node, '..'))
  if (a.rutas.eas) extra.push(resolve(a.rutas.eas, '..'))
  if (a.rutas.java) {
    const bin = resolve(a.rutas.java, '..')
    extra.push(bin)
    env.JAVA_HOME = resolve(bin, '..')
  }
  if (a.rutas.androidSdk) {
    env.ANDROID_HOME = a.rutas.androidSdk
    env.ANDROID_SDK_ROOT = a.rutas.androidSdk
  }
  if (!env.ANDROID_HOME) {
    const sdk = [env.ANDROID_SDK_ROOT, join(homedir(), 'Android', 'Sdk'), join(homedir(), 'Library', 'Android', 'sdk'), env.LOCALAPPDATA ? join(env.LOCALAPPDATA, 'Android', 'Sdk') : undefined].find((d) => d && existsSync(d))
    if (sdk) env.ANDROID_HOME = sdk
  }
  if (env.ANDROID_HOME) extra.push(join(env.ANDROID_HOME, 'platform-tools'))
  if (extra.length) env.PATH = [...extra, ...(env.PATH ?? '').split(delimiter)].filter(Boolean).join(delimiter)
  return env
}

/** Ruta de un binario con ese entorno (o la manual de Ajustes). */
export function binario(bin: 'eas' | 'node' | 'npx' | 'java' | 'adb' | 'git' | 'npm' | 'pnpm' | 'yarn' | 'bun' | 'xcrun' | 'xcodebuild' | 'pod', env: NodeJS.ProcessEnv, a?: AjustesCompilaciones): string | undefined {
  if (bin === 'eas' && a?.rutas.eas && existsSync(a.rutas.eas)) return a.rutas.eas
  if (bin === 'node' && a?.rutas.node && existsSync(a.rutas.node)) return a.rutas.node
  if (bin === 'java' && a?.rutas.java && existsSync(a.rutas.java)) return a.rutas.java
  if (bin === 'java' && env.JAVA_HOME) {
    const j = join(env.JAVA_HOME, 'bin', WINDOWS ? 'java.exe' : 'java')
    if (existsSync(j)) return j
  }
  return buscarEnPath(bin, env) ?? buscarHabitual(bin)
}

/**
 * Variables de la compilación: todo lo temporal en la carpeta de trabajo (TMPDIR/TMP/TEMP y java.io.tmpdir para todas las JVM: Gradle,
 * su daemon, Kotlin, AAPT2), el directorio de trabajo de EAS local, la memoria de Gradle (por `GRADLE_OPTS`: la vía documentada para
 * `org.gradle.jvmargs` sin tocar archivos) y la marca `ODESK_COMPILACION` que heredan todos los hijos.
 */
export function variablesCompilacion(o: { id: string; tmp: string; trabajoEas: string; ajustes: AjustesCompilaciones }): Record<string, string> {
  const g = o.ajustes.gradle
  // Sin hsperfdata: HotSpot lo escribe siempre en /tmp (ignora java.io.tmpdir) y aquí /tmp puede ser RAM.
  const tmpJava = `-Djava.io.tmpdir=${o.tmp} -XX:-UsePerfData`
  const jvmargs = `-Xmx${g.xmx} -XX:MaxMetaspaceSize=${g.metaspace} -XX:+HeapDumpOnOutOfMemoryError -Dfile.encoding=UTF-8 ${tmpJava}`
  // gradlew parte GRADLE_OPTS con `xargs`, que respeta las comillas: así jvmargs llega entero aunque tenga espacios.
  const gradleOpts = [`"-Dorg.gradle.jvmargs=${jvmargs}"`, `-Dorg.gradle.daemon=${g.daemon}`, ...(g.workers ? [`-Dorg.gradle.workers.max=${g.workers}`] : []), tmpJava, '-Xmx512m']
  return {
    [VARIABLE_MARCA]: o.id,
    TMPDIR: o.tmp,
    TMP: o.tmp,
    TEMP: o.tmp,
    EAS_LOCAL_BUILD_WORKINGDIR: o.trabajoEas,
    JAVA_TOOL_OPTIONS: tmpJava,
    GRADLE_OPTS: gradleOpts.join(' '),
    EXPO_NO_TELEMETRY: '1'
  }
}
