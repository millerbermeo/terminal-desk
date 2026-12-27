import {
  ID_ENTORNO,
  ID_VALIDO,
  type AjustesCompilaciones,
  type EstadoAlmacenamiento,
  type Comprobacion,
  type ConfigCompilacion,
  type DispositivoInstalable,
  type ElementoLimpieza,
  type EstadoGradleBloque,
  type IdCategoria,
  type NombreOperacionCompilaciones,
  type OperacionesCompilaciones,
  type Plataforma,
  type ResultadoInstalar,
  type ResultadoLimpieza,
  type Variable
} from '@shared/compilaciones'
import type { ServicioCompilaciones } from './servicio'

/** Servicios de las pestañas Almacenamiento, Dispositivos y Diagnóstico (y diálogos del sistema). */
export interface DepsOperaciones {
  servicio: ServicioCompilaciones
  almacenamiento: {
    categorias(): Promise<EstadoAlmacenamiento>
    previa(categorias: IdCategoria[]): Promise<ElementoLimpieza[]>
    limpiar(categorias: IdCategoria[], modo: 'papelera' | 'borrar'): Promise<ResultadoLimpieza>
    gradleBloque(aplicar?: boolean): Promise<EstadoGradleBloque>
  }
  dispositivos: {
    listar(plataforma?: Plataforma): Promise<{ dispositivos: DispositivoInstalable[]; ayuda?: string }>
    instalar(id: string, dispositivo: string, abrir: boolean, desinstalarAntes: boolean): Promise<ResultadoInstalar>
  }
  diagnostico(proyectoId?: string, app?: string): Promise<Comprobacion[]>
  ajustes(): Promise<AjustesCompilaciones>
  guardarAjustes(a: Partial<AjustesCompilaciones>): Promise<AjustesCompilaciones>
  keystores: {
    listar(): Promise<OperacionesCompilaciones['keystores']['salida']>
    guardar(k: OperacionesCompilaciones['guardarKeystore']['entrada']): Promise<OperacionesCompilaciones['guardarKeystore']['salida']>
    eliminar(id: string): Promise<OperacionesCompilaciones['eliminarKeystore']['salida']>
  }
  dialogos: {
    elegirCarpeta(para: 'artefactos' | 'trabajo'): Promise<string | null>
    elegirKeystore(): Promise<string | null>
    mostrar(ruta: string): void
  }
  comprobarBackend(url: string): Promise<{ ok: boolean; detalle: string }>
}

type E = Record<string, unknown>

const texto = (v: unknown, nombre: string, max = 200): string => {
  if (typeof v !== 'string' || !v || v.length > max) throw new Error(`Compilaciones: ${nombre} no válido.`)
  return v
}
const idValido = (v: unknown, nombre = 'id'): string => {
  const s = texto(v, nombre, 64)
  if (!ID_VALIDO.test(s)) throw new Error(`Compilaciones: ${nombre} no válido.`)
  return s
}
const proyectoId = (v: unknown): string => idValido(v, 'proyecto')
const app = (v: unknown): string => {
  if (typeof v !== 'string' || v.length > 400 || v.split(/[\\/]/).includes('..') || /^[\\/]|^[A-Za-z]:/.test(v)) throw new Error('Compilaciones: app no válida.')
  return v
}
const entorno = (v: unknown): string => {
  const s = texto(v, 'entorno', 32)
  if (!ID_ENTORNO.test(s)) throw new Error('Compilaciones: entorno no válido.')
  return s
}
const numero = (v: unknown, min: number, max: number): number => Math.min(max, Math.max(min, Math.trunc(Number(v)) || min))
const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && ID_VALIDO.test(x)).slice(0, 500) : [])
const CATEGORIAS: readonly IdCategoria[] = ['artefactos', 'logs', 'trabajo', 'gradle-caches', 'gradle-daemon', 'gradle-wrapper', 'npm', 'yarn', 'pnpm', 'bun', 'metro', 'proyectos-js', 'android-build-cache', 'proyectos-android', 'xcode-derived', 'xcode-archives', 'cocoapods', 'simuladores']
const categorias = (v: unknown): IdCategoria[] => (Array.isArray(v) ? v.filter((x): x is IdCategoria => CATEGORIAS.includes(x as IdCategoria)) : [])
const modo = (v: unknown): 'papelera' | 'borrar' => (v === 'borrar' ? 'borrar' : 'papelera')

/** Config que llega de fuera: solo los campos conocidos y con su tipo (el servicio valida el resto contra el proyecto). */
export function configDe(v: unknown): ConfigCompilacion {
  const c = (v ?? {}) as E
  const opc = <T>(k: string, f: (x: unknown) => T): Partial<Record<string, T>> => (c[k] === undefined || c[k] === null || c[k] === '' ? {} : { [k]: f(c[k]) })
  return {
    proyectoId: proyectoId(c.proyectoId),
    app: app(c.app ?? ''),
    plataforma: texto(c.plataforma, 'plataforma', 10) as ConfigCompilacion['plataforma'],
    motor: texto(c.motor, 'motor', 12) as ConfigCompilacion['motor'],
    entorno: entorno(c.entorno),
    formato: texto(c.formato, 'formato', 16) as ConfigCompilacion['formato'],
    ...(opc('perfilBase', (x) => texto(x, 'perfil', 64)) as { perfilBase?: string }),
    ...(opc('variante', (x) => texto(x, 'variante', 8) as ConfigCompilacion['variante']) as { variante?: ConfigCompilacion['variante'] }),
    ...(typeof c.autoIncremento === 'boolean' ? { autoIncremento: c.autoIncremento } : {}),
    ...(opc('ip', (x) => texto(x, 'IP', 15)) as { ip?: string }),
    ...(opc('keystoreId', (x) => idValido(x, 'keystore')) as { keystoreId?: string })
  }
}

function variables(v: unknown): Variable[] {
  if (!Array.isArray(v) || v.length > 300) throw new Error('Compilaciones: variables no válidas.')
  return v.map((x) => ({ clave: String((x as E)?.clave ?? '').trim(), valor: String((x as E)?.valor ?? '') }))
}

function ajustesDe(v: unknown): Partial<AjustesCompilaciones> {
  const a = (v ?? {}) as E
  const permitidos = ['carpetaArtefactos', 'carpetaTrabajo', 'retencionPorGrupo', 'retencionTotalGb', 'retencionModo', 'discoMinimoGb', 'ramMinimaGb', 'avisoDiscoGb', 'paralelas', 'gradle', 'rutas', 'limpiezaProgramada', 'descargaMovilMaxMb']
  return Object.fromEntries(Object.entries(a).filter(([k]) => permitidos.includes(k))) as Partial<AjustesCompilaciones>
}

/** Despacha una operación del canal `compilaciones:operar` (también la usan el celular y las herramientas de la IA). */
export async function ejecutarOperacionCompilaciones<K extends NombreOperacionCompilaciones>(d: DepsOperaciones, op: K, entrada: OperacionesCompilaciones[K]['entrada']): Promise<OperacionesCompilaciones[K]['salida']> {
  const e = (entrada ?? {}) as E
  const s = d.servicio
  const r = await (async (): Promise<unknown> => {
    switch (op as NombreOperacionCompilaciones) {
      case 'opciones':
        return s.opciones(proyectoId(e.proyectoId), e.app === undefined ? undefined : app(e.app))
      case 'resumen':
        return s.resumen(configDe(e.config))
      case 'iniciar':
        return s.iniciar(configDe(e.config), e.ignorarAvisos === true)
      case 'recompilar':
        return s.recompilar(idValido(e.id))
      case 'cancelar':
        return s.cancelar(idValido(e.id))
      case 'estado':
        return s.estado()
      case 'historial':
        return s.historial(e.proyectoId === undefined ? undefined : proyectoId(e.proyectoId), e.limite === undefined ? 100 : numero(e.limite, 1, 500))
      case 'log':
        return s.log(idValido(e.id), e.lineas === undefined ? 400 : numero(e.lineas, 1, 5000))
      case 'adjuntar':
        return s.adjuntar(idValido(e.id), numero(e.cols, 2, 500), numero(e.rows, 1, 300))
      case 'escribir':
        return s.escribir(idValido(e.id), texto(e.datos, 'texto', 64 * 1024))
      case 'redimensionar':
        return s.redimensionar(idValido(e.id), numero(e.cols, 2, 500), numero(e.rows, 1, 300))
      case 'entornos':
        return s.entornos(proyectoId(e.proyectoId), app(e.app ?? ''))
      case 'guardarEntorno': {
        const en = (e.entorno ?? {}) as E
        return s.guardarEntorno(proyectoId(e.proyectoId), app(e.app ?? ''), { id: entorno(en.id), nombre: String(en.nombre ?? '').slice(0, 40), ...(typeof en.perfilBase === 'string' && en.perfilBase ? { perfilBase: en.perfilBase.slice(0, 64) } : {}) })
      }
      case 'eliminarEntorno':
        return s.eliminarEntorno(proyectoId(e.proyectoId), app(e.app ?? ''), entorno(e.id))
      case 'variables':
        return s.variables(proyectoId(e.proyectoId), app(e.app ?? ''), entorno(e.entorno))
      case 'guardarVariables':
        return s.guardarVariables(proyectoId(e.proyectoId), app(e.app ?? ''), entorno(e.entorno), variables(e.variables))
      case 'fijar':
        return s.fijar(idValido(e.id), e.fijada === true)
      case 'notas':
        return s.notas(idValido(e.id), e.regenerar === true)
      case 'borrar':
        return s.borrarArtefactos(ids(e.ids), modo(e.modo), s.comprobarBorrado)
      case 'quitarDelHistorial':
        return s.quitarDelHistorial(ids(e.ids))
      case 'mostrarArtefacto':
        return d.dialogos.mostrar(await s.rutaArtefacto(idValido(e.id)))
      case 'ajustes':
        return d.ajustes()
      case 'guardarAjustes':
        return d.guardarAjustes(ajustesDe(e.ajustes))
      case 'elegirCarpeta':
        return d.dialogos.elegirCarpeta(e.para === 'trabajo' ? 'trabajo' : 'artefactos')
      case 'almacenamiento':
        return d.almacenamiento.categorias()
      case 'previaLimpieza':
        return d.almacenamiento.previa(categorias(e.categorias))
      case 'limpiar':
        return d.almacenamiento.limpiar(categorias(e.categorias), modo(e.modo))
      case 'gradleBloque':
        return d.almacenamiento.gradleBloque(typeof e.aplicar === 'boolean' ? e.aplicar : undefined)
      case 'dispositivos':
        return d.dispositivos.listar(e.plataforma === 'ios' ? 'ios' : e.plataforma === 'android' ? 'android' : undefined)
      case 'instalar':
        return d.dispositivos.instalar(idValido(e.id), texto(e.dispositivo, 'dispositivo', 200), e.abrir === true, e.desinstalarAntes === true)
      case 'diagnostico':
        return d.diagnostico(e.proyectoId === undefined ? undefined : proyectoId(e.proyectoId), e.app === undefined ? undefined : app(e.app))
      case 'keystores':
        return d.keystores.listar()
      case 'guardarKeystore':
        return d.keystores.guardar({
          ...(e.id ? { id: idValido(e.id) } : {}),
          nombre: texto(e.nombre, 'nombre', 60),
          ruta: texto(e.ruta, 'ruta', 1024),
          alias: texto(e.alias, 'alias', 120),
          ...(typeof e.claveAlmacen === 'string' && e.claveAlmacen ? { claveAlmacen: e.claveAlmacen.slice(0, 512) } : {}),
          ...(typeof e.claveLlave === 'string' && e.claveLlave ? { claveLlave: e.claveLlave.slice(0, 512) } : {})
        })
      case 'eliminarKeystore':
        return d.keystores.eliminar(idValido(e.id))
      case 'elegirKeystore':
        return d.dialogos.elegirKeystore()
      case 'comprobarBackend':
        return d.comprobarBackend(texto(e.url, 'URL', 2000))
      default:
        throw new Error(`Compilaciones: operación desconocida «${String(op)}»`)
    }
  })()
  return r as OperacionesCompilaciones[K]['salida']
}
