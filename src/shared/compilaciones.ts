/**
 * Compilaciones de apps móviles (Expo / React Native) para Android e iOS: tipos, contrato del canal `compilaciones:operar` y lógica
 * pura que comparten main, la interfaz y los tests (matriz de motores por sistema, formatos, nombres de artefactos, enmascarado de
 * secretos, fases y retención). Ver `docs/compilaciones.md`.
 */

export type Plataforma = 'android' | 'ios'
export type IdMotor = 'eas-local' | 'gradle' | 'eas-nube' | 'xcode'
/** Android: `apk`/`aab`. iOS: simulador (.app en .tar.gz), interna/ad hoc (.ipa) o App Store/TestFlight (.ipa). */
export type Formato = 'apk' | 'aab' | 'ios-simulador' | 'ios-interna' | 'ios-tienda'
/** Solo en los motores directos (Gradle, xcodebuild): release (firmada) o debug (para pruebas, sin keystore). */
export type Variante = 'release' | 'debug'
export type SistemaOperativo = 'linux' | 'darwin' | 'win32'
export type TipoProyecto = 'expo-administrado' | 'expo-nativo' | 'rn-bare'
export type GestorPaquetes = 'npm' | 'yarn' | 'yarn-berry' | 'pnpm' | 'bun'
export type EstadoEjecucion = 'en-cola' | 'preparando' | 'compilando' | 'exito' | 'error' | 'cancelada'
export type IdFase = 'preparar' | 'dependencias' | 'prebuild' | 'firmar' | 'compilar' | 'empaquetar' | 'subir' | 'nube' | 'descargar'

/** Nombre del perfil temporal en `eas.json` (el mismo del script `appbuild`: así ambos son compatibles). */
export const PERFIL_TEMPORAL = '__appbuild'
/** Sufijo del respaldo de `eas.json` mientras dura una compilación (el mismo del script `appbuild`). */
export const SUFIJO_RESPALDO = '.appbuild-bak'
/** Ids de los entornos de serie: `local` y `prod` (archivos `.env.appbuild.local` / `.env.appbuild.prod`, como el script). */
export const ENTORNO_LOCAL = 'local'
export const ENTORNO_PRODUCCION = 'prod'
export const ID_VALIDO = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/
export const ID_ENTORNO = /^[a-z0-9][a-z0-9_-]{0,31}$/

export const NOMBRE_MOTOR: Record<IdMotor, string> = {
  'eas-local': 'EAS local',
  gradle: 'Gradle directo',
  'eas-nube': 'EAS nube',
  xcode: 'xcodebuild'
}
export const DESCRIPCION_MOTOR: Record<IdMotor, string> = {
  'eas-local': 'eas build --local: igual que en la nube, pero en este equipo y sin gastar créditos',
  gradle: 'gradlew en una copia del proyecto (prebuild incluido); firma con tu keystore o debug',
  'eas-nube': 'Servidores de Expo: no usa tu equipo, gasta créditos de EAS',
  xcode: 'xcodebuild directo con Xcode (solo macOS)'
}
export const NOMBRE_FORMATO: Record<Formato, string> = {
  apk: 'APK',
  aab: 'AAB (Play Store)',
  'ios-simulador': 'Simulador',
  'ios-interna': 'Dispositivo (ad hoc)',
  'ios-tienda': 'App Store / TestFlight'
}
export const EXTENSION_FORMATO: Record<Formato, string> = { apk: 'apk', aab: 'aab', 'ios-simulador': 'tar.gz', 'ios-interna': 'ipa', 'ios-tienda': 'ipa' }
export const NOMBRE_FASE: Record<IdFase, string> = {
  preparar: 'Preparar',
  dependencias: 'Dependencias',
  prebuild: 'Prebuild',
  firmar: 'Firma',
  compilar: 'Compilar',
  empaquetar: 'Empaquetar',
  subir: 'Subir',
  nube: 'En la nube',
  descargar: 'Descargar'
}
/** Fases de cada motor, en el orden en que suelen pasar (la barra de progreso avanza por ellas). */
export const FASES_MOTOR: Record<IdMotor, IdFase[]> = {
  'eas-local': ['preparar', 'dependencias', 'prebuild', 'firmar', 'compilar', 'empaquetar'],
  gradle: ['preparar', 'dependencias', 'prebuild', 'compilar', 'firmar', 'empaquetar'],
  'eas-nube': ['preparar', 'subir', 'nube', 'descargar'],
  xcode: ['preparar', 'dependencias', 'prebuild', 'compilar', 'firmar', 'empaquetar']
}
export const ESTADOS_ACTIVOS: ReadonlySet<EstadoEjecucion> = new Set(['en-cola', 'preparando', 'compilando'])
export const esActiva = (e: EstadoEjecucion): boolean => ESTADOS_ACTIVOS.has(e)

// ───────────────────────────── Configuración y registros ─────────────────────────────

export interface ConfigCompilacion {
  proyectoId: string
  /** Carpeta de la app relativa a la del proyecto (`''` = la raíz; en un monorepo, p. ej. `apps/movil`). */
  app: string
  plataforma: Plataforma
  motor: IdMotor
  /** Id del entorno (`local`, `prod` u otro creado por el usuario). */
  entorno: string
  formato: Formato
  /** Perfil base de `eas.json`; sin él, el del entorno (y si tampoco, `production`/`preview`). */
  perfilBase?: string
  variante?: Variante
  /** `undefined` = lo que diga el perfil; `false` apaga `autoIncrement` (por defecto en Local). */
  autoIncremento?: boolean
  /** IP que reemplaza `{{LAN_IP}}` (si hay varias interfaces, la elegida por el usuario). */
  ip?: string
  /** Keystore guardado en Ajustes para firmar (Gradle directo, release). */
  keystoreId?: string
}

export interface InfoGit {
  rama?: string
  commit?: string
  sucio: boolean
}

export interface InfoVersion {
  version?: string
  versionCode?: number
  buildNumber?: string
  paquete?: string
}

/** Qué cambió respecto a la compilación anterior de la app, redactado para pegarlo en «Notas de la versión» de Play Console. */
export interface NotasVersion {
  /** Texto corto para quien usa la app, sin la etiqueta del idioma (como mucho `MAX_NOTAS` caracteres). */
  texto: string
  /** `ia`: lo redactó el modelo; `commits`: los títulos de los commits tal cual (sin modelo disponible o si falló). */
  origen: 'ia' | 'commits'
  /** Compilación anterior con la que se compara. */
  base: { commit: string; version?: string }
  /** Títulos de los commits entre la anterior y esta, los más recientes primero (como mucho `MAX_COMMITS_NOTAS`). */
  commits: string[]
  /** Cuántos commits hay en total entre las dos. */
  total: number
  creada: number
}

export interface Artefacto {
  ruta: string
  nombre: string
  tamano: number
  /** Ya no está en disco (retención, limpieza o borrado a mano). */
  borrado?: boolean
}

export type TipoArreglo = 'subir-memoria-gradle' | 'abrir-almacenamiento' | 'aceptar-licencias' | 'eas-login' | 'desinstalar-anterior' | 'abrir-diagnostico' | 'reintentar'

/** Lo que el analizador de errores reconoció en el log, en lenguaje claro. */
export interface DiagnosticoError {
  id: string
  titulo: string
  causa: string
  solucion: string
  /** Comando que lo arregla (para «Copiar comando» / «Abrir en terminal»); nunca se ejecuta solo y nunca con sudo automático. */
  comando?: string
  arreglo?: TipoArreglo
  /** Línea del log que lo delató. */
  linea?: string
}

export interface Compilacion {
  id: string
  config: ConfigCompilacion
  proyectoNombre: string
  appNombre: string
  estado: EstadoEjecucion
  fase?: IdFase
  /** Fases ya alcanzadas (la actual incluida). */
  fases: IdFase[]
  creada: number
  inicio?: number
  fin?: number
  duracionMs?: number
  /** Duración estimada por el historial de compilaciones parecidas (mediana). */
  estimadoMs?: number
  /** Cuándo empezó la fase actual: la barra avanza dentro de ella con el tiempo. */
  inicioFase?: number
  /** Pasos del compilador vistos en el log (tareas de Gradle `> Task :`, pasos de xcodebuild): avance real dentro de «Compilar». */
  tareas?: number
  /** Pasos que tuvieron las compilaciones parecidas con éxito (mediana): el 100 % de «Compilar». */
  tareasEstimadas?: number
  perfil?: string
  git?: InfoGit
  version?: InfoVersion
  /** Notas de la versión (cambios desde la compilación anterior); solo en las que terminaron bien. */
  notas?: NotasVersion
  artefacto?: Artefacto
  /** Ruta del log completo en disco. */
  log: string
  codigoSalida?: number
  error?: { resumen: string; diagnosticos: DiagnosticoError[] }
  avisos?: string[]
  /** Por qué espera en la cola (otra compilación del mismo proyecto, límite de compilaciones a la vez…). */
  motivoCola?: string
  /** EAS nube: página de la build en expo.dev. */
  urlNube?: string
  /** Descarga del artefacto de la nube (0–1). */
  descarga?: number
  fijada?: boolean
  /** ¿Está la terminal de esta compilación viva (se puede escribir en ella)? */
  ptyViva?: boolean
}

export interface Entorno {
  id: string
  nombre: string
  /** Perfil base de `eas.json` de este entorno. */
  perfilBase?: string
  /** `local` y `prod`: vienen de serie y no se pueden borrar. */
  deSerie?: boolean
}

export interface Variable {
  clave: string
  valor: string
}

export interface AppDetectada {
  /** Relativa a la carpeta del proyecto (`''` = la raíz). */
  ruta: string
  nombre: string
  tipo: TipoProyecto
  gestor: GestorPaquetes
  /** Carpeta (relativa al proyecto) donde está el lockfile: donde se instalan las dependencias. */
  raizPaquetes: string
  tieneEasJson: boolean
  perfiles: string[]
  androidNativo: boolean
  iosNativo: boolean
  /** `cli.version` de `eas.json` (rango semver que pide el proyecto). */
  versionEasCli?: string
}

export interface DisponibilidadMotor {
  motor: IdMotor
  plataforma: Plataforma
  disponible: boolean
  motivo?: string
  /** Motor que sí funciona aquí. */
  alternativa?: IdMotor
}

export interface CandidataIp {
  interfaz: string
  ip: string
}

export interface KeystorePublico {
  id: string
  nombre: string
  ruta: string
  alias: string
  /** ¿Está el archivo en su sitio? */
  existe: boolean
}

export interface OpcionesProyecto {
  so: SistemaOperativo
  apps: AppDetectada[]
  /** App elegida (la pedida, la recordada o la única). */
  app?: AppDetectada
  motores: DisponibilidadMotor[]
  entornos: Entorno[]
  ultima?: ConfigCompilacion
  ips: CandidataIp[]
  ipElegida?: string
  keystores: KeystorePublico[]
  /** Versión, versionCode y buildNumber actuales (del app.json / build.gradle). */
  version?: InfoVersion
}

export type OrigenVariable = 'perfil' | 'entorno' | 'odesk'
export interface VariableResumen {
  clave: string
  /** Enmascarado si la clave parece secreta. */
  valor: string
  origen: OrigenVariable
  secreta: boolean
}

export interface AvisoConfig {
  id: 'cleartext' | 'localhost' | 'gitignore' | 'sin-variables' | 'gradle-command' | 'sin-keystore' | 'ip' | 'backend'
  texto: string
  /** Bloquea la compilación hasta que se resuelva (p. ej. `{{LAN_IP}}` sin IP). */
  bloquea?: boolean
}

export interface ResumenCompilacion {
  perfilBase: string
  /** Perfil final resuelto (con `extends` fusionado y variables aplicadas), con los secretos enmascarados. */
  perfil: Record<string, unknown>
  variables: VariableResumen[]
  avisos: AvisoConfig[]
  nombreArtefacto: string
  version?: InfoVersion
  autoIncrementoPerfil: boolean
}

export interface RecursosInsuficientes {
  discoLibreTrabajo: number
  discoLibreArtefactos: number
  ramDisponible: number
  discoMinimo: number
  ramMinima: number
  /** Lo que se podría liberar limpiando (bytes por categoría). */
  liberable: { categoria: IdCategoria; bytes: number }[]
}

export type ResultadoIniciar =
  | { ok: true; compilacion: Compilacion }
  | { ok: false; motivo: string; avisos?: AvisoConfig[]; recursos?: RecursosInsuficientes }

export interface AjustesGradle {
  /** Heap del daemon, p. ej. `4g`. */
  xmx: string
  metaspace: string
  /** Workers de Gradle (`null` = los que decida Gradle). */
  workers: number | null
  daemon: boolean
}

export interface AjustesCompilaciones {
  carpetaArtefactos: string
  carpetaTrabajo: string
  /** Últimas N por proyecto, plataforma y entorno. */
  retencionPorGrupo: number
  retencionTotalGb: number
  /** Qué hacer con lo que sobra: a la papelera o borrar. */
  retencionModo: 'papelera' | 'borrar'
  discoMinimoGb: number
  ramMinimaGb: number
  /** Avisar cuando el disco de trabajo baje de esto. */
  avisoDiscoGb: number
  /** Compilaciones a la vez (1 por defecto: no agotar la RAM). */
  paralelas: number
  gradle: AjustesGradle
  rutas: { node?: string; eas?: string; java?: string; androidSdk?: string }
  limpiezaProgramada: 'nunca' | 'diaria' | 'semanal'
  ultimaLimpieza?: number
  /** Tamaño máximo de un APK que el celular puede descargar (MB). */
  descargaMovilMaxMb: number
}

export const AJUSTES_POR_DEFECTO: Omit<AjustesCompilaciones, 'carpetaArtefactos' | 'carpetaTrabajo'> = {
  retencionPorGrupo: 5,
  retencionTotalGb: 20,
  retencionModo: 'papelera',
  discoMinimoGb: 20,
  ramMinimaGb: 6,
  avisoDiscoGb: 30,
  paralelas: 1,
  gradle: { xmx: '4g', metaspace: '1g', workers: null, daemon: false },
  rutas: {},
  limpiezaProgramada: 'nunca',
  descargaMovilMaxMb: 100
}

/** Memoria de Gradle sugerida según la RAM total del equipo (deja sitio a Metro, Node y el sistema). */
export function gradleSugerido(ramTotalBytes: number, nucleos: number): AjustesGradle {
  const gb = ramTotalBytes / 1024 ** 3
  const xmx = gb >= 31 ? '6g' : gb >= 15 ? '4g' : gb >= 11 ? '3g' : '2g'
  const metaspace = gb >= 15 ? '1g' : '512m'
  const workers = gb >= 15 ? Math.max(1, Math.min(nucleos, 8)) : Math.max(1, Math.min(nucleos, 2))
  return { xmx, metaspace, workers, daemon: false }
}

export const MEMORIA_JVM = /^\d{1,5}[mMgG]$/

// ───────────────────────────── Matriz de motores ─────────────────────────────

export interface ContextoMotores {
  so: SistemaOperativo
  tipo: TipoProyecto
  tieneEasJson: boolean
  /** Xcode instalado (solo cuenta en macOS). */
  xcode?: boolean
}

/** ¿Se puede usar `motor` para `plataforma` en este sistema y con este proyecto? Con el motivo y la alternativa si no. */
export function disponibilidadMotor(motor: IdMotor, plataforma: Plataforma, c: ContextoMotores): DisponibilidadMotor {
  const r = (disponible: boolean, motivo?: string, alternativa?: IdMotor): DisponibilidadMotor => ({
    motor,
    plataforma,
    disponible,
    ...(motivo ? { motivo } : {}),
    ...(alternativa ? { alternativa } : {})
  })
  const esExpo = c.tipo !== 'rn-bare'
  if (plataforma === 'android') {
    if (motor === 'xcode') return r(false, 'xcodebuild solo compila para iOS.', 'gradle')
    if (motor === 'gradle') return r(true)
    if (!esExpo) return r(false, 'EAS necesita un proyecto Expo: este es React Native sin Expo. Usa Gradle directo.', 'gradle')
    if (motor === 'eas-nube') return r(true)
    // eas-local
    if (c.so === 'win32') return r(false, 'EAS local no funciona en Windows (solo dentro de WSL2). Usa Gradle directo o EAS nube.', 'gradle')
    return r(true)
  }
  // iOS
  if (motor === 'gradle') return r(false, 'Gradle solo compila para Android.', c.so === 'darwin' ? 'xcode' : esExpo ? 'eas-nube' : undefined)
  if (motor === 'eas-nube') return esExpo ? r(true) : r(false, 'EAS necesita un proyecto Expo: este es React Native sin Expo. En macOS usa xcodebuild.', c.so === 'darwin' ? 'xcode' : undefined)
  if (c.so !== 'darwin') return r(false, `iOS ${motor === 'xcode' ? 'con xcodebuild' : 'local'} requiere macOS con Xcode.${esExpo ? ' Usa EAS nube.' : ''}`, esExpo ? 'eas-nube' : undefined)
  if (c.xcode === false) return r(false, 'No encuentro Xcode. Instálalo desde la App Store y ejecuta «sudo xcode-select -s /Applications/Xcode.app».', esExpo ? 'eas-nube' : undefined)
  if (motor === 'eas-local' && !esExpo) return r(false, 'EAS necesita un proyecto Expo: este es React Native sin Expo. Usa xcodebuild.', 'xcode')
  return r(true)
}

export const MOTORES: readonly IdMotor[] = ['eas-local', 'gradle', 'eas-nube', 'xcode']
export const PLATAFORMAS: readonly Plataforma[] = ['android', 'ios']

export function matrizMotores(c: ContextoMotores): DisponibilidadMotor[] {
  return PLATAFORMAS.flatMap((p) => MOTORES.filter((m) => (p === 'android' ? m !== 'xcode' : m !== 'gradle')).map((m) => disponibilidadMotor(m, p, c)))
}

/** Formatos que admite un motor para una plataforma. */
export function formatosDe(plataforma: Plataforma, _motor: IdMotor): Formato[] {
  return plataforma === 'android' ? ['apk', 'aab'] : ['ios-simulador', 'ios-interna', 'ios-tienda']
}

/** Motor por defecto en este sistema: el primero disponible en orden de preferencia (local antes que nube). */
export function motorPreferido(plataforma: Plataforma, c: ContextoMotores): IdMotor | undefined {
  const orden: IdMotor[] = plataforma === 'android' ? ['eas-local', 'gradle', 'eas-nube'] : ['eas-local', 'xcode', 'eas-nube']
  return orden.find((m) => disponibilidadMotor(m, plataforma, c).disponible)
}

/** Valida una configuración que llega de fuera (interfaz, IA o celular). Devuelve el motivo si no vale. */
export function motivoConfigInvalida(c: ConfigCompilacion, ctx: ContextoMotores): string | undefined {
  if (!PLATAFORMAS.includes(c.plataforma)) return 'Plataforma no válida (android o ios).'
  if (!MOTORES.includes(c.motor)) return 'Motor no válido.'
  if (!ID_ENTORNO.test(c.entorno)) return 'Entorno no válido.'
  if (!formatosDe(c.plataforma, c.motor).includes(c.formato)) return `El formato ${c.formato} no es de ${c.plataforma}.`
  const d = disponibilidadMotor(c.motor, c.plataforma, ctx)
  if (!d.disponible) return d.motivo
  if (c.variante && c.variante !== 'release' && c.variante !== 'debug') return 'Variante no válida (release o debug).'
  if (c.ip !== undefined && !/^(\d{1,3}\.){3}\d{1,3}$/.test(c.ip)) return 'La IP no es una IPv4 válida.'
  if (c.perfilBase !== undefined && (!c.perfilBase || c.perfilBase === PERFIL_TEMPORAL || c.perfilBase.length > 64)) return 'Perfil base no válido.'
  if (c.app.split(/[\\/]/).includes('..')) return 'Carpeta de la app no válida.'
  return undefined
}

// ───────────────────────────── Secretos ─────────────────────────────

/** Variables cuyo valor se enmascara en la interfaz y en los logs (KEY, SECRET, TOKEN, PASSWORD). */
export const esClaveSecreta = (clave: string): boolean => /KEY|SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE/i.test(clave)
export const MASCARA = '••••••'
export const enmascarar = (clave: string, valor: string): string => (esClaveSecreta(clave) && valor ? MASCARA : valor)

/** Copia de un objeto (perfil de eas.json) con los valores de `env` secretos enmascarados. */
export function perfilEnmascarado(perfil: Record<string, unknown>): Record<string, unknown> {
  const env = perfil.env && typeof perfil.env === 'object' ? (perfil.env as Record<string, unknown>) : undefined
  if (!env) return { ...perfil }
  return { ...perfil, env: Object.fromEntries(Object.entries(env).map(([k, v]) => [k, typeof v === 'string' ? enmascarar(k, v) : v])) }
}

/**
 * Tapa en un texto (salida de la terminal, log) los valores secretos conocidos. Los valores de menos de 6 caracteres no se buscan
 * (taparían palabras normales).
 */
export function taparValores(texto: string, valores: readonly string[]): string {
  let t = texto
  for (const v of valores) if (v.length >= 6 && t.includes(v)) t = t.split(v).join(MASCARA)
  return t
}

// ───────────────────────────── Artefactos ─────────────────────────────

const limpio = (s: string, max = 60): string =>
  s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\w.-]+/g, '_')
    .replace(/^[._]+|_+$/g, '')
    .slice(0, max) || 'app'

export function sello(fecha: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${fecha.getFullYear()}${p(fecha.getMonth() + 1)}${p(fecha.getDate())}-${p(fecha.getHours())}${p(fecha.getMinutes())}${p(fecha.getSeconds())}`
}

/** `<app>/<plataforma>/<app>-<entorno>-<version>(<build>)-<fecha>.<ext>` (relativo a la carpeta de artefactos). */
export function rutaArtefacto(d: { app: string; plataforma: Plataforma; entorno: string; formato: Formato; version?: InfoVersion; variante?: Variante; fecha: Date }): string {
  const app = limpio(d.app)
  const build = d.plataforma === 'android' ? d.version?.versionCode : d.version?.buildNumber
  const version = `${limpio(d.version?.version ?? '0.0.0', 24)}${build !== undefined && build !== '' ? `(${limpio(String(build), 12)})` : ''}`
  const variante = d.variante === 'debug' ? '-debug' : ''
  return `${app}/${d.plataforma}/${app}-${limpio(d.entorno, 32)}${variante}-${version}-${sello(d.fecha)}.${EXTENSION_FORMATO[d.formato]}`
}

// ───────────────────────────── Tiempo estimado ─────────────────────────────

/** Mediana de la duración de las compilaciones con éxito parecidas (mismo proyecto, app, plataforma, motor y formato). */
export function estimarDuracion(historial: readonly Compilacion[], c: ConfigCompilacion): number | undefined {
  const tiempos = historial
    .filter((h) => h.estado === 'exito' && h.duracionMs && h.config.proyectoId === c.proyectoId && h.config.app === c.app && h.config.plataforma === c.plataforma && h.config.motor === c.motor && h.config.formato === c.formato)
    .slice(0, 10)
    .map((h) => h.duracionMs!)
    .sort((a, b) => a - b)
  if (!tiempos.length) return undefined
  const m = Math.floor(tiempos.length / 2)
  return tiempos.length % 2 ? tiempos[m] : Math.round((tiempos[m - 1]! + tiempos[m]!) / 2)
}

/** Mediana de los pasos del compilador (tareas de Gradle…) de las compilaciones con éxito parecidas (mismos criterios que la duración). */
export function estimarTareas(historial: readonly Compilacion[], c: ConfigCompilacion): number | undefined {
  const n = historial
    .filter((h) => h.estado === 'exito' && h.tareas && h.config.proyectoId === c.proyectoId && h.config.app === c.app && h.config.plataforma === c.plataforma && h.config.motor === c.motor && h.config.formato === c.formato && h.config.variante === c.variante)
    .slice(0, 10)
    .map((h) => h.tareas!)
    .sort((a, b) => a - b)
  if (!n.length) return undefined
  const m = Math.floor(n.length / 2)
  return n.length % 2 ? n[m] : Math.round((n[m - 1]! + n[m]!) / 2)
}

/**
 * Peso de cada fase en la barra (lo que suele durar en una compilación típica): «Compilar» se lleva casi todo, así la barra no se
 * queda en el 50 % durante los minutos de Gradle. Por motor suman 100.
 */
export const PESO_FASE: Record<IdFase, number> = { preparar: 4, dependencias: 14, prebuild: 8, firmar: 3, compilar: 64, empaquetar: 7, subir: 10, nube: 76, descargar: 10 }
/** Duración típica de cada fase (s): sin otra señal, la barra avanza dentro de la fase con una curva que se acerca al final sin llegar. */
const TIPICO_FASE_S: Record<IdFase, number> = { preparar: 20, dependencias: 90, prebuild: 45, firmar: 15, compilar: 300, empaquetar: 30, subir: 60, nube: 600, descargar: 30 }
/** Pasos de Gradle típicos de una app de React Native: escala de la curva cuando aún no hay historial. */
const TAREAS_TIPICAS = 450

type DatosProgreso = Pick<Compilacion, 'config' | 'fase' | 'estado' | 'inicio' | 'fin' | 'estimadoMs' | 'inicioFase' | 'tareas' | 'tareasEstimadas' | 'descarga'>

/** Avance 0–1 dentro de la fase actual: descarga real, pasos del compilador (contra la compilación anterior) o tiempo en la fase. */
export function avanceEnFase(c: DatosProgreso, ahora: number): number {
  if (!c.fase) return 0
  if (c.fase === 'descargar' && c.descarga !== undefined) return Math.min(1, Math.max(0, c.descarga))
  if (c.fase === 'compilar' && c.tareas) return c.tareasEstimadas ? Math.min(0.97, c.tareas / c.tareasEstimadas) : 0.92 * (1 - Math.exp(-c.tareas / TAREAS_TIPICAS))
  if (c.inicioFase === undefined) return 0.5 // registro de antes de medir por fase: la mitad, como antes
  const s = Math.max(0, ahora - c.inicioFase) / 1000
  return 0.9 * (1 - Math.exp(-s / TIPICO_FASE_S[c.fase]))
}

/**
 * Progreso 0–1: fases con su peso, avance real dentro de la actual (`avanceEnFase`) y, si hay historial, el tiempo estimado (sin
 * pasar del final de la fase actual). Nunca llega al 100 % hasta terminar con éxito. Lo terminado sin éxito se mide a su hora de fin.
 */
export function progreso(c: DatosProgreso, ahora: number): number {
  if (c.estado === 'exito') return 1
  if (c.estado === 'en-cola' || !c.fase) return 0
  const t = ESTADOS_ACTIVOS.has(c.estado) ? ahora : (c.fin ?? ahora)
  const fases = FASES_MOTOR[c.config.motor]
  const pesos = fases.map((f) => PESO_FASE[f])
  const total = pesos.reduce((a, b) => a + b, 0)
  const i = Math.max(0, fases.indexOf(c.fase))
  const antes = pesos.slice(0, i).reduce((a, b) => a + b, 0) / total
  const peso = pesos[i]! / total
  let p = antes + peso * avanceEnFase(c, t)
  if (c.estimadoMs && c.inicio !== undefined) p = Math.max(p, Math.min((t - c.inicio) / c.estimadoMs, antes + peso * 0.95))
  return Math.min(0.99, p)
}

/** Tiempo que falta según el historial (`estimadoMs`), o `undefined` si no hay estimación o ya se pasó. */
export function restanteMs(c: Pick<Compilacion, 'estado' | 'inicio' | 'estimadoMs'>, ahora: number): number | undefined {
  if (!ESTADOS_ACTIVOS.has(c.estado) || !c.estimadoMs || c.inicio === undefined) return undefined
  const r = c.estimadoMs - (ahora - c.inicio)
  return r > 5000 ? r : undefined
}

/** Porcentaje entero para mostrar (0–100). */
export const porcentaje = (p: number): number => Math.round(Math.min(1, Math.max(0, p)) * 100)

export function duracionTexto(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s} s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} min ${String(s % 60).padStart(2, '0')} s`
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`
}

export function tamanoTexto(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const u = ['KB', 'MB', 'GB', 'TB']
  let v = bytes / 1024
  let i = 0
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024
    i++
  }
  return `${v >= 100 ? Math.round(v) : v.toFixed(1).replace('.', ',')} ${u[i]}`
}

// ───────────────────────────── Notas de la versión ─────────────────────────────

/** Idioma de las notas: la etiqueta que pide Play Console (`<es-419>…</es-419>`). */
export const IDIOMA_NOTAS = 'es-419'
/** Tope de Play Console para las notas de una versión, por idioma. */
export const MAX_NOTAS = 500
/** Commits que se guardan con las notas y se le pasan al modelo, como mucho. */
export const MAX_COMMITS_NOTAS = 60
/** Lo que se pone cuando ningún cambio se nota desde fuera (refactors, pruebas, dependencias…). */
export const NOTAS_GENERICAS = '• Mejoras de rendimiento y corrección de errores.'

/** Las notas tal como se pegan en Play Console: el texto dentro de la etiqueta del idioma. */
export function notasPlayStore(texto: string): string {
  return `<${IDIOMA_NOTAS}>\n${texto}\n</${IDIOMA_NOTAS}>`
}

/** Recorta por líneas enteras hasta caber en `MAX_NOTAS`; si ni la primera cabe, por palabras. */
function ajustarNotas(texto: string): string {
  if (texto.length <= MAX_NOTAS) return texto
  let salida = ''
  for (const linea of texto.split('\n')) {
    const siguiente = salida ? `${salida}\n${linea}` : linea
    if (siguiente.length > MAX_NOTAS) break
    salida = siguiente
  }
  if (salida.trim()) return salida.trimEnd()
  const corte = texto.slice(0, MAX_NOTAS - 1)
  return `${corte.slice(0, Math.max(corte.lastIndexOf(' '), MAX_NOTAS - 80)).trimEnd()}…`
}

/** Deja listo lo que redactó el modelo: sin la etiqueta del idioma ni vallas de código que haya añadido, y dentro del tope de Play Console. */
export function limpiarNotas(texto: string): string {
  const limpio = texto
    .replace(/```[\w-]*/g, '')
    .replace(/<\/?[a-z]{2,3}(-[A-Za-z0-9]{2,4})?>/g, '')
    .split('\n')
    .map((l) => l.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return ajustarNotas(limpio)
}

const TIPO_COMMIT = /^\s*(feat|fix|perf|revert|chore|docs|style|refactor|test|tests|build|ci)(\([^)]*\))?!?:\s*/i
const TIPOS_INTERNOS = ['chore', 'docs', 'style', 'refactor', 'test', 'tests', 'build', 'ci']

/**
 * Notas sin modelo: los títulos de los commits en limpio (sin el prefijo `feat(x):` ni la referencia `(#12)`), uno por línea y sin repetir.
 * Los commits internos (`chore`, `test`, `ci`…) se omiten; si no queda nada, `NOTAS_GENERICAS`.
 */
export function notasDeCommits(titulos: readonly string[]): string {
  const vistos = new Set<string>()
  const lineas: string[] = []
  for (const t of titulos) {
    const tipo = TIPO_COMMIT.exec(t)?.[1]?.toLowerCase()
    if (tipo && TIPOS_INTERNOS.includes(tipo)) continue
    const limpio = t
      .replace(TIPO_COMMIT, '')
      .replace(/\s*\(#\d+\)\s*$/, '')
      .replace(/\s+/g, ' ')
      .trim()
    const clave = limpio.toLowerCase()
    if (!limpio || vistos.has(clave)) continue
    vistos.add(clave)
    lineas.push(`• ${limpio[0]!.toUpperCase()}${limpio.slice(1)}`)
  }
  return lineas.length ? ajustarNotas(lineas.join('\n')) : NOTAS_GENERICAS
}

/**
 * La compilación anterior con la que se comparan los cambios: la última que terminó bien de la misma app y plataforma, en otro commit y con
 * OTRA versión (antes la del mismo entorno: lo publicado se compara con lo publicado); si ninguna tiene otra versión, la última en otro commit.
 */
export function compilacionBase(actual: Compilacion, historial: readonly Compilacion[]): Compilacion | undefined {
  const commit = actual.git?.commit
  if (!commit) return undefined
  const antes = historial
    .filter(
      (c) =>
        c.id !== actual.id &&
        c.estado === 'exito' &&
        c.creada < actual.creada &&
        !!c.git?.commit &&
        c.git.commit !== commit &&
        c.config.proyectoId === actual.config.proyectoId &&
        c.config.app === actual.config.app &&
        c.config.plataforma === actual.config.plataforma
    )
    .sort((a, b) => b.creada - a.creada)
  const version = actual.version?.version
  const otraVersion = version ? antes.filter((c) => !!c.version?.version && c.version.version !== version) : []
  return otraVersion.find((c) => c.config.entorno === actual.config.entorno) ?? otraVersion[0] ?? antes[0]
}

// ───────────────────────────── Almacenamiento (categorías) ─────────────────────────────

export type IdCategoria =
  | 'artefactos'
  | 'logs'
  | 'trabajo'
  | 'gradle-caches'
  | 'gradle-daemon'
  | 'gradle-wrapper'
  | 'npm'
  | 'yarn'
  | 'pnpm'
  | 'bun'
  | 'metro'
  | 'proyectos-js'
  | 'android-build-cache'
  | 'proyectos-android'
  | 'xcode-derived'
  | 'xcode-archives'
  | 'cocoapods'
  | 'simuladores'

export interface CategoriaAlmacen {
  id: IdCategoria
  grupo: 'modulo' | 'gradle' | 'javascript' | 'android' | 'macos'
  nombre: string
  descripcion: string
  bytes: number
  /** Se limpia con un comando (pnpm store prune, simctl) en vez de borrar carpetas. */
  comando?: string
  disponible: boolean
}

export interface ElementoLimpieza {
  categoria: IdCategoria
  ruta: string
  bytes: number
  descripcion: string
}

export interface ResultadoLimpieza {
  liberado: number
  borrados: ElementoLimpieza[]
  errores: string[]
}

// ───────────────────────────── Dispositivos y diagnóstico ─────────────────────────────

export interface DispositivoInstalable {
  serie: string
  nombre: string
  plataforma: Plataforma
  conexion: 'usb' | 'wifi' | 'emulador' | 'simulador' | 'dispositivo'
  listo: boolean
  estado: string
  ayuda?: string
}

export type ResultadoInstalar =
  | { ok: true; mensaje: string; paquete?: string }
  | { ok: false; mensaje: string; codigo?: 'conflicto-firma' | 'sin-dispositivo' | 'sin-herramienta' | 'sin-artefacto'; paquete?: string }

export type EstadoComprobacion = 'ok' | 'aviso' | 'error' | 'omitida'
export interface Comprobacion {
  id: string
  grupo: 'herramientas' | 'android' | 'ios' | 'recursos' | 'eas'
  nombre: string
  estado: EstadoComprobacion
  detalle: string
  /** Qué hacer, en este sistema. */
  solucion?: string
  /** Comando exacto (para copiar o abrir en una terminal de Odesk). Nunca se ejecuta solo. */
  comando?: string
}

export interface EstadoGradleBloque {
  aplicado: boolean
  archivo: string
  contenido?: string
  /** Memoria sugerida según la RAM total y los núcleos de este equipo. */
  sugerido?: AjustesGradle
  ramTotal?: number
}

export interface EstadoAlmacenamiento {
  categorias: CategoriaAlmacen[]
  carpetaTrabajo: string
  carpetaArtefactos: string
  libreTrabajo: number
  libreArtefactos: number
  /** La carpeta de trabajo está en RAM (tmpfs): no se compila ahí. */
  trabajoEnRam: boolean
}

// ───────────────────────────── Contrato IPC ─────────────────────────────

export interface OperacionesCompilaciones {
  opciones: { entrada: { proyectoId: string; app?: string }; salida: OpcionesProyecto }
  resumen: { entrada: { config: ConfigCompilacion }; salida: ResumenCompilacion }
  iniciar: { entrada: { config: ConfigCompilacion; ignorarAvisos?: boolean }; salida: ResultadoIniciar }
  recompilar: { entrada: { id: string }; salida: ResultadoIniciar }
  cancelar: { entrada: { id: string }; salida: { ok: boolean } }
  estado: { entrada: Record<string, never>; salida: Compilacion[] }
  historial: { entrada: { proyectoId?: string; limite?: number }; salida: Compilacion[] }
  log: { entrada: { id: string; lineas?: number }; salida: { texto: string; ruta: string } }
  adjuntar: { entrada: { id: string; cols: number; rows: number }; salida: { texto: string; fin: number } }
  escribir: { entrada: { id: string; datos: string }; salida: void }
  redimensionar: { entrada: { id: string; cols: number; rows: number }; salida: void }
  entornos: { entrada: { proyectoId: string; app: string }; salida: Entorno[] }
  guardarEntorno: { entrada: { proyectoId: string; app: string; entorno: Entorno }; salida: Entorno[] }
  eliminarEntorno: { entrada: { proyectoId: string; app: string; id: string }; salida: Entorno[] }
  variables: { entrada: { proyectoId: string; app: string; entorno: string }; salida: { variables: Variable[]; archivo: string; existe: boolean; enGitignore: boolean } }
  guardarVariables: { entrada: { proyectoId: string; app: string; entorno: string; variables: Variable[] }; salida: { ok: true } }
  fijar: { entrada: { id: string; fijada: boolean }; salida: Compilacion }
  /** Notas de la versión de una compilación terminada: las devuelve si ya están; si no (o con `regenerar`), las redacta y las guarda. */
  notas: { entrada: { id: string; regenerar?: boolean }; salida: Compilacion }
  borrar: { entrada: { ids: string[]; modo?: 'papelera' | 'borrar' }; salida: ResultadoLimpieza }
  quitarDelHistorial: { entrada: { ids: string[] }; salida: { ok: true } }
  mostrarArtefacto: { entrada: { id: string }; salida: void }
  ajustes: { entrada: Record<string, never>; salida: AjustesCompilaciones }
  guardarAjustes: { entrada: { ajustes: Partial<AjustesCompilaciones> }; salida: AjustesCompilaciones }
  elegirCarpeta: { entrada: { para: 'artefactos' | 'trabajo' }; salida: string | null }
  almacenamiento: { entrada: Record<string, never>; salida: EstadoAlmacenamiento }
  previaLimpieza: { entrada: { categorias: IdCategoria[] }; salida: ElementoLimpieza[] }
  limpiar: { entrada: { categorias: IdCategoria[]; modo: 'papelera' | 'borrar' }; salida: ResultadoLimpieza }
  gradleBloque: { entrada: { aplicar?: boolean }; salida: EstadoGradleBloque }
  dispositivos: { entrada: { plataforma?: Plataforma }; salida: { dispositivos: DispositivoInstalable[]; ayuda?: string } }
  instalar: { entrada: { id: string; dispositivo: string; abrir?: boolean; desinstalarAntes?: boolean }; salida: ResultadoInstalar }
  diagnostico: { entrada: { proyectoId?: string; app?: string }; salida: Comprobacion[] }
  keystores: { entrada: Record<string, never>; salida: KeystorePublico[] }
  guardarKeystore: { entrada: { id?: string; nombre: string; ruta: string; alias: string; claveAlmacen?: string; claveLlave?: string }; salida: KeystorePublico[] }
  eliminarKeystore: { entrada: { id: string }; salida: KeystorePublico[] }
  elegirKeystore: { entrada: Record<string, never>; salida: string | null }
  comprobarBackend: { entrada: { url: string }; salida: { ok: boolean; detalle: string } }
}
export type NombreOperacionCompilaciones = keyof OperacionesCompilaciones

export type EventoCompilaciones = { tipo: 'compilacion'; compilacion: Compilacion } | { tipo: 'quitada'; id: string } | { tipo: 'ajustes'; ajustes: AjustesCompilaciones }
export interface DatosCompilacion {
  id: string
  datos: string
  fin: number
}
