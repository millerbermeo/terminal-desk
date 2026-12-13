import type { ITheme } from '@xterm/xterm'

/**
 * Colores de las terminales. Solo en `#rgb`, `#rrggbb`, `#rrggbbaa` o `rgb()/rgba()`: xterm descarta un color con nombre que no sea
 * opaco (p. ej. `transparent`) y usa el suyo por defecto; así, un borde «transparent» del overview ruler salía blanco.
 */
export const TEMA_TERMINAL: ITheme = {
  background: '#00000000',
  foreground: '#e4e4e9',
  cursor: '#818cf8',
  selectionBackground: 'rgba(129, 140, 248, 0.32)',
  black: '#16181e', red: '#f87171', green: '#34d399', yellow: '#fbbf24',
  blue: '#818cf8', magenta: '#c084fc', cyan: '#67e8f9', white: '#d4d4dc',
  brightBlack: '#52525e', brightRed: '#fca5a5', brightGreen: '#6ee7b7', brightYellow: '#fde68a',
  brightBlue: '#a5b4fc', brightMagenta: '#d8b4fe', brightCyan: '#a5f3fc', brightWhite: '#f4f4f8',
  overviewRulerBorder: '#00000000' // sin borde junto a la barra de desplazamiento
}
