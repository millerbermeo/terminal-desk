import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { DatosCompilacion, EventoCompilaciones, NombreOperacionCompilaciones, OperacionesCompilaciones } from '@shared/compilaciones'
import { AlmacenCompilaciones, type CifradorSecretos } from './almacen'
import { carpetasPorDefecto } from './entorno'
import { motorEasLocal } from './motores/eas-local'
import { ejecutarOperacionCompilaciones, type DepsOperaciones } from './operaciones'
import { ServicioCompilaciones } from './servicio'

export interface OpcionesModulo {
  /** `~/.odesk-agent`: aquí van ajustes, historial y keystores (en `compilaciones/`). */
  dirDatos: string
  proyecto(proyectoId: string): Promise<{ ruta: string; nombre: string }>
  proyectos(): Promise<{ id: string; nombre: string; ruta: string }[]>
  alEvento(e: EventoCompilaciones): void
  alDatos(d: DatosCompilacion): void
  notificar?(titulo: string, cuerpo: string): void
  papelera?(ruta: string): Promise<void>
  cifrador?: CifradorSecretos
  dialogos: DepsOperaciones['dialogos']
}

export interface ModuloCompilaciones {
  servicio: ServicioCompilaciones
  operar<K extends NombreOperacionCompilaciones>(op: K, entrada: OperacionesCompilaciones[K]['entrada']): Promise<OperacionesCompilaciones[K]['salida']>
  arrancar(): Promise<void>
  cerrar(maxMs?: number): Promise<void>
}

/** Arma el módulo Compilaciones (servicio, motores y pestañas) para `main/index.ts`, el celular y las herramientas de la IA. */
export function crearModuloCompilaciones(o: OpcionesModulo): ModuloCompilaciones {
  const almacen = new AlmacenCompilaciones(join(o.dirDatos, 'compilaciones'), carpetasPorDefecto(), o.cifrador)
  const servicio = new ServicioCompilaciones({
    almacen,
    proyecto: o.proyecto,
    proyectos: o.proyectos,
    motores: { 'eas-local': motorEasLocal },
    alEvento: o.alEvento,
    alDatos: o.alDatos,
    ...(o.notificar ? { notificar: o.notificar } : {}),
    ...(o.papelera ? { papelera: o.papelera } : {}),
    xcode: async () => existsSync('/Applications/Xcode.app')
  })
  const pendiente = (que: string) => async (): Promise<never> => {
    throw new Error(`${que} todavía no está disponible.`)
  }
  const deps: DepsOperaciones = {
    servicio,
    almacenamiento: { categorias: pendiente('Almacenamiento'), previa: pendiente('Almacenamiento'), limpiar: pendiente('Almacenamiento'), gradleBloque: pendiente('Almacenamiento') },
    dispositivos: { listar: pendiente('Dispositivos'), instalar: pendiente('Dispositivos') },
    diagnostico: pendiente('Diagnóstico'),
    ajustes: () => almacen.ajustes(),
    guardarAjustes: async (a) => {
      const nuevo = await almacen.guardarAjustes(a)
      o.alEvento({ tipo: 'ajustes', ajustes: nuevo })
      return nuevo
    },
    keystores: {
      listar: () => servicio.keystores(),
      guardar: async (k) => {
        await almacen.guardarKeystore(k)
        return servicio.keystores()
      },
      eliminar: async (id) => {
        await almacen.eliminarKeystore(id)
        return servicio.keystores()
      }
    },
    dialogos: o.dialogos,
    comprobarBackend: async (url) => {
      if (!/^https?:\/\/[^\s]+$/i.test(url)) return { ok: false, detalle: 'No es una URL http(s).' }
      const inicio = Date.now()
      try {
        // Cualquier respuesta HTTP (aunque sea 404) significa que el backend está escuchando en esa dirección.
        const r = await fetch(url, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(5000) })
        return { ok: true, detalle: `Responde (HTTP ${r.status}, ${Date.now() - inicio} ms)` }
      } catch (err) {
        const causa = (err as { cause?: { code?: string } }).cause?.code
        return { ok: false, detalle: causa === 'ECONNREFUSED' ? 'Nada escucha en ese puerto' : causa === 'ENOTFOUND' ? 'No se encuentra el servidor' : (err as Error).name === 'TimeoutError' ? 'No responde (5 s)' : 'No responde' }
      }
    }
  }
  return {
    servicio,
    operar: (op, entrada) => ejecutarOperacionCompilaciones(deps, op, entrada),
    arrancar: async () => {
      await servicio.arrancar()
    },
    cerrar: (maxMs) => servicio.cerrar(maxMs)
  }
}
