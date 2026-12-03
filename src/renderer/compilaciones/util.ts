import { NOMBRE_FORMATO, NOMBRE_MOTOR, type Compilacion, type EstadoEjecucion } from '@shared/compilaciones'

export const NOMBRE_ESTADO: Record<EstadoEjecucion, string> = {
  'en-cola': 'En cola',
  preparando: 'Preparando',
  compilando: 'Compilando',
  exito: 'Lista',
  error: 'Error',
  cancelada: 'Cancelada'
}

export const claseEstado = (e: EstadoEjecucion): string =>
  e === 'exito' ? 'ok' : e === 'error' ? 'error' : e === 'cancelada' ? 'tenue' : e === 'en-cola' ? 'cola' : 'vivo'

export function fechaCorta(ms: number): string {
  const d = new Date(ms)
  const hoy = new Date()
  const mismoDia = d.toDateString() === hoy.toDateString()
  const hora = d.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })
  return mismoDia ? `hoy ${hora}` : `${d.toLocaleDateString('es', { day: 'numeric', month: 'short' })} ${hora}`
}

export const descripcion = (c: Compilacion): string =>
  `${c.config.plataforma === 'android' ? 'Android' : 'iOS'} · ${NOMBRE_MOTOR[c.config.motor]} · ${c.config.entorno} · ${NOMBRE_FORMATO[c.config.formato]}${c.config.variante === 'debug' ? ' (debug)' : ''}`

export const versionTexto = (c: Pick<Compilacion, 'version' | 'config'>): string | undefined => {
  const v = c.version
  if (!v?.version) return undefined
  const build = c.config.plataforma === 'android' ? v.versionCode : v.buildNumber
  return `${v.version}${build !== undefined && build !== '' ? ` (${build})` : ''}`
}

/** Mensaje para el Asistente del proyecto cuando una compilación falla: resumen del error y final del log. */
export function mensajeAyuda(c: Compilacion, finalLog: string): string {
  const d = c.error?.diagnosticos ?? []
  return [
    `La compilación de ${c.appNombre} (${descripcion(c)}) falló. Ayúdame a entender la causa y arreglarla.`,
    c.git ? `Rama ${c.git.rama ?? '?'} · commit ${c.git.commit ?? '?'}${c.git.sucio ? ' (con cambios sin commit)' : ''}.` : '',
    d.length ? `Odesk detectó: ${d.map((x) => `${x.titulo} — ${x.causa}`).join('; ')}.` : '',
    c.error?.resumen ? `Resumen del error:\n\`\`\`text\n${c.error.resumen}\n\`\`\`` : '',
    `Final del log:\n\`\`\`text\n${finalLog.slice(-12_000)}\n\`\`\``
  ]
    .filter(Boolean)
    .join('\n\n')
}
