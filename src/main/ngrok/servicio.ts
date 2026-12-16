import type { EstadoArranque, EstadoComando } from '@shared/arranque'
import { claveServicio, codigoErrorNgrok, mensajeErrorNgrok, validarAjuste, type AjusteNgrok, type CuentaNgrok, type ResultadoNgrok, type TunelNgrok } from '@shared/ngrok'
import type { AjustesNgrok } from './ajustes'
import type { AlmacenCuentasNgrok } from './cuentas'
import type { AvisosSesion, MotorNgrok, SesionNgrok, TunelAbierto } from './motor'

export interface DepsNgrok {
  motor: MotorNgrok
  cuentas: Pick<AlmacenCuentasNgrok, 'listar' | 'token' | 'guardar' | 'eliminar'>
  ajustes: Pick<AjustesNgrok, 'de' | 'deProyecto' | 'fijar'>
  /** Puerto del comando de arranque y su estado aquí; `undefined` si el comando ya no existe. */
  servicio(proyectoId: string, comandoId: string): Promise<{ puerto?: number; estado?: EstadoComando; nombre?: string } | undefined>
  /** Dirección local donde responde el puerto (`http://127.0.0.1:3000` o `http://[::1]:3000`); `undefined` si nada responde. */
  destinoDe(puerto: number): Promise<string | undefined>
  alEstado(t: TunelNgrok): void
}

export interface OpcionesNgrok {
  /** Máximo que se espera a que ngrok conecte o publique un túnel. */
  esperaMs?: number
  /** Pausa base entre reintentos cuando ngrok aún no ha soltado la sesión anterior (ERR_NGROK_108); crece hasta 3 veces esto. */
  reintentoMs?: number
  /** Cuánto sigue abierta una sesión sin túneles por si vuelven (parar y arrancar un servicio la reutiliza sin reconectar). */
  graciaMs?: number
}

/**
 * Ventana tras cerrar una sesión propia en la que un ERR_NGROK_108 se toma por «aún no la ha soltado» y se reintenta. Medido contra
 * ngrok (plan gratis): tras tres sesiones seguidas de la misma cuenta, la cuarta se rechaza con 108 durante unos 20 s aunque las
 * anteriores estén cerradas.
 */
const VENTANA_CIERRE_MS = 45_000

interface SesionViva {
  promesa: Promise<SesionNgrok>
  /** Servicios (`proyecto|comando`) que usan esta sesión: al quedar vacía se cierra pasada la gracia. */
  usos: Set<string>
  caida?: string
  /** Sin túneles: se cierra cuando venza, salvo que llegue otro antes. */
  ociosa?: NodeJS.Timeout
}

interface Vivo {
  t: TunelNgrok
  tunel?: TunelAbierto
  /** Dominio pedido (vacío = el de la cuenta) y nombre del servicio, para detectar dos túneles en la misma URL. */
  dominio?: string
  nombre?: string
}

const VIVOS: readonly TunelNgrok['estado'][] = ['abriendo', 'abierto', 'reconectando']
const hostDe = (url: string | undefined): string | undefined => {
  try {
    return url ? new URL(url).hostname : undefined
  } catch {
    return undefined
  }
}
/**
 * Probado contra ngrok: un segundo túnel en la MISMA URL no se rechaza (ni con `poolingEnabled(false)`): se queda con todas las
 * visitas sin avisar y, al cerrarlo, el primero vuelve a recibirlas. Con el plan gratis cada cuenta tiene un solo dominio.
 */
const mensajeChoque = (otro: Vivo, donde: string): string =>
  `${donde} ya lo usa «${otro.nombre ?? 'otro servicio'}» y ngrok le quitaría las visitas sin avisar. Cada cuenta gratis tiene un solo dominio: vincula otra cuenta a este servicio o ponle un dominio distinto`

function conTope<T>(p: Promise<T>, ms: number, mensaje: string): Promise<T> {
  return new Promise<T>((ok, mal) => {
    const t = setTimeout(() => mal(new Error(mensaje)), ms)
    p.then(
      (v) => {
        clearTimeout(t)
        ok(v)
      },
      (e: unknown) => {
        clearTimeout(t)
        mal(e)
      }
    )
  })
}

/** Lo que llega tarde (tras agotarse la espera o cancelarse) se cierra en cuanto llega: no quedan túneles ni sesiones sueltos. */
const cerrarSiLlega = (p: Promise<{ cerrar(): Promise<void> }>): void => void p.then((x) => x.cerrar().catch(() => undefined), () => undefined)

/**
 * Túneles de ngrok de los servicios de arranque. Una sesión por cuenta (el plan gratis solo admite una a la vez) y, sobre ella, un
 * túnel por servicio. Con «Exponer con ngrok» activo, el túnel se abre cuando el servicio queda listo (`alEstadoArranque`) y se
 * cierra cuando se detiene o falla; desde la interfaz se puede cortar o reabrir a mano. Abrir y cerrar a la vez el mismo servicio
 * no deja nada suelto: cada apertura comprueba, tras cada espera, que sigue siendo la vigente.
 */
export class ServicioNgrok {
  private sesiones = new Map<string, SesionViva>()
  private tuneles = new Map<string, Vivo>()
  /** Cierre en curso (o reciente) de la última sesión de cada cuenta: la siguiente no se conecta hasta que acabe. */
  private cierres = new Map<string, { hecho: Promise<void>; cuando: number }>()
  private readonly esperaMs: number
  private readonly reintentoMs: number
  private readonly graciaMs: number

  constructor(
    private readonly deps: DepsNgrok,
    opciones: OpcionesNgrok = {}
  ) {
    this.esperaMs = opciones.esperaMs ?? 30_000
    this.reintentoMs = opciones.reintentoMs ?? 1000
    this.graciaMs = opciones.graciaMs ?? 20_000
  }

  // ---------- Cuentas ----------

  cuentas(): Promise<CuentaNgrok[]> {
    return this.deps.cuentas.listar()
  }

  async guardarCuenta(entrada: { id?: string; nombre: string; token?: string }): Promise<ResultadoNgrok<CuentaNgrok[]>> {
    const r = await this.deps.cuentas.guardar(entrada)
    // Token nuevo: los túneles de esa cuenta se rehacen con él.
    if (r.ok && entrada.id && typeof entrada.token === 'string' && entrada.token.trim()) await this.reabrirCuenta(entrada.id)
    return r
  }

  async eliminarCuenta(id: string): Promise<CuentaNgrok[]> {
    await this.cerrarCuenta(id, 'Se quitó la cuenta de ngrok de este servicio')
    return this.deps.cuentas.eliminar(id)
  }

  /** Comprueba el token abriendo una sesión (o usando la que ya está abierta) y cerrándola. */
  async probarCuenta(id: string): Promise<ResultadoNgrok<true>> {
    const viva = this.sesiones.get(id)
    if (viva) {
      try {
        await viva.promesa
        return { ok: true, valor: true }
      } catch (e) {
        return { ok: false, mensaje: mensajeErrorNgrok(e) }
      }
    }
    const token = await this.deps.cuentas.token(id)
    if (!token) return { ok: false, mensaje: 'Esa cuenta de ngrok ya no existe' }
    try {
      const s = await this.conectar(id, token, { alDesconectar: () => undefined, alLatido: () => undefined, alParar: () => undefined }, () => true)
      const hecho = s.cerrar().catch(() => undefined)
      this.cierres.set(id, { hecho, cuando: Date.now() })
      await hecho
      return { ok: true, valor: true }
    } catch (e) {
      return { ok: false, mensaje: mensajeErrorNgrok(e) }
    }
  }

  // ---------- Ajustes de cada servicio ----------

  ajustes(proyectoId: string): Promise<Record<string, AjusteNgrok>> {
    return this.deps.ajustes.deProyecto(proyectoId)
  }

  async ajustar(proyectoId: string, comandoId: string, entrada: unknown): Promise<ResultadoNgrok<AjusteNgrok | null>> {
    const k = claveServicio(proyectoId, comandoId)
    if (entrada === null) {
      await this.deps.ajustes.fijar(proyectoId, comandoId, null)
      await this.cerrarClave(k, 'Se desvinculó la cuenta de ngrok')
      return { ok: true, valor: null }
    }
    const v = validarAjuste(entrada, (await this.deps.cuentas.listar()).map((c) => c.id))
    if (!v.ok) return v
    const previo = await this.deps.ajustes.de(proyectoId, comandoId)
    await this.deps.ajustes.fijar(proyectoId, comandoId, v.valor)
    const vivo = this.tuneles.get(k)
    if (!v.valor.exponer) {
      if (vivo) await this.cerrarClave(k, 'Se desactivó «Exponer con ngrok»')
    } else {
      const cambio = !previo || previo.cuentaId !== v.valor.cuentaId || (previo.dominio ?? '') !== (v.valor.dominio ?? '')
      const serv = await this.deps.servicio(proyectoId, comandoId)
      if (serv?.estado === 'listo' && (!vivo || cambio || vivo.t.estado === 'error')) void this.abrir(proyectoId, comandoId)
    }
    return { ok: true, valor: v.valor }
  }

  // ---------- Túneles ----------

  tunelesDe(proyectoId?: string): TunelNgrok[] {
    return [...this.tuneles.values()].map((v) => ({ ...v.t })).filter((t) => !proyectoId || t.proyectoId === proyectoId)
  }

  private emitir(t: TunelNgrok): void {
    this.deps.alEstado({ ...t })
  }

  /** Abre (o reabre) el túnel de un servicio que tiene cuenta vinculada. El avance también llega por `alEstado`. */
  async abrir(proyectoId: string, comandoId: string): Promise<ResultadoNgrok<TunelNgrok>> {
    const k = claveServicio(proyectoId, comandoId)
    const ajuste = await this.deps.ajustes.de(proyectoId, comandoId)
    if (!ajuste) return { ok: false, mensaje: 'Este servicio no tiene una cuenta de ngrok vinculada' }
    const serv = await this.deps.servicio(proyectoId, comandoId)
    if (!serv) return { ok: false, mensaje: 'Ese servicio ya no existe' }
    if (serv.puerto === undefined) return { ok: false, mensaje: 'Para exponerlo con ngrok el servicio tiene que tener puerto' }
    await this.cerrarClave(k) // reabrir: el anterior se cierra antes, sin aviso de «cerrado»

    const base = { proyectoId, comandoId, cuentaId: ajuste.cuentaId, puerto: serv.puerto }
    const vivo: Vivo = { t: { ...base, estado: 'abriendo', desde: Date.now() }, ...(ajuste.dominio ? { dominio: ajuste.dominio } : {}), ...(serv.nombre ? { nombre: serv.nombre } : {}) }
    const choque = this.choqueAntes(k, ajuste.cuentaId, ajuste.dominio)
    this.tuneles.set(k, vivo)
    this.emitir(vivo.t)
    const vigente = (): boolean => this.tuneles.get(k) === vivo
    const fallar = (mensaje: string): ResultadoNgrok<TunelNgrok> => {
      if (vigente()) {
        vivo.t = { ...base, estado: 'error', mensaje, desde: Date.now() }
        this.emitir(vivo.t)
      }
      return { ok: false, mensaje }
    }

    if (choque) return fallar(mensajeChoque(choque, ajuste.dominio ? `El dominio ${ajuste.dominio}` : 'El dominio de esta cuenta'))
    try {
      const token = await this.deps.cuentas.token(ajuste.cuentaId)
      if (!token) return fallar('La cuenta de ngrok de este servicio ya no está en este equipo: elige otra')
      const destino = await this.deps.destinoDe(serv.puerto)
      if (!destino) return fallar(`Nada responde en el puerto ${serv.puerto} de este equipo`)
      if (!vigente()) return { ok: false, mensaje: 'Cancelado' }
      const sesion = await this.sesionDe(ajuste.cuentaId, token, k)
      if (!vigente()) {
        this.soltarUso(ajuste.cuentaId, k)
        return { ok: false, mensaje: 'Cancelado' }
      }
      const pa = sesion.abrir({ destino, ...(ajuste.dominio ? { dominio: ajuste.dominio } : {}) })
      let tunel: TunelAbierto
      try {
        tunel = await conTope(pa, this.esperaMs, 'ngrok no publicó el túnel a tiempo: revisa la conexión a internet')
      } catch (e) {
        cerrarSiLlega(pa)
        throw e
      }
      if (!vigente()) {
        void tunel.cerrar().catch(() => undefined)
        this.soltarUso(ajuste.cuentaId, k)
        return { ok: false, mensaje: 'Cancelado' }
      }
      // Red de seguridad: si aun así salió la URL de otro servicio, se cierra este (y el otro vuelve a recibir sus visitas).
      const repetido = [...this.tuneles].find(([k2, x]) => k2 !== k && x.t.url === tunel.url && VIVOS.includes(x.t.estado))?.[1]
      if (repetido) {
        await tunel.cerrar().catch(() => undefined)
        this.soltarUso(ajuste.cuentaId, k)
        return fallar(mensajeChoque(repetido, tunel.url))
      }
      vivo.tunel = tunel
      const caida = this.sesiones.get(ajuste.cuentaId)?.caida
      vivo.t = { ...base, estado: caida ? 'reconectando' : 'abierto', url: tunel.url, ...(caida ? { mensaje: `Conexión con ngrok perdida, reconectando… (${caida})` } : {}), desde: Date.now() }
      this.emitir(vivo.t)
      return { ok: true, valor: { ...vivo.t } }
    } catch (e) {
      this.soltarUso(ajuste.cuentaId, k)
      return fallar(mensajeErrorNgrok(e, ajuste.dominio))
    }
  }

  /** Otro túnel vivo que acabaría en la misma URL: el mismo dominio pedido, o los dos sin dominio en la misma cuenta. */
  private choqueAntes(k: string, cuentaId: string, dominio: string | undefined): Vivo | undefined {
    for (const [k2, v] of this.tuneles) {
      if (k2 === k || !VIVOS.includes(v.t.estado)) continue
      if (dominio ? v.dominio === dominio || hostDe(v.t.url) === dominio : v.t.cuentaId === cuentaId && !v.dominio) return v
    }
    return undefined
  }

  async cerrar(proyectoId: string, comandoId: string): Promise<TunelNgrok[]> {
    await this.cerrarClave(claveServicio(proyectoId, comandoId), 'Cerrado')
    return this.tunelesDe(proyectoId)
  }

  /** Quita el túnel de un servicio (si lo hay). Con `mensaje`, avisa a la interfaz con estado `cerrado`. */
  private async cerrarClave(k: string, mensaje?: string): Promise<void> {
    const v = this.tuneles.get(k)
    if (!v) return
    this.tuneles.delete(k)
    if (mensaje !== undefined) this.emitir({ ...v.t, estado: 'cerrado', url: undefined, mensaje, desde: Date.now() })
    if (v.tunel) await v.tunel.cerrar().catch(() => undefined)
    this.soltarUso(v.t.cuentaId, k)
  }

  /** Cierra los túneles de la cuenta y su sesión en el acto (sin gracia). */
  private async cerrarCuenta(cuentaId: string, mensaje?: string): Promise<string[]> {
    const claves = [...this.tuneles].filter(([, v]) => v.t.cuentaId === cuentaId).map(([k]) => k)
    for (const k of claves) await this.cerrarClave(k, mensaje)
    const s = this.sesiones.get(cuentaId)
    if (s && s.usos.size === 0) this.cerrarSesion(cuentaId, s)
    return claves
  }

  /** Cierra la sesión de la cuenta y vuelve a abrir sus túneles (p. ej. con un token nuevo). */
  private async reabrirCuenta(cuentaId: string): Promise<void> {
    const claves = await this.cerrarCuenta(cuentaId)
    for (const k of claves) {
      const [proyectoId, comandoId] = k.split('|') as [string, string]
      void this.abrir(proyectoId, comandoId)
    }
  }

  // ---------- Sesiones (una por cuenta) ----------

  private sesionDe(cuentaId: string, token: string, k: string): Promise<SesionNgrok> {
    let s = this.sesiones.get(cuentaId)
    if (s?.ociosa) {
      clearTimeout(s.ociosa) // vuelve a tener túnel: se reutiliza
      s.ociosa = undefined
    }
    if (!s) {
      const nueva: SesionViva = { usos: new Set(), promesa: Promise.resolve(undefined as never) }
      const p = this.conectar(
        cuentaId,
        token,
        {
          alDesconectar: (error) => this.alCaer(cuentaId, nueva, error),
          alLatido: () => this.alVolver(cuentaId, nueva),
          alParar: () => void this.cerrarCuenta(cuentaId, 'Se cerró desde el panel de ngrok')
        },
        () => this.sesiones.get(cuentaId) === nueva,
        (mensaje) => this.avisarAbriendo(cuentaId, mensaje)
      )
      nueva.promesa = p.catch((e: unknown) => {
        if (this.sesiones.get(cuentaId) === nueva) this.sesiones.delete(cuentaId)
        throw e
      })
      nueva.promesa.catch(() => undefined) // el error lo recoge quien espera; aquí solo se evita el aviso de promesa sin capturar
      this.sesiones.set(cuentaId, nueva)
      s = nueva
    }
    s.usos.add(k)
    return s.promesa
  }

  /**
   * Conecta una sesión de la cuenta; cada intento con su tope de `esperaMs` (lo que llegue tarde se cierra). Antes espera a que
   * acabe el cierre de la sesión anterior de la cuenta. Medido contra ngrok: tras varias sesiones seguidas, rechaza la nueva con
   * ERR_NGROK_108 (límite de una a la vez) durante unos segundos aunque las anteriores estén cerradas; si hubo un cierre propio
   * reciente se reintenta con pausas crecientes (y se avisa). Un 108 sin cierre propio reciente es otra sesión de verdad (otro
   * equipo, el programa ngrok): se informa sin reintentar.
   */
  private async conectar(cuentaId: string, token: string, avisos: AvisosSesion, sigue: () => boolean, alReintentar?: (mensaje: string) => void): Promise<SesionNgrok> {
    await this.cierres.get(cuentaId)?.hecho
    for (let intento = 1; ; intento++) {
      const p = this.deps.motor.conectar(token, avisos)
      try {
        return await conTope(p, this.esperaMs, 'ngrok no respondió a tiempo: revisa la conexión a internet')
      } catch (e) {
        cerrarSiLlega(p)
        const cierre = this.cierres.get(cuentaId)?.cuando ?? 0
        if (codigoErrorNgrok(e) !== 'ERR_NGROK_108' || Date.now() - cierre > VENTANA_CIERRE_MS || !sigue()) throw e
        alReintentar?.('ngrok aún no ha soltado la sesión anterior de esta cuenta: reintentando…')
        await new Promise((r) => setTimeout(r, this.reintentoMs * Math.min(intento, 3)))
        if (!sigue()) throw e
      }
    }
  }

  /** Mensaje en los túneles de la cuenta que se están abriendo (p. ej. mientras se reintenta). */
  private avisarAbriendo(cuentaId: string, mensaje: string): void {
    for (const v of this.tuneles.values()) {
      if (v.t.cuentaId !== cuentaId || v.t.estado !== 'abriendo' || v.t.mensaje === mensaje) continue
      v.t = { ...v.t, mensaje }
      this.emitir(v.t)
    }
  }

  /** Un servicio deja la sesión; sin ninguno, se cierra pasada la gracia (o ya, con `graciaMs` 0). */
  private soltarUso(cuentaId: string, k: string): void {
    const s = this.sesiones.get(cuentaId)
    if (!s || !s.usos.delete(k) || s.usos.size > 0 || s.ociosa) return
    s.ociosa = setTimeout(() => this.cerrarSesion(cuentaId, s), this.graciaMs)
    s.ociosa.unref?.()
  }

  private cerrarSesion(cuentaId: string, s: SesionViva): void {
    if (this.sesiones.get(cuentaId) !== s) return
    if (s.ociosa) clearTimeout(s.ociosa)
    s.ociosa = undefined
    this.sesiones.delete(cuentaId)
    const hecho = s.promesa.then((x) => x.cerrar().catch(() => undefined), () => undefined)
    this.cierres.set(cuentaId, { hecho, cuando: Date.now() })
  }

  private alCaer(cuentaId: string, s: SesionViva, error: string): void {
    if (this.sesiones.get(cuentaId) !== s) return
    s.caida = error || 'sin conexión'
    for (const v of this.tuneles.values()) {
      if (v.t.cuentaId !== cuentaId || v.t.estado !== 'abierto') continue
      v.t = { ...v.t, estado: 'reconectando', mensaje: `Conexión con ngrok perdida, reconectando… (${s.caida})`, desde: Date.now() }
      this.emitir(v.t)
    }
  }

  private alVolver(cuentaId: string, s: SesionViva): void {
    if (this.sesiones.get(cuentaId) !== s || s.caida === undefined) return
    s.caida = undefined
    for (const v of this.tuneles.values()) {
      if (v.t.cuentaId !== cuentaId || v.t.estado !== 'reconectando') continue
      const { mensaje: _m, ...resto } = v.t
      v.t = { ...resto, estado: 'abierto', desde: Date.now() }
      this.emitir(v.t)
    }
  }

  // ---------- Enganche con los servicios de arranque ----------

  /** Cada cambio de estado de un servicio: al quedar listo se expone (si así está elegido); al detenerse o fallar, se cierra. */
  alEstadoArranque(e: EstadoArranque): void {
    const k = claveServicio(e.proyectoId, e.comandoId)
    if (e.estado === 'listo') {
      const v = this.tuneles.get(k)
      if (v && v.t.estado !== 'error') return // ya abierto o abriéndose
      void this.deps.ajustes
        .de(e.proyectoId, e.comandoId)
        .then((a) => (a?.exponer ? this.abrir(e.proyectoId, e.comandoId) : undefined))
        .catch(() => undefined)
    } else if (e.estado === 'detenido' || e.estado === 'error') {
      void this.cerrarClave(k, 'El servicio se detuvo')
    }
  }

  /** Al cerrar la app: corta todos los túneles y sesiones (sin esperar a ngrok más de lo justo). */
  async cerrarTodo(): Promise<void> {
    const todo = (async () => {
      await Promise.all([...this.tuneles.keys()].map((k) => this.cerrarClave(k)))
      for (const [cuentaId, s] of [...this.sesiones]) this.cerrarSesion(cuentaId, s)
      await Promise.all([...this.cierres.values()].map((c) => c.hecho))
    })()
    await Promise.race([todo, new Promise((r) => setTimeout(r, 2000).unref())])
  }
}
