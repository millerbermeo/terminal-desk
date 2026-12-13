/**
 * Lógica pura del editor tipo VS Code (sin React ni DOM, probada en `tests/editor-vscode.test.ts`): pestañas por grupo con vista
 * previa, símbolos del archivo, marcas de git del margen, sangría y fin de línea, y el modo de la paleta.
 */
import { cambiosDeLineas } from '@shared/diff'

// ---------------------------------------------------------------- pestañas y grupos

/** Prefijos de las pestañas que no son un archivo editable. */
export const PREFIJO_DIFF = '::diff::'
export const PREFIJO_PREVIA = '::previa::'

export type TipoPestana = 'archivo' | 'diff' | 'previa'

export function tipoPestana(clave: string): TipoPestana {
  return clave.startsWith(PREFIJO_DIFF) ? 'diff' : clave.startsWith(PREFIJO_PREVIA) ? 'previa' : 'archivo'
}
/** Ruta del archivo al que se refiere una pestaña (sin el prefijo). */
export function rutaDePestana(clave: string): string {
  return clave.startsWith(PREFIJO_DIFF) ? clave.slice(PREFIJO_DIFF.length) : clave.startsWith(PREFIJO_PREVIA) ? clave.slice(PREFIJO_PREVIA.length) : clave
}

export interface Grupo {
  /** Estable mientras el grupo exista (cada grupo tiene su editor: no se mezclan sus deshacer al cerrar el primero). */
  id: number
  pestanas: string[]
  activa: string | null
  /** Pestaña en modo vista previa (cursiva): la siguiente que se abra de un clic la sustituye. */
  previa: string | null
}

export const grupoVacio = (id = 0): Grupo => ({ id, pestanas: [], activa: null, previa: null })
const idNuevo = (grupos: readonly Grupo[]): number => grupos.reduce((m, g) => Math.max(m, g.id), -1) + 1

/** Índice del grupo que tiene la pestaña, o -1. */
export const grupoDe = (grupos: readonly Grupo[], clave: string): number => grupos.findIndex((g) => g.pestanas.includes(clave))

/**
 * Abre una pestaña en el grupo `g`. Un archivo vive en un solo grupo: si ya está en otro, se enfoca ese (devuelve su índice).
 * `previa` = abierto con un clic: sustituye a la pestaña de vista previa del grupo (si no se editó).
 */
export function abrirPestana(grupos: readonly Grupo[], g: number, clave: string, previa: boolean): { grupos: Grupo[]; grupo: number } {
  const ya = grupoDe(grupos, clave)
  if (ya >= 0) {
    const copia = grupos.map((x) => ({ ...x }))
    copia[ya]!.activa = clave
    if (!previa && copia[ya]!.previa === clave) copia[ya]!.previa = null
    return { grupos: copia, grupo: ya }
  }
  const copia = grupos.map((x) => ({ ...x, pestanas: [...x.pestanas] }))
  while (copia.length <= g) copia.push(grupoVacio(idNuevo(copia)))
  const destino = copia[g]!
  const pos = destino.activa ? destino.pestanas.indexOf(destino.activa) + 1 : destino.pestanas.length
  if (previa && destino.previa && destino.previa !== clave) {
    const i = destino.pestanas.indexOf(destino.previa)
    if (i >= 0) destino.pestanas[i] = clave
    else destino.pestanas.splice(pos, 0, clave)
  } else destino.pestanas.splice(pos, 0, clave)
  destino.previa = previa ? clave : destino.previa === clave ? null : destino.previa
  destino.activa = clave
  return { grupos: copia, grupo: g }
}

/** Fija una pestaña (deja de ser vista previa): al editar, al hacer doble clic. */
export function fijarPestana(grupos: readonly Grupo[], clave: string): Grupo[] {
  return grupos.map((g) => (g.previa === clave ? { ...g, previa: null } : g))
}

/** Quita pestañas; si se cierra la activa, pasa a la de su derecha (o izquierda). Un grupo secundario vacío desaparece. */
export function quitarPestanas(grupos: readonly Grupo[], claves: ReadonlySet<string>): Grupo[] {
  const salida = grupos.map((g) => {
    if (!g.pestanas.some((p) => claves.has(p))) return g
    const pestanas = g.pestanas.filter((p) => !claves.has(p))
    let activa = g.activa
    if (activa && claves.has(activa)) {
      const i = g.pestanas.indexOf(activa)
      activa = g.pestanas.slice(i + 1).find((p) => !claves.has(p)) ?? g.pestanas.slice(0, i).reverse().find((p) => !claves.has(p)) ?? null
    }
    return { id: g.id, pestanas, activa, previa: g.previa && claves.has(g.previa) ? null : g.previa }
  })
  const quedan = salida.filter((g, i) => i === 0 || g.pestanas.length > 0)
  // Si el primero se queda vacío y hay segundo, el segundo pasa a ser el primero (como VS Code al cerrar el grupo izquierdo).
  if (quedan.length > 1 && quedan[0]!.pestanas.length === 0) quedan.shift()
  return quedan.length ? quedan : [grupoVacio(salida[0]?.id ?? 0)]
}

export type CerrarVarias = 'otras' | 'derecha' | 'guardadas' | 'todas'

/** Qué pestañas cierra cada opción del menú de una pestaña (dentro de su grupo). */
export function pestanasACerrar(g: Grupo, clave: string, como: CerrarVarias, sucia: (clave: string) => boolean): string[] {
  const i = g.pestanas.indexOf(clave)
  switch (como) {
    case 'otras':
      return g.pestanas.filter((p) => p !== clave)
    case 'derecha':
      return i < 0 ? [] : g.pestanas.slice(i + 1)
    case 'guardadas':
      return g.pestanas.filter((p) => !sucia(p))
    case 'todas':
      return [...g.pestanas]
  }
}

/** Mueve una pestaña a otro grupo (crea el segundo si hace falta). */
export function moverPestana(grupos: readonly Grupo[], clave: string, destino: number): Grupo[] {
  const origen = grupoDe(grupos, clave)
  if (origen < 0 || origen === destino) return [...grupos]
  const sin = grupos.map((g, i) => (i === origen ? { ...g } : g))
  const quitado = quitarPestanas(sin, new Set([clave]))
  // Si al quitar se fue un grupo, el índice de destino se recalcula.
  const d = quitado.length < grupos.length && origen < destino ? destino - 1 : Math.min(destino, quitado.length)
  return abrirPestana(quitado, d, clave, false).grupos
}

/** Pila de pestañas cerradas (para Ctrl+Shift+T), sin repetidos y con tope. */
export function apilarCerradas(pila: readonly string[], claves: readonly string[], tope = 30): string[] {
  const s = pila.filter((p) => !claves.includes(p))
  return [...s, ...claves].slice(-tope)
}

// ---------------------------------------------------------------- símbolos (Ctrl+Shift+O)

export interface Simbolo {
  nombre: string
  tipo: 'función' | 'clase' | 'interfaz' | 'tipo' | 'variable' | 'método' | 'título' | 'enum' | 'selector'
  linea: number
  /** Nivel de sangría o de título (para ordenar y sangrar). */
  nivel: number
}

type Regla = [RegExp, Simbolo['tipo']]

const REGLAS_JS: Regla[] = [
  [/^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/, 'función'],
  [/^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/, 'clase'],
  [/^\s*(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)/, 'interfaz'],
  [/^\s*(?:export\s+)?type\s+([A-Za-z_$][\w$]*)\s*(?:<[^=]*>)?\s*=/, 'tipo'],
  [/^\s*(?:export\s+)?(?:const\s+)?enum\s+([A-Za-z_$][\w$]*)/, 'enum'],
  [/^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::[^=]+)?=>/, 'función'],
  [/^\s*(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:forwardRef|memo|React\.memo|createContext|styled)\b/, 'variable'],
  [/^\s*(?:export\s+)?const\s+([A-Z][A-Z0-9_]+)\s*(?::[^=]+)?=/, 'variable'],
  [/^\s+(?:(?:public|private|protected|static|readonly|async|override|get|set)\s+)*([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\([^)]*\)\s*(?::\s*[^{=]+)?\{\s*$/, 'método']
]
const NO_METODO = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'else', 'do', 'try', 'with'])

const REGLAS: Record<string, Regla[]> = {
  js: REGLAS_JS,
  py: [
    [/^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)/, 'función'],
    [/^\s*class\s+([A-Za-z_]\w*)/, 'clase']
  ],
  go: [
    [/^func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/, 'función'],
    [/^type\s+([A-Za-z_]\w*)\s+(?:struct|interface)/, 'clase']
  ],
  rs: [
    [/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)/, 'función'],
    [/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait)\s+([A-Za-z_]\w*)/, 'clase']
  ],
  php: [
    [/^\s*(?:(?:public|private|protected|static|abstract|final)\s+)*function\s+&?([A-Za-z_]\w*)/, 'función'],
    [/^\s*(?:abstract\s+|final\s+)?(?:class|interface|trait|enum)\s+([A-Za-z_]\w*)/, 'clase']
  ],
  java: [
    [/^\s*(?:(?:public|private|protected|static|final|abstract|data|sealed|open)\s+)*(?:class|interface|enum|record|object)\s+([A-Za-z_]\w*)/, 'clase'],
    [/^\s*(?:(?:public|private|protected|static|final|abstract|synchronized|override|suspend)\s+)+(?:<[^>]+>\s+)?[\w<>[\],.? ]+\s+([A-Za-z_]\w*)\s*\(/, 'método'],
    [/^\s*(?:(?:private|public|override|suspend|internal)\s+)*fun\s+(?:<[^>]+>\s+)?(?:[\w.]+\.)?([A-Za-z_]\w*)/, 'función']
  ],
  rb: [
    [/^\s*def\s+(?:self\.)?([A-Za-z_]\w*[?!]?)/, 'función'],
    [/^\s*(?:class|module)\s+([A-Z]\w*)/, 'clase']
  ],
  sh: [[/^\s*(?:function\s+)?([A-Za-z_][\w-]*)\s*\(\)\s*\{?/, 'función']],
  css: [[/^([^\s{@][^{]*?)\s*\{/, 'selector']]
}
const FAMILIA: Record<string, string> = {
  js: 'js', jsx: 'js', mjs: 'js', cjs: 'js', ts: 'js', tsx: 'js', mts: 'js', cts: 'js', vue: 'js', svelte: 'js',
  py: 'py', go: 'go', rs: 'rs', php: 'php', java: 'java', kt: 'java', kts: 'java', cs: 'java', rb: 'rb',
  sh: 'sh', bash: 'sh', zsh: 'sh', css: 'css', scss: 'css', less: 'css'
}

const extDe = (ruta: string): string => {
  const n = ruta.split('/').pop() ?? ''
  const i = n.lastIndexOf('.')
  return i > 0 ? n.slice(i + 1).toLowerCase() : ''
}

/** Símbolos de un archivo (por expresiones regulares línea a línea: rápido y sin cargar el analizador del lenguaje). */
export function simbolosDe(ruta: string, texto: string, tope = 2000): Simbolo[] {
  const ext = extDe(ruta)
  const lineas = texto.split('\n')
  const salida: Simbolo[] = []
  if (ext === 'md' || ext === 'markdown' || ext === 'mdx') {
    let cerca = false
    lineas.forEach((l, i) => {
      if (/^\s*(```|~~~)/.test(l)) cerca = !cerca
      const m = !cerca && /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(l)
      if (m) salida.push({ nombre: m[2]!, tipo: 'título', linea: i + 1, nivel: m[1]!.length - 1 })
    })
    return salida.slice(0, tope)
  }
  const reglas = REGLAS[FAMILIA[ext] ?? ''] ?? REGLAS_JS
  for (let i = 0; i < lineas.length && salida.length < tope; i++) {
    const l = lineas[i]!
    if (l.length > 400 || /^\s*(\/\/|#(?!\w)|\*|\/\*)/.test(l)) continue
    for (const [re, tipo] of reglas) {
      const m = re.exec(l)
      if (!m || !m[1] || (tipo === 'método' && NO_METODO.has(m[1]))) continue
      salida.push({ nombre: m[1].trim(), tipo, linea: i + 1, nivel: Math.floor((l.length - l.trimStart().length) / 2) })
      break
    }
  }
  return salida
}

// ---------------------------------------------------------------- margen de git

export interface MarcaMargen {
  /** Línea del texto actual (1…n). En `borrada`, la línea tras la que faltan las quitadas (0 = antes de la primera). */
  linea: number
  tipo: 'agregada' | 'modificada' | 'borrada'
}

/** Marcas del margen comparando el texto actual con el de `HEAD` (como las barras de color de VS Code). */
export function marcasMargen(base: string, actual: string, tope = 5000): MarcaMargen[] {
  const a = textoEditor(base).split('\n') // HEAD llega con los «\r\n» del archivo; el editor, sin ellos
  const b = actual.split('\n')
  if (a.length + b.length > 40_000) return [] // archivos enormes: no merece la pena
  const salida: MarcaMargen[] = []
  let desfase = 0 // líneas de más (o de menos) en `b` respecto a `a` antes del tramo
  for (const c of cambiosDeLineas(a, b)) {
    const inicioB = c.desde + desfase
    const quitadas = c.hasta - c.desde
    const puestas = c.nuevas.length
    if (quitadas === 0) for (let k = 0; k < puestas; k++) salida.push({ linea: inicioB + k + 1, tipo: 'agregada' })
    else if (puestas === 0) salida.push({ linea: inicioB, tipo: 'borrada' })
    else for (let k = 0; k < puestas; k++) salida.push({ linea: inicioB + k + 1, tipo: 'modificada' })
    desfase += puestas - quitadas
    if (salida.length >= tope) break
  }
  return salida.slice(0, tope)
}

// ---------------------------------------------------------------- barra de estado

/** Sangría que usa el texto: tabulaciones o N espacios (el paso más común entre líneas seguidas). */
export function sangriaDe(texto: string): { tipo: 'espacios' | 'tabulaciones'; ancho: number } {
  let tabs = 0
  let espacios = 0
  const pasos = new Map<number, number>()
  let previa = 0
  for (const l of texto.split('\n', 5000)) {
    if (!l.trim()) continue
    if (l.startsWith('\t')) {
      tabs++
      continue
    }
    const n = l.length - l.trimStart().length
    if (n > 0) espacios++
    const d = Math.abs(n - previa)
    if (d >= 2 && d <= 8) pasos.set(d, (pasos.get(d) ?? 0) + 1)
    previa = n
  }
  if (tabs > espacios) return { tipo: 'tabulaciones', ancho: 4 }
  let ancho = 2
  let mejor = 0
  for (const [d, n] of pasos) if (n > mejor) (mejor = n), (ancho = d)
  return { tipo: 'espacios', ancho }
}

/** Fin de línea dominante. */
export const finDeLinea = (texto: string): 'LF' | 'CRLF' => {
  const crlf = texto.match(/\r\n/g)?.length ?? 0
  const lf = (texto.match(/\n/g)?.length ?? 0) - crlf
  return crlf > lf ? 'CRLF' : 'LF'
}

/**
 * CodeMirror trabaja siempre con «\n» (parte también por «\r\n» y «\r» suelto): el texto del disco se normaliza al abrirlo y
 * se compara así con el del editor; al guardar, `textoDisco` le devuelve el fin de línea del archivo. Sin esto, guardar un
 * archivo CRLF lo pasaba entero a LF.
 */
export const textoEditor = (texto: string): string => texto.replace(/\r\n?/g, '\n')
export const textoDisco = (texto: string, eol: 'LF' | 'CRLF'): string => (eol === 'CRLF' ? texto.replace(/\r?\n/g, '\r\n') : texto)

/**
 * Prefijo del proyecto dentro de su repositorio («paquete/»; '' si es la raíz; null si no está dentro). `git:operar` da las
 * rutas desde la raíz del repositorio y el editor las quiere relativas al proyecto.
 */
export function prefijoProyecto(raizRepo: string, raizProyecto: string): string | null {
  const partes = (r: string): string[] => r.split(/[\\/]+/).filter(Boolean)
  const a = partes(raizRepo)
  const b = partes(raizProyecto)
  if (b.length < a.length || a.some((s, i) => s !== b[i])) return null
  const resto = b.slice(a.length).join('/')
  return resto ? `${resto}/` : ''
}

/** Ruta de un cambio de git (desde la raíz del repositorio) dentro del proyecto; null si es de fuera del proyecto. */
export const rutaEnProyecto = (rutaRepo: string, prefijo: string): string | null => (rutaRepo.startsWith(prefijo) ? rutaRepo.slice(prefijo.length) : null)

// ---------------------------------------------------------------- paleta

export type ModoPaleta = 'archivos' | 'comandos' | 'simbolos' | 'linea'

/** Modo según el primer carácter de lo escrito (`>` comandos, `@` símbolos, `:` línea) y la consulta sin él. */
export function modoPaleta(texto: string): { modo: ModoPaleta; consulta: string } {
  if (texto.startsWith('>')) return { modo: 'comandos', consulta: texto.slice(1).trim() }
  if (texto.startsWith('@')) return { modo: 'simbolos', consulta: texto.slice(1).trim() }
  if (texto.startsWith(':')) return { modo: 'linea', consulta: texto.slice(1).trim() }
  return { modo: 'archivos', consulta: texto.trim() }
}

/** «42», «42:7» o «42,7» → línea y columna. */
export function lineaColumna(consulta: string): { linea: number; col: number } | null {
  const m = /^(\d+)(?:\s*[:,]\s*(\d+))?$/.exec(consulta.trim())
  return m ? { linea: Number(m[1]), col: m[2] ? Number(m[2]) : 1 } : null
}

const sinAcentos = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Filtro de comandos y símbolos: todas las palabras escritas deben aparecer (sin acentos ni mayúsculas); primero los que empiezan igual. */
export function filtrarPorTexto<T>(items: readonly T[], consulta: string, texto: (x: T) => string): T[] {
  const palabras = sinAcentos(consulta).split(/\s+/).filter(Boolean)
  if (!palabras.length) return [...items]
  const con = items.map((x) => ({ x, t: sinAcentos(texto(x)) })).filter(({ t }) => palabras.every((p) => t.includes(p)))
  return con.sort((a, b) => Number(!a.t.startsWith(palabras[0]!)) - Number(!b.t.startsWith(palabras[0]!))).map(({ x }) => x)
}
