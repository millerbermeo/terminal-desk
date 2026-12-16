import { ID_PROYECTO_ARRANQUE } from '@shared/arranque'
import { ID_CUENTA_NGROK, type NombreOperacionNgrok, type OperacionesNgrok } from '@shared/ngrok'
import type { ServicioNgrok } from './servicio'

function proyectoId(v: unknown): string {
  if (typeof v !== 'string' || !ID_PROYECTO_ARRANQUE.test(v)) throw new Error('ngrok: proyecto no válido')
  return v
}

function id(v: unknown, que: string): string {
  if (typeof v !== 'string' || !ID_CUENTA_NGROK.test(v)) throw new Error(`ngrok: ${que} no válido`)
  return v
}

const texto = (v: unknown, max: number): string | undefined => (typeof v === 'string' ? v.slice(0, max) : undefined)

/** Despacha una operación del canal `ngrok:operar`; valida lo que llega del renderer (o del celular). */
export async function ejecutarOperacionNgrok<K extends NombreOperacionNgrok>(servicio: ServicioNgrok, op: K, entrada: OperacionesNgrok[K]['entrada']): Promise<OperacionesNgrok[K]['salida']> {
  const e = (entrada ?? {}) as Record<string, unknown>
  const r = await (async (): Promise<unknown> => {
    switch (op as NombreOperacionNgrok) {
      case 'cuentas':
        return servicio.cuentas()
      case 'guardarCuenta': {
        const token = texto(e.token, 300)
        return servicio.guardarCuenta({ ...(e.id === undefined || e.id === '' ? {} : { id: id(e.id, 'cuenta') }), nombre: texto(e.nombre, 200) ?? '', ...(token ? { token } : {}) })
      }
      case 'eliminarCuenta':
        return servicio.eliminarCuenta(id(e.id, 'cuenta'))
      case 'probarCuenta':
        return servicio.probarCuenta(id(e.id, 'cuenta'))
      case 'ajustes':
        return servicio.ajustes(proyectoId(e.proyectoId))
      case 'ajustar':
        return servicio.ajustar(proyectoId(e.proyectoId), id(e.comandoId, 'servicio'), e.ajuste === null ? null : e.ajuste)
      case 'tuneles':
        return servicio.tunelesDe(e.proyectoId === undefined ? undefined : proyectoId(e.proyectoId))
      case 'abrir':
        return servicio.abrir(proyectoId(e.proyectoId), id(e.comandoId, 'servicio'))
      case 'cerrar':
        return servicio.cerrar(proyectoId(e.proyectoId), id(e.comandoId, 'servicio'))
      default:
        throw new Error(`ngrok: operación desconocida «${String(op)}»`)
    }
  })()
  return r as OperacionesNgrok[K]['salida']
}
