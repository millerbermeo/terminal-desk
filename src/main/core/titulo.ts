/**
 * Título de una conversación a partir de lo que respondió el modelo barato. A veces no obedece y contesta a la conversación
 * («Esa respuesta ya está dada en el hilo: `suma.js`…») o intenta usar una herramienta (`<invoke_tool name="Bash">`): eso no es
 * un título y se descarta (`undefined`), para que se quede el del principio de la petición.
 */
export function tituloDeRespuesta(texto: string): string | undefined {
  const titulo = (texto.split('\n')[0] ?? '').replace(/^["'«“]+|["'»”.]+$/g, '').trim()
  if (!titulo || /[<>`{}]/.test(titulo) || titulo.split(/\s+/).length > 10) return undefined
  return titulo.slice(0, 70)
}
