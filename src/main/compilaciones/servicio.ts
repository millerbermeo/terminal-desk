import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, readlink, rename, rm, stat, writeFile } from 'node:fs/promises'
import { networkInterfaces } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import {
  compilacionBase,
  ENTORNO_LOCAL,
  esActiva,
  esClaveSecreta,
  estimarDuracion,
  estimarTareas,
  matrizMotores,
  MAX_COMMITS_NOTAS,
  motivoConfigInvalida,
  notasDeCommits,
  perfilEnmascarado,
  rutaArtefacto,
  type AjustesCompilaciones,
  type AppDetectada,
  type AvisoConfig,
  type Compilacion,
  type ConfigCompilacion,
  type ContextoMotores,
  type DatosCompilacion,
  type Entorno,
  type EventoCompilaciones,
  type IdCategoria,
  type IdMotor,
  type InfoVersion,
  type KeystorePublico,
  type NotasVersion,
  type OpcionesProyecto,
  type ResultadoIniciar,
  type ResumenCompilacion,
  type SistemaOperativo,
  type Variable
} from '@shared/compilaciones'
import {
  aplicarIp,
  archivoEntorno,
  avisosVariables,
  candidatasIp,
  entornosDe,
  ignoradoPorGit as ignoradoPorGitTexto,
  leerEasJson,
  motivoVariablesInvalidas,
  parsearEnv,
  perfilBasePorDefecto,
  perfilTemporal,
  plantillaLocal,
  resolverPerfil,
  resumenVariables,
  serializarEnv,
  type EasJson
} from '@shared/compilaciones-perfiles'
import { analizarErrores, avanzarFase, esPasoCompilador, faseDeLinea, resumenError, sinAnsi } from '@shared/compilaciones-log'
import { aBorrarPorRetencion } from '@shared/compilaciones-almacen'
import { redactarSecretos } from '../core/guardrails/secretos'
import type { AlmacenCompilaciones } from './almacen'
import { carpetaDeApp, commitsEntre, detectarApps, ignoradoPorGit, infoGit, infoVersion } from './detectar'
import { Diario, restaurar, restaurarRespaldoHuerfano, rutaRespaldo, type EntradaDiario } from './eas-json'
import { discoLibre, enRam, entornoBase, ramDisponible, variablesCompilacion } from './entorno'
import { descendientes, identidad, listarProcesos, matarArbol, sigueVivo, type ProcesoRegistrado } from './procesos'
import { redactarNotas, type Redactor } from './notas'
import { finalDelArchivo, TerminalCompilacion } from './terminal'
import { ErrorCompilacion, type ContextoMotor, type MotorCompilacion } from './motores/tipos'

const GB = 1024 ** 3
const EN_MEMORIA = 6 // terminales de compilaciones terminadas que se guardan para repintarlas al instante

export interface DepsCompilaciones {
  almacen: AlmacenCompilaciones
  /** Carpeta y nombre de un proyecto de Odesk por su id (el renderer nunca manda rutas). */
  proyecto(proyectoId: string): Promise<{ ruta: string; nombre: string }>
  proyectos(): Promise<{ id: string; nombre: string; ruta: string }[]>
  motores: Partial<Record<IdMotor, MotorCompilacion>>
  alEvento(e: EventoCompilaciones): void
  alDatos(d: DatosCompilacion): void
  /** Aviso del sistema (y al celular) al terminar. */
  notificar?(titulo: string, cuerpo: string): void
  /** Modelo barato que redacta las notas de la versión; sin él van los títulos de los commits en limpio. */
  redactar?: Redactor
  /** Mueve a la papelera del sistema (`shell.trashItem`). */
  papelera?(ruta: string): Promise<void>
  /** Cuánto se podría liberar (para la sugerencia de limpieza cuando falta disco). */
  liberable?(): Promise<{ categoria: IdCategoria; bytes: number }[]>
  so?: SistemaOperativo
  /** ¿Hay Xcode? (solo macOS) */
  xcode?(): Promise<boolean>
}

interface Ejecucion {
  c: Compilacion
  terminal: TerminalCompilacion
  abortar: AbortController
  motor?: MotorCompilacion
  ctx?: ContextoMotor
  procesos: ProcesoRegistrado[]
  vigilante?: NodeJS.Timeout
  resto: string
  /** Motores que leen la salida mientras llega (EAS nube busca la URL de la build). */
  oyentes: Set<(texto: string) => void>
  /** Promesa del trabajo (para esperar al cerrar Odesk). */
  trabajo?: Promise<void>
}

interface Preparado {
  config: ConfigCompilacion
  proyectoNombre: string
  carpetaProyecto: string
  carpetaApp: string
  app: AppDetectada
  eas?: EasJson
  perfilBase: string
  entorno: Entorno
  variablesCrudas: Variable[]
  variables: Record<string, string>
  archivoVariables: string
  existeArchivo: boolean
  avisos: AvisoConfig[]
  secretos: string[]
}

/**
 * Compilaciones de apps móviles: cola (una a la vez por defecto), bloqueo por app (dos compilaciones no tocan el mismo eas.json), pty
 * abierta por main, fases y progreso, cancelación del árbol de procesos, restauración de eas.json verificada, limpieza de la carpeta de
 * trabajo y de los procesos huérfanos registrados, historial y retención. Ver `docs/compilaciones.md`.
 */
export class ServicioCompilaciones {
  private activas = new Map<string, Ejecucion>()
  private cola: string[] = []
  private terminadas = new Map<string, TerminalCompilacion>()
  private lotes = new Map<string, { datos: string[]; fin: number }>()
  private temporizadorLotes: NodeJS.Timeout | undefined
  private avisosEstado = new Map<string, NodeJS.Timeout>()
  private appsCache = new Map<string, { t: number; apps: AppDetectada[] }>()
  private versionCache = new Map<string, { t: number; v: Awaited<ReturnType<typeof infoVersion>> }>()
  private diario: Diario | undefined
  private yo: Promise<ProcesoRegistrado | undefined> | undefined
  private cerrando = false
  private notasEnCurso = new Map<string, Promise<Compilacion>>()

  constructor(private readonly d: DepsCompilaciones) {}

  get so(): SistemaOperativo {
    return this.d.so ?? (process.platform as SistemaOperativo)
  }

  private async ajustes(): Promise<AjustesCompilaciones> {
    return this.d.almacen.ajustes()
  }

  private async diarioDe(): Promise<Diario> {
    this.diario ??= new Diario(join((await this.ajustes()).carpetaTrabajo, 'en-curso'))
    return this.diario
  }

  private async entradaDe(c: Compilacion, a: AjustesCompilaciones): Promise<EntradaDiario> {
    const dueno = await (this.yo ??= identidad())
    return { id: c.id, proyectoId: c.config.proyectoId, inicio: Date.now(), carpetaTrabajo: join(a.carpetaTrabajo, c.id), procesos: [], ...(dueno ? { dueno } : {}) }
  }

  /** Compilaciones (en cola o en marcha) que lleva OTRO Odesk abierto: el instalado y `pnpm dev` comparten datos y carpeta de trabajo. */
  private async deOtros(): Promise<EntradaDiario[]> {
    const salida: EntradaDiario[] = []
    for (const en of await (await this.diarioDe()).todas()) if (!this.activas.has(en.id) && (await sigueVivo(en.dueno))) salida.push(en)
    return salida
  }

  // ───────────────────────────── Detección y opciones ─────────────────────────────

  private async apps(carpeta: string, fresco = false): Promise<AppDetectada[]> {
    const c = this.appsCache.get(carpeta)
    if (c && !fresco && Date.now() - c.t < 15_000) return c.apps
    const apps = await detectarApps(carpeta)
    this.appsCache.set(carpeta, { t: Date.now(), apps })
    return apps
  }

  private async contextoMotores(app: AppDetectada): Promise<ContextoMotores> {
    return { so: this.so, tipo: app.tipo, tieneEasJson: app.tieneEasJson, ...(this.so === 'darwin' && this.d.xcode ? { xcode: await this.d.xcode() } : {}) }
  }

  private async version(carpetaApp: string, env: NodeJS.ProcessEnv, app: AppDetectada, clave: string): Promise<Awaited<ReturnType<typeof infoVersion>>> {
    const c = this.versionCache.get(clave)
    if (c && Date.now() - c.t < 20_000) return c.v
    const v = await infoVersion(carpetaApp, env, app.tipo).catch(() => ({}))
    this.versionCache.set(clave, { t: Date.now(), v })
    return v
  }

  async opciones(proyectoId: string, appPedida?: string): Promise<OpcionesProyecto> {
    const p = await this.d.proyecto(proyectoId)
    const apps = await this.apps(p.ruta, true)
    const datos = await this.d.almacen.datosProyecto(proyectoId)
    const app = apps.find((a) => a.ruta === appPedida) ?? apps.find((a) => a.ruta === datos.app) ?? apps[0]
    if (app && appPedida !== undefined && app.ruta === appPedida && datos.app !== app.ruta) await this.d.almacen.recordarApp(proyectoId, app.ruta)
    const ips = candidatasIp(networkInterfaces())
    const keystores = await this.keystores()
    if (!app) return { so: this.so, apps, motores: [], entornos: entornosDe([]), ips: ips.candidatas, ...(ips.elegida ? { ipElegida: ips.elegida } : {}), keystores }
    const carpetaApp = carpetaDeApp(p.ruta, app.ruta)
    const entornos = entornosDe(await this.d.almacen.entornosPropios(proyectoId, app.ruta))
    const env = await entornoBase(await this.ajustes())
    const v = await this.version(carpetaApp, env, app, `${carpetaApp}|base`)
    return {
      so: this.so,
      apps,
      app,
      motores: matrizMotores(await this.contextoMotores(app)),
      entornos,
      ...(datos.ultima?.[app.ruta] ? { ultima: datos.ultima[app.ruta] } : {}),
      ips: ips.candidatas,
      ...(ips.elegida ? { ipElegida: ips.elegida } : {}),
      keystores,
      version: { ...(v.version ? { version: v.version } : {}), ...(v.versionCode !== undefined ? { versionCode: v.versionCode } : {}), ...(v.buildNumber ? { buildNumber: v.buildNumber } : {}), ...(v.paquete ? { paquete: v.paquete } : {}) }
    }
  }

  /** Valida la configuración y reúne todo lo necesario (perfil, variables, avisos) sin tocar nada. Lo usan el resumen y el inicio. */
  private async preparar(config: ConfigCompilacion): Promise<Preparado> {
    const p = await this.d.proyecto(config.proyectoId)
    const apps = await this.apps(p.ruta)
    const app = apps.find((a) => a.ruta === config.app) ?? (await this.apps(p.ruta, true)).find((a) => a.ruta === config.app)
    if (!app) throw new ErrorCompilacion(`No encuentro la app «${config.app || '(raíz)'}» en el proyecto.`, 'config')
    const motivo = motivoConfigInvalida(config, await this.contextoMotores(app))
    if (motivo) throw new ErrorCompilacion(motivo, 'config')
    if ((config.motor === 'eas-local' || config.motor === 'eas-nube') && !app.tieneEasJson) throw new ErrorCompilacion('Esta app no tiene eas.json: ejecuta «eas build:configure» o usa Gradle directo.', 'config')
    const carpetaApp = carpetaDeApp(p.ruta, app.ruta)
    const entornos = entornosDe(await this.d.almacen.entornosPropios(config.proyectoId, app.ruta))
    const entorno = entornos.find((e) => e.id === config.entorno)
    if (!entorno) throw new ErrorCompilacion(`El entorno «${config.entorno}» no existe en esta app.`, 'config')
    let eas: EasJson | undefined
    if (app.tieneEasJson) eas = leerEasJson(await readFile(join(carpetaApp, 'eas.json'), 'utf8'))
    const perfilBase = config.perfilBase ?? (eas ? perfilBasePorDefecto(eas, entorno) : 'production')
    if (eas && !eas.build?.[perfilBase]) throw new ErrorCompilacion(`El perfil «${perfilBase}» no existe en eas.json.`, 'config')
    const archivoVariables = join(carpetaApp, archivoEntorno(entorno.id))
    const existeArchivo = existsSync(archivoVariables)
    const variablesCrudas = existeArchivo ? parsearEnv(await readFile(archivoVariables, 'utf8')) : []
    const avisos: AvisoConfig[] = []
    const ip = config.ip ?? candidatasIp(networkInterfaces()).elegida
    let variables: Record<string, string>
    try {
      variables = aplicarIp(variablesCrudas, ip)
    } catch (err) {
      avisos.push({ id: 'ip', texto: (err as Error).message, bloquea: true })
      variables = Object.fromEntries(variablesCrudas.map((v) => [v.clave, v.valor]))
    }
    if (!existeArchivo && entorno.id === ENTORNO_LOCAL) {
      avisos.push({ id: 'sin-variables', texto: `El entorno Local no tiene ${archivoEntorno(entorno.id)}: la app apuntará al backend del perfil base. Crea sus variables (con {{LAN_IP}}) en «Entornos y variables».` })
    }
    if (existeArchivo) {
      const gi = await ignoradoPorGit(carpetaApp, archivoEntorno(entorno.id))
      const giTexto = gi ? true : ignoradoPorGitTexto(archivoEntorno(entorno.id), await readFile(join(carpetaApp, '.gitignore'), 'utf8').catch(() => ''))
      if (!giTexto) avisos.push({ id: 'gitignore', texto: `${archivoEntorno(entorno.id)} no está en .gitignore: podrías subir sus valores al repositorio.` })
    }
    if (config.motor === 'gradle' && config.plataforma === 'android' && config.variante !== 'debug' && !config.keystoreId) {
      avisos.push({ id: 'sin-keystore', texto: 'Release sin keystore: elige uno en Ajustes → Keystores, o compila en debug para pruebas.', bloquea: true })
    }
    const baseEnv = eas ? (resolverPerfil(eas.build ?? {}, perfilBase).env as Record<string, string> | undefined) : undefined
    const secretos = [...Object.entries({ ...(baseEnv ?? {}), ...variables }).filter(([k]) => esClaveSecreta(k)).map(([, v]) => v)]
    return { config, proyectoNombre: p.nombre, carpetaProyecto: p.ruta, carpetaApp, app, ...(eas ? { eas } : {}), perfilBase, entorno, variablesCrudas, variables, archivoVariables, existeArchivo, avisos, secretos }
  }

  async resumen(config: ConfigCompilacion): Promise<ResumenCompilacion> {
    const pr = await this.preparar(config)
    const env = { ...(await entornoBase(await this.ajustes())), ...pr.variables }
    const baseEnv = pr.eas ? ((resolverPerfil(pr.eas.build ?? {}, pr.perfilBase).env ?? {}) as Record<string, string>) : {}
    const v = await this.version(pr.carpetaApp, { ...env, ...baseEnv, ...pr.variables }, pr.app, `${pr.carpetaApp}|${pr.entorno.id}|${pr.perfilBase}|${JSON.stringify(pr.variables)}`)
    const release = config.motor === 'gradle' || config.motor === 'xcode' ? config.variante !== 'debug' : !(pr.eas?.build?.[pr.perfilBase]?.developmentClient === true)
    const avisos = [...pr.avisos, ...avisosVariables({ plataforma: config.plataforma, formato: config.formato, release, variables: { ...baseEnv, ...pr.variables }, cleartext: v.cleartext })]
    let perfil: Record<string, unknown> = { env: { ...baseEnv, ...pr.variables } }
    let autoIncrementoPerfil = false
    if (pr.eas && (config.motor === 'eas-local' || config.motor === 'eas-nube')) {
      const r = perfilTemporal(pr.eas, { perfilBase: pr.perfilBase, plataforma: config.plataforma, formato: config.formato, variables: pr.variables, local: config.entorno === ENTORNO_LOCAL, ...(config.autoIncremento !== undefined ? { autoIncremento: config.autoIncremento } : {}) })
      perfil = r.perfil
      autoIncrementoPerfil = r.autoIncrementoBase
      avisos.push(...r.avisos)
    }
    const version: InfoVersion = { ...(v.version ? { version: v.version } : {}), ...(v.versionCode !== undefined ? { versionCode: v.versionCode } : {}), ...(v.buildNumber ? { buildNumber: v.buildNumber } : {}), ...(v.paquete ? { paquete: v.paquete } : {}) }
    return {
      perfilBase: pr.perfilBase,
      perfil: perfilEnmascarado(perfil),
      variables: resumenVariables(baseEnv, pr.variables),
      avisos,
      nombreArtefacto: rutaArtefacto({ app: pr.app.nombre, plataforma: config.plataforma, entorno: config.entorno, formato: config.formato, version, ...(config.variante ? { variante: config.variante } : {}), fecha: new Date() }),
      version,
      autoIncrementoPerfil
    }
  }

  // ───────────────────────────── Inicio y cola ─────────────────────────────

  async iniciar(config: ConfigCompilacion, ignorarAvisos = false): Promise<ResultadoIniciar> {
    if (this.cerrando) return { ok: false, motivo: 'Odesk se está cerrando.' }
    let pr: Preparado
    try {
      pr = await this.preparar(config)
    } catch (err) {
      return { ok: false, motivo: (err as Error).message }
    }
    if (!this.d.motores[config.motor]) return { ok: false, motivo: `El motor ${config.motor} no está disponible en esta versión.` }
    // Local sin variables: como el script, se crea la plantilla con las URL del perfil base para que la persona la revise.
    if (!pr.existeArchivo && config.entorno === ENTORNO_LOCAL && pr.eas) {
      const baseEnv = (resolverPerfil(pr.eas.build ?? {}, pr.perfilBase).env ?? {}) as Record<string, string>
      await writeFile(pr.archivoVariables, plantillaLocal(baseEnv), { flag: 'wx' }).catch(() => undefined)
      return { ok: false, motivo: `Creé ${archivoEntorno(ENTORNO_LOCAL)} en la app con las URL de tu backend apuntando a {{LAN_IP}}. Revisa el puerto y la ruta en «Entornos y variables» y vuelve a compilar.` }
    }
    const bloquean = pr.avisos.filter((a) => a.bloquea)
    if (bloquean.length) return { ok: false, motivo: bloquean.map((a) => a.texto).join(' '), avisos: bloquean }
    if (!ignorarAvisos) {
      const r = await this.resumen(config)
      const avisos = r.avisos.filter((a) => a.id === 'cleartext' || a.id === 'localhost')
      if (avisos.length) return { ok: false, motivo: 'Revisa estos avisos antes de compilar.', avisos }
    }
    const a = await this.ajustes()
    const recursos = await this.comprobarRecursos(a, config.motor !== 'eas-nube')
    if (recursos) return recursos
    const historial = await this.d.almacen.historial()
    const id = randomUUID()
    const c: Compilacion = {
      id,
      config,
      proyectoNombre: pr.proyectoNombre,
      appNombre: pr.app.nombre,
      estado: 'en-cola',
      fases: [],
      creada: Date.now(),
      perfil: pr.perfilBase,
      log: join(a.carpetaArtefactos, '.registros', `${id}.log`),
      ...(estimarDuracion(historial, config) ? { estimadoMs: estimarDuracion(historial, config)! } : {}),
      ...(estimarTareas(historial, config) ? { tareasEstimadas: estimarTareas(historial, config)! } : {})
    }
    const terminal = new TerminalCompilacion(c.log, { onDatos: (datos, fin) => this.alDatos(id, datos, fin) })
    this.activas.set(id, { c, terminal, abortar: new AbortController(), procesos: [], resto: '', oyentes: new Set() })
    this.cola.push(id)
    await (await this.diarioDe()).guardar(await this.entradaDe(c, a)).catch(() => undefined) // ya en cola: otro Odesk que se abra no la da por interrumpida
    await this.d.almacen.recordarUltima(config)
    await this.guardar(c)
    void this.bombear()
    return { ok: true, compilacion: this.publica(c) }
  }

  async recompilar(id: string): Promise<ResultadoIniciar> {
    const c = (await this.d.almacen.historial()).find((x) => x.id === id) ?? this.activas.get(id)?.c
    if (!c) return { ok: false, motivo: 'No encuentro esa compilación.' }
    return this.iniciar(c.config, true)
  }

  /** Disco libre (trabajo y artefactos) y RAM disponible frente a los umbrales. Sin bastante, no se inicia y se explica por qué. */
  private async comprobarRecursos(a: AjustesCompilaciones, local: boolean): Promise<ResultadoIniciar | undefined> {
    if (await enRam(a.carpetaTrabajo)) return { ok: false, motivo: `La carpeta de trabajo (${a.carpetaTrabajo}) está en RAM (tmpfs). Elige una en disco en Ajustes: compilar ahí agota la memoria.` }
    const [trabajo, artefactos, ram] = await Promise.all([discoLibre(a.carpetaTrabajo), discoLibre(a.carpetaArtefactos), ramDisponible()])
    const discoMin = a.discoMinimoGb * GB
    const ramMin = a.ramMinimaGb * GB
    const faltaDisco = (local && trabajo < discoMin) || artefactos < Math.min(discoMin, 2 * GB)
    const faltaRam = local && ram < ramMin
    if (!faltaDisco && !faltaRam) return undefined
    const partes: string[] = []
    if (local && trabajo < discoMin) partes.push(`quedan ${(trabajo / GB).toFixed(1)} GB libres donde se compila y hacen falta ${a.discoMinimoGb} GB`)
    if (artefactos < Math.min(discoMin, 2 * GB)) partes.push(`la carpeta de artefactos tiene ${(artefactos / GB).toFixed(1)} GB libres`)
    if (faltaRam) partes.push(`hay ${(ram / GB).toFixed(1)} GB de RAM disponible y hacen falta ${a.ramMinimaGb} GB (cierra apps pesadas o baja el umbral en Ajustes)`)
    return {
      ok: false,
      motivo: `No inicio la compilación: ${partes.join('; ')}.`,
      recursos: { discoLibreTrabajo: trabajo, discoLibreArtefactos: artefactos, ramDisponible: ram, discoMinimo: discoMin, ramMinima: ramMin, liberable: faltaDisco && this.d.liberable ? await this.d.liberable().catch(() => []) : [] }
    }
  }

  private enCurso(): Ejecucion[] {
    return [...this.activas.values()].filter((e) => e.c.estado === 'preparando' || e.c.estado === 'compilando')
  }

  /** Lanza de la cola lo que quepa: hasta `paralelas` a la vez y nunca dos sobre la misma app (mismo eas.json). */
  private async bombear(): Promise<void> {
    const a = await this.ajustes()
    for (const id of [...this.cola]) {
      const e = this.activas.get(id)
      if (!e) {
        this.cola = this.cola.filter((x) => x !== id)
        continue
      }
      const enMarcha = this.enCurso()
      const mismaApp = enMarcha.find((x) => x.c.config.proyectoId === e.c.config.proyectoId && x.c.config.app === e.c.config.app)
      let motivo: string | undefined
      if (mismaApp) motivo = `Espera a que termine la otra compilación de ${e.c.appNombre} (usan el mismo eas.json).`
      else if (enMarcha.length >= a.paralelas) motivo = a.paralelas === 1 ? 'Espera su turno: se compila una a la vez para no agotar la RAM.' : `Espera su turno: ya hay ${enMarcha.length} compilaciones en marcha.`
      if (motivo) {
        if (e.c.motivoCola !== motivo) {
          e.c.motivoCola = motivo
          this.emitir(e.c)
        }
        continue
      }
      this.cola = this.cola.filter((x) => x !== id)
      delete e.c.motivoCola
      e.c.estado = 'preparando'
      e.c.inicio = Date.now()
      e.c.fase = 'preparar'
      e.c.inicioFase = e.c.inicio
      e.c.fases = ['preparar']
      this.emitir(e.c)
      e.trabajo = this.ejecutar(e)
    }
  }

  // ───────────────────────────── Ejecución ─────────────────────────────

  private async ejecutar(e: Ejecucion): Promise<void> {
    const { c, terminal } = e
    const a = await this.ajustes()
    const trabajo = join(a.carpetaTrabajo, c.id)
    const diario = await this.diarioDe()
    let entradaDiario = await this.entradaDe(c, a)
    const anotar = async (cambio: Partial<EntradaDiario>): Promise<void> => {
      entradaDiario = { ...entradaDiario, ...cambio, procesos: e.procesos }
      if ('easJson' in cambio && !cambio.easJson) delete entradaDiario.easJson
      await diario.guardar(entradaDiario).catch(() => undefined)
    }
    let artefactoCrudo: string | undefined
    let pr: Preparado | undefined
    try {
      pr = await this.preparar(c.config)
      await terminal.abrir(pr.secretos)
      terminal.linea(`Compilación ${c.appNombre} · ${c.config.plataforma} · ${c.config.motor} · entorno ${pr.entorno.nombre} · ${c.config.formato}${c.config.variante === 'debug' ? ' (debug)' : ''}`)
      if (await enRam(trabajo)) throw new ErrorCompilacion('La carpeta de trabajo está en RAM (tmpfs): no se compila ahí.', 'config')
      const { carpetaApp } = pr
      if ((await this.deOtros()).some((x) => x.app === carpetaApp)) throw new ErrorCompilacion('Otro Odesk abierto está compilando esta app (usan el mismo eas.json). Espera a que termine y vuelve a compilar.', 'config')
      await anotar({ app: carpetaApp })
      const tmp = join(trabajo, 'tmp')
      const salida = join(trabajo, 'salida')
      await Promise.all([mkdir(tmp, { recursive: true }), mkdir(join(trabajo, 'eas'), { recursive: true }), mkdir(salida, { recursive: true })])
      terminal.linea(`Carpeta de trabajo (en disco, se borra al terminar): ${trabajo}`)
      const git = await infoGit(pr.carpetaApp)
      if (git) c.git = git
      const base = await entornoBase(a)
      const env: NodeJS.ProcessEnv = { ...base, ...pr.variables, ...variablesCompilacion({ id: c.id, tmp, trabajoEas: join(trabajo, 'eas'), ajustes: a }) }
      const v = await infoVersion(pr.carpetaApp, env, pr.app.tipo).catch(() => ({}) as InfoVersion)
      c.version = { ...(v.version ? { version: v.version } : {}), ...(v.versionCode !== undefined ? { versionCode: v.versionCode } : {}), ...(v.buildNumber ? { buildNumber: v.buildNumber } : {}), ...(v.paquete ? { paquete: v.paquete } : {}) }
      this.emitir(c)
      const motor = this.d.motores[c.config.motor]
      if (!motor) throw new ErrorCompilacion(`El motor ${c.config.motor} no está disponible.`, 'config')
      e.motor = motor
      const ctx: ContextoMotor = {
        c,
        carpetaProyecto: pr.carpetaProyecto,
        carpetaApp: pr.carpetaApp,
        app: pr.app,
        trabajo,
        tmp,
        salida,
        env,
        variables: pr.variables,
        perfilBase: pr.perfilBase,
        ...(c.version ? { version: c.version } : {}),
        ajustes: a,
        almacen: this.d.almacen,
        terminal,
        senal: e.abortar.signal,
        correr: async (paso) => {
          if (e.abortar.signal.aborted) throw new ErrorCompilacion('Cancelada.', 'cancelada')
          if (c.estado !== 'compilando') {
            c.estado = 'compilando'
            this.emitir(c)
          }
          this.vigilar(e, anotar)
          const codigo = await terminal.correr({ ...paso, env: paso.env ?? env })
          if (e.abortar.signal.aborted) throw new ErrorCompilacion('Cancelada.', 'cancelada')
          if (codigo !== 0) {
            c.codigoSalida = codigo
            throw new ErrorCompilacion(`${basename(paso.bin)} terminó con el código ${codigo}.`, 'salida')
          }
        },
        diario: anotar,
        escuchar: (cb) => {
          e.oyentes.add(cb)
          return () => e.oyentes.delete(cb)
        },
        progreso: (cambio) => {
          if (cambio.fase) this.fase(c, cambio.fase)
          if (cambio.descarga !== undefined) c.descarga = cambio.descarga
          if (cambio.urlNube) c.urlNube = cambio.urlNube
          this.emitirPronto(c)
        }
      }
      e.ctx = ctx
      await motor.preparar(ctx)
      artefactoCrudo = await motor.ejecutar(ctx)
      await this.guardarArtefacto(c, pr, artefactoCrudo, a)
      c.estado = 'exito'
      terminal.linea(`Listo: ${c.artefacto?.ruta}`, 'ok')
    } catch (err) {
      const cancelada = e.abortar.signal.aborted || (err as ErrorCompilacion).codigo === 'cancelada'
      c.estado = cancelada ? 'cancelada' : 'error'
      if (!cancelada) {
        terminal.linea((err as Error).message, 'error')
        const cola = sinAnsi(terminal.historial().texto.slice(-256 * 1024))
        const resumen = resumenError(cola) || (err as Error).message
        c.error = { resumen: (err as ErrorCompilacion).codigo === 'salida' ? resumen : (err as Error).message, diagnosticos: analizarErrores(`${cola}\n${(err as Error).message}`, this.so) }
      } else terminal.linea('Compilación cancelada.', 'error')
    } finally {
      if (e.vigilante) clearInterval(e.vigilante)
      // Restaurar eas.json (u otro estado del motor), matar huérfanos registrados y borrar la carpeta de trabajo, pase lo que pase.
      if (e.ctx && e.motor) await e.motor.limpiar(e.ctx).catch((err: Error) => this.anotarError(c, `No se pudo restaurar: ${err.message}`))
      const muertos = await matarArbol(undefined, e.procesos, c.id, 3000).catch(() => 0)
      if (muertos) terminal.linea(`Procesos de la compilación detenidos (daemons de Gradle, Metro…): ${muertos}.`)
      await this.borrarTrabajo(trabajo, terminal)
      await diario.quitar(c.id).catch(() => undefined)
      c.fin = Date.now()
      c.duracionMs = c.fin - (c.inicio ?? c.fin)
      delete c.descarga
      await terminal.cerrar().catch(() => undefined)
      this.activas.delete(c.id)
      this.recordarTerminal(c.id, terminal)
      await this.guardar(c)
      if (c.estado === 'exito') await this.aplicarRetencion().catch(() => undefined)
      // Las notas de la versión (git + modelo) no retrasan la cola; el aviso de «lista» sí las espera, para llevarlas.
      void this.avisarConNotas(c)
      if (!this.cerrando) void this.bombear()
    }
  }

  private anotarError(c: Compilacion, texto: string): void {
    c.estado = 'error'
    c.error = { resumen: texto, diagnosticos: c.error?.diagnosticos ?? [] }
  }

  /** Registra cada 3 s los procesos que cuelgan de la pty (por PID + inicio) en el diario, para poder matarlos aunque queden huérfanos. */
  private vigilar(e: Ejecucion, anotar: (c: Partial<EntradaDiario>) => Promise<void>): void {
    if (e.vigilante || process.platform === 'win32') return
    const pasada = async (): Promise<void> => {
      const raiz = e.terminal.pid
      if (!raiz) return
      const lista = await listarProcesos()
      let nuevos = false
      for (const p of descendientes(lista, raiz)) {
        if (e.procesos.some((x) => x.pid === p.pid && x.inicio === p.inicio)) continue
        e.procesos.push({ pid: p.pid, inicio: p.inicio, nombre: p.nombre })
        nuevos = true
      }
      if (e.procesos.length > 400) e.procesos.splice(0, e.procesos.length - 400)
      if (nuevos) await anotar({})
    }
    e.vigilante = setInterval(() => void pasada().catch(() => undefined), 3000)
    e.vigilante.unref()
  }

  private async borrarTrabajo(trabajo: string, terminal: TerminalCompilacion): Promise<void> {
    const a = await this.ajustes()
    if (!resolve(trabajo).startsWith(resolve(a.carpetaTrabajo) + sep)) return // nunca fuera de la carpeta de trabajo
    for (let i = 0; i < 3; i++) {
      try {
        await rm(trabajo, { recursive: true, force: true, maxRetries: 3 })
        if (!existsSync(trabajo)) {
          terminal.linea('Carpeta de trabajo borrada.')
          return
        }
      } catch {
        await new Promise((r) => setTimeout(r, 1000))
      }
    }
    terminal.linea(`No se pudo borrar ${trabajo}: se reintentará al arrancar Odesk.`, 'error')
  }

  /** Mueve el artefacto a `<artefactos>/<app>/<plataforma>/<nombre>` (rename si es el mismo disco; si no, copia y borra). */
  private async guardarArtefacto(c: Compilacion, pr: Preparado, crudo: string, a: AjustesCompilaciones): Promise<void> {
    const relativa = rutaArtefacto({ app: pr.app.nombre, plataforma: c.config.plataforma, entorno: c.config.entorno, formato: c.config.formato, ...(c.version ? { version: c.version } : {}), ...(c.config.variante ? { variante: c.config.variante } : {}), fecha: new Date() })
    const base = join(a.carpetaArtefactos, ...relativa.split('/'))
    let destino = base
    for (let i = 2; existsSync(destino); i++) destino = base.replace(/(\.[^./\\]+)$/, `-${i}$1`) // dos del mismo minuto: ninguna pisa a la otra
    await mkdir(dirname(destino), { recursive: true })
    try {
      await rename(crudo, destino)
    } catch {
      await copyFile(crudo, destino)
      await rm(crudo, { force: true })
    }
    const s = await stat(destino)
    c.artefacto = { ruta: destino, nombre: basename(destino), tamano: s.size }
  }

  private fase(c: Compilacion, nueva: Compilacion['fase']): void {
    const f = avanzarFase(c.fase, nueva, c.config.motor)
    if (f && f !== c.fase) {
      c.fase = f
      c.inicioFase = Date.now()
      if (!c.fases.includes(f)) c.fases = [...c.fases, f]
      this.emitirPronto(c)
    }
  }

  private alDatos(id: string, datos: string, fin: number): void {
    const e = this.activas.get(id)
    if (e) {
      // Fases por línea (con el resto de la línea anterior si llegó partida).
      const texto = e.resto + datos
      const lineas = texto.split('\n')
      e.resto = (lineas.pop() ?? '').slice(-2000)
      const tareas = e.c.tareas ?? 0
      for (const l of lineas) {
        this.fase(e.c, faseDeLinea(l, e.c.config.motor))
        if (esPasoCompilador(l, e.c.config.motor)) e.c.tareas = (e.c.tareas ?? 0) + 1
      }
      // Solo el % cambió: como mucho un aviso por segundo (también llega al celular por el relevo).
      if ((e.c.tareas ?? 0) !== tareas) this.emitirPronto(e.c, 1000)
      if (e.oyentes.size) {
        const limpio = sinAnsi(datos)
        for (const o of e.oyentes) o(limpio)
      }
    }
    const lote = this.lotes.get(id)
    if (lote) {
      lote.datos.push(datos)
      lote.fin = fin
    } else this.lotes.set(id, { datos: [datos], fin })
    this.temporizadorLotes ??= setTimeout(() => this.vaciarLotes(), 16)
  }

  private vaciarLotes(): void {
    this.temporizadorLotes = undefined
    for (const [id, l] of this.lotes) this.d.alDatos({ id, datos: l.datos.join(''), fin: l.fin })
    this.lotes.clear()
  }

  private recordarTerminal(id: string, t: TerminalCompilacion): void {
    this.terminadas.set(id, t)
    while (this.terminadas.size > EN_MEMORIA) this.terminadas.delete(this.terminadas.keys().next().value!)
  }

  // ───────────────────────────── Eventos ─────────────────────────────

  private publica(c: Compilacion): Compilacion {
    const e = this.activas.get(c.id)
    return { ...c, fases: [...c.fases], ...(e?.terminal.viva ? { ptyViva: true } : {}) }
  }

  private emitir(c: Compilacion): void {
    const t = this.avisosEstado.get(c.id)
    if (t) {
      clearTimeout(t)
      this.avisosEstado.delete(c.id)
    }
    this.d.alEvento({ tipo: 'compilacion', compilacion: this.publica(c) })
  }

  /** Igual que `emitir` pero agrupando cambios seguidos (fases, descarga, pasos del compilador): como mucho uno cada `ms`. */
  private emitirPronto(c: Compilacion, ms = 300): void {
    if (this.avisosEstado.has(c.id)) return
    const t = setTimeout(() => {
      this.avisosEstado.delete(c.id)
      this.d.alEvento({ tipo: 'compilacion', compilacion: this.publica(c) })
    }, ms)
    this.avisosEstado.set(c.id, t)
  }

  private async guardar(c: Compilacion): Promise<void> {
    await this.d.almacen.guardarCompilacion(c).catch(() => undefined)
    this.emitir(c)
  }

  private async avisarConNotas(c: Compilacion): Promise<void> {
    const notas =
      c.estado === 'exito' && !this.cerrando
        ? await this.notas(c.id).then(
            (x) => x.notas,
            () => undefined
          )
        : undefined
    this.avisarFin(c, notas)
  }

  private avisarFin(c: Compilacion, notas?: NotasVersion): void {
    if (!this.d.notificar || c.estado === 'cancelada' || this.cerrando) return
    const que = `${c.appNombre} · ${c.config.plataforma} · ${c.config.entorno}`
    if (c.estado === 'exito') this.d.notificar('Compilación lista', `${que}: ${c.artefacto?.nombre ?? ''}${notas ? `\n${notas.texto}` : ''}`)
    else this.d.notificar('La compilación falló', `${que}: ${c.error?.diagnosticos[0]?.titulo ?? (c.error?.resumen.split('\n').at(-1) ?? 'revisa el log')}`)
  }

  // ───────────────────────────── Cancelar, terminal y consultas ─────────────────────────────

  async cancelar(id: string): Promise<{ ok: boolean }> {
    const e = this.activas.get(id)
    if (!e) return { ok: false }
    if (e.c.estado === 'en-cola') {
      this.cola = this.cola.filter((x) => x !== id)
      this.activas.delete(id)
      await (await this.diarioDe()).quitar(id).catch(() => undefined)
      e.c.estado = 'cancelada'
      e.c.fin = Date.now()
      await this.guardar(e.c)
      return { ok: true }
    }
    e.abortar.abort()
    e.terminal.linea('Cancelando: deteniendo el árbol de procesos…', 'error')
    if (e.ctx && e.motor) await e.motor.cancelar(e.ctx).catch(() => undefined)
    await matarArbol(e.terminal.pid, e.procesos, id, 3000).catch(() => undefined)
    return { ok: true }
  }

  async estado(): Promise<Compilacion[]> {
    return [...this.activas.values()].map((e) => this.publica(e.c)).sort((a, b) => a.creada - b.creada)
  }

  async historial(proyectoId?: string, limite = 100): Promise<Compilacion[]> {
    const activas = new Map([...this.activas.values()].map((e) => [e.c.id, this.publica(e.c)]))
    return (await this.d.almacen.historial())
      .filter((c) => !proyectoId || c.config.proyectoId === proyectoId)
      .map((c) => activas.get(c.id) ?? c)
      .slice(0, Math.min(Math.max(1, limite), 500))
  }

  private async compilacion(id: string): Promise<Compilacion | undefined> {
    return this.activas.get(id)?.c ?? (await this.d.almacen.historial()).find((x) => x.id === id)
  }

  async log(id: string, lineas = 400): Promise<{ texto: string; ruta: string }> {
    const c = await this.compilacion(id)
    if (!c) throw new Error('No encuentro esa compilación.')
    const texto = sinAnsi(await finalDelArchivo(c.log, 2 * 1024 * 1024))
    return { texto: texto.split('\n').slice(-Math.min(Math.max(1, lineas), 5000)).join('\n'), ruta: c.log }
  }

  async adjuntar(id: string, cols: number, rows: number): Promise<{ texto: string; fin: number }> {
    const e = this.activas.get(id)
    if (e) {
      const l = this.lotes.get(id)
      if (l) {
        this.lotes.delete(id)
        this.d.alDatos({ id, datos: l.datos.join(''), fin: l.fin })
      }
      e.terminal.redimensionar(cols, rows)
      return e.terminal.historial()
    }
    const t = this.terminadas.get(id)
    if (t) return t.historial()
    const c = await this.compilacion(id)
    if (!c) return { texto: '', fin: 0 }
    const texto = await finalDelArchivo(c.log)
    return { texto, fin: texto.length }
  }

  escribir(id: string, datos: string): void {
    this.activas.get(id)?.terminal.escribir(datos)
  }

  redimensionar(id: string, cols: number, rows: number): void {
    this.activas.get(id)?.terminal.redimensionar(cols, rows)
  }

  // ───────────────────────────── Entornos y variables ─────────────────────────────

  async entornos(proyectoId: string, app: string): Promise<Entorno[]> {
    return entornosDe(await this.d.almacen.entornosPropios(proyectoId, app))
  }

  private async carpetaApp(proyectoId: string, app: string): Promise<string> {
    const p = await this.d.proyecto(proyectoId)
    const apps = await this.apps(p.ruta)
    if (!apps.some((a) => a.ruta === app) && !(await this.apps(p.ruta, true)).some((a) => a.ruta === app)) throw new Error('Esa app no está en el proyecto.')
    return carpetaDeApp(p.ruta, app)
  }

  async variables(proyectoId: string, app: string, entorno: string): Promise<{ variables: Variable[]; archivo: string; existe: boolean; enGitignore: boolean }> {
    if (!(await this.entornos(proyectoId, app)).some((e) => e.id === entorno)) throw new Error('Ese entorno no existe.')
    const dir = await this.carpetaApp(proyectoId, app)
    const archivo = join(dir, archivoEntorno(entorno))
    const existe = existsSync(archivo)
    const variables = existe ? parsearEnv(await readFile(archivo, 'utf8')) : []
    const enGitignore = (await ignoradoPorGit(dir, archivoEntorno(entorno))) || ignoradoPorGitTexto(archivoEntorno(entorno), await readFile(join(dir, '.gitignore'), 'utf8').catch(() => ''))
    return { variables, archivo, existe, enGitignore }
  }

  async guardarVariables(proyectoId: string, app: string, entorno: string, variables: Variable[]): Promise<{ ok: true }> {
    const motivo = motivoVariablesInvalidas(variables)
    if (motivo) throw new Error(motivo)
    if (!(await this.entornos(proyectoId, app)).some((e) => e.id === entorno)) throw new Error('Ese entorno no existe.')
    const dir = await this.carpetaApp(proyectoId, app)
    const archivo = join(dir, archivoEntorno(entorno))
    const anterior = existsSync(archivo) ? await readFile(archivo, 'utf8') : `# Variables del entorno "${entorno}" (Odesk Compilaciones y appbuild). Sobrescriben las del perfil base de eas.json.\n# {{LAN_IP}} se reemplaza al compilar por la IP de este PC en la red local.\n`
    await writeFile(archivo, serializarEnv(variables, anterior), { mode: 0o600 })
    this.versionCache.clear()
    return { ok: true }
  }

  guardarEntorno(proyectoId: string, app: string, e: Entorno): Promise<Entorno[]> {
    return this.d.almacen.guardarEntorno(proyectoId, app, e).then(() => this.entornos(proyectoId, app))
  }

  async eliminarEntorno(proyectoId: string, app: string, id: string): Promise<Entorno[]> {
    if ((await this.entornos(proyectoId, app)).find((e) => e.id === id)?.deSerie) throw new Error('Local y Producción vienen de serie y no se borran.')
    await this.d.almacen.eliminarEntorno(proyectoId, app, id)
    return this.entornos(proyectoId, app)
  }

  // ───────────────────────────── Historial y artefactos ─────────────────────────────

  async fijar(id: string, fijada: boolean): Promise<Compilacion> {
    const c = await this.compilacion(id)
    if (!c) throw new Error('No encuentro esa compilación.')
    const enMarcha = this.activas.get(id)?.c
    if (enMarcha) enMarcha.fijada = fijada // si no, al terminar se guardaba sin fijar
    const nueva: Compilacion = { ...c, fijada }
    if (!fijada) delete nueva.fijada
    await this.d.almacen.guardarCompilacion(nueva)
    this.emitir(nueva)
    return nueva
  }

  // ───────────────────────────── Notas de la versión ─────────────────────────────

  /**
   * Notas de la versión de una compilación que terminó bien: qué cambió desde la anterior de la misma app (`compilacionBase`), en un texto
   * corto para Play Console. Lo redacta el modelo a partir de los títulos de los commits; sin modelo, o si falla, van esos títulos en limpio.
   * Se guardan con la compilación: sin `regenerar` se devuelven las que ya tenga.
   */
  notas(id: string, regenerar = false): Promise<Compilacion> {
    const enCurso = this.notasEnCurso.get(id)
    if (enCurso) return enCurso
    const p = this.crearNotas(id, regenerar).finally(() => this.notasEnCurso.delete(id))
    this.notasEnCurso.set(id, p)
    return p
  }

  private async crearNotas(id: string, regenerar: boolean): Promise<Compilacion> {
    const historial = await this.d.almacen.historial()
    const c = this.activas.get(id)?.c ?? historial.find((x) => x.id === id)
    if (!c) throw new Error('No encuentro esa compilación.')
    if (c.estado !== 'exito') throw new Error('Las notas de la versión son de las compilaciones que terminaron bien.')
    if (c.notas && !regenerar) return c
    const commit = c.git?.commit
    if (!commit) throw new Error('Esta compilación no guardó su commit de git: no hay con qué comparar.')
    const base = compilacionBase(c, historial)
    const desde = base?.git?.commit
    if (!base || !desde) throw new Error('No hay una compilación anterior de esta app, en otro commit, con la que comparar.')
    const { ruta } = await this.d.proyecto(c.config.proyectoId)
    const titulos = await commitsEntre(carpetaDeApp(ruta, c.config.app), desde, commit)
    if (!titulos) throw new Error(`Git no puede comparar ${desde} con ${commit} (¿se reescribió el historial o ya no está el repositorio?).`)
    if (!titulos.length) throw new Error(`No hay commits nuevos en la app desde la compilación anterior (${base.version?.version ? `v${base.version.version} · ` : ''}${desde}).`)
    const commits = titulos.slice(0, MAX_COMMITS_NOTAS).map((t) => redactarSecretos(t).slice(0, 200))
    // Recompilar el mismo commit contra la misma anterior da las mismas notas: no se vuelve a gastar el modelo.
    const iguales = regenerar ? undefined : historial.find((x) => x.id !== id && x.notas?.origen === 'ia' && x.git?.commit === commit && x.notas.base.commit === desde)?.notas
    const r = iguales ? { texto: iguales.texto } : await redactarNotas(this.d.redactar, c, commits)
    if (!r.texto && regenerar && c.notas?.origen === 'ia') throw new Error(`No se pudieron redactar de nuevo (${r.error ?? 'sin modelo'}): se conservan las anteriores.`)
    const notas: NotasVersion = {
      texto: r.texto ?? notasDeCommits(commits),
      origen: r.texto ? 'ia' : 'commits',
      base: { commit: desde, ...(base.version?.version ? { version: base.version.version } : {}) },
      commits,
      total: titulos.length,
      creada: Date.now()
    }
    // Se relee: mientras el modelo redactaba pudieron fijarla, borrar su artefacto o quitarla del historial.
    const actual = (await this.d.almacen.historial()).find((x) => x.id === id)
    if (!actual) throw new Error('No encuentro esa compilación.')
    const nueva: Compilacion = { ...actual, notas }
    await this.d.almacen.guardarCompilacion(nueva)
    this.emitir(nueva)
    return nueva
  }

  /** Borra los artefactos (papelera o definitivo) dejando el registro en el historial con `borrado: true`. */
  async borrarArtefactos(ids: readonly string[], modo: 'papelera' | 'borrar', comprobar: (ruta: string) => Promise<string | undefined>): Promise<{ liberado: number; borrados: { categoria: 'artefactos'; ruta: string; bytes: number; descripcion: string }[]; errores: string[] }> {
    const historial = await this.d.almacen.historial()
    const salida = { liberado: 0, borrados: [] as { categoria: 'artefactos'; ruta: string; bytes: number; descripcion: string }[], errores: [] as string[] }
    for (const id of ids) {
      const c = historial.find((x) => x.id === id)
      if (!c?.artefacto || c.artefacto.borrado) continue
      if (this.activas.has(id)) continue
      const motivo = await comprobar(c.artefacto.ruta)
      if (motivo) {
        salida.errores.push(`${c.artefacto.nombre}: ${motivo}`)
        continue
      }
      try {
        if (existsSync(c.artefacto.ruta)) {
          if (modo === 'papelera' && this.d.papelera) await this.d.papelera(c.artefacto.ruta)
          else await rm(c.artefacto.ruta, { force: true })
        }
        salida.liberado += c.artefacto.tamano
        salida.borrados.push({ categoria: 'artefactos', ruta: c.artefacto.ruta, bytes: c.artefacto.tamano, descripcion: c.artefacto.nombre })
        await this.alBorrar?.({ categoria: 'artefactos', ruta: c.artefacto.ruta, bytes: c.artefacto.tamano, descripcion: c.artefacto.nombre, modo })
        const nueva = { ...c, artefacto: { ...c.artefacto, borrado: true } }
        await this.d.almacen.guardarCompilacion(nueva)
        this.emitir(nueva)
      } catch (err) {
        salida.errores.push(`${c.artefacto.nombre}: ${(err as Error).message}`)
      }
    }
    return salida
  }

  /** Registro de lo borrado (lo pone `modulo.ts` con el del almacenamiento). */
  alBorrar?: (e: { categoria: 'artefactos'; ruta: string; bytes: number; descripcion: string; modo: string }) => Promise<void>

  /** Comprobación de la lista blanca para artefactos (la pone `operaciones.ts` con la del módulo de almacenamiento). */
  comprobarBorrado: (ruta: string) => Promise<string | undefined> = async () => 'Sin comprobación de rutas configurada.'

  async aplicarRetencion(): Promise<number> {
    const a = await this.ajustes()
    const ids = aBorrarPorRetencion(await this.d.almacen.historial(), { porGrupo: a.retencionPorGrupo, totalBytes: a.retencionTotalGb * GB })
    if (!ids.length) return 0
    const r = await this.borrarArtefactos(ids, a.retencionModo, this.comprobarBorrado)
    return r.liberado
  }

  async quitarDelHistorial(ids: readonly string[]): Promise<{ ok: true }> {
    const quitables = ids.filter((id) => !this.activas.has(id))
    await this.d.almacen.quitarCompilaciones(quitables)
    for (const id of quitables) this.d.alEvento({ tipo: 'quitada', id })
    return { ok: true }
  }

  async rutaArtefacto(id: string): Promise<string> {
    const c = await this.compilacion(id)
    if (!c?.artefacto || c.artefacto.borrado || !existsSync(c.artefacto.ruta)) throw new Error('El artefacto de esa compilación ya no está en disco.')
    return c.artefacto.ruta
  }

  /** La app de un proyecto (la pedida, la recordada o la primera) con su carpeta: para el diagnóstico. */
  async appDe(proyectoId: string, app?: string): Promise<{ app: AppDetectada; carpeta: string } | undefined> {
    const p = await this.d.proyecto(proyectoId)
    const apps = await this.apps(p.ruta)
    const recordada = (await this.d.almacen.datosProyecto(proyectoId)).app
    const a = apps.find((x) => x.ruta === app) ?? apps.find((x) => x.ruta === recordada) ?? apps[0]
    return a ? { app: a, carpeta: carpetaDeApp(p.ruta, a.ruta) } : undefined
  }

  async compilacionPorId(id: string): Promise<Compilacion | undefined> {
    return this.compilacion(id)
  }

  // ───────────────────────────── Keystores ─────────────────────────────

  async keystores(): Promise<KeystorePublico[]> {
    return (await this.d.almacen.keystores()).map((k) => ({ id: k.id, nombre: k.nombre, ruta: k.ruta, alias: k.alias, existe: existsSync(k.ruta) }))
  }

  // ───────────────────────────── Arranque y cierre ─────────────────────────────

  /**
   * Al arrancar Odesk: recupera lo que dejó una compilación interrumpida por un cierre de golpe (restaura eas.json desde su respaldo
   * verificando el hash, mata sus procesos registrados, borra su carpeta de trabajo) y marca esas compilaciones como interrumpidas.
   */
  async arrancar(): Promise<{ restaurados: string[]; interrumpidas: number }> {
    const a = await this.ajustes()
    const diario = await this.diarioDe()
    const restaurados: string[] = []
    const ajenas = await this.deOtros() // en marcha en otro Odesk abierto: ni se tocan ni cuentan como interrumpidas
    const esAjena = (id: string): boolean => this.activas.has(id) || ajenas.some((x) => x.id === id)
    for (const en of await diario.todas()) {
      if (esAjena(en.id)) continue
      if (en.easJson) {
        try {
          await restaurar(en.easJson)
          restaurados.push(en.easJson.ruta)
        } catch {
          // Lo deja el respaldo en su sitio: el siguiente inicio de una compilación de esa app lo restaura.
        }
      }
      await matarArbol(undefined, en.procesos, en.id, 2000).catch(() => 0)
      if (resolve(en.carpetaTrabajo).startsWith(resolve(a.carpetaTrabajo) + sep)) await rm(en.carpetaTrabajo, { recursive: true, force: true }).catch(() => undefined)
      await diario.quitar(en.id)
    }
    // Restos de carpetas de trabajo sin diario (p. ej. de un cierre a mitad de borrado).
    for (const d of await readdir(a.carpetaTrabajo, { withFileTypes: true }).catch(() => [])) {
      if (d.isDirectory() && /^[0-9a-f-]{36}$/.test(d.name) && !esAjena(d.name)) await rm(join(a.carpetaTrabajo, d.name), { recursive: true, force: true }).catch(() => undefined)
    }
    let interrumpidas = 0
    for (const c of await this.d.almacen.historial()) {
      if (!esActiva(c.estado) || esAjena(c.id)) continue
      interrumpidas++
      await this.d.almacen.guardarCompilacion({ ...c, estado: 'error', fin: c.fin ?? Date.now(), error: { resumen: 'Odesk se cerró durante la compilación. eas.json se restauró y la carpeta de trabajo se limpió al volver a abrir.', diagnosticos: [] } })
    }
    // Respaldos de eas.json que quedaron de appbuild u Odesk en las apps conocidas (si no hay nadie compilando ahí).
    const conocidas = new Set((await this.d.almacen.historial()).map((c) => `${c.config.proyectoId}|${c.config.app}`))
    const proyectos = await this.d.proyectos().catch(() => [])
    for (const clave of conocidas) {
      const [proyectoId, app] = clave.split('|') as [string, string]
      const p = proyectos.find((x) => x.id === proyectoId)
      if (!p) continue
      const easJson = join(p.ruta, app, 'eas.json')
      if (!existsSync(rutaRespaldo(easJson)) || ajenas.some((x) => x.app === carpetaDeApp(p.ruta, app)) || (await carpetaEnUso(join(p.ruta, app)))) continue
      if (await restaurarRespaldoHuerfano(easJson).catch(() => false)) restaurados.push(easJson)
    }
    return { restaurados, interrumpidas }
  }

  /** Al cerrar Odesk: cancela lo que esté en marcha y espera a que se restaure eas.json y se limpie (máx. `maxMs`). */
  async cerrar(maxMs = 15_000): Promise<void> {
    this.cerrando = true
    const vivas = [...this.activas.values()]
    for (const e of vivas) {
      if (e.c.estado === 'en-cola') {
        this.activas.delete(e.c.id)
        await (await this.diarioDe()).quitar(e.c.id).catch(() => undefined)
        await this.d.almacen.guardarCompilacion({ ...e.c, estado: 'cancelada', fin: Date.now() }).catch(() => undefined)
      } else void this.cancelar(e.c.id)
    }
    await Promise.race([Promise.all(vivas.map((e) => e.trabajo).filter(Boolean)), new Promise((r) => setTimeout(r, maxMs))])
  }

  /** Ids de las compilaciones en marcha (no en cola), también las de otro Odesk abierto: su carpeta y sus cachés no se limpian. */
  async idsEnMarcha(): Promise<string[]> {
    const otras = (await this.deOtros()).filter((x) => x.app).map((x) => x.id)
    return [...[...this.activas.values()].filter((e) => e.c.estado !== 'en-cola').map((e) => e.c.id), ...otras]
  }
}

/** ¿Hay algún proceso con esa carpeta (o una de dentro) como directorio actual? Solo Linux; en el resto se asume que no. */
async function carpetaEnUso(dir: string): Promise<boolean> {
  if (process.platform !== 'linux') return false
  const objetivo = resolve(dir)
  for (const p of await readdir('/proc').catch(() => [] as string[])) {
    if (!/^\d+$/.test(p)) continue
    const cwd = await readlink(`/proc/${p}/cwd`).catch(() => '')
    if (cwd && (cwd === objetivo || cwd.startsWith(objetivo + sep))) return true
  }
  return false
}
