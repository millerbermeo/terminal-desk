import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { appendFile, lstat, mkdir, readdir, readFile, realpath, rm, stat, writeFile, copyFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { tamanoTexto, type AjustesCompilaciones, type CategoriaAlmacen, type Compilacion, type ElementoLimpieza, type EstadoGradleBloque, type IdCategoria, type ResultadoLimpieza } from '@shared/compilaciones'
import { distribucionDeWrapper, distribucionesViejas, motivoNoBorrable, type ListaBlanca } from '@shared/compilaciones-almacen'
import { lanzar } from '../plataforma'

const WINDOWS = process.platform === 'win32'
const MAC = process.platform === 'darwin'
const DIA = 24 * 3600 * 1000

export interface DepsAlmacenamiento {
  ajustes(): Promise<AjustesCompilaciones>
  historial(): Promise<Compilacion[]>
  /** Carpetas de las apps conocidas (de los proyectos de Odesk): para .expo, node_modules/.cache y android/app/build. */
  apps(): Promise<{ proyecto: string; app: string }[]>
  /** Keystores guardados (nunca se borran). */
  keystores(): Promise<string[]>
  /** Ids de las compilaciones en marcha: mientras haya alguna no se tocan cachés de Gradle ni Metro, y nunca su carpeta de trabajo. */
  activas(): string[] | Promise<string[]>
  borrarArtefactos(ids: string[], modo: 'papelera' | 'borrar'): Promise<ResultadoLimpieza>
  papelera?(ruta: string): Promise<void>
  /** Entorno del usuario (para `pnpm store path`, `yarn cache dir`…). */
  entorno(): Promise<NodeJS.ProcessEnv>
  /** `~/.odesk-agent/compilaciones`: aquí queda el registro de lo borrado. */
  dirDatos: string
  casa?: string
}

const MARCA_INICIO = '# >>> odesk-compilaciones'
const MARCA_FIN = '# <<< odesk-compilaciones'

/** Tamaño de una carpeta en bytes (`du -sk`, rápido incluso con gigas; en Windows, recorriendo). */
export function tamano(ruta: string): Promise<number> {
  if (!existsSync(ruta)) return Promise.resolve(0)
  if (WINDOWS) return tamanoRecorriendo(ruta)
  return new Promise((r) =>
    execFile('du', ['-sk', ruta], { timeout: 120_000, maxBuffer: 1024 * 1024 }, (err, out) => {
      const kb = Number(String(out).split(/\s/)[0])
      if (!err || Number.isFinite(kb)) r(Number.isFinite(kb) ? kb * 1024 : 0)
      else void tamanoRecorriendo(ruta).then(r)
    })
  )
}

async function tamanoRecorriendo(ruta: string, limite = 300_000): Promise<number> {
  let total = 0
  let vistos = 0
  const pila = [ruta]
  while (pila.length && vistos < limite) {
    const actual = pila.pop()!
    const s = await lstat(actual).catch(() => undefined)
    vistos++
    if (!s) continue
    if (s.isSymbolicLink()) continue
    if (s.isDirectory()) for (const h of await readdir(actual).catch(() => [] as string[])) pila.push(join(actual, h))
    else total += s.size
  }
  return total
}

const ejecutar = (bin: string, args: string[], env: NodeJS.ProcessEnv, timeoutMs = 60_000): Promise<{ codigo: number | null; salida: string }> =>
  new Promise((r) => {
    try {
      const h = lanzar(bin, args, { env, stdio: ['ignore', 'pipe', 'pipe'] })
      let salida = ''
      const t = setTimeout(() => h.kill(), timeoutMs)
      h.stdout?.on('data', (d: Buffer) => (salida += d))
      h.stderr?.on('data', (d: Buffer) => (salida += d))
      h.on('error', () => (clearTimeout(t), r({ codigo: null, salida })))
      h.on('close', (codigo) => (clearTimeout(t), r({ codigo, salida })))
    } catch {
      r({ codigo: null, salida: '' })
    }
  })

/**
 * Pestaña Almacenamiento: tamaño por categoría (artefactos, logs, trabajo, cachés de Gradle, JS, Android y Xcode), vista previa de lo que
 * se borrará y limpieza dentro de una lista blanca (con los symlinks resueltos: nunca se sigue uno que salga de la ruta permitida).
 * Nunca toca emuladores (AVD), el SDK, keystores, credenciales ni código fuente. Lo borrado queda anotado en `borrados.log`.
 */
export class ServicioAlmacenamiento {
  private cache: { t: number; categorias: CategoriaAlmacen[] } | undefined
  private readonly casa: string

  constructor(private readonly d: DepsAlmacenamiento) {
    this.casa = d.casa ?? homedir()
  }

  private gradleHome(env: NodeJS.ProcessEnv): string {
    return env.GRADLE_USER_HOME && existsSync(env.GRADLE_USER_HOME) ? env.GRADLE_USER_HOME : join(this.casa, '.gradle')
  }

  private async rutasYarn(env: NodeJS.ProcessEnv): Promise<string[]> {
    const candidatas = WINDOWS
      ? [join(env.LOCALAPPDATA ?? join(this.casa, 'AppData', 'Local'), 'Yarn', 'Cache')]
      : MAC
        ? [join(this.casa, 'Library', 'Caches', 'Yarn')]
        : [join(env.XDG_CACHE_HOME ?? join(this.casa, '.cache'), 'yarn')]
    candidatas.push(join(this.casa, '.yarn', 'berry', 'cache'))
    return candidatas.filter((c) => existsSync(c))
  }

  private async rutaPnpm(env: NodeJS.ProcessEnv): Promise<string | undefined> {
    const r = await ejecutar('pnpm', ['store', 'path'], env, 20_000)
    const ruta = r.codigo === 0 ? r.salida.trim().split('\n').pop()?.trim() : undefined
    return ruta && existsSync(ruta) ? ruta : undefined
  }

  /** Metro y haste-map dejan cachés en la carpeta temporal del sistema (en Linux suele ser tmpfs: ocupan RAM). */
  private async metro(): Promise<string[]> {
    const t = tmpdir()
    return (await readdir(t).catch(() => [] as string[])).filter((n) => /^(metro-cache|metro-file-map-|haste-map-|metro-bundler-cache)/.test(n)).map((n) => join(t, n))
  }

  private async appsConocidas(): Promise<string[]> {
    const apps = await this.d.apps().catch(() => [])
    return [...new Set(apps.map((a) => resolve(a.proyecto, a.app)))]
  }

  /** Rutas concretas de cada categoría. */
  private async rutasDe(cat: IdCategoria, a: AjustesCompilaciones, env: NodeJS.ProcessEnv): Promise<ElementoLimpieza[]> {
    const el = (ruta: string, descripcion: string): ElementoLimpieza => ({ categoria: cat, ruta, bytes: 0, descripcion })
    const g = this.gradleHome(env)
    switch (cat) {
      case 'artefactos':
        return (await this.d.historial()).filter((c) => c.artefacto && !c.artefacto.borrado && !c.fijada && existsSync(c.artefacto.ruta)).map((c) => ({ categoria: cat, ruta: c.artefacto!.ruta, bytes: c.artefacto!.tamano, descripcion: `${c.appNombre} · ${c.config.plataforma} · ${c.config.entorno}` }))
      case 'logs': {
        const dir = join(a.carpetaArtefactos, '.registros')
        const vigentes = new Set((await this.d.historial()).map((c) => basename(c.log)))
        const salida: ElementoLimpieza[] = []
        for (const f of await readdir(dir).catch(() => [] as string[])) {
          const s = await stat(join(dir, f)).catch(() => undefined)
          if (s && (Date.now() - s.mtimeMs > 14 * DIA || !vigentes.has(f))) salida.push(el(join(dir, f), vigentes.has(f) ? 'Log de más de 14 días' : 'Log de una compilación que ya no está en el historial'))
        }
        return salida
      }
      case 'trabajo': {
        const salida: ElementoLimpieza[] = []
        const activas = await this.d.activas()
        for (const f of await readdir(a.carpetaTrabajo).catch(() => [] as string[])) {
          if (f === 'en-curso' || f === 'herramientas' || activas.includes(f)) continue
          salida.push(el(join(a.carpetaTrabajo, f), 'Resto de una compilación interrumpida'))
        }
        // Restos de compilaciones locales antiguas (appbuild / eas --local con su directorio por defecto).
        for (const f of ['eas-tmp', 'eas-build']) if (existsSync(join(this.casa, f))) salida.push(el(join(this.casa, f), 'Restos de compilaciones locales antiguas'))
        return salida
      }
      case 'gradle-caches':
        return existsSync(join(g, 'caches')) ? [el(join(g, 'caches'), 'Dependencias y transformaciones descargadas por Gradle (se vuelven a bajar)')] : []
      case 'gradle-daemon':
        return existsSync(join(g, 'daemon')) ? [el(join(g, 'daemon'), 'Registros y logs de los daemons de Gradle')] : []
      case 'gradle-wrapper': {
        const dists = join(g, 'wrapper', 'dists')
        const instaladas = await readdir(dists).catch(() => [] as string[])
        const enUso: string[] = []
        for (const app of await this.appsConocidas()) {
          const d = distribucionDeWrapper(await readFile(join(app, 'android', 'gradle', 'wrapper', 'gradle-wrapper.properties'), 'utf8').catch(() => ''))
          if (d) enUso.push(d)
        }
        // Sin ninguna app con android/ a la vista, se conserva la más reciente (la que probablemente usa EAS local).
        if (!enUso.length && instaladas.length) enUso.push([...instaladas].sort((x, y) => x.localeCompare(y, undefined, { numeric: true })).at(-1)!)
        return distribucionesViejas(instaladas, enUso).map((d) => el(join(dists, d), `Distribución de Gradle sin uso (en uso: ${enUso.join(', ')})`))
      }
      case 'npm':
        return ['_cacache', '_logs'].map((d) => join(this.casa, '.npm', d)).filter((d) => existsSync(d)).map((d) => el(d, 'Caché de paquetes de npm'))
      case 'yarn':
        return (await this.rutasYarn(env)).map((d) => el(d, 'Caché de paquetes de Yarn'))
      case 'pnpm': {
        const ruta = await this.rutaPnpm(env)
        return ruta ? [el(ruta, 'pnpm store prune: quita del almacén los paquetes que ningún proyecto usa')] : []
      }
      case 'bun':
        return existsSync(join(this.casa, '.bun', 'install', 'cache')) ? [el(join(this.casa, '.bun', 'install', 'cache'), 'Caché de paquetes de Bun')] : []
      case 'metro':
        return (await this.metro()).map((d) => el(d, 'Caché de Metro (bundler de React Native)'))
      case 'proyectos-js': {
        const salida: ElementoLimpieza[] = []
        for (const app of await this.appsConocidas()) for (const sub of ['.expo', join('node_modules', '.cache')]) if (existsSync(join(app, sub))) salida.push(el(join(app, sub), `Caché de ${basename(app)}`))
        return salida
      }
      case 'android-build-cache':
        return existsSync(join(this.casa, '.android', 'build-cache')) ? [el(join(this.casa, '.android', 'build-cache'), 'Caché de compilación de Android')] : []
      case 'proyectos-android': {
        const salida: ElementoLimpieza[] = []
        for (const app of await this.appsConocidas()) for (const sub of [join('android', 'app', 'build'), join('android', '.gradle'), join('android', 'build')]) if (existsSync(join(app, sub))) salida.push(el(join(app, sub), `Salida de Gradle de ${basename(app)} (la carpeta android/ no se toca)`))
        return salida
      }
      case 'xcode-derived':
        return MAC && existsSync(join(this.casa, 'Library', 'Developer', 'Xcode', 'DerivedData')) ? [el(join(this.casa, 'Library', 'Developer', 'Xcode', 'DerivedData'), 'DerivedData de Xcode (se regenera)')] : []
      case 'xcode-archives': {
        if (!MAC) return []
        const dir = join(this.casa, 'Library', 'Developer', 'Xcode', 'Archives')
        const salida: ElementoLimpieza[] = []
        for (const f of await readdir(dir).catch(() => [] as string[])) {
          const s = await stat(join(dir, f)).catch(() => undefined)
          if (s && Date.now() - s.mtimeMs > 90 * DIA) salida.push(el(join(dir, f), 'Archives de Xcode de hace más de 90 días'))
        }
        return salida
      }
      case 'cocoapods':
        return MAC && existsSync(join(this.casa, 'Library', 'Caches', 'CocoaPods')) ? [el(join(this.casa, 'Library', 'Caches', 'CocoaPods'), 'Caché de CocoaPods')] : []
      case 'simuladores':
        return MAC ? [el('xcrun simctl delete unavailable', 'Borra los simuladores de runtimes que ya no están instalados')] : []
    }
  }

  /** Lista blanca: solo se borra dentro de estas rutas. Protegidas: SDK, AVD, keystores, credenciales. Intocables: home y raíces. */
  async listaBlanca(): Promise<ListaBlanca> {
    const a = await this.d.ajustes()
    const env = await this.d.entorno()
    const g = this.gradleHome(env)
    const apps = await this.appsConocidas()
    const proyectos = [...new Set((await this.d.apps().catch(() => [])).map((x) => resolve(x.proyecto)))]
    const permitidas = [
      a.carpetaArtefactos,
      a.carpetaTrabajo,
      join(this.casa, 'eas-tmp'),
      join(this.casa, 'eas-build'),
      join(g, 'caches'),
      join(g, 'daemon'),
      join(g, 'wrapper', 'dists'),
      join(this.casa, '.npm', '_cacache'),
      join(this.casa, '.npm', '_logs'),
      ...(await this.rutasYarn(env)),
      join(this.casa, '.bun', 'install', 'cache'),
      ...(await this.metro()),
      join(this.casa, '.android', 'build-cache'),
      ...apps.flatMap((x) => [join(x, '.expo'), join(x, 'node_modules', '.cache'), join(x, 'android', 'app', 'build'), join(x, 'android', '.gradle'), join(x, 'android', 'build')]),
      ...(MAC ? [join(this.casa, 'Library', 'Developer', 'Xcode', 'DerivedData'), join(this.casa, 'Library', 'Developer', 'Xcode', 'Archives'), join(this.casa, 'Library', 'Caches', 'CocoaPods')] : [])
    ]
    const protegidas = [
      join(this.casa, '.android', 'avd'),
      join(this.casa, '.android', 'debug.keystore'),
      join(this.casa, '.ssh'),
      join(this.casa, '.gnupg'),
      join(this.casa, '.odesk-agent'),
      join(g, 'gradle.properties'),
      ...[env.ANDROID_HOME, env.ANDROID_SDK_ROOT, a.rutas.androidSdk, join(this.casa, 'Android', 'Sdk'), join(this.casa, 'Library', 'Android', 'sdk')].filter((x): x is string => !!x),
      ...(await this.d.keystores())
    ]
    return { permitidas, protegidas, intocables: [this.casa, '/', ...proyectos, ...apps, ...apps.map((x) => join(x, 'android')), ...apps.map((x) => join(x, 'ios'))] }
  }

  /** Motivo por el que NO se puede borrar (o `undefined` si se puede), con los symlinks resueltos. */
  async comprobar(ruta: string, lista?: ListaBlanca): Promise<string | undefined> {
    const l = lista ?? (await this.listaBlanca())
    const r = { windows: WINDOWS }
    const motivo = motivoNoBorrable(ruta, l, r)
    if (motivo) return motivo
    // La carpeta que lo contiene, con sus enlaces resueltos, también tiene que estar en la lista: un symlink no saca el borrado fuera.
    const padreReal = await realpath(dirname(ruta)).catch(() => undefined)
    if (!padreReal) return 'No existe la carpeta que lo contiene.'
    const real = join(padreReal, basename(ruta))
    const s = await lstat(real).catch(() => undefined)
    if (!s) return undefined // ya no existe: nada que borrar
    // Las permitidas también se resuelven por su carpeta padre (p. ej. si ~/.gradle es un enlace a otro disco), pero nunca su último
    // tramo: si una permitida es en sí un enlace (~/.npm/_logs → /otra/parte), se puede borrar el enlace, no lo que hay al otro lado.
    const permitidasReales = await Promise.all(l.permitidas.map(async (p) => join(await realpath(dirname(p)).catch(() => dirname(p)), basename(p))))
    return motivoNoBorrable(real, { ...l, permitidas: [...l.permitidas, ...permitidasReales] }, r)
  }

  async categorias(fresco = false): Promise<CategoriaAlmacen[]> {
    if (this.cache && !fresco && Date.now() - this.cache.t < 120_000) return this.cache.categorias
    const a = await this.d.ajustes()
    const env = await this.d.entorno()
    const defs: { id: IdCategoria; grupo: CategoriaAlmacen['grupo']; nombre: string; descripcion: string; comando?: string; disponible?: boolean }[] = [
      { id: 'artefactos', grupo: 'modulo', nombre: 'Artefactos', descripcion: 'APK, AAB e IPA compilados (las fijadas no se tocan)' },
      { id: 'logs', grupo: 'modulo', nombre: 'Logs viejos', descripcion: 'Logs de más de 14 días o de compilaciones quitadas del historial' },
      { id: 'trabajo', grupo: 'modulo', nombre: 'Carpetas de trabajo', descripcion: 'Restos de compilaciones interrumpidas (y de ~/eas-tmp, ~/eas-build)' },
      { id: 'gradle-caches', grupo: 'gradle', nombre: 'Caché de Gradle', descripcion: '~/.gradle/caches: lo más pesado; la próxima compilación descarga de nuevo' },
      { id: 'gradle-daemon', grupo: 'gradle', nombre: 'Daemons de Gradle', descripcion: '~/.gradle/daemon: registros y logs' },
      { id: 'gradle-wrapper', grupo: 'gradle', nombre: 'Distribuciones viejas de Gradle', descripcion: 'wrapper/dists sin uso (se conserva la que está en uso)' },
      { id: 'npm', grupo: 'javascript', nombre: 'npm', descripcion: 'Caché de paquetes (~/.npm/_cacache)' },
      { id: 'yarn', grupo: 'javascript', nombre: 'Yarn', descripcion: 'Caché de paquetes de Yarn 1 y Berry' },
      { id: 'pnpm', grupo: 'javascript', nombre: 'pnpm', descripcion: 'Almacén de pnpm: se limpia con «pnpm store prune»', comando: 'pnpm store prune' },
      { id: 'bun', grupo: 'javascript', nombre: 'Bun', descripcion: 'Caché de paquetes de Bun' },
      { id: 'metro', grupo: 'javascript', nombre: 'Metro', descripcion: 'Caché de Metro y haste-map en la carpeta temporal' },
      { id: 'proyectos-js', grupo: 'javascript', nombre: 'Cachés de los proyectos', descripcion: '.expo y node_modules/.cache de tus apps' },
      { id: 'android-build-cache', grupo: 'android', nombre: 'Caché de compilación de Android', descripcion: '~/.android/build-cache' },
      { id: 'proyectos-android', grupo: 'android', nombre: 'Salida de Gradle de los proyectos', descripcion: 'android/app/build y android/.gradle (nunca la carpeta android/)' },
      ...(MAC
        ? ([
            { id: 'xcode-derived', grupo: 'macos', nombre: 'DerivedData de Xcode', descripcion: 'Se regenera al compilar' },
            { id: 'xcode-archives', grupo: 'macos', nombre: 'Archives viejos', descripcion: 'Archives de más de 90 días' },
            { id: 'cocoapods', grupo: 'macos', nombre: 'CocoaPods', descripcion: 'Caché de pods' },
            { id: 'simuladores', grupo: 'macos', nombre: 'Simuladores sin runtime', descripcion: 'xcrun simctl delete unavailable', comando: 'xcrun simctl delete unavailable' }
          ] as const)
        : [])
    ]
    const categorias = await Promise.all(
      defs.map(async (x): Promise<CategoriaAlmacen> => {
        const rutas = await this.rutasDe(x.id, a, env)
        const bytes = x.id === 'simuladores' ? 0 : (await Promise.all(rutas.map((r) => (r.bytes ? Promise.resolve(r.bytes) : tamano(r.ruta))))).reduce((s, b) => s + b, 0)
        return { id: x.id, grupo: x.grupo, nombre: x.nombre, descripcion: x.descripcion, bytes, ...(x.comando ? { comando: x.comando } : {}), disponible: rutas.length > 0 }
      })
    )
    this.cache = { t: Date.now(), categorias }
    return categorias
  }

  /** Lo que se borraría, con su tamaño (para enseñarlo antes de confirmar). */
  async previa(categorias: IdCategoria[]): Promise<ElementoLimpieza[]> {
    const a = await this.d.ajustes()
    const env = await this.d.entorno()
    const lista = await this.listaBlanca()
    const salida: ElementoLimpieza[] = []
    for (const c of categorias) {
      for (const e of await this.rutasDe(c, a, env)) {
        if (c === 'simuladores' || c === 'pnpm') {
          salida.push({ ...e, bytes: c === 'pnpm' ? await tamano(e.ruta) : 0 })
          continue
        }
        if (await this.comprobar(e.ruta, lista)) continue // fuera de la lista blanca: ni se ofrece
        salida.push({ ...e, bytes: e.bytes || (await tamano(e.ruta)) })
      }
    }
    return salida
  }

  /** Cuánto se podría liberar sin tocar lo del usuario (para la sugerencia cuando falta disco). */
  async liberable(): Promise<{ categoria: IdCategoria; bytes: number }[]> {
    return (await this.categorias()).filter((c) => c.bytes > 0 && c.id !== 'artefactos').map((c) => ({ categoria: c.id, bytes: c.bytes }))
  }

  async limpiar(categorias: IdCategoria[], modo: 'papelera' | 'borrar', origen = 'interfaz'): Promise<ResultadoLimpieza> {
    const r: ResultadoLimpieza = { liberado: 0, borrados: [], errores: [] }
    const ocupadas: IdCategoria[] = ['trabajo', 'gradle-caches', 'gradle-daemon', 'gradle-wrapper', 'metro', 'proyectos-android', 'android-build-cache']
    if ((await this.d.activas()).length && categorias.some((c) => ocupadas.includes(c) && c !== 'trabajo')) {
      r.errores.push('Hay una compilación en marcha: las cachés que está usando (Gradle, Metro, trabajo) se limpian cuando termine.')
      categorias = categorias.filter((c) => !ocupadas.includes(c) || c === 'trabajo')
    }
    const env = await this.d.entorno()
    if (categorias.includes('artefactos')) {
      const ids = (await this.d.historial()).filter((c) => c.artefacto && !c.artefacto.borrado && !c.fijada).map((c) => c.id)
      const x = await this.d.borrarArtefactos(ids, modo)
      r.liberado += x.liberado
      r.borrados.push(...x.borrados)
      r.errores.push(...x.errores)
    }
    const lista = await this.listaBlanca()
    for (const e of await this.previa(categorias.filter((c) => c !== 'artefactos'))) {
      try {
        if (e.categoria === 'pnpm') {
          const x = await ejecutar('pnpm', ['store', 'prune'], env, 10 * 60_000)
          if (x.codigo !== 0) throw new Error(`pnpm store prune falló: ${x.salida.slice(-300)}`)
          const despues = await tamano(e.ruta)
          r.liberado += Math.max(0, e.bytes - despues)
          r.borrados.push({ ...e, bytes: Math.max(0, e.bytes - despues) })
        } else if (e.categoria === 'simuladores') {
          const x = await ejecutar('xcrun', ['simctl', 'delete', 'unavailable'], env, 5 * 60_000)
          if (x.codigo !== 0) throw new Error(`simctl falló: ${x.salida.slice(-300)}`)
          r.borrados.push(e)
        } else {
          const motivo = await this.comprobar(e.ruta, lista)
          if (motivo) throw new Error(`${e.ruta}: ${motivo}`)
          if (modo === 'papelera' && this.d.papelera) await this.d.papelera(e.ruta)
          else await rm(e.ruta, { recursive: true, force: true, maxRetries: 2 })
          r.liberado += e.bytes
          r.borrados.push(e)
        }
        await this.anotar({ ...e, modo, origen })
      } catch (err) {
        r.errores.push((err as Error).message)
      }
    }
    this.cache = undefined
    return r
  }

  /** Anota en `borrados.log` (fecha, categoría, ruta, tamaño, modo y origen). */
  async anotar(e: ElementoLimpieza & { modo: string; origen: string }): Promise<void> {
    await mkdir(this.d.dirDatos, { recursive: true }).catch(() => undefined)
    await appendFile(join(this.d.dirDatos, 'borrados.log'), JSON.stringify({ fecha: new Date().toISOString(), categoria: e.categoria, ruta: e.ruta, bytes: e.bytes, tamano: tamanoTexto(e.bytes), modo: e.modo, origen: e.origen }) + '\n', { mode: 0o600 }).catch(() => undefined)
  }

  // ───────────── Memoria de Gradle en ~/.gradle/gradle.properties (solo con consentimiento, reversible) ─────────────

  private async archivoGradle(): Promise<string> {
    return join(this.gradleHome(await this.d.entorno()), 'gradle.properties')
  }

  /** Estado del bloque marcado; `aplicar: true` lo escribe (con respaldo la primera vez), `false` lo quita. */
  async gradleBloque(aplicar?: boolean): Promise<EstadoGradleBloque> {
    const archivo = await this.archivoGradle()
    const actual = await readFile(archivo, 'utf8').catch(() => '')
    const sinBloque = quitarBloque(actual)
    if (aplicar === undefined) {
      const m = new RegExp(`${MARCA_INICIO}[\\s\\S]*?${MARCA_FIN}`).exec(actual)
      return { aplicado: !!m, archivo, ...(m ? { contenido: m[0] } : {}) }
    }
    if (aplicar) {
      const a = await this.d.ajustes()
      if (actual && !existsSync(archivo + '.odesk-bak')) await copyFile(archivo, archivo + '.odesk-bak')
      const bloque = bloqueGradle(a)
      await mkdir(dirname(archivo), { recursive: true })
      await writeFile(archivo, `${sinBloque.replace(/\n*$/, '\n')}${sinBloque.trim() ? '\n' : ''}${bloque}\n`)
      return { aplicado: true, archivo, contenido: bloque }
    }
    // Si nada más cambió desde que se añadió el bloque, se vuelve al archivo exacto de antes (respaldo); si no, solo se quita el bloque.
    const respaldo = await readFile(archivo + '.odesk-bak', 'utf8').catch(() => undefined)
    if (respaldo !== undefined && quitarBloque(respaldo).trim() === sinBloque.trim()) {
      await writeFile(archivo, respaldo)
      await rm(archivo + '.odesk-bak', { force: true })
    } else await writeFile(archivo, sinBloque)
    return { aplicado: false, archivo }
  }
}

export function bloqueGradle(a: AjustesCompilaciones): string {
  const g = a.gradle
  return [
    `${MARCA_INICIO} (lo añadió Odesk Code; se quita desde Compilaciones → Ajustes)`,
    `org.gradle.jvmargs=-Xmx${g.xmx} -XX:MaxMetaspaceSize=${g.metaspace} -XX:+HeapDumpOnOutOfMemoryError -Dfile.encoding=UTF-8`,
    ...(g.workers ? [`org.gradle.workers.max=${g.workers}`] : []),
    `org.gradle.daemon=${g.daemon}`,
    MARCA_FIN
  ].join('\n')
}

export function quitarBloque(texto: string): string {
  return texto.replace(new RegExp(`\\n?${MARCA_INICIO}[\\s\\S]*?${MARCA_FIN}\\n?`, 'g'), '\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '')
}
