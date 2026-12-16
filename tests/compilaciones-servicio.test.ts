import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Compilacion, ConfigCompilacion, EventoCompilaciones } from '@shared/compilaciones'
import { AlmacenCompilaciones } from '../src/main/compilaciones/almacen'
import { Diario } from '../src/main/compilaciones/eas-json'
import { motorEasLocal } from '../src/main/compilaciones/motores/eas-local'
import { ServicioCompilaciones } from '../src/main/compilaciones/servicio'

const LINUX = process.platform === 'linux'
// En disco (no en /tmp: en este equipo es tmpfs y el servicio se niega a compilar en RAM, que es justo lo que se quiere).
mkdirSync(resolve('node_modules', '.cache'), { recursive: true })
const RAIZ = mkdtempSync(join(resolve('node_modules', '.cache'), 'odesk-compilaciones-'))
const PROYECTO = join(RAIZ, 'proyecto')
const APP = join(PROYECTO, 'mobile')
const INFORME = join(RAIZ, 'informe')
const BIN = join(RAIZ, 'bin')
const sha = (ruta: string): string => createHash('sha256').update(readFileSync(ruta)).digest('hex')

const EAS_JSON = `{
  "cli": { "version": ">= 18.7.0", "appVersionSource": "remote" },
  "build": {
    "preview": { "distribution": "internal", "env": { "APP_VARIANT": "preview", "EXPO_PUBLIC_API_URL": "https://api.ejemplo.com/api", "SENTRY_AUTH_TOKEN": "token-secreto-123456" } },
    "production": { "autoIncrement": true, "env": { "APP_VARIANT": "production" } }
  }
}
`

/** `eas` falso: imprime un log como el de `eas build --local`, tarda un poco y deja un APK falso en --output. */
const EAS_FALSO = `#!/usr/bin/env node
const fs = require('fs'), path = require('path'), cp = require('child_process')
const args = process.argv.slice(2)
const salida = args[args.indexOf('--output') + 1]
const modo = process.env.MODO_FALSO || 'ok'
fs.mkdirSync(process.env.INFORME_FALSO, { recursive: true })
fs.writeFileSync(path.join(process.env.INFORME_FALSO, 'eas-' + Date.now() + '-' + process.pid + '.json'), JSON.stringify({ args, cwd: process.cwd(), easJson: fs.readFileSync('eas.json', 'utf8'), env: { TMPDIR: process.env.TMPDIR, TMP: process.env.TMP, W: process.env.EAS_LOCAL_BUILD_WORKINGDIR, G: process.env.GRADLE_OPTS, J: process.env.JAVA_TOOL_OPTIONS, M: process.env.ODESK_COMPILACION, API: process.env.EXPO_PUBLIC_API_URL } }))
const lineas = [
  '[SETUP_WORKINGDIR] Preparing workingdir ' + process.env.EAS_LOCAL_BUILD_WORKINGDIR,
  '[INSTALL_DEPENDENCIES] Running "npm ci" in ' + process.env.EAS_LOCAL_BUILD_WORKINGDIR + '/build directory',
  '[PREBUILD] ✔ Created native directory',
  '[PREPARE_CREDENTIALS] Writing secrets to the project directory (token-secreto-123456)',
  "[RUN_GRADLEW] Running 'gradlew :app:assembleRelease'",
  '[RUN_GRADLEW] > Task :app:mergeReleaseResources'
]
let i = 0
const t = setInterval(() => {
  if (i < lineas.length) return console.log(lineas[i++])
  clearInterval(t)
  if (modo === 'falla') {
    console.log('[RUN_GRADLEW] Exception in thread "main" java.lang.OutOfMemoryError: Java heap space')
    console.log('[RUN_GRADLEW] FAILURE: Build failed with an exception.')
    process.exit(1)
  }
  if (modo === 'lento') {
    // Un «daemon» que se desprende del grupo de procesos (como un daemon de Gradle que quedaría huérfano).
    const d = cp.spawn('setsid', ['sleep', '300'], { stdio: 'ignore' })
    fs.writeFileSync(path.join(process.env.INFORME_FALSO, 'daemon.pid'), String(d.pid))
    setTimeout(() => {}, 120000)
    return
  }
  fs.mkdirSync(path.dirname(salida), { recursive: true })
  fs.writeFileSync(salida, 'APK FALSO '.repeat(1000))
  console.log('[PREPARE_ARTIFACTS] Application archives: ' + salida)
  console.log('Build successful')
}, ${'20'})
`

let servicio: ServicioCompilaciones
let almacen: AlmacenCompilaciones
const eventos: EventoCompilaciones[] = []
const config: ConfigCompilacion = { proyectoId: 'p1', app: 'mobile', plataforma: 'android', motor: 'eas-local', entorno: 'local', formato: 'apk', ip: '192.168.7.7' }

function variables(modo: string): void {
  writeFileSync(join(APP, '.env.appbuild.local'), `# prueba\nEXPO_PUBLIC_API_URL=http://{{LAN_IP}}:3000/api\nMODO_FALSO=${modo}\nINFORME_FALSO=${INFORME}\n`)
}

async function esperarFin(id: string, ms = 30_000): Promise<Compilacion> {
  const fin = Date.now() + ms
  while (Date.now() < fin) {
    const c = (await servicio.historial()).find((x) => x.id === id)
    if (c && ['exito', 'error', 'cancelada'].includes(c.estado) && !(await servicio.estado()).some((x) => x.id === id)) return c
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error('La compilación no terminó a tiempo')
}

const informes = (): { args: string[]; cwd: string; easJson: string; env: Record<string, string> }[] =>
  readdirSync(INFORME)
    .filter((f) => f.startsWith('eas-'))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(INFORME, f), 'utf8')))

const vive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

beforeAll(async () => {
  mkdirSync(APP, { recursive: true })
  mkdirSync(BIN, { recursive: true })
  writeFileSync(join(APP, 'eas.json'), EAS_JSON)
  writeFileSync(join(APP, 'app.json'), JSON.stringify({ expo: { name: 'Prueba', version: '2.1.0' } }))
  writeFileSync(join(APP, 'package.json'), JSON.stringify({ name: 'appprueba', dependencies: { expo: '~58.1.0', 'react-native': '0.83.0' } }))
  writeFileSync(join(APP, 'package-lock.json'), '{}')
  writeFileSync(join(APP, '.gitignore'), '.env*\n')
  writeFileSync(join(BIN, 'eas'), EAS_FALSO)
  chmodSync(join(BIN, 'eas'), 0o755)
  almacen = new AlmacenCompilaciones(join(RAIZ, 'datos'), { carpetaArtefactos: join(RAIZ, 'Compilaciones'), carpetaTrabajo: join(RAIZ, 'cache') })
  await almacen.guardarAjustes({ discoMinimoGb: 1, ramMinimaGb: 1, rutas: { eas: join(BIN, 'eas') } })
  servicio = new ServicioCompilaciones({
    almacen,
    proyecto: async (id) => {
      if (id !== 'p1') throw new Error('El proyecto ya no existe.')
      return { ruta: PROYECTO, nombre: 'Proyecto' }
    },
    proyectos: async () => [{ id: 'p1', nombre: 'Proyecto', ruta: PROYECTO }],
    motores: { 'eas-local': motorEasLocal },
    alEvento: (e) => eventos.push(e),
    alDatos: () => undefined,
    so: 'linux'
  })
}, 30_000)

afterAll(() => rmSync(RAIZ, { recursive: true, force: true }))

describe.skipIf(!LINUX)('servicio de compilaciones con eas falso', () => {
  it('detecta la app (monorepo) y sus opciones', async () => {
    const o = await servicio.opciones('p1')
    expect(o.apps.map((a) => a.ruta)).toEqual(['mobile'])
    expect(o.app?.tipo).toBe('expo-administrado')
    expect(o.app?.gestor).toBe('npm')
    expect(o.app?.perfiles).toEqual(['preview', 'production'])
    expect(o.motores.find((m) => m.plataforma === 'android' && m.motor === 'eas-local')?.disponible).toBe(true)
    expect(o.version?.version).toBe('2.1.0')
  })

  it('Local sin variables: crea la plantilla y no compila', async () => {
    const r = await servicio.iniciar(config, true)
    expect(r.ok).toBe(false)
    expect(existsSync(join(APP, '.env.appbuild.local'))).toBe(true)
    expect(readFileSync(join(APP, '.env.appbuild.local'), 'utf8')).toContain('EXPO_PUBLIC_API_URL=http://{{LAN_IP}}:3000')
  })

  it('resumen: perfil resuelto con variables y secretos enmascarados', async () => {
    variables('ok')
    const r = await servicio.resumen(config)
    expect(r.perfilBase).toBe('preview')
    expect((r.perfil.env as Record<string, string>).EXPO_PUBLIC_API_URL).toBe('http://192.168.7.7:3000/api')
    expect((r.perfil.env as Record<string, string>).SENTRY_AUTH_TOKEN).toBe('••••••')
    expect(r.perfil.autoIncrement).toBe(false)
    expect(r.nombreArtefacto).toMatch(/^appprueba\/android\/appprueba-local-2\.1\.0-\d{8}-\d{6}\.apk$/)
  })

  it('avisa del http:// en release antes de compilar', async () => {
    const r = await servicio.iniciar(config)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.avisos?.map((a) => a.id)).toContain('cleartext')
  })

  it('compila: artefacto guardado, eas.json idéntico, carpeta de trabajo borrada y todo lo temporal en ella', async () => {
    variables('ok')
    const antes = sha(join(APP, 'eas.json'))
    const r = await servicio.iniciar(config, true)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const c = await esperarFin(r.compilacion.id)
    expect(c.estado).toBe('exito')
    expect(c.fases).toEqual(['preparar', 'dependencias', 'prebuild', 'firmar', 'compilar', 'empaquetar'])
    // Pasos del compilador del log (una tarea de Gradle) y hora de la última fase: con ellos se mide el % de la siguiente.
    expect(c.tareas).toBe(1)
    expect(c.inicioFase).toBeGreaterThanOrEqual(c.inicio!)
    expect(c.artefacto?.ruta.startsWith(join(RAIZ, 'Compilaciones', 'appprueba', 'android', 'appprueba-local-2.1.0-'))).toBe(true)
    expect(existsSync(c.artefacto!.ruta)).toBe(true)
    expect(c.artefacto!.tamano).toBe(10_000)
    expect(sha(join(APP, 'eas.json'))).toBe(antes)
    expect(existsSync(join(APP, 'eas.json.appbuild-bak'))).toBe(false)
    expect(readdirSync(join(RAIZ, 'cache')).filter((d) => d !== 'en-curso')).toEqual([])
    const inf = informes().at(-1)!
    expect(inf.args).toEqual(['build', '--platform', 'android', '--profile', '__appbuild', '--local', '--output', expect.stringContaining(join(RAIZ, 'cache', c.id, 'salida'))])
    const durante = JSON.parse(inf.easJson)
    expect(durante.build.__appbuild.android.buildType).toBe('apk')
    expect(durante.build.__appbuild.env.EXPO_PUBLIC_API_URL).toBe('http://192.168.7.7:3000/api')
    expect(durante.build.__appbuild.autoIncrement).toBe(false)
    expect(inf.env.TMPDIR).toBe(join(RAIZ, 'cache', c.id, 'tmp'))
    expect(inf.env.TMP).toBe(inf.env.TMPDIR)
    expect(inf.env.W).toBe(join(RAIZ, 'cache', c.id, 'eas'))
    expect(inf.env.J).toBe(`-Djava.io.tmpdir=${inf.env.TMPDIR} -XX:-UsePerfData`)
    expect(inf.env.G).toContain('"-Dorg.gradle.jvmargs=-Xmx4g -XX:MaxMetaspaceSize=1g')
    expect(inf.env.G).toContain('-Dorg.gradle.daemon=false')
    expect(inf.env.M).toBe(c.id)
    expect(inf.env.API).toBe('http://192.168.7.7:3000/api')
    // el log está en disco y con el secreto tapado
    const log = readFileSync(c.log, 'utf8')
    expect(log).toContain('[RUN_GRADLEW]')
    expect(log).not.toContain('token-secreto-123456')
    expect(log).toContain('eas.json restaurado: idéntico al original')
  }, 40_000)

  it('la siguiente compilación parecida toma de esta los pasos y la duración estimados', async () => {
    const r = await servicio.iniciar(config, true)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.compilacion.tareasEstimadas).toBe(1)
    expect(r.compilacion.estimadoMs).toBeGreaterThan(0)
    await servicio.cancelar(r.compilacion.id)
    expect((await esperarFin(r.compilacion.id)).estado).toBe('cancelada')
  }, 40_000)

  it('si falla: error con causa en lenguaje claro y eas.json restaurado', async () => {
    variables('falla')
    const antes = sha(join(APP, 'eas.json'))
    const r = await servicio.iniciar(config, true)
    if (!r.ok) throw new Error(r.motivo)
    const c = await esperarFin(r.compilacion.id)
    expect(c.estado).toBe('error')
    expect(c.codigoSalida).toBe(1)
    expect(c.error?.diagnosticos[0]?.id).toBe('memoria-gradle')
    expect(c.error?.resumen).toContain('FAILURE')
    expect(sha(join(APP, 'eas.json'))).toBe(antes)
  }, 40_000)

  it('cancelar mata el árbol y el daemon desprendido, restaura y limpia', async () => {
    variables('lento')
    rmSync(join(INFORME, 'daemon.pid'), { force: true })
    const antes = sha(join(APP, 'eas.json'))
    const r = await servicio.iniciar(config, true)
    if (!r.ok) throw new Error(r.motivo)
    const fin = Date.now() + 15_000
    while (!existsSync(join(INFORME, 'daemon.pid')) && Date.now() < fin) await new Promise((x) => setTimeout(x, 100))
    const daemon = Number(readFileSync(join(INFORME, 'daemon.pid'), 'utf8'))
    expect(vive(daemon)).toBe(true)
    await new Promise((x) => setTimeout(x, 3500)) // que el vigilante lo registre
    await servicio.cancelar(r.compilacion.id)
    const c = await esperarFin(r.compilacion.id)
    expect(c.estado).toBe('cancelada')
    expect(vive(daemon)).toBe(false)
    expect(sha(join(APP, 'eas.json'))).toBe(antes)
    expect(existsSync(join(RAIZ, 'cache', c.id))).toBe(false)
  }, 40_000)

  it('cola: una a la vez y nunca dos sobre el mismo eas.json', async () => {
    variables('ok')
    const a = await servicio.iniciar(config, true)
    const b = await servicio.iniciar(config, true)
    if (!a.ok || !b.ok) throw new Error('no arrancaron')
    await new Promise((x) => setTimeout(x, 50))
    const enCola = (await servicio.estado()).find((x) => x.id === b.compilacion.id)
    expect(enCola?.estado).toBe('en-cola')
    expect(enCola?.motivoCola).toMatch(/mismo eas\.json|su turno/)
    const ca = await esperarFin(a.compilacion.id)
    const cb = await esperarFin(b.compilacion.id)
    expect(ca.estado).toBe('exito')
    expect(cb.estado).toBe('exito')
    expect(cb.inicio!).toBeGreaterThanOrEqual(ca.fin!)
  }, 60_000)

  it('cancelar una en cola no la lanza', async () => {
    variables('ok')
    const a = await servicio.iniciar(config, true)
    const b = await servicio.iniciar(config, true)
    if (!a.ok || !b.ok) throw new Error('no arrancaron')
    await servicio.cancelar(b.compilacion.id)
    expect((await esperarFin(b.compilacion.id)).estado).toBe('cancelada')
    expect((await esperarFin(a.compilacion.id)).estado).toBe('exito')
    expect(informes().filter((i) => i.env.M === b.compilacion.id)).toEqual([])
  }, 60_000)

  it('no inicia sin disco o RAM suficientes y explica por qué', async () => {
    await almacen.guardarAjustes({ ramMinimaGb: 512 })
    const r = await servicio.iniciar(config, true)
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.motivo).toMatch(/RAM/)
      expect(r.recursos?.ramMinima).toBe(512 * 1024 ** 3)
    }
    await almacen.guardarAjustes({ ramMinimaGb: 1 })
  })

  it('crash simulado: al arrancar restaura eas.json desde el diario, limpia y marca la compilación', async () => {
    const original = readFileSync(join(APP, 'eas.json'))
    const antes = sha(join(APP, 'eas.json'))
    // Estado que deja un Odesk que murió a mitad: respaldo + eas.json modificado + carpeta de trabajo + diario + historial «compilando».
    writeFileSync(join(APP, 'eas.json.appbuild-bak'), original)
    writeFileSync(join(APP, 'eas.json'), '{"build":{"__appbuild":{}}}\n')
    const id = '11111111-2222-4333-8444-555555555555'
    mkdirSync(join(RAIZ, 'cache', id, 'eas'), { recursive: true })
    await new Diario(join(RAIZ, 'cache', 'en-curso')).guardar({ id, proyectoId: 'p1', inicio: Date.now(), carpetaTrabajo: join(RAIZ, 'cache', id), easJson: { ruta: join(APP, 'eas.json'), respaldo: join(APP, 'eas.json.appbuild-bak'), hash: antes }, procesos: [] })
    await almacen.guardarCompilacion({ id, config, proyectoNombre: 'Proyecto', appNombre: 'appprueba', estado: 'compilando', fases: ['preparar'], creada: Date.now(), log: join(RAIZ, 'x.log') })
    const nuevo = new ServicioCompilaciones({ almacen, proyecto: async () => ({ ruta: PROYECTO, nombre: 'Proyecto' }), proyectos: async () => [{ id: 'p1', nombre: 'Proyecto', ruta: PROYECTO }], motores: {}, alEvento: () => undefined, alDatos: () => undefined })
    const r = await nuevo.arrancar()
    expect(r.restaurados).toContain(join(APP, 'eas.json'))
    expect(r.interrumpidas).toBe(1)
    expect(sha(join(APP, 'eas.json'))).toBe(antes)
    expect(existsSync(join(APP, 'eas.json.appbuild-bak'))).toBe(false)
    expect(existsSync(join(RAIZ, 'cache', id))).toBe(false)
    const c = (await almacen.historial()).find((x) => x.id === id)
    expect(c?.estado).toBe('error')
    expect(c?.error?.resumen).toMatch(/Odesk se cerró/)
  })

  it('respaldo huérfano de appbuild (sin diario): se restaura al empezar la siguiente', async () => {
    variables('ok')
    const antes = sha(join(APP, 'eas.json'))
    writeFileSync(join(APP, 'eas.json.appbuild-bak'), readFileSync(join(APP, 'eas.json')))
    writeFileSync(join(APP, 'eas.json'), '{"build":{"preview":{},"__appbuild":{}}}\n')
    const r = await servicio.iniciar(config, true)
    if (!r.ok) throw new Error(r.motivo)
    const c = await esperarFin(r.compilacion.id)
    expect(c.estado).toBe('exito')
    expect(sha(join(APP, 'eas.json'))).toBe(antes)
    expect(readFileSync(c.log, 'utf8')).toContain('restaurado antes de empezar')
  }, 40_000)

  it('lo que se edite en eas.json mientras compila se conserva: solo se quita el perfil temporal', async () => {
    variables('ok')
    const original = readFileSync(join(APP, 'eas.json'), 'utf8')
    const r = await servicio.iniciar(config, true)
    if (!r.ok) throw new Error(r.motivo)
    while (!readFileSync(join(APP, 'eas.json'), 'utf8').includes('__appbuild')) await new Promise((x) => setTimeout(x, 10))
    const enMarcha = JSON.parse(readFileSync(join(APP, 'eas.json'), 'utf8'))
    writeFileSync(join(APP, 'eas.json'), JSON.stringify({ ...enMarcha, build: { ...enMarcha.build, nuevo: { distribution: 'internal' } } }, null, 2))
    const c = await esperarFin(r.compilacion.id)
    expect(c.estado).toBe('exito')
    const queda = JSON.parse(readFileSync(join(APP, 'eas.json'), 'utf8'))
    expect(Object.keys(queda.build)).toEqual(['preview', 'production', 'nuevo'])
    expect(existsSync(join(APP, 'eas.json.appbuild-bak'))).toBe(false)
    expect(readFileSync(c.log, 'utf8')).toContain('cambió mientras compilaba')
    writeFileSync(join(APP, 'eas.json'), original)
  }, 40_000)

  it('un respaldo viejo no pisa un eas.json que ya está bien (arreglado a mano después)', async () => {
    const original = readFileSync(join(APP, 'eas.json'), 'utf8')
    writeFileSync(join(APP, 'eas.json.appbuild-bak'), '{"build":{"viejo":{}}}')
    const nuevo = new ServicioCompilaciones({ almacen, proyecto: async () => ({ ruta: PROYECTO, nombre: 'Proyecto' }), proyectos: async () => [{ id: 'p1', nombre: 'Proyecto', ruta: PROYECTO }], motores: {}, alEvento: () => undefined, alDatos: () => undefined })
    await nuevo.arrancar()
    expect(readFileSync(join(APP, 'eas.json'), 'utf8')).toBe(original)
    variables('ok')
    const r = await servicio.iniciar(config, true)
    if (!r.ok) throw new Error(r.motivo)
    expect((await esperarFin(r.compilacion.id)).estado).toBe('exito')
    expect(readFileSync(join(APP, 'eas.json'), 'utf8')).toBe(original)
  }, 40_000)

  it.skipIf(!LINUX)('abrir otro Odesk con una compilación en marcha en el primero no se la corta ni toca lo suyo', async () => {
    variables('lento')
    const antes = sha(join(APP, 'eas.json'))
    const diario = new Diario(join(RAIZ, 'cache', 'en-curso'))
    const r = await servicio.iniciar(config, true)
    if (!r.ok) throw new Error(r.motivo)
    const id = r.compilacion.id
    const cola = await servicio.iniciar(config, true)
    if (!cola.ok) throw new Error(cola.motivo)
    while (!existsSync(join(INFORME, 'daemon.pid')) || !(await diario.todas()).some((x) => x.id === id && x.easJson)) await new Promise((x) => setTimeout(x, 50))
    // El dueño de esas compilaciones es otro proceso que sigue vivo (aquí, el que lanzó estos tests).
    const { identidad } = await import('../src/main/compilaciones/procesos')
    const dueno = (await identidad(process.ppid))!
    for (const en of await diario.todas()) await diario.guardar({ ...en, dueno })
    const otro = new ServicioCompilaciones({ almacen, proyecto: async () => ({ ruta: PROYECTO, nombre: 'Proyecto' }), proyectos: async () => [{ id: 'p1', nombre: 'Proyecto', ruta: PROYECTO }], motores: { 'eas-local': motorEasLocal }, alEvento: () => undefined, alDatos: () => undefined, so: 'linux' })
    const a = await otro.arrancar()
    expect(a).toEqual({ restaurados: [], interrumpidas: 0 })
    expect(existsSync(join(RAIZ, 'cache', id))).toBe(true)
    expect(readFileSync(join(APP, 'eas.json'), 'utf8')).toContain('__appbuild')
    expect((await servicio.estado()).find((x) => x.id === id)?.estado).toBe('compilando')
    expect(await otro.idsEnMarcha()).toContain(id) // sus cachés y su carpeta tampoco se limpian
    // y el segundo no compila encima la misma app
    const rr = await otro.iniciar(config, true)
    if (!rr.ok) throw new Error(rr.motivo)
    while ((await otro.estado()).length) await new Promise((x) => setTimeout(x, 50))
    expect((await otro.historial()).find((x) => x.id === rr.compilacion.id)?.error?.resumen).toMatch(/Otro Odesk abierto está compilando/)
    await servicio.cancelar(cola.compilacion.id)
    await servicio.cancelar(id)
    await esperarFin(id)
    expect(sha(join(APP, 'eas.json'))).toBe(antes)
    expect(await diario.todas()).toEqual([])
    variables('ok')
  }, 60_000)

  it('fijar una compilación en marcha sigue fijada al terminar', async () => {
    variables('ok')
    const r = await servicio.iniciar(config, true)
    if (!r.ok) throw new Error(r.motivo)
    await servicio.fijar(r.compilacion.id, true)
    expect((await esperarFin(r.compilacion.id)).fijada).toBe(true)
  }, 40_000)

  it('un archivo de datos dañado no se pisa: se aparta y se empieza de cero', async () => {
    const dir = join(RAIZ, 'datos-danados')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'keystores.json'), '[{"id":"k1","nombre":"Mi llave", ')
    const a = new AlmacenCompilaciones(dir, { carpetaArtefactos: join(RAIZ, 'x'), carpetaTrabajo: join(RAIZ, 'y') })
    await a.guardarKeystore({ nombre: 'Nueva', ruta: '/x.jks', alias: 'a' })
    const aparte = readdirSync(dir).find((f) => f.startsWith('keystores.json.danado-'))!
    expect(readFileSync(join(dir, aparte), 'utf8')).toContain('Mi llave')
    // dos Odesk abiertos comparten el historial: uno no borra lo que guardó el otro
    const b = new AlmacenCompilaciones(dir, { carpetaArtefactos: join(RAIZ, 'x'), carpetaTrabajo: join(RAIZ, 'y') })
    const c = (id: string): Compilacion => ({ id, config, proyectoNombre: 'P', appNombre: 'a', estado: 'exito', fases: [], creada: Number(id), log: 'x' })
    await a.guardarCompilacion(c('1'))
    expect((await b.historial()).length).toBe(1)
    await a.guardarCompilacion(c('2'))
    await b.guardarCompilacion(c('3'))
    expect((await a.historial()).map((x) => x.id)).toEqual(['3', '2', '1'])
  })

  it('emite eventos de estado y deja el historial con versión y duración', async () => {
    expect(eventos.some((e) => e.tipo === 'compilacion' && e.compilacion.estado === 'compilando')).toBe(true)
    const h = await servicio.historial('p1')
    const ok = h.find((c) => c.estado === 'exito')!
    expect(ok.version?.version).toBe('2.1.0')
    expect(ok.duracionMs).toBeGreaterThan(0)
    expect(ok.perfil).toBe('preview')
  })
})

describe('secretos en la terminal y el log', () => {
  it.skipIf(!LINUX)('un secreto que llega partido en dos trozos también se tapa', async () => {
    const { TerminalCompilacion } = await import('../src/main/compilaciones/terminal')
    const ruta = join(RAIZ, 'partido.log')
    const vistos: string[] = []
    const t = new TerminalCompilacion(ruta, { onDatos: (d) => vistos.push(d) })
    await t.abrir(['claveDelKeystore99'])
    await t.correr({ titulo: 'x', bin: '/bin/sh', args: ['-c', "printf 'a claveDel'; sleep 0.02; printf 'Keystore99 b clave'; sleep 0.3; printf 'ro c'"], cwd: RAIZ, env: { PATH: process.env.PATH } })
    await t.cerrar()
    expect(vistos.join('')).toMatch(/a \S{1,20} b clavero c/)
    for (const x of [vistos.join(''), readFileSync(ruta, 'utf8')]) expect(x).not.toContain('claveDelKeystore99')
  })

  it('tapa los valores conocidos y las credenciales con forma conocida (como las trazas)', async () => {
    const { TerminalCompilacion } = await import('../src/main/compilaciones/terminal')
    const ruta = join(RAIZ, 'secretos.log')
    const vistos: string[] = []
    const t = new TerminalCompilacion(ruta, { onDatos: (d) => vistos.push(d) })
    await t.abrir(['claveDelKeystore99'])
    t.linea('firma con claveDelKeystore99 y token ghp_abcdefghijklmnopqrstuvwxyz0123456789AB en https://ana:supersecreta@git.empresa.com/x')
    await t.cerrar()
    const log = readFileSync(ruta, 'utf8')
    for (const texto of [log, vistos.join('')]) {
      expect(texto).not.toContain('claveDelKeystore99')
      expect(texto).not.toContain('ghp_abcdefghijklmnopqrstuvwxyz0123456789AB')
      expect(texto).not.toContain('supersecreta')
    }
  })
})
