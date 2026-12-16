import { useEffect, useSyncExternalStore } from 'react'
import { claveServicio, type AjusteNgrok, type TunelNgrok } from '@shared/ngrok'

/**
 * Túneles de ngrok y ajustes de los servicios, compartidos por «Servicios» y la ventana de comandos de arranque. Escucha
 * `ngrok:estado` desde que alguien lo usa por primera vez; un aviso que llega mientras se pide la instantánea gana a ella.
 */
interface Estado {
  tuneles: Record<string, TunelNgrok>
  /** Por proyecto: ajuste de cada comando. */
  ajustes: Record<string, Record<string, AjusteNgrok>>
}

let estado: Estado = { tuneles: {}, ajustes: {} }
const oyentes = new Set<() => void>()
/** `desde` del último aviso de cada servicio (también de los cerrados): una instantánea más vieja no lo pisa. */
const vistos = new Map<string, number>()
let iniciado = false

const avisar = (): void => oyentes.forEach((f) => f())

function aplicar(t: TunelNgrok): void {
  const k = claveServicio(t.proyectoId, t.comandoId)
  if ((vistos.get(k) ?? 0) > t.desde) return
  vistos.set(k, t.desde)
  const tuneles = { ...estado.tuneles }
  if (t.estado === 'cerrado') delete tuneles[k]
  else tuneles[k] = t
  estado = { ...estado, tuneles }
  avisar()
}

function iniciar(): void {
  if (iniciado) return
  iniciado = true
  window.api.ngrok.onEstado(aplicar)
  void window.api.ngrok
    .operar('tuneles', {})
    .then((lista) => lista.forEach(aplicar))
    .catch(() => undefined)
}

function suscribir(f: () => void): () => void {
  iniciar()
  oyentes.add(f)
  return () => oyentes.delete(f)
}

export function useNgrok(): Estado {
  return useSyncExternalStore(suscribir, () => estado, () => estado)
}

/** Carga (o vuelve a cargar) los ajustes de ngrok de esos proyectos. */
export async function cargarAjustesNgrok(proyectoIds: readonly string[]): Promise<void> {
  const pares = await Promise.all(proyectoIds.map(async (p) => [p, await window.api.ngrok.operar('ajustes', { proyectoId: p })] as const))
  estado = { ...estado, ajustes: { ...estado.ajustes, ...Object.fromEntries(pares) } }
  avisar()
}

/** Ajustes de esos proyectos, cargados al montar y cuando cambia la lista. */
export function useAjustesNgrok(proyectoIds: readonly string[]): Record<string, Record<string, AjusteNgrok>> {
  const clave = [...new Set(proyectoIds)].sort().join(',')
  useEffect(() => {
    if (clave) void cargarAjustesNgrok(clave.split(',')).catch(() => undefined)
  }, [clave])
  return useNgrok().ajustes
}

/** Guarda el ajuste de un servicio (o lo quita con `null`) y lo deja en el almacén. */
export async function ajustarNgrok(proyectoId: string, comandoId: string, ajuste: AjusteNgrok | null): Promise<{ ok: true } | { ok: false; mensaje: string }> {
  const r = await window.api.ngrok.operar('ajustar', { proyectoId, comandoId, ajuste })
  if (!r.ok) return r
  const deProyecto = { ...(estado.ajustes[proyectoId] ?? {}) }
  if (r.valor) deProyecto[comandoId] = r.valor
  else delete deProyecto[comandoId]
  estado = { ...estado, ajustes: { ...estado.ajustes, [proyectoId]: deProyecto } }
  avisar()
  return { ok: true }
}

export const ETIQUETA_TUNEL: Record<TunelNgrok['estado'], string> = { abriendo: 'Abriendo túnel…', abierto: 'Publicado', reconectando: 'Reconectando…', error: 'Error', cerrado: 'Cerrado' }
