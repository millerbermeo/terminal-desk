import type { Herramienta } from '../tools/registro'
import { Agente } from './agente'

export const HERRAMIENTA_DELEGAR = 'delegar'

/**
 * Herramienta `delegar` de un agente con subagentes: el hijo arranca con contexto limpio (solo la tarea)
 * y al padre solo vuelve su respuesta final, así el contexto del padre no se llena con el trabajo del hijo.
 */
export function herramientaDelegar(
  padre: Agente,
  ejecutarHijo: (hijo: Agente, tarea: string, llamadaId?: string) => Promise<{ texto: string; error?: boolean }>
): Herramienta & { delegar(entrada: Record<string, unknown>, llamadaId: string): Promise<{ texto: string; error?: boolean }> } {
  const libres = padre.subagentes.size === 0 ? padre.def.subagentesLibres : undefined
  if (libres) return delegarLibre(padre, libres, ejecutarHijo)
  const nombres = [...padre.subagentes.keys()]
  const delegar = async (entrada: Record<string, unknown>, llamadaId?: string): Promise<{ texto: string; error?: boolean }> => {
    const hijo = padre.subagentes.get(String(entrada.agente))
    if (!hijo) return { texto: `Subagente desconocido: ${String(entrada.agente)}`, error: true }
    return ejecutarHijo(hijo, String(entrada.tarea), llamadaId)
  }
  return {
    nombre: HERRAMIENTA_DELEGAR,
    descripcion:
      'Delega una tarea autocontenida en un subagente. No ve esta conversación: incluye en «tarea» todo el contexto necesario.\n' +
      [...padre.subagentes.values()].map((s) => `- ${s.nombre}: ${s.def.descripcion}`).join('\n'),
    esquema: {
      type: 'object',
      properties: { agente: { type: 'string', enum: nombres }, tarea: { type: 'string' } },
      required: ['agente', 'tarea']
    },
    riesgo: 'lectura', // delegar no actúa por sí mismo: las herramientas del hijo pasan por su propia política
    ejecutar: (entrada) => delegar(entrada),
    /** Igual que `ejecutar`, con el id de la llamada: los eventos del hijo lo llevan como `padre`. */
    delegar: (entrada, llamadaId) => delegar(entrada, llamadaId)
  }
}

const SISTEMA_LIBRE =
  'Eres un subagente: otro agente te encargó una tarea concreta y solo ve tu respuesta final. No ves su conversación: todo lo que ' +
  'necesitas está en el encargo. Usa las herramientas para comprobar antes de afirmar, no salgas del encargo y termina con un ' +
  'resultado breve y concreto (hallazgos con rutas de archivo, o qué cambiaste y por qué). Responde en español.'

/** `delegar` sin lista fija: el modelo crea el subagente que necesita escribiendo el encargo y eligiendo su acceso. */
function delegarLibre(
  padre: Agente,
  libres: NonNullable<Agente['def']['subagentesLibres']>,
  ejecutarHijo: (hijo: Agente, tarea: string, llamadaId?: string) => Promise<{ texto: string; error?: boolean }>
): ReturnType<typeof herramientaDelegar> {
  const delegar = async (entrada: Record<string, unknown>, llamadaId?: string): Promise<{ texto: string; error?: boolean }> => {
    const tarea = String(entrada.tarea ?? '').trim()
    if (!tarea) return { texto: 'Falta «tarea»: el encargo completo para el subagente.', error: true }
    const escribe = entrada.acceso === 'escritura'
    const nombre = String(entrada.nombre ?? '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'subagente'
    const hijo = new Agente({
      nombre,
      descripcion: 'Subagente creado por el modelo para una tarea concreta.',
      sistema: SISTEMA_LIBRE,
      ...(escribe ? (padre.def.herramientas ? { herramientas: padre.def.herramientas } : {}) : { herramientas: libres.lectura }),
      maxPasos: libres.maxPasos ?? 20
    })
    return ejecutarHijo(hijo, tarea, llamadaId)
  }
  return {
    nombre: HERRAMIENTA_DELEGAR,
    descripcion:
      'Crea un subagente para una subtarea autocontenida y espera su resultado (es síncrono). Úsalo solo si la tarea tiene cuerpo: ' +
      'explorar mucho código sin llenar tu contexto, o una parte del trabajo que se puede hacer aparte (varias llamadas a la vez se ' +
      'ejecutan en paralelo). Lo pequeño hazlo tú: el subagente empieza sin contexto. No ve esta conversación: escribe en «tarea» todo ' +
      'lo que necesita (qué hacer, rutas exactas, criterios, qué devolver).',
    esquema: {
      type: 'object',
      properties: {
        tarea: { type: 'string', description: 'Encargo completo y autocontenido.' },
        acceso: { type: 'string', enum: ['lectura', 'escritura'], description: 'lectura (por defecto): solo explora; escritura: también puede modificar archivos.' },
        nombre: { type: 'string', description: 'Nombre corto del subagente para mostrarlo (p. ej. «buscar-rutas»).' }
      },
      required: ['tarea']
    },
    riesgo: 'lectura', // delegar no actúa por sí mismo: las herramientas del hijo pasan por su propia política
    ejecutar: (entrada) => delegar(entrada),
    delegar: (entrada, llamadaId) => delegar(entrada, llamadaId)
  }
}
