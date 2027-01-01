import type { PestanaExtra, TipoCelda } from '@shared/ipc'

export type { PestanaExtra, TipoCelda }

export const TIPOS: readonly TipoCelda[] = ['terminal', 'asistente', 'archivos']
const NOMBRE: Record<TipoCelda, string> = { terminal: 'Terminal', asistente: 'Asistente', archivos: 'Archivos' }

export const tituloPestana = (tipo: TipoCelda, n: number): string => (n > 1 ? `${NOMBRE[tipo]} ${n}` : NOMBRE[tipo])

export interface CeldaPestanas {
  id: string
  /** Tipo que se está mostrando (la pestaña original de ese tipo, o la duplicada `extraActiva`). */
  vista?: TipoCelda
  extras?: PestanaExtra[]
  /** Id de la pestaña duplicada a la vista; sin él se ve la original de `vista`. */
  extraActiva?: string
}

export type OperacionPestana =
  | { t: 'cerrar'; id: string }
  | { t: 'activar'; id: string }
  | { t: 'pty'; id: string; ptyId: string }

/** Aplica una operación sobre las pestañas de una celda (función pura: no toca nada más de la celda). */
export function reducirPestanas<T extends CeldaPestanas>(c: T, op: OperacionPestana): T {
  const extras = c.extras ?? []
  switch (op.t) {
    case 'cerrar': {
      const x = extras.find((e) => e.id === op.id)
      if (!x) return c
      const resto = extras.filter((e) => e.id !== op.id)
      return { ...c, extras: resto, ...(c.extraActiva === op.id ? { vista: x.tipo, extraActiva: undefined } : {}) }
    }
    case 'activar': {
      const x = extras.find((e) => e.id === op.id)
      return x ? { ...c, vista: x.tipo, extraActiva: x.id } : c
    }
    case 'pty':
      return extras.some((e) => e.id === op.id) ? { ...c, extras: extras.map((e) => (e.id === op.id ? { ...e, ptyId: op.ptyId } : e)) } : c
  }
}

/** Las extras de un tipo, de la más antigua numeración a la más nueva (así se muestran junto a la original). */
export const extrasDe = (extras: readonly PestanaExtra[] | undefined, tipo: TipoCelda): PestanaExtra[] => (extras ?? []).filter((x) => x.tipo === tipo).sort((a, b) => a.n - b.n)

/** ¿Qué pestaña está a la vista? `undefined` = la original del tipo `tipoActivo`. */
export const tipoActivo = (c: Pick<CeldaPestanas, 'vista'>): TipoCelda => c.vista ?? 'terminal'

/** Ptys de las terminales duplicadas de una celda (para transferirlos al separar la ventana). */
export const ptysDeExtras = (c: Pick<CeldaPestanas, 'extras'>): string[] => (c.extras ?? []).flatMap((x) => (x.tipo === 'terminal' && x.ptyId ? [x.ptyId] : []))

/** ¿Falta que alguna terminal duplicada tenga ya su proceso? (no se puede separar la ventana hasta entonces) */
export const extrasSinPty = (c: Pick<CeldaPestanas, 'extras'>): boolean => (c.extras ?? []).some((x) => x.tipo === 'terminal' && !x.ptyId)

interface CeldaConProceso extends CeldaPestanas {
  titulo: string
  ptyId: string
  cwd?: string
  proveedorId?: string
  proyectoId?: string
  sesiones?: Record<string, string>
}

/** Lo que viaja de una celda a otra ventana (y de vuelta): sus datos, sus pestañas duplicadas y cuál estaba a la vista. */
export function aPayload(t: CeldaConProceso) {
  return {
    id: t.id,
    titulo: t.titulo,
    ptyId: t.ptyId,
    cwd: t.cwd,
    proveedorId: t.proveedorId,
    proyectoId: t.proyectoId,
    vista: t.vista,
    ...(t.extras?.length ? { extras: t.extras } : {}),
    ...(t.extraActiva ? { extraActiva: t.extraActiva } : {}),
    // la conversación de cada asistente de la celda viaja con ella (si no, la otra ventana empezaría una nueva)
    ...(Object.keys(t.sesiones ?? {}).length ? { sesiones: t.sesiones } : {})
  }
}

interface CeldaConFuera extends CeldaPestanas {
  ptyId?: string
  fuera?: string[]
  sesiones?: Record<string, string>
}

/**
 * Una pestaña suelta vuelve a su celda: deja de estar «fuera», recupera su proceso (si es terminal) o su conversación (si es
 * asistente) y queda a la vista. `pestana`: el tipo si es la original, el id si es duplicada.
 */
export function reintegrarPestana<T extends CeldaConFuera>(t: T, s: { pestana: string; tipo: TipoCelda }, r: { ptyId?: string; sesiones?: Record<string, string> }): T {
  const resto = (t.fuera ?? []).filter((k) => k !== s.pestana)
  const { fuera: _fuera, ...sinFuera } = t
  let c = (resto.length ? { ...sinFuera, fuera: resto } : sinFuera) as T
  const original = s.pestana === s.tipo
  if (s.tipo === 'terminal' && r.ptyId) {
    c = original ? { ...c, ptyId: r.ptyId } : { ...c, extras: c.extras?.map((x) => (x.id === s.pestana ? { ...x, ptyId: r.ptyId } : x)) }
  }
  const sesion = r.sesiones?.base
  if (s.tipo === 'asistente' && sesion) c = { ...c, sesiones: { ...c.sesiones, [original ? 'base' : s.pestana]: sesion } }
  if (!original) return { ...c, vista: s.tipo, extraActiva: s.pestana }
  const { extraActiva: _activa, ...sinActiva } = c
  return { ...sinActiva, vista: s.tipo } as T
}
