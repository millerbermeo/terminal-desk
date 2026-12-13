import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { EstadoTarea, Tarea } from '@shared/tareas'
import { ErrorSesion, type ClienteServidor } from './cliente'

/** Mismo patrón que acepta el servidor: solo documentos de cuenta conocidos (nada fuera de la carpeta de datos). */
export const ID_DOC_CUENTA =
  /^(?:(?:memoria|permisos|ajustes)\/[A-Za-z0-9_-]{1,64}\.json|preferencias\.json|proveedores\.json|mcp\.json|tareas\/[A-Za-z0-9_-]{1,64}|tareas-estados)$/

export interface DocLocal {
  data: Record<string, unknown>
  /** Cuándo cambió aquí (ms). Solo decide los conflictos: si cambió en los dos lados, gana el más reciente. */
  mtime: number
}

/** De dónde salen y adónde van los documentos de cuenta. */
export interface FuenteCuenta {
  /** ¿Es esta fuente la dueña del documento? */
  maneja(id: string): boolean
  /** `null` = está aquí pero no se pudo leer (dañado, sin permiso). No es un borrado: no se quita de la cuenta. */
  listar(): Promise<Map<string, DocLocal | null>>
  /**
   * `data` `null` = se borró en otro equipo. Devuelve `false` si la persona rechazó el cambio (aquí queda lo que había, y eso no se
   * sube) y `'pendiente'` si aún no contestó: se vuelve a ofrecer en la siguiente pasada sin frenar lo demás.
   */
  aplicar(id: string, data: Record<string, unknown> | null): Promise<void | false | 'pendiente'>
}

interface DocRemoto {
  id: string
  data: Record<string, unknown> | null
  deleted: boolean
  updatedAt: number
}

/** Lo último sincronizado de cada documento: `hash` del contenido (`null` = borrado) y su `updatedAt` en el servidor. */
interface Estado {
  docs: Record<string, { hash: string | null; updatedAt: number }>
  /** Cursor del servidor de la última pasada: la siguiente pide solo lo que cambió después. */
  cursor?: number
  /** Documentos que llegaron y esperan a que la persona conteste: hasta entonces manda lo del servidor y no se sube lo de aquí. */
  pendientes?: string[]
}

/** Margen al pedir «desde el cursor»: cubre lo que se guardó mientras se respondía la pasada anterior (repetirlo no hace daño). */
const SOLAPE_MS = 10_000

export interface ResumenSync {
  subidos: number
  bajados: number
  borrados: number
}

export const hashDe = (v: unknown): string => createHash('sha1').update(JSON.stringify(v)).digest('hex')

const noExiste = (err: unknown): boolean => (err as NodeJS.ErrnoException).code === 'ENOENT'

async function escribirAtomico(ruta: string, contenido: string): Promise<void> {
  await mkdir(dirname(ruta), { recursive: true })
  const tmp = `${ruta}.${process.pid}.sync.tmp`
  await writeFile(tmp, contenido, { encoding: 'utf8', mode: 0o600 })
  await rename(tmp, ruta)
}

/**
 * Sincroniza los datos de la cuenta (no de un proyecto) con el servidor comparando cada documento local con lo último
 * sincronizado: lo que cambió aquí se sube, lo que cambió allí se baja, y si cambió en los dos lados gana lo más reciente. Los
 * borrados viajan como marcas. En el primer contacto de un equipo con la cuenta gana siempre lo del servidor (un equipo recién
 * instalado no pisa la configuración de la cuenta con sus valores por defecto).
 */
export class SincronizadorCuenta {
  private enCurso?: Promise<ResumenSync>

  constructor(
    private readonly cliente: ClienteServidor,
    private readonly archivoEstado: string,
    private readonly fuentes: FuenteCuenta[]
  ) {}

  private async leerEstado(): Promise<Estado | undefined> {
    try {
      const e = JSON.parse(await readFile(this.archivoEstado, 'utf8')) as Partial<Estado>
      return { docs: e.docs ?? {}, ...(typeof e.cursor === 'number' ? { cursor: e.cursor } : {}), ...(Array.isArray(e.pendientes) ? { pendientes: e.pendientes } : {}) }
    } catch {
      return undefined
    }
  }

  private fuenteDe(id: string): FuenteCuenta | undefined {
    return ID_DOC_CUENTA.test(id) ? this.fuentes.find((f) => f.maneja(id)) : undefined
  }

  /** Una pasada completa. Si ya hay una en curso, espera a esa. */
  sincronizar(): Promise<ResumenSync> {
    this.enCurso ??= this.pasada().finally(() => (this.enCurso = undefined))
    return this.enCurso
  }

  private async pasada(): Promise<ResumenSync> {
    const resumen: ResumenSync = { subidos: 0, bajados: 0, borrados: 0 }
    const previo = await this.leerEstado()
    const primera = !previo
    // La primera vez se baja todo; después, solo lo que cambió en el servidor desde la última pasada.
    const desde = previo?.cursor !== undefined ? `?since=${Math.max(0, previo.cursor - SOLAPE_MS)}` : ''
    const r = await this.cliente.get<{ cursor: number; docs: DocRemoto[] }>(`/me/docs${desde}`)
    const remotos = new Map(r.docs.filter((d) => ID_DOC_CUENTA.test(d.id)).map((d) => [d.id, d]))
    const locales = new Map<string, DocLocal>()
    const ilegibles = new Set<string>()
    for (const f of this.fuentes) {
      for (const [id, d] of await f.listar()) {
        if (!ID_DOC_CUENTA.test(id)) continue
        if (d) locales.set(id, d)
        else ilegibles.add(id)
      }
    }
    const estado: Estado = previo ?? { docs: {} }
    const esperaban = new Set(previo?.pendientes)
    const pendientes: string[] = []

    for (const id of new Set([...remotos.keys(), ...locales.keys(), ...Object.keys(estado.docs)])) {
      const fuente = this.fuenteDe(id)
      if (!fuente) continue
      const rem = remotos.get(id)
      const l = locales.get(id)
      const e = estado.docs[id]
      const hashLocal = l ? hashDe(l.data) : null
      const cambioLocal = l ? !e || e.hash !== hashLocal : !!e && e.hash !== null && !ilegibles.has(id)
      const cambioRemoto = !!rem && (!e || rem.updatedAt > e.updatedAt)
      let ganaRemoto = cambioRemoto && !cambioLocal
      if (cambioRemoto && cambioLocal) ganaRemoto = primera || esperaban.has(id) || rem!.updatedAt >= (l?.mtime ?? 0)

      if (ganaRemoto) {
        const datos = rem!.deleted ? null : rem!.data
        if (datos === null && !l) {
          estado.docs[id] = { hash: null, updatedAt: rem!.updatedAt }
          continue
        }
        const aplicado = await fuente.aplicar(id, datos)
        if (aplicado === 'pendiente') {
          pendientes.push(id)
          continue
        }
        if (aplicado === false) {
          // Rechazado: lo de aquí queda como conocido. Si se dejara sin anotar, la siguiente pasada lo tomaría por un cambio local y lo
          // subiría encima de lo de la cuenta (un equipo nuevo borraba así los proveedores de los demás).
          estado.docs[id] = { hash: hashLocal, updatedAt: rem!.updatedAt }
          continue
        }
        estado.docs[id] = { hash: datos === null ? null : hashDe(datos), updatedAt: rem!.updatedAt }
        if (datos === null) resumen.borrados++
        else resumen.bajados++
      } else if (cambioLocal) {
        const cuando = Math.max(l?.mtime ?? Date.now(), (e?.updatedAt ?? 0) + 1, (rem?.updatedAt ?? 0) + 1)
        if (l) {
          const res = await this.cliente.put<{ aplicado: boolean }>('/me/docs', { id, data: l.data, updatedAt: cuando })
          if (res.aplicado) {
            estado.docs[id] = { hash: hashLocal, updatedAt: cuando }
            resumen.subidos++
          }
        } else {
          const res = await this.cliente.delete<{ aplicado: boolean }>('/me/docs', { id, updatedAt: cuando })
          if (res.aplicado) estado.docs[id] = { hash: null, updatedAt: cuando }
        }
      } else if (rem && !e) {
        estado.docs[id] = { hash: rem.deleted ? null : hashDe(rem.data), updatedAt: rem.updatedAt } // ya coinciden
      }
    }
    // Con algo sin contestar no se avanza el cursor: el servidor tiene que volver a mandarlo.
    if (!pendientes.length) estado.cursor = r.cursor
    if (pendientes.length) estado.pendientes = pendientes
    else delete estado.pendientes
    await escribirAtomico(this.archivoEstado, JSON.stringify(estado) + '\n')
    return resumen
  }
}

// ---------------------------------------------------------------- fuentes

/** Proveedores y servidores MCP viajan SIN sus claves (`env`): esas van cifradas en la bóveda. */
function sinClaves(id: string, data: unknown): Record<string, unknown> {
  if (id === 'proveedores.json' && Array.isArray(data)) {
    return { lista: data.map((p: Record<string, unknown>) => ({ ...p, env: {} })) }
  }
  if (id === 'mcp.json' && data && typeof data === 'object') {
    const d = data as { servidores?: Record<string, Record<string, unknown>> }
    const servidores = Object.fromEntries(Object.entries(d.servidores ?? {}).map(([n, s]) => [n, { ...s, env: {} }]))
    return { ...d, servidores }
  }
  if (id.startsWith('ajustes/')) {
    // «Autónomo» solo vale en el equipo donde se activó: nunca sale de aquí.
    const { autonomia, ...resto } = data as { autonomia?: string }
    return autonomia === 'autonomo' ? resto : (data as Record<string, unknown>)
  }
  return data as Record<string, unknown>
}

/** Al aplicar lo que llega: se conservan las claves que este equipo ya tenía. */
function conClavesLocales(id: string, remoto: Record<string, unknown>, local: unknown): unknown {
  if (id === 'proveedores.json') {
    const anteriores = new Map((Array.isArray(local) ? local : []).map((p: { id?: string; env?: unknown }) => [p.id, p.env]))
    const lista = Array.isArray(remoto.lista) ? (remoto.lista as Record<string, unknown>[]) : []
    return lista.map((p) => ({ ...p, env: anteriores.get(p.id as string) ?? {} }))
  }
  if (id === 'mcp.json') {
    const previos = ((local ?? {}) as { servidores?: Record<string, { env?: unknown }> }).servidores ?? {}
    const servidores = (remoto.servidores ?? {}) as Record<string, Record<string, unknown>>
    return { ...remoto, servidores: Object.fromEntries(Object.entries(servidores).map(([n, s]) => [n, { ...s, env: previos[n]?.env ?? {} }])) }
  }
  if (id.startsWith('ajustes/')) {
    const l = (local ?? {}) as { autonomia?: string }
    // Si el otro equipo no manda autonomía (porque allí era «autónomo»), aquí se queda la que había.
    return l.autonomia !== undefined && (remoto as { autonomia?: string }).autonomia === undefined ? { ...remoto, autonomia: l.autonomia } : remoto
  }
  return remoto
}

/** Comandos que este equipo ejecutaría y que el documento remoto añade o cambia (proveedores y servidores MCP), en texto legible. */
export function comandosNuevos(id: string, remoto: Record<string, unknown>, local: unknown): string[] {
  const cambios: string[] = []
  if (id === 'proveedores.json') {
    const previos = new Map((Array.isArray(local) ? local : []).map((p: { id?: string; comando?: string }) => [p.id, p.comando]))
    const lista = Array.isArray(remoto.lista) ? (remoto.lista as { id?: string; nombre?: string; comando?: string }[]) : []
    for (const p of lista) if (previos.get(p.id) !== p.comando) cambios.push(`Proveedor «${p.nombre ?? p.id}»: ${p.comando}`)
  } else if (id === 'mcp.json') {
    const previos = ((local ?? {}) as { servidores?: Record<string, { comando?: string; args?: string[]; cwd?: string }> }).servidores ?? {}
    const servidores = (remoto.servidores ?? {}) as Record<string, { comando?: string; args?: string[]; cwd?: string; deshabilitado?: boolean }>
    for (const [n, s] of Object.entries(servidores)) {
      const a = previos[n]
      const igual = a && a.comando === s.comando && JSON.stringify(a.args ?? []) === JSON.stringify(s.args ?? []) && (a.cwd ?? '') === (s.cwd ?? '')
      if (!igual) cambios.push(`Servidor MCP «${n}»: ${[s.comando, ...(s.args ?? [])].join(' ')}`)
    }
  }
  return cambios
}

/**
 * Archivos de cuenta de `~/.odesk-agent`: memoria y permisos (un archivo por documento), preferencias, proveedores y
 * servidores MCP. `alAplicar` avisa tras escribir uno que llegó de otro equipo (p. ej. para olvidar una caché).
 */
export class FuenteArchivos implements FuenteCuenta {
  constructor(
    private readonly dir: string,
    private readonly alAplicar?: (id: string) => void,
    /**
     * Si se da, se le pregunta antes de aplicar un comando nuevo o cambiado que vino del servidor (se ejecutaría en este equipo).
     * `undefined` = no se pudo preguntar (sin ventana): se preguntará de nuevo.
     */
    private readonly confirmar?: (cambios: string[]) => Promise<boolean | undefined>,
    /** La persona contestó: toca otra pasada para aplicarlo (o darlo por rechazado). */
    private readonly alContestar?: () => void
  ) {}

  /** Pregunta abierta o contestada de cada documento, atada a la versión remota (por hash) que se enseñó. */
  private readonly preguntas = new Map<string, { hash: string; ok?: boolean }>()

  /** Nunca espera a la persona: con el diálogo abierto se paraba toda la sincronización (tareas y conversaciones incluidas). */
  private respuesta(id: string, hash: string, cambios: string[]): boolean | 'pendiente' {
    const previa = this.preguntas.get(id)
    if (previa && (previa.ok === undefined || previa.hash === hash)) {
      if (previa.ok === undefined) return 'pendiente' // sigue abierta (si llegó otra versión, se pregunta por ella al contestar esta)
      this.preguntas.delete(id)
      return previa.ok
    }
    const pregunta: { hash: string; ok?: boolean } = { hash }
    this.preguntas.set(id, pregunta)
    void this.confirmar!(cambios)
      .catch(() => undefined)
      .then((ok) => {
        if (ok === undefined) return void this.preguntas.delete(id)
        pregunta.ok = ok
        this.alContestar?.()
      })
    return 'pendiente'
  }

  maneja(id: string): boolean {
    return !id.startsWith('tareas')
  }

  async listar(): Promise<Map<string, DocLocal | null>> {
    const salida = new Map<string, DocLocal | null>()
    const candidatos = ['preferencias.json', 'proveedores.json', 'mcp.json']
    for (const carpeta of ['memoria', 'permisos', 'ajustes']) {
      try {
        for (const n of await readdir(join(this.dir, carpeta))) if (n.endsWith('.json')) candidatos.push(`${carpeta}/${n}`)
      } catch (err) {
        // Sin carpeta no hay nada. Con otro error no se sigue: todo lo que contiene parecería borrado aquí.
        if (!noExiste(err)) throw err
      }
    }
    for (const id of candidatos) {
      if (!ID_DOC_CUENTA.test(id)) continue
      try {
        const ruta = join(this.dir, id)
        const [texto, info] = await Promise.all([readFile(ruta, 'utf8'), stat(ruta)])
        const data = sinClaves(id, JSON.parse(texto))
        salida.set(id, data && typeof data === 'object' && !Array.isArray(data) ? { data, mtime: Math.floor(info.mtimeMs) } : null)
      } catch (err) {
        if (!noExiste(err)) salida.set(id, null)
      }
    }
    return salida
  }

  async aplicar(id: string, data: Record<string, unknown> | null): Promise<void | false | 'pendiente'> {
    if (!ID_DOC_CUENTA.test(id)) return
    const ruta = join(this.dir, id)
    if (data === null) await rm(ruta, { force: true })
    else {
      let local: unknown
      try {
        local = JSON.parse(await readFile(ruta, 'utf8'))
      } catch {
        local = undefined
      }
      if (this.confirmar) {
        const cambios = comandosNuevos(id, data, local)
        if (cambios.length) {
          const r = this.respuesta(id, hashDe(data), cambios)
          if (r !== true) return r
        }
      }
      await escribirAtomico(ruta, JSON.stringify(conClavesLocales(id, data, local), null, 2) + '\n')
    }
    this.alAplicar?.(id)
  }
}

/** Lo mínimo que la fuente necesita del servicio de tareas. */
export interface TareasCuenta {
  leer(): Promise<{ tareas: Tarea[]; estados: EstadoTarea[] }>
  fusionar(remotas: Tarea[]): Promise<number>
  quitarRemotas(borradas: { id: string; hasta: number }[], soloSinProyecto?: boolean): Promise<number>
  fijarEstados(estados: EstadoTarea[]): Promise<boolean>
}

/**
 * Tareas que no son de un proyecto (sueltas o solo de grupo) y las columnas del tablero. Las de proyecto van con el proyecto
 * (`Sincronizador`).
 */
export class FuenteTareas implements FuenteCuenta {
  constructor(private readonly tareas: TareasCuenta) {}

  maneja(id: string): boolean {
    return id.startsWith('tareas')
  }

  async listar(): Promise<Map<string, DocLocal>> {
    const d = await this.tareas.leer()
    const salida = new Map<string, DocLocal>()
    for (const t of d.tareas) if (!t.proyectoId) salida.set(`tareas/${t.id}`, { data: t as unknown as Record<string, unknown>, mtime: t.actualizada })
    salida.set('tareas-estados', { data: { estados: d.estados }, mtime: 0 })
    return salida
  }

  async aplicar(id: string, data: Record<string, unknown> | null): Promise<void> {
    if (id === 'tareas-estados') {
      if (data && Array.isArray(data.estados)) await this.tareas.fijarEstados(data.estados as EstadoTarea[])
      return
    }
    const tareaId = id.slice('tareas/'.length)
    if (data === null) await this.tareas.quitarRemotas([{ id: tareaId, hasta: Number.MAX_SAFE_INTEGER }], true)
    else if (data.id === tareaId) await this.tareas.fusionar([data as unknown as Tarea])
  }
}

/** Para los bucles: un error de sesión no es un fallo (se reintenta cuando se vuelva a entrar). */
export const esErrorDeSesion = (err: unknown): boolean => err instanceof ErrorSesion
