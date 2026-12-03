import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { totalmem } from 'node:os'
import { join } from 'node:path'
import { tamanoTexto, type AjustesCompilaciones, type AppDetectada, type Comprobacion, type GestorPaquetes, type SistemaOperativo } from '@shared/compilaciones'
import { cumpleRango, javaRequerida, versionJava } from '@shared/compilaciones-perfiles'
import { sdkExpo, versionReactNative, type PackageJson } from '@shared/compilaciones-proyecto'
import { localizarAdb } from '../movil'
import { lanzar } from '../plataforma'
import { binario, discoLibre, ramDisponible, swap, tipoSistemaArchivos } from './entorno'

const GB = 1024 ** 3

function correr(bin: string, args: string[], env: NodeJS.ProcessEnv, timeoutMs = 20_000): Promise<{ codigo: number | null; salida: string }> {
  return new Promise((r) => {
    try {
      const h = lanzar(bin, args, { env, stdio: ['ignore', 'pipe', 'pipe'] })
      let salida = ''
      const t = setTimeout(() => h.kill(), timeoutMs)
      h.stdout?.on('data', (d: Buffer) => (salida += d))
      h.stderr?.on('data', (d: Buffer) => (salida += d))
      h.on('error', () => (clearTimeout(t), r({ codigo: null, salida: '' })))
      h.on('close', (codigo) => (clearTimeout(t), r({ codigo, salida: salida.trim() })))
    } catch {
      r({ codigo: null, salida: '' })
    }
  })
}

const primeraLinea = (t: string): string => t.split('\n').find((l) => l.trim() && !/^Picked up JAVA_TOOL_OPTIONS/.test(l))?.trim() ?? ''

/** Instrucciones por sistema (nunca se ejecutan solas: se copian o se abren en una terminal de Odesk). */
export function instruccion(que: 'java' | 'android-sdk' | 'licencias' | 'eas' | 'eas-login' | 'node' | 'inotify' | 'xcode' | 'pods' | 'fastlane' | 'gestor', so: SistemaOperativo, extra = ''): { solucion: string; comando?: string } {
  switch (que) {
    case 'java':
      return so === 'darwin'
        ? { solucion: `Instala un JDK ${extra} (Zulu o Temurin) y define JAVA_HOME.`, comando: `brew install --cask zulu@${extra}` }
        : so === 'win32'
          ? { solucion: `Instala un JDK ${extra} y define JAVA_HOME en las variables de entorno.`, comando: `winget install Microsoft.OpenJDK.${extra}` }
          : { solucion: `Instala un JDK ${extra} y define JAVA_HOME en tu ~/.bashrc o ~/.zshrc.`, comando: `sudo apt install openjdk-${extra}-jdk` }
    case 'android-sdk':
      return { solucion: 'Instala Android Studio (o solo las command-line tools), abre SDK Manager e instala Platform-Tools, Build-Tools y la plataforma que pide el proyecto. Define ANDROID_HOME.' }
    case 'licencias':
      return { solucion: 'Acepta las licencias del SDK (responde «y» a cada una).', comando: so === 'win32' ? '"%ANDROID_HOME%\\cmdline-tools\\latest\\bin\\sdkmanager.bat" --licenses' : '"$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --licenses' }
    case 'eas':
      return { solucion: `Instala o actualiza eas-cli${extra ? ` (el proyecto pide ${extra})` : ''}.`, comando: 'npm install -g eas-cli' }
    case 'eas-login':
      return { solucion: 'Inicia sesión en EAS con tu cuenta de Expo.', comando: 'eas login' }
    case 'node':
      return { solucion: 'Instala Node 20 o superior (con nvm: nvm install --lts).', comando: 'nvm install --lts' }
    case 'inotify':
      return so === 'linux' ? { solucion: 'Sube el límite de archivos vigilados (Metro los necesita). Pide tu contraseña.', comando: 'echo fs.inotify.max_user_watches=524288 | sudo tee /etc/sysctl.d/40-inotify.conf && sudo sysctl --system' } : { solucion: '' }
    case 'xcode':
      return { solucion: 'Instala Xcode desde la App Store, ábrelo una vez y selecciónalo.', comando: 'sudo xcode-select -s /Applications/Xcode.app/Contents/Developer' }
    case 'pods':
      return { solucion: 'Instala CocoaPods.', comando: 'brew install cocoapods' }
    case 'fastlane':
      return { solucion: 'Opcional: fastlane solo lo usa EAS local para iOS.', comando: 'brew install fastlane' }
    case 'gestor':
      return { solucion: `Instala ${extra} (el lockfile del proyecto lo pide).`, comando: extra === 'pnpm' || extra === 'yarn' ? `npm install -g ${extra}` : extra === 'bun' ? (so === 'win32' ? 'powershell -c "irm bun.sh/install.ps1 | iex"' : 'curl -fsSL https://bun.sh/install | bash') : undefined }
  }
}

export interface DepsDiagnostico {
  entorno(): Promise<NodeJS.ProcessEnv>
  ajustes(): Promise<AjustesCompilaciones>
  /** La app elegida (para comparar eas-cli con cli.version, el gestor de paquetes y la versión de Java que pide). */
  app?(): Promise<{ app: AppDetectada; carpeta: string } | undefined>
  so?: SistemaOperativo
}

const binGestor: Record<GestorPaquetes, string> = { npm: 'npm', yarn: 'yarn', 'yarn-berry': 'yarn', pnpm: 'pnpm', bun: 'bun' }

/** Diagnóstico del entorno de compilación: herramientas, Android, iOS (en macOS), EAS y recursos. Cada fallo trae la instrucción exacta. */
export async function diagnosticar(d: DepsDiagnostico): Promise<Comprobacion[]> {
  const so = d.so ?? (process.platform as SistemaOperativo)
  const env = await d.entorno()
  const a = await d.ajustes()
  const ctx = await d.app?.().catch(() => undefined)
  const pkg = ctx ? await readFile(join(ctx.carpeta, 'package.json'), 'utf8').then((t) => JSON.parse(t) as PackageJson).catch(() => undefined) : undefined
  const salida: Comprobacion[] = []
  const add = (c: Comprobacion): void => void salida.push(c)
  const conSol = (c: Omit<Comprobacion, 'solucion' | 'comando'>, s: { solucion: string; comando?: string }): Comprobacion => ({ ...c, ...(s.solucion ? { solucion: s.solucion } : {}), ...(s.comando ? { comando: s.comando } : {}) })

  // ── herramientas
  const tareas: Promise<void>[] = []
  tareas.push(
    (async () => {
      const node = binario('node', env, a)
      const r = node ? await correr(node, ['-v'], env) : undefined
      const v = r?.salida.replace(/^v/, '')
      const mayor = Number(v?.split('.')[0])
      add(!v ? conSol({ id: 'node', grupo: 'herramientas', nombre: 'Node.js', estado: 'error', detalle: 'No encuentro node.' }, instruccion('node', so)) : mayor < 20 ? conSol({ id: 'node', grupo: 'herramientas', nombre: 'Node.js', estado: 'aviso', detalle: `v${v}: las versiones actuales de Expo piden Node 20 o superior.` }, instruccion('node', so)) : { id: 'node', grupo: 'herramientas', nombre: 'Node.js', estado: 'ok', detalle: `v${v}` })
    })()
  )
  if (ctx) {
    const g = binGestor[ctx.app.gestor]
    tareas.push(
      (async () => {
        const bin = binario(g as 'npm', env)
        const r = bin ? await correr(bin, ['--version'], env) : undefined
        add(r?.codigo === 0 ? { id: 'gestor', grupo: 'herramientas', nombre: `Gestor de paquetes (${ctx.app.gestor})`, estado: 'ok', detalle: `${g} ${primeraLinea(r.salida)}` } : conSol({ id: 'gestor', grupo: 'herramientas', nombre: `Gestor de paquetes (${ctx.app.gestor})`, estado: 'error', detalle: `No encuentro ${g}.` }, instruccion('gestor', so, g)))
      })()
    )
  }
  tareas.push(
    (async () => {
      const git = binario('git', env)
      add(git ? { id: 'git', grupo: 'herramientas', nombre: 'git', estado: 'ok', detalle: primeraLinea((await correr(git, ['--version'], env)).salida) } : { id: 'git', grupo: 'herramientas', nombre: 'git', estado: 'aviso', detalle: 'Sin git la copia del proyecto no puede respetar .gitignore.' })
    })()
  )

  // ── EAS
  tareas.push(
    (async () => {
      const eas = binario('eas', env, a)
      if (!eas) return add(conSol({ id: 'eas-cli', grupo: 'eas', nombre: 'eas-cli', estado: 'error', detalle: 'No está instalado (hace falta para EAS local y EAS nube).' }, instruccion('eas', so, ctx?.app.versionEasCli)))
      const v = /(\d+\.\d+\.\d+)/.exec((await correr(eas, ['--version'], env, 30_000)).salida)?.[1]
      const rango = ctx?.app.versionEasCli
      const cumple = v && rango ? cumpleRango(v, rango) : true
      add(!v ? conSol({ id: 'eas-cli', grupo: 'eas', nombre: 'eas-cli', estado: 'aviso', detalle: 'No pude leer su versión.' }, instruccion('eas', so)) : cumple === false ? conSol({ id: 'eas-cli', grupo: 'eas', nombre: 'eas-cli', estado: 'error', detalle: `${v}, pero eas.json pide ${rango}.` }, instruccion('eas', so, rango)) : { id: 'eas-cli', grupo: 'eas', nombre: 'eas-cli', estado: 'ok', detalle: `${v}${rango ? ` (eas.json pide ${rango})` : ''}` })
      const quien = await correr(eas, ['whoami'], { ...env, CI: '1' }, 30_000)
      const usuario = primeraLinea(quien.salida)
      add(quien.codigo === 0 && usuario && !/not logged in|log in/i.test(usuario) ? { id: 'eas-sesion', grupo: 'eas', nombre: 'Sesión de EAS', estado: 'ok', detalle: usuario } : conSol({ id: 'eas-sesion', grupo: 'eas', nombre: 'Sesión de EAS', estado: 'error', detalle: 'No hay sesión iniciada (o no hay red).' }, instruccion('eas-login', so)))
    })()
  )

  // ── Android
  tareas.push(
    (async () => {
      const java = binario('java', env, a)
      const pide = javaRequerida({ ...(sdkExpo(pkg) !== undefined ? { sdkExpo: sdkExpo(pkg) } : {}), ...(versionReactNative(pkg) ? { reactNative: versionReactNative(pkg) } : {}) })
      if (!java) return add(conSol({ id: 'java', grupo: 'android', nombre: 'Java (JDK)', estado: 'error', detalle: `No encuentro java. El proyecto pide Java ${pide}.` }, instruccion('java', so, String(pide))))
      const salidaJava = (await correr(java, ['-version'], env)).salida
      const v = versionJava(salidaJava)
      add(v === undefined ? conSol({ id: 'java', grupo: 'android', nombre: 'Java (JDK)', estado: 'aviso', detalle: 'No pude leer su versión.' }, instruccion('java', so, String(pide))) : v < pide || (pide === 17 && v > 21) ? conSol({ id: 'java', grupo: 'android', nombre: 'Java (JDK)', estado: 'error', detalle: `Java ${v}; el proyecto pide Java ${pide}${pide === 17 ? ' (de 17 a 21)' : ''}.` }, instruccion('java', so, String(pide))) : { id: 'java', grupo: 'android', nombre: 'Java (JDK)', estado: 'ok', detalle: `Java ${v}${env.JAVA_HOME ? ` · JAVA_HOME=${env.JAVA_HOME}` : ''}` })
      if (!env.JAVA_HOME) add({ id: 'java-home', grupo: 'android', nombre: 'JAVA_HOME', estado: 'aviso', detalle: 'No está definida: Gradle usa el java del PATH.', solucion: 'Defínela apuntando al JDK (o indica la ruta de java en Ajustes).' })
    })()
  )
  tareas.push(
    (async () => {
      const sdk = env.ANDROID_HOME ?? env.ANDROID_SDK_ROOT
      if (!sdk || !existsSync(sdk)) return add(conSol({ id: 'android-sdk', grupo: 'android', nombre: 'Android SDK', estado: 'error', detalle: 'No encuentro el SDK (ANDROID_HOME).' }, instruccion('android-sdk', so)))
      add({ id: 'android-sdk', grupo: 'android', nombre: 'Android SDK', estado: 'ok', detalle: sdk })
      const bt = (await readdir(join(sdk, 'build-tools')).catch(() => [] as string[])).sort((x, y) => x.localeCompare(y, undefined, { numeric: true }))
      add(bt.length ? { id: 'build-tools', grupo: 'android', nombre: 'Build-Tools', estado: 'ok', detalle: bt.slice(-3).join(', ') } : conSol({ id: 'build-tools', grupo: 'android', nombre: 'Build-Tools', estado: 'error', detalle: 'No hay ninguna instalada.' }, instruccion('android-sdk', so)))
      const ndk = await readdir(join(sdk, 'ndk')).catch(() => [] as string[])
      add({ id: 'ndk', grupo: 'android', nombre: 'NDK', estado: ndk.length ? 'ok' : 'aviso', detalle: ndk.length ? ndk.slice(-3).join(', ') : 'No instalado: Gradle lo descarga si un módulo nativo lo pide (o falla sin licencias).' })
      const cmake = await readdir(join(sdk, 'cmake')).catch(() => [] as string[])
      add({ id: 'cmake', grupo: 'android', nombre: 'CMake', estado: cmake.length ? 'ok' : 'aviso', detalle: cmake.length ? cmake.join(', ') : 'No instalado: lo necesitan algunos módulos nativos.' })
      const lic = existsSync(join(sdk, 'licenses', 'android-sdk-license'))
      add(lic ? { id: 'licencias', grupo: 'android', nombre: 'Licencias del SDK', estado: 'ok', detalle: 'Aceptadas.' } : conSol({ id: 'licencias', grupo: 'android', nombre: 'Licencias del SDK', estado: 'error', detalle: 'Sin aceptar: Gradle no podrá descargar componentes.' }, instruccion('licencias', so)))
      const adb = localizarAdb(env)
      add(adb ? { id: 'adb', grupo: 'android', nombre: 'adb', estado: 'ok', detalle: primeraLinea((await correr(adb, ['version'], env)).salida) } : { id: 'adb', grupo: 'android', nombre: 'adb', estado: 'aviso', detalle: 'No encuentro adb: no se podrá instalar en teléfonos.', solucion: 'Instala Platform-Tools con el SDK Manager.' })
    })()
  )

  // ── iOS (solo macOS)
  if (so === 'darwin') {
    tareas.push(
      (async () => {
        const x = await correr('xcodebuild', ['-version'], env)
        add(x.codigo === 0 ? { id: 'xcode', grupo: 'ios', nombre: 'Xcode', estado: 'ok', detalle: x.salida.split('\n').join(' · ') } : conSol({ id: 'xcode', grupo: 'ios', nombre: 'Xcode', estado: 'error', detalle: 'No está instalado o no está seleccionado.' }, instruccion('xcode', so)))
        const sel = await correr('xcode-select', ['-p'], env)
        add(sel.codigo === 0 && /Xcode\.app/.test(sel.salida) ? { id: 'xcode-select', grupo: 'ios', nombre: 'xcode-select', estado: 'ok', detalle: sel.salida } : conSol({ id: 'xcode-select', grupo: 'ios', nombre: 'xcode-select', estado: 'aviso', detalle: sel.salida || 'Apunta a las Command Line Tools, no a Xcode.' }, instruccion('xcode', so)))
        const pod = await correr('pod', ['--version'], env)
        add(pod.codigo === 0 ? { id: 'cocoapods', grupo: 'ios', nombre: 'CocoaPods', estado: 'ok', detalle: pod.salida } : conSol({ id: 'cocoapods', grupo: 'ios', nombre: 'CocoaPods', estado: 'error', detalle: 'No está instalado.' }, instruccion('pods', so)))
        const fl = await correr('fastlane', ['--version'], env, 30_000)
        add(fl.codigo === 0 ? { id: 'fastlane', grupo: 'ios', nombre: 'fastlane', estado: 'ok', detalle: /fastlane \d[^\s]*/.exec(fl.salida)?.[0] ?? 'instalado' } : conSol({ id: 'fastlane', grupo: 'ios', nombre: 'fastlane', estado: 'aviso', detalle: 'No está instalado.' }, instruccion('fastlane', so)))
        const sims = await correr('xcrun', ['simctl', 'list', 'devices', 'available'], env)
        const n = (sims.salida.match(/\(([0-9A-F-]{36})\)/g) ?? []).length
        add({ id: 'simuladores', grupo: 'ios', nombre: 'Simuladores', estado: n ? 'ok' : 'aviso', detalle: n ? `${n} disponibles` : 'Ninguno disponible: añádelos en Xcode → Settings → Platforms.' })
      })()
    )
  }

  // ── recursos
  tareas.push(
    (async () => {
      const ram = await ramDisponible()
      add({ id: 'ram', grupo: 'recursos', nombre: 'RAM', estado: ram < a.ramMinimaGb * GB ? 'aviso' : 'ok', detalle: `${tamanoTexto(ram)} disponibles de ${tamanoTexto(totalmem())} (umbral ${a.ramMinimaGb} GB).` })
      const sw = await swap()
      if (sw) add({ id: 'swap', grupo: 'recursos', nombre: 'Swap', estado: sw.total === 0 ? 'aviso' : 'ok', detalle: sw.total ? `${tamanoTexto(sw.libre)} libres de ${tamanoTexto(sw.total)}` : 'Sin swap: si Gradle llena la RAM, el sistema matará procesos.' })
      for (const [id, nombre, ruta] of [['disco-trabajo', 'Disco de trabajo', a.carpetaTrabajo], ['disco-artefactos', 'Disco de artefactos', a.carpetaArtefactos]] as const) {
        const libre = await discoLibre(ruta)
        add({ id, grupo: 'recursos', nombre, estado: libre < a.discoMinimoGb * GB ? 'error' : libre < a.avisoDiscoGb * GB ? 'aviso' : 'ok', detalle: `${tamanoTexto(libre)} libres en ${ruta}`, ...(libre < a.discoMinimoGb * GB ? { solucion: 'Libera espacio en la pestaña Almacenamiento.' } : {}) })
      }
      if (so === 'linux') {
        const tmp = await tipoSistemaArchivos('/tmp')
        add({ id: 'tmp', grupo: 'recursos', nombre: '/tmp', estado: tmp === 'tmpfs' ? 'aviso' : 'ok', detalle: tmp === 'tmpfs' ? '/tmp vive en RAM (tmpfs). Odesk compila en disco (TMPDIR y EAS_LOCAL_BUILD_WORKINGDIR apuntan a la carpeta de trabajo), pero otras herramientas fuera de Odesk llenarán la RAM.' : `En disco (${tmp ?? 'desconocido'}).` })
        const watches = Number((await readFile('/proc/sys/fs/inotify/max_user_watches', 'utf8').catch(() => '0')).trim())
        add(watches >= 524288 ? { id: 'inotify', grupo: 'recursos', nombre: 'Límite de inotify', estado: 'ok', detalle: String(watches) } : conSol({ id: 'inotify', grupo: 'recursos', nombre: 'Límite de inotify', estado: 'aviso', detalle: `${watches}: Metro puede fallar con ENOSPC (watchers).` }, instruccion('inotify', so)))
      }
    })()
  )

  await Promise.all(tareas)
  const orden = ['herramientas', 'eas', 'android', 'ios', 'recursos']
  return salida.sort((x, y) => orden.indexOf(x.grupo) - orden.indexOf(y.grupo))
}
