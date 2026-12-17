/**
 * Módulo Videos: tutoriales profesionales de cualquier aplicación (Android, web, escritorio o un video importado) con narración,
 * capas visuales (pasos, título, subtítulo, marco, anillo en cada toque) y exportación a MP4. Tipos y contrato del canal
 * `videos:operar` (lo usan la interfaz, las herramientas `video_*` del MCP y el celular). Sin dependencias: la app móvil copia este
 * archivo tal cual (`terminal-desk-mobile/src/escritorio/videos.ts`). Ver `docs/videos.md`.
 */

// ── Orígenes de grabación ─────────────────────────────────────────────────────────────────────────────

/** De dónde sale un clip. `ios` queda reservado: la interfaz `OrigenGrabacion` ya lo admite, falta su implementación. */
export type TipoOrigen = 'android' | 'web' | 'escritorio' | 'archivo' | 'ios'
export const ORIGENES_DISPONIBLES: readonly TipoOrigen[] = ['android', 'web', 'escritorio', 'archivo']
export const NOMBRE_ORIGEN: Record<TipoOrigen, string> = { android: 'Android', web: 'Web', escritorio: 'Escritorio', archivo: 'Archivo importado', ios: 'iPhone' }

/** Marco visual alrededor del clip; `auto` = el que corresponde al origen. */
export type TipoMarco = 'celular' | 'navegador' | 'ventana' | 'ninguno'
export const MARCO_DE_ORIGEN: Record<TipoOrigen, TipoMarco> = { android: 'celular', ios: 'celular', web: 'navegador', escritorio: 'ventana', archivo: 'ninguno' }

/** Tamaños de ventana del navegador para grabar web. */
export type PresetWeb = 'escritorio' | 'tablet' | 'celular'
export const PRESETS_WEB: Record<PresetWeb, { ancho: number; alto: number; escala: number; movil: boolean; nombre: string }> = {
  escritorio: { ancho: 1440, alto: 900, escala: 1, movil: false, nombre: 'Escritorio (1440×900)' },
  tablet: { ancho: 820, alto: 1180, escala: 2, movil: true, nombre: 'Tablet (820×1180)' },
  celular: { ancho: 390, alto: 844, escala: 3, movil: true, nombre: 'Celular (390×844)' }
}

export type ConfigOrigen =
  | { tipo: 'android'; serie?: string }
  | { tipo: 'web'; url: string; preset?: PresetWeb; ancho?: number; alto?: number; navegadorId?: number }
  | { tipo: 'escritorio'; fuenteId: string }
  | { tipo: 'archivo'; ruta: string }

/** Lo que pasa durante una grabación. Coordenadas normalizadas 0..1 sobre el fotograma del clip; `ms` desde el inicio del clip. */
export type TipoEvento = 'toque' | 'clic' | 'deslizar' | 'tecla' | 'texto' | 'marcador'
export interface EventoClip {
  tipo: TipoEvento
  ms: number
  x?: number
  y?: number
  x2?: number
  y2?: number
  /** Texto del marcador o tecla pulsada. El texto escrito NUNCA se guarda (puede ser una contraseña). */
  etiqueta?: string
  /** `herramienta`: lo hizo la IA o la app (coordenadas exactas); `manual`: la persona (leído del dispositivo o del sistema). */
  fuente: 'herramienta' | 'manual'
}

/** Intervalo del clip con información sensible (se escribió una contraseña o un valor de credencial): se difumina al montar. */
export interface IntervaloSensible {
  desdeMs: number
  hastaMs: number
  motivo: string
}

export interface Clip {
  id: string
  origen: TipoOrigen
  nombre: string
  creado: number
  /** Archivo normalizado (fotogramas constantes), relativo a la carpeta de clips del video. */
  archivo: string
  ancho: number
  alto: number
  fps: number
  fotogramas: number
  duracionMs: number
  /** Huella del archivo normalizado (tamaño + fecha): parte de la caché de cada tramo. */
  huella: string
  marco: TipoMarco
  /** Texto para el marco (URL de la página o título de la ventana). */
  rotulo?: string
  dispositivo?: { serie?: string; modelo?: string; anchoPantalla?: number; altoPantalla?: number }
  eventos: EventoClip[]
  sensibles: IntervaloSensible[]
  /** Uniones de clips encadenados (Android corta cada 180 s): ms donde empieza cada parte. */
  uniones?: number[]
  avisos: string[]
}

// ── Guion ─────────────────────────────────────────────────────────────────────────────────────────────

/** `kokoro`: servicio Kokoro-FastAPI propio (`KOKORO_URL`); `azure`: Azure Speech en línea; `piper`: sin conexión, en este equipo. */
export type ProveedorVoz = 'kokoro' | 'azure' | 'piper'
export interface ConfigVoz {
  proveedor: ProveedorVoz
  /** Nombre de la voz del proveedor (`em_alex`, `es-MX-JorgeNeural`, `es_MX-ald-medium`…). */
  voz: string
  /** 0,5–2 (1 = normal). */
  velocidad: number
}

export interface Toque {
  /** Tiempo dentro del clip (ms). */
  ms: number
  x: number
  y: number
}

export interface Tramo {
  id: string
  clip: string
  inicioMs: number
  finMs: number
  /** 0,25–4. */
  velocidad: number
  narracion: string
  /** Sin definir = la narración; cadena vacía = sin subtítulo. */
  subtitulo?: string
  /** `auto` = los toques y clics registrados del clip dentro del recorte; lista = solo esos. */
  toques: 'auto' | Toque[]
}

export interface Paso {
  id: string
  titulo: string
  tramos: Tramo[]
}

export interface Tarjeta {
  titulo: string
  subtitulo?: string
  narracion?: string
  duracionMs: number
}

export type Formato = 'horizontal' | 'vertical'

export interface Guion {
  version: 1
  titulo: string
  /** Lado largo × lado corto; el formato decide la orientación. Por defecto 2560×1440 a 30 fps. */
  resolucion: { ancho: number; alto: number; fps: number }
  voz: ConfigVoz
  tema: string
  /** `auto`: el del origen de cada clip. */
  marco: TipoMarco | 'auto'
  portada?: Tarjeta
  cierre?: Tarjeta
  musica?: { archivo: string; volumen: number }
  transicionMs: number
  pasos: Paso[]
}

export const RESOLUCIONES: readonly { ancho: number; alto: number; nombre: string }[] = [
  { ancho: 3840, alto: 2160, nombre: '4K (2160p)' },
  { ancho: 2560, alto: 1440, nombre: '1440p' },
  { ancho: 1920, alto: 1080, nombre: '1080p' },
  { ancho: 1280, alto: 720, nombre: '720p' }
]
export const FPS_VALIDOS: readonly number[] = [24, 25, 30, 50, 60]

/** Voz del narrador de los videos nuevos (y de «Escuchar» sin voz): Alex, de Kokoro. Los videos ya creados conservan la suya. */
export const VOZ_POR_DEFECTO: ConfigVoz = { proveedor: 'kokoro', voz: 'em_alex', velocidad: 1 }

export function guionVacio(titulo: string, tema = 'oscuro'): Guion {
  return {
    version: 1,
    titulo,
    resolucion: { ancho: 2560, alto: 1440, fps: 30 },
    voz: { ...VOZ_POR_DEFECTO },
    tema,
    marco: 'auto',
    portada: { titulo, duracionMs: 3000 },
    cierre: { titulo: 'Gracias por ver', duracionMs: 3000 },
    transicionMs: 400,
    pasos: []
  }
}

// ── Voces ─────────────────────────────────────────────────────────────────────────────────────────────

export interface VozDisponible {
  proveedor: ProveedorVoz
  id: string
  nombre: string
  idioma: string
  genero: 'masculina' | 'femenina'
}

/**
 * Todas las voces permitidas, en un solo sitio: la interfaz, la validación del guion y de «crear», y las herramientas de la IA salen de
 * aquí. Para añadir una voz de Kokoro basta una línea (ids de `VOICES.md` de Kokoro-82M: la primera letra es el idioma —`e` español—
 * y la segunda el género —`m`/`f`—; el servicio tiene que tenerla).
 */
export const VOCES: readonly VozDisponible[] = [
  { proveedor: 'kokoro', id: 'em_alex', nombre: 'Hombre (Alex)', idioma: 'es', genero: 'masculina' },
  { proveedor: 'kokoro', id: 'ef_dora', nombre: 'Mujer (Dora)', idioma: 'es', genero: 'femenina' },
  { proveedor: 'azure', id: 'es-MX-JorgeNeural', nombre: 'Jorge (México)', idioma: 'es-MX', genero: 'masculina' },
  { proveedor: 'azure', id: 'es-MX-DaliaNeural', nombre: 'Dalia (México)', idioma: 'es-MX', genero: 'femenina' },
  { proveedor: 'azure', id: 'es-ES-AlvaroNeural', nombre: 'Álvaro (España)', idioma: 'es-ES', genero: 'masculina' },
  { proveedor: 'azure', id: 'es-ES-ElviraNeural', nombre: 'Elvira (España)', idioma: 'es-ES', genero: 'femenina' },
  { proveedor: 'azure', id: 'es-US-AlonsoNeural', nombre: 'Alonso (EE. UU.)', idioma: 'es-US', genero: 'masculina' },
  { proveedor: 'azure', id: 'es-AR-TomasNeural', nombre: 'Tomás (Argentina)', idioma: 'es-AR', genero: 'masculina' },
  { proveedor: 'azure', id: 'es-CO-GonzaloNeural', nombre: 'Gonzalo (Colombia)', idioma: 'es-CO', genero: 'masculina' },
  { proveedor: 'piper', id: 'es_MX-ald-medium', nombre: 'Ald (México, sin conexión)', idioma: 'es-MX', genero: 'masculina' },
  { proveedor: 'piper', id: 'es_ES-davefx-medium', nombre: 'Davefx (España, sin conexión)', idioma: 'es-ES', genero: 'masculina' },
  { proveedor: 'piper', id: 'es_ES-sharvard-medium', nombre: 'Sharvard (España, sin conexión)', idioma: 'es-ES', genero: 'masculina' }
]
/** Voz de respaldo sin conexión para cada voz en línea (mismo género y, si hay, mismo país). */
export function vozRespaldo(voz: string): string {
  const v = VOCES.find((x) => x.id === voz)
  const piper = VOCES.filter((x) => x.proveedor === 'piper')
  return (piper.find((x) => v && x.idioma === v.idioma && x.genero === v.genero) ?? piper.find((x) => v && x.genero === v.genero) ?? piper[0]!).id
}

// ── Temas ─────────────────────────────────────────────────────────────────────────────────────────────

export interface Tema {
  id: string
  nombre: string
  colores: {
    fondo1: string
    fondo2: string
    acento: string
    texto: string
    textoSuave: string
    subtituloFondo: string
    marco: string
  }
  tipografia: { familia: string; pesoTitulo: number }
  /** Ruta de una imagen (PNG/SVG/JPG) en este equipo; se copia a la carpeta de temas. */
  logo?: string
  incluido?: boolean
}

export const TEMAS_INCLUIDOS: readonly Tema[] = [
  {
    id: 'oscuro',
    nombre: 'Oscuro',
    incluido: true,
    colores: { fondo1: '#0b1220', fondo2: '#1e293b', acento: '#38bdf8', texto: '#ffffff', textoSuave: '#cbd5e1', subtituloFondo: 'rgba(2,6,23,0.78)', marco: '#0a0a0a' },
    tipografia: { familia: 'Inter', pesoTitulo: 800 }
  },
  {
    id: 'claro',
    nombre: 'Claro',
    incluido: true,
    colores: { fondo1: '#f8fafc', fondo2: '#e2e8f0', acento: '#2563eb', texto: '#0f172a', textoSuave: '#475569', subtituloFondo: 'rgba(15,23,42,0.82)', marco: '#111827' },
    tipografia: { familia: 'Inter', pesoTitulo: 800 }
  },
  {
    id: 'violeta',
    nombre: 'Violeta',
    incluido: true,
    colores: { fondo1: '#1e1035', fondo2: '#3b1d6e', acento: '#f472b6', texto: '#ffffff', textoSuave: '#e9d5ff', subtituloFondo: 'rgba(20,8,40,0.8)', marco: '#0a0a0a' },
    tipografia: { familia: 'Inter', pesoTitulo: 800 }
  }
]

// ── Videos, trabajos y exportaciones ──────────────────────────────────────────────────────────────────

export interface Exportacion {
  id: string
  videoId: string
  ruta: string
  formato: Formato
  ancho: number
  alto: number
  duracionMs: number
  bytes: number
  creada: number
  /** Comprobaciones al terminar: duración de audio y video y sonoridad integrada. */
  medidas?: { videoMs: number; audioMs: number; lufs: number }
}

export interface Video {
  id: string
  proyectoId: string
  titulo: string
  creado: number
  actualizado: number
  guion: Guion
  clips: Clip[]
  exportaciones: Exportacion[]
}

export type EstadoVideo = 'vacio' | 'con-clips' | 'listo' | 'generando' | 'exportado' | 'error'
export interface ResumenVideo {
  id: string
  proyectoId: string
  titulo: string
  actualizado: number
  pasos: number
  clips: number
  estado: EstadoVideo
  /** Duración de la última exportación. */
  duracionMs?: number
  ultimaExportacion?: Exportacion
}

export type EtapaTrabajo = 'preparar' | 'voz' | 'capas' | 'tramos' | 'union' | 'audio' | 'final' | 'comprobar'
export const NOMBRE_ETAPA: Record<EtapaTrabajo, string> = {
  preparar: 'Preparando',
  voz: 'Voz',
  capas: 'Capas',
  tramos: 'Tramos',
  union: 'Unión',
  audio: 'Audio',
  final: 'Codificación final',
  comprobar: 'Comprobación'
}
export type EstadoTrabajo = 'cola' | 'en-curso' | 'terminado' | 'error' | 'cancelado'

export interface Trabajo {
  id: string
  videoId: string
  titulo: string
  proyectoId: string
  formato: Formato
  estado: EstadoTrabajo
  etapa?: EtapaTrabajo
  /** 0..1 de la etapa actual y del total. */
  progresoEtapa: number
  progreso: number
  detalle?: string
  creado: number
  terminado?: number
  error?: string
  avisos: string[]
  exportacion?: Exportacion
}

export const esTrabajoActivo = (t: Pick<Trabajo, 'estado'>): boolean => t.estado === 'cola' || t.estado === 'en-curso'

// ── Grabación ─────────────────────────────────────────────────────────────────────────────────────────

export interface Grabacion {
  videoId: string
  origen: TipoOrigen
  inicio: number
  descripcion: string
  eventos: number
  marcadores: number
  partes: number
  /** La grabación tiene un problema (p. ej. el teléfono se desconectó): se muestra mientras dura. */
  aviso?: string
}

export interface DispositivoVideo {
  serie: string
  modelo: string
  estado: 'listo' | 'no-autorizado' | 'sin-permiso' | 'desconectado'
  ayuda?: string
}
export interface FuenteEscritorio {
  id: string
  nombre: string
  tipo: 'pantalla' | 'ventana'
  /** Miniatura PNG en base64 (data URL). */
  miniatura?: string
}
export interface OrigenesDisponibles {
  android: { dispositivos: DispositivoVideo[]; error?: string }
  web: { navegadores: { id: number; titulo: string; url: string }[] }
  escritorio: {
    sistema: 'x11' | 'wayland' | 'windows' | 'macos' | 'otro'
    /** Cómo se registran los clics del ratón en este sistema. */
    clics: 'automaticos' | 'solo-marcadores'
    nota?: string
    fuentes?: FuenteEscritorio[]
  }
}

// ── Ajustes y estado de la voz ────────────────────────────────────────────────────────────────────────

export interface AjustesVideos {
  /** Carpeta de exportación; vacío = `~/Vídeos/Odesk Code`. */
  carpetaExportacion: string
  cacheMaxMb: number
  /** La persona aceptó que el texto de la narración se envíe al servicio de voz en línea. */
  envioExternoAceptado: boolean
  /** Si el proveedor en línea falla, usar piper (avisando). */
  respaldoSinConexion: boolean
  azureRegion: string
  descargaMovilMaxMb: number
  /** Instalar (y mantener al día con cada versión de Odesk) la voz Kokoro en este equipo. «Quitar» la apaga. */
  kokoroAutomatico: boolean
}
export const AJUSTES_VIDEOS_POR_DEFECTO: AjustesVideos = {
  carpetaExportacion: '',
  cacheMaxMb: 20_480,
  envioExternoAceptado: false,
  respaldoSinConexion: true,
  azureRegion: 'eastus',
  descargaMovilMaxMb: 300,
  kokoroAutomatico: true
}

/**
 * La voz Kokoro instalada y arrancada por Odesk en este equipo (sin `KOKORO_URL`): sin Docker, sin servicio a la vista, solo en 127.0.0.1.
 * - `no-disponible`: este sistema no tiene los paquetes que hacen falta (`motivo` dice cuál y qué hacer).
 * - `instalando`: `paso` y `progreso` (0–1); `otroOdesk` si la instala otro Odesk abierto en este equipo.
 * - `instalada`: lista, se arranca sola al narrar; `en-marcha`: arrancada (`url`), se apaga sola tras un rato sin uso.
 * - `error`: la última instalación falló (`motivo`); se reintenta al narrar o con «Reintentar».
 */
export interface EstadoKokoroLocal {
  fase: 'no-disponible' | 'sin-instalar' | 'instalando' | 'instalada' | 'arrancando' | 'en-marcha' | 'error'
  automatico: boolean
  version: string
  carpeta: string
  paso?: string
  progreso?: number
  motivo?: string
  /** Lo que ocupa en disco ya instalada. */
  bytes?: number
  url?: string
  otroOdesk?: boolean
}

export interface EstadoVoz {
  /**
   * Servicio Kokoro: dirección en uso (`KOKORO_URL` o la de por defecto), si respondió a una consulta corta y por qué no, si está en
   * otra máquina (el texto sale del equipo: pide la misma aceptación que Azure) y si se manda clave (`KOKORO_API_KEY`).
   */
  kokoro: { url: string; responde: boolean; motivo?: string; externo: boolean; clave: boolean; local?: EstadoKokoroLocal }
  azure: { clave: boolean; region: string; aceptado: boolean }
  piper: { binario: boolean; voces: string[] }
}

export interface EstadoCache {
  bytes: number
  maxBytes: number
  carpeta: string
}

/** Lo que devuelve una vista previa: el tramo montado (con capas y voz) en MP4. */
export interface VistaPrevia {
  datos: Uint8Array
  duracionMs: number
  avisos: string[]
}

// ── Contrato `videos:operar` ──────────────────────────────────────────────────────────────────────────

export interface OperacionesVideos {
  listar: { entrada: { proyectoId?: string }; salida: ResumenVideo[] }
  /** `voz`: id de `VOCES` para el narrador; sin ella, `VOZ_POR_DEFECTO` (Alex). Una que no esté en la lista se rechaza. */
  crear: { entrada: { proyectoId: string; titulo: string; tema?: string; voz?: string }; salida: Video }
  obtener: { entrada: { id: string }; salida: Video }
  guardarGuion: { entrada: { id: string; guion: Guion }; salida: { video: Video; avisos: string[] } }
  eliminar: { entrada: { id: string }; salida: { ok: boolean } }
  quitarClip: { entrada: { id: string; clipId: string }; salida: Video }
  renombrarClip: { entrada: { id: string; clipId: string; nombre: string }; salida: Video }
  origenes: { entrada: { miniaturas?: boolean }; salida: OrigenesDisponibles }
  grabarIniciar: { entrada: { id: string; origen: ConfigOrigen }; salida: Grabacion }
  grabarDetener: { entrada: { id: string; descartar?: boolean }; salida: { clip?: Clip; video: Video } }
  marcar: { entrada: { etiqueta?: string; x?: number; y?: number }; salida: Grabacion }
  grabacion: { entrada: Record<string, never>; salida: Grabacion | null }
  importar: { entrada: { id: string; ruta?: string }; salida: { clip?: Clip; video: Video } }
  voces: { entrada: Record<string, never>; salida: { voces: VozDisponible[]; estado: EstadoVoz } }
  vozProbar: { entrada: { texto: string; voz?: ConfigVoz }; salida: { datos: Uint8Array; duracionMs: number; proveedor: ProveedorVoz; aviso?: string } }
  /** `clave: null` la quita; sin `clave` solo cambia la región. */
  vozClave: { entrada: { clave?: string | null; region?: string }; salida: EstadoVoz }
  aceptarEnvioExterno: { entrada: { aceptar: boolean }; salida: AjustesVideos }
  previa: { entrada: { id: string; tramoId: string; formato?: Formato }; salida: VistaPrevia }
  fotograma: { entrada: { id: string; clipId: string; ms: number }; salida: { datos: Uint8Array } }
  montar: { entrada: { id: string; formato?: Formato; resolucion?: { ancho: number; alto: number } }; salida: Trabajo }
  cancelar: { entrada: { trabajoId: string }; salida: { ok: boolean } }
  estado: { entrada: Record<string, never>; salida: Trabajo[] }
  exportaciones: { entrada: { id?: string }; salida: Exportacion[] }
  quitarExportacion: { entrada: { id: string; exportacionId: string; borrarArchivo?: boolean }; salida: Video }
  abrirCarpeta: { entrada: { ruta?: string }; salida: { ok: boolean } }
  elegirCarpetaExportacion: { entrada: Record<string, never>; salida: AjustesVideos }
  temas: { entrada: Record<string, never>; salida: Tema[] }
  guardarTema: { entrada: { tema: Tema }; salida: Tema[] }
  eliminarTema: { entrada: { id: string }; salida: Tema[] }
  elegirLogo: { entrada: Record<string, never>; salida: { ruta: string | null } }
  /** Música de fondo (se baja bajo la voz). Solo la interfaz del escritorio. */
  elegirMusica: { entrada: Record<string, never>; salida: { ruta: string | null } }
  ajustes: { entrada: Record<string, never>; salida: AjustesVideos }
  fijarAjustes: { entrada: Partial<AjustesVideos>; salida: AjustesVideos }
  /** La voz Kokoro de este equipo: instalar (o reintentar), cancelar la instalación o quitarla (libera el disco y deja de instalarse sola). */
  kokoroLocal: { entrada: { accion: 'instalar' | 'cancelar' | 'quitar' }; salida: EstadoVoz }
  cache: { entrada: Record<string, never>; salida: EstadoCache }
  vaciarCache: { entrada: Record<string, never>; salida: EstadoCache }
  /** Solo el celular (vía `MODULOS_REMOTOS`): la exportación en binario, con el tope de Ajustes. */
  descargar: { entrada: { exportacionId: string }; salida: { datos: Uint8Array; nombre: string; tipo: string; bytes: number; limite: number } }
}
export type NombreOperacionVideos = keyof OperacionesVideos

export type EventoVideos =
  | { tipo: 'video'; video: ResumenVideo }
  | { tipo: 'quitado'; id: string }
  | { tipo: 'trabajo'; trabajo: Trabajo }
  | { tipo: 'grabacion'; grabacion: Grabacion | null }
  | { tipo: 'ajustes'; ajustes: AjustesVideos }

// ── Utilidades puras compartidas ──────────────────────────────────────────────────────────────────────

export function duracionTexto(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  const m = Math.floor(s / 60)
  return `${m}:${String(s % 60).padStart(2, '0')}`
}

export function tamanoTexto(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

/** Estado que se muestra en la lista. */
export function estadoDeVideo(v: Pick<Video, 'clips' | 'guion' | 'exportaciones'>, generando: boolean, error?: boolean): EstadoVideo {
  if (generando) return 'generando'
  if (error) return 'error'
  if (v.exportaciones.length) return 'exportado'
  const tramos = v.guion.pasos.reduce((n, p) => n + p.tramos.length, 0)
  if (tramos > 0) return 'listo'
  return v.clips.length ? 'con-clips' : 'vacio'
}

export function resumirVideo(v: Video, generando = false, error = false): ResumenVideo {
  const ultima = [...v.exportaciones].sort((a, b) => b.creada - a.creada)[0]
  return {
    id: v.id,
    proyectoId: v.proyectoId,
    titulo: v.titulo,
    actualizado: v.actualizado,
    pasos: v.guion.pasos.length,
    clips: v.clips.length,
    estado: estadoDeVideo(v, generando, error),
    ...(ultima ? { duracionMs: ultima.duracionMs, ultimaExportacion: ultima } : {})
  }
}

/** Dimensiones de salida según el formato: horizontal = ancho×alto; vertical = alto×ancho. */
export function dimensionesSalida(res: { ancho: number; alto: number }, formato: Formato): { ancho: number; alto: number } {
  const largo = Math.max(res.ancho, res.alto)
  const corto = Math.min(res.ancho, res.alto)
  return formato === 'horizontal' ? { ancho: largo, alto: corto } : { ancho: corto, alto: largo }
}

export const nuevoId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
