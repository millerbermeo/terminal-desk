import { COMANDOS_CLAUDE, COMANDOS_INCLUIDOS, NOMBRES_CLAUDE_CODE, PLANTILLAS_INCLUIDAS, expandirPlantilla, type ComandoUsuario } from '@shared/core/comandos'

/**
 * Comandos «/» escritos en el chat del celular: lo mismo que hace `ChatAgente#comandoSlash` en el escritorio, sin lo que solo
 * tiene sentido en su interfaz (abrir paneles, cambiar de modo: en el celular eso son botones). Puro.
 */
export type ComandoRemoto =
  | { tipo: 'prompt'; prompt: string; modo?: 'flujo' }
  | { tipo: 'ejecutable'; nombre: string; argumentos: string }
  | { tipo: 'error'; mensaje: string }

const SOLO_INTERFAZ: Record<string, string> = {
  chat: 'Ya estás en el chat.',
  modo: 'Cambia la autonomía con el selector de arriba del chat.',
  nueva: 'Vuelve atrás y pulsa «Nueva conversación».',
  historial: 'Las conversaciones anteriores están en la pantalla del equipo.',
  permisos: 'Los permisos se gestionan en Odesk Code, en el PC.',
  comandos: 'Los comandos se crean en Odesk Code, en el PC.',
  ayuda: 'Escribe «/» para ver la lista de comandos.'
}

export function interpretarComando(linea: string, ctx: { proyecto: boolean; grupo: boolean; comandos: readonly ComandoUsuario[] }): ComandoRemoto {
  const m = /^\/([a-z0-9_-]+)\s*([\s\S]*)$/i.exec(linea.trim())
  const nombre = m?.[1]?.toLowerCase() ?? ''
  const resto = (m?.[2] ?? '').trim()
  const sinProyecto = (que: string): ComandoRemoto => ({ tipo: 'error', mensaje: `${que} necesita un proyecto: abre la conversación desde un proyecto.` })

  switch (nombre) {
    case 'flujo':
      if (!ctx.proyecto) return sinProyecto('El flujo')
      if (!resto) return { tipo: 'error', mensaje: 'Uso: /flujo <petición>' }
      return { tipo: 'prompt', prompt: resto, modo: 'flujo' }
    case 'plan':
      if (!ctx.proyecto) return sinProyecto('El plan')
      if (!resto) return { tipo: 'error', mensaje: 'Uso: /plan <funcionalidad>' }
      return { tipo: 'prompt', prompt: expandirPlantilla(PLANTILLAS_INCLUIDAS.plan!, resto) }
    case 'explicar':
      if (!resto) return { tipo: 'error', mensaje: 'Uso: /explicar <archivo, carpeta, función o código>' }
      return { tipo: 'prompt', prompt: expandirPlantilla(PLANTILLAS_INCLUIDAS.explicar!, resto) }
    case 'tareas':
      if (!ctx.proyecto) return sinProyecto('Revisar las tareas')
      return { tipo: 'prompt', prompt: PLANTILLAS_INCLUIDAS.tareas! }
  }
  if (SOLO_INTERFAZ[nombre]) return { tipo: 'error', mensaje: SOLO_INTERFAZ[nombre]! }

  const oficial = COMANDOS_CLAUDE.find((x) => x.nombre === nombre)
  if (oficial?.ejecuta === 'app') return { tipo: 'error', mensaje: nombre === 'clear' ? SOLO_INTERFAZ.nueva! : SOLO_INTERFAZ.ayuda! }
  if (oficial) {
    if (ctx.grupo) return { tipo: 'error', mensaje: `«/${nombre}» trabaja sobre un proyecto, no sobre un grupo.` }
    return { tipo: 'prompt', prompt: linea.trim() } // va tal cual al CLI
  }
  if (NOMBRES_CLAUDE_CODE.has(nombre)) return { tipo: 'error', mensaje: `«/${nombre}» necesita la terminal interactiva de Claude Code: úsalo en una terminal con Claude Code.` }
  if (PLANTILLAS_INCLUIDAS[nombre]) {
    if (!ctx.proyecto) return sinProyecto(`«/${nombre}»`)
    return { tipo: 'prompt', prompt: expandirPlantilla(PLANTILLAS_INCLUIDAS[nombre]!, resto) }
  }
  const c = ctx.comandos.find((x) => x.nombre === nombre)
  if (!c) return { tipo: 'error', mensaje: `No existe el comando «/${nombre}». Escribe «/» para ver la lista.` }
  if (c.tipo === 'prompt') return { tipo: 'prompt', prompt: expandirPlantilla(c.plantilla ?? '', resto) }
  if (!ctx.proyecto) return sinProyecto(`«/${nombre}»`)
  return { tipo: 'ejecutable', nombre, argumentos: resto }
}

/** Lista para autocompletar en el celular: incluidos, los de Claude Code que van al CLI y los del usuario. */
export function listaComandos(comandos: readonly ComandoUsuario[]): { nombre: string; descripcion: string; uso?: string }[] {
  const fuera = new Set(Object.keys(SOLO_INTERFAZ))
  return [
    ...COMANDOS_INCLUIDOS.filter((c) => !fuera.has(c.nombre)).map((c) => ({ nombre: c.nombre, descripcion: c.descripcion, uso: c.uso })),
    ...COMANDOS_CLAUDE.filter((c) => c.ejecuta === 'cli').map((c) => ({ nombre: c.nombre, descripcion: c.descripcion, uso: c.uso })),
    ...comandos.map((c) => ({ nombre: c.nombre, descripcion: c.descripcion || (c.tipo === 'ejecutable' ? 'Comando del proyecto' : 'Plantilla'), uso: `/${c.nombre}` }))
  ]
}
