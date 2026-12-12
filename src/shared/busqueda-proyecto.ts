/**
 * Buscar y reemplazar en todo el proyecto (panel «Buscar» del editor, como el de VS Code). Lógica pura: la usan main (recorre los
 * archivos) y el renderer (vista previa del reemplazo). Sin dependencias de Node ni del DOM.
 */

export interface OpcionesBusquedaProyecto {
  /** Distinguir mayúsculas. */
  mayus?: boolean
  /** Solo palabras completas. */
  palabra?: boolean
  /** La consulta es una expresión regular (sintaxis de JavaScript). */
  regex?: boolean
  /** Globs separados por comas: solo estos archivos (`src, *.ts, **\/*.test.ts`). Vacío = todos. */
  incluir?: string
  /** Globs separados por comas que se saltan. */
  excluir?: string
}

export interface CoincidenciaTexto {
  /** Línea (1…n). */
  linea: number
  /** Columna en la línea (0…). */
  col: number
  largo: number
  /** Texto de la línea, recortado alrededor de la coincidencia si es muy larga. */
  vista: string
  /** Dónde empieza la coincidencia dentro de `vista`. */
  inicioVista: number
}

export interface ArchivoConCoincidencias {
  ruta: string
  coincidencias: CoincidenciaTexto[]
}

export interface ResultadoBusquedaProyecto {
  archivos: ArchivoConCoincidencias[]
  total: number
  /** Se cortó al llegar al tope de coincidencias o de archivos. */
  truncado: boolean
  error?: string
}

export interface ResultadoReemplazoProyecto {
  archivos: number
  reemplazos: number
  errores: { ruta: string; mensaje: string }[]
}

/** Solo los campos conocidos y con su tipo (lo que llega por IPC no se da por bueno). */
export function opcionesBusqueda(o: unknown): OpcionesBusquedaProyecto {
  const e = (o && typeof o === 'object' ? o : {}) as Record<string, unknown>
  const texto = (v: unknown): string => (typeof v === 'string' ? v.slice(0, 2000) : '')
  return { mayus: e.mayus === true, palabra: e.palabra === true, regex: e.regex === true, incluir: texto(e.incluir), excluir: texto(e.excluir) }
}

export const TOPES_BUSQUEDA = { coincidencias: 2000, porArchivo: 200, bytesArchivo: 1024 * 1024, vista: 160 } as const

const escapar = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Expresión de búsqueda (siempre global). Devuelve un error legible si la regex no es válida o la consulta está vacía. */
export function crearPatron(consulta: string, o: OpcionesBusquedaProyecto = {}): RegExp | { error: string } {
  if (!consulta) return { error: 'Escribe qué buscar' }
  let fuente = o.regex ? consulta : escapar(consulta)
  if (o.palabra) fuente = `(?<![\\p{L}\\p{N}_])(?:${fuente})(?![\\p{L}\\p{N}_])`
  try {
    const re = new RegExp(fuente, `gu${o.mayus ? '' : 'i'}${o.regex ? 'm' : ''}`)
    if (re.test('')) return { error: 'La expresión coincide con texto vacío' }
    re.lastIndex = 0
    return re
  } catch (e) {
    return { error: `Expresión no válida: ${(e as Error).message}` }
  }
}

/** Convierte un glob (`*`, `**`, `?`, `{a,b}`) a regex sobre la ruta completa con «/». */
function globARegex(glob: string): RegExp {
  let r = ''
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!
    if (c === '*') {
      if (glob[i + 1] === '*') {
        const tras = glob[i + 2] === '/'
        r += tras ? '(?:.*/)?' : '.*'
        i += tras ? 2 : 1
      } else r += '[^/]*'
    } else if (c === '?') r += '[^/]'
    else if (c === '{') {
      const fin = glob.indexOf('}', i)
      if (fin < 0) r += '\\{'
      else {
        r += `(?:${glob.slice(i + 1, fin).split(',').map((p) => escapar(p)).join('|')})`
        i = fin
      }
    } else r += escapar(c)
  }
  return new RegExp(`^${r}$`)
}

/** Separa por comas, salvo las de dentro de `{…}`. */
function separar(lista: string): string[] {
  const partes: string[] = []
  let nivel = 0
  let actual = ''
  for (const c of lista) {
    if (c === '{') nivel++
    else if (c === '}') nivel = Math.max(0, nivel - 1)
    if (c === ',' && nivel === 0) {
      partes.push(actual)
      actual = ''
    } else actual += c
  }
  partes.push(actual)
  return partes
}

const partesGlob = (lista: string | undefined): RegExp[] =>
  separar(lista ?? '')
    .map((p) => p.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, ''))
    .filter(Boolean)
    .map((p) => globARegex(p.startsWith('/') ? p.slice(1) : p.startsWith('**/') ? p : `**/${p}`))

/**
 * Filtro de rutas a partir de incluir/excluir. Como en VS Code: un patrón sin carpeta vale en cualquier nivel (`*.ts`), y un nombre
 * de carpeta incluye o excluye todo lo que hay dentro (`src`, `dist`).
 */
export function filtroRutas(incluir?: string, excluir?: string): (ruta: string) => boolean {
  const inc = partesGlob(incluir)
  const exc = partesGlob(excluir)
  const casa = (pats: RegExp[], ruta: string): boolean => {
    const segs = ruta.split('/')
    for (let n = segs.length; n > 0; n--) {
      const prefijo = segs.slice(0, n).join('/')
      if (pats.some((p) => p.test(prefijo))) return true
    }
    return false
  }
  return (ruta) => (inc.length === 0 || casa(inc, ruta)) && !casa(exc, ruta)
}

/** Coincidencias de un texto (como mucho `tope`). `patron` debe ser global. */
export function buscarEnTexto(texto: string, patron: RegExp, tope: number = TOPES_BUSQUEDA.porArchivo): CoincidenciaTexto[] {
  const salida: CoincidenciaTexto[] = []
  // Inicio de cada línea, para pasar de posición absoluta a línea/columna con búsqueda binaria.
  const inicios = [0]
  for (let i = texto.indexOf('\n'); i >= 0; i = texto.indexOf('\n', i + 1)) inicios.push(i + 1)
  const re = new RegExp(patron.source, patron.flags.includes('g') ? patron.flags : `${patron.flags}g`)
  let m: RegExpExecArray | null
  while (salida.length < tope && (m = re.exec(texto))) {
    if (m[0].length === 0) {
      re.lastIndex++
      continue
    }
    let lo = 0
    let hi = inicios.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (inicios[mid]! <= m.index) lo = mid
      else hi = mid - 1
    }
    const ini = inicios[lo]!
    const finLinea = lo + 1 < inicios.length ? inicios[lo + 1]! - 1 : texto.length
    const linea = texto.slice(ini, finLinea).replace(/\r$/, '')
    const col = m.index - ini
    const largo = Math.min(m[0].length, Math.max(0, linea.length - col))
    // Recorte: hasta 40 caracteres antes, el resto después.
    const desde = linea.length > TOPES_BUSQUEDA.vista ? Math.max(0, col - 40) : 0
    const vista = linea.slice(desde, desde + TOPES_BUSQUEDA.vista)
    salida.push({ linea: lo + 1, col, largo, vista: desde > 0 ? `…${vista}` : vista, inicioVista: col - desde + (desde > 0 ? 1 : 0) })
  }
  return salida
}

/**
 * Reemplaza todas las coincidencias. Con regex, `$1`, `$&`, `$<nombre>` funcionan como en `String.replace`; sin regex el reemplazo es
 * literal (un `$` no se interpreta).
 */
export function reemplazarEnTexto(texto: string, patron: RegExp, reemplazo: string, regex: boolean): { texto: string; cuenta: number } {
  const re = new RegExp(patron.source, patron.flags.includes('g') ? patron.flags : `${patron.flags}g`)
  let cuenta = 0
  for (const m of texto.matchAll(re)) if (m[0].length > 0) cuenta++
  if (cuenta === 0) return { texto, cuenta }
  // Con regex el `replace` nativo interpreta `$1`, `$&`, `$<nombre>` con todo el contexto (lookbehind/lookahead incluidos).
  const nuevo = regex ? texto.replace(re, reemplazo) : texto.replace(re, () => reemplazo)
  return { texto: nuevo, cuenta }
}

/** Vista previa del reemplazo de una línea: el texto que quedaría. */
export function vistaReemplazo(vista: string, inicio: number, largo: number, patron: RegExp, reemplazo: string, regex: boolean): string {
  const trozo = vista.slice(inicio, inicio + largo)
  const nuevo = regex ? trozo.replace(new RegExp(patron.source, patron.flags.replace('g', '')), reemplazo) : reemplazo
  return vista.slice(0, inicio) + nuevo + vista.slice(inicio + largo)
}
