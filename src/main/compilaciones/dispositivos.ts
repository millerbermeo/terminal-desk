import { createWriteStream, existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { AjustesCompilaciones, Compilacion, DispositivoInstalable, Plataforma, ResultadoInstalar } from '@shared/compilaciones'
import { analizarDispositivos, ayudaEstado, AYUDA_SIN_DISPOSITIVOS } from '@shared/movil'
import { localizarAdb } from '../movil'
import { lanzar } from '../plataforma'
import { binario } from './entorno'

/** Versión de bundletool verificada en github.com/google/bundletool/releases (jar `bundletool-all-<v>.jar`). */
export const VERSION_BUNDLETOOL = '1.18.3'
export const urlBundletool = (v = VERSION_BUNDLETOOL): string => `https://github.com/google/bundletool/releases/download/${v}/bundletool-all-${v}.jar`

export interface DepsDispositivos {
  entorno(): Promise<NodeJS.ProcessEnv>
  ajustes(): Promise<AjustesCompilaciones>
  compilacion(id: string): Promise<Compilacion | undefined>
}

interface Salida {
  codigo: number | null
  salida: string
}

function correr(bin: string, args: string[], env: NodeJS.ProcessEnv, timeoutMs = 120_000): Promise<Salida> {
  return new Promise((r) => {
    try {
      const h = lanzar(bin, args, { env, stdio: ['ignore', 'pipe', 'pipe'] })
      let salida = ''
      const t = setTimeout(() => h.kill(), timeoutMs)
      h.stdout?.on('data', (d: Buffer) => (salida += d))
      h.stderr?.on('data', (d: Buffer) => (salida += d))
      h.on('error', (e) => (clearTimeout(t), r({ codigo: null, salida: e.message })))
      h.on('close', (codigo) => (clearTimeout(t), r({ codigo, salida })))
    } catch (e) {
      r({ codigo: null, salida: (e as Error).message })
    }
  })
}

/** Paquete del error de adb («Package com.x signatures do not match…»). */
export function paqueteDeError(texto: string): string | undefined {
  return /Package ([a-zA-Z][\w]*(?:\.[\w]+)+)/.exec(texto)?.[1]
}

/** `aapt2 dump packagename` → paquete (la última build-tools instalada). */
async function paqueteDeApk(apk: string, env: NodeJS.ProcessEnv): Promise<string | undefined> {
  const sdk = env.ANDROID_HOME ?? env.ANDROID_SDK_ROOT
  if (!sdk) return undefined
  const versiones = (await readdir(join(sdk, 'build-tools')).catch(() => [] as string[])).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  const v = versiones.at(-1)
  const aapt2 = v ? join(sdk, 'build-tools', v, process.platform === 'win32' ? 'aapt2.exe' : 'aapt2') : undefined
  if (!aapt2 || !existsSync(aapt2)) return undefined
  const r = await correr(aapt2, ['dump', 'packagename', apk], env, 30_000)
  const p = r.salida.trim().split('\n')[0]?.trim()
  return r.codigo === 0 && p && /^[a-zA-Z][\w]*(\.[\w]+)+$/.test(p) ? p : undefined
}

/**
 * Dispositivos e instalación: Android con el adb del SDK (`shared/movil.ts`, el mismo de MovilIA: USB, Wi-Fi y emuladores con sus estados
 * y ayudas); AAB con bundletool (el jar se descarga una vez y se cachea en la carpeta de trabajo); iOS en macOS con `xcrun simctl`
 * (simulador) y `xcrun devicectl` (dispositivo físico). Desinstalar la versión anterior solo si la persona lo confirma.
 */
export class ServicioDispositivos {
  constructor(private readonly d: DepsDispositivos) {}

  private async adb(env: NodeJS.ProcessEnv): Promise<string | undefined> {
    return localizarAdb(env)
  }

  async listar(plataforma?: Plataforma): Promise<{ dispositivos: DispositivoInstalable[]; ayuda?: string }> {
    const env = await this.d.entorno()
    const lista: DispositivoInstalable[] = []
    let ayuda: string | undefined
    if (plataforma !== 'ios') {
      const adb = await this.adb(env)
      if (!adb) ayuda = 'No encuentro adb (Android SDK Platform-Tools). Instálalo con el SDK Manager de Android Studio y define ANDROID_HOME, o indica la ruta del SDK en Ajustes.'
      else {
        const r = await correr(adb, ['devices', '-l'], env, 20_000)
        for (const d of analizarDispositivos(r.salida)) {
          lista.push({
            serie: d.serie,
            nombre: d.modelo ?? d.serie,
            plataforma: 'android',
            conexion: d.emulador ? 'emulador' : d.red ? 'wifi' : 'usb',
            listo: d.estado === 'listo',
            estado: d.crudo,
            ...(d.estado !== 'listo' ? { ayuda: ayudaEstado(d, process.platform) } : {})
          })
        }
        if (!lista.length) ayuda = AYUDA_SIN_DISPOSITIVOS
      }
    }
    if (plataforma !== 'android' && process.platform === 'darwin') {
      const sim = await correr('xcrun', ['simctl', 'list', 'devices', 'available', '--json'], env, 30_000)
      try {
        const json = JSON.parse(sim.salida) as { devices: Record<string, { udid: string; name: string; state: string }[]> }
        for (const [runtime, devs] of Object.entries(json.devices)) {
          if (!/iOS/i.test(runtime)) continue
          for (const x of devs) lista.push({ serie: x.udid, nombre: `${x.name} (${runtime.split('.').pop()?.replace(/-/g, ' ') ?? 'iOS'})`, plataforma: 'ios', conexion: 'simulador', listo: true, estado: x.state === 'Booted' ? 'encendido' : 'apagado' })
        }
      } catch {
        // sin Xcode o sin simuladores
      }
      const tmp = await mkdtemp(join((await this.d.ajustes()).carpetaTrabajo, 'devicectl-')).catch(() => undefined)
      if (tmp) {
        const salida = join(tmp, 'dispositivos.json')
        const r = await correr('xcrun', ['devicectl', 'list', 'devices', '--json-output', salida], env, 30_000)
        if (r.codigo === 0) {
          try {
            const json = JSON.parse(await readFile(salida, 'utf8')) as { result?: { devices?: { identifier: string; deviceProperties?: { name?: string }; connectionProperties?: { tunnelState?: string } }[] } }
            for (const x of json.result?.devices ?? []) lista.push({ serie: x.identifier, nombre: x.deviceProperties?.name ?? x.identifier, plataforma: 'ios', conexion: 'dispositivo', listo: x.connectionProperties?.tunnelState !== 'unavailable', estado: x.connectionProperties?.tunnelState ?? 'conectado' })
          } catch {
            // formato inesperado: se omite
          }
        }
        await rm(tmp, { recursive: true, force: true })
      }
    }
    return { dispositivos: lista, ...(ayuda ? { ayuda } : {}) }
  }

  /** Jar de bundletool: se descarga una vez a `<trabajo>/herramientas/` (fuera de la limpieza de restos). */
  async bundletool(): Promise<string> {
    const dir = join((await this.d.ajustes()).carpetaTrabajo, 'herramientas')
    const jar = join(dir, `bundletool-all-${VERSION_BUNDLETOOL}.jar`)
    if (existsSync(jar)) return jar
    await mkdir(dir, { recursive: true })
    const r = await fetch(urlBundletool(), { signal: AbortSignal.timeout(180_000) })
    if (!r.ok || !r.body) throw new Error(`No se pudo descargar bundletool (HTTP ${r.status}).`)
    const parcial = jar + '.parcial'
    await pipeline(Readable.fromWeb(r.body as never), createWriteStream(parcial))
    await rename(parcial, jar)
    return jar
  }

  async instalar(id: string, serie: string, abrir: boolean, desinstalarAntes: boolean): Promise<ResultadoInstalar> {
    const c = await this.d.compilacion(id)
    if (!c?.artefacto || c.artefacto.borrado || !existsSync(c.artefacto.ruta)) return { ok: false, codigo: 'sin-artefacto', mensaje: 'El artefacto de esa compilación ya no está en disco.' }
    const env = await this.d.entorno()
    if (c.config.plataforma === 'ios') return this.instalarIos(c, serie, abrir, env)
    const adb = await this.adb(env)
    if (!adb) return { ok: false, codigo: 'sin-herramienta', mensaje: 'No encuentro adb (Android SDK Platform-Tools).' }
    const dispositivos = analizarDispositivos((await correr(adb, ['devices', '-l'], env, 20_000)).salida)
    const d = dispositivos.find((x) => x.serie === serie)
    if (!d) return { ok: false, codigo: 'sin-dispositivo', mensaje: 'Ese dispositivo ya no está conectado.' }
    if (d.estado !== 'listo') return { ok: false, codigo: 'sin-dispositivo', mensaje: `${d.modelo ?? serie} no está listo (${d.crudo}). ${ayudaEstado(d, process.platform)}` }
    const apk = c.artefacto.ruta
    let paquete = c.version?.paquete ?? (c.config.formato === 'apk' ? await paqueteDeApk(apk, env) : undefined)
    if (desinstalarAntes && !paquete && c.config.formato === 'apk') {
      // Sin el nombre del paquete: un intento de instalación lo dice en su error de firma.
      paquete = paqueteDeError((await correr(adb, ['-s', serie, 'install', '-r', apk], env, 5 * 60_000)).salida)
    }
    if (desinstalarAntes && !paquete) return { ok: false, mensaje: 'No sé el nombre del paquete para desinstalar la versión anterior.' }
    // Justo antes de instalar: si faltaba Java o bundletool fallaba, el teléfono se quedaba sin la app.
    const desinstalar = async (): Promise<void> => {
      if (desinstalarAntes) await correr(adb, ['-s', serie, 'uninstall', paquete!], env, 60_000)
    }
    let r: Salida
    if (c.config.formato === 'aab') {
      const java = binario('java', env, await this.d.ajustes())
      if (!java) return { ok: false, codigo: 'sin-herramienta', mensaje: 'Para instalar un AAB hace falta Java (bundletool es un .jar).' }
      let jar: string
      try {
        jar = await this.bundletool()
      } catch (err) {
        return { ok: false, codigo: 'sin-herramienta', mensaje: (err as Error).message }
      }
      const tmp = await mkdtemp(join((await this.d.ajustes()).carpetaTrabajo, 'apks-'))
      try {
        const apks = join(tmp, 'app.apks')
        r = await correr(java, ['-jar', jar, 'build-apks', `--bundle=${apk}`, `--output=${apks}`, '--connected-device', `--device-id=${serie}`, `--adb=${adb}`, '--overwrite'], env, 10 * 60_000)
        if (r.codigo === 0) await desinstalar()
        if (r.codigo === 0) r = await correr(java, ['-jar', jar, 'install-apks', `--apks=${apks}`, `--device-id=${serie}`, `--adb=${adb}`], env, 10 * 60_000)
      } finally {
        await rm(tmp, { recursive: true, force: true })
      }
    } else {
      await desinstalar()
      r = await correr(adb, ['-s', serie, 'install', '-r', apk], env, 5 * 60_000)
    }
    if (r.codigo !== 0 || /Failure \[|INSTALL_FAILED/.test(r.salida)) {
      paquete ??= paqueteDeError(r.salida)
      if (/INSTALL_FAILED_UPDATE_INCOMPATIBLE|signatures do not match/i.test(r.salida))
        return { ok: false, codigo: 'conflicto-firma', ...(paquete ? { paquete } : {}), mensaje: `En el teléfono hay una versión de ${paquete ?? 'la app'} firmada con otra llave. Para instalar esta hay que desinstalar la anterior (se borran sus datos).` }
      return { ok: false, mensaje: r.salida.trim().split('\n').slice(-4).join('\n') || 'No se pudo instalar.' }
    }
    if (abrir && paquete) await correr(adb, ['-s', serie, 'shell', 'monkey', '-p', paquete, '-c', 'android.intent.category.LAUNCHER', '1'], env, 30_000)
    return { ok: true, mensaje: `Instalada en ${d.modelo ?? serie}${abrir && paquete ? ' y abierta' : ''}.`, ...(paquete ? { paquete } : {}) }
  }

  /** iOS (macOS): simulador con `simctl install` (la .app sale del .tar.gz) y dispositivo físico con `devicectl`. No probado en hardware real. */
  private async instalarIos(c: Compilacion, udid: string, abrir: boolean, env: NodeJS.ProcessEnv): Promise<ResultadoInstalar> {
    if (process.platform !== 'darwin') return { ok: false, codigo: 'sin-herramienta', mensaje: 'Instalar en iOS necesita macOS con Xcode.' }
    const ruta = c.artefacto!.ruta
    if (c.config.formato === 'ios-simulador') {
      const tmp = await mkdtemp(join((await this.d.ajustes()).carpetaTrabajo, 'sim-'))
      try {
        const x = await correr('tar', ['-xzf', ruta, '-C', tmp], env, 120_000)
        if (x.codigo !== 0) return { ok: false, mensaje: 'No se pudo descomprimir la .app del simulador.' }
        const app = (await readdir(tmp)).find((f) => f.endsWith('.app'))
        if (!app) return { ok: false, mensaje: 'El .tar.gz no trae una .app.' }
        await correr('xcrun', ['simctl', 'boot', udid], env, 120_000) // si ya estaba encendido, falla sin más
        const r = await correr('xcrun', ['simctl', 'install', udid, join(tmp, app)], env, 300_000)
        if (r.codigo !== 0) return { ok: false, mensaje: r.salida.trim().slice(-400) }
        const bundle = (await correr('/usr/libexec/PlistBuddy', ['-c', 'Print CFBundleIdentifier', join(tmp, app, 'Info.plist')], env, 10_000)).salida.trim()
        if (abrir && bundle) await correr('xcrun', ['simctl', 'launch', udid, bundle], env, 60_000)
        await correr('open', ['-a', 'Simulator'], env, 10_000)
        return { ok: true, mensaje: `Instalada en el simulador${abrir && bundle ? ' y abierta' : ''}.`, ...(bundle ? { paquete: bundle } : {}) }
      } finally {
        await rm(tmp, { recursive: true, force: true })
      }
    }
    const r = await correr('xcrun', ['devicectl', 'device', 'install', 'app', '--device', udid, ruta], env, 600_000)
    if (r.codigo !== 0) return { ok: false, mensaje: r.salida.trim().split('\n').slice(-4).join('\n') || 'devicectl no pudo instalarla (¿el dispositivo está registrado en el perfil ad hoc?).' }
    return { ok: true, mensaje: 'Instalada en el dispositivo.' }
  }
}
