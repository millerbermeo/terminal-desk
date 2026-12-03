import { describe, expect, it } from 'vitest'
import {
  aplicarIp,
  avisosVariables,
  candidatasIp,
  cumpleRango,
  entornosDe,
  ignoradoPorGit,
  javaRequerida,
  leerEasJson,
  motivoVariablesInvalidas,
  parsearEnv,
  perfilBasePorDefecto,
  perfilTemporal,
  perfilesDe,
  plantillaLocal,
  resolverPerfil,
  resumenVariables,
  serializarEnv,
  textoEasJson,
  urlsDe,
  usaIp,
  versionJava,
  type EasJson
} from '@shared/compilaciones-perfiles'

// eas.json real del proyecto de prueba (chatbot-saas/mobile), resumido, más un perfil con extends.
const EAS: EasJson = {
  cli: { version: '>= 18.7.0', appVersionSource: 'remote' },
  build: {
    development: { developmentClient: true, distribution: 'internal', environment: 'development', env: { APP_VARIANT: 'development', EXPO_PUBLIC_API_URL: 'https://api.ejemplo.com/api' } },
    preview: { distribution: 'internal', environment: 'preview', env: { APP_VARIANT: 'preview', EXPO_PUBLIC_API_URL: 'https://api.ejemplo.com/api', EXPO_PUBLIC_FIREBASE_API_KEY: 'AIzaSyClave' } },
    production: { autoIncrement: true, environment: 'production', env: { APP_VARIANT: 'production', EXPO_PUBLIC_API_URL: 'https://api.ejemplo.com/api' } },
    staging: { extends: 'production', env: { EXPO_PUBLIC_API_URL: 'https://staging.ejemplo.com/api' }, android: { buildType: 'apk' } },
    qa: { extends: 'staging', android: { image: 'latest' }, cache: { key: 'qa' } }
  },
  submit: { production: {} }
}

describe('perfiles de eas.json con extends', () => {
  it('fusiona env, android, ios y cache clave a clave; el hijo pisa al padre', () => {
    const qa = resolverPerfil(EAS.build!, 'qa')
    expect(qa.extends).toBeUndefined()
    expect(qa.autoIncrement).toBe(true)
    expect(qa.environment).toBe('production')
    expect(qa.env).toEqual({ APP_VARIANT: 'production', EXPO_PUBLIC_API_URL: 'https://staging.ejemplo.com/api' })
    expect(qa.android).toEqual({ buildType: 'apk', image: 'latest' })
    expect(qa.cache).toEqual({ key: 'qa' })
  })
  it('lanza con perfil inexistente o ciclo', () => {
    expect(() => resolverPerfil(EAS.build!, 'nada')).toThrow(/no existe.*development, preview/)
    expect(() => resolverPerfil({ a: { extends: 'b' }, b: { extends: 'a' } }, 'a')).toThrow(/Ciclo/)
  })
  it('lee eas.json con error claro', () => {
    expect(() => leerEasJson('{ // comentario\n}')).toThrow(/JSON válido/)
    expect(perfilesDe(leerEasJson(JSON.stringify({ build: { a: {}, __appbuild: {} } })))).toEqual(['a'])
  })
  it('perfil base por defecto: prod → production, local → preview', () => {
    expect(perfilBasePorDefecto(EAS, { id: 'prod' })).toBe('production')
    expect(perfilBasePorDefecto(EAS, { id: 'local' })).toBe('preview')
    expect(perfilBasePorDefecto({ build: { production: {} } }, { id: 'local' })).toBe('production')
    expect(perfilBasePorDefecto(EAS, { id: 'qa', perfilBase: 'staging' })).toBe('staging')
  })
})

describe('perfil temporal __appbuild (compatible con appbuild)', () => {
  it('Android APK local: buildType apk, variables encima y autoIncrement apagado', () => {
    const r = perfilTemporal(EAS, { perfilBase: 'production', plataforma: 'android', formato: 'apk', variables: { EXPO_PUBLIC_API_URL: 'http://192.168.1.5:3000/api' }, local: true })
    const p = r.easJson.build!.__appbuild!
    expect(p.android).toEqual({ buildType: 'apk' })
    expect(p.env!.EXPO_PUBLIC_API_URL).toBe('http://192.168.1.5:3000/api')
    expect(p.env!.APP_VARIANT).toBe('production')
    expect(p.autoIncrement).toBe(false)
    expect(r.autoIncrementoBase).toBe(true)
    // el resto de eas.json queda igual
    expect(r.easJson.build!.production).toEqual(EAS.build!.production)
    expect(r.easJson.submit).toEqual(EAS.submit)
    expect(textoEasJson(r.easJson).endsWith('}\n')).toBe(true)
  })
  it('AAB: app-bundle; producción respeta autoIncrement del perfil salvo que se apague', () => {
    const r = perfilTemporal(EAS, { perfilBase: 'production', plataforma: 'android', formato: 'aab', variables: {}, local: false })
    expect(r.perfil.android).toEqual({ buildType: 'app-bundle' })
    expect(r.perfil.autoIncrement).toBe(true)
    expect(perfilTemporal(EAS, { perfilBase: 'production', plataforma: 'android', formato: 'aab', variables: {}, local: false, autoIncremento: false }).perfil.autoIncrement).toBe(false)
    expect(perfilTemporal(EAS, { perfilBase: 'preview', plataforma: 'android', formato: 'apk', variables: {}, local: true, autoIncremento: true }).perfil.autoIncrement).toBe(true)
  })
  it('avisa si gradleCommand o developmentClient mandan sobre el formato', () => {
    expect(perfilTemporal(EAS, { perfilBase: 'development', plataforma: 'android', formato: 'aab', variables: {}, local: true }).avisos[0]?.id).toBe('gradle-command')
    const conGradle: EasJson = { build: { x: { android: { gradleCommand: ':app:assembleDebug' } } } }
    expect(perfilTemporal(conGradle, { perfilBase: 'x', plataforma: 'android', formato: 'apk', variables: {}, local: true }).avisos[0]?.texto).toMatch(/gradleCommand/)
  })
  it('iOS: simulador, interna y tienda', () => {
    const sim = perfilTemporal(EAS, { perfilBase: 'preview', plataforma: 'ios', formato: 'ios-simulador', variables: {}, local: false }).perfil
    expect(sim.ios).toEqual({ simulator: true })
    expect(sim.distribution).toBe('internal')
    const tienda = perfilTemporal(EAS, { perfilBase: 'production', plataforma: 'ios', formato: 'ios-tienda', variables: {}, local: false }).perfil
    expect(tienda.ios).toEqual({ simulator: false })
    expect(tienda.distribution).toBe('store')
  })
})

describe('.env.appbuild.<entorno> y {{LAN_IP}}', () => {
  const texto = [
    '# Variables para "appbuild ... local".',
    '# {{LAN_IP}} se reemplaza al compilar.',
    'EXPO_PUBLIC_API_URL=http://{{LAN_IP}}:3000/api',
    "export EXPO_PUBLIC_SOCKET_URL='http://{{LAN_IP}}:3000'",
    'CLAVE_SIN_IP="con espacios # y almohadilla"',
    'OTRA=valor   # comentario',
    'mal linea',
    'OTRA=repetida'
  ].join('\n')
  it('parsea comillas, export, comentarios y repetidas (gana la última)', () => {
    const vars = parsearEnv(texto)
    expect(vars).toEqual([
      { clave: 'EXPO_PUBLIC_API_URL', valor: 'http://{{LAN_IP}}:3000/api' },
      { clave: 'EXPO_PUBLIC_SOCKET_URL', valor: 'http://{{LAN_IP}}:3000' },
      { clave: 'CLAVE_SIN_IP', valor: 'con espacios # y almohadilla' },
      { clave: 'OTRA', valor: 'repetida' }
    ])
    expect(usaIp(vars)).toBe(true)
  })
  it('sustituye {{LAN_IP}} y lanza sin IP', () => {
    const vars = parsearEnv(texto)
    expect(aplicarIp(vars, '192.168.1.20').EXPO_PUBLIC_API_URL).toBe('http://192.168.1.20:3000/api')
    expect(() => aplicarIp(vars, undefined)).toThrow(/IP/)
  })
  it('serializa conservando la cabecera de comentarios y entrecomillando lo necesario', () => {
    const vars = [...parsearEnv(texto), { clave: 'NUEVA', valor: 'a b' }]
    const salida = serializarEnv(vars, texto)
    expect(salida.startsWith('# Variables para "appbuild ... local".\n# {{LAN_IP}} se reemplaza al compilar.\nEXPO_PUBLIC_API_URL=http://{{LAN_IP}}:3000/api\n')).toBe(true)
    expect(salida).toContain('NUEVA="a b"')
    expect(parsearEnv(salida)).toEqual(vars)
  })
  it('valida el editor de variables', () => {
    expect(motivoVariablesInvalidas([{ clave: '1A', valor: '' }])).toMatch(/no válido/)
    expect(motivoVariablesInvalidas([{ clave: 'A', valor: '' }, { clave: 'A', valor: '' }])).toMatch(/repetida/)
    expect(motivoVariablesInvalidas([{ clave: 'A', valor: 'x\ny' }])).toMatch(/saltos/)
    expect(motivoVariablesInvalidas([{ clave: 'A_B', valor: 'ok' }])).toBeUndefined()
  })
  it('plantilla local con las URL del perfil base', () => {
    expect(plantillaLocal({ EXPO_PUBLIC_API_URL: 'https://x', OTRA: 'y' })).toContain('EXPO_PUBLIC_API_URL=http://{{LAN_IP}}:3000')
  })
  it('detecta si el archivo está en .gitignore', () => {
    expect(ignoradoPorGit('.env.appbuild.local', '.env\n.env.*\n')).toBe(true)
    expect(ignoradoPorGit('.env.appbuild.local', '.env*.local\n')).toBe(true)
    expect(ignoradoPorGit('.env.appbuild.prod', 'node_modules/\n.env\n')).toBe(false)
    expect(ignoradoPorGit('.env.appbuild.prod', '.env.*\n!.env.appbuild.prod\n')).toBe(false)
  })
})

describe('IP de red local', () => {
  it('ignora docker, VPN y virtuales y prefiere privadas', () => {
    const r = candidatasIp({
      lo: [{ family: 'IPv4', address: '127.0.0.1', internal: true }],
      docker0: [{ family: 'IPv4', address: '172.17.0.1', internal: false }],
      'br-1a2b': [{ family: 'IPv4', address: '172.18.0.1', internal: false }],
      tun0: [{ family: 'IPv4', address: '10.8.0.2', internal: false }],
      proton0: [{ family: 'IPv4', address: '10.2.0.2', internal: false }],
      wlp2s0: [{ family: 'IPv6', address: 'fe80::1', internal: false }, { family: 'IPv4', address: '192.168.1.34', internal: false }],
      enp3s0: [{ family: 4, address: '100.64.1.2', internal: false }]
    })
    expect(r.candidatas.map((c) => c.ip)).toEqual(['192.168.1.34', '100.64.1.2'])
    expect(r.elegida).toBe('192.168.1.34')
    expect(candidatasIp({}).elegida).toBeUndefined()
  })
})

describe('resumen y avisos antes de compilar', () => {
  it('marca el origen de cada variable y enmascara los secretos', () => {
    const r = resumenVariables({ APP_VARIANT: 'preview', EXPO_PUBLIC_FIREBASE_API_KEY: 'AIzaReal' }, { EXPO_PUBLIC_API_URL: 'http://1.2.3.4' })
    expect(r).toEqual([
      { clave: 'APP_VARIANT', valor: 'preview', origen: 'perfil', secreta: false },
      { clave: 'EXPO_PUBLIC_API_URL', valor: 'http://1.2.3.4', origen: 'entorno', secreta: false },
      { clave: 'EXPO_PUBLIC_FIREBASE_API_KEY', valor: '••••••', origen: 'perfil', secreta: true }
    ])
  })
  it('http:// en release de Android sin usesCleartextTraffic', () => {
    const vars = { EXPO_PUBLIC_API_URL: 'http://192.168.1.5:3000/api' }
    expect(avisosVariables({ plataforma: 'android', formato: 'apk', release: true, variables: vars, cleartext: false })[0]?.id).toBe('cleartext')
    expect(avisosVariables({ plataforma: 'android', formato: 'apk', release: true, variables: vars, cleartext: true })).toEqual([])
    expect(avisosVariables({ plataforma: 'android', formato: 'apk', release: false, variables: vars, cleartext: false })).toEqual([])
    expect(avisosVariables({ plataforma: 'android', formato: 'apk', release: true, variables: vars, cleartext: undefined })[0]?.texto).toMatch(/no pude comprobar/)
  })
  it('localhost en una build para dispositivo (no en simulador)', () => {
    const vars = { EXPO_PUBLIC_API_URL: 'http://localhost:3000', B: 'https://127.0.0.1/x' }
    expect(avisosVariables({ plataforma: 'android', formato: 'apk', release: false, variables: vars, cleartext: true }).map((a) => a.id)).toEqual(['localhost'])
    expect(avisosVariables({ plataforma: 'ios', formato: 'ios-simulador', release: true, variables: vars, cleartext: undefined })).toEqual([])
  })
  it('urls a comprobar', () => {
    expect(urlsDe({ A: 'http://x:1/api', B: 'no', C: 'http://x:1/api' })).toEqual(['http://x:1/api'])
  })
  it('entornos de serie más los propios', () => {
    expect(entornosDe([{ id: 'qa', nombre: 'QA', perfilBase: 'staging' }, { id: 'local', nombre: 'x', perfilBase: 'development' }]).map((e) => `${e.id}:${e.perfilBase ?? ''}`)).toEqual(['local:development', 'prod:', 'qa:staging'])
  })
})

describe('versiones', () => {
  it('rango de cli.version', () => {
    expect(cumpleRango('22.0.0', '>= 18.7.0')).toBe(true)
    expect(cumpleRango('16.3.1', '>= 18.7.0')).toBe(false)
    expect(cumpleRango('16.3.1', '^16.0.0')).toBe(true)
    expect(cumpleRango('17.0.0', '^16.0.0')).toBe(false)
    expect(cumpleRango('5.2.9', '~5.2.0')).toBe(true)
    expect(cumpleRango('5.3.0', '~5.2.0')).toBe(false)
    expect(cumpleRango('4.0.0', '>=3 <5')).toBe(true)
    expect(cumpleRango('5.0.0', '>=3 <5 || 7.x')).toBe(false)
    expect(cumpleRango('7.4.1', '>=3 <5 || 7.x')).toBe(true)
    expect(cumpleRango('1.0.0', '')).toBe(true)
    expect(cumpleRango('1.0.0', 'latest')).toBeUndefined()
  })
  it('Java requerida y versión de java -version', () => {
    expect(javaRequerida({ sdkExpo: 58 })).toBe(17)
    expect(javaRequerida({ sdkExpo: 48 })).toBe(11)
    expect(javaRequerida({ reactNative: '0.72.4' })).toBe(11)
    expect(javaRequerida({ reactNative: '^0.81.0' })).toBe(17)
    expect(versionJava('openjdk version "17.0.21.1" 2026-11-17')).toBe(17)
    expect(versionJava('java version "1.8.0_392"')).toBe(8)
  })
})
