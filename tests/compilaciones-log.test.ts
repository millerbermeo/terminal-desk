import { describe, expect, it } from 'vitest'
import { analizarErrores, avanzarFase, buildNubeDeLog, esPasoCompilador, faseDeLinea, finalDeLog, resumenError, sinAnsi, urlArtefactoNube } from '@shared/compilaciones-log'
import { comandoInstalar, esCarpetaApp, gestorPaquetes, nombreApp, sdkExpo, tipoProyecto, versionExpo, versionGradle } from '@shared/compilaciones-proyecto'

// Fragmentos de logs reales de `eas build --local` (eas-cli 16–22) y de Gradle.
const LOG_EAS = `[SETUP_WORKINGDIR] Preparing workingdir /home/dev/.cache/odesk-compilaciones/abc/eas
[START_BUILD] Starting build
  "job": {
[READ_PACKAGE_JSON] Using package.json:
[INSTALL_DEPENDENCIES] Running "pnpm install" in /home/dev/.cache/odesk-compilaciones/abc/eas/build directory
[INSTALL_DEPENDENCIES] Lockfile is up to date, resolution step is skipped
[READ_APP_CONFIG] Using app configuration:
[PREBUILD] - Creating native directory (./android)
[PREBUILD] ✔ Created native directory
[PREPARE_CREDENTIALS] Writing secrets to the project's directory
[RUN_GRADLEW] Running 'gradlew :app:assembleRelease' in /home/dev/.cache/odesk-compilaciones/abc/eas/build/android
[RUN_GRADLEW] > Task :app:mergeReleaseResources
[PREPARE_ARTIFACTS] Application archives:
[PREPARE_ARTIFACTS]   - /home/dev/.cache/odesk-compilaciones/abc/eas/build/android/app/build/outputs/apk/release/app-release.apk (89.5 MB)
[CLEAN_UP_CREDENTIALS] Removing credential files
Build successful`

describe('fases del log', () => {
  it('EAS local: recorre las fases en orden y no retrocede', () => {
    let fase
    const vistas: string[] = []
    for (const l of LOG_EAS.split('\n')) {
      const nueva = avanzarFase(fase, faseDeLinea(l, 'eas-local'), 'eas-local')
      if (nueva !== fase) vistas.push(nueva!)
      fase = nueva
    }
    expect(vistas).toEqual(['preparar', 'dependencias', 'prebuild', 'firmar', 'compilar', 'empaquetar'])
  })
  it('Gradle directo: tareas, firma y empaquetado', () => {
    expect(faseDeLinea('> Task :app:compileReleaseKotlin', 'gradle')).toBe('compilar')
    expect(faseDeLinea('> Task :app:validateSigningRelease', 'gradle')).toBe('firmar')
    expect(faseDeLinea('> Task :app:packageRelease', 'gradle')).toBe('firmar')
    expect(faseDeLinea('> Task :app:assembleRelease', 'gradle')).toBe('empaquetar')
    expect(faseDeLinea('BUILD SUCCESSFUL in 4m 12s', 'gradle')).toBe('empaquetar')
    expect(faseDeLinea('added 1342 packages in 41s', 'gradle')).toBe('dependencias')
    expect(faseDeLinea('✔ Created native directory', 'gradle')).toBe('prebuild')
  })
  it('EAS nube y xcodebuild', () => {
    expect(faseDeLinea('✔ Uploaded to EAS 1s', 'eas-nube')).toBe('subir')
    expect(faseDeLinea('See logs: https://expo.dev/accounts/a/projects/b/builds/0b1e8d6c-1111-4a3b-9c1e-1234567890ab', 'eas-nube')).toBe('nube')
    expect(faseDeLinea('CompileSwift normal arm64 /x.swift', 'xcode')).toBe('compilar')
    expect(faseDeLinea('** ARCHIVE SUCCEEDED **', 'xcode')).toBe('empaquetar')
  })
  it('pasos del compilador para el %: tareas de Gradle (también con el prefijo de EAS) y pasos de xcodebuild', () => {
    expect(esPasoCompilador('> Task :app:compileReleaseKotlin', 'gradle')).toBe(true)
    expect(esPasoCompilador('> Task :react-native-screens:preBuild UP-TO-DATE', 'gradle')).toBe(true)
    expect(esPasoCompilador('\x1b[36m[RUN_GRADLEW]\x1b[39m > Task :app:mergeReleaseResources', 'eas-local')).toBe(true)
    expect(esPasoCompilador('[RUN_GRADLEW] Running \'gradlew :app:assembleRelease\' in /x', 'eas-local')).toBe(false)
    expect(esPasoCompilador('> Configure project :app', 'gradle')).toBe(false)
    expect(esPasoCompilador('BUILD SUCCESSFUL in 4m 12s', 'gradle')).toBe(false)
    expect(esPasoCompilador('CompileC /x/a.o /x/a.m normal arm64', 'xcode')).toBe(true)
    expect(esPasoCompilador('[RUN_FASTLANE] SwiftCompile normal arm64 /x.swift', 'eas-local')).toBe(true)
    expect(esPasoCompilador('CompileC /x/a.o', 'gradle')).toBe(false)
    expect(esPasoCompilador('> Task :app:x', 'eas-nube')).toBe(false)
  })
  it('quita códigos ANSI', () => {
    expect(sinAnsi('\x1b[32m[RUN_GRADLEW]\x1b[0m hola\r')).toBe('[RUN_GRADLEW] hola')
    expect(faseDeLinea('\x1b[36m[RUN_GRADLEW]\x1b[39m > Task :app:x', 'eas-local')).toBe('compilar')
  })
})

describe('analizador de errores (fragmentos reales)', () => {
  const casos: [string, string, string?][] = [
    ['[RUN_GRADLEW] Exception in thread "main" java.lang.OutOfMemoryError: Java heap space', 'memoria-gradle', 'subir-memoria-gradle'],
    ['[RUN_GRADLEW] > java.lang.OutOfMemoryError: Metaspace', 'memoria-metaspace', 'subir-memoria-gradle'],
    ['Execution failed for task \':app:mergeReleaseResources\'.\n> GC overhead limit exceeded', 'memoria-gradle'],
    ['Gradle build daemon disappeared unexpectedly (it may have been killed or may have crashed)', 'memoria-gradle'],
    ['Error: ENOSPC: no space left on device, write', 'disco', 'abrir-almacenamiento'],
    ['cp: error writing \'/tmp/x\': No space left on device', 'disco'],
    ['Error: ENOSPC: System limit for number of file watchers reached, watch \'/app/src\'', 'inotify'],
    ['> Failed to install the following Android SDK packages as some licences have not been accepted.', 'licencias', 'aceptar-licencias'],
    ['Android Gradle plugin requires Java 17 to run. You are currently using Java 11.', 'java-version'],
    ['ERROR: JAVA_HOME is not set and no \'java\' command could be found in your PATH.', 'java-home'],
    ['[CXX1101] NDK at /home/u/Android/Sdk/ndk/27.1.12297006 did not have a source.properties file', 'ndk'],
    ['CMake \'3.22.1\' was not found in SDK, PATH, or by cmake.dir property.', 'cmake'],
    ['Execution failed for task \':app:packageRelease\'.\n> com.android.ide.common.signing.KeytoolException: Failed to read key upload from store "/x.jks": Keystore was tampered with, or password was incorrect', 'keystore'],
    ['An Expo user account is required to proceed.', 'eas-sesion', 'eas-login'],
    ['Error: Input is required, but stdin is not a TTY. Input is required, but \'npx expo\' is in non-interactive mode.', 'interactivo'],
    ['adb: failed to install app.apk: Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE: Package com.appdomi.dev signatures do not match previously installed version; ignoring!]', 'conflicto-firma', 'desinstalar-anterior'],
    ['npm ERR! request to https://registry.npmjs.org/expo failed, reason: getaddrinfo ENOTFOUND registry.npmjs.org', 'red'],
    ['> Could not HEAD \'https://dl.google.com/dl/android/maven2/com/android/tools/build/gradle/8.7.3/gradle-8.7.3.pom\'.', 'red'],
    ['error: Unable to resolve module ./src/Nada from /app/index.js', 'bundle-js'],
    ['/bin/sh: ./gradlew: Permission denied', 'gradlew-permiso']
  ]
  for (const [log, id, arreglo] of casos) {
    it(`reconoce ${id}`, () => {
      const d = analizarErrores(log, 'linux')
      expect(d[0]?.id).toBe(id)
      if (arreglo) expect(d[0]?.arreglo).toBe(arreglo)
      expect(d[0]?.causa.length).toBeGreaterThan(10)
      expect(d[0]?.solucion.length).toBeGreaterThan(10)
    })
  }
  it('comandos por sistema y nunca sudo fuera de lo que la persona copia', () => {
    expect(analizarErrores('Failed to install the following Android SDK packages as some licences have not been accepted', 'win32')[0]?.comando).toContain('sdkmanager.bat')
    expect(analizarErrores('Android Gradle plugin requires Java 17 to run. You are currently using Java 11.', 'darwin')[0]?.comando).toBe('brew install --cask zulu@17')
    expect(analizarErrores('ENOSPC: System limit for number of file watchers reached', 'darwin')[0]?.comando).toBeUndefined()
  })
  it('no confunde un aviso normal con un error y ordena por la última causa', () => {
    expect(analizarErrores('org.gradle.jvmargs=-Xmx2048m -XX:MaxMetaspaceSize=512m\nBUILD SUCCESSFUL', 'linux')).toEqual([])
    const d = analizarErrores('getaddrinfo ENOTFOUND x\n...\njava.lang.OutOfMemoryError: Java heap space', 'linux')
    expect(d.map((x) => x.id)).toEqual(['memoria-gradle', 'red'])
  })
  it('resumen del error y final del log', () => {
    const log = 'a\nb\nFAILURE: Build failed with an exception.\n* What went wrong:\nExecution failed for task \':app:x\'.\n    at foo.bar(Baz.java)\nfin'
    expect(resumenError(log)).toBe("FAILURE: Build failed with an exception.\n* What went wrong:\nExecution failed for task ':app:x'.")
    expect(finalDeLog('1\n2\n3', 2)).toBe('2\n3')
  })
  it('build de EAS nube: id desde la URL y artefacto desde build:view --json', () => {
    const log = '🤖 Android build: https://expo.dev/accounts/appdomi/projects/appdomi/builds/0b1e8d6c-1111-4a3b-9c1e-1234567890ab'
    expect(buildNubeDeLog(log)).toEqual({ id: '0b1e8d6c-1111-4a3b-9c1e-1234567890ab', url: 'https://expo.dev/accounts/appdomi/projects/appdomi/builds/0b1e8d6c-1111-4a3b-9c1e-1234567890ab' })
    expect(urlArtefactoNube({ status: 'FINISHED', artifacts: { buildUrl: 'https://x/app.apk', applicationArchiveUrl: 'https://x/a.apk' } })).toEqual({ url: 'https://x/a.apk', estado: 'FINISHED' })
    expect(urlArtefactoNube([{ status: 'ERRORED', artifacts: {} }])).toEqual({ estado: 'ERRORED' })
  })
})

describe('detección de proyecto', () => {
  it('Expo administrado, con carpetas nativas y RN bare', () => {
    const expo = { dependencies: { expo: '~58.1.0', 'react-native': '0.83.0' } }
    expect(tipoProyecto({ entradas: ['package.json', 'app.json'], packageJson: expo })).toBe('expo-administrado')
    expect(tipoProyecto({ entradas: ['package.json', 'android'], packageJson: expo })).toBe('expo-nativo')
    expect(tipoProyecto({ entradas: ['package.json', 'android'], packageJson: expo, androidIgnorado: true })).toBe('expo-administrado')
    expect(tipoProyecto({ entradas: ['package.json', 'android', 'ios'], packageJson: { dependencies: { 'react-native': '0.76.0' } } })).toBe('rn-bare')
  })
  it('qué carpetas son apps (para monorepos)', () => {
    expect(esCarpetaApp({ entradas: ['eas.json'] })).toBe(true)
    expect(esCarpetaApp({ entradas: ['app.config.ts', 'package.json'], packageJson: { dependencies: { expo: '1' } } })).toBe(true)
    expect(esCarpetaApp({ entradas: ['package.json', 'android'], packageJson: { dependencies: { 'react-native': '1' } } })).toBe(true)
    expect(esCarpetaApp({ entradas: ['package.json'], packageJson: { dependencies: { react: '1' } } })).toBe(false)
    expect(esCarpetaApp({ entradas: ['app.json', 'package.json'], packageJson: {} })).toBe(false)
  })
  it('gestor de paquetes por lockfile', () => {
    expect(gestorPaquetes(['pnpm-lock.yaml'])).toBe('pnpm')
    expect(gestorPaquetes(['yarn.lock'])).toBe('yarn')
    expect(gestorPaquetes(['yarn.lock', '.yarnrc.yml'])).toBe('yarn-berry')
    expect(gestorPaquetes(['yarn.lock'], 'yarn@4.5.0')).toBe('yarn-berry')
    expect(gestorPaquetes(['bun.lockb'])).toBe('bun')
    expect(gestorPaquetes(['bun.lock', 'package-lock.json'])).toBe('bun')
    expect(gestorPaquetes(['package-lock.json'])).toBe('npm')
    expect(gestorPaquetes([], 'pnpm@9.0.0')).toBe('pnpm')
    expect(gestorPaquetes([])).toBe('npm')
    expect(comandoInstalar('npm', true)).toEqual({ bin: 'npm', args: ['ci', '--no-audit', '--no-fund'] })
    expect(comandoInstalar('yarn-berry', true).args).toContain('--immutable')
  })
  it('nombre, SDK y versiones', () => {
    expect(nombreApp('apps/movil', { name: '@org/movil' }, '/p')).toBe('movil')
    expect(nombreApp('apps/movil', {}, '/p')).toBe('movil')
    expect(nombreApp('', undefined, '/home/u/mi-app')).toBe('mi-app')
    expect(sdkExpo({ dependencies: { expo: '~58.1.0' } })).toBe(58)
    expect(versionGradle('defaultConfig {\n versionCode 12\n versionName "2.1.0"\n}')).toEqual({ version: '2.1.0', versionCode: 12 })
    expect(versionExpo({ version: '2.1.0', android: { package: 'com.appdomi.dev', versionCode: 3 }, ios: { buildNumber: '5', bundleIdentifier: 'com.appdomi' }, plugins: [['expo-build-properties', { android: { usesCleartextTraffic: true } }]] })).toEqual({
      version: '2.1.0',
      versionCode: 3,
      buildNumber: '5',
      paquete: 'com.appdomi.dev',
      bundle: 'com.appdomi',
      cleartext: true
    })
  })
})
