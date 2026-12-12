import type { AgenteDef } from './agents/agente'

const SOLO_LECTURA = ['leer_archivo', 'listar_directorio', 'ejecutar_comando'] as const

/**
 * Agente raíz por defecto. Escribir/ejecutar exige aprobación (la Fase 4 añade la confirmación en la UI). No tiene subagentes fijos:
 * con `delegar` crea los suyos cuando le conviene (encargo y acceso los decide el modelo).
 */
export const asistente: AgenteDef = {
  nombre: 'asistente',
  descripcion: 'Asistente de desarrollo del proyecto.',
  sistema:
    'Eres un asistente de desarrollo que trabaja dentro de un proyecto concreto. Usa las herramientas para leer el código antes de afirmar nada. ' +
    'Si una exploración es extensa o una parte del trabajo se puede hacer aparte, crea un subagente con «delegar» y un encargo completo. Responde en español, de forma concisa.',
  subagentesLibres: { lectura: [...SOLO_LECTURA, 'buscar_memoria'], maxPasos: 20 }
}

export const AGENTES_BASE: readonly AgenteDef[] = [asistente]

export const AGENTE_PLANIFICADOR = 'planificador'
export const AGENTE_GENERADOR = 'generador'

/** Fase de planificación del flujo de desarrollo: solo lectura. */
export const planificador: AgenteDef = {
  nombre: AGENTE_PLANIFICADOR,
  descripcion: 'Analiza el proyecto y propone un plan de implementación.',
  sistema:
    'Eres un arquitecto de software. Explora el proyecto (solo lectura) y produce un plan de implementación para la petición: ' +
    'lista numerada de pasos, archivos a crear o modificar (con rutas), riesgos y cómo verificarlo. No modificas nada. ' +
    'Responde únicamente con el plan, en español.',
  herramientas: [...SOLO_LECTURA, 'buscar_memoria'],
  maxPasos: 15
}

/** Fase de generación: puede escribir archivos (solo tras aprobar el plan). */
export const generador: AgenteDef = {
  nombre: AGENTE_GENERADOR,
  descripcion: 'Implementa un plan aprobado.',
  sistema:
    'Eres un ingeniero de software. Implementa el plan aprobado modificando solo los archivos necesarios, siguiendo las convenciones del proyecto. ' +
    'No ejecutas las pruebas: se ejecutan después de forma automática. Al terminar, resume en español qué cambiaste (archivos y motivo).',
  herramientas: [...SOLO_LECTURA, 'escribir_archivo', 'buscar_memoria'],
  maxPasos: 30
}
