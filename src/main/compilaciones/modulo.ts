import { existsSync } from 'node:fs'
import { cpus } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { gradleSugerido, type DatosCompilacion, type EventoCompilaciones, type NombreOperacionCompilaciones, type OperacionesCompilaciones } from '@shared/compilaciones'
import { AlmacenCompilaciones, type CifradorSecretos } from './almacen'
import { ServicioAlmacenamiento } from './almacenamiento'
import { diagnosticar } from './diagnostico'
import { ServicioDispositivos } from './dispositivos'
import { carpetasPorDefecto, discoLibre, enRam, entornoBase, ramTotal } from './entorno'
import { motorEasLocal } from './motores/eas-local'
import { motorEasNube } from './motores/eas-nube'
import { motorGradle } from './motores/gradle'
import { motorXcode } from './motores/xcode'
import type { Redactor } from './notas'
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
  /** Modelo barato que redacta las notas de la versión al terminar una compilación. */
  redactar?: Redactor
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
  const alm: ServicioAlmacenamiento = new ServicioAlmacenamiento({
    ajustes: () => almacen.ajustes(),
    historial: () => almacen.historial(),
    apps: async () => {
      const proyectos = await o.proyectos().catch(() => [])
      const vistos = new Set<string>()
      const salida: { proyecto: string; app: string }[] = []
      for (const c of await almacen.historial()) {
        const p = proyectos.find((x) => x.id === c.config.proyectoId)
        const clave = `${c.config.proyectoId}|${c.config.app}`
        if (!p || vistos.has(clave)) continue
        vistos.add(clave)
        salida.push({ proyecto: p.ruta, app: c.config.app })
      }
      return salida
    },
    keystores: async () => (await almacen.keystores()).map((k) => k.ruta),
    activas: () => servicio.idsEnMarcha(),
    borrarArtefactos: (ids, modo) => servicio.borrarArtefactos(ids, modo, (r) => alm.comprobar(r)),
    ...(o.papelera ? { papelera: o.papelera } : {}),
    entorno: async () => entornoBase(await almacen.ajustes()),
    dirDatos: join(o.dirDatos, 'compilaciones')
  })
  const servicio: ServicioCompilaciones = new ServicioCompilaciones({
    almacen,
    proyecto: o.proyecto,
    proyectos: o.proyectos,
    motores: { 'eas-local': motorEasLocal, gradle: motorGradle, 'eas-nube': motorEasNube, xcode: motorXcode },
    alEvento: o.alEvento,
    alDatos: o.alDatos,
    ...(o.notificar ? { notificar: o.notificar } : {}),
    ...(o.redactar ? { redactar: o.redactar } : {}),
    ...(o.papelera ? { papelera: o.papelera } : {}),
    xcode: async () => existsSync('/Applications/Xcode.app'),
    liberable: () => alm.liberable()
  })
  const dispositivos = new ServicioDispositivos({ entorno: async () => entornoBase(await almacen.ajustes()), ajustes: () => almacen.ajustes(), compilacion: (id) => servicio.compilacionPorId(id) })
  servicio.comprobarBorrado = (r) => alm.comprobar(r)
  servicio.alBorrar = (e) => alm.anotar({ ...e, origen: 'compilaciones' })
  const deps: DepsOperaciones = {
    servicio,
    almacenamiento: {
      categorias: async () => {
        const a = await almacen.ajustes()
        const [categorias, libreTrabajo, libreArtefactos, trabajoEnRam] = await Promise.all([alm.categorias(true), discoLibre(a.carpetaTrabajo), discoLibre(a.carpetaArtefactos), enRam(a.carpetaTrabajo)])
        return { categorias, carpetaTrabajo: a.carpetaTrabajo, carpetaArtefactos: a.carpetaArtefactos, libreTrabajo, libreArtefactos, trabajoEnRam }
      },
      previa: (c) => alm.previa(c),
      limpiar: (c, m) => alm.limpiar(c, m),
      gradleBloque: async (aplicar) => ({ ...(await alm.gradleBloque(aplicar)), sugerido: gradleSugerido(ramTotal(), cpus().length), ramTotal: ramTotal() })
    },
    dispositivos: { listar: (p) => dispositivos.listar(p), instalar: (id, serie, abrir, desinstalar) => dispositivos.instalar(id, serie, abrir, desinstalar) },
    diagnostico: (proyectoId, app) =>
      diagnosticar({
        entorno: async () => entornoBase(await almacen.ajustes()),
        ajustes: () => almacen.ajustes(),
        ...(proyectoId ? { app: () => servicio.appDe(proyectoId, app) } : {})
      }),
    ajustes: () => almacen.ajustes(),
    guardarAjustes: async (a) => {
      if (a.carpetaTrabajo && (await enRam(a.carpetaTrabajo))) throw new Error('Esa carpeta está en RAM (tmpfs): compilar ahí agota la memoria. Elige una carpeta en disco.')
      if (a.carpetaTrabajo && !isAbsolute(a.carpetaTrabajo)) throw new Error('La carpeta de trabajo debe ser una ruta absoluta.')
      if (a.carpetaArtefactos && !isAbsolute(a.carpetaArtefactos)) throw new Error('La carpeta de artefactos debe ser una ruta absoluta.')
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
      // Mantenimiento: limpieza programada (retención, logs viejos y restos) y aviso de disco bajo, cada hora.
      const mantener = async (): Promise<void> => {
        const a = await almacen.ajustes()
        const periodo = a.limpiezaProgramada === 'diaria' ? 24 : a.limpiezaProgramada === 'semanal' ? 24 * 7 : 0
        if (periodo && Date.now() - (a.ultimaLimpieza ?? 0) > periodo * 3600_000 && !(await servicio.idsEnMarcha()).length) {
          await servicio.aplicarRetencion().catch(() => 0)
          const r = await alm.limpiar(['logs', 'trabajo', 'metro'], 'borrar', 'programada').catch(() => undefined)
          await almacen.guardarAjustes({ ultimaLimpieza: Date.now() })
          if (r && r.liberado > 0) o.notificar?.('Limpieza de compilaciones', `Se liberaron ${(r.liberado / 1024 ** 3).toFixed(1)} GB (logs viejos y restos).`)
        }
        const libre = await discoLibre(a.carpetaTrabajo)
        if (libre < a.avisoDiscoGb * 1024 ** 3 && Date.now() - ultimoAvisoDisco > 6 * 3600_000) {
          ultimoAvisoDisco = Date.now()
          o.notificar?.('Poco espacio para compilar', `Quedan ${(libre / 1024 ** 3).toFixed(1)} GB libres donde se compila. Libera espacio en Compilaciones → Almacenamiento.`)
        }
      }
      let ultimoAvisoDisco = 0
      setTimeout(() => void mantener().catch(() => undefined), 60_000).unref()
      setInterval(() => void mantener().catch(() => undefined), 3600_000).unref()
    },
    cerrar: (maxMs) => servicio.cerrar(maxMs)
  }
}
