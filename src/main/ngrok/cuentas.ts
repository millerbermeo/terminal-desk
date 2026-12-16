import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { MAX_CUENTAS_NGROK, ID_CUENTA_NGROK, pistaToken, validarCuenta, type CuentaNgrok, type ResultadoNgrok } from '@shared/ngrok'
import type { Cifrador } from '../github/token'

interface CuentaArchivo {
  id: string
  nombre: string
  creada: number
  /** Token cifrado con el llavero del sistema: nunca en claro en el disco. */
  cifrado: string
}

interface Archivo {
  v: 1
  cuentas: CuentaArchivo[]
}

/** Lo que viaja en la sección `ngrok` de la bóveda: por id de cuenta. */
export interface CuentaBoveda {
  nombre: string
  token: string
  creada: number
}

interface Cuenta {
  id: string
  nombre: string
  creada: number
  token: string
  persistente: boolean
}

/**
 * Cuentas de ngrok de este equipo (`~/.odesk-agent/ngrok/cuentas.json`, 0600). El token va cifrado con el llavero del sistema; sin
 * llavero seguro la cuenta vive solo en memoria (y no se sube a la bóveda), como el token de GitHub. Un archivo que existe pero no
 * se puede leer no se pisa: se rechaza guardar hasta que se arregle o se borre.
 */
export class AlmacenCuentasNgrok {
  private cola: Promise<unknown> = Promise.resolve()
  private enMemoria = new Map<string, Cuenta>()

  constructor(
    private readonly ruta: string,
    private readonly cifrador: Cifrador
  ) {}

  private enCola<T>(f: () => Promise<T>): Promise<T> {
    const r = this.cola.then(f, f)
    this.cola = r.catch(() => undefined)
    return r
  }

  /** `null`: el archivo existe pero está dañado. */
  private async leerArchivo(): Promise<Archivo | null> {
    let texto: string
    try {
      texto = await readFile(this.ruta, 'utf8')
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { v: 1, cuentas: [] }
      return null
    }
    try {
      const a = JSON.parse(texto) as Partial<Archivo>
      if (!Array.isArray(a.cuentas)) return null
      const cuentas = a.cuentas.filter(
        (c): c is CuentaArchivo => !!c && typeof c.id === 'string' && ID_CUENTA_NGROK.test(c.id) && typeof c.nombre === 'string' && typeof c.cifrado === 'string' && typeof c.creada === 'number'
      )
      return { v: 1, cuentas }
    } catch {
      return null
    }
  }

  private async escribir(a: Archivo): Promise<void> {
    await mkdir(dirname(this.ruta), { recursive: true, mode: 0o700 })
    const tmp = `${this.ruta}.${process.pid}.tmp`
    await writeFile(tmp, JSON.stringify(a, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
    await rename(tmp, this.ruta)
  }

  /** Todas las cuentas con su token (las del disco que se pueden descifrar y las que solo están en memoria). */
  private async todas(): Promise<{ cuentas: Cuenta[]; archivo: Archivo | null }> {
    const archivo = await this.leerArchivo()
    const cuentas: Cuenta[] = []
    if (archivo && this.cifrador.disponible()) {
      for (const c of archivo.cuentas) {
        try {
          cuentas.push({ id: c.id, nombre: c.nombre, creada: c.creada, token: this.cifrador.descifrar(c.cifrado), persistente: true })
        } catch {
          // cifrada con otro llavero (perfil copiado de otro equipo): no se puede usar aquí
        }
      }
    }
    for (const c of this.enMemoria.values()) if (!cuentas.some((x) => x.id === c.id)) cuentas.push(c)
    return { cuentas: cuentas.sort((a, b) => a.creada - b.creada), archivo }
  }

  async listar(): Promise<CuentaNgrok[]> {
    const { cuentas } = await this.todas()
    return cuentas.map(({ id, nombre, creada, token, persistente }) => ({ id, nombre, creada, pista: pistaToken(token), persistente }))
  }

  async token(id: string): Promise<string | undefined> {
    return (await this.todas()).cuentas.find((c) => c.id === id)?.token
  }

  async guardar(entrada: { id?: string; nombre: string; token?: string }): Promise<ResultadoNgrok<CuentaNgrok[]>> {
    const r = await this.enCola(async (): Promise<ResultadoNgrok<null>> => {
      const { cuentas, archivo } = await this.todas()
      const id = typeof entrada.id === 'string' && entrada.id ? entrada.id : ''
      const previa = id ? cuentas.find((c) => c.id === id) : undefined
      if (id && !previa) return { ok: false, mensaje: 'Esa cuenta de ngrok ya no existe' }
      if (!previa && cuentas.length >= MAX_CUENTAS_NGROK) return { ok: false, mensaje: `Como máximo ${MAX_CUENTAS_NGROK} cuentas de ngrok` }
      const v = validarCuenta(entrada, cuentas, id, !previa)
      if (!v.ok) return v
      const cuenta: Cuenta = { id: previa?.id ?? randomUUID(), nombre: v.valor.nombre, creada: previa?.creada ?? Date.now(), token: v.valor.token ?? previa!.token, persistente: false }
      return this.poner(cuenta, archivo)
    })
    if (!r.ok) return r
    return { ok: true, valor: await this.listar() }
  }

  /** Escribe una cuenta (nueva o cambiada) en el disco si hay llavero; si no, en memoria. Ya dentro de la cola. */
  private async poner(c: Cuenta, archivo: Archivo | null): Promise<ResultadoNgrok<null>> {
    if (!this.cifrador.disponible()) {
      this.enMemoria.set(c.id, { ...c, persistente: false })
      return { ok: true, valor: null }
    }
    if (!archivo) return { ok: false, mensaje: 'El archivo de cuentas de ngrok está dañado: no se guarda encima. Revísalo o bórralo (~/.odesk-agent/ngrok/cuentas.json)' }
    const fila: CuentaArchivo = { id: c.id, nombre: c.nombre, creada: c.creada, cifrado: this.cifrador.cifrar(c.token) }
    const i = archivo.cuentas.findIndex((x) => x.id === c.id)
    const cuentas = i >= 0 ? archivo.cuentas.map((x, j) => (j === i ? fila : x)) : [...archivo.cuentas, fila]
    await this.escribir({ v: 1, cuentas })
    this.enMemoria.delete(c.id)
    return { ok: true, valor: null }
  }

  async eliminar(id: string): Promise<CuentaNgrok[]> {
    await this.enCola(async () => {
      this.enMemoria.delete(id)
      const archivo = await this.leerArchivo()
      if (archivo && archivo.cuentas.some((c) => c.id === id)) await this.escribir({ v: 1, cuentas: archivo.cuentas.filter((c) => c.id !== id) })
    })
    return this.listar()
  }

  // ---------- Bóveda (sección `ngrok`) ----------

  /** Cuentas guardadas en disco, para la bóveda. `undefined` sin llavero o con el archivo dañado: no hay dónde ponerlas. */
  async paraBoveda(): Promise<Record<string, CuentaBoveda> | undefined> {
    if (!this.cifrador.disponible()) return undefined
    const { cuentas, archivo } = await this.todas()
    if (!archivo) return undefined
    return Object.fromEntries(cuentas.filter((c) => c.persistente).map((c) => [c.id, { nombre: c.nombre, token: c.token, creada: c.creada }]))
  }

  /** Lo que llega de otro equipo: crea o actualiza esas cuentas (por id). Devuelve si cambió algo. */
  async aplicarDeBoveda(data: unknown): Promise<boolean> {
    if (!data || typeof data !== 'object') return false
    return this.enCola(async () => {
      let cambio = false
      for (const [id, v] of Object.entries(data as Record<string, unknown>)) {
        const c = v as Partial<CuentaBoveda> | null
        if (!ID_CUENTA_NGROK.test(id) || !c || typeof c.nombre !== 'string' || typeof c.token !== 'string') continue
        const { cuentas, archivo } = await this.todas()
        const previa = cuentas.find((x) => x.id === id)
        // Un nombre ya usado por otra cuenta de aquí se distingue en vez de rechazar la que llega. Se compara con el nombre ya
        // distinguido: si no, «Personal (2)» se reescribiría en cada pasada de la bóveda.
        const otras = cuentas.filter((x) => x.id !== id)
        let nombre = c.nombre.trim().slice(0, 60) || 'ngrok'
        for (let n = 2; otras.some((x) => x.nombre.toLowerCase() === nombre.toLowerCase()); n++) nombre = `${c.nombre.trim().slice(0, 55)} (${n})`
        if (previa && previa.nombre === nombre && previa.token === c.token) continue
        const v2 = validarCuenta({ nombre, token: c.token }, otras, id, true)
        if (!v2.ok) continue
        const r = await this.poner({ id, nombre: v2.valor.nombre, token: v2.valor.token!, creada: typeof c.creada === 'number' ? c.creada : Date.now(), persistente: true }, archivo)
        if (r.ok) cambio = true
      }
      return cambio
    })
  }
}
