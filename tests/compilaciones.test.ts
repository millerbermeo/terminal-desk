import { describe, expect, it } from 'vitest'
import {
  disponibilidadMotor,
  enmascarar,
  estimarDuracion,
  gradleSugerido,
  matrizMotores,
  motivoConfigInvalida,
  motorPreferido,
  perfilEnmascarado,
  progreso,
  rutaArtefacto,
  taparValores,
  type Compilacion,
  type ConfigCompilacion,
  type ContextoMotores
} from '@shared/compilaciones'
import { aBorrarPorRetencion, distribucionDeWrapper, distribucionesViejas, motivoNoBorrable, type ListaBlanca } from '@shared/compilaciones-almacen'

const expo = (so: ContextoMotores['so'], extra: Partial<ContextoMotores> = {}): ContextoMotores => ({ so, tipo: 'expo-administrado', tieneEasJson: true, ...extra })

describe('matriz de motores por sistema', () => {
  it('Android: EAS local en Linux y macOS, no en Windows (con alternativa)', () => {
    expect(disponibilidadMotor('eas-local', 'android', expo('linux')).disponible).toBe(true)
    expect(disponibilidadMotor('eas-local', 'android', expo('darwin')).disponible).toBe(true)
    const win = disponibilidadMotor('eas-local', 'android', expo('win32'))
    expect(win.disponible).toBe(false)
    expect(win.motivo).toMatch(/WSL2/)
    expect(win.alternativa).toBe('gradle')
  })
  it('Android: Gradle directo y EAS nube en los tres sistemas', () => {
    for (const so of ['linux', 'darwin', 'win32'] as const) {
      expect(disponibilidadMotor('gradle', 'android', expo(so)).disponible).toBe(true)
      expect(disponibilidadMotor('eas-nube', 'android', expo(so)).disponible).toBe(true)
    }
  })
  it('iOS local y xcodebuild solo en macOS; EAS nube en todos', () => {
    const linux = disponibilidadMotor('eas-local', 'ios', expo('linux'))
    expect(linux.disponible).toBe(false)
    expect(linux.motivo).toBe('iOS local requiere macOS con Xcode. Usa EAS nube.')
    expect(linux.alternativa).toBe('eas-nube')
    expect(disponibilidadMotor('xcode', 'ios', expo('win32')).disponible).toBe(false)
    expect(disponibilidadMotor('eas-local', 'ios', expo('darwin', { xcode: true })).disponible).toBe(true)
    expect(disponibilidadMotor('xcode', 'ios', expo('darwin', { xcode: true })).disponible).toBe(true)
    expect(disponibilidadMotor('xcode', 'ios', expo('darwin', { xcode: false })).motivo).toMatch(/Xcode/)
    for (const so of ['linux', 'darwin', 'win32'] as const) expect(disponibilidadMotor('eas-nube', 'ios', expo(so)).disponible).toBe(true)
  })
  it('React Native bare (sin Expo): solo Gradle y xcodebuild', () => {
    const bare: ContextoMotores = { so: 'darwin', tipo: 'rn-bare', tieneEasJson: false, xcode: true }
    expect(disponibilidadMotor('eas-local', 'android', bare).disponible).toBe(false)
    expect(disponibilidadMotor('eas-nube', 'android', bare).alternativa).toBe('gradle')
    expect(disponibilidadMotor('gradle', 'android', bare).disponible).toBe(true)
    expect(disponibilidadMotor('xcode', 'ios', bare).disponible).toBe(true)
    expect(disponibilidadMotor('eas-nube', 'ios', bare).disponible).toBe(false)
    expect(disponibilidadMotor('eas-local', 'ios', bare).alternativa).toBe('xcode')
  })
  it('matriz completa y motor preferido', () => {
    const m = matrizMotores(expo('linux'))
    expect(m).toHaveLength(6)
    expect(m.filter((x) => x.disponible).map((x) => `${x.plataforma}:${x.motor}`)).toEqual(['android:eas-local', 'android:gradle', 'android:eas-nube', 'ios:eas-nube'])
    expect(motorPreferido('android', expo('win32'))).toBe('gradle')
    expect(motorPreferido('ios', expo('linux'))).toBe('eas-nube')
  })
  it('valida configuraciones que llegan de fuera', () => {
    const base: ConfigCompilacion = { proyectoId: 'p', app: 'mobile', plataforma: 'android', motor: 'eas-local', entorno: 'local', formato: 'apk' }
    expect(motivoConfigInvalida(base, expo('linux'))).toBeUndefined()
    expect(motivoConfigInvalida({ ...base, formato: 'ios-tienda' }, expo('linux'))).toMatch(/formato/)
    expect(motivoConfigInvalida({ ...base, plataforma: 'ios', formato: 'ios-interna' }, expo('linux'))).toMatch(/macOS/)
    expect(motivoConfigInvalida({ ...base, app: '../otro' }, expo('linux'))).toMatch(/Carpeta/)
    expect(motivoConfigInvalida({ ...base, entorno: '../x' }, expo('linux'))).toMatch(/Entorno/)
    expect(motivoConfigInvalida({ ...base, ip: '1.2.3' }, expo('linux'))).toMatch(/IP/)
    expect(motivoConfigInvalida({ ...base, perfilBase: '__appbuild' }, expo('linux'))).toMatch(/Perfil/)
  })
})

describe('secretos y nombres', () => {
  it('enmascara claves con KEY, SECRET, TOKEN o PASSWORD', () => {
    expect(enmascarar('EXPO_PUBLIC_FIREBASE_API_KEY', 'AIzaSyabc')).toBe('••••••')
    expect(enmascarar('SENTRY_AUTH_TOKEN', 'x123456')).toBe('••••••')
    expect(enmascarar('DB_PASSWORD', 'hunter22')).toBe('••••••')
    expect(enmascarar('EXPO_PUBLIC_API_URL', 'http://x')).toBe('http://x')
    expect(perfilEnmascarado({ env: { A_SECRET: 'zzz', URL: 'u' }, autoIncrement: true })).toEqual({ env: { A_SECRET: '••••••', URL: 'u' }, autoIncrement: true })
  })
  it('tapa valores secretos en el texto de la terminal', () => {
    expect(taparValores('clave=supersecreta123 fin', ['supersecreta123', 'abc'])).toBe('clave=•••••• fin')
    expect(taparValores('abc abc', ['abc'])).toBe('abc abc') // demasiado corto para buscarlo
  })
  it('nombre del artefacto: <app>/<plataforma>/<app>-<entorno>-<version>(<build>)-<fecha>.<ext>', () => {
    const fecha = new Date(2026, 11, 3, 9, 5, 7)
    expect(rutaArtefacto({ app: 'appdomi', plataforma: 'android', entorno: 'local', formato: 'apk', version: { version: '2.1.0', versionCode: 42 }, fecha })).toBe('appdomi/android/appdomi-local-2.1.0(42)-20261203-090507.apk')
    expect(rutaArtefacto({ app: '@org/Mi App', plataforma: 'ios', entorno: 'prod', formato: 'ios-simulador', version: { version: '1.0.0', buildNumber: '7' }, fecha })).toBe('org_Mi_App/ios/org_Mi_App-prod-1.0.0(7)-20261203-090507.tar.gz')
    expect(rutaArtefacto({ app: 'x', plataforma: 'android', entorno: 'qa', formato: 'aab', variante: 'debug', fecha })).toBe('x/android/x-qa-debug-0.0.0-20261203-090507.aab')
  })
  it('memoria de Gradle sugerida según la RAM', () => {
    expect(gradleSugerido(32 * 1024 ** 3, 16)).toEqual({ xmx: '6g', metaspace: '1g', workers: 8, daemon: false })
    expect(gradleSugerido(8 * 1024 ** 3, 4)).toEqual({ xmx: '2g', metaspace: '512m', workers: 2, daemon: false })
  })
})

const comp = (id: string, c: Partial<ConfigCompilacion>, extra: Partial<Compilacion> = {}): Compilacion => ({
  id,
  config: { proyectoId: 'p', app: '', plataforma: 'android', motor: 'eas-local', entorno: 'local', formato: 'apk', ...c },
  proyectoNombre: 'P',
  appNombre: 'a',
  estado: 'exito',
  fases: [],
  creada: 0,
  log: '',
  ...extra
})

describe('tiempo estimado y progreso', () => {
  it('mediana de las parecidas con éxito', () => {
    const h = [comp('1', {}, { duracionMs: 100 }), comp('2', {}, { duracionMs: 300 }), comp('3', {}, { duracionMs: 200 }), comp('4', { formato: 'aab' }, { duracionMs: 9 }), comp('5', {}, { estado: 'error', duracionMs: 1 })]
    expect(estimarDuracion(h, h[0]!.config)).toBe(200)
    expect(estimarDuracion(h, { ...h[0]!.config, motor: 'gradle' })).toBeUndefined()
  })
  it('progreso por fases y por tiempo', () => {
    const c = comp('1', {}, { estado: 'compilando', fase: 'compilar', inicio: 0, estimadoMs: 1000 })
    expect(progreso(c, 100)).toBeCloseTo(4 / 6)
    expect(progreso(c, 950)).toBeCloseTo(5 / 6)
    expect(progreso({ ...c, estado: 'en-cola' }, 0)).toBe(0)
    expect(progreso({ ...c, estado: 'exito' }, 0)).toBe(1)
  })
})

describe('retención de artefactos', () => {
  const art = (tamano: number) => ({ ruta: '/a', nombre: 'a', tamano })
  it('conserva las N más recientes por proyecto/plataforma/entorno y nunca las fijadas', () => {
    const lista = Array.from({ length: 7 }, (_, i) => comp(`c${i}`, {}, { fin: i, artefacto: art(10) }))
    lista[0]!.fijada = true // la más vieja, fijada
    const borrar = aBorrarPorRetencion(lista, { porGrupo: 5, totalBytes: 1e12 })
    expect(borrar.sort()).toEqual(['c1'])
    // otro entorno no cuenta en el mismo grupo
    const otra = [...lista, comp('qa', { entorno: 'qa' }, { fin: 0, artefacto: art(10) })]
    expect(aBorrarPorRetencion(otra, { porGrupo: 5, totalBytes: 1e12 })).not.toContain('qa')
  })
  it('respeta el tope total borrando las más viejas no fijadas', () => {
    const lista = [comp('a', { entorno: 'x' }, { fin: 1, artefacto: art(50) }), comp('b', { entorno: 'y' }, { fin: 2, artefacto: art(50), fijada: true }), comp('c', { entorno: 'z' }, { fin: 3, artefacto: art(50) })]
    expect(aBorrarPorRetencion(lista, { porGrupo: 5, totalBytes: 100 })).toEqual(['a'])
    expect(aBorrarPorRetencion(lista, { porGrupo: 5, totalBytes: 10 }).sort()).toEqual(['a', 'c'])
  })
  it('ignora las que ya no tienen artefacto', () => {
    expect(aBorrarPorRetencion([comp('a', {}, { artefacto: { ...art(5), borrado: true } })], { porGrupo: 0, totalBytes: 0 })).toEqual([])
  })
})

describe('lista blanca de borrado', () => {
  const home = '/home/ana'
  const l: ListaBlanca = {
    permitidas: [`${home}/Compilaciones`, `${home}/.cache/odesk-compilaciones`, `${home}/.gradle/caches`, `${home}/dev/app/android/app/build`],
    protegidas: [`${home}/Android/Sdk`, `${home}/.android/avd`, `${home}/.ssh`, `${home}/dev/app/keystore.jks`],
    intocables: [home, `${home}/dev/app`]
  }
  const posix = { windows: false }
  it('permite borrar dentro de las carpetas permitidas', () => {
    expect(motivoNoBorrable(`${home}/Compilaciones/app/android/x.apk`, l, posix)).toBeUndefined()
    expect(motivoNoBorrable(`${home}/.gradle/caches`, l, posix)).toBeUndefined()
    expect(motivoNoBorrable(`${home}/dev/app/android/app/build/outputs`, l, posix)).toBeUndefined()
  })
  it('nada fuera de la lista blanca se puede borrar', () => {
    for (const r of ['/', '/etc', `${home}`, `${home}/`, `${home}/dev/app`, `${home}/dev/app/src`, `${home}/Documentos`, `${home}/.gradle`, `${home}/.gradle/cachesX`, '/tmp/x', 'relativa/x', '']) {
      expect(motivoNoBorrable(r, l, posix), r).toBeTruthy()
    }
  })
  it('no se escapa con .. ni con barras repetidas', () => {
    expect(motivoNoBorrable(`${home}/Compilaciones/../Documentos`, l, posix)).toBeTruthy()
    expect(motivoNoBorrable(`${home}//Compilaciones/../../..`, l, posix)).toBeTruthy()
    expect(motivoNoBorrable(`${home}/Compilaciones/./a`, l, posix)).toBeUndefined()
  })
  it('las protegidas nunca, ni por dentro ni conteniéndolas', () => {
    const conAndroid: ListaBlanca = { ...l, permitidas: [...l.permitidas, `${home}/.android`] }
    expect(motivoNoBorrable(`${home}/.android/avd/pixel.avd`, conAndroid, posix)).toMatch(/protegida/)
    expect(motivoNoBorrable(`${home}/.android`, conAndroid, posix)).toMatch(/protegida/)
    expect(motivoNoBorrable(`${home}/.android/build-cache`, conAndroid, posix)).toBeUndefined()
  })
  it('una permitida que es la raíz no abre todo el disco', () => {
    expect(motivoNoBorrable('/etc/passwd', { permitidas: ['/'], protegidas: [], intocables: [] }, posix)).toBeTruthy()
  })
  it('Windows: sin distinguir mayúsculas y con barras invertidas', () => {
    const w: ListaBlanca = { permitidas: ['C:\\Users\\Ana\\Compilaciones'], protegidas: [], intocables: ['C:\\Users\\Ana'] }
    expect(motivoNoBorrable('c:\\users\\ana\\compilaciones\\a.apk', w, { windows: true })).toBeUndefined()
    expect(motivoNoBorrable('C:\\Users\\Ana', w, { windows: true })).toBeTruthy()
    expect(motivoNoBorrable('C:\\', w, { windows: true })).toBeTruthy()
    expect(motivoNoBorrable('D:\\Compilaciones\\a', w, { windows: true })).toBeTruthy()
  })
})

describe('distribuciones de Gradle', () => {
  it('conserva las que están en uso', () => {
    expect(distribucionDeWrapper('distributionUrl=https\\://services.gradle.org/distributions/gradle-8.13-bin.zip\n')).toBe('gradle-8.13-bin')
    expect(distribucionesViejas(['gradle-8.13-bin', 'gradle-7.5-all', 'gradle-8.10-bin'], ['gradle-8.13-bin'])).toEqual(['gradle-7.5-all', 'gradle-8.10-bin'])
  })
})
