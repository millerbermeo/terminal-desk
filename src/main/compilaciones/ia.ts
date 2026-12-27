import {
  duracionTexto,
  enmascarar,
  esActiva,
  esClaveSecreta,
  MASCARA,
  MEMORIA_JVM,
  NOMBRE_FASE,
  NOMBRE_MOTOR,
  porcentaje,
  progreso,
  restanteMs,
  tamanoTexto,
  type AjustesCompilaciones,
  type Compilacion,
  type ConfigCompilacion,
  type Formato,
  type IdCategoria,
  type IdMotor,
  type OpcionesProyecto,
  type Plataforma,
  type Variable
} from '@shared/compilaciones'
import type { ResultadoHerramienta } from '@shared/core/herramientas'
import { CATEGORIAS_LIMPIEZA, PESTANAS_COMPILACIONES } from '@shared/compilaciones-herramientas'
import type { AccionIa } from '@shared/control-app'
import type { ContextoOdesk } from '../core/herramientas-odesk'
import type { ModuloCompilaciones } from './modulo'

type E = Record<string, unknown>

const MAX = 30_000
const json = (v: unknown): ResultadoHerramienta => {
  const t = JSON.stringify(v, null, 1)
  return { texto: t.length > MAX ? t.slice(0, MAX) + '\n[… recortado]' : t }
}
const error = (texto: string): ResultadoHerramienta => ({ texto, error: true })
const s = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)

/** Vista compacta de una compilación para el modelo (sin rutas de log largas ni datos internos). */
export function resumenParaIa(c: Compilacion, ahora = Date.now()): Record<string, unknown> {
  return {
    id: c.id,
    app: c.appNombre,
    proyecto: c.proyectoNombre,
    plataforma: c.config.plataforma,
    motor: c.config.motor,
    entorno: c.config.entorno,
    formato: c.config.formato,
    ...(c.config.variante ? { variante: c.config.variante } : {}),
    estado: c.estado,
    ...(c.fase ? { fase: c.fase } : {}),
    ...(esActiva(c.estado) ? { progreso: porcentaje(progreso(c, ahora)) + ' %' } : {}),
    ...(esActiva(c.estado) && c.fase ? { fase_nombre: NOMBRE_FASE[c.fase] } : {}),
    ...(restanteMs(c, ahora) ? { restante_estimado: '~' + duracionTexto(restanteMs(c, ahora)!) } : {}),
    ...(esActiva(c.estado) && c.tareas ? { pasos_compilador: c.tareasEstimadas ? `${c.tareas} de ~${c.tareasEstimadas}` : c.tareas } : {}),
    ...(c.motivoCola ? { motivo_cola: c.motivoCola } : {}),
    ...(c.version?.version ? { version: c.version.version, ...(c.version.versionCode !== undefined ? { version_code: c.version.versionCode } : {}) } : {}),
    ...(c.git ? { rama: c.git.rama, commit: c.git.commit, cambios_sin_commit: c.git.sucio } : {}),
    ...(c.notas ? { notas_version: c.notas.texto, notas_desde: c.notas.base.version ? `v${c.notas.base.version}` : c.notas.base.commit } : {}),
    ...(c.duracionMs ? { duracion_s: Math.round(c.duracionMs / 1000) } : {}),
    ...(c.artefacto ? { artefacto: c.artefacto.borrado ? '(borrado)' : c.artefacto.ruta, tamano: tamanoTexto(c.artefacto.tamano) } : {}),
    ...(c.error ? { error: c.error.resumen.slice(-1500), diagnostico: c.error.diagnosticos.map((d) => ({ causa: d.titulo, explicacion: d.causa, solucion: d.solucion, ...(d.comando ? { comando_para_la_persona: d.comando } : {}) })) } : {}),
    ...(c.urlNube ? { eas: c.urlNube } : {}),
    creada: new Date(c.creada).toISOString()
  }
}

/**
 * Herramientas `compilaciones_*` del MCP `odesk` sobre el mismo módulo que la pantalla. Lo que gasta créditos (EAS nube) o borra se
 * pregunta en Odesk con los datos reales (qué y cuánto ocupa) antes de hacerlo; sin respuesta se deniega.
 */
export class ControlCompilacionesIA {
  constructor(
    private readonly m: ModuloCompilaciones,
    private readonly confirmar: (pregunta: string, cliente?: string) => Promise<boolean>,
    /** Pide a la interfaz que abra la pantalla Compilaciones (canal `ia:accion`). Sin ella, `compilaciones_abrir` no está disponible. */
    private readonly interfaz?: (a: AccionIa) => void
  ) {}

  private proyecto(e: E, ctx: ContextoOdesk): string {
    const p = s(e.proyecto_id) ?? ctx.proyectoId
    if (!p) throw new Error('Indica proyecto_id (odesk_proyectos): esta conversación no está ligada a un proyecto.')
    return p
  }

  /**
   * En «Autónomo» solo se pregunta lo muy importante (`importante`: gasta créditos, borra sin vuelta, borra datos de un teléfono):
   * lo demás (papelera, quitar un entorno, rutas de programas) pasa solo, porque nadie va a contestar el diálogo.
   */
  private async pedirPermiso(pregunta: string, ctx: ContextoOdesk, importante = false): Promise<boolean> {
    if (ctx.autonomo && !importante) return true
    return this.confirmar(pregunta, ctx.cliente).catch(() => false)
  }

  private async compilacion(id: string | undefined): Promise<Compilacion> {
    if (!id) throw new Error('Falta id.')
    const c = (await this.m.operar('historial', { limite: 500 })).find((x) => x.id === id)
    if (!c) throw new Error('No encuentro esa compilación (compilaciones_historial).')
    return c
  }

  /** App elegida y su carpeta relativa (la pedida, la recordada o la única). */
  private async app(e: E, ctx: ContextoOdesk): Promise<{ proyectoId: string; o: OpcionesProyecto; app: string }> {
    const proyectoId = this.proyecto(e, ctx)
    const o = await this.m.operar('opciones', { proyectoId, ...(typeof e.app === 'string' ? { app: e.app } : {}) })
    if (!o.app) throw new Error('No encontré ninguna app móvil en ese proyecto (busqué eas.json, app.json/app.config.* de Expo y package.json con react-native hasta 3 niveles).')
    return { proyectoId, o, app: o.app.ruta }
  }

  /** Configuración de compilación a partir de los parámetros de la herramienta (los mismos en iniciar, resumen y revisar). */
  private configDe(e: E, proyectoId: string, o: OpcionesProyecto): ConfigCompilacion | string {
    const plataforma = (e.plataforma === 'ios' ? 'ios' : 'android') as Plataforma
    const preferidos: IdMotor[] = plataforma === 'android' ? ['eas-local', 'gradle', 'eas-nube'] : ['eas-local', 'xcode', 'eas-nube']
    const motor = (s(e.motor) as IdMotor | undefined) ?? preferidos.find((m) => m !== 'eas-nube' && o.motores.some((x) => x.plataforma === plataforma && x.motor === m && x.disponible)) ?? preferidos.find((m) => o.motores.some((x) => x.plataforma === plataforma && x.motor === m && x.disponible))
    if (!motor) return `No hay ningún motor disponible para ${plataforma} aquí.`
    return {
      proyectoId,
      app: o.app!.ruta,
      plataforma,
      motor,
      entorno: s(e.entorno) ?? 'local',
      formato: (s(e.formato) as Formato | undefined) ?? (plataforma === 'android' ? 'apk' : 'ios-simulador'),
      ...(s(e.perfil_base) ? { perfilBase: s(e.perfil_base)! } : {}),
      ...(e.variante === 'debug' || e.variante === 'release' ? { variante: e.variante } : {}),
      ...(typeof e.auto_incremento === 'boolean' ? { autoIncremento: e.auto_incremento } : {}),
      ...(s(e.keystore_id) ? { keystoreId: s(e.keystore_id)! } : {}),
      ...(o.ipElegida ? { ip: o.ipElegida } : {})
    }
  }

  async ejecutar(nombre: string, e: E, ctx: ContextoOdesk = {}): Promise<ResultadoHerramienta> {
    try {
      return await this.hacer(nombre, e, ctx)
    } catch (err) {
      return error((err as Error).message)
    }
  }

  private async hacer(nombre: string, e: E, ctx: ContextoOdesk): Promise<ResultadoHerramienta> {
    const op = this.m.operar
    switch (nombre) {
      case 'compilaciones_opciones': {
        const o = await op('opciones', { proyectoId: this.proyecto(e, ctx), ...(typeof e.app === 'string' ? { app: e.app } : {}) })
        return json({
          sistema: o.so,
          apps: o.apps.map((a) => ({ ruta: a.ruta, nombre: a.nombre, tipo: a.tipo, gestor: a.gestor, eas_json: a.tieneEasJson, perfiles: a.perfiles })),
          app_elegida: o.app?.ruta,
          motores: o.motores.map((m) => ({ plataforma: m.plataforma, motor: m.motor, disponible: m.disponible, ...(m.motivo ? { motivo: m.motivo } : {}), ...(m.alternativa ? { alternativa: m.alternativa } : {}) })),
          entornos: o.entornos.map((x) => ({ id: x.id, nombre: x.nombre, ...(x.perfilBase ? { perfil_base: x.perfilBase } : {}) })),
          formatos: { android: ['apk', 'aab'], ios: ['ios-simulador', 'ios-interna', 'ios-tienda'] },
          keystores: o.keystores.map((k) => ({ id: k.id, nombre: k.nombre, alias: k.alias, existe: k.existe })),
          version: o.version,
          ultima: o.ultima,
          ip_lan: o.ipElegida
        })
      }
      case 'compilaciones_estado': {
        const id = s(e.id)
        if (id) {
          const c = (await op('historial', { limite: 500 })).find((x) => x.id === id)
          return c ? json(resumenParaIa(c)) : error('No encuentro esa compilación.')
        }
        const activas = await op('estado', {})
        return json(activas.length ? activas.map((c) => resumenParaIa(c)) : 'No hay compilaciones en cola ni en marcha.')
      }
      case 'compilaciones_esperar': {
        const id = s(e.id)
        if (!id) return error('Falta id.')
        const limite = Date.now() + Math.min(Math.max(Number(e.segundos) || 240, 1), 300) * 1000
        for (;;) {
          const c = (await op('historial', { limite: 500 })).find((x) => x.id === id)
          if (!c) return error('No encuentro esa compilación.')
          if (!esActiva(c.estado) || Date.now() > limite) return json({ ...resumenParaIa(c), ...(esActiva(c.estado) ? { aviso: 'Sigue en marcha: vuelve a esperar.' } : {}) })
          await new Promise((r) => setTimeout(r, 2000))
        }
      }
      case 'compilaciones_historial': {
        const limite = Math.min(Math.max(Number(e.limite) || 20, 1), 100)
        const lista = await op('historial', { ...(s(e.proyecto_id) ? { proyectoId: s(e.proyecto_id)! } : {}), limite })
        return json(lista.map((c) => resumenParaIa(c)))
      }
      case 'compilaciones_log': {
        const id = s(e.id)
        if (!id) return error('Falta id.')
        const r = await op('log', { id, lineas: Math.min(Math.max(Number(e.lineas) || 200, 1), 2000) })
        return { texto: r.texto || '(log vacío)' }
      }
      case 'compilaciones_diagnostico': {
        const lista = await op('diagnostico', { proyectoId: this.proyecto(e, ctx), ...(typeof e.app === 'string' ? { app: e.app } : {}) })
        return json(lista.map((c) => ({ grupo: c.grupo, nombre: c.nombre, estado: c.estado, detalle: c.detalle, ...(c.solucion ? { solucion: c.solucion } : {}), ...(c.comando ? { comando_para_la_persona: c.comando } : {}) })))
      }
      case 'compilaciones_iniciar': {
        const { proyectoId, o } = await this.app(e, ctx)
        const config = this.configDe(e, proyectoId, o)
        if (typeof config === 'string') return error(config)
        const { motor, plataforma } = config
        if (motor === 'eas-nube') {
          const ok = await this.pedirPermiso(`Compilar ${o.app!.nombre} (${plataforma}, ${config.formato}, entorno ${config.entorno}) en EAS nube: sube el proyecto a los servidores de Expo y GASTA CRÉDITOS de tu cuenta de EAS.`, ctx, true)
          if (!ok) return error('La persona no lo permitió en Odesk (o no había nadie para confirmarlo). No lo reintentes sin que te lo pida.')
        }
        const r = await op('iniciar', { config, ignorarAvisos: e.ignorar_avisos === true })
        if (!r.ok) return json({ iniciada: false, motivo: r.motivo, ...(r.avisos ? { avisos: r.avisos.map((a) => a.texto) } : {}), ...(r.recursos ? { recursos: { disco_libre_trabajo: tamanoTexto(r.recursos.discoLibreTrabajo), ram_disponible: tamanoTexto(r.recursos.ramDisponible), se_puede_liberar: r.recursos.liberable.map((l) => `${l.categoria}: ${tamanoTexto(l.bytes)}`) } } : {}) })
        return json({ iniciada: true, id: r.compilacion.id, estado: r.compilacion.estado, motor: NOMBRE_MOTOR[motor], aviso: 'Espera con compilaciones_esperar (puede tardar varios minutos). La persona ve el progreso en Compilaciones (compilaciones_abrir).' })
      }
      default:
        return this.configuracion(nombre, e, ctx)
      case 'compilaciones_cancelar': {
        const id = s(e.id)
        if (!id) return error('Falta id.')
        const r = await op('cancelar', { id })
        return r.ok ? { texto: 'Cancelada: se detuvo el árbol de procesos, se restaura eas.json y se limpia la carpeta de trabajo.' } : error('Esa compilación no está en cola ni en marcha.')
      }
      case 'compilaciones_limpiar': {
        const categorias = (Array.isArray(e.categorias) ? e.categorias : []).filter((c): c is IdCategoria => (CATEGORIAS_LIMPIEZA as readonly string[]).includes(String(c)))
        if (!categorias.length) return error('Indica qué categorías limpiar.')
        const previa = await op('previaLimpieza', { categorias })
        if (!previa.length) return { texto: 'No hay nada que limpiar en esas categorías.' }
        const total = previa.reduce((x, p) => x + p.bytes, 0)
        const modo = e.papelera === true ? 'papelera' : 'borrar'
        const lista = previa.slice(0, 12).map((p) => `• ${p.ruta}${p.bytes ? ` (${tamanoTexto(p.bytes)})` : ''}`).join('\n')
        const ok = await this.pedirPermiso(`${modo === 'papelera' ? 'Mover a la papelera' : 'Borrar'} ${previa.length} elemento(s), ${tamanoTexto(total)} en total:\n${lista}${previa.length > 12 ? `\n… y ${previa.length - 12} más` : ''}`, ctx, modo === 'borrar')
        if (!ok) return error('La persona no lo permitió en Odesk (o no había nadie para confirmarlo).')
        const r = await op('limpiar', { categorias, modo })
        return json({ liberado: tamanoTexto(r.liberado), borrados: r.borrados.length, ...(r.errores.length ? { errores: r.errores } : {}) })
      }
      case 'compilaciones_borrar': {
        const ids = (Array.isArray(e.ids) ? e.ids : []).map(String).slice(0, 200)
        const historial = await op('historial', { limite: 500 })
        const elegidas = historial.filter((c) => ids.includes(c.id) && c.artefacto && !c.artefacto.borrado)
        if (!elegidas.length) return error('Ninguna de esas compilaciones tiene artefacto en disco.')
        const modo = e.papelera === false ? 'borrar' : 'papelera'
        const total = elegidas.reduce((x, c) => x + c.artefacto!.tamano, 0)
        const ok = await this.pedirPermiso(
          `${modo === 'papelera' ? 'Mover a la papelera' : 'Borrar'} ${elegidas.length} artefacto(s), ${tamanoTexto(total)}:\n${elegidas.slice(0, 12).map((c) => `• ${c.artefacto!.nombre} (${tamanoTexto(c.artefacto!.tamano)})${c.fijada ? ' — FIJADO' : ''}`).join('\n')}`,
          ctx,
          modo === 'borrar' || elegidas.some((c) => c.fijada)
        )
        if (!ok) return error('La persona no lo permitió en Odesk (o no había nadie para confirmarlo).')
        const r = await op('borrar', { ids: elegidas.map((c) => c.id), modo })
        return json({ liberado: tamanoTexto(r.liberado), borrados: r.borrados.length, ...(r.errores.length ? { errores: r.errores } : {}) })
      }
    }
  }

  /** Revisar, resumir y configurar el módulo (entornos, variables, ajustes), recompilar, instalar y abrir la pantalla. */
  private async configuracion(nombre: string, e: E, ctx: ContextoOdesk): Promise<ResultadoHerramienta> {
    const op = this.m.operar
    switch (nombre) {
      case 'compilaciones_revisar_app':
        return json(await this.revisar(e, ctx))
      case 'compilaciones_resumen': {
        const { proyectoId, o } = await this.app(e, ctx)
        const config = this.configDe(e, proyectoId, o)
        if (typeof config === 'string') return error(config)
        const r = await op('resumen', { config })
        return json({
          app: o.app!.nombre,
          plataforma: config.plataforma,
          motor: config.motor,
          entorno: config.entorno,
          formato: config.formato,
          perfil_base: r.perfilBase,
          perfil_final: r.perfil,
          variables: r.variables.map((v) => ({ clave: v.clave, valor: v.valor, origen: v.origen })),
          avisos: r.avisos.map((a) => ({ texto: a.texto, ...(a.bloquea ? { bloquea: true } : {}) })),
          artefacto: r.nombreArtefacto,
          ...(r.version ? { version: r.version } : {}),
          auto_incremento_del_perfil: r.autoIncrementoPerfil
        })
      }
      case 'compilaciones_variables': {
        const { proyectoId, o, app } = await this.app(e, ctx)
        const entorno = s(e.entorno) ?? 'local'
        const v = await op('variables', { proyectoId, app, entorno })
        return json({
          app: o.app!.nombre,
          entornos: o.entornos.map((x) => ({ id: x.id, nombre: x.nombre, ...(x.perfilBase ? { perfil_base: x.perfilBase } : {}), ...(x.deSerie ? { de_serie: true } : {}) })),
          entorno,
          archivo: v.archivo,
          existe: v.existe,
          en_gitignore: v.enGitignore,
          variables: v.variables.map((x) => ({ clave: x.clave, valor: enmascarar(x.clave, x.valor) })),
          ...(v.existe && !v.enGitignore ? { aviso: 'Ese archivo no está en .gitignore: añade la línea `.env.appbuild.*` al .gitignore de la app para no subir sus valores.' } : {})
        })
      }
      case 'compilaciones_variables_guardar': {
        const { proyectoId, app } = await this.app(e, ctx)
        const entorno = s(e.entorno) ?? 'local'
        const nuevas = (Array.isArray(e.variables) ? e.variables : []).map((x) => ({ clave: String((x as E)?.clave ?? '').trim(), valor: String((x as E)?.valor ?? '') }))
        const quitar = new Set((Array.isArray(e.quitar) ? e.quitar : []).map((x) => String(x).trim()))
        if (!nuevas.length && !quitar.size) return error('Indica variables a guardar o claves a quitar.')
        const actual = await op('variables', { proyectoId, app, entorno })
        const lista: Variable[] = actual.variables.filter((v) => !quitar.has(v.clave))
        for (const n of nuevas) {
          const i = lista.findIndex((v) => v.clave === n.clave)
          if (n.valor === MASCARA) continue // tapado: se conserva el que había
          if (i >= 0) lista[i] = n
          else lista.push(n)
        }
        await op('guardarVariables', { proyectoId, app, entorno, variables: lista })
        const despues = await op('variables', { proyectoId, app, entorno })
        return json({
          guardado: despues.archivo,
          variables: despues.variables.map((x) => ({ clave: x.clave, valor: enmascarar(x.clave, x.valor) })),
          ...(!despues.enGitignore ? { aviso: `No está en .gitignore: añade la línea \`.env.appbuild.*\` al .gitignore de la app para no subir sus valores${despues.variables.some((x) => esClaveSecreta(x.clave)) ? ' (lleva claves secretas)' : ''}.` } : {})
        })
      }
      case 'compilaciones_entorno_guardar': {
        const { proyectoId, o, app } = await this.app(e, ctx)
        const id = s(e.id)
        if (!id) return error('Falta id.')
        const perfilBase = s(e.perfil_base)
        if (perfilBase && o.app!.tieneEasJson && !o.app!.perfiles.includes(perfilBase)) return error(`El perfil «${perfilBase}» no existe en eas.json (hay: ${o.app!.perfiles.join(', ') || 'ninguno'}).`)
        const existente = o.entornos.find((x) => x.id === id)
        const lista = await op('guardarEntorno', { proyectoId, app, entorno: { id, nombre: s(e.nombre) ?? existente?.nombre ?? id, ...(perfilBase ? { perfilBase } : {}) } })
        return json({ entornos: lista.map((x) => ({ id: x.id, nombre: x.nombre, ...(x.perfilBase ? { perfil_base: x.perfilBase } : {}) })), siguiente: `Sus variables: compilaciones_variables_guardar con entorno «${id}».` })
      }
      case 'compilaciones_entorno_eliminar': {
        const { proyectoId, o, app } = await this.app(e, ctx)
        const id = s(e.id)
        const en = o.entornos.find((x) => x.id === id)
        if (!id || !en) return error('Ese entorno no existe en la app.')
        if (en.deSerie && !en.perfilBase) return error(`«${en.nombre}» viene de serie y no se puede quitar.`)
        const ok = await this.pedirPermiso(en.deSerie ? `Volver el entorno «${en.nombre}» de ${o.app!.nombre} a su perfil base por defecto.` : `Quitar el entorno «${en.nombre}» de ${o.app!.nombre} (su archivo de variables .env.appbuild.${id} no se borra).`, ctx)
        if (!ok) return error('La persona no lo permitió en Odesk (o no había nadie para confirmarlo).')
        const lista = await op('eliminarEntorno', { proyectoId, app, id })
        return json({ entornos: lista.map((x) => ({ id: x.id, nombre: x.nombre })) })
      }
      case 'compilaciones_ajustes': {
        const [a, ks, g] = await Promise.all([op('ajustes', {}), op('keystores', {}), op('gradleBloque', {}).catch(() => undefined)])
        return json({ ...ajustesParaIa(a), ...(g?.sugerido ? { gradle_sugerido_para_este_equipo: g.sugerido } : {}), keystores: ks.map((k) => ({ id: k.id, nombre: k.nombre, alias: k.alias, existe: k.existe })) })
      }
      case 'compilaciones_ajustes_guardar': {
        const cambios: Partial<AjustesCompilaciones> = {}
        const num = (k: string): number | undefined => (typeof e[k] === 'number' && Number.isFinite(e[k]) ? (e[k] as number) : undefined)
        const mapa: [string, keyof AjustesCompilaciones][] = [['paralelas', 'paralelas'], ['disco_minimo_gb', 'discoMinimoGb'], ['ram_minima_gb', 'ramMinimaGb'], ['aviso_disco_gb', 'avisoDiscoGb'], ['retencion_por_grupo', 'retencionPorGrupo'], ['retencion_total_gb', 'retencionTotalGb'], ['descarga_movil_max_mb', 'descargaMovilMaxMb']]
        for (const [k, dest] of mapa) if (num(k) !== undefined) (cambios as Record<string, unknown>)[dest] = num(k)
        if (e.retencion_modo === 'papelera' || e.retencion_modo === 'borrar') cambios.retencionModo = e.retencion_modo
        if (e.limpieza_programada === 'nunca' || e.limpieza_programada === 'diaria' || e.limpieza_programada === 'semanal') cambios.limpiezaProgramada = e.limpieza_programada
        const actual = await op('ajustes', {})
        const gradle = { ...actual.gradle }
        let tocaGradle = false
        for (const k of ['xmx', 'metaspace'] as const) {
          const v = s(e[`gradle_${k}`])
          if (v === undefined) continue
          if (!MEMORIA_JVM.test(v)) return error(`gradle_${k} no válido: usa un número con m o g (p. ej. "4g").`)
          gradle[k] = v
          tocaGradle = true
        }
        if (e.gradle_workers === null || typeof e.gradle_workers === 'number') {
          gradle.workers = e.gradle_workers as number | null
          tocaGradle = true
        }
        if (typeof e.gradle_daemon === 'boolean') {
          gradle.daemon = e.gradle_daemon
          tocaGradle = true
        }
        if (tocaGradle) cambios.gradle = gradle
        const rutas: AjustesCompilaciones['rutas'] = {}
        const claves = [['ruta_node', 'node'], ['ruta_eas', 'eas'], ['ruta_java', 'java'], ['ruta_android_sdk', 'androidSdk']] as const
        for (const [k, dest] of claves) if (typeof e[k] === 'string') rutas[dest] = (e[k] as string).trim()
        if (Object.keys(rutas).length) cambios.rutas = { ...actual.rutas, ...rutas }
        if (s(e.carpeta_artefactos)) cambios.carpetaArtefactos = s(e.carpeta_artefactos)!
        if (s(e.carpeta_trabajo)) cambios.carpetaTrabajo = s(e.carpeta_trabajo)!
        if (!Object.keys(cambios).length) return error('No indicaste ningún ajuste que cambiar.')
        const delicados = [
          ...(cambios.carpetaArtefactos ? [`carpeta de artefactos → ${cambios.carpetaArtefactos}`] : []),
          ...(cambios.carpetaTrabajo ? [`carpeta de trabajo → ${cambios.carpetaTrabajo}`] : []),
          ...Object.entries(rutas).map(([k, v]) => `programa ${k} → ${v || '(el del sistema)'}`)
        ]
        if (delicados.length) {
          const ok = await this.pedirPermiso(`Cambiar en Compilaciones:\n${delicados.map((d) => `• ${d}`).join('\n')}${Object.keys(rutas).length ? '\nLas próximas compilaciones ejecutarán esos programas.' : ''}`, ctx)
          if (!ok) return error('La persona no lo permitió en Odesk (o no había nadie para confirmarlo).')
        }
        const nuevo = await op('guardarAjustes', { ajustes: cambios })
        return json({ guardado: true, ajustes: ajustesParaIa(nuevo) })
      }
      case 'compilaciones_recompilar': {
        const c = await this.compilacion(s(e.id))
        if (c.config.motor === 'eas-nube') {
          const ok = await this.pedirPermiso(`Volver a compilar ${c.appNombre} (${c.config.plataforma}, ${c.config.formato}) en EAS nube: GASTA CRÉDITOS de tu cuenta de EAS.`, ctx, true)
          if (!ok) return error('La persona no lo permitió en Odesk (o no había nadie para confirmarlo). No lo reintentes sin que te lo pida.')
        }
        const r = await op('recompilar', { id: c.id })
        if (!r.ok) return json({ iniciada: false, motivo: r.motivo, ...(r.avisos ? { avisos: r.avisos.map((a) => a.texto) } : {}) })
        return json({ iniciada: true, id: r.compilacion.id, estado: r.compilacion.estado, aviso: 'Espera con compilaciones_esperar.' })
      }
      case 'compilaciones_fijar': {
        const c = await this.compilacion(s(e.id))
        const r = await op('fijar', { id: c.id, fijada: e.fijada !== false })
        return { texto: r.fijada ? `Fijada: ${c.appNombre} no se borra con la retención ni la limpieza.` : 'Soltada: vuelve a contar para la retención.' }
      }
      case 'compilaciones_dispositivos': {
        const r = await op('dispositivos', e.plataforma === 'ios' || e.plataforma === 'android' ? { plataforma: e.plataforma } : {})
        return json({ dispositivos: r.dispositivos.map((d) => ({ serie: d.serie, nombre: d.nombre, plataforma: d.plataforma, conexion: d.conexion, listo: d.listo, estado: d.estado, ...(d.ayuda ? { ayuda: d.ayuda } : {}) })), ...(r.ayuda ? { ayuda: r.ayuda } : {}) })
      }
      case 'compilaciones_instalar': {
        const c = await this.compilacion(s(e.id))
        const dispositivo = s(e.dispositivo)
        if (!dispositivo) return error('Falta dispositivo (compilaciones_dispositivos → serie).')
        if (c.estado !== 'exito' || !c.artefacto || c.artefacto.borrado) return error('Esa compilación no tiene artefacto en disco.')
        if (e.desinstalar_antes === true) {
          const ok = await this.pedirPermiso(`Desinstalar ${c.version?.paquete ?? c.appNombre} del dispositivo ${dispositivo} (BORRA LOS DATOS de la app en el teléfono) e instalar ${c.artefacto.nombre}.`, ctx, true)
          if (!ok) return error('La persona no lo permitió en Odesk (o no había nadie para confirmarlo).')
        }
        const r = await op('instalar', { id: c.id, dispositivo, abrir: e.abrir === true, desinstalarAntes: e.desinstalar_antes === true })
        return r.ok ? { texto: r.mensaje } : json({ instalado: false, motivo: r.mensaje, ...(r.codigo ? { codigo: r.codigo } : {}), ...(r.codigo === 'conflicto-firma' ? { siguiente: 'Ya hay una versión firmada con otra clave: solo con permiso de la persona, repite con desinstalar_antes (borra sus datos).' } : {}) })
      }
      case 'compilaciones_almacenamiento': {
        const a = await op('almacenamiento', {})
        return json({
          carpeta_trabajo: a.carpetaTrabajo,
          libre_trabajo: tamanoTexto(a.libreTrabajo),
          carpeta_artefactos: a.carpetaArtefactos,
          libre_artefactos: tamanoTexto(a.libreArtefactos),
          ...(a.trabajoEnRam ? { aviso: 'La carpeta de trabajo está en RAM (tmpfs): no se compila ahí. Cámbiala con compilaciones_ajustes_guardar.' } : {}),
          categorias: a.categorias.filter((x) => x.disponible).map((x) => ({ categoria: x.id, nombre: x.nombre, ocupa: tamanoTexto(x.bytes) }))
        })
      }
      case 'compilaciones_abrir': {
        if (!this.interfaz) return error('La pantalla de Compilaciones no está disponible aquí.')
        const id = s(e.id)
        const pestana = (PESTANAS_COMPILACIONES as readonly string[]).includes(String(e.pestana)) ? (e.pestana as (typeof PESTANAS_COMPILACIONES)[number]) : id ? 'curso' : 'nueva'
        if (id) await this.compilacion(id)
        this.interfaz({ tipo: 'compilaciones', pestana, ...(id ? { id } : {}) })
        return { texto: `Abierta la pantalla Compilaciones → ${pestana}${id ? ' con esa compilación' : ''}.` }
      }
    }
    return error(`Herramienta desconocida: ${nombre}`)
  }

  /** Lista de comprobación «¿se puede compilar esta app?» con el arreglo de cada pendiente. */
  private async revisar(e: E, ctx: ContextoOdesk): Promise<Record<string, unknown>> {
    const op = this.m.operar
    const proyectoId = this.proyecto(e, ctx)
    const o = await op('opciones', { proyectoId, ...(typeof e.app === 'string' ? { app: e.app } : {}) })
    if (!o.app) {
      return {
        listo: false,
        pendientes: [{ que: 'No hay ninguna app móvil en el proyecto.', como: 'Busqué eas.json, app.json/app.config.* de Expo y package.json con react-native hasta 3 niveles. Si la app está en otra carpeta, agrégala como proyecto (proyecto_agregar).', bloquea: true }]
      }
    }
    const app = o.app
    const pendientes: Pendiente[] = []
    const bien: string[] = [`App «${app.nombre}» (${app.tipo}, ${app.gestor}) en ${app.ruta || 'la raíz del proyecto'}`]
    const config = this.configDe(e, proyectoId, o)
    const plataforma = (e.plataforma === 'ios' ? 'ios' : 'android') as Plataforma
    if (typeof config === 'string') {
      const motivos = o.motores.filter((m) => m.plataforma === plataforma && !m.disponible).map((m) => `${NOMBRE_MOTOR[m.motor]}: ${m.motivo ?? 'no disponible'}`)
      pendientes.push({ que: config, como: motivos.join(' · ') || undefined, bloquea: true })
    } else {
      const m = o.motores.find((x) => x.plataforma === plataforma && x.motor === config.motor)
      if (m && !m.disponible) pendientes.push({ que: `${NOMBRE_MOTOR[config.motor]} no está disponible: ${m.motivo ?? ''}`.trim(), como: m.alternativa ? `Usa motor ${m.alternativa}.` : undefined, bloquea: true })
      else bien.push(`Motor ${NOMBRE_MOTOR[config.motor]} para ${plataforma}`)
    }
    const motor = typeof config === 'string' ? undefined : config.motor
    // eas.json
    if (!app.tieneEasJson) {
      if (motor === 'eas-local' || motor === 'eas-nube' || motor === undefined)
        pendientes.push({
          que: 'La app no tiene eas.json (lo necesitan EAS local y EAS nube).',
          como: `Crea ${app.ruta ? app.ruta + '/' : ''}eas.json con esta plantilla y ajústala, o pide a la persona que ejecute en la carpeta de la app el comando de abajo (además enlaza la app con su cuenta de Expo). Sin eas.json se puede compilar con motor gradle (Android).`,
          comando_para_la_persona: 'npx eas-cli build:configure',
          plantilla: PLANTILLA_EAS,
          bloquea: motor !== undefined
        })
    } else if (!app.perfiles.length) pendientes.push({ que: 'eas.json no tiene perfiles en build.', como: 'Añade al menos preview y production (plantilla de abajo).', plantilla: PLANTILLA_EAS, bloquea: motor === 'eas-local' || motor === 'eas-nube' })
    else bien.push(`eas.json con perfiles: ${app.perfiles.join(', ')}`)
    // Entorno y variables
    const entorno = s(e.entorno) ?? 'local'
    const en = o.entornos.find((x) => x.id === entorno)
    if (!en) pendientes.push({ que: `El entorno «${entorno}» no existe (hay: ${o.entornos.map((x) => x.id).join(', ')}).`, como: 'Créalo con compilaciones_entorno_guardar.', herramienta: 'compilaciones_entorno_guardar', bloquea: true })
    else {
      const v = await op('variables', { proyectoId, app: app.ruta, entorno }).catch(() => undefined)
      if (v && !v.existe) {
        pendientes.push(
          entorno === 'local'
            ? { que: `Falta ${v.archivo.split(/[\\/]/).pop()}: sin él la app apuntará al backend del perfil base, no a este PC.`, como: 'Mira el env del perfil base (compilaciones_resumen) y crea las mismas claves de URL con compilaciones_variables_guardar, usando {{LAN_IP}} como host (p. ej. http://{{LAN_IP}}:3000).', herramienta: 'compilaciones_variables_guardar', bloquea: false }
            : { que: `El entorno «${entorno}» no tiene variables propias: usará las del perfil base de eas.json.`, como: 'Si debe apuntar a otro backend, créalas con compilaciones_variables_guardar.', herramienta: 'compilaciones_variables_guardar', bloquea: false }
        )
      } else if (v) {
        bien.push(`${v.variables.length} variable(s) en ${v.archivo.split(/[\\/]/).pop()}`)
        if (!v.enGitignore) pendientes.push({ que: `${v.archivo.split(/[\\/]/).pop()} no está en .gitignore: sus valores podrían subirse al repositorio.`, como: `Añade la línea \`.env.appbuild.*\` al .gitignore de la app (${app.ruta ? app.ruta + '/' : ''}.gitignore).`, bloquea: false })
      }
    }
    // Keystore para release con Gradle
    if (motor === 'gradle' && plataforma === 'android' && e.variante !== 'debug') {
      const ks = o.keystores.filter((k) => k.existe)
      if (!s(e.keystore_id) && !ks.length)
        pendientes.push({ que: 'Un release con Gradle necesita un keystore guardado en Odesk.', como: 'Que la persona lo añada en Compilaciones → Ajustes → Keystores (las contraseñas se escriben allí, nunca en el chat): compilaciones_abrir con pestana ajustes. Para pruebas, compila con variante debug.', herramienta: 'compilaciones_abrir', bloquea: true })
      else if (!s(e.keystore_id)) pendientes.push({ que: 'Elige el keystore para firmar.', como: `Pasa keystore_id a compilaciones_iniciar (${ks.map((k) => `${k.id}: ${k.nombre}`).join(', ')}).`, bloquea: true })
    }
    // Avisos de la configuración (perfil, http, localhost, IP)
    if (typeof config === 'string' || !en) {
      // sin configuración válida no hay resumen
    } else {
      try {
        const r = await op('resumen', { config: { ...config, ...(s(e.keystore_id) ? { keystoreId: s(e.keystore_id)! } : {}) } })
        bien.push(`Perfil base «${r.perfilBase}» · artefacto ${r.nombreArtefacto}`)
        for (const a of r.avisos) {
          if (a.id === 'sin-variables' || a.id === 'gitignore' || a.id === 'sin-keystore') continue // ya revisados arriba
          pendientes.push({ que: a.texto, ...(a.id === 'cleartext' || a.id === 'localhost' ? { como: 'compilaciones_iniciar se detiene por este aviso: corrígelo o repite con ignorar_avisos si la persona lo acepta.' } : {}), bloquea: a.bloquea === true })
        }
      } catch (err) {
        pendientes.push({ que: (err as Error).message, bloquea: true })
      }
    }
    // Diagnóstico del equipo (solo lo de esta plataforma)
    const diag = await op('diagnostico', { proyectoId, app: app.ruta }).catch(() => [])
    const otra = plataforma === 'android' ? 'ios' : 'android'
    for (const d of diag) {
      if (d.grupo === otra) continue
      if (d.grupo === 'eas' && motor !== 'eas-local' && motor !== 'eas-nube') continue
      if (d.estado === 'error' || d.estado === 'aviso') pendientes.push({ que: `${d.nombre}: ${d.detalle}`, ...(d.solucion ? { como: d.solucion } : {}), ...(d.comando ? { comando_para_la_persona: d.comando } : {}), bloquea: d.estado === 'error' })
    }
    const okDiag = diag.filter((d) => d.estado === 'ok' && d.grupo !== otra).length
    if (okDiag) bien.push(`Diagnóstico del equipo: ${okDiag} comprobación(es) bien`)
    const listo = !pendientes.some((p) => p.bloquea)
    return {
      listo,
      app: app.ruta || '(raíz)',
      plataforma,
      ...(motor ? { motor } : {}),
      entorno,
      pendientes: pendientes.map((p) => Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined))),
      bien,
      siguiente: listo
        ? pendientes.length
          ? 'Se puede compilar (compilaciones_iniciar); los avisos no bloquean pero conviene revisarlos.'
          : 'Todo listo: compilaciones_iniciar.'
        : 'Arregla los pendientes con bloquea: true (con la herramienta indicada, editando el archivo o pidiendo a la persona el comando) y vuelve a revisar.'
    }
  }
}

interface Pendiente {
  que: string
  como?: string | undefined
  herramienta?: string
  comando_para_la_persona?: string
  plantilla?: unknown
  /** ¿Impide compilar? Los avisos (`false`) conviene revisarlos pero no lo impiden. */
  bloquea: boolean
}

/** eas.json mínimo para EAS local (preview → APK para probar; production → AAB para la tienda). */
const PLANTILLA_EAS = {
  cli: { version: '>= 16.0.0', appVersionSource: 'local' },
  build: {
    development: { developmentClient: true, distribution: 'internal' },
    preview: { distribution: 'internal', android: { buildType: 'apk' } },
    production: { autoIncrement: true }
  }
}

/** Ajustes del módulo para el modelo (sin la fecha interna de la última limpieza). */
function ajustesParaIa(a: AjustesCompilaciones): Record<string, unknown> {
  return {
    carpeta_artefactos: a.carpetaArtefactos,
    carpeta_trabajo: a.carpetaTrabajo,
    paralelas: a.paralelas,
    gradle: a.gradle,
    disco_minimo_gb: a.discoMinimoGb,
    ram_minima_gb: a.ramMinimaGb,
    aviso_disco_gb: a.avisoDiscoGb,
    retencion_por_grupo: a.retencionPorGrupo,
    retencion_total_gb: a.retencionTotalGb,
    retencion_modo: a.retencionModo,
    limpieza_programada: a.limpiezaProgramada,
    descarga_movil_max_mb: a.descargaMovilMaxMb,
    rutas: a.rutas
  }
}
