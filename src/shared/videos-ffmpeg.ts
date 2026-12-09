import { ANILLO_MS, MUESTREO_AUDIO, aFotogramas, aMs, posicionToque, type Disposicion, type SegmentoLinea } from './videos-tiempos'

/**
 * Construcción de los comandos de ffmpeg (listas de argumentos: se lanza sin shell) y lectura de su salida. Puro y probado
 * (`tests/videos-ffmpeg.test.ts`). Intermedios: video H.264 con fotogramas constantes y audio PCM sin compresión; el AAC se codifica
 * UNA sola vez al final, con pasaaltos, compresor y `loudnorm` a −16 LUFS en dos pasadas.
 */

export const LUFS_OBJETIVO = -16
export const PICO_OBJETIVO = -1.5
const BASE = ['-y', '-hide_banner', '-nostdin', '-loglevel', 'error', '-stats_period', '0.5', '-progress', 'pipe:1']
const INTERMEDIO = (fps: number): string[] => ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '14', '-pix_fmt', 'yuv420p', '-g', String(fps), '-r', String(fps), '-fps_mode', 'cfr']
const s3 = (n: number): string => (Math.round(n * 1000) / 1000).toString()
export const CADENA_AUDIO = 'highpass=f=80,acompressor=threshold=-20dB:ratio=3:attack=5:release=150:makeup=2'

/** Clip de origen (fotogramas variables: `screenrecord` solo emite cuando cambia la pantalla) → fotogramas constantes. */
export function argsNormalizar(o: { entrada: string; salida: string; fps: number; concat?: boolean; maxLado?: number }): string[] {
  const escala = o.maxLado
    ? `scale='if(gte(iw,ih),min(${o.maxLado},iw),-2)':'if(gte(iw,ih),-2,min(${o.maxLado},ih))':flags=lanczos,scale=trunc(iw/2)*2:trunc(ih/2)*2`
    : 'scale=trunc(iw/2)*2:trunc(ih/2)*2:flags=lanczos'
  return [
    ...BASE,
    ...(o.concat ? ['-f', 'concat', '-safe', '0'] : []),
    '-i',
    o.entrada,
    '-map',
    '0:v:0',
    '-vf',
    `fps=${o.fps},${escala},setsar=1,format=yuv420p`,
    '-an',
    ...INTERMEDIO(o.fps),
    '-movflags',
    '+faststart',
    o.salida
  ]
}

/** Lista para el demuxer concat (`-f concat`): rutas entre comillas simples con las comillas escapadas. */
export function listaConcat(archivos: readonly { ruta: string; duracionS?: number }[]): string {
  const citar = (r: string): string => `'${r.replaceAll("'", "'\\''")}'`
  const lineas = archivos.flatMap((a) => [`file ${citar(a.ruta)}`, ...(a.duracionS !== undefined ? [`duration ${s3(a.duracionS)}`] : [])])
  // Con imágenes, el demuxer ignora la duración del último si no se repite.
  const ultimo = archivos.at(-1)
  if (ultimo?.duracionS !== undefined) lineas.push(`file ${citar(ultimo.ruta)}`)
  return lineas.join('\n') + '\n'
}

export interface CapasTramo {
  fondo: string
  mascara: string
  /** Subtítulo por frases: una imagen por frase y los fotogramas en que se ve (sin frases, ninguna). */
  arriba: readonly { imagen: string; desdeF: number; hastaF: number }[]
  /** Patrón de los sprites del anillo (`…/anillo_%03d.png`). */
  anillo: string
  ladoAnillo: number
}

/**
 * Un tramo: fondo (panel de pasos, título, marco) + clip recortado, a su velocidad, con esquinas redondeadas (máscara) y el último
 * fotograma congelado si la narración es más larga + subtítulo por frases + un anillo por toque en su fotograma exacto + difuminado de lo sensible.
 */
export function argsTramo(o: { clip: string; inicioMs: number; finMs: number; velocidad: number; seg: SegmentoLinea; d: Disposicion; capas: CapasTramo; fps: number; salida: string }): string[] {
  const { seg, d, capas, fps } = o
  const D = seg.duracionF
  const ent: string[] = [
    '-loop', '1', '-framerate', String(fps), '-i', capas.fondo,
    '-ss', s3(o.inicioMs / 1000), '-t', s3((o.finMs - o.inicioMs) / 1000), '-i', o.clip,
    '-loop', '1', '-framerate', String(fps), '-i', capas.mascara
  ]
  const f: string[] = []
  const { w, h, x, y } = d.pantalla
  f.push(`[1:v]setpts=(PTS-STARTPTS)/${o.velocidad},fps=${fps},scale=${w}:${h}:flags=lanczos,setsar=1,tpad=stop_mode=clone:stop=${seg.congelarF + 2},trim=end_frame=${D},setpts=PTS-STARTPTS[c0]`)
  let clip = 'c0'
  if (seg.sensibles.length) {
    const en = seg.sensibles.map((s) => `between(n,${s.desdeF},${s.hastaF - 1})`).join('+')
    f.push(`[c0]split[cs1][cs2];[cs2]boxblur=luma_radius=${Math.max(8, Math.round(Math.min(w, h) / 18))}:luma_power=3:chroma_radius=10:chroma_power=2[cb];[cs1][cb]overlay=enable='${en}'[c1]`)
    clip = 'c1'
  }
  f.push(`[2:v]format=gray,scale=${w}:${h}[m]`, `[${clip}]format=yuva420p[ca]`, `[ca][m]alphamerge[cr]`)
  f.push(`[0:v][cr]overlay=${x}:${y}:format=auto:shortest=0[b0]`)
  let ultimo = 'b0'
  let idx = 3
  capas.arriba.forEach((a, k) => {
    // Cada frase solo genera fotogramas en su intervalo (`-t` + desfase): una imagen a pantalla completa por fotograma, no una por
    // frase (con `enable` todas se decodificaban en cada fotograma y el montaje tardaba casi el doble).
    ent.push('-loop', '1', '-framerate', String(fps), '-t', s3((a.hastaF - a.desdeF) / fps), '-i', a.imagen)
    f.push(`[${idx++}:v]setpts=PTS-STARTPTS+${s3(aMs(a.desdeF, fps) / 1000)}/TB[a${k}]`, `[${ultimo}][a${k}]overlay=0:0:eof_action=pass[s${k}]`)
    ultimo = `s${k}`
  })
  seg.toques.forEach((q, k) => {
    const i = idx++
    ent.push('-framerate', String(fps), '-start_number', '0', '-i', capas.anillo)
    const p = posicionToque(d, q, capas.ladoAnillo)
    f.push(`[${i}:v]setpts=PTS-STARTPTS+${s3(aMs(q.f, fps) / 1000)}/TB[r${k}]`, `[${ultimo}][r${k}]overlay=${p.x}:${p.y}:eof_action=pass[t${k}]`)
    ultimo = `t${k}`
  })
  f.push(`[${ultimo}]trim=end_frame=${D},setpts=PTS-STARTPTS,format=yuv420p[v]`)
  return [...BASE, ...ent, '-filter_complex', f.join(';'), '-map', '[v]', '-frames:v', String(D), '-an', ...INTERMEDIO(fps), o.salida]
}

/** Portada o cierre: una imagen fija con un acercamiento suave. */
export function argsTarjeta(o: { imagen: string; duracionF: number; fps: number; ancho: number; alto: number; salida: string }): string[] {
  const zoom = `scale=${o.ancho * 2}:${o.alto * 2}:flags=lanczos,zoompan=z='1+0.04*on/${Math.max(1, o.duracionF)}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${o.ancho}x${o.alto}:fps=${o.fps}`
  return [...BASE, '-loop', '1', '-framerate', String(o.fps), '-i', o.imagen, '-vf', `${zoom},format=yuv420p`, '-frames:v', String(o.duracionF), '-an', ...INTERMEDIO(o.fps), o.salida]
}

/**
 * Une los segmentos con fundido cruzado (`xfade`) en los desfases ya calculados (fotogramas enteros). Sin transición: concat.
 */
export function argsUnion(o: { segmentos: readonly { archivo: string; inicioF: number; duracionF: number }[]; transicionF: number; fps: number; totalF: number; salida: string; crf?: number }): string[] {
  const ent = o.segmentos.flatMap((s) => ['-i', s.archivo])
  // xfade exige tasa constante, mismo tamaño, SAR y formato. `setpts` deja la tasa «desconocida» (1/0): va ANTES de `fps`, que la fija.
  const f: string[] = o.segmentos.map((_, i) => `[${i}:v]settb=AVTB,setpts=PTS-STARTPTS,fps=${o.fps},setsar=1,format=yuv420p[s${i}]`)
  let ultimo = 's0'
  if (o.segmentos.length > 1) {
    if (o.transicionF > 0) {
      for (let i = 1; i < o.segmentos.length; i++) {
        f.push(`[${ultimo}][s${i}]xfade=transition=fade:duration=${s3(o.transicionF / o.fps)}:offset=${s3(o.segmentos[i]!.inicioF / o.fps)}[x${i}]`)
        ultimo = `x${i}`
      }
    } else {
      f.push(`${o.segmentos.map((_, i) => `[s${i}]`).join('')}concat=n=${o.segmentos.length}:v=1:a=0[x]`)
      ultimo = 'x'
    }
  }
  f.push(`[${ultimo}]trim=end_frame=${o.totalF},setpts=PTS-STARTPTS,format=yuv420p[v]`)
  return [
    ...BASE,
    ...ent,
    '-filter_complex',
    f.join(';'),
    '-map',
    '[v]',
    '-frames:v',
    String(o.totalF),
    '-c:v',
    'libx264',
    '-preset',
    'medium',
    '-crf',
    String(o.crf ?? 17),
    '-pix_fmt',
    'yuv420p',
    '-r',
    String(o.fps),
    '-fps_mode',
    'cfr',
    '-g',
    String(o.fps * 2),
    '-an',
    '-movflags',
    '+faststart',
    o.salida
  ]
}

/**
 * Pista de audio completa (PCM, sin comprimir): cada narración en su muestra exacta sobre silencio de la longitud exacta del video.
 * Con música, baja cuando hay voz (`sidechaincompress` con la voz como llave).
 */
export function argsAudioLinea(o: { voces: readonly { archivo: string; inicioMuestra: number }[]; totalMuestras: number; musica?: { archivo: string; volumen: number }; salida: string }): string[] {
  const ent: string[] = ['-f', 'lavfi', '-i', `anullsrc=r=${MUESTREO_AUDIO}:cl=mono`]
  const f: string[] = []
  o.voces.forEach((v, i) => {
    ent.push('-i', v.archivo)
    f.push(`[${i + 1}:a]aresample=${MUESTREO_AUDIO},aformat=sample_fmts=fltp:channel_layouts=mono,adelay=delays=${v.inicioMuestra}S:all=1[v${i}]`)
  })
  const n = o.voces.length
  f.push(`[0:a]atrim=end_sample=${o.totalMuestras}[sil]`)
  f.push(`[sil]${o.voces.map((_, i) => `[v${i}]`).join('')}amix=inputs=${n + 1}:normalize=0:duration=first:dropout_transition=0[voz]`)
  let salida = 'voz'
  if (o.musica) {
    ent.push('-stream_loop', '-1', '-i', o.musica.archivo)
    const im = n + 1
    f.push(`[voz]asplit[vz1][vz2]`)
    f.push(`[${im}:a]aresample=${MUESTREO_AUDIO},aformat=sample_fmts=fltp:channel_layouts=mono,volume=${s3(o.musica.volumen)},atrim=end_sample=${o.totalMuestras}[mus]`)
    f.push(`[mus][vz2]sidechaincompress=threshold=0.015:ratio=10:attack=30:release=600:makeup=1[musb]`)
    f.push(`[vz1][musb]amix=inputs=2:normalize=0:duration=first:dropout_transition=0[mix]`)
    salida = 'mix'
  }
  f.push(`[${salida}]apad=whole_len=${o.totalMuestras},atrim=end_sample=${o.totalMuestras}[a]`)
  return [...BASE, ...ent, '-filter_complex', f.join(';'), '-map', '[a]', '-c:a', 'pcm_s16le', '-ar', String(MUESTREO_AUDIO), '-ac', '1', o.salida]
}

/** Primera pasada de loudnorm: mide (con la misma cadena previa que la pasada final). */
export function argsMedirSonoridad(entrada: string): string[] {
  return ['-hide_banner', '-nostdin', '-i', entrada, '-map', '0:a:0', '-af', `${CADENA_AUDIO},loudnorm=I=${LUFS_OBJETIVO}:TP=${PICO_OBJETIVO}:LRA=11:print_format=json`, '-f', 'null', '-']
}

export interface MedidasSonoridad {
  input_i: string
  input_tp: string
  input_lra: string
  input_thresh: string
  target_offset: string
}

/** El JSON que `loudnorm` imprime al final de la salida de error. */
export function leerSonoridad(stderr: string): MedidasSonoridad {
  const m = stderr.match(/\{\s*"input_i"[\s\S]*?\}/)
  if (!m) throw new Error('ffmpeg no devolvió las medidas de sonoridad (loudnorm).')
  const j = JSON.parse(m[0]) as Record<string, string>
  const campos = ['input_i', 'input_tp', 'input_lra', 'input_thresh', 'target_offset'] as const
  for (const c of campos) if (!/^-?(\d+(\.\d+)?|inf)$/.test(j[c] ?? '')) throw new Error(`Medida de sonoridad no válida: ${c}=${j[c]}`)
  // Silencio total (guion sin narración ni música): loudnorm devuelve -inf y, en `target_offset`, +inf, que la segunda pasada
  // rechaza («Value inf for parameter 'offset' out of range»). No hay nada que normalizar: -70 y sin desplazamiento.
  return Object.fromEntries(campos.map((c) => [c, j[c] === '-inf' ? '-70' : j[c] === 'inf' ? '0' : j[c]!])) as unknown as MedidasSonoridad
}

/** ¿La medida es de silencio total? (entonces la sonoridad final no se compara con el objetivo). */
export const esSilencio = (m: MedidasSonoridad): boolean => Number(m.input_i) <= -70

/** Pasada final: video copiado tal cual + audio normalizado y codificado a AAC una sola vez. */
export function argsFinal(o: { video: string; audio: string; medidas: MedidasSonoridad; salida: string; titulo?: string }): string[] {
  const m = o.medidas
  const ln = `loudnorm=I=${LUFS_OBJETIVO}:TP=${PICO_OBJETIVO}:LRA=11:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true`
  return [
    ...BASE,
    '-i',
    o.video,
    '-i',
    o.audio,
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-c:v',
    'copy',
    '-af',
    `${CADENA_AUDIO},${ln},aresample=${MUESTREO_AUDIO}`,
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-ar',
    String(MUESTREO_AUDIO),
    '-ac',
    '2',
    ...(o.titulo ? ['-metadata', `title=${o.titulo}`] : []),
    '-movflags',
    '+faststart',
    o.salida
  ]
}

/** Medidas de comprobación: duración de cada flujo (decodificándolo) y sonoridad integrada (`ebur128`). */
export const argsMedirFlujo = (entrada: string, flujo: 'v' | 'a'): string[] => ['-hide_banner', '-nostdin', '-i', entrada, '-map', `0:${flujo}:0`, '-f', 'null', '-']
export const argsEbur128 = (entrada: string): string[] => ['-hide_banner', '-nostdin', '-i', entrada, '-map', '0:a:0', '-af', 'ebur128=peak=true', '-f', 'null', '-']

export function leerIntegrado(stderr: string): number {
  const resumen = stderr.slice(stderr.lastIndexOf('Summary:'))
  const m = resumen.match(/I:\s+(-?[\d.]+|-?inf)\s+LUFS/)
  if (!m) throw new Error('No se pudo leer la sonoridad integrada (ebur128).')
  return m[1]!.endsWith('inf') ? -70 : Number(m[1])
}

/** Última marca `time=` de la salida de progreso de ffmpeg, en ms. */
export function leerTiempo(stderr: string): number | undefined {
  const t = [...stderr.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)].at(-1)
  return t ? (Number(t[1]) * 3600 + Number(t[2]) * 60 + Number(t[3])) * 1000 : undefined
}
export function leerFotogramas(stderr: string): number | undefined {
  const t = [...stderr.matchAll(/frame=\s*(\d+)/g)].at(-1)
  return t ? Number(t[1]) : undefined
}

export interface InfoMedio {
  duracionMs: number
  ancho?: number
  alto?: number
  fps?: number
  rotacion?: number
  audio: boolean
}

/** Datos de `ffmpeg -i <archivo>` (no hay ffprobe en el paquete). */
export function leerInfo(stderr: string): InfoMedio {
  const d = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/)
  if (!d) throw new Error('No es un archivo de video o audio que ffmpeg entienda.')
  const v = stderr.match(/Stream #\d+:\d+[^:]*: Video: [^\n]*?(\d{2,5})x(\d{2,5})[^\n]*/)
  const fps = v?.[0].match(/([\d.]+) fps/)
  const rot = stderr.match(/rotate\s*:\s*(-?\d+)|displaymatrix: rotation of (-?[\d.]+) degrees/)
  const rotacion = rot ? Math.round(Number(rot[1] ?? rot[2])) : undefined
  return {
    duracionMs: Math.round((Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3])) * 1000),
    ...(v ? { ancho: Number(v[1]), alto: Number(v[2]) } : {}),
    ...(fps ? { fps: Number(fps[1]) } : {}),
    ...(rotacion !== undefined ? { rotacion } : {}),
    audio: /Stream #\d+:\d+[^:]*: Audio:/.test(stderr)
  }
}

/** Pantalla en negro (apps con FLAG_SECURE o captura bloqueada): `blackdetect` sobre el clip ya normalizado. */
export const argsNegro = (entrada: string): string[] => ['-hide_banner', '-nostdin', '-i', entrada, '-map', '0:v:0', '-vf', 'blackdetect=d=0.5:pic_th=0.98:pix_th=0.06', '-f', 'null', '-']
export function fraccionNegra(stderr: string, duracionMs: number): number {
  let negro = 0
  for (const m of stderr.matchAll(/black_start:\s*([\d.]+)\s+black_end:\s*([\d.]+)/g)) negro += (Number(m[2]) - Number(m[1])) * 1000
  return duracionMs > 0 ? Math.min(1, negro / duracionMs) : 0
}

/** Un fotograma del clip como PNG (vista del recorte en la interfaz). */
export const argsFotograma = (entrada: string, ms: number, salida: string, ancho = 640): string[] => [
  '-y', '-hide_banner', '-nostdin', '-loglevel', 'error', '-ss', s3(ms / 1000), '-i', entrada, '-frames:v', '1', '-vf', `scale=${ancho}:-2`, salida
]

/** Vista previa de un tramo: su video + su narración en su sitio, AAC rápido (no es la exportación). */
export function argsPrevia(o: { video: string; voz?: string; vozInicioF: number; fps: number; duracionF: number; salida: string }): string[] {
  if (!o.voz) return ['-y', '-hide_banner', '-nostdin', '-loglevel', 'error', '-i', o.video, '-c:v', 'copy', '-an', '-movflags', '+faststart', o.salida]
  const muestras = (o.duracionF * MUESTREO_AUDIO) / o.fps
  const inicio = (o.vozInicioF * MUESTREO_AUDIO) / o.fps
  return [
    '-y', '-hide_banner', '-nostdin', '-loglevel', 'error', '-i', o.video, '-i', o.voz,
    '-filter_complex', `[1:a]aresample=${MUESTREO_AUDIO},adelay=delays=${inicio}S:all=1,apad=whole_len=${muestras},atrim=end_sample=${muestras}[a]`,
    '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', o.salida
  ]
}

/** Voz sintetizada (WAV de cualquier muestreo) → PCM 48 kHz mono, sin silencio al principio ni al final (las pausas internas se conservan). */
export const argsVozA48k = (entrada: string, salida: string, velocidad = 1): string[] => [
  '-y', '-hide_banner', '-nostdin', '-loglevel', 'error', '-i', entrada,
  '-af', `${velocidad !== 1 ? `atempo=${s3(velocidad)},` : ''}aresample=${MUESTREO_AUDIO},silenceremove=start_periods=1:start_threshold=-55dB,areverse,silenceremove=start_periods=1:start_threshold=-55dB,areverse`,
  '-c:a', 'pcm_s16le', '-ar', String(MUESTREO_AUDIO), '-ac', '1', salida
]

/** Sprites del anillo para estos fps (tantos como dura la animación). */
export const fotogramasAnillo = (fps: number): number => Math.max(2, aFotogramas(ANILLO_MS, fps))

/** Progreso (0..1) de un ffmpeg a partir de su salida `-progress pipe:1`. */
export function progresoFfmpeg(salida: string, totalF: number): number | undefined {
  const m = [...salida.matchAll(/^frame=(\d+)$/gm)].at(-1)
  if (!m || totalF <= 0) return undefined
  return Math.min(1, Number(m[1]) / totalF)
}

/** Título → trozo de nombre de archivo (sin acentos ni signos; los espacios pasan a guiones). */
export const nombreArchivo = (t: string): string =>
  t
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 60) || 'video'

/** Nombre del MP4 exportado, con la hora local al segundo (la que ve la persona en la lista), no UTC. */
export function nombreExportacion(titulo: string, formato: 'horizontal' | 'vertical', ancho: number, alto: number, d: Date): string {
  const dos = (n: number): string => String(n).padStart(2, '0')
  const fecha = `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())} ${dos(d.getHours())}.${dos(d.getMinutes())}.${dos(d.getSeconds())}`
  return `${nombreArchivo(titulo)} - ${formato} ${ancho}x${alto} - ${fecha}.mp4`
}
