/**
 * Lectura del log de una compilación: fases (para el progreso por etapas) y analizador de errores con la causa y la solución en
 * lenguaje claro. Puro y probado con fragmentos de logs reales (`tests/compilaciones-log.test.ts`).
 */
import { FASES_MOTOR, type DiagnosticoError, type IdFase, type IdMotor, type SistemaOperativo } from './compilaciones'

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*(\x07|\x1b\\)|\r/g
export const sinAnsi = (t: string): string => t.replace(ANSI, '')

/** Fases de EAS Build (`[RUN_GRADLEW] …`, enum `BuildPhase` de `@expo/eas-build-job`) agrupadas en las de Odesk. */
const FASES_EAS: Record<string, IdFase> = {
  QUEUE: 'preparar',
  SPIN_UP_BUILDER: 'preparar',
  BUILDER_INFO: 'preparar',
  SETUP_WORKINGDIR: 'preparar',
  READ_APP_CONFIG: 'preparar',
  READ_EAS_JSON: 'preparar',
  READ_PACKAGE_JSON: 'preparar',
  RUN_EXPO_DOCTOR: 'preparar',
  SET_UP_BUILD_ENVIRONMENT: 'preparar',
  START_BUILD: 'preparar',
  INSTALL_CUSTOM_TOOLS: 'preparar',
  PREPARE_PROJECT: 'preparar',
  RESTORE_CACHE: 'preparar',
  PRE_INSTALL_HOOK: 'dependencias',
  INSTALL_DEPENDENCIES: 'dependencias',
  POST_INSTALL_HOOK: 'dependencias',
  INSTALL_PODS: 'dependencias',
  EAS_BUILD_INTERNAL: 'prebuild',
  PREBUILD: 'prebuild',
  CONFIGURE_ANDROID_VERSION: 'prebuild',
  CALCULATE_EXPO_UPDATES_RUNTIME_VERSION: 'prebuild',
  CONFIGURE_EXPO_UPDATES: 'prebuild',
  EAGER_BUNDLE: 'prebuild',
  CONFIGURE_XCODE_PROJECT: 'prebuild',
  FIX_GRADLEW: 'prebuild',
  PREPARE_CREDENTIALS: 'firmar',
  RUN_GRADLEW: 'compilar',
  GRADLE_BUILD_PROFILE: 'compilar',
  RUN_FASTLANE: 'compilar',
  PARSE_XCACTIVITYLOG: 'empaquetar',
  PRE_UPLOAD_ARTIFACTS_HOOK: 'empaquetar',
  PREPARE_ARTIFACTS: 'empaquetar',
  UPLOAD_ARTIFACTS: 'empaquetar',
  UPLOAD_APPLICATION_ARCHIVE: 'empaquetar',
  UPLOAD_BUILD_ARTIFACTS: 'empaquetar',
  SAVE_CACHE: 'empaquetar',
  CLEAN_UP_CREDENTIALS: 'empaquetar',
  COMPLETE_BUILD: 'empaquetar'
}

/** Fase que delata una línea del log (o `undefined` si no dice nada). */
export function faseDeLinea(lineaBruta: string, motor: IdMotor): IdFase | undefined {
  const linea = sinAnsi(lineaBruta).trim()
  if (!linea) return undefined
  if (motor === 'eas-nube') {
    if (/Compressing project files|Uploading to EAS Build|Uploaded to EAS/i.test(linea)) return 'subir'
    if (/Waiting for build to complete|Build queued|Build in progress|See logs: https:\/\/expo\.dev/i.test(linea)) return 'nube'
    if (/Descargando el artefacto|Downloading/i.test(linea)) return 'descargar'
    return undefined
  }
  const eas = /^\[([A-Z_]+)\]/.exec(linea)
  if (eas) return FASES_EAS[eas[1]!]
  // Gradle
  if (/^> Task :app:(validateSigning|sign\w*Bundle|package)(Release|Debug)\b/.test(linea)) return 'firmar'
  if (/^> Task :app:(assemble|bundle)(Release|Debug)$/.test(linea) || /^BUILD SUCCESSFUL in/.test(linea)) return 'empaquetar'
  if (/^> Task :|^> Configure project|^Starting a Gradle Daemon|^Welcome to Gradle/.test(linea)) return 'compilar'
  // Expo prebuild y dependencias (Gradle directo y xcodebuild)
  if (/expo prebuild|Running prebuild|Created native director|Generating native directories|Prebuild/i.test(linea) && !/\[PREBUILD\]/.test(linea)) return 'prebuild'
  if (/^(added \d+ packages|Packages: \+|Progress: resolved|Lockfile is up to date|\[\d\/\d\] (Resolving|Fetching|Linking))|Done in [\d.]+s|bun install|Installing pods|Pod installation complete/i.test(linea)) return 'dependencias'
  // xcodebuild
  if (/^(CompileSwift|CompileC|SwiftCompile|Ld |PhaseScriptExecution|ProcessInfoPlistFile)/.test(linea)) return 'compilar'
  if (/^(CodeSign|Signing Identity|ProvisioningProfile)/.test(linea)) return 'firmar'
  if (/\*\* (ARCHIVE|EXPORT) SUCCEEDED \*\*|Exported .* to:/.test(linea)) return 'empaquetar'
  return undefined
}

/**
 * ¿La línea es un paso del compilador? Tareas de Gradle (`> Task :app:x`, también con el prefijo `[RUN_GRADLEW]` de EAS; con
 * `--console=plain` Gradle escribe una por tarea, también las `UP-TO-DATE`) y pasos de xcodebuild. Se cuentan para el % de «Compilar».
 */
export function esPasoCompilador(lineaBruta: string, motor: IdMotor): boolean {
  if (motor === 'eas-nube') return false
  const linea = sinAnsi(lineaBruta).trim()
  if (/^(\[[A-Z_]+\]\s*)?> Task :\S/.test(linea)) return true
  return motor !== 'gradle' && /^(\[[A-Z_]+\]\s*)?(CompileC|CompileSwift|SwiftCompile|SwiftEmitModule|Ld|ProcessInfoPlistFile|CompileAssetCatalog|CompileStoryboard|PhaseScriptExecution|CodeSign) /.test(linea)
}

/** La fase solo avanza (EAS repite fases cortas al final): devuelve la nueva si va después de la actual. */
export function avanzarFase(actual: IdFase | undefined, nueva: IdFase | undefined, motor: IdMotor): IdFase | undefined {
  if (!nueva) return actual
  if (!actual) return nueva
  const orden = FASES_MOTOR[motor]
  return orden.indexOf(nueva) > orden.indexOf(actual) ? nueva : actual
}

// ───────────────────────────── Analizador de errores ─────────────────────────────

interface Patron {
  id: string
  re: RegExp
  titulo: string
  causa: string
  solucion: (so: SistemaOperativo, m: RegExpExecArray) => string
  comando?: (so: SistemaOperativo, m: RegExpExecArray) => string | undefined
  arreglo?: DiagnosticoError['arreglo']
}

const sdkmanager = (so: SistemaOperativo): string =>
  so === 'win32' ? '"%ANDROID_HOME%\\cmdline-tools\\latest\\bin\\sdkmanager.bat" --licenses' : '"$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --licenses'
const instalarJava = (so: SistemaOperativo, v: string): string =>
  so === 'darwin' ? `brew install --cask zulu@${v}` : so === 'win32' ? `winget install Microsoft.OpenJDK.${v}` : `sudo apt install openjdk-${v}-jdk`

/** De más concreto a más general: el primero que coincide en una línea gana sobre los siguientes de su misma familia. */
const PATRONES: Patron[] = [
  {
    id: 'inotify',
    re: /ENOSPC: System limit for number of file watchers reached|inotify.*(limit|watches)/i,
    titulo: 'Límite de archivos vigilados (inotify)',
    causa: 'Linux tiene un tope de archivos que un proceso puede vigilar y Metro/Watchman lo alcanzó. No es falta de disco.',
    solucion: () => 'Sube el límite (lo tienes que hacer tú: pide contraseña). Para que dure tras reiniciar, añade la línea a /etc/sysctl.d/.',
    comando: (so) => (so === 'linux' ? 'echo fs.inotify.max_user_watches=524288 | sudo tee /etc/sysctl.d/40-inotify.conf && sudo sysctl --system' : undefined)
  },
  {
    id: 'disco',
    re: /ENOSPC|No space left on device|There is not enough space on the disk|Not enough disk space/i,
    titulo: 'Sin espacio en disco',
    causa: 'El disco donde se compila (o el de las cachés) se llenó a mitad de la compilación.',
    solucion: () => 'Libera espacio en la pestaña Almacenamiento (cachés de Gradle, npm y compilaciones viejas) y vuelve a compilar.',
    arreglo: 'abrir-almacenamiento'
  },
  {
    id: 'memoria-metaspace',
    re: /OutOfMemoryError: Metaspace|Metaspace (exhausted|space is exhausted)/,
    titulo: 'Gradle se quedó sin Metaspace',
    causa: 'La memoria para clases de la JVM de Gradle (Metaspace) se agotó: pasa con proyectos con muchos módulos nativos.',
    solucion: () => 'Sube el Metaspace de Gradle (Ajustes → Memoria de Gradle, p. ej. 1g o 2g) y vuelve a compilar.',
    arreglo: 'subir-memoria-gradle'
  },
  {
    id: 'memoria-gradle',
    re: /java\.lang\.OutOfMemoryError|Java heap space|GC overhead limit exceeded|Gradle build daemon disappeared unexpectedly|JVM garbage collector is thrashing|heap space is exhausted|Daemon .* (expired|stopped).*(memory|heap)/i,
    titulo: 'Gradle se quedó sin memoria',
    causa: 'La JVM de Gradle (o su daemon) agotó su heap. Con poca RAM libre el sistema también puede matarlo.',
    solucion: () => 'Sube la memoria de Gradle (Ajustes → -Xmx 4g o 6g), compila una a la vez y cierra apps pesadas. Odesk la aplica sin tocar tu proyecto.',
    arreglo: 'subir-memoria-gradle'
  },
  {
    id: 'licencias',
    re: /not accepted the license agreements|licen[cs]es? (have|has) not been accepted|Failed to install the following Android SDK packages as some licences have not been accepted/i,
    titulo: 'Licencias del Android SDK sin aceptar',
    causa: 'Gradle necesita instalar componentes del SDK cuyas licencias no aceptaste.',
    solucion: () => 'Acepta las licencias con sdkmanager (responde «y» a cada una) y vuelve a compilar.',
    comando: (so) => sdkmanager(so),
    arreglo: 'aceptar-licencias'
  },
  {
    id: 'java-version',
    re: /Android Gradle plugin requires Java (\d+) to run\. You are currently using Java (\d+)|Unsupported class file major version (\d+)|requires Java (\d+)|Dependency requires at least JVM runtime version (\d+)/,
    titulo: 'Versión de Java incompatible',
    causa: 'El proyecto (Android Gradle Plugin) pide otra versión de Java distinta de la que se está usando.',
    solucion: (_so, m) => `Instala Java ${m[1] ?? m[4] ?? m[5] ?? '17'} y apunta JAVA_HOME a él (o indica la ruta en Ajustes → Rutas → java).`,
    comando: (so, m) => instalarJava(so, m[1] ?? m[4] ?? m[5] ?? '17'),
    arreglo: 'abrir-diagnostico'
  },
  {
    id: 'java-home',
    re: /JAVA_HOME is not set|JAVA_HOME is set to an invalid directory|No Java runtime present|Unable to locate a Java Runtime/i,
    titulo: 'Java no encontrado (JAVA_HOME)',
    causa: 'No hay un JDK instalado o JAVA_HOME apunta a una carpeta que no existe.',
    solucion: () => 'Instala un JDK 17 y define JAVA_HOME en tu shell (o la ruta en Ajustes → Rutas → java).',
    comando: (so) => instalarJava(so, '17'),
    arreglo: 'abrir-diagnostico'
  },
  {
    id: 'android-sdk',
    re: /SDK location not found|ANDROID_HOME.*(not set|invalid)|Failed to find target with hash string|Could not find .*platform-tools/i,
    titulo: 'Android SDK no encontrado',
    causa: 'Gradle no sabe dónde está el Android SDK.',
    solucion: () => 'Instala el SDK (Android Studio → SDK Manager) y define ANDROID_HOME, o indica la ruta en Ajustes → Rutas → Android SDK.',
    arreglo: 'abrir-diagnostico'
  },
  {
    id: 'ndk',
    re: /NDK not configured|No version of NDK matched the requested version|NDK at .* did not have a source\.properties|NDK is not installed|CXX1101/i,
    titulo: 'Falta el NDK de Android',
    causa: 'Algún módulo nativo necesita una versión del NDK que no está instalada.',
    solucion: () => 'Instala la versión del NDK que pide el error con el SDK Manager (o sdkmanager "ndk;<versión>").',
    comando: (so) => `${sdkmanager(so).replace(' --licenses', '')} "ndk;27.1.12297006"`,
    arreglo: 'abrir-diagnostico'
  },
  {
    id: 'cmake',
    re: /CMake '?[\d.]*'? was not found|Failed to find CMake|CMake .* is required/i,
    titulo: 'Falta CMake',
    causa: 'Algún módulo nativo necesita CMake del SDK de Android.',
    solucion: () => 'Instala CMake desde el SDK Manager (SDK Tools → CMake) o con sdkmanager.',
    comando: (so) => `${sdkmanager(so).replace(' --licenses', '')} "cmake;3.22.1"`,
    arreglo: 'abrir-diagnostico'
  },
  {
    id: 'keystore',
    re: /Keystore was tampered with, or password was incorrect|keystore password was incorrect|Failed to read key .* from store|Cannot recover key|KeytoolException|Generating a new Keystore is not supported in --non-interactive mode|Credentials are not set up/i,
    titulo: 'Problema con el keystore o las credenciales de firma',
    causa: 'La contraseña del keystore o de la llave no es correcta, el alias no existe o EAS no tiene credenciales para firmar.',
    solucion: () => 'Revisa el keystore en Ajustes → Keystores (ruta, alias y contraseñas). Con EAS, responde a sus preguntas en la terminal o ejecuta «eas credentials».',
    comando: () => 'eas credentials'
  },
  {
    id: 'eas-sesion',
    re: /An Expo user account is required to proceed|You are not logged in|Not logged in|Run ['"`]?eas login|Authentication required|Your session has expired|EXPO_TOKEN/i,
    titulo: 'Sesión de EAS cerrada',
    causa: 'eas-cli necesita una sesión de Expo para resolver el proyecto y las credenciales.',
    solucion: () => 'Inicia sesión con «eas login» (en una terminal de Odesk) y vuelve a compilar.',
    comando: () => 'eas login',
    arreglo: 'eas-login'
  },
  {
    id: 'interactivo',
    re: /Input is required, but .* is in non-interactive mode/i,
    titulo: 'EAS necesita una respuesta',
    causa: 'EAS hizo una pregunta (credenciales, login de Apple…) y no podía responderse.',
    solucion: () => 'Vuelve a compilar y responde a la pregunta escribiendo en la terminal de la compilación.',
    arreglo: 'reintentar'
  },
  {
    id: 'conflicto-firma',
    re: /INSTALL_FAILED_UPDATE_INCOMPATIBLE|signatures do not match/i,
    titulo: 'Firma distinta a la de la app instalada',
    causa: 'En el teléfono hay una versión de la app firmada con otra llave: Android no deja actualizarla.',
    solucion: () => 'Desinstala la versión anterior (se borran sus datos) e instala de nuevo.',
    arreglo: 'desinstalar-anterior'
  },
  {
    id: 'node-version',
    re: /The engine "node" is incompatible with this module\. Expected version "([^"]+)"/,
    titulo: 'Versión de Node incompatible',
    causa: 'Una dependencia pide otra versión de Node.',
    solucion: (_so, m) => `Usa una versión de Node que cumpla ${m[1]} (con nvm: nvm install <versión> && nvm alias default <versión>).`,
    arreglo: 'abrir-diagnostico'
  },
  {
    id: 'bundle-js',
    re: /Unable to resolve module ([^\s]+)|Execution failed for task ':app:(createBundle\w+JsAndAssets|bundle\w+JsAndAssets)'|SyntaxError: .*\.(t|j)sx?/,
    titulo: 'Error al empaquetar el JavaScript',
    causa: 'Metro no pudo generar el bundle: un import que no existe, un error de sintaxis o una dependencia sin instalar.',
    solucion: (_so, m) => (m[1] ? `Revisa el import de ${m[1]} (¿falta instalarlo o la ruta cambió?).` : 'Busca más arriba en el log el archivo y la línea con el error de JavaScript.')
  },
  {
    id: 'gradlew-permiso',
    re: /gradlew: Permission denied/,
    titulo: 'gradlew sin permiso de ejecución',
    causa: 'El archivo android/gradlew perdió el permiso de ejecución (pasa al copiar desde Windows o un zip).',
    solucion: () => 'Dale permiso de ejecución a gradlew y vuelve a compilar.',
    comando: (so) => (so === 'win32' ? undefined : 'chmod +x android/gradlew')
  },
  {
    id: 'xcode',
    re: /xcodebuild: error: SDK .* cannot be located|xcode-select: error|requires Xcode|No profiles for '([^']+)' were found|Provisioning profile .* doesn't/i,
    titulo: 'Problema de Xcode o de perfiles de aprovisionamiento',
    causa: 'Falta Xcode/su línea de comandos o no hay un perfil de aprovisionamiento para ese bundle.',
    solucion: () => 'Instala Xcode, ejecuta «sudo xcode-select -s /Applications/Xcode.app» y, para firmar, deja que EAS gestione las credenciales o abre el proyecto en Xcode una vez.',
    comando: () => 'sudo xcode-select -s /Applications/Xcode.app/Contents/Developer',
    arreglo: 'abrir-diagnostico'
  },
  {
    id: 'red',
    re: /getaddrinfo (ENOTFOUND|EAI_AGAIN)|ETIMEDOUT|ECONNRESET|ECONNREFUSED|socket hang up|Could not resolve host|Could not (HEAD|GET) 'https?:|Connection timed out|network (error|is unreachable)|There appears to be trouble with your network connection/i,
    titulo: 'Problema de red',
    causa: 'No se pudo descargar algo (dependencias, Gradle, Maven o EAS): sin conexión, proxy o un servidor caído.',
    solucion: () => 'Comprueba la conexión (y el proxy/VPN) y vuelve a compilar: lo ya descargado queda en caché.',
    arreglo: 'reintentar'
  }
]

const FAMILIA: Record<string, string> = { 'memoria-metaspace': 'memoria', 'memoria-gradle': 'memoria', inotify: 'espacio', disco: 'espacio', 'java-version': 'java', 'java-home': 'java' }

/**
 * Busca en el log (mejor solo el final: lo que falló) causas conocidas. Devuelve como mucho `max`, sin repetir familia, empezando por
 * la que aparece más tarde (suele ser la causa; las primeras son a menudo avisos que no rompieron nada).
 */
export function analizarErrores(log: string, so: SistemaOperativo, max = 4): DiagnosticoError[] {
  const lineas = sinAnsi(log).split('\n')
  const hallados = new Map<string, { d: DiagnosticoError; linea: number }>()
  for (let i = 0; i < lineas.length; i++) {
    const linea = lineas[i]!
    if (linea.length > 4000) continue
    for (const p of PATRONES) {
      const m = p.re.exec(linea)
      if (!m) continue
      const familia = FAMILIA[p.id] ?? p.id
      const comando = p.comando?.(so, m)
      hallados.set(familia, {
        d: { id: p.id, titulo: p.titulo, causa: p.causa, solucion: p.solucion(so, m), ...(comando ? { comando } : {}), ...(p.arreglo ? { arreglo: p.arreglo } : {}), linea: linea.trim().slice(0, 300) },
        linea: i
      })
      break
    }
  }
  return [...hallados.values()].sort((a, b) => b.linea - a.linea).slice(0, max).map((x) => x.d)
}

/** Resumen corto del fallo: las últimas líneas con «error», «FAILURE», «✖» o «failed» (o las últimas del log). */
export function resumenError(log: string, max = 12): string {
  const lineas = sinAnsi(log).split('\n').map((l) => l.trimEnd()).filter((l) => l.trim())
  const relevantes = lineas.filter((l) => /\berror\b|FAILURE|✖|failed|Exception|What went wrong/i.test(l) && !/^\s*at /.test(l))
  const elegidas = (relevantes.length ? relevantes : lineas).slice(-max)
  return elegidas.join('\n').slice(-4000)
}

/** Final del log (para el Asistente o el celular): últimas `n` líneas sin códigos ANSI. */
export const finalDeLog = (log: string, n = 120): string => sinAnsi(log).split('\n').slice(-n).join('\n')

/** Id de una build de EAS en la nube a partir de su URL en el log (`https://expo.dev/accounts/<a>/projects/<p>/builds/<uuid>`). */
export function buildNubeDeLog(log: string): { id: string; url: string } | undefined {
  const m = /(https:\/\/expo\.dev\/accounts\/[\w.-]+\/projects\/[\w.-]+\/builds\/([0-9a-f-]{36}))/i.exec(sinAnsi(log))
  return m ? { url: m[1]!, id: m[2]! } : undefined
}

/** URL del artefacto en el JSON de `eas build:view --json` (`artifacts.applicationArchiveUrl` o `artifacts.buildUrl`). */
export function urlArtefactoNube(json: unknown): { url?: string; estado?: string } {
  const b = Array.isArray(json) ? json[0] : json
  const o = b && typeof b === 'object' ? (b as Record<string, unknown>) : {}
  const a = o.artifacts && typeof o.artifacts === 'object' ? (o.artifacts as Record<string, unknown>) : {}
  const url = typeof a.applicationArchiveUrl === 'string' ? a.applicationArchiveUrl : typeof a.buildUrl === 'string' ? a.buildUrl : undefined
  return { ...(url ? { url } : {}), ...(typeof o.status === 'string' ? { estado: o.status } : {}) }
}
