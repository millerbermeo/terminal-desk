import {
  cambiosAServidor,
  notaDeServidor,
  notaVacia,
  ordenarNotas,
  validarNota,
  type CambiosNota,
  type NombreOperacionNotas,
  type Nota,
  type NotaServidor,
  type OperacionesNotas
} from '@shared/notas'
import { ErrorServidor, type ClienteServidor } from './cliente'

export type ResultadoOperacionNotas = { ok: true; valor: unknown } | { ok: false; mensaje: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Notas personales de la cuenta. Viven en el servidor (`/notas`): las mismas en todos los equipos y en la app móvil. Solo
 * reenvía al API lo que llega de la interfaz, validado y con solo los campos permitidos.
 */
export class ServicioNotas {
  constructor(private readonly servidor: Pick<ClienteServidor, 'get' | 'post' | 'put' | 'delete'>) {}

  readonly operaciones: { [K in NombreOperacionNotas]: (e: OperacionesNotas[K]['entrada']) => Promise<OperacionesNotas[K]['salida']> } = {
    listar: async () => {
      const r = await this.servidor.get<{ notes: NotaServidor[] }>('/notas')
      return ordenarNotas((r.notes ?? []).map(notaDeServidor))
    },
    crear: async (e) => {
      const c = cambios(e)
      if (notaVacia(c)) throw new Error('La nota está vacía.')
      return notaDeServidor(await this.servidor.post<NotaServidor>('/notas', cambiosAServidor(c)))
    },
    actualizar: async (e) => notaDeServidor(await this.servidor.put<NotaServidor>(`/notas/${id(e.id)}`, cambiosAServidor(cambios(e)))),
    eliminar: async (e) => {
      await this.servidor.delete(`/notas/${id(e.id)}`)
      return { ok: true as const }
    }
  }
}

function id(v: unknown): string {
  if (typeof v !== 'string' || !UUID.test(v)) throw new Error('Nota no válida.')
  return v
}

/** Solo los campos de una nota, con su tipo; lo demás se descarta. */
function cambios(e: CambiosNota): CambiosNota {
  const c: CambiosNota = {
    ...(typeof e.titulo === 'string' ? { titulo: e.titulo } : {}),
    ...(typeof e.contenido === 'string' ? { contenido: e.contenido } : {}),
    ...(typeof e.fijada === 'boolean' ? { fijada: e.fijada } : {})
  }
  const motivo = validarNota(c)
  if (motivo) throw new Error(motivo)
  return c
}

export function mensajeErrorNotas(err: unknown): string {
  if (err instanceof ErrorServidor) {
    if (err.estado === 404 && /Cannot (GET|POST|PUT|DELETE)/.test(err.message)) return 'Este servidor aún no tiene notas: actualiza el backend (terminal-desk-api).'
    return err.message
  }
  return err instanceof Error ? err.message : 'No se pudo completar la operación con las notas.'
}

/** Los errores viajan como datos (por IPC un `throw` llega con un prefijo técnico); el preload los vuelve un Error limpio. */
export async function ejecutarOperacionNotas(s: ServicioNotas, op: unknown, entrada: unknown): Promise<ResultadoOperacionNotas> {
  if (typeof op !== 'string' || !Object.hasOwn(s.operaciones, op)) return { ok: false, mensaje: `Operación de notas desconocida: ${String(op)}` }
  const e = entrada !== null && typeof entrada === 'object' ? entrada : {}
  try {
    const valor = await (s.operaciones[op as NombreOperacionNotas] as (e: unknown) => Promise<Nota | Nota[] | { ok: true }>)(e)
    return { ok: true, valor }
  } catch (err) {
    return { ok: false, mensaje: mensajeErrorNotas(err) }
  }
}
