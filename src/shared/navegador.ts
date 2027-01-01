/** Navegador integrado: tipos y lógica pura (la comparten main, renderer y tests). */

/** Una pestaña de una ventana del navegador integrado. */
export interface PestanaNavegador {
  id: number
  url: string
  titulo: string
  cargando: boolean
  /** Icono del sitio como `data:` (la interfaz no carga imágenes de otros orígenes). */
  favicon?: string
  /** Suena audio en ella. */
  audio?: boolean
  silenciada?: boolean
  error?: string
}

export interface DescargaNavegador {
  id: number
  nombre: string
  /** Ruta donde se guarda (solo para mostrarla; las acciones van por id). */
  ruta: string
  url: string
  recibidos: number
  /** 0 = tamaño desconocido. */
  total: number
  estado: 'en_curso' | 'pausada' | 'completada' | 'cancelada' | 'fallida'
  inicio: number
}

export interface BusquedaPagina {
  texto: string
  actual: number
  total: number
}

export interface EstadoNavegador {
  /** De la pestaña activa (lo mismo que había antes de las pestañas). */
  url: string
  titulo: string
  cargando: boolean
  puedeAtras: boolean
  puedeAdelante: boolean
  /** Por qué falló la última carga (servidor apagado, certificado…). */
  error?: string
  /** La ventana la maneja la IA: última acción que hizo (se ve en la barra). */
  ia?: string
  pestanas?: PestanaNavegador[]
  activa?: number
  /** Zoom de la pestaña activa (1 = 100 %). */
  zoom?: number
  busqueda?: BusquedaPagina
  /** Descargas de este arranque (todas las ventanas), las más nuevas primero. */
  descargas?: DescargaNavegador[]
  /** La página está oculta y la interfaz muestra un panel (inicio, historial, descargas…). */
  panel?: boolean
}

/** Órdenes que llegan a la barra desde un atajo pulsado con el foco en la página. */
export type OrdenBarra = 'direccion' | 'buscar' | 'historial' | 'descargas' | 'marcador' | 'marcadores'

export type AccionNavegador =
  | { tipo: 'ir'; url: string }
  | { tipo: 'atras' | 'adelante' | 'recargar' | 'detener' | 'devtools' | 'externo' | 'cerrar' | 'imprimir' | 'reabrir' | 'recargar-forzado' }
  /** Imagen (JPEG `data:`) de la página activa: fondo de los paneles mientras la página está oculta. */
  | { tipo: 'captura' }
  /** Borra cookies, almacenamiento y caché del navegador integrado (todas las ventanas). */
  | { tipo: 'borrar-datos' }
  | { tipo: 'pestana-nueva'; url?: string; alFondo?: boolean }
  | { tipo: 'pestana-activar'; pestana: number }
  | { tipo: 'pestana-siguiente'; paso: 1 | -1 }
  | { tipo: 'pestana-cerrar' | 'pestana-duplicar' | 'pestana-silenciar'; pestana?: number }
  | { tipo: 'pestana-mover'; pestana: number; a: number }
  | { tipo: 'zoom'; valor: 'mas' | 'menos' | 'normal' }
  | { tipo: 'buscar'; texto: string; atras?: boolean }
  | { tipo: 'buscar-cerrar' }
  | { tipo: 'panel'; visible: boolean }
  /** Alto real (px) de la cabecera de la interfaz: la página va justo debajo. */
  | { tipo: 'alto'; px: number }
  | { tipo: 'descarga'; descarga: number; op: 'abrir' | 'carpeta' | 'cancelar' | 'pausar' | 'reanudar' | 'quitar' }

export interface ServidorLocal {
  puerto: number
  url: string
  /** Título de la página, si responde con HTML. */
  titulo?: string
}

/** Alto inicial (px) de la cabecera (pestañas + barra de direcciones) hasta que la interfaz informa del real. */
export const ALTO_BARRA_NAVEGADOR = 84
export const MIN_ALTO_BARRA = 40
export const MAX_ALTO_BARRA = 240
/** Pestañas por ventana (cada una es un proceso de página). */
export const MAX_PESTANAS = 24

/** Alto que se reserva en el área de trabajo para el marco de la ventana (barra de título del sistema). */
export const MARCO_VENTANA = 48

/**
 * Tamaño de contenido (cabecera + página) que cabe en el área de trabajo del monitor: una ventana más grande que la pantalla
 * queda cortada. Respeta el mínimo de la ventana salvo que el monitor sea aún más pequeño.
 */
export function tamanoQueCabe(pedido: { ancho: number; alto: number }, area: { width: number; height: number }, minimo = 320): { ancho: number; alto: number } {
  const maxAncho = Math.max(area.width, 1)
  const maxAlto = Math.max(area.height - MARCO_VENTANA, 1)
  return {
    ancho: Math.max(Math.min(Math.round(pedido.ancho), maxAncho), Math.min(minimo, maxAncho)),
    alto: Math.max(Math.min(Math.round(pedido.alto), maxAlto), Math.min(minimo, maxAlto))
  }
}

/**
 * Código que pinta un aviso dentro de una pestaña cuya carga falló. Electron no tiene página de error propia: sin esto la pestaña
 * se queda en blanco (`chrome-error://chromewebdata/` vacío), también en las capturas que ven la IA y el celular. Los datos van
 * con `JSON.stringify` y se ponen con `textContent`: nada de lo que venga de la dirección se interpreta como HTML.
 */
export function guionPaginaError(url: string, error: string, local: boolean): string {
  const datos = JSON.stringify({
    url,
    error,
    pista: local
      ? '¿Está arrancado el servidor? Arráncalo (por ejemplo desde «Servicios») y pulsa Reintentar.'
      : 'Revisa la dirección y tu conexión, y pulsa Reintentar.'
  })
  return `(() => {
  const d = ${datos}
  const css = document.createElement('style')
  css.textContent = 'html,body{margin:0;height:100%;background:#0b0c0f;color:#e6e8ee;font:15px/1.5 system-ui,sans-serif}' +
    'body{display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box}' +
    'main{max-width:560px;width:100%}h1{font-size:22px;margin:0 0 8px}p{margin:6px 0;color:#a9afbd;overflow-wrap:anywhere}' +
    'code{color:#e6e8ee}button{margin-top:16px;padding:9px 18px;border:0;border-radius:8px;background:#4f7cff;color:#fff;font:inherit;cursor:pointer}'
  const main = document.createElement('main')
  const h = document.createElement('h1'); h.textContent = 'No se pudo abrir la página'
  const u = document.createElement('p'); const c = document.createElement('code'); c.textContent = d.url; u.append(c)
  const e = document.createElement('p'); e.textContent = 'Error: ' + d.error
  const p = document.createElement('p'); p.textContent = d.pista
  const b = document.createElement('button'); b.type = 'button'; b.textContent = 'Reintentar'; b.onclick = () => location.replace(d.url)
  main.append(h, u, e, p, b)
  document.head.replaceChildren(css)
  document.body.replaceChildren(main)
  document.title = 'No se pudo abrir la página'
})()`
}

/** Niveles de zoom como en Chrome. */
export const NIVELES_ZOOM: readonly number[] = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5]

export function siguienteZoom(actual: number, valor: 'mas' | 'menos' | 'normal'): number {
  if (valor === 'normal') return 1
  const i = NIVELES_ZOOM.findIndex((z) => Math.abs(z - actual) < 0.005)
  if (i >= 0) return NIVELES_ZOOM[Math.min(Math.max(i + (valor === 'mas' ? 1 : -1), 0), NIVELES_ZOOM.length - 1)]!
  const lista = valor === 'mas' ? NIVELES_ZOOM.filter((z) => z > actual) : NIVELES_ZOOM.filter((z) => z < actual).reverse()
  return lista[0] ?? actual
}

/** Qué pestaña queda activa al cerrar la de índice `i` (la de la derecha; si era la última, la de la izquierda). */
export function indiceTrasCerrar(total: number, i: number): number {
  if (total <= 1) return -1
  return i < total - 1 ? i : i - 1
}

/** Mueve un elemento de `de` a `a` (índices acotados). Devuelve una lista nueva. */
export function moverEnLista<T>(lista: readonly T[], de: number, a: number): T[] {
  const r = [...lista]
  if (de < 0 || de >= r.length) return r
  const [x] = r.splice(de, 1)
  r.splice(Math.min(Math.max(a, 0), r.length), 0, x!)
  return r
}

/** Nombre libre en la carpeta: «a.zip», «a (1).zip», «a (2).zip»… Quita lo que no puede ir en un nombre de archivo. */
export function nombreDescarga(sugerido: string, existe: (nombre: string) => boolean): string {
  // eslint-disable-next-line no-control-regex -- quitar caracteres de control del nombre es justo lo que se quiere
  const limpio = (sugerido || 'descarga').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '').trim().slice(0, 180) || 'descarga'
  if (!existe(limpio)) return limpio
  const punto = limpio.lastIndexOf('.')
  const [base, ext] = punto > 0 ? [limpio.slice(0, punto), limpio.slice(punto)] : [limpio, '']
  for (let n = 1; n < 1000; n++) {
    const c = `${base} (${n})${ext}`
    if (!existe(c)) return c
  }
  return `${base} (${Date.now()})${ext}`
}

export type Buscador = 'google' | 'duckduckgo' | 'bing'

export const BUSCADORES: Record<Buscador, { nombre: string; url: (q: string) => string }> = {
  google: { nombre: 'Google', url: (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}` },
  duckduckgo: { nombre: 'DuckDuckGo', url: (q) => `https://duckduckgo.com/?q=${encodeURIComponent(q)}` },
  bing: { nombre: 'Bing', url: (q) => `https://www.bing.com/search?q=${encodeURIComponent(q)}` }
}

/** Lo escrito en la barra: una dirección si lo parece; si no, una búsqueda. Un esquema peligroso nunca se busca: es un error. */
export function direccionOBusqueda(texto: string, buscador: Buscador = 'google'): { url: string; busqueda?: boolean } | { error: string } {
  const t = (texto ?? '').trim()
  if (!t) return { error: 'Escribe una dirección o lo que quieras buscar.' }
  if (ESQUEMA_PELIGROSO.test(t)) return { error: 'Solo se admiten direcciones http y https.' }
  // Una palabra suelta («react») se busca, salvo un puerto o localhost (para un host de la red local, escribe «http://nombre»).
  const palabra = !/[./:]/.test(t) && !/^\d{1,5}$/.test(t) && t.toLowerCase() !== 'localhost'
  const n = normalizarUrl(t)
  if ('url' in n && !palabra) return n
  if (palabra || /\s/.test(t) || ('error' in n && n.error.startsWith('No parece'))) return { url: (BUSCADORES[buscador] ?? BUSCADORES.google).url(t), busqueda: true }
  return n
}

/** Una visita del historial del navegador integrado. */
export interface Visita {
  url: string
  titulo: string
  /** Última vez (ms). */
  ultima: number
  veces: number
}

export const MAX_HISTORIAL = 5000

/** Anota una visita (la misma URL se agrupa: sube arriba, suma una vez y conserva el título si el nuevo viene vacío). */
export function anotarVisita(historial: readonly Visita[], url: string, titulo: string, ahora: number): Visita[] {
  if (!/^https?:\/\//i.test(url)) return [...historial]
  const previa = historial.find((v) => v.url === url)
  const nueva: Visita = { url, titulo: titulo || previa?.titulo || '', ultima: ahora, veces: (previa?.veces ?? 0) + 1 }
  return [nueva, ...historial.filter((v) => v.url !== url)].slice(0, MAX_HISTORIAL)
}

/** Cambia el título de la visita de esa URL (llega después de la navegación) sin contar otra visita. */
export function tituloVisita(historial: readonly Visita[], url: string, titulo: string): Visita[] {
  if (!titulo) return [...historial]
  return historial.map((v) => (v.url === url && v.titulo !== titulo ? { ...v, titulo } : v))
}

const sinAcentos = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const sinEsquema = (u: string): string => u.replace(/^https?:\/\/(www\.)?/i, '')

export interface Marcador {
  url: string
  titulo: string
}

export interface Sugerencia {
  url: string
  titulo: string
  tipo: 'marcador' | 'historial'
}

/**
 * Sugerencias para lo que se escribe en la barra: marcadores y visitas cuyo título o dirección contienen todas las palabras.
 * Primero lo que EMPIEZA por lo escrito (para completar la dirección), luego marcadores, luego lo más visitado y reciente.
 */
export function sugerencias(texto: string, marcadores: readonly Marcador[], historial: readonly Visita[], max = 8, ahora = Date.now()): Sugerencia[] {
  const q = sinAcentos(texto.trim())
  if (!q) return []
  const palabras = q.split(/\s+/)
  const casa = (url: string, titulo: string): boolean => {
    const h = sinAcentos(`${titulo} ${url}`)
    return palabras.every((p) => h.includes(p))
  }
  const puntos = (url: string, tipo: Sugerencia['tipo'], v?: Visita): number => {
    const empieza = sinAcentos(sinEsquema(url)).startsWith(q) ? 1000 : 0
    const dias = v ? (ahora - v.ultima) / 86_400_000 : 30
    return empieza + (tipo === 'marcador' ? 300 : 0) + Math.min(v?.veces ?? 0, 50) * 4 - Math.min(dias, 90)
  }
  const vistas = new Map<string, Sugerencia & { p: number }>()
  for (const m of marcadores) if (casa(m.url, m.titulo)) vistas.set(m.url, { ...m, tipo: 'marcador', p: puntos(m.url, 'marcador', historial.find((v) => v.url === m.url)) })
  for (const v of historial) if (!vistas.has(v.url) && casa(v.url, v.titulo)) vistas.set(v.url, { url: v.url, titulo: v.titulo, tipo: 'historial', p: puntos(v.url, 'historial', v) })
  return [...vistas.values()]
    .sort((a, b) => b.p - a.p)
    .slice(0, max)
    .map(({ p: _p, ...s }) => s)
}

/** Agrupa el historial por día (para el panel): «Hoy», «Ayer» o la fecha. */
export function diaDeVisita(ms: number, ahora: number): string {
  const d = new Date(ms)
  const hoy = new Date(ahora)
  const inicio = (x: Date): number => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const dias = Math.round((inicio(hoy) - inicio(d)) / 86_400_000)
  if (dias === 0) return 'Hoy'
  if (dias === 1) return 'Ayer'
  return d.toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long', ...(d.getFullYear() !== hoy.getFullYear() ? { year: 'numeric' } : {}) })
}

/** Puertos donde suelen escuchar los servidores de desarrollo (Vite, Next, CRA, Angular, Astro, Django, Rails…). */
export const PUERTOS_COMUNES: readonly number[] = [3000, 3001, 3002, 4000, 4200, 4321, 5000, 5173, 5174, 5500, 8000, 8080, 8081, 8888, 9000]

const ESQUEMA_PELIGROSO = /^(javascript|data|file|about|chrome|vbscript|blob|view-source|devtools|ftp):/i

/** ¿La dirección apunta a esta máquina o a la red local? (se abre con http en vez de https cuando no se indica el esquema). */
export function esDireccionLocal(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '')
  // Los rangos solo valen para una IP completa: `10.ejemplo.com` es un dominio público.
  const ip = /^(\d{1,3}\.){3}\d{1,3}$/.test(h)
  return (
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h === '::1' ||
    (ip && /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h)) ||
    h === '0.0.0.0' ||
    /^(f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):/.test(h) || // IPv6 de red local
    /^[^.:]+$/.test(h) // nombres de una sola palabra (hosts de la red local, contenedores); una IPv6 pública no lo es
  )
}

/**
 * ¿Se puede aceptar el certificado autofirmado de `host`? Además de parecer local, tiene que RESOLVER solo a direcciones locales: un
 * nombre de una palabra puede acabar fuera por un dominio de búsqueda del DNS. Autocontenida: `navegador-ajuste.ts` copia su texto.
 */
export async function certificadoAceptable(
  host: string,
  esLocal: (h: string) => boolean,
  buscar: (h: string) => Promise<readonly { address: string }[]>
): Promise<boolean> {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '')
  if (!h || !esLocal(h)) return false
  if (h === 'localhost' || h.endsWith('.localhost')) return true
  try {
    const ips = await buscar(h)
    return ips.length > 0 && ips.every((ip) => esLocal(ip.address))
  } catch {
    return false
  }
}

/**
 * Convierte lo que escribe el usuario en una URL http(s) válida:
 * `3000` y `:3000/api` → localhost; `localhost:5173` → http; `ejemplo.com` → https. Solo http y https.
 */
export function normalizarUrl(entrada: string): { url: string } | { error: string } {
  const t = (entrada ?? '').trim()
  if (!t) return { error: 'Escribe una dirección.' }
  if (/\s/.test(t)) return { error: 'La dirección no puede llevar espacios.' }
  if (ESQUEMA_PELIGROSO.test(t)) return { error: 'Solo se admiten direcciones http y https.' }
  let candidata: string
  if (/^\d{1,5}(\/.*)?$/.test(t)) candidata = `http://localhost:${t}`
  else if (/^:\d{1,5}(\/.*)?$/.test(t)) candidata = `http://localhost${t}`
  else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(t)) candidata = t
  else {
    const host = t.split(/[/?#]/)[0]!.replace(/:\d+$/, '')
    if (!host.includes('.') && !esDireccionLocal(host)) return { error: 'No parece una dirección. Ejemplos: localhost:3000, 5173 o ejemplo.com' }
    candidata = `${esDireccionLocal(host) ? 'http' : 'https'}://${t}`
  }
  let u: URL
  try {
    u = new URL(candidata)
  } catch {
    return { error: 'La dirección no es válida.' }
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { error: 'Solo se admiten direcciones http y https.' }
  if (!u.hostname) return { error: 'Falta el servidor en la dirección.' }
  const puerto = u.port ? Number(u.port) : 80
  if (puerto < 1 || puerto > 65535) return { error: 'Puerto fuera de rango.' }
  return { url: u.href }
}

/** Tecla para el protocolo de DevTools (Input.dispatchKeyEvent): la IA la pide por nombre («Enter», «Control+a», «Shift+Tab»). */
export interface TeclaCdp {
  key: string
  code: string
  vk: number
  /** Texto que inserta (solo sin Control/Alt/Meta). */
  texto?: string
  /** Máscara de modificadores de CDP: Alt=1, Control=2, Meta=4, Shift=8. */
  modificadores: number
}

const TECLAS_ESPECIALES: Record<string, [code: string, vk: number, texto?: string]> = {
  Enter: ['Enter', 13, '\r'],
  Tab: ['Tab', 9],
  Escape: ['Escape', 27],
  Backspace: ['Backspace', 8],
  Delete: ['Delete', 46],
  Insert: ['Insert', 45],
  ArrowUp: ['ArrowUp', 38],
  ArrowDown: ['ArrowDown', 40],
  ArrowLeft: ['ArrowLeft', 37],
  ArrowRight: ['ArrowRight', 39],
  Home: ['Home', 36],
  End: ['End', 35],
  PageUp: ['PageUp', 33],
  PageDown: ['PageDown', 34],
  ' ': ['Space', 32, ' ']
}
const ALIAS_TECLAS: Record<string, string> = {
  intro: 'Enter', return: 'Enter', enter: 'Enter', esc: 'Escape', escape: 'Escape', tab: 'Tab', backspace: 'Backspace', retroceso: 'Backspace',
  delete: 'Delete', del: 'Delete', supr: 'Delete', insert: 'Insert', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight',
  arrowup: 'ArrowUp', arrowdown: 'ArrowDown', arrowleft: 'ArrowLeft', arrowright: 'ArrowRight', home: 'Home', inicio: 'Home', end: 'End', fin: 'End',
  pageup: 'PageUp', pagedown: 'PageDown', space: ' ', espacio: ' ', spacebar: ' '
}
const MODIFICADORES: Record<string, number> = { alt: 1, option: 1, control: 2, ctrl: 2, meta: 4, cmd: 4, command: 4, super: 4, shift: 8, mayus: 8 }

export function analizarTecla(spec: string): TeclaCdp {
  const partes = (spec ?? '').split('+')
  // «Control++» o «+»: la última parte vacía es la tecla «+».
  if (partes.length > 1 && partes[partes.length - 1] === '' && partes[partes.length - 2] === '') partes.splice(-2, 2, '+')
  const base = partes.pop() ?? ''
  if (!base) throw new Error('Indica una tecla, p. ej. Enter, Escape o Control+a.')
  let modificadores = 0
  for (const m of partes) {
    const bit = MODIFICADORES[m.trim().toLowerCase()]
    if (!bit) throw new Error(`Modificador desconocido: «${m}» (usa Control, Alt, Shift o Meta).`)
    modificadores |= bit
  }
  const nombre = base.length === 1 ? base : (ALIAS_TECLAS[base.toLowerCase()] ?? base)
  const especial = TECLAS_ESPECIALES[nombre]
  const conTexto = (modificadores & 7) === 0
  if (especial) {
    const [code, vk, texto] = especial
    return { key: nombre === ' ' ? ' ' : nombre, code, vk, ...(texto && conTexto ? { texto } : {}), modificadores }
  }
  const f = /^f([1-9]|1[0-2])$/i.exec(nombre)
  if (f) return { key: `F${f[1]}`, code: `F${f[1]}`, vk: 111 + Number(f[1]), modificadores }
  if ([...nombre].length !== 1) throw new Error(`Tecla desconocida: «${base}». Ejemplos: Enter, Tab, Escape, ArrowDown, F5, a, Control+a.`)
  const c = nombre
  const letra = /^[a-z]$/i.test(c)
  const digito = /^\d$/.test(c)
  const key = letra && modificadores & 8 ? c.toUpperCase() : c
  return {
    key,
    code: letra ? `Key${c.toUpperCase()}` : digito ? `Digit${c}` : '',
    vk: letra || digito ? c.toUpperCase().charCodeAt(0) : 0,
    ...(conTexto ? { texto: key } : {}),
    modificadores
  }
}

/** Sesiones (cookies) guardadas del navegador de Playwright de la IA, compartidas entre conversaciones. */
export interface ResumenSesionesNavegador {
  /** Apagado = cada conversación empieza sin sesiones y no se guarda nada. */
  activo: boolean
  /** Sitios con alguna cookie guardada (sin `www.`). */
  sitios: string[]
  cookies: number
}

export type AccionSesionesNavegador = 'estado' | 'borrar' | 'activar' | 'desactivar'
