/**
 * Título de una conversación a partir de lo que respondió el modelo barato. A veces no obedece y contesta a la conversación
 * («Esa respuesta ya está dada en el hilo: `suma.js`…»), intenta usar una herramienta (`<invoke_tool name="Bash">`) o, con una
 * petición corta («Responde solo ok», «hola»), repite la `respuesta` de la conversación: eso no es un título y se descarta
 * (`undefined`), para que se quede el del principio de la petición.
 */
export function tituloDeRespuesta(texto: string, respuesta?: string): string | undefined {
  const titulo = (texto.split('\n')[0] ?? '')
    .replace(/^\s*(?:\*\*)?\s*(?:t[ií]tulo|title)\s*:\s*(?:\*\*)?\s*/i, '') // «Título: …» (Haiku a veces lo antepone)
    .replace(/^["'«“]+|["'»”.]+$/g, '')
    .trim()
  if (!titulo || /[<>`{}]/.test(titulo) || titulo.split(/\s+/).length > 10) return undefined
  if (respuesta !== undefined && comparable(titulo) === comparable(respuesta.trim().split('\n')[0] ?? '')) return undefined
  return titulo.slice(0, 70)
}

/** Minúsculas, sin acentos, signos ni espacios repetidos: «¡Hola! ¿Qué tal?» = «hola que tal». */
const comparable = (t: string): string =>
  t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
