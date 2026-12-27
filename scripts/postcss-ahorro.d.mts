/** Tipos de `postcss-ahorro.mjs` (lo importan `electron.vite.config.ts` y `tests/ahorro.test.ts`). */
export const RAIZ: string
export function partir(valor: string, separador: string): string[]
export function nombreDe(animacion: string): string
export function esGiro(nombre: string): boolean
export function declaracionesAhorro(valor: string): { prop: string; value: string }[] | null
export function prefijar(selector: string): string
declare function ahorro(): { postcssPlugin: string; Once(root: object): void }
declare namespace ahorro {
  const postcss: true
}
export default ahorro
