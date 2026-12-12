import { redactarSecretos } from '../../main/core/guardrails/secretos'
import type { ComandoTerminado } from './comandos'

/**
 * «Explicar con IA» de un comando que falló: arma el mensaje para el Asistente del proyecto (comando, código, carpeta y el final de
 * su salida, con las credenciales tapadas) y se lo pide a `App`, que abre el chat del proyecto y lo envía.
 */
export const EVENTO_EXPLICAR = 'odesk:terminal-explicar'
export interface DetalleExplicar {
  proyectoId: string
  mensaje: string
}

const MAX_LINEAS = 150
const MAX_CARACTERES = 12_000

export function mensajeExplicar(c: ComandoTerminado): string {
  let salida = c.salida.split('\n').slice(-MAX_LINEAS).join('\n')
  if (salida.length > MAX_CARACTERES) salida = `…${salida.slice(-MAX_CARACTERES)}`
  const recortada = c.salida.split('\n').length > MAX_LINEAS || c.salida.length > MAX_CARACTERES
  return redactarSecretos(
    [
      `En la terminal de este proyecto falló un comando (código de salida ${c.codigo}${c.cwd ? `, carpeta ${c.cwd}` : ''}).`,
      'Explica la causa y cómo arreglarlo. Si la corrección es clara y está en el código del proyecto, propónla; no ejecutes nada que cambie el sistema sin preguntarme.',
      '',
      '```console',
      `$ ${c.comando}`,
      salida || '(sin salida)',
      '```',
      ...(recortada ? ['', `(Solo las últimas ${MAX_LINEAS} líneas de la salida.)`] : [])
    ].join('\n')
  )
}

export function pedirExplicacion(proyectoId: string, mensaje: string): void {
  window.dispatchEvent(new CustomEvent<DetalleExplicar>(EVENTO_EXPLICAR, { detail: { proyectoId, mensaje } }))
}
