export interface Hallazgo {
  regla: string
  mensaje: string
  linea?: number
  /** Nombre del patrón que lo detectó (p. ej. `SECRETO_GENERICO`, «token de GitHub»). */
  tipo?: string
}

interface PatronSecreto {
  nombre: string
  patron: RegExp
}

/**
 * El único patrón que no reconoce un formato concreto de credencial, solo «clave = "valor"»: es el que más falsos positivos da
 * (etiquetas, nombres de campo, ejemplos de documentación). Los demás (claves de AWS, tokens de GitHub, JWT…) son casi seguros.
 */
export const SECRETO_GENERICO = 'secreto asignado en el código'

const PATRONES: PatronSecreto[] = [
  { nombre: 'clave privada', patron: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY(?: BLOCK)?-----/ },
  { nombre: 'clave de AWS', patron: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { nombre: 'token de GitHub', patron: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b|\bgithub_pat_[A-Za-z0-9_]{40,}\b/ },
  { nombre: 'clave de Anthropic', patron: /\bsk-ant-[A-Za-z0-9_-]{20,}/ },
  { nombre: 'clave de OpenAI', patron: /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}/ },
  { nombre: 'token de Slack', patron: /\bxox[abprs]-[A-Za-z0-9-]{10,}/ },
  { nombre: 'clave de Google', patron: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { nombre: 'clave de Stripe', patron: /\b[sr]k_live_[0-9A-Za-z]{20,}/ },
  { nombre: 'JWT', patron: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
  { nombre: 'credenciales en una URL', patron: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/]+:[^\s@/]{3,}@[^\s/]+/i },
  {
    nombre: SECRETO_GENERICO,
    patron: /\b(?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret)\b["']?\s*[:=]\s*["'][^"'\s${}<>]{8,}["']/i
  }
]

// Valores de ejemplo que no son secretos reales. Además, en «clave = "valor"» (termina en comilla), valores que son texto y no una
// credencial: una palabra con acentos o ñ (la etiqueta «Contraseña»), el propio nombre del campo («Password», «Contrasena») o un
// nombre de campo que lo contiene («password_confirmation», «newPassword», «client_secret»). Sin dígitos ni símbolos.
// Sin la bandera `u`: el gancho de las terminales (`guardia.ts`) la reconstruye con `new RegExp(fuente, flags)`.
const FALSO_POSITIVO =
  /(example|ejemplo|placeholder|changeme|your[_-]|tu[_-]|xxxx|\*{4,}|<[^>]+>|dummy|test1234|password123)|["'](?=[A-Za-zÀ-ÿ]*[À-ÿ])[A-Za-zÀ-ÿ]+["']$|["'][A-Za-z_.-]*(?:password|passwd|contrase(?:ñ|n)a|secret|secreto|clave|token|api[_-]?key)[A-Za-z_.-]*["']$/i

const redactar = (t: string): string => (t.length <= 8 ? '****' : `${t.slice(0, 4)}…(${t.length} caracteres)`)

/** Busca credenciales en un texto. Nunca devuelve el secreto completo, solo un extracto redactado. */
export function detectarSecretos(texto: string): Hallazgo[] {
  const salida: Hallazgo[] = []
  texto.split('\n').forEach((linea, i) => {
    if (linea.length > 5000) return // minificados: no se escanean
    for (const { nombre, patron } of PATRONES) {
      const m = patron.exec(linea)
      if (!m || FALSO_POSITIVO.test(m[0])) continue
      salida.push({ regla: 'secreto', mensaje: `posible ${nombre} (${redactar(m[0])})`, linea: i + 1, tipo: nombre })
      break // un hallazgo por línea
    }
  })
  return salida
}

/** Sustituye las credenciales de un texto por `[REDACTADO:tipo]` (para trazas, logs e informes). */
export function redactarSecretos(texto: string): string {
  let salida = texto
  for (const { nombre, patron } of PATRONES) {
    salida = salida.replace(new RegExp(patron.source, patron.flags.replace('g', '') + 'g'), (m) => (FALSO_POSITIVO.test(m) ? m : `[REDACTADO:${nombre}]`))
  }
  return salida
}

/** Hallazgo dentro de un diff de git: archivo, línea en la versión nueva y descripción redactada. */
export interface HallazgoArchivo {
  archivo: string
  linea?: number
  mensaje: string
  tipo?: string
}

const CABECERA_HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/

/**
 * Credenciales en las líneas AÑADIDAS de un diff unificado (`git diff --cached -U0`). Lo que se quita o ya estaba no cuenta:
 * solo importa lo que el commit introduce. Los archivos binarios no traen líneas y se ignoran solos.
 */
export function secretosEnDiff(diff: string): HallazgoArchivo[] {
  const salida: HallazgoArchivo[] = []
  let archivo = ''
  let linea = 0
  for (const l of diff.split('\n')) {
    if (l.startsWith('+++ ')) {
      archivo = l === '+++ /dev/null' ? '' : l.slice(4).replace(/^b\//, '')
      continue
    }
    if (l.startsWith('--- ') || l.startsWith('diff --git ')) continue
    const hunk = CABECERA_HUNK.exec(l)
    if (hunk) {
      linea = Number(hunk[1])
      continue
    }
    if (!archivo) continue
    if (l.startsWith('+')) {
      const h = detectarSecretos(l.slice(1))[0]
      if (h) salida.push({ archivo, linea, mensaje: h.mensaje, ...(h.tipo ? { tipo: h.tipo } : {}) })
      linea++
    } else if (l.startsWith(' ')) linea++
  }
  return salida
}

/** Patrones en forma serializable, para el gancho de las terminales (un script aparte que no puede importar este módulo). */
export const PATRONES_SERIALIZADOS = PATRONES.map((p) => ({ nombre: p.nombre, fuente: p.patron.source, flags: p.patron.flags }))
export const FALSO_POSITIVO_SERIALIZADO = { fuente: FALSO_POSITIVO.source, flags: FALSO_POSITIVO.flags }

/** Resumen corto de hallazgos para mostrar a una persona («línea 3: posible token de GitHub (ghp_…(40 caracteres))»). */
export function describirHallazgos(hs: readonly { archivo?: string; linea?: number; mensaje: string }[], max = 5): string {
  const lineas = hs.slice(0, max).map((h) => `• ${h.archivo ? `${h.archivo}${h.linea ? `:${h.linea}` : ''}` : h.linea ? `línea ${h.linea}` : ''}${h.archivo || h.linea ? ' — ' : ''}${h.mensaje}`)
  if (hs.length > max) lineas.push(`• … y ${hs.length - max} más`)
  return lineas.join('\n')
}
