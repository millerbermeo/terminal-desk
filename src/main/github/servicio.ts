import { execFile } from 'node:child_process'
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import {
  HOST_GITHUB,
  analizarRemoto,
  analizarRepoEscrito,
  nombreRepoValido,
  urlHttps,
  urlSsh,
  type ActividadGitHub,
  type CodigoDispositivo,
  type CuentaGitHub,
  type OrgGitHub,
  type RepoLocal,
  type EstadoGitHub,
  type Issue,
  type MetodoFusion,
  type PullRequest,
  type RemotoGitHub,
  type RepoGitHub,
  type ResumenCI
} from '@shared/github'
import { git } from '../core/git/git'
import { Repositorio, type ProveedorCredenciales } from '../core/git/repositorio'
import { explicarError } from '../core/git/analisis'
import { asegurarAskpass } from './askpass'
import { API_GITHUB, ClienteGitHub, ErrorGitHub, aIssue, aItemActividad, aOrg, aPerfil, aPr, aRepo, metodoDeToken, resumirCI } from './cliente'
import { ErrorDispositivo, esperarToken, pedirCodigo, refrescarToken, type CodigoPedido, type ConcesionToken } from './dispositivo'
import type { AlmacenToken, RenovacionToken, TokenGuardado } from './token'

export interface DepsGitHub {
  token: AlmacenToken
  /** Carpeta del proyecto (falla si ya no existe). */
  carpetaDe(proyectoId: string): Promise<string>
  /** Registra una carpeta como proyecto y devuelve su id. */
  agregarProyecto(ruta: string, nombre: string, grupoId?: string): Promise<{ id: string }>
  /** Carpeta de datos de la aplicación (ahí vive el script de credenciales). */
  dirDatos: string
  /** Servidor de la API REST (GitHub Enterprise o pruebas). */
  api?: string
  /** Servidor de los remotos que se considera GitHub. */
  host?: string
  /** Resuelve un alias de `~/.ssh/config` al servidor real. */
  resolverHost?: (host: string) => Promise<string>
  /** Servidor del inicio de sesión por código (OAuth); por defecto `https://<host de GitHub>`. */
  oauth?: string
  /** Deja una carpeta ya clonada enlazada a un proyecto que ya existe en la cuenta (escribe `.odesk/project.json` y la ruta de este equipo). */
  vincular?(ruta: string, proyectoId: string): Promise<void>
  /** Por qué un repositorio recién clonado no se puede enlazar a ese proyecto, o `null`. */
  conflictoDeClon?(ruta: string, proyectoId: string): Promise<string | null>
  /** Proyectos de este equipo (para saber cuáles de tus repositorios de GitHub ya están aquí). */
  proyectos?(): Promise<{ id: string; nombre: string }[]>
  /** Pausa entre consultas del inicio de sesión por código (pruebas). */
  esperar?: (ms: number) => Promise<void>
}

const SIN_CONEXION = 'Conecta tu cuenta de GitHub primero (Versiones → GitHub).'

/** `ssh -G <alias>` imprime la configuración efectiva sin conectar: de ahí sale el `hostname` real de un alias como «github-trabajo». */
export function resolverAliasSsh(host: string): Promise<string> {
  if (!/^[\w.-]+$/.test(host) || host.startsWith('-')) return Promise.resolve(host)
  return new Promise((ok) => {
    execFile('ssh', ['-G', host], { timeout: 3000 }, (err, salida) => {
      const m = err ? null : /^hostname (\S+)$/m.exec(String(salida))
      ok((m?.[1] ?? host).toLowerCase())
    })
  })
}

const sinSalto = (v: unknown, campo: string, max = 300): string => {
  const t = typeof v === 'string' ? v.trim() : ''
  if (!t) throw new Error(`Falta ${campo}.`)
  if (t.length > max || /[\r\n\0]/.test(t)) throw new Error(`${campo[0]!.toUpperCase()}${campo.slice(1)} no es válid${campo.startsWith('la ') ? 'a' : 'o'}.`)
  return t
}
const textoLargo = (v: unknown, max = 60_000): string => (typeof v === 'string' ? v.slice(0, max) : '')

/**
 * GitHub para los proyectos: conexión con un token (guardado cifrado), repositorios, clonar, publicar, pull requests, incidencias y CI.
 * También da a git las credenciales de GitHub (vía GIT_ASKPASS) para que enviar y traer funcionen por https sin configurar nada.
 */
export class ServicioGitHub {
  private readonly hosts = new Map<string, string>()
  private locales?: { hasta: number; lista: RepoLocal[] }
  private dispositivo?: { codigo: CodigoPedido; clientId: string; abortar: AbortController }
  private refrescando?: Promise<TokenGuardado | undefined>
  private readonly api: string
  private readonly hostGitHub: string

  constructor(private readonly d: DepsGitHub) {
    this.api = d.api ?? process.env.ODESK_GITHUB_API ?? API_GITHUB
    this.hostGitHub = (d.host ?? process.env.ODESK_GITHUB_HOST ?? HOST_GITHUB).toLowerCase()
  }

  private async hostReal(host: string): Promise<string> {
    const h = host.toLowerCase()
    if (h === this.hostGitHub) return h
    const guardado = this.hosts.get(h)
    if (guardado) return guardado
    // `ssh.github.com` es el acceso SSH de GitHub por el puerto 443 (muy común en ~/.ssh/config): es el mismo GitHub.
    const resuelto = await (this.d.resolverHost ?? resolverAliasSsh)(h)
    const real = resuelto === `ssh.${this.hostGitHub}` ? this.hostGitHub : resuelto
    this.hosts.set(h, real)
    return real
  }

  private async cliente(): Promise<ClienteGitHub> {
    const t = await this.tokenVigente()
    if (!t) throw new Error(SIN_CONEXION)
    return new ClienteGitHub(t.token, this.api, async () => (await this.tokenVigente(true))?.token)
  }

  /** Lo que se guarda de la concesión de GitHub: el token y, si caduca, con qué renovarlo y cuándo. */
  private renovacionDe(c: ConcesionToken): RenovacionToken {
    const ahora = Date.now()
    return {
      ...(c.refresh ? { refresh: c.refresh } : {}),
      ...(c.expiraEn ? { expira: ahora + c.expiraEn * 1000 } : {}),
      ...(c.refrescaEn ? { refrescaHasta: ahora + c.refrescaEn * 1000 } : {})
    }
  }

  /**
   * El token guardado, renovado si hace falta: con «Expire user access tokens» el de acceso dura 8 horas y se cambia por uno nuevo con el
   * `refresh` (poco antes de caducar, o ya, con `forzar`, cuando GitHub respondió 401). Varias peticiones a la vez comparten una sola
   * renovación (cada `refresh` sirve una vez). Sin red se sigue con el token que hay; si el `refresh` ya no vale, se desconecta.
   */
  async tokenVigente(forzar = false): Promise<TokenGuardado | undefined> {
    const t = await this.d.token.leer()
    if (!t?.refresh) return t
    if (!forzar && !(t.expira !== undefined && t.expira - Date.now() < 5 * 60_000)) return t
    this.refrescando ??= this.renovar(t).finally(() => {
      this.refrescando = undefined
    })
    return this.refrescando
  }

  private async renovar(t: TokenGuardado): Promise<TokenGuardado | undefined> {
    const clientId = await this.clientId()
    if (!clientId || !t.refresh) return t
    try {
      const c = await refrescarToken(this.baseOauth, clientId, t.refresh, { ...(process.env.ODESK_GITHUB_CLIENT_SECRET ? { secreto: process.env.ODESK_GITHUB_CLIENT_SECRET } : {}) })
      const extra = this.renovacionDe(c)
      await this.d.token.guardar(c.token, t.usuario, extra)
      return { token: c.token, ...(t.usuario ? { usuario: t.usuario } : {}), ...extra, persistente: t.persistente }
    } catch (err) {
      if (err instanceof ErrorDispositivo && err.motivo === 'expirado') {
        // Otro equipo pudo renovar antes (cada `refresh` sirve una vez) y dejarlo en la bóveda: se mira de nuevo antes de rendirse.
        const ahora = await this.d.token.leer()
        if (ahora && ahora.token !== t.token) return ahora
        await this.d.token.borrar()
        return undefined
      }
      return t // sin red u otro fallo pasajero: se sigue con el token actual
    }
  }

  private async repositorio(proyectoId: string): Promise<Repositorio> {
    return new Repositorio(await this.d.carpetaDe(String(proyectoId)), (url) => this.credencialesPara(url))
  }

  /**
   * Variables de entorno para que git se autentique con GitHub por https. Solo para el servidor de GitHub configurado y solo si hay
   * un token conectado: a ningún otro remoto se le da el token.
   */
  credencialesPara: ProveedorCredenciales = async (urlRemoto) => {
    if (!/^https:\/\//i.test(urlRemoto)) return undefined
    const a = analizarRemoto(urlRemoto)
    if (!a || a.host !== this.hostGitHub) return undefined
    const t = await this.tokenVigente()
    if (!t) return undefined
    return { GIT_ASKPASS: await asegurarAskpass(this.d.dirDatos), ODESK_GITHUB_TOKEN: t.token }
  }

  /** El remoto del proyecto que apunta a GitHub (`origin` si lo hay, si no el primero). */
  private async remoto(repo: Repositorio): Promise<RemotoGitHub | undefined> {
    let remotos
    try {
      remotos = await repo.remotos()
    } catch {
      return undefined // no es un repositorio
    }
    const ordenados = [...remotos].sort((a, b) => Number(b.nombre === 'origin') - Number(a.nombre === 'origin'))
    for (const r of ordenados) {
      // `remotos()` oculta las credenciales de la URL; para analizar el servidor y el repo basta.
      const a = analizarRemoto(r.url)
      if (!a) continue
      const host = await this.hostReal(a.host)
      return { nombre: r.nombre, url: r.url, host, propietario: a.propietario, repo: a.repo, esGitHub: host === this.hostGitHub }
    }
    return undefined
  }

  private async repoGitHub(proyectoId: string): Promise<{ propietario: string; repo: string; ruta: string; r: Repositorio }> {
    const r = await this.repositorio(proyectoId)
    const remoto = await this.remoto(r)
    if (!remoto?.esGitHub) throw new Error('Este proyecto no tiene un remoto de GitHub. Publícalo primero (Versiones → GitHub → Publicar en GitHub).')
    return { propietario: remoto.propietario, repo: remoto.repo, ruta: `/repos/${encodeURIComponent(remoto.propietario)}/${encodeURIComponent(remoto.repo)}`, r }
  }

  // ---------------------------------------------------------------- cuenta

  async estado(proyectoId?: string): Promise<EstadoGitHub> {
    const t = await this.tokenVigente()
    const cuentas = await this.d.token.listar()
    const base: EstadoGitHub = { conectado: Boolean(t), ...(cuentas.length ? { cuentas } : {}), persistente: t?.persistente ?? false, host: this.hostGitHub, oauth: Boolean(await this.clientId()), ...(t?.refresh ? { renovable: true } : {}), ...(t?.usuario ? { usuario: { usuario: t.usuario } } : {}) }
    if (!proyectoId) return base
    const remoto = await this.remoto(await this.repositorio(proyectoId)).catch(() => undefined)
    if (!remoto) return base
    const e: EstadoGitHub = { ...base, remoto }
    if (t && remoto.esGitHub) {
      try {
        e.repo = aRepo(await new ClienteGitHub(t.token, this.api, async () => (await this.tokenVigente(true))?.token).pedir('GET', `/repos/${encodeURIComponent(remoto.propietario)}/${encodeURIComponent(remoto.repo)}`))
      } catch (err) {
        e.errorRepo = (err as Error).message
      }
    }
    return e
  }

  async conectar(token: unknown): Promise<EstadoGitHub> {
    const t = typeof token === 'string' ? token.trim() : ''
    if (!t || /\s/.test(t) || t.length > 500) throw new Error('Pega el token completo, sin espacios.')
    const u = await new ClienteGitHub(t, this.api).pedir<{ login?: string; name?: string }>('GET', '/user')
    if (!u?.login) throw new Error('GitHub no devolvió el usuario de ese token.')
    await this.d.token.guardar(t, u.login)
    return { ...(await this.estado()), usuario: { usuario: u.login, ...(u.name ? { nombre: u.name } : {}) } }
  }

  // ---------------------------------------------------------------- inicio de sesión con código (OAuth, flujo de dispositivo)

  private get archivoOauth(): string {
    return join(this.d.dirDatos, 'github-oauth.json')
  }

  /** Client ID de la OAuth App: variable de entorno o lo guardado desde la interfaz. No es un secreto. */
  private async clientId(): Promise<string | undefined> {
    const env = process.env.ODESK_GITHUB_CLIENT_ID?.trim()
    if (env) return env
    try {
      const j = JSON.parse(await readFile(this.archivoOauth, 'utf8')) as { clientId?: unknown }
      return typeof j.clientId === 'string' && j.clientId ? j.clientId : undefined
    } catch {
      return undefined
    }
  }

  async configurarOauth(clientId: unknown): Promise<EstadoGitHub> {
    const id = typeof clientId === 'string' ? clientId.trim() : ''
    if (id === '') {
      await rm(this.archivoOauth, { force: true })
      return this.estado()
    }
    if (!/^[\w.-]{8,60}$/.test(id)) throw new Error('El Client ID no es válido: es el texto de la página de tu OAuth App (por ejemplo «Iv1.abc123…» o «Ov23li…»).')
    await mkdir(this.d.dirDatos, { recursive: true })
    const tmp = `${this.archivoOauth}.${process.pid}.tmp`
    await writeFile(tmp, JSON.stringify({ clientId: id }), { mode: 0o600 })
    await rename(tmp, this.archivoOauth)
    return this.estado()
  }

  private get baseOauth(): string {
    return this.d.oauth ?? process.env.ODESK_GITHUB_OAUTH ?? `https://${this.hostGitHub}`
  }

  async dispositivoIniciar(): Promise<CodigoDispositivo> {
    const clientId = await this.clientId()
    if (!clientId) throw new Error('Falta el Client ID de una OAuth App de GitHub. Configúralo primero (o conecta con un token).')
    this.dispositivoCancelar()
    let codigo: CodigoPedido
    try {
      codigo = await pedirCodigo(this.baseOauth, clientId)
    } catch (err) {
      if (err instanceof ErrorDispositivo) throw new Error(err.message, { cause: err })
      throw err
    }
    this.dispositivo = { codigo, clientId, abortar: new AbortController() }
    return { codigoUsuario: codigo.codigoUsuario, urlVerificacion: codigo.urlVerificacion, expiraEn: codigo.expiraEn }
  }

  async dispositivoEsperar(): Promise<EstadoGitHub> {
    const d = this.dispositivo
    if (!d) throw new Error('No hay un inicio de sesión en curso: pide el código primero.')
    try {
      const concesion = await esperarToken(this.baseOauth, d.clientId, d.codigo, { señal: d.abortar.signal, ...(this.d.esperar ? { esperar: this.d.esperar } : {}) })
      const u = await new ClienteGitHub(concesion.token, this.api).pedir<{ login?: string; name?: string }>('GET', '/user')
      if (!u?.login) throw new Error('GitHub no devolvió el usuario de esa autorización.')
      await this.d.token.guardar(concesion.token, u.login, this.renovacionDe(concesion))
      return { ...(await this.estado()), usuario: { usuario: u.login, ...(u.name ? { nombre: u.name } : {}) } }
    } catch (err) {
      if (err instanceof ErrorDispositivo) throw new Error(err.message, { cause: err })
      throw err
    } finally {
      if (this.dispositivo === d) this.dispositivo = undefined
    }
  }

  dispositivoCancelar(): { ok: true } {
    this.dispositivo?.abortar.abort()
    this.dispositivo = undefined
    return { ok: true }
  }

  async cambiarCuenta(usuario: unknown): Promise<EstadoGitHub> {
    const u = sinSalto(usuario, 'la cuenta', 100)
    if (!(await this.d.token.activar(u))) throw new Error(`La cuenta «${u}» no está vinculada.`)
    this.cambioDeCuenta()
    return this.estado()
  }

  async quitarCuenta(usuario: unknown): Promise<EstadoGitHub> {
    const u = sinSalto(usuario, 'la cuenta', 100)
    if (!(await this.d.token.quitar(u))) throw new Error(`La cuenta «${u}» no está vinculada.`)
    this.cambioDeCuenta()
    return this.estado()
  }

  /** Lo que depende de la cuenta (repositorios locales ya cruzados, renovación en curso, código pendiente) se descarta. */
  private cambioDeCuenta(): void {
    this.locales = undefined
    this.refrescando = undefined
    this.dispositivoCancelar()
  }

  async desconectar(): Promise<EstadoGitHub> {
    this.locales = undefined
    await this.d.token.borrar()
    return this.estado()
  }

  // ---------------------------------------------------------------- repositorios

  async repos(texto?: string, pagina?: unknown): Promise<RepoGitHub[]> {
    const c = await this.cliente()
    const n = Number.isInteger(pagina) && (pagina as number) >= 1 && (pagina as number) <= 50 ? (pagina as number) : 1
    const lista = await c.pedir<unknown[]>('GET', '/user/repos', { consulta: { sort: 'pushed', per_page: 100, page: n, affiliation: 'owner,collaborator,organization_member' } })
    const t = (texto ?? '').trim().toLowerCase()
    return lista.map(aRepo).filter((r) => !t || r.completo.toLowerCase().includes(t) || r.descripcion.toLowerCase().includes(t))
  }

  /** Clona en `<carpetaPadre>/<nombre del repo>` y devuelve la carpeta y el nombre; no registra ningún proyecto. */
  private async clonarEnCarpeta(entrada: { repo: unknown; carpetaPadre: unknown; protocolo?: unknown }): Promise<{ destino: string; nombre: string }> {
    const escrito = sinSalto(entrada.repo, 'el repositorio', 500)
    const local = /^(file:\/\/|\/|[a-zA-Z]:[\\/])/.test(escrito) // un repositorio de esta misma máquina
    const a = local ? undefined : analizarRepoEscrito(escrito)
    if (!a && !local) throw new Error('Escribe el repositorio como «propietario/repo» o con su URL (https o ssh).')
    const esUrl = /^[a-z][a-z0-9+.-]*:\/\//i.test(escrito) || /^[^/\s]+@[^/\s]+:/.test(escrito)
    const protocolo = entrada.protocolo === 'ssh' ? 'ssh' : 'https'
    const url = local || esUrl ? escrito : protocolo === 'ssh' ? urlSsh(a!, this.hostGitHub) : urlHttps(a!, this.hostGitHub)
    if (url.startsWith('-')) throw new Error('Dirección no válida.')
    const escritaPadre = typeof entrada.carpetaPadre === 'string' ? entrada.carpetaPadre.trim() : ''
    const padre = escritaPadre === '~' || escritaPadre.startsWith('~/') ? join(homedir(), escritaPadre.slice(1)) : escritaPadre
    if (!padre || !isAbsolute(padre)) throw new Error('Elige la carpeta donde se clonará (ruta completa).')
    if (!(await stat(padre).then((s) => s.isDirectory(), () => false))) throw new Error('La carpeta elegida no existe.')
    const nombre = nombreRepoValido(a ? a.repo : (escrito.replace(/[\\/]+$/, '').replace(/\.git$/, '').split(/[\\/]/).pop() ?? ''))
    const destino = resolve(padre, nombre)
    if (await stat(destino).then(() => true, () => false)) {
      if ((await readdir(destino).catch(() => ['x'])).length > 0) throw new Error(`Ya existe «${destino}» y no está vacía. Elige otra carpeta.`)
    }
    const env = (await this.credencialesPara(url)) ?? {}
    const r = await git(padre, ['clone', '--', url, destino], { timeoutMs: 15 * 60_000, env })
    if (r.sinGit) throw new Error('Git no está instalado o no está en el PATH.')
    if (!r.ok) throw new Error(explicarError(r.stderr, 'clone'))
    return { destino, nombre }
  }

  // ---------------------------------------------------------------- la cuenta conectada

  /** Perfil, cómo está conectada (método, permisos, caducidad) y cuántas peticiones quedan. */
  async cuenta(): Promise<CuentaGitHub> {
    const c = await this.cliente()
    let permisos: string[] | null = null
    const u = await c.pedir<unknown>('GET', '/user', {
      cabeceras: (h) => {
        const x = h.get('x-oauth-scopes') // los tokens de acceso fino no informan permisos
        permisos = x === null ? null : x.split(',').map((p) => p.trim()).filter(Boolean)
      }
    })
    const t = await this.tokenVigente()
    const limite = await c
      .pedir<{ resources?: { core?: { limit?: number; remaining?: number; reset?: number } } }>('GET', '/rate_limit')
      .then((r) => r?.resources?.core)
      .catch(() => undefined)
    return {
      perfil: aPerfil(u),
      conexion: {
        metodo: t ? metodoDeToken(t.token) : 'desconocido',
        host: this.hostGitHub,
        persistente: t?.persistente ?? false,
        renovable: Boolean(t?.refresh),
        ...(t?.expira ? { expira: new Date(t.expira).toISOString() } : {}),
        ...(t?.refrescaHasta ? { refrescaHasta: new Date(t.refrescaHasta).toISOString() } : {}),
        permisos,
        ...(limite && typeof limite.limit === 'number' && typeof limite.remaining === 'number' && typeof limite.reset === 'number'
          ? { limite: { restantes: limite.remaining, total: limite.limit, reinicia: new Date(limite.reset * 1000).toISOString() } }
          : {}),
        oauth: Boolean(await this.clientId())
      }
    }
  }

  async orgs(): Promise<OrgGitHub[]> {
    const c = await this.cliente()
    return (await c.pedir<unknown[]>('GET', '/user/orgs', { consulta: { per_page: 100 } })).map(aOrg)
  }

  /** Lo pendiente en la cuenta: tus pull requests abiertos, revisiones que te piden e incidencias asignadas (búsqueda de GitHub). */
  async actividad(): Promise<ActividadGitHub> {
    const c = await this.cliente()
    const buscar = async (q: string): Promise<ActividadGitHub['misPrs']> =>
      (await c.pedir<{ items?: unknown[] }>('GET', '/search/issues', { consulta: { q, sort: 'updated', order: 'desc', per_page: 20 } })).items?.map(aItemActividad) ?? []
    const [misPrs, revisiones, incidencias] = await Promise.all([
      buscar('is:pr is:open author:@me archived:false'),
      buscar('is:pr is:open review-requested:@me archived:false'),
      buscar('is:issue is:open assignee:@me archived:false')
    ])
    return { misPrs, revisiones, incidencias }
  }

  /** Cuáles de los proyectos de este equipo son repositorios de GitHub (por el remoto de su carpeta). Se recuerda un minuto. */
  async reposLocales(): Promise<RepoLocal[]> {
    if (this.locales && this.locales.hasta > Date.now()) return this.locales.lista
    const proyectos = (await this.d.proyectos?.()) ?? []
    const encontrados = await Promise.all(
      proyectos.map(async (p): Promise<RepoLocal | undefined> => {
        try {
          const remoto = await this.remoto(await this.repositorio(p.id))
          return remoto?.esGitHub ? { completo: `${remoto.propietario}/${remoto.repo}`.toLowerCase(), proyectoId: p.id, proyecto: p.nombre } : undefined
        } catch {
          return undefined // la carpeta ya no existe o no es un repositorio
        }
      })
    )
    const lista = encontrados.filter((x): x is RepoLocal => x !== undefined)
    this.locales = { hasta: Date.now() + 60_000, lista }
    return lista
  }

  async clonar(entrada: { repo: unknown; carpetaPadre: unknown; protocolo?: unknown; grupoId?: unknown }): Promise<{ proyectoId: string; ruta: string }> {
    const { destino, nombre } = await this.clonarEnCarpeta(entrada)
    this.locales = undefined
    const p = await this.d.agregarProyecto(destino, nombre, typeof entrada.grupoId === 'string' && entrada.grupoId ? entrada.grupoId : undefined)
    return { proyectoId: p.id, ruta: destino }
  }

  /**
   * El remoto de un proyecto como lo guardó el equipo que lo creó puede ser un alias de SSH que aquí no existe (`git@github-trabajo:x/y`):
   * si es GitHub (o un alias sin resolver, sin punto), se clona por `propietario/repo` con el protocolo elegido; el resto, tal cual.
   */
  async repoParaClonar(repo: string): Promise<string> {
    const a = analizarRemoto(repo)
    if (!a) return repo
    const host = await this.hostReal(a.host)
    return host === this.hostGitHub || !host.includes('.') ? `${a.propietario}/${a.repo}` : repo
  }

  /** Clona el repositorio de un proyecto que ya está en la cuenta y lo enlaza a ese mismo proyecto (no crea uno nuevo). */
  async clonarProyecto(entrada: { proyectoId: unknown; repo: unknown; carpetaPadre: unknown; protocolo?: unknown }): Promise<{ ruta: string }> {
    const id = sinSalto(entrada.proyectoId, 'el proyecto', 80)
    if (!this.d.vincular) throw new Error('Este equipo no puede enlazar proyectos de la cuenta.')
    const repo = await this.repoParaClonar(sinSalto(entrada.repo, 'el repositorio', 500))
    const { destino } = await this.clonarEnCarpeta({ repo, carpetaPadre: entrada.carpetaPadre, protocolo: entrada.protocolo })
    const conflicto = await this.d.conflictoDeClon?.(destino, id)
    if (conflicto) {
      await rm(destino, { recursive: true, force: true }).catch(() => undefined) // lo acaba de crear este clonado
      throw new Error(conflicto)
    }
    await this.d.vincular(destino, id)
    return { ruta: destino }
  }

  async crearRepo(entrada: { proyectoId: string; nombre: unknown; descripcion?: unknown; privado?: unknown; organizacion?: unknown; protocolo?: unknown }): Promise<EstadoGitHub> {
    const c = await this.cliente()
    const repo = await this.repositorio(entrada.proyectoId)
    const estado = await repo.estado()
    if (!estado.repo) throw new Error('Este proyecto aún no usa git: inicialízalo primero (pestaña Cambios).')
    if (estado.sinCommits) throw new Error('Haz primero un commit: GitHub necesita algo que recibir.')
    if (estado.remotos.includes('origin')) throw new Error('Este proyecto ya tiene un remoto «origin». Quítalo o usa otro nombre antes de publicarlo.')
    const nombre = nombreRepoValido(sinSalto(entrada.nombre, 'el nombre', 100))
    const org = typeof entrada.organizacion === 'string' && entrada.organizacion.trim() ? entrada.organizacion.trim() : undefined
    if (org && !/^[\w.-]+$/.test(org)) throw new Error('Nombre de organización no válido.')
    const creado = aRepo(
      await c.pedir('POST', org ? `/orgs/${encodeURIComponent(org)}/repos` : '/user/repos', {
        cuerpo: { name: nombre, description: textoLargo(entrada.descripcion, 350), private: entrada.privado !== false, auto_init: false }
      })
    )
    const url = entrada.protocolo === 'ssh' ? creado.urlSsh : creado.urlHttps
    try {
      await repo.agregarRemoto('origin', url)
      await repo.enviar('origin')
    } catch (err) {
      throw new Error(`El repositorio se creó en GitHub (${creado.url}) pero no se pudo enviar el código: ${(err as Error).message}\nPuedes enviarlo después desde Versiones.`, { cause: err })
    }
    return this.estado(entrada.proyectoId)
  }

  // ---------------------------------------------------------------- pull requests

  async prs(proyectoId: string, estado: 'open' | 'closed' | 'all' = 'open'): Promise<PullRequest[]> {
    const c = await this.cliente()
    const { ruta } = await this.repoGitHub(proyectoId)
    const s = ['open', 'closed', 'all'].includes(estado) ? estado : 'open'
    return (await c.pedir<unknown[]>('GET', `${ruta}/pulls`, { consulta: { state: s, sort: 'updated', direction: 'desc', per_page: 50 } })).map(aPr)
  }

  async prActual(proyectoId: string): Promise<{ pr: PullRequest | null; ci?: ResumenCI }> {
    const c = await this.cliente()
    const { propietario, ruta, r } = await this.repoGitHub(proyectoId)
    const rama = (await r.estado()).rama
    if (!rama) return { pr: null }
    const lista = await c.pedir<unknown[]>('GET', `${ruta}/pulls`, { consulta: { head: `${propietario}:${rama}`, state: 'open', per_page: 1 } })
    if (lista.length === 0) return { pr: null }
    const pr = aPr(lista[0])
    return { pr, ci: await this.resumenCI(c, ruta, rama) }
  }

  async crearPr(entrada: { proyectoId: string; titulo: unknown; cuerpo?: unknown; base?: unknown; borrador?: unknown }): Promise<PullRequest> {
    const c = await this.cliente()
    const { ruta, r } = await this.repoGitHub(entrada.proyectoId)
    const titulo = sinSalto(entrada.titulo, 'el título', 256)
    const estado = await r.estado()
    if (!estado.rama) throw new Error('Estás en un commit suelto: cambia a una rama para abrir un pull request.')
    const base = typeof entrada.base === 'string' && entrada.base.trim() ? entrada.base.trim() : aRepo(await c.pedir('GET', ruta)).ramaPorDefecto
    if (estado.rama === base) throw new Error(`Estás en «${base}», que es la rama de destino. Crea una rama para tus cambios y vuelve a intentarlo.`)
    // GitHub necesita la rama en el servidor: si es nueva o tiene commits por enviar, se envía antes.
    if (!estado.upstream || estado.adelante > 0) await r.enviar()
    const pr = await c.pedir('POST', `${ruta}/pulls`, { cuerpo: { title: titulo, head: estado.rama, base, body: textoLargo(entrada.cuerpo), draft: entrada.borrador === true } })
    return aPr(pr)
  }

  async fusionarPr(proyectoId: string, numero: unknown, metodo: unknown): Promise<{ mensaje: string }> {
    const n = Number(numero)
    if (!Number.isInteger(n) || n < 1) throw new Error('Número de pull request no válido.')
    const m: MetodoFusion = metodo === 'squash' || metodo === 'rebase' ? metodo : 'merge'
    const c = await this.cliente()
    const { ruta } = await this.repoGitHub(proyectoId)
    const r = await c.pedir<{ message?: string }>('PUT', `${ruta}/pulls/${n}/merge`, { cuerpo: { merge_method: m } })
    return { mensaje: r?.message ?? 'Pull request fusionado.' }
  }

  async traerPr(proyectoId: string, numero: unknown): Promise<{ rama: string }> {
    const n = Number(numero)
    if (!Number.isInteger(n) || n < 1) throw new Error('Número de pull request no válido.')
    const { r } = await this.repoGitHub(proyectoId)
    const estado = await r.traerPullRequest(n)
    return { rama: estado.rama ?? `pr/${n}` }
  }

  // ---------------------------------------------------------------- incidencias y comentarios

  async issues(proyectoId: string, estado: 'open' | 'closed' | 'all' = 'open'): Promise<Issue[]> {
    const c = await this.cliente()
    const { ruta } = await this.repoGitHub(proyectoId)
    const s = ['open', 'closed', 'all'].includes(estado) ? estado : 'open'
    const lista = await c.pedir<Record<string, unknown>[]>('GET', `${ruta}/issues`, { consulta: { state: s, sort: 'updated', direction: 'desc', per_page: 50 } })
    return lista.filter((i) => !i.pull_request).map(aIssue) // la API mezcla los pull requests con las incidencias
  }

  async crearIssue(entrada: { proyectoId: string; titulo: unknown; cuerpo?: unknown; etiquetas?: unknown }): Promise<Issue> {
    const c = await this.cliente()
    const { ruta } = await this.repoGitHub(entrada.proyectoId)
    const etiquetas = Array.isArray(entrada.etiquetas) ? entrada.etiquetas.filter((e): e is string => typeof e === 'string' && e.trim() !== '').slice(0, 20) : []
    return aIssue(await c.pedir('POST', `${ruta}/issues`, { cuerpo: { title: sinSalto(entrada.titulo, 'el título', 256), body: textoLargo(entrada.cuerpo), ...(etiquetas.length ? { labels: etiquetas } : {}) } }))
  }

  async comentar(proyectoId: string, numero: unknown, texto: unknown): Promise<{ url: string }> {
    const n = Number(numero)
    if (!Number.isInteger(n) || n < 1) throw new Error('Número no válido.')
    const cuerpo = typeof texto === 'string' ? texto.trim() : ''
    if (!cuerpo) throw new Error('Escribe el comentario.')
    const c = await this.cliente()
    const { ruta } = await this.repoGitHub(proyectoId)
    const r = await c.pedir<{ html_url?: string }>('POST', `${ruta}/issues/${n}/comments`, { cuerpo: { body: textoLargo(cuerpo, 65_000) } })
    return { url: r?.html_url ?? '' }
  }

  // ---------------------------------------------------------------- CI

  private async resumenCI(c: ClienteGitHub, ruta: string, ref: string): Promise<ResumenCI> {
    const r = encodeURIComponent(ref)
    try {
      const [checks, estado] = await Promise.all([c.pedir('GET', `${ruta}/commits/${r}/check-runs`, { consulta: { per_page: 50 } }), c.pedir('GET', `${ruta}/commits/${r}/status`)])
      return resumirCI(checks, estado)
    } catch (err) {
      // Una rama que aún no está en GitHub no tiene comprobaciones.
      if (err instanceof ErrorGitHub && (err.estado === 404 || err.estado === 422)) return { estado: 'ninguno', checks: [] }
      throw err
    }
  }

  async ci(proyectoId: string, ref?: unknown): Promise<ResumenCI> {
    const c = await this.cliente()
    const { ruta, r } = await this.repoGitHub(proyectoId)
    const objetivo = typeof ref === 'string' && ref.trim() ? ref.trim() : (await r.estado()).rama
    if (!objetivo) throw new Error('Indica la rama o el commit.')
    return this.resumenCI(c, ruta, objetivo)
  }
}
