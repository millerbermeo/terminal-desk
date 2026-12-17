import { isAbsolute, resolve } from 'node:path'
import type { CambioCredencial, CredencialEfectiva, CredencialPrueba, TipoAmbitoCredenciales } from '@shared/credenciales'
import type { ResultadoHerramienta } from '@shared/core/herramientas'
import { esArchivoSensible } from '@shared/github'
import { HERRAMIENTAS_APP, confirmacionApp } from '@shared/app-herramientas'
import { HERRAMIENTAS_CREDENCIALES } from '@shared/credenciales-herramientas'
import { HERRAMIENTAS_MEMORIA } from '@shared/memoria-herramientas'
import type { TipoMemoria } from '@shared/core/memoria'
import type { MemoriaLargoPlazo } from './memory/largo-plazo'
import { HERRAMIENTAS_GIT } from '@shared/git-herramientas'
import { HERRAMIENTAS_GITHUB } from '@shared/github-herramientas'
import { HERRAMIENTAS_ODESK } from '@shared/herramientas-odesk'
import { HERRAMIENTAS_MOVIL } from '@shared/movil-herramientas'
import { HERRAMIENTAS_COMPILACIONES } from '@shared/compilaciones-herramientas'
import { HERRAMIENTAS_VIDEOS } from '@shared/videos-herramientas'
import { HERRAMIENTAS_NAVEGADOR } from '@shared/navegador-herramientas'
import { HERRAMIENTAS_CHROME } from '@shared/chrome-herramientas'
import { HERRAMIENTAS_TAREAS } from '@shared/tareas-herramientas'
import type { ServicioGitHub } from '../github/servicio'
import { ejecutarHerramientaTareas } from './tareas/herramientas'
import type { ServicioTareas } from './tareas/servicio'
import { ERROR_SECRETOS, Repositorio, type ProveedorCredenciales } from './git/repositorio'
import { SECRETO_GENERICO } from './guardrails/secretos'
import { validarEntrada, type Herramienta } from './tools/registro'

export interface ContextoOdesk {
  /** Proyecto de la conversación: valor por defecto de `proyecto_id`. */
  proyectoId?: string | undefined
  /** Quién llama (nombre del cliente MCP: «claude-code», «Claude Desktop»…), para la pregunta de confirmación. */
  cliente?: string | undefined
  /** Una conversación del Asistente en «Autónomo» o una terminal ✦ (marca verificada por main): no se pregunta salvo `SIEMPRE_CONFIRMAN`. */
  autonomo?: boolean | undefined
}

/**
 * Lo que se pregunta aunque la conversación esté en «Autónomo»: hablar en nombre de la persona con otra gente. (Gastar créditos de
 * EAS, borrar artefactos, ejecutar JS o pagar en Chrome y mandar texto a un servicio externo de voz van por su propio confirmador.)
 */
const SIEMPRE_CONFIRMAN = new Set(['chat_enviar'])

export type EjecutorOdesk = (nombre: string, entrada: unknown, ctx?: ContextoOdesk) => Promise<ResultadoHerramienta>

export interface ServiciosOdesk {
  tareas: ServicioTareas
  github: ServicioGitHub
  carpetaDe(proyectoId: string): Promise<string>
  credenciales?: ProveedorCredenciales
  /** Credenciales de prueba locales del proyecto (y su grupo). */
  credencialesPrueba?: (proyectoId: string) => Promise<CredencialEfectiva[]>
  /** Crear, actualizar y eliminar credenciales de prueba (herramientas `credenciales_guardar` / `credenciales_eliminar`). */
  credencialesGestion?: {
    guardar(proyectoId: string, cambio: CambioCredencial, ambito?: TipoAmbitoCredenciales): Promise<{ credencial: CredencialPrueba; ambito: TipoAmbitoCredenciales; creada: boolean }>
    eliminar(proyectoId: string, nombre: string, ambito?: TipoAmbitoCredenciales): Promise<{ ambito: TipoAmbitoCredenciales } | undefined>
  }
  /** Memoria de largo plazo (herramientas `memoria_*`). */
  memoria?: MemoriaLargoPlazo
  /** Navegador integrado (solo con la app abierta; en tests o sin ventanas no existe). */
  navegador?: () => ControlNavegador | undefined
  /** Dispositivos Android por USB (adb), herramientas `movil_*`. */
  movil?: () => ControlNavegador | undefined
  /** El Chrome real del usuario por la extensión de Odesk, herramientas `chrome_*`. */
  chrome?: () => ControlNavegador | undefined
  /** Compilaciones de apps móviles (herramientas `compilaciones_*`): solo con la app abierta. */
  compilaciones?: () => ControlNavegador | undefined
  /** Videos tutoriales (herramientas `video_*`): solo con la app abierta. */
  videos?: () => ControlNavegador | undefined
  /** La propia aplicación (proyectos, terminales, servicios, Asistente, ajustes, historial): solo con la app abierta. */
  app?: () => ControlAppOdesk | undefined
  /**
   * Pregunta a la persona en Odesk antes de lo que cierra, para, quita o restaura. Sin ella, eso se deniega. Con `clase`, la persona
   * puede «Permitir en esta sesión»: las siguientes de la misma clase y el mismo cliente pasan sin preguntar hasta cerrar Odesk.
   */
  confirmar?: (pregunta: string, cliente?: string, clase?: string) => Promise<boolean>
}

/** Lo que el ejecutor necesita del controlador de la app (`main/control-app.ts`). */
export interface ControlAppOdesk {
  ejecutar(nombre: string, entrada: Record<string, unknown>, ctx: ContextoOdesk): Promise<ResultadoHerramienta>
}

/** Lo que el núcleo necesita del navegador integrado (o de los móviles): ejecutar una herramienta `navegador_*`/`movil_*` ya validada. */
export interface ControlNavegador {
  /** `ctx`: quién llama (para las preguntas que se hacen en Odesk). */
  ejecutar(nombre: string, entrada: Record<string, unknown>, ctx?: ContextoOdesk): Promise<ResultadoHerramienta>
}

const MAX_SALIDA = 30_000
type Entrada = Record<string, unknown>
const aTexto = (v: unknown): string => {
  const t = typeof v === 'string' ? v : JSON.stringify(v)
  return t.length > MAX_SALIDA ? t.slice(0, MAX_SALIDA) + '\n[… recortado: acota la consulta]' : t
}
const lista = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : [])

const NOMBRES_ESTADO: Record<string, string> = { M: 'modificado', A: 'añadido', D: 'eliminado', R: 'renombrado', C: 'copiado', T: 'tipo cambiado', U: 'conflicto', '.': '' }

async function ejecutarGit(s: ServiciosOdesk, nombre: string, e: Entrada, proyectoId: string, ctx: ContextoOdesk): Promise<unknown> {
  const repo = new Repositorio(await s.carpetaDe(proyectoId), s.credenciales)
  switch (nombre) {
    case 'git_estado': {
      const x = await repo.estado()
      if (!x.repo) return { repo: false, mensaje: 'Esta carpeta no es un repositorio git.' }
      return {
        rama: x.rama ?? `(commit suelto ${x.desacoplado ?? ''})`,
        ...(x.upstream ? { sigue_a: x.upstream, por_enviar: x.adelante, por_traer: x.atras } : { sin_rama_remota: true }),
        sin_commits: x.sinCommits,
        ...(x.operacion ? { operacion_en_curso: x.operacion } : {}),
        preparados: x.archivos.filter((a) => !a.conflicto && a.indice !== '.').slice(0, 200).map((a) => ({ ruta: a.ruta, estado: NOMBRES_ESTADO[a.indice] })),
        sin_preparar: x.archivos.filter((a) => !a.conflicto && !a.sinSeguimiento && a.trabajo !== '.').slice(0, 200).map((a) => ({ ruta: a.ruta, estado: NOMBRES_ESTADO[a.trabajo] })),
        nuevos_sin_seguimiento: x.archivos.filter((a) => a.sinSeguimiento).slice(0, 200).map((a) => a.ruta),
        en_conflicto: x.archivos.filter((a) => a.conflicto).map((a) => a.ruta),
        remotos: x.remotos,
        ...(x.truncado ? { aviso: 'Hay muchos archivos: solo se listan los primeros.' } : {})
      }
    }
    case 'git_diff': {
      const preparado = e.preparado === true
      const d = e.ruta ? await repo.diff(String(e.ruta), preparado) : await repo.diffGlobal(preparado)
      if (d.binario) return 'Archivo binario: no hay diferencia que mostrar.'
      return d.texto.trim() ? d.texto : preparado ? 'No hay nada preparado.' : 'No hay cambios sin preparar (los archivos nuevos sin seguimiento se piden por su ruta).'
    }
    case 'git_historial': {
      const limite = Math.min(Math.max(Math.trunc(Number(e.limite) || 15), 1), 100)
      const { commits } = await repo.historial({ limite, ...(e.ruta ? { ruta: String(e.ruta) } : {}) })
      return commits.map((c) => ({ hash: c.corto, autor: c.autor, fecha: c.fecha.slice(0, 10), asunto: c.asunto, ...(c.refs.length ? { refs: c.refs.map((r) => r.nombre) } : {}) }))
    }
    case 'git_ramas':
      return (await repo.ramas()).map((r) => ({ nombre: r.nombre, ...(r.actual ? { actual: true } : {}), ...(r.remota ? { remota: true } : {}), ...(r.adelante ? { por_enviar: r.adelante } : {}), ...(r.atras ? { por_traer: r.atras } : {}), ultimo_commit: r.asunto }))
    case 'git_preparar': {
      const rutas = lista(e.rutas)
      if (e.todo === true) {
        const sensibles = (await repo.estado()).archivos.filter((a) => esArchivoSensible(a.ruta)).map((a) => a.ruta)
        if (sensibles.length) throw new Error(`No preparo todo: hay archivos que parecen secretos (${sensibles.join(', ')}). Pasa las rutas de lo que sí toca; esos archivos prepáralos tú si de verdad deben ir al repositorio.`)
        await repo.preparar()
        return 'Todo preparado.'
      }
      if (rutas.length === 0) throw new Error('Indica las rutas a preparar, o todo: true.')
      const sensibles = rutas.filter(esArchivoSensible)
      if (sensibles.length) throw new Error(`Parecen archivos con secretos (${sensibles.join(', ')}): no los preparo. Si de verdad deben ir al repositorio, prepáralos tú desde Versiones.`)
      await repo.preparar(rutas)
      return `Preparados: ${rutas.join(', ')}`
    }
    case 'git_commit': {
      const antes = await repo.estado()
      const sensibles = antes.archivos.filter((a) => !a.conflicto && a.indice !== '.' && esArchivoSensible(a.ruta)).map((a) => a.ruta)
      if (sensibles.length) throw new Error(`Hay archivos que parecen secretos entre los preparados (${sensibles.join(', ')}). Quítalos del commit (Versiones → Cambios) antes de confirmar.`)
      // La IA nunca pasa `permitirSecretos` por su cuenta: si se detectan credenciales, se pregunta a la persona en Odesk
      // (la IA no puede responder esa pregunta) y solo con su confirmación se repite el commit permitiéndolas.
      const mensaje = String(e.mensaje ?? '')
      const r = await repo.commit(mensaje).catch(async (err: Error) => {
        if (!err.message.startsWith(ERROR_SECRETOS)) throw err
        // «Permitir en esta sesión» solo si TODO lo detectado está en archivos de pruebas (contraseñas de ejemplo en specs, fixtures):
        // una credencial en código normal se pregunta siempre.
        const hallazgos = await repo.secretosPreparados().catch(() => [])
        const soloPruebas = hallazgos.length > 0 && hallazgos.every((h) => !!h.archivo && esArchivoDePruebas(h.archivo))
        // En «Autónomo» nadie va a contestar un diálogo (la persona suele estar fuera o en el celular): nunca se pregunta, se decide
        // aquí. Pasa lo que es de ejemplo casi seguro (pruebas, o el patrón genérico «clave = "valor"» en documentación); el resto se
        // rechaza al momento con instrucciones, y el agente sigue trabajando en vez de quedarse esperando.
        if (ctx.autonomo) {
          if (!hallazgos.length || !hallazgos.every((h) => !!h.archivo && (esArchivoDePruebas(h.archivo) || (h.tipo === SECRETO_GENERICO && esArchivoDeDocumentacion(h.archivo))))) {
            throw new Error(`${err.message}\nEn «Autónomo» no se pregunta a la persona: el commit no se hizo. Si es una credencial real, sácala del código (variable de entorno, archivo ignorado por git); si es un valor de ejemplo, usa un marcador evidente (<tu-contraseña>, changeme). Si es un falso positivo (una etiqueta, un nombre de campo), saca ese archivo del commit (git restore --staged <ruta>), confirma el resto y díselo a la persona al terminar. No esquives la detección de otra forma.`)
          }
          return repo.commit(mensaje, false, true)
        }
        const ok = s.confirmar
          ? await s.confirmar(`${err.message}\n\nEl agente quiere hacer commit igual. ¿Confirmas? Solo acepta si no es un secreto real.`, ctx.cliente, soloPruebas ? 'git_commit:secretos-en-pruebas' : undefined).catch(() => false)
          : false
        if (!ok) throw new Error(`${err.message}\nLa persona no confirmó el commit. No lo intentes de otra forma: quita la credencial del código (variable de entorno, archivo ignorado por git).`)
        return repo.commit(mensaje, false, true)
      })
      return { hash: r.hash, archivos: antes.archivos.filter((a) => !a.conflicto && a.indice !== '.').length, rama: r.estado.rama }
    }
    case 'git_crear_rama': {
      const x = await repo.crearRama(String(e.nombre ?? ''), undefined, e.cambiar !== false)
      return { rama_actual: x.rama }
    }
    case 'git_cambiar_rama':
      return { rama_actual: (await repo.cambiarRama(String(e.nombre ?? ''))).rama }
    case 'git_traer': {
      const r = await repo.traer(false)
      return { mensaje: r.mensaje.split('\n').slice(-3).join(' ').trim() || 'Al día.', conflictos: r.conflictos, por_traer: r.estado.atras }
    }
    case 'git_enviar': {
      const r = await repo.enviar()
      return { mensaje: r.mensaje.split('\n').filter(Boolean).slice(-2).join(' ').trim() || 'Enviado.', rama: r.estado.rama, por_enviar: r.estado.adelante }
    }
  }
  throw new Error(`Herramienta de git desconocida: ${nombre}`)
}

async function ejecutarGitHub(s: ServiciosOdesk, nombre: string, e: Entrada, proyectoId: string): Promise<unknown> {
  const g = s.github
  switch (nombre) {
    case 'github_estado':
      return g.estado(proyectoId)
    case 'github_listar_prs':
      return (await g.prs(proyectoId, e.estado as 'open' | 'closed' | 'all' | undefined)).map(({ cuerpo: _c, ...p }) => p)
    case 'github_listar_issues':
      return g.issues(proyectoId, e.estado as 'open' | 'closed' | 'all' | undefined)
    case 'github_estado_ci':
      return g.ci(proyectoId, e.ref)
    case 'github_crear_pr': {
      const { cuerpo: _c, ...pr } = await g.crearPr({ proyectoId, titulo: e.titulo, cuerpo: e.cuerpo, base: e.base, borrador: e.borrador })
      return pr
    }
    case 'github_crear_issue':
      return g.crearIssue({ proyectoId, titulo: e.titulo, cuerpo: e.cuerpo, etiquetas: e.etiquetas })
    case 'github_comentar':
      return g.comentar(proyectoId, e.numero, e.texto)
    case 'github_crear_repo': {
      const x = await g.crearRepo({ proyectoId, nombre: e.nombre, descripcion: e.descripcion, privado: e.privado, organizacion: e.organizacion })
      return { repo: x.repo?.completo, url: x.repo?.url, privado: x.repo?.privado }
    }
  }
  throw new Error(`Herramienta de GitHub desconocida: ${nombre}`)
}

/**
 * Un único punto de entrada para todas las herramientas de la aplicación (tareas, git, GitHub y navegador): lo usan el registro del núcleo (modo
 * API) y el servidor MCP (suscripción y terminales ✦). Valida la entrada y nunca lanza: los fallos vuelven como resultado con `error`.
 */
async function ejecutarCredenciales(s: ServiciosOdesk, nombre: string, entrada: unknown, ctx: ContextoOdesk): Promise<ResultadoHerramienta> {
  const def = HERRAMIENTAS_CREDENCIALES.find((h) => h.nombre === nombre)!
  const motivo = validarEntrada(def.esquema, entrada ?? {})
  if (motivo) return { texto: `Entrada inválida para ${nombre}: ${motivo}`, error: true }
  const e = (entrada ?? {}) as Entrada
  const proyectoId = (typeof e.proyecto_id === 'string' && e.proyecto_id ? e.proyecto_id : ctx.proyectoId) ?? ''
  if (!proyectoId) return { texto: 'Indica proyecto_id (usa listar_proyectos): esta conversación no está ligada a un proyecto.', error: true }
  const ambito = e.ambito === 'grupo' || e.ambito === 'proyecto' ? e.ambito : undefined
  if (nombre === 'credenciales_guardar' || nombre === 'credenciales_eliminar') {
    if (!s.credencialesGestion) return { texto: 'Las credenciales de prueba no se pueden modificar desde aquí.', error: true }
    try {
      if (nombre === 'credenciales_eliminar') {
        const r = await s.credencialesGestion.eliminar(proyectoId, String(e.nombre), ambito)
        return r ? { texto: `Credencial «${String(e.nombre)}» eliminada (${r.ambito}).` } : { texto: `No hay una credencial llamada «${String(e.nombre)}».`, error: true }
      }
      const cambio: CambioCredencial = {
        nombre: String(e.nombre),
        ...(Array.isArray(e.campos) ? { campos: e.campos as NonNullable<CambioCredencial['campos']> } : {}),
        ...(Array.isArray(e.quitar_campos) ? { quitarCampos: lista(e.quitar_campos) } : {}),
        ...(typeof e.notas === 'string' ? { notas: e.notas } : {}),
        ...(typeof e.nombre_nuevo === 'string' ? { nombreNuevo: e.nombre_nuevo } : {})
      }
      const r = await s.credencialesGestion.guardar(proyectoId, cambio, ambito)
      // Sin valores: la respuesta queda en la conversación.
      return { texto: aTexto({ [r.creada ? 'creada' : 'actualizada']: r.credencial.nombre, ambito: r.ambito, campos: r.credencial.campos.map((f) => (f.secreto ? `${f.clave} (secreto)` : f.clave)) }) }
    } catch (err) {
      return { texto: (err as Error).message.replace(/^Credenciales: /, ''), error: true }
    }
  }
  const todas = await (s.credencialesPrueba ?? (async () => []))(proyectoId)
  if (nombre === 'credenciales_listar') {
    if (!todas.length) return { texto: 'No hay credenciales de prueba guardadas en este equipo para este proyecto.' }
    return { texto: aTexto(todas.map((c) => ({ nombre: c.nombre, ambito: c.origen, ...(c.notas ? { notas: c.notas } : {}), campos: c.campos.map((f) => f.clave) }))) }
  }
  const buscado = String(e.nombre).trim().toLowerCase()
  const c = todas.find((x) => x.nombre.toLowerCase() === buscado)
  if (!c) return { texto: `No hay una credencial llamada «${String(e.nombre)}». Disponibles: ${todas.map((x) => x.nombre).join(', ') || '(ninguna)'}.`, error: true }
  return { texto: aTexto({ nombre: c.nombre, ...(c.notas ? { notas: c.notas } : {}), campos: Object.fromEntries(c.campos.map((f) => [f.clave, f.valor])) }) }
}

async function ejecutarMemoria(s: ServiciosOdesk, nombre: string, entrada: unknown, ctx: ContextoOdesk): Promise<ResultadoHerramienta> {
  const def = HERRAMIENTAS_MEMORIA.find((h) => h.nombre === nombre)!
  const motivo = validarEntrada(def.esquema, entrada ?? {})
  if (motivo) return { texto: `Entrada inválida para ${nombre}: ${motivo}`, error: true }
  if (!s.memoria) return { texto: 'La memoria no está disponible.', error: true }
  const e = (entrada ?? {}) as Entrada
  const proyectoId = (typeof e.proyecto_id === 'string' && e.proyecto_id ? e.proyecto_id : ctx.proyectoId) || undefined
  try {
    if (nombre === 'memoria_buscar') {
      const r = await s.memoria.buscar(String(e.consulta), proyectoId, 6, e.tipo as TipoMemoria | undefined)
      return { texto: r.length ? aTexto(r.map(({ entrada: m }) => `[${m.tipo}] ${m.titulo}\n${m.contenido}`).join('\n\n')) : 'Sin resultados en la memoria.' }
    }
    const global = e.ambito === 'global' || !proyectoId
    await s.memoria.guardar({ tipo: e.tipo as TipoMemoria, titulo: String(e.titulo), contenido: String(e.contenido), etiquetas: lista(e.etiquetas) }, global ? undefined : proyectoId)
    return { texto: `Guardado en la memoria ${global ? 'global' : 'del proyecto'}.` }
  } catch (err) {
    return { texto: (err as Error).message, error: true }
  }
}

/** Los modelos a veces mandan los números como texto («2»): se aceptan antes de validar. */
function conNumeros(entrada: unknown, esquema: (typeof HERRAMIENTAS_ODESK)[number]['esquema']): unknown {
  if (!entrada || typeof entrada !== 'object' || Array.isArray(entrada)) return entrada
  const e = { ...(entrada as Entrada) }
  for (const [k, def] of Object.entries(esquema.properties ?? {})) {
    if (def.type === 'number' && typeof e[k] === 'string' && (e[k] as string).trim() !== '' && Number.isFinite(Number(e[k]))) e[k] = Number(e[k])
    if (def.type === 'boolean' && (e[k] === 'true' || e[k] === 'false')) e[k] = e[k] === 'true'
  }
  return e
}

/** Herramientas que ejecuta un servicio de la app abierta (navegador integrado, móviles): se validan aquí y se delegan. */
async function ejecutarControlado(
  defs: readonly (typeof HERRAMIENTAS_ODESK)[number][],
  control: ControlNavegador | undefined,
  sinControl: string,
  nombre: string,
  entrada: unknown,
  preparar?: (e: Entrada) => Promise<Entrada>,
  ctx?: ContextoOdesk
): Promise<ResultadoHerramienta> {
  const def = defs.find((h) => h.nombre === nombre)!
  const e = conNumeros(entrada ?? {}, def.esquema)
  const motivo = validarEntrada(def.esquema, e)
  if (motivo) return { texto: `Entrada inválida para ${nombre}: ${motivo}`, error: true }
  if (!control) return { texto: sinControl, error: true }
  try {
    return await control.ejecutar(nombre, preparar ? await preparar(e as Entrada) : (e as Entrada), ctx)
  } catch (err) {
    return { texto: (err as Error).message, error: true }
  }
}

/** Un APK con ruta relativa se busca en la carpeta del proyecto (el servicio de móviles solo recibe rutas absolutas). */
const conRutaApk = (s: ServiciosOdesk, ctx: ContextoOdesk) => async (e: Entrada): Promise<Entrada> => {
  if (typeof e.apk !== 'string' || isAbsolute(e.apk)) return e
  const proyectoId = (typeof e.proyecto_id === 'string' && e.proyecto_id ? e.proyecto_id : ctx.proyectoId) ?? ''
  if (!proyectoId) throw new Error('La ruta del APK es relativa y esta conversación no está ligada a un proyecto: pasa la ruta completa o proyecto_id.')
  return { ...e, apk: resolve(await s.carpetaDe(proyectoId), e.apk) }
}

/** Herramientas de la propia app: validar, pedir confirmación en Odesk si toca, y delegar en el controlador. */
async function ejecutarApp(s: ServiciosOdesk, nombre: string, entrada: unknown, ctx: ContextoOdesk): Promise<ResultadoHerramienta> {
  // Enviar un mensaje a otra persona se confirma siempre (cada mensaje es distinto); lo demás admite «Permitir en esta sesión».
  const clase = nombre === 'chat_enviar' ? undefined : nombre
  return ejecutarHerramientaApp(s.app?.(), nombre, entrada, ctx, (pregunta) =>
    ctx.autonomo && !SIEMPRE_CONFIRMAN.has(nombre) ? Promise.resolve(true) : s.confirmar ? s.confirmar(pregunta, ctx.cliente, clase) : Promise.resolve(false)
  )
}

/** Archivo de pruebas (specs, tests, fixtures, mocks): ahí una «contraseña» suele ser un valor de ejemplo. */
export function esArchivoDePruebas(ruta: string): boolean {
  const r = ruta.replace(/\\/g, '/')
  return /(^|\/)(__tests__|__mocks__|tests?|specs?|e2e|fixtures?|mocks?)\//i.test(r) || /\.(spec|test|e2e-spec)\.[cm]?[jt]sx?$/i.test(r)
}

/** Documentación y plantillas: sus «password: "…"» suelen ser ejemplos de una petición o de configuración. */
export function esArchivoDeDocumentacion(ruta: string): boolean {
  const r = ruta.replace(/\\/g, '/')
  return /\.(md|mdx|markdown|rst|adoc|txt)$/i.test(r) || /(^|\/)(docs?|examples?|ejemplos?)\//i.test(r) || /\.(example|sample|template)(\.[^/]*)?$/i.test(r)
}

/**
 * Valida, confirma (si es de las que cierran, paran, quitan…) y ejecuta una herramienta de la app. `confirmar` decide cómo se
 * pregunta: un diálogo de Odesk para los asistentes, o la contraseña del equipo desde el celular (control remoto).
 */
export async function ejecutarHerramientaApp(
  control: { ejecutar(nombre: string, e: Entrada, ctx: ContextoOdesk): Promise<ResultadoHerramienta> } | undefined,
  nombre: string,
  entrada: unknown,
  ctx: ContextoOdesk,
  confirmar: (pregunta: string) => Promise<boolean>
): Promise<ResultadoHerramienta> {
  const def = HERRAMIENTAS_APP.find((h) => h.nombre === nombre)
  if (!def) return { texto: `No existe la herramienta ${nombre}.`, error: true }
  const e = conNumeros(entrada ?? {}, def.esquema)
  const motivo = validarEntrada(def.esquema, e)
  if (motivo) return { texto: `Entrada inválida para ${nombre}: ${motivo}`, error: true }
  if (!control) return { texto: 'Esto solo se puede hacer con Odesk Code abierto.', error: true }
  const pregunta = confirmacionApp(nombre, e as Entrada)
  if (pregunta) {
    const ok = await confirmar(pregunta).catch(() => false)
    if (!ok) return { texto: 'La persona no lo permitió en Odesk (o no había nadie para confirmarlo). No lo reintentes sin que te lo pida.', error: true }
  }
  return control.ejecutar(nombre, e as Entrada, ctx)
}

export function crearEjecutorOdesk(s: ServiciosOdesk): EjecutorOdesk {
  return async (nombre, entrada, ctx = {}) => {
    if (HERRAMIENTAS_NAVEGADOR.some((h) => h.nombre === nombre))
      return ejecutarControlado(HERRAMIENTAS_NAVEGADOR, s.navegador?.(), 'El navegador integrado solo está disponible con Odesk Code abierto.', nombre, entrada)
    if (HERRAMIENTAS_MOVIL.some((h) => h.nombre === nombre))
      return ejecutarControlado(HERRAMIENTAS_MOVIL, s.movil?.(), 'Los dispositivos móviles solo están disponibles con Odesk Code abierto.', nombre, entrada, conRutaApk(s, ctx))
    if (HERRAMIENTAS_COMPILACIONES.some((h) => h.nombre === nombre))
      return ejecutarControlado(HERRAMIENTAS_COMPILACIONES, s.compilaciones?.(), 'Las compilaciones solo están disponibles con Odesk Code abierto.', nombre, entrada, undefined, ctx)
    if (HERRAMIENTAS_VIDEOS.some((h) => h.nombre === nombre))
      return ejecutarControlado(HERRAMIENTAS_VIDEOS, s.videos?.(), 'Los videos solo están disponibles con Odesk Code abierto.', nombre, entrada, undefined, ctx)
    if (HERRAMIENTAS_CHROME.some((h) => h.nombre === nombre))
      return ejecutarControlado(HERRAMIENTAS_CHROME, s.chrome?.(), 'El control de Chrome solo está disponible con Odesk Code abierto.', nombre, entrada, undefined, ctx)
    if (HERRAMIENTAS_APP.some((h) => h.nombre === nombre)) return ejecutarApp(s, nombre, entrada, ctx)
    if (HERRAMIENTAS_TAREAS.some((h) => h.nombre === nombre)) return ejecutarHerramientaTareas(s.tareas, nombre, entrada, ctx)
    if (HERRAMIENTAS_CREDENCIALES.some((h) => h.nombre === nombre)) return ejecutarCredenciales(s, nombre, entrada, ctx)
    if (HERRAMIENTAS_MEMORIA.some((h) => h.nombre === nombre)) return ejecutarMemoria(s, nombre, entrada, ctx)
    const def = [...HERRAMIENTAS_GIT, ...HERRAMIENTAS_GITHUB].find((h) => h.nombre === nombre)
    if (!def) return { texto: `Herramienta desconocida: ${nombre}`, error: true }
    const motivo = validarEntrada(def.esquema, entrada ?? {})
    if (motivo) return { texto: `Entrada inválida para ${nombre}: ${motivo}`, error: true }
    const e = (entrada ?? {}) as Entrada
    const proyectoId = (typeof e.proyecto_id === 'string' && e.proyecto_id ? e.proyecto_id : ctx.proyectoId) ?? ''
    if (!proyectoId) return { texto: 'Indica proyecto_id (usa listar_proyectos): esta conversación no está ligada a un proyecto.', error: true }
    try {
      const r = nombre.startsWith('github_') ? await ejecutarGitHub(s, nombre, e, proyectoId) : await ejecutarGit(s, nombre, e, proyectoId, ctx)
      return { texto: aTexto(r) }
    } catch (err) {
      return { texto: (err as Error).message, error: true }
    }
  }
}

/** Las herramientas de la aplicación para el registro del núcleo (modo API); el riesgo de cada una decide si pide confirmación. */
export function herramientasOdesk(ejecutor: EjecutorOdesk): Herramienta[] {
  // La memoria ya está en el registro del núcleo (`herramientasMemoria`): aquí no se repite.
  return HERRAMIENTAS_ODESK.filter((def) => !HERRAMIENTAS_MEMORIA.includes(def)).map((def) => ({
    nombre: def.nombre,
    descripcion: def.descripcion,
    esquema: def.esquema,
    riesgo: def.riesgo,
    ejecutar: (entrada, ctx) => ejecutor(def.nombre, entrada, { proyectoId: ctx.proyectoId })
  }))
}
