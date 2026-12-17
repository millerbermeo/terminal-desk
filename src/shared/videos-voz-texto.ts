/**
 * Texto de la narración antes de mandarlo a un motor de voz. Kokoro-FastAPI solo normaliza el inglés (números, símbolos…): el resto
 * de idiomas llega al fonemizador tal cual (su `docs/configuration.md`). Por eso las cifras en español se pasan aquí a palabras, de
 * forma determinista y probada, en vez de depender de cómo las lea cada versión del servicio. Puro: sin dependencias.
 */

const UNIDADES = [
  'cero', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'trece', 'catorce', 'quince',
  'dieciséis', 'diecisiete', 'dieciocho', 'diecinueve', 'veinte', 'veintiuno', 'veintidós', 'veintitrés', 'veinticuatro', 'veinticinco',
  'veintiséis', 'veintisiete', 'veintiocho', 'veintinueve'
]
const DECENAS = ['', '', '', 'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa']
const CENTENAS = ['', 'ciento', 'doscientos', 'trescientos', 'cuatrocientos', 'quinientos', 'seiscientos', 'setecientos', 'ochocientos', 'novecientos']

/** Mayor entero que se dice como cantidad; más largo (un teléfono, un código) se dice cifra a cifra. */
const MAXIMO = 999_999_999_999

/** «uno» delante de un sustantivo o de «mil»/«millones»: uno → un, veintiuno → veintiún, treinta y uno → treinta y un. */
const apocopar = (t: string): string => t.replace(/veintiuno$/, 'veintiún').replace(/uno$/, 'un')

function hasta999(n: number): string {
  if (n < 30) return UNIDADES[n]!
  if (n < 100) {
    const u = n % 10
    return u ? `${DECENAS[Math.floor(n / 10)]} y ${UNIDADES[u]}` : DECENAS[Math.floor(n / 10)]!
  }
  if (n === 100) return 'cien'
  const r = n % 100
  return r ? `${CENTENAS[Math.floor(n / 100)]} ${hasta999(r)}` : CENTENAS[Math.floor(n / 100)]!
}

function hasta999999(n: number): string {
  if (n < 1000) return hasta999(n)
  const miles = Math.floor(n / 1000)
  const r = n % 1000
  const m = miles === 1 ? 'mil' : `${apocopar(hasta999(miles))} mil`
  return r ? `${m} ${hasta999(r)}` : m
}

/** Entero de 0 a 999 999 999 999 en palabras: 1500 → «mil quinientos», 21 000 000 → «veintiún millones». */
export function enteroEnLetras(n: number): string {
  if (!Number.isInteger(n) || n < 0 || n > MAXIMO) throw new Error(`Fuera de rango: ${n}`)
  if (n < 1_000_000) return hasta999999(n)
  const millones = Math.floor(n / 1_000_000)
  const r = n % 1_000_000
  const m = millones === 1 ? 'un millón' : `${apocopar(hasta999999(millones))} millones`
  return r ? `${m} ${hasta999999(r)}` : m
}

const cifraACifra = (d: string): string => [...d].map((c) => UNIDADES[Number(c)]).join(' ')

/** Parte entera: cantidad si cabe y no empieza por 0 (salvo el propio 0); si no, cifra a cifra (007, un teléfono largo). */
function parteEntera(d: string): string {
  if (d.length > 1 && d.startsWith('0')) return cifraACifra(d)
  const n = Number(d)
  return n <= MAXIMO ? enteroEnLetras(n) : cifraACifra(d)
}

/** Decimales: «3,25» → «veinticinco»; con cero delante o más de dos cifras, cifra a cifra («3,05» → «cero cinco»). */
const parteDecimal = (d: string): string => (d.length <= 2 && !d.startsWith('0') ? enteroEnLetras(Number(d)) : cifraACifra(d))

/** Palabras que siguen a «uno» sin que se apocope: «1 de cada 10» es «uno de cada diez», no «un de cada diez». */
const SIN_APOCOPE = new Set(['de', 'del', 'y', 'e', 'o', 'u', 'a', 'al', 'en', 'por', 'para', 'con', 'sin', 'entre', 'más', 'menos', 'que', 'es', 'son', 'se'])

/**
 * Cifras en palabras: «1.500» (punto de miles), «3,5» (coma decimal), «3.14» (punto decimal), «15 %» y enteros sueltos. No toca lo
 * que va pegado a letras («v2», «1º») ni versiones («1.2.3»): el fonemizador las lee como venían.
 */
const CIFRA = /(?<![\p{L}\p{N}_.,])(\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:[.,]\d+)?)(?![\p{L}\p{N}_]|[.,]\d)([ \u00a0\u202f]?%)?/gu

export function cifrasEnLetras(texto: string): string {
  return texto.replace(CIFRA, (todo: string, numero: string, porciento: string | undefined, pos: number, entero: string) => {
    const miles = /^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(numero)
    const limpio = miles ? numero.replace(/\./g, '') : numero
    const [ent, dec] = limpio.split(/[.,]/) as [string, string | undefined]
    const separador = miles || limpio.includes(',') ? 'coma' : 'punto'
    let dicho = dec === undefined ? parteEntera(ent) : `${parteEntera(ent)} ${separador} ${parteDecimal(dec)}`
    if (porciento) return `${dicho} por ciento`
    if (dec === undefined) {
      const siguiente = /^\s+([\p{L}]+)/u.exec(entero.slice(pos + todo.length))?.[1]?.toLowerCase()
      if (siguiente && !SIN_APOCOPE.has(siguiente)) dicho = apocopar(dicho)
    }
    return dicho
  })
}

/**
 * Texto que se manda al motor: espacios juntados y, en español (`e`, la primera letra de las voces de Kokoro en español), las cifras
 * en palabras. Otros idiomas solo se limpian.
 */
export function prepararTextoVoz(texto: string, idioma: string): string {
  const limpio = texto.replace(/\s+/g, ' ').trim()
  return idioma === 'e' || idioma.startsWith('es') ? cifrasEnLetras(limpio) : limpio
}
