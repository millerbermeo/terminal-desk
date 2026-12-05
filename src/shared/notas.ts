// Notas personales de la cuenta (escritorio y app móvil). Copia exacta en terminal-desk-mobile/src/escritorio/notas.ts.
// Viven en el servidor (`/notas` de terminal-desk-api): las mismas en todos los equipos y en el celular.

export const MAX_TITULO_NOTA = 200
export const MAX_CONTENIDO_NOTA = 20_000

export interface Nota {
  id: string
  titulo: string
  contenido: string
  fijada: boolean
  /** ISO. */
  creada: string
  /** ISO. */
  actualizada: string
}

/** Lo que guarda y devuelve el API (`/notas`). */
export interface NotaServidor {
  id: string
  title: string
  body: string
  pinned: boolean
  createdAt: string
  updatedAt: string
}

export interface CambiosNota {
  titulo?: string
  contenido?: string
  fijada?: boolean
}

export interface OperacionesNotas {
  listar: { entrada: Record<string, never>; salida: Nota[] }
  crear: { entrada: CambiosNota; salida: Nota }
  actualizar: { entrada: CambiosNota & { id: string }; salida: Nota }
  eliminar: { entrada: { id: string }; salida: { ok: true } }
}

export type NombreOperacionNotas = keyof OperacionesNotas

export function notaDeServidor(n: NotaServidor): Nota {
  return { id: n.id, titulo: n.title ?? '', contenido: n.body ?? '', fijada: n.pinned === true, creada: String(n.createdAt), actualizada: String(n.updatedAt) }
}

/** Cuerpo para el API con solo lo que cambia (los nombres del servidor). */
export function cambiosAServidor(c: CambiosNota): Partial<Pick<NotaServidor, 'title' | 'body' | 'pinned'>> {
  return {
    ...(c.titulo !== undefined ? { title: c.titulo } : {}),
    ...(c.contenido !== undefined ? { body: c.contenido } : {}),
    ...(c.fijada !== undefined ? { pinned: c.fijada } : {})
  }
}

/** Motivo por el que no se puede guardar (o `undefined` si vale). */
export function validarNota(c: CambiosNota): string | undefined {
  if (c.titulo !== undefined && c.titulo.length > MAX_TITULO_NOTA) return `El título no puede pasar de ${MAX_TITULO_NOTA} caracteres.`
  if (c.contenido !== undefined && c.contenido.length > MAX_CONTENIDO_NOTA) return `La nota no puede pasar de ${MAX_CONTENIDO_NOTA.toLocaleString('es')} caracteres.`
  return undefined
}

export const notaVacia = (c: CambiosNota): boolean => !c.titulo?.trim() && !c.contenido?.trim()

/** Título a mostrar: el propio o, si no tiene, la primera línea del contenido. */
export function tituloNota(n: Pick<Nota, 'titulo' | 'contenido'>): string {
  const t = n.titulo.trim()
  if (t) return t
  const linea = n.contenido.split('\n').find((l) => l.trim())?.trim() ?? ''
  return linea ? recortar(linea, 80) : 'Nota sin título'
}

/** Vista previa del contenido para la lista (sin la línea que ya hace de título). */
export function resumenNota(n: Pick<Nota, 'titulo' | 'contenido'>, max = 120): string {
  const lineas = n.contenido.split('\n').map((l) => l.trim()).filter(Boolean)
  if (!n.titulo.trim()) lineas.shift()
  return recortar(lineas.join(' · '), max)
}

/** Fijadas primero; dentro de cada grupo, la última editada primero. */
export function ordenarNotas(l: Nota[]): Nota[] {
  return [...l].sort((a, b) => Number(b.fijada) - Number(a.fijada) || b.actualizada.localeCompare(a.actualizada))
}

const plano = (t: string): string => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Busca en título y contenido, sin distinguir mayúsculas ni acentos; todas las palabras tienen que aparecer. */
export function filtrarNotas(l: Nota[], texto: string): Nota[] {
  const palabras = plano(texto).split(/\s+/).filter(Boolean)
  if (!palabras.length) return l
  return l.filter((n) => {
    const t = plano(`${n.titulo}\n${n.contenido}`)
    return palabras.every((p) => t.includes(p))
  })
}

function recortar(t: string, max: number): string {
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t
}

/** Fecha corta para la lista: la hora si es de hoy, «ayer», o el día y el mes (con año si no es el actual). */
export function fechaNota(iso: string, ahora = new Date()): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const dia = (x: Date): string => `${x.getFullYear()}-${x.getMonth()}-${x.getDate()}`
  if (dia(d) === dia(ahora)) return d.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })
  const ayer = new Date(ahora)
  ayer.setDate(ahora.getDate() - 1)
  if (dia(d) === dia(ayer)) return 'ayer'
  return d.toLocaleDateString('es', { day: 'numeric', month: 'short', ...(d.getFullYear() !== ahora.getFullYear() ? { year: 'numeric' } : {}) })
}
