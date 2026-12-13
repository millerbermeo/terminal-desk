/** Tipos y saneado de los registros técnicos (errores, cierres inesperados…) que el escritorio guarda y sube a la cuenta. */

export type NivelRegistro = 'error' | 'warn' | 'info'

export interface EntradaRegistro {
  level: NivelRegistro
  /** `main`, `renderer`, `gpu`, `proceso`. */
  source: string
  /** Clasificación corta para agrupar (`render-process-gone`, `unresponsive`, `react`, `vista-vacia`…). */
  kind: string
  message: string
  stack?: string
  context?: Record<string, unknown>
  /** ms desde 1970 de cuando pasó. */
  at: number
}

export const MAX_MENSAJE = 2000
export const MAX_STACK = 8000

const PATRONES_SECRETOS: [RegExp, string][] = [
  [/GOCSPX-[A-Za-z0-9_-]+/g, 'GOCSPX-***'],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/g, 'gh*_***'],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, 'github_pat_***'],
  [/\bglpat-[A-Za-z0-9_-]{16,}/g, 'glpat-***'],
  [/\bnpm_[A-Za-z0-9]{30,}/g, 'npm_***'],
  [/\bsk-[A-Za-z0-9_-]{20,}/g, 'sk-***'],
  [/\b([srp]k_(?:live|test)_)[A-Za-z0-9]{16,}/g, '$1***'],
  [/\bxox[a-z]-[A-Za-z0-9-]{10,}/g, 'xox*-***'],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, 'AKIA***'],
  [/\bAIza[0-9A-Za-z_-]{30,}/g, 'AIza***'],
  [/-----BEGIN [A-Z ]{0,40}PRIVATE KEY[A-Z ]{0,10}-----[\s\S]*?(?:-----END [A-Z ]{0,40}PRIVATE KEY[A-Z ]{0,10}-----|$)/g, '[clave privada]'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g, 'jwt.***'],
  [/(Bearer\s+)[A-Za-z0-9._~+/-]{12,}=*/gi, '$1***'],
  [/((?:password|passwd|secret|token|api[_-]?key)["']?\s*[:=]\s*["']?)[^\s"',;&]{4,}/gi, '$1***'],
  [/(\bAuthorization["']?\s*[:=]\s*["']?[A-Za-z]{3,10}\s+)[^\s"',;]{4,}/gi, '$1***'],
  [/\b([a-z][a-z0-9+.-]{1,20}:\/\/)[^/@\s:]*:[^/@\s]+@/gi, '$1***@']
]

const RECORTADO = '…[recortado]'
/** Mitades sueltas de un carácter de dos unidades (un emoji cortado): Postgres no las admite en `jsonb` y el lote entero se rechazaba. */
const SUELTAS = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g

/**
 * Quita de un texto lo que no debe salir del equipo: la carpeta personal (y el nombre de usuario en rutas de Linux/macOS/Windows),
 * tokens, claves y contraseñas con forma conocida. Lo que sale mide como mucho `max`, marca de recorte incluida: el servidor rechaza
 * lo que se pasa.
 */
export function sanear(texto: unknown, max: number, casa?: string): string {
  let t = typeof texto === 'string' ? texto : texto instanceof Error ? `${texto.name}: ${texto.message}` : String(texto ?? '')
  // Un texto enorme se corta antes de buscar en él (puede llegar un volcado de varios MB). El final se descarta hasta el último espacio
  // (300 caracteres como mucho): podría ser media credencial, que ya no se reconocería.
  const cortado = t.length > max * 4
  if (cortado) {
    let fin = max * 4
    while (fin > max * 4 - 300 && fin > 0 && !/\s/.test(t[fin - 1]!)) fin--
    t = t.slice(0, fin)
  }
  if (casa && casa.length > 1) t = t.split(casa).join('~')
  t = t.replace(/\/home\/[^/\s:'")]+/g, '/home/~').replace(/\/Users\/[^/\s:'")]+/g, '/Users/~').replace(/[A-Za-z]:\\Users\\[^\\\s:'")]+/g, 'C:\\Users\\~')
  for (const [re, por] of PATRONES_SECRETOS) t = t.replace(re, por)
  if (t.length > max || cortado) t = max > RECORTADO.length ? `${t.slice(0, max - RECORTADO.length)}${RECORTADO}` : t.slice(0, max)
  return t.replace(SUELTAS, '\uFFFD')
}

/** Contexto pequeño y sin objetos raros: solo escalares, a un nivel, con límite de claves. */
export function contextoSeguro(c: Record<string, unknown> | undefined, casa?: string): Record<string, unknown> {
  const salida: Record<string, unknown> = {}
  if (!c) return salida
  for (const [k, v] of Object.entries(c).slice(0, 20)) {
    if (typeof v === 'number' || typeof v === 'boolean') salida[k.slice(0, 40)] = v
    else if (typeof v === 'string') salida[k.slice(0, 40)] = sanear(v, 200, casa)
  }
  return salida
}

/** Clave para no repetir el mismo error mil veces seguidas (un bucle de renderizado puede generar miles). */
export const claveDeDuplicado = (e: Pick<EntradaRegistro, 'source' | 'kind' | 'message'>): string => `${e.source}|${e.kind}|${e.message.slice(0, 200)}`
