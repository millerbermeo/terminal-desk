import { avisosComando } from '../agente/markdown'

/**
 * Motivos para confirmar antes de pegar en la terminal. Con «bracketed paste» (bash ≥ 5.1, zsh) el shell recibe el texto como un
 * bloque y no ejecuta nada hasta pulsar Intro: entonces solo cuentan los comandos peligrosos. Sin él, cada salto de línea ejecuta lo
 * que lleva delante.
 */
export function avisosPegado(texto: string, bracketed: boolean): string[] {
  const avisos: string[] = []
  if (!bracketed) {
    const sinFinal = texto.replace(/\r?\n$/, '')
    if (/[\r\n]/.test(sinFinal)) avisos.push(`Tiene ${sinFinal.split(/\r?\n|\r/).length} líneas: cada una se ejecutará al pegarla.`)
    else if (sinFinal !== texto) avisos.push('Termina en salto de línea: se ejecutará al pegarlo.')
  }
  return [...avisos, ...avisosComando(texto)]
}

/** Ruta lista para escribir en el shell: entre comillas simples si hace falta. */
export function citarRuta(ruta: string): string {
  return /^[\w@%+=:,./-]+$/.test(ruta) ? ruta : `'${ruta.replace(/'/g, `'\\''`)}'`
}
