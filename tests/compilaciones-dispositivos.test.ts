import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AJUSTES_POR_DEFECTO, type AjustesCompilaciones, type Compilacion } from '@shared/compilaciones'
import { paqueteDeError, ServicioDispositivos, urlBundletool, VERSION_BUNDLETOOL } from '../src/main/compilaciones/dispositivos'
import { diagnosticar, instruccion } from '../src/main/compilaciones/diagnostico'

const POSIX = process.platform !== 'win32'
const RAIZ = mkdtempSync(join(tmpdir(), 'odesk-dispositivos-'))
const SDK = join(RAIZ, 'sdk')
const BIN = join(RAIZ, 'bin')
const LOG = join(RAIZ, 'adb.log')
const CONFLICTO = join(RAIZ, 'conflicto')
const ajustes: AjustesCompilaciones = { ...AJUSTES_POR_DEFECTO, carpetaArtefactos: join(RAIZ, 'art'), carpetaTrabajo: join(RAIZ, 'trabajo') }
const script = (ruta: string, texto: string): void => {
  mkdirSync(join(ruta, '..'), { recursive: true })
  writeFileSync(ruta, texto)
  chmodSync(ruta, 0o755)
}
const apk = join(RAIZ, 'art', 'app.apk')
const aab = join(RAIZ, 'art', 'app.aab')
const comp = (id: string, formato: 'apk' | 'aab', ruta: string): Compilacion => ({
  id,
  config: { proyectoId: 'p', app: '', plataforma: 'android', motor: 'eas-local', entorno: 'local', formato },
  proyectoNombre: 'P',
  appNombre: 'tienda',
  estado: 'exito',
  fases: [],
  creada: 1,
  log: '',
  version: { version: '1.0.0', paquete: 'com.tienda.movil' },
  artefacto: { ruta, nombre: 'a', tamano: 10 }
})
const compilaciones: Record<string, Compilacion> = { a: comp('a', 'apk', apk), b: comp('b', 'aab', aab) }

let s: ServicioDispositivos
const env = (): NodeJS.ProcessEnv => ({ PATH: `${join(SDK, "platform-tools")}:${BIN}:${process.env.PATH}`, ANDROID_HOME: SDK, HOME: RAIZ })

beforeAll(() => {
  mkdirSync(join(RAIZ, 'art'), { recursive: true })
  writeFileSync(apk, 'APK')
  writeFileSync(aab, 'AAB')
  script(
    join(SDK, 'platform-tools', 'adb'),
    `#!/bin/sh
echo "$@" >> ${JSON.stringify(LOG)}
case "$*" in
  *devices*) printf 'List of devices attached\\nR58M123ABC device usb:1-1 model:SM_A525M transport_id:1\\nemulator-5554 device model:Pixel_8 transport_id:2\\nZY22XYZ unauthorized usb:1-2 transport_id:3\\n192.168.1.40:5555 offline transport_id:4\\n' ;;
  *" install "*) if [ -f ${JSON.stringify(CONFLICTO)} ]; then echo 'adb: failed to install app.apk: Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE: Package com.tienda.movil signatures do not match previously installed version; ignoring!]'; exit 1; fi; echo Success ;;
  *uninstall*) rm -f ${JSON.stringify(CONFLICTO)}; echo Success ;;
  *) echo ok ;;
esac
`
  )
  // java falso que hace de bundletool
  script(join(BIN, 'java'), `#!/bin/sh\necho "java $@" >> ${JSON.stringify(LOG)}\ncase "$*" in *build-apks*) for a in "$@"; do case "$a" in --output=*) : > "\${a#--output=}" ;; esac; done ;; esac\nexit 0\n`)
  mkdirSync(join(ajustes.carpetaTrabajo, 'herramientas'), { recursive: true })
  writeFileSync(join(ajustes.carpetaTrabajo, 'herramientas', `bundletool-all-${VERSION_BUNDLETOOL}.jar`), 'jar')
  s = new ServicioDispositivos({ entorno: async () => env(), ajustes: async () => ajustes, compilacion: async (id) => compilaciones[id] })
})
afterAll(() => rmSync(RAIZ, { recursive: true, force: true }))

describe.skipIf(!POSIX)('dispositivos e instalación', () => {
  it('lista USB, emulador, Wi-Fi y sin autorizar con su ayuda', async () => {
    const r = await s.listar('android')
    const por = Object.fromEntries(r.dispositivos.map((d) => [d.serie, d]))
    expect(por['R58M123ABC']).toMatchObject({ nombre: 'SM A525M', conexion: 'usb', listo: true })
    expect(por['emulator-5554']).toMatchObject({ conexion: 'emulador', listo: true })
    expect(por['192.168.1.40:5555']).toMatchObject({ conexion: 'wifi', listo: false })
    expect(por['ZY22XYZ']!.listo).toBe(false)
    expect(por['ZY22XYZ']!.ayuda).toMatch(/depuración USB/)
  })
  it('instala el APK y abre la app', async () => {
    const r = await s.instalar('a', 'R58M123ABC', true, false)
    expect(r).toMatchObject({ ok: true, paquete: 'com.tienda.movil' })
    const log = readFileSync(LOG, 'utf8')
    expect(log).toContain(`-s R58M123ABC install -r ${apk}`)
    expect(log).toContain('-s R58M123ABC shell monkey -p com.tienda.movil -c android.intent.category.LAUNCHER 1')
  })
  it('conflicto de firma: no desinstala solo; con confirmación desinstala e instala', async () => {
    writeFileSync(CONFLICTO, '')
    const r = await s.instalar('a', 'R58M123ABC', false, false)
    expect(r).toMatchObject({ ok: false, codigo: 'conflicto-firma', paquete: 'com.tienda.movil' })
    expect(existsSync(CONFLICTO)).toBe(true)
    const r2 = await s.instalar('a', 'R58M123ABC', false, true)
    expect(r2.ok).toBe(true)
    expect(readFileSync(LOG, 'utf8')).toContain('-s R58M123ABC uninstall com.tienda.movil')
  })
  it('un dispositivo sin autorizar no se usa y explica por qué', async () => {
    const r = await s.instalar('a', 'ZY22XYZ', false, false)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.mensaje).toMatch(/no está listo/)
  })
  it('AAB con bundletool: build-apks para el dispositivo conectado e install-apks', async () => {
    const r = await s.instalar('b', 'emulator-5554', false, false)
    expect(r.ok).toBe(true)
    const log = readFileSync(LOG, 'utf8')
    expect(log).toMatch(new RegExp(`java -jar .*bundletool-all-${VERSION_BUNDLETOOL.replace(/\./g, '\\.')}\\.jar build-apks --bundle=${aab.replace(/[.]/g, '\\.')} --output=.*app\\.apks --connected-device --device-id=emulator-5554 --adb=.*adb --overwrite`))
    expect(log).toMatch(/java -jar .* install-apks --apks=.*app\.apks --device-id=emulator-5554/)
  })
  it('paquete desde el error y URL verificada de bundletool', () => {
    expect(paqueteDeError('Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE: Package com.appdomi.dev signatures do not match')).toBe('com.appdomi.dev')
    expect(urlBundletool('1.18.3')).toBe('https://github.com/google/bundletool/releases/download/1.18.3/bundletool-all-1.18.3.jar')
  })
})

describe.skipIf(!POSIX)('diagnóstico', () => {
  it('instrucciones exactas por sistema (sudo solo para copiar, nunca se ejecuta)', () => {
    expect(instruccion('java', 'linux', '17').comando).toBe('sudo apt install openjdk-17-jdk')
    expect(instruccion('java', 'darwin', '17').comando).toBe('brew install --cask zulu@17')
    expect(instruccion('java', 'win32', '17').comando).toBe('winget install Microsoft.OpenJDK.17')
    expect(instruccion('licencias', 'win32').comando).toContain('sdkmanager.bat')
    expect(instruccion('eas-login', 'linux').comando).toBe('eas login')
  })
  it('revisa SDK, licencias, adb, Java y recursos con su solución', async () => {
    mkdirSync(join(SDK, 'build-tools', '35.0.0'), { recursive: true })
    const lista = await diagnosticar({ entorno: async () => ({ ...env(), JAVA_HOME: '' }), ajustes: async () => ajustes, so: 'linux' })
    const por = Object.fromEntries(lista.map((c) => [c.id, c]))
    expect(por['android-sdk']!.estado).toBe('ok')
    expect(por['build-tools']!.detalle).toContain('35.0.0')
    expect(por['licencias']!.estado).toBe('error')
    expect(por['licencias']!.comando).toContain('sdkmanager')
    expect(por['adb']!.estado).toBe('ok')
    expect(por['java']).toBeDefined()
    expect(por['ram']!.detalle).toMatch(/disponibles/)
    expect(por['disco-trabajo']).toBeDefined()
    expect(lista.map((c) => c.grupo).indexOf('recursos')).toBeGreaterThan(lista.map((c) => c.grupo).indexOf('android'))
  }, 60_000)
})
