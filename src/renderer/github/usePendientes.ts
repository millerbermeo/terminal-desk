import { useCallback, useEffect, useRef, useState } from 'react'
import type { DiagnosticoPendiente, PendienteClonar } from '@shared/equipos'
import { confirmar } from '../confirmar'
import { mensajeDe } from '../tareas/useTareas'
import { guardarPreferencias } from './preferencias'

export type EstadoPendiente =
  | { fase: 'espera' }
  | { fase: 'clonando' }
  | { fase: 'enlazando' }
  | { fase: 'eliminando' }
  | { fase: 'eliminado'; nombre: string }
  | { fase: 'ok'; nombre: string; ruta: string; enlazado?: boolean }
  | { fase: 'error'; mensaje: string }

/** Lo que ya se resolvió y salió de la lista: se cuenta aparte para que la persona vea dónde quedó. */
export interface PendienteHecho {
  id: string
  texto: string
}

export interface GestorPendientes {
  estados: Record<string, EstadoPendiente>
  trabajando: boolean
  hechos: PendienteHecho[]
  olvidarHechos: () => void
  diagnostico: Record<string, DiagnosticoPendiente> | undefined
  /** Qué otros equipos tienen cada proyecto y posibles duplicados (se pide al mostrar la lista, no al arrancar la app). */
  pedirDiagnostico: () => void
  clonar: (lista: PendienteClonar[], carpetaPadre: string, protocolo: 'https' | 'ssh') => Promise<void>
  /** Devuelve si quedó enlazado. */
  enlazar: (p: PendienteClonar) => Promise<boolean>
  /** Devuelve si se eliminó. */
  eliminar: (p: PendienteClonar) => Promise<boolean>
}

const REQUIERE_CONFIRMACION = 'REQUIERE_CONFIRMACION:'
export const estaOcupado = (e?: EstadoPendiente): boolean => e?.fase === 'clonando' || e?.fase === 'enlazando' || e?.fase === 'eliminando'
export const estaHecho = (e?: EstadoPendiente): boolean => e?.fase === 'ok' || e?.fase === 'eliminado'

/**
 * Clonar, enlazar o eliminar los proyectos de la cuenta que no tienen carpeta en este equipo. Vive en `App` (siempre montada): lo usan el
 * modal del primer arranque y la sección de «Configurar proyectos», y un clonado largo no pierde su estado al cambiar de pantalla.
 */
export function usePendientes(pendientes: PendienteClonar[], onTerminado: () => void): GestorPendientes {
  const [estados, setEstados] = useState<Record<string, EstadoPendiente>>({})
  const [trabajando, setTrabajando] = useState(false)
  const [hechos, setHechos] = useState<PendienteHecho[]>([])
  const [diagnostico, setDiagnostico] = useState<Record<string, DiagnosticoPendiente>>()
  const ocupado = useRef(false) // síncrono: un doble clic no lanza dos

  const fijar = (id: string, e: EstadoPendiente): void => setEstados((s) => ({ ...s, [id]: e }))
  const ocupar = (v: boolean): void => {
    ocupado.current = v
    setTrabajando(v)
  }

  // Lo resuelto se anota aparte y se suelta su estado cuando sale de la lista: si más adelante se quita de este equipo, vuelve como nuevo.
  useEffect(() => {
    const fuera = Object.entries(estados).filter(([id, e]) => estaHecho(e) && !pendientes.some((p) => p.id === id))
    if (fuera.length === 0) return
    setHechos((h) => [
      ...h.filter((x) => !fuera.some(([id]) => id === x.id)),
      ...fuera.flatMap(([id, e]) =>
        e.fase === 'ok' ? [{ id, texto: `«${e.nombre}» ${e.enlazado ? 'enlazado con' : 'clonado en'} ${e.ruta}` }] : e.fase === 'eliminado' ? [{ id, texto: `«${e.nombre}» eliminado de tu cuenta` }] : []
      )
    ])
    setEstados((s) => Object.fromEntries(Object.entries(s).filter(([id]) => !fuera.some(([f]) => f === id))))
  }, [estados, pendientes])

  const pedirDiagnostico = useCallback((): void => {
    window.api.equipos
      .operar('diagnosticoPendientes', {})
      .then(setDiagnostico)
      .catch(() => undefined) // sin pistas: todo lo demás sigue funcionando igual
  }, [])
  const olvidarHechos = useCallback((): void => setHechos([]), [])

  const clonar: GestorPendientes['clonar'] = async (lista, carpetaPadre, protocolo) => {
    const carpeta = carpetaPadre.trim()
    if (ocupado.current || lista.length === 0 || !carpeta) return
    guardarPreferencias({ carpeta }) // la próxima vez ya está puesta
    ocupar(true)
    let alguno = false
    for (const p of lista) {
      fijar(p.id, { fase: 'clonando' })
      try {
        const r = await window.api.equipos.operar('clonarPendiente', { proyectoId: p.id, carpetaPadre: carpeta, protocolo })
        alguno = true
        fijar(p.id, { fase: 'ok', nombre: p.nombre, ruta: r.ruta })
      } catch (err) {
        fijar(p.id, { fase: 'error', mensaje: mensajeDe(err) })
      }
    }
    ocupar(false)
    if (alguno) onTerminado()
  }

  /** El proyecto ya está en este equipo: se elige su carpeta y se enlaza al mismo proyecto de la cuenta, sin clonar. */
  const enlazar: GestorPendientes['enlazar'] = async (p) => {
    if (ocupado.current) return false
    ocupar(true)
    try {
      const elegida = (await window.api.proyectos.elegirCarpetas())[0]
      if (!elegida) return false
      fijar(p.id, { fase: 'enlazando' })
      let r: { ruta: string }
      try {
        r = await window.api.equipos.operar('enlazarPendiente', { proyectoId: p.id, ruta: elegida })
      } catch (err) {
        const m = mensajeDe(err)
        if (!m.includes(REQUIERE_CONFIRMACION)) throw err
        const sigue = await confirmar({
          titulo: 'Revisa esta carpeta antes de enlazarla',
          tono: 'aviso',
          etiqueta: 'Enlazar de todos modos',
          texto: `${m.slice(m.indexOf(REQUIERE_CONFIRMACION) + REQUIERE_CONFIRMACION.length).trim()}\n\n¿Enlazarla a «${p.nombre}» igualmente?`
        })
        if (!sigue) {
          fijar(p.id, { fase: 'espera' })
          return false
        }
        r = await window.api.equipos.operar('enlazarPendiente', { proyectoId: p.id, ruta: elegida, confirmar: true })
      }
      fijar(p.id, { fase: 'ok', nombre: p.nombre, ruta: r.ruta, enlazado: true })
      onTerminado()
      return true
    } catch (err) {
      fijar(p.id, { fase: 'error', mensaje: mensajeDe(err) })
      return false
    } finally {
      ocupar(false)
    }
  }

  /** Borra el proyecto de la cuenta (no toca carpetas): para los que quedaron huérfanos o duplicados. */
  const eliminar: GestorPendientes['eliminar'] = async (p) => {
    if (ocupado.current) return false
    const d = diagnostico?.[p.id]
    const pista = !d
      ? 'No se pudo comprobar si otra computadora lo tiene.'
      : d.equipos.length
        ? `Ojo: está en ${d.equipos.length === 1 ? 'otra computadora' : `${d.equipos.length} computadoras`} (${d.equipos.map((x) => x.nombre).join(', ')}). Allí dejará de funcionar.`
        : 'Ninguna computadora lo tiene: parece huérfano.'
    ocupar(true)
    try {
      const sigue = await confirmar({
        titulo: `¿Eliminar «${p.nombre}» de tu cuenta?`,
        tono: 'peligro',
        etiqueta: 'Eliminar de la cuenta',
        texto: `Se borra del servidor con su tablero, conversaciones y trazas, en todos los equipos. No se borra ninguna carpeta ni repositorio.\n\n${pista}${d?.parecido ? `\n\nSe parece a «${d.parecido}», que ya está aquí: probablemente es un duplicado.` : ''}`
      })
      if (!sigue) return false
      fijar(p.id, { fase: 'eliminando' })
      await window.api.equipos.operar('quitarPendiente', { proyectoId: p.id })
      fijar(p.id, { fase: 'eliminado', nombre: p.nombre })
      onTerminado()
      return true
    } catch (err) {
      fijar(p.id, { fase: 'error', mensaje: mensajeDe(err) })
      return false
    } finally {
      ocupar(false)
    }
  }

  return { estados, trabajando, hechos, olvidarHechos, diagnostico, pedirDiagnostico, clonar, enlazar, eliminar }
}
