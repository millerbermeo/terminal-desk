/**
 * Rutas de archivo en la salida de la terminal (errores de TypeScript, Jest, Node, ESLint, Python…), para hacerlas clicables y abrirlas
 * en el editor de Odesk en su línea. Lógica pura: la usa `TerminalPanel` con un `registerLinkProvider`.
 */

export interface RutaEnTexto {
  /** Índices en la línea (fin exclusivo), en caracteres. */
  inicio: number
  fin: number
  ruta: string
  linea?: number
  columna?: number
}

// `src/a.ts:12:5`, `./a/b.tsx(12,5)`, `/abs/x.js:10`, `a/b.py:3`. La extensión debe tener una letra (evita «1.5», «v2.0.1»).
const RUTA = /(?:\.{1,2}\/|\/)?(?:[\w@.+-]+\/)*[\w@+-][\w@.+-]*\.(?=[A-Za-z0-9]{0,7}[A-Za-z])[A-Za-z0-9]{1,8}(?::(\d+)(?::(\d+))?|\((\d+),(\d+)\))?/g
// Python: File "/x/y.py", line 12
const PYTHON = /File "([^"\n]+)", line (\d+)/g

/** Rutas de una línea de texto. Sin barra ni número de línea no cuenta (evita marcar «node.js» o «package.json» sueltos en una frase). */
export function buscarRutas(texto: string): RutaEnTexto[] {
  const salida: RutaEnTexto[] = []
  for (const m of texto.matchAll(PYTHON)) {
    const inicio = m.index! + m[0].indexOf('"') + 1
    salida.push({ inicio, fin: m.index! + m[0].length, ruta: m[1]!, linea: Number(m[2]) })
  }
  for (const m of texto.matchAll(RUTA)) {
    const inicio = m.index!
    const fin = inicio + m[0].length
    if (salida.some((r) => inicio < r.fin && fin > r.inicio)) continue
    const palabra = texto.slice(texto.slice(0, inicio).search(/\S*$/), fin)
    if (palabra.includes('://') || /[\w~]$/.test(texto.slice(0, inicio))) continue // parte de una URL, de una palabra o de `~/…`
    const linea = m[1] ?? m[3]
    const columna = m[2] ?? m[4]
    const ruta = m[0].replace(/(?::\d+(?::\d+)?|\(\d+,\d+\))$/, '')
    if (!ruta.includes('/') && !linea) continue
    salida.push({ inicio, fin, ruta, ...(linea ? { linea: Number(linea) } : {}), ...(columna ? { columna: Number(columna) } : {}) })
  }
  return salida.sort((a, b) => a.inicio - b.inicio)
}

/** Normaliza una ruta POSIX absoluta (`.` y `..`). */
function normalizar(ruta: string): string {
  const partes: string[] = []
  for (const p of ruta.split('/')) {
    if (!p || p === '.') continue
    if (p === '..') partes.pop()
    else partes.push(p)
  }
  return `/${partes.join('/')}`
}

/**
 * Ruta relativa a la raíz del proyecto de `ruta` (absoluta o relativa a `cwd`), o `null` si queda fuera del proyecto (el editor de
 * Odesk solo abre archivos de su proyecto) o no es una ruta POSIX.
 */
export function rutaEnProyecto(ruta: string, cwd: string, raiz: string): string | null {
  if (!raiz.startsWith('/') || !cwd.startsWith('/')) return null
  const abs = normalizar(ruta.startsWith('/') ? ruta : `${cwd}/${ruta}`)
  const base = normalizar(raiz)
  if (abs === base || !abs.startsWith(`${base === '/' ? '' : base}/`)) return null
  return abs.slice(base === '/' ? 1 : base.length + 1)
}

/** Carpeta de una secuencia OSC 7 (`file://equipo/ruta` con la ruta tal cual o codificada); `null` si no es válida. */
export function carpetaDeOsc7(datos: string): string | null {
  const m = /^file:\/\/[^/]*(\/.*)$/.exec(datos)
  if (!m) return null
  try {
    return decodeURIComponent(m[1]!)
  } catch {
    return m[1]!
  }
}
