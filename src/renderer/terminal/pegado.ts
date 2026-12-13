import { avisosComando } from '../agente/markdown'

// Controles C0 (salvo tabulador y saltos de línea), DEL y C1. Un ESC dentro de lo pegado puede cerrar el «bracketed paste» antes de
// tiempo (`ESC[201~`): lo que va detrás llega al shell como tecleado y cada salto de línea lo ejecuta. xterm.js no los filtra.
const CONTROLES = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g

/** Lo que de verdad se pega: el texto sin caracteres de control ocultos. */
export function limpiarPegado(texto: string): string {
  return texto.replace(CONTROLES, '')
}

/**
 * Motivos para confirmar antes de pegar en la terminal. Con «bracketed paste» (bash ≥ 5.1, zsh) el shell recibe el texto como un
 * bloque y no ejecuta nada hasta pulsar Intro: entonces solo cuentan los comandos peligrosos. Sin él, cada salto de línea ejecuta lo
 * que lleva delante. Se analiza lo que se pegará (`limpiarPegado`) y se avisa si traía caracteres de control.
 */
export function avisosPegado(texto: string, bracketed: boolean): string[] {
  const avisos: string[] = []
  const limpio = limpiarPegado(texto)
  if (limpio !== texto) avisos.push('Trae caracteres de control ocultos (se quitan al pegar): pueden ser un intento de ejecutar algo sin que lo veas.')
  if (!bracketed) {
    const sinFinal = limpio.replace(/(?:\r\n|\r|\n)$/, '')
    if (/[\r\n]/.test(sinFinal)) avisos.push(`Tiene ${sinFinal.split(/\r\n|\r|\n/).length} líneas: cada una se ejecutará al pegarla.`)
    else if (sinFinal !== limpio) avisos.push('Termina en salto de línea: se ejecutará al pegarlo.')
  }
  return [...avisos, ...avisosComando(limpio)]
}

/** Ruta lista para escribir en el shell: entre comillas simples si hace falta. */
export function citarRuta(ruta: string): string {
  return /^[\w@%+=:,./-]+$/.test(ruta) ? ruta : `'${ruta.replace(/'/g, `'\\''`)}'`
}
