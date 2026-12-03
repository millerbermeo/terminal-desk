/**
 * Perfiles de `eas.json`, variables de `.env.appbuild.<entorno>`, `{{LAN_IP}}` y avisos antes de compilar. Portado del script
 * `~/.local/bin/appbuild` conservando sus convenciones (perfil `__appbuild`, fusión de `extends`, `autoIncrement` apagado en local)
 * para que los dos sigan siendo compatibles. Todo es puro: main lee y escribe los archivos.
 */
import {
  ENTORNO_LOCAL,
  ENTORNO_PRODUCCION,
  enmascarar,
  esClaveSecreta,
  perfilEnmascarado,
  PERFIL_TEMPORAL,
  type AvisoConfig,
  type CandidataIp,
  type ConfigCompilacion,
  type Entorno,
  type Formato,
  type Plataforma,
  type Variable,
  type VariableResumen
} from './compilaciones'

export type PerfilEas = Record<string, unknown> & { extends?: string; env?: Record<string, string>; android?: Record<string, unknown>; ios?: Record<string, unknown>; cache?: Record<string, unknown>; autoIncrement?: unknown }
export interface EasJson {
  cli?: { version?: string; appVersionSource?: string; [k: string]: unknown }
  build?: Record<string, PerfilEas>
  [k: string]: unknown
}

const objeto = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined)

/** Lee `eas.json`. Lanza con un mensaje claro si no es JSON válido (con comentarios, por ejemplo). */
export function leerEasJson(texto: string): EasJson {
  let v: unknown
  try {
    v = JSON.parse(texto)
  } catch {
    throw new Error('No se pudo leer eas.json (¿tiene comentarios o comas sobrantes?). Debe ser JSON válido.')
  }
  const o = objeto(v)
  if (!o) throw new Error('eas.json no es un objeto JSON.')
  return o as EasJson
}

/** Perfiles que se pueden usar como base (sin el temporal). */
export const perfilesDe = (eas: EasJson): string[] => Object.keys(objeto(eas.build) ?? {}).filter((p) => p !== PERFIL_TEMPORAL)

/**
 * Perfil con su cadena de `extends` resuelta: el hijo pisa al padre y `env`, `android`, `ios` y `cache` se fusionan clave a clave
 * (igual que el script). Lanza si el perfil no existe o hay un ciclo.
 */
export function resolverPerfil(build: Record<string, PerfilEas>, nombre: string, vistos = new Set<string>()): PerfilEas {
  const p = objeto(build[nombre]) as PerfilEas | undefined
  if (!p) throw new Error(`El perfil «${nombre}» no existe en eas.json. Disponibles: ${Object.keys(build).filter((x) => x !== PERFIL_TEMPORAL).join(', ') || 'ninguno'}.`)
  if (vistos.has(nombre)) throw new Error(`Ciclo de «extends» en eas.json (${[...vistos, nombre].join(' → ')}).`)
  vistos.add(nombre)
  const padre: PerfilEas = typeof p.extends === 'string' ? resolverPerfil(build, p.extends, vistos) : {}
  const salida: PerfilEas = { ...padre, ...p }
  for (const k of ['env', 'android', 'ios', 'cache'] as const) {
    if (padre[k] || p[k]) salida[k] = { ...(objeto(padre[k]) ?? {}), ...(objeto(p[k]) ?? {}) } as never
  }
  delete salida.extends
  return salida
}

/** Perfil base por defecto de un entorno (como el script: prod → production; local → preview, o production si no hay). */
export function perfilBasePorDefecto(eas: EasJson, entorno: Pick<Entorno, 'id' | 'perfilBase'>): string {
  const build = objeto(eas.build) ?? {}
  if (entorno.perfilBase && build[entorno.perfilBase]) return entorno.perfilBase
  if (entorno.id === ENTORNO_PRODUCCION) return build.production ? 'production' : (perfilesDe(eas)[0] ?? 'production')
  return build.preview ? 'preview' : build.production ? 'production' : (perfilesDe(eas)[0] ?? 'production')
}

export interface ResultadoPerfil {
  /** `eas.json` con el perfil temporal añadido (lo que se escribe mientras dura la compilación). */
  easJson: EasJson
  perfil: PerfilEas
  avisos: AvisoConfig[]
  /** ¿El perfil base incrementaba la versión sola? */
  autoIncrementoBase: boolean
}

/**
 * Construye el perfil temporal `__appbuild`: el base resuelto + las variables del entorno + el formato (android.buildType o los campos
 * de iOS). Con `autoIncremento: false` (por defecto en Local) se apaga `autoIncrement` para no gastar versionCode.
 */
export function perfilTemporal(
  eas: EasJson,
  o: { perfilBase: string; plataforma: Plataforma; formato: Formato; variables: Record<string, string>; autoIncremento?: boolean; local: boolean }
): ResultadoPerfil {
  const build = (objeto(eas.build) ?? {}) as Record<string, PerfilEas>
  const perfil = resolverPerfil(build, o.perfilBase)
  const avisos: AvisoConfig[] = []
  const autoIncrementoBase = perfil.autoIncrement !== undefined && perfil.autoIncrement !== false
  perfil.env = { ...(objeto(perfil.env) as Record<string, string> | undefined), ...o.variables }
  if (o.plataforma === 'android') {
    const android = { ...(objeto(perfil.android) ?? {}) }
    android.buildType = o.formato === 'aab' ? 'app-bundle' : 'apk'
    if (typeof android.gradleCommand === 'string') avisos.push({ id: 'gradle-command', texto: `El perfil define gradleCommand («${android.gradleCommand}»): EAS lo usa en lugar del formato elegido.` })
    else if (perfil.developmentClient === true) avisos.push({ id: 'gradle-command', texto: 'El perfil es un development client: EAS compila :app:assembleDebug (APK de desarrollo) aunque elijas otro formato.' })
    perfil.android = android
  } else {
    const ios = { ...(objeto(perfil.ios) ?? {}) }
    ios.simulator = o.formato === 'ios-simulador'
    perfil.ios = ios
    if (o.formato === 'ios-tienda') perfil.distribution = 'store'
    else perfil.distribution = 'internal'
  }
  if (o.autoIncremento === false || (o.local && o.autoIncremento === undefined)) perfil.autoIncrement = false
  else if (o.autoIncremento === true && !autoIncrementoBase) perfil.autoIncrement = true
  return { easJson: { ...eas, build: { ...build, [PERFIL_TEMPORAL]: perfil } }, perfil, avisos, autoIncrementoBase }
}

/** Texto de `eas.json` con el perfil temporal (2 espacios y salto final, como el script). */
export const textoEasJson = (eas: EasJson): string => JSON.stringify(eas, null, 2) + '\n'

// ───────────────────────────── Variables (.env.appbuild.<entorno>) ─────────────────────────────

export const MARCA_IP = '{{LAN_IP}}'
export const archivoEntorno = (entorno: string): string => `.env.appbuild.${entorno}`

/** Lee un `.env.appbuild.*` (KEY=valor, `export` opcional, comillas, comentarios). No sustituye `{{LAN_IP}}`. */
export function parsearEnv(texto: string): Variable[] {
  const vars: Variable[] = []
  for (const bruta of texto.split(/\r?\n/)) {
    const linea = bruta.trim()
    if (!linea || linea.startsWith('#')) continue
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(linea)
    if (!m) continue
    let valor = m[2]!.trim()
    if (/^(['"]).*\1$/.test(valor)) valor = valor.slice(1, -1)
    else valor = valor.replace(/\s+#.*$/, '') // comentario al final sin comillas
    const i = vars.findIndex((v) => v.clave === m[1])
    if (i >= 0) vars.splice(i, 1)
    vars.push({ clave: m[1]!, valor })
  }
  return vars
}

/** Sustituye `{{LAN_IP}}`. Lanza si hace falta y no hay IP. */
export function aplicarIp(vars: readonly Variable[], ip: string | undefined): Record<string, string> {
  const salida: Record<string, string> = {}
  for (const v of vars) {
    if (v.valor.includes(MARCA_IP)) {
      if (!ip) throw new Error(`No se pudo detectar la IP de red y ${v.clave} usa ${MARCA_IP}. Elige una IP en el resumen.`)
      salida[v.clave] = v.valor.replaceAll(MARCA_IP, ip)
    } else salida[v.clave] = v.valor
  }
  return salida
}

export const usaIp = (vars: readonly Variable[]): boolean => vars.some((v) => v.valor.includes(MARCA_IP))

const CLAVE_VALIDA = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/

/** Valida lo que llega del editor de variables. Devuelve el motivo si algo no vale. */
export function motivoVariablesInvalidas(vars: readonly Variable[]): string | undefined {
  const vistas = new Set<string>()
  for (const v of vars) {
    if (!CLAVE_VALIDA.test(v.clave)) return `Nombre de variable no válido: «${v.clave}» (letras, números y _; no empieza por número).`
    if (vistas.has(v.clave)) return `La variable ${v.clave} está repetida.`
    if (/[\r\n]/.test(v.valor)) return `El valor de ${v.clave} no puede tener saltos de línea.`
    if (v.valor.length > 8000) return `El valor de ${v.clave} es demasiado largo.`
    vistas.add(v.clave)
  }
  return undefined
}

/**
 * Escribe el archivo conservando los comentarios del principio (las instrucciones de la plantilla). Los valores con espacios, `#` o
 * comillas van entre comillas dobles.
 */
export function serializarEnv(vars: readonly Variable[], anterior = ''): string {
  const cabecera: string[] = []
  for (const l of anterior.split(/\r?\n/)) {
    if (l.trim().startsWith('#') || (!l.trim() && cabecera.length)) cabecera.push(l)
    else if (l.trim()) break
  }
  while (cabecera.length && !cabecera.at(-1)!.trim()) cabecera.pop()
  const lineas = vars.map((v) => `${v.clave}=${/[\s#"'`$\\]/.test(v.valor) ? `"${v.valor.replace(/"/g, '\\"')}"` : v.valor}`)
  return [...cabecera, ...lineas, ''].join('\n')
}

/** Plantilla para el entorno local (la misma idea que el script): una línea por cada URL del perfil base apuntando a `{{LAN_IP}}`. */
export function plantillaLocal(envBase: Record<string, string> | undefined): string {
  const urls = Object.keys(envBase ?? {}).filter((k) => /URL/i.test(k))
  return [
    '# Variables del entorno "local" (Odesk Compilaciones y appbuild). Sobrescriben las del perfil base de eas.json.',
    `# ${MARCA_IP} se reemplaza al compilar por la IP de este PC en la red local.`,
    '# En el celular "localhost" no funciona: usa {{LAN_IP}} o una URL https (ngrok).',
    ...(urls.length ? urls.map((k) => `${k}=http://${MARCA_IP}:3000`) : ['EXPO_PUBLIC_API_URL=http://{{LAN_IP}}:3000/api']),
    ''
  ].join('\n')
}

/** ¿Está el archivo cubierto por alguna regla del `.gitignore` (de las sencillas: nombre exacto, `*` y `**`, negaciones)? */
export function ignoradoPorGit(nombre: string, gitignore: string): boolean {
  let ignorado = false
  for (const bruta of gitignore.split(/\r?\n/)) {
    let l = bruta.trim()
    if (!l || l.startsWith('#')) continue
    const negar = l.startsWith('!')
    if (negar) l = l.slice(1)
    l = l.replace(/^\//, '').replace(/^\*\*\//, '')
    if (l.endsWith('/')) continue // solo carpetas
    const re = new RegExp(`^${l.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '.*').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]')}$`)
    if (re.test(nombre)) ignorado = !negar
  }
  return ignorado
}

// ───────────────────────────── Entornos ─────────────────────────────

export const ENTORNOS_DE_SERIE: readonly Entorno[] = [
  { id: ENTORNO_LOCAL, nombre: 'Local', deSerie: true },
  { id: ENTORNO_PRODUCCION, nombre: 'Producción', deSerie: true }
]

/** Une los de serie con los creados por el usuario (los de serie pueden tener perfil base propio). */
export function entornosDe(guardados: readonly Entorno[] | undefined): Entorno[] {
  const propios = (guardados ?? []).filter((e) => e && typeof e.id === 'string')
  const serie = ENTORNOS_DE_SERIE.map((s) => ({ ...s, ...(propios.find((p) => p.id === s.id)?.perfilBase ? { perfilBase: propios.find((p) => p.id === s.id)!.perfilBase } : {}) }))
  return [...serie, ...propios.filter((p) => !ENTORNOS_DE_SERIE.some((s) => s.id === p.id)).map((p) => ({ id: p.id, nombre: p.nombre, ...(p.perfilBase ? { perfilBase: p.perfilBase } : {}) }))]
}

// ───────────────────────────── IP de red local ─────────────────────────────

interface DireccionRed {
  family: string | number
  address: string
  internal: boolean
}

/** Interfaces que no son la red local real (docker, VPN, virtuales). */
export const INTERFAZ_VIRTUAL = /^(lo|docker|br-|veth|virbr|vboxnet|vmnet|tun|tap|wg|proton|zt|tailscale|utun|awdl|llw|anpi|bridge|ham|cni|flannel|kube|podman|lxc|lxd|vEthernet)/i
const PRIVADA = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/

/** IPs candidatas para `{{LAN_IP}}` (privadas primero) y la que se usa por defecto. */
export function candidatasIp(interfaces: Record<string, DireccionRed[] | undefined>): { candidatas: CandidataIp[]; elegida?: string } {
  const candidatas: CandidataIp[] = []
  for (const [interfaz, dirs] of Object.entries(interfaces)) {
    if (INTERFAZ_VIRTUAL.test(interfaz)) continue
    for (const d of dirs ?? []) if ((d.family === 'IPv4' || d.family === 4) && !d.internal) candidatas.push({ interfaz, ip: d.address })
  }
  candidatas.sort((a, b) => Number(PRIVADA.test(b.ip)) - Number(PRIVADA.test(a.ip)))
  const elegida = candidatas[0]?.ip
  return { candidatas, ...(elegida ? { elegida } : {}) }
}

// ───────────────────────────── Resumen y avisos ─────────────────────────────

export function resumenVariables(base: Record<string, string> | undefined, entorno: Record<string, string>): VariableResumen[] {
  const claves = [...new Set([...Object.keys(base ?? {}), ...Object.keys(entorno)])].sort()
  return claves.map((clave) => {
    const deEntorno = Object.hasOwn(entorno, clave)
    const valor = deEntorno ? entorno[clave]! : (base ?? {})[clave]!
    return { clave, valor: enmascarar(clave, valor), origen: deEntorno ? 'entorno' : 'perfil', secreta: esClaveSecreta(clave) }
  })
}

const LOCALHOST = /\b(localhost|127\.0\.0\.1|0\.0\.0\.0)\b/i

/**
 * Avisos antes de compilar: URL http:// en una release de Android sin `usesCleartextTraffic` (Android la bloquea), y localhost en una
 * build para dispositivo (en el teléfono, localhost es el propio teléfono).
 */
export function avisosVariables(o: { plataforma: Plataforma; formato: Formato; release: boolean; variables: Record<string, string>; cleartext: boolean | undefined }): AvisoConfig[] {
  const avisos: AvisoConfig[] = []
  const urls = Object.entries(o.variables).filter(([, v]) => /^\s*https?:\/\//i.test(v) || v.includes('://'))
  const http = urls.filter(([, v]) => /^\s*http:\/\//i.test(v))
  if (o.plataforma === 'android' && o.release && http.length && o.cleartext !== true) {
    avisos.push({
      id: 'cleartext',
      texto: `${http.map(([k]) => k).join(', ')} usa${http.length > 1 ? 'n' : ''} http:// y la build es release${o.cleartext === false ? ' sin' : ' (no pude comprobar si tiene)'} usesCleartextTraffic: Android bloqueará esas peticiones. Activa usesCleartextTraffic (expo-build-properties) o usa https.`
    })
  }
  const dispositivo = o.formato !== 'ios-simulador'
  const locales = urls.filter(([, v]) => LOCALHOST.test(v))
  if (dispositivo && locales.length) {
    avisos.push({ id: 'localhost', texto: `${locales.map(([k]) => k).join(', ')} apunta${locales.length > 1 ? 'n' : ''} a localhost: en el teléfono eso es el propio teléfono. Usa {{LAN_IP}} o una URL pública.` })
  }
  return avisos
}

/** URLs http(s) de las variables (para la comprobación opcional de que el backend responde). */
export const urlsDe = (variables: Record<string, string>): string[] => [...new Set(Object.values(variables).filter((v) => /^https?:\/\/[^\s]+$/i.test(v.trim())).map((v) => v.trim()))]

export function configResumen(c: ConfigCompilacion): string {
  return `${c.plataforma} · ${c.motor} · ${c.entorno} · ${c.formato}${c.variante === 'debug' ? ' (debug)' : ''}`
}

export { perfilEnmascarado }

// ───────────────────────────── Versiones (semver) ─────────────────────────────

const partes = (v: string): [number, number, number] | undefined => {
  const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(v.trim())
  return m ? [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)] : undefined
}
const comparar = (a: [number, number, number], b: [number, number, number]): number => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]

/**
 * ¿Cumple `version` el rango (`>= 18.7.0`, `^16`, `~5.2`, `>=3 <5`, `a || b`, `16.x`)? Suficiente para `cli.version` de eas.json.
 * Rango vacío o `*` = cualquiera. `undefined` si no se puede interpretar.
 */
export function cumpleRango(version: string, rango: string): boolean | undefined {
  const v = partes(version)
  if (!v) return undefined
  const r = rango.trim()
  if (!r || r === '*' || r === 'x') return true
  let entendido = true
  const cumple = r.split('||').some((alternativa) => {
    const tokens = alternativa.trim().replace(/(>=|<=|>|<|=|\^|~)\s+/g, '$1').split(/\s+/).filter(Boolean)
    return tokens.every((t) => {
      const m = /^(>=|<=|>|<|=|\^|~)?v?(\d+|x|\*)(?:\.(\d+|x|\*))?(?:\.(\d+|x|\*))?/.exec(t)
      if (!m) return ((entendido = false), false)
      const op = m[1] ?? ''
      const comodin = [m[2], m[3], m[4]].findIndex((x) => x === undefined || x === 'x' || x === '*')
      const base: [number, number, number] = [Number(m[2]) || 0, Number(m[3]) || 0, Number(m[4]) || 0]
      if (op === '' || op === '=') {
        if (comodin === 0) return true
        if (comodin === -1) return comparar(v, base) === 0
        return v.slice(0, comodin).every((x, i) => x === base[i])
      }
      if (op === '^') return comparar(v, base) >= 0 && (base[0] > 0 ? v[0] === base[0] : base[1] > 0 ? v[0] === 0 && v[1] === base[1] : v[0] === 0 && v[1] === 0 && v[2] === base[2])
      if (op === '~') return comparar(v, base) >= 0 && v[0] === base[0] && (m[3] === undefined || v[1] === base[1])
      const c = comparar(v, base)
      return op === '>=' ? c >= 0 : op === '>' ? c > 0 : op === '<=' ? c <= 0 : c < 0
    })
  })
  return entendido ? cumple : undefined
}

/** Versión principal de Java que pide el proyecto según su Expo SDK o React Native (AGP 8+ exige 17). */
export function javaRequerida(o: { sdkExpo?: number; reactNative?: string }): number {
  if (o.sdkExpo !== undefined) return o.sdkExpo >= 50 ? 17 : 11
  const rn = o.reactNative ? partes(o.reactNative.replace(/^[^\d]*/, '')) : undefined
  if (rn) return rn[0] > 0 || rn[1] >= 73 ? 17 : 11
  return 17
}

/** Versión principal de `java -version` (`openjdk version "17.0.21"`, `"1.8.0_392"`). */
export function versionJava(salida: string): number | undefined {
  const m = /version "(\d+)(?:\.(\d+))?/.exec(salida)
  if (!m) return undefined
  return m[1] === '1' ? Number(m[2]) : Number(m[1])
}
