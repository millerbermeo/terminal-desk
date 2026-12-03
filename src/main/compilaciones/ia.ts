import { esActiva, NOMBRE_MOTOR, progreso, tamanoTexto, type Compilacion, type ConfigCompilacion, type Formato, type IdCategoria, type IdMotor, type Plataforma } from '@shared/compilaciones'
import type { ResultadoHerramienta } from '@shared/core/herramientas'
import { CATEGORIAS_LIMPIEZA } from '@shared/compilaciones-herramientas'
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
    ...(esActiva(c.estado) ? { progreso: Math.round(progreso(c, ahora) * 100) + ' %' } : {}),
    ...(c.motivoCola ? { motivo_cola: c.motivoCola } : {}),
    ...(c.version?.version ? { version: c.version.version, ...(c.version.versionCode !== undefined ? { version_code: c.version.versionCode } : {}) } : {}),
    ...(c.git ? { rama: c.git.rama, commit: c.git.commit, cambios_sin_commit: c.git.sucio } : {}),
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
    private readonly confirmar: (pregunta: string, cliente?: string) => Promise<boolean>
  ) {}

  private proyecto(e: E, ctx: ContextoOdesk): string {
    const p = s(e.proyecto_id) ?? ctx.proyectoId
    if (!p) throw new Error('Indica proyecto_id (odesk_proyectos): esta conversación no está ligada a un proyecto.')
    return p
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
        const proyectoId = this.proyecto(e, ctx)
        const o = await op('opciones', { proyectoId, ...(typeof e.app === 'string' ? { app: e.app } : {}) })
        if (!o.app) return error('No encontré ninguna app móvil en ese proyecto.')
        const plataforma = (e.plataforma === 'ios' ? 'ios' : 'android') as Plataforma
        const preferidos: IdMotor[] = plataforma === 'android' ? ['eas-local', 'gradle', 'eas-nube'] : ['eas-local', 'xcode', 'eas-nube']
        const motor = (s(e.motor) as IdMotor | undefined) ?? preferidos.find((m) => o.motores.some((x) => x.plataforma === plataforma && x.motor === m && x.disponible))
        if (!motor) return error(`No hay ningún motor disponible para ${plataforma} aquí.`)
        const config: ConfigCompilacion = {
          proyectoId,
          app: o.app.ruta,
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
        if (motor === 'eas-nube') {
          const ok = await this.confirmar(`Compilar ${o.app.nombre} (${plataforma}, ${config.formato}, entorno ${config.entorno}) en EAS nube: sube el proyecto a los servidores de Expo y GASTA CRÉDITOS de tu cuenta de EAS.`, ctx.cliente).catch(() => false)
          if (!ok) return error('La persona no lo permitió en Odesk (o no había nadie para confirmarlo). No lo reintentes sin que te lo pida.')
        }
        const r = await op('iniciar', { config, ignorarAvisos: e.ignorar_avisos === true })
        if (!r.ok) return json({ iniciada: false, motivo: r.motivo, ...(r.avisos ? { avisos: r.avisos.map((a) => a.texto) } : {}), ...(r.recursos ? { recursos: { disco_libre_trabajo: tamanoTexto(r.recursos.discoLibreTrabajo), ram_disponible: tamanoTexto(r.recursos.ramDisponible), se_puede_liberar: r.recursos.liberable.map((l) => `${l.categoria}: ${tamanoTexto(l.bytes)}`) } } : {}) })
        return json({ iniciada: true, id: r.compilacion.id, estado: r.compilacion.estado, motor: NOMBRE_MOTOR[motor], aviso: 'Espera con compilaciones_esperar (puede tardar varios minutos).' })
      }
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
        const ok = await this.confirmar(`${modo === 'papelera' ? 'Mover a la papelera' : 'Borrar'} ${previa.length} elemento(s), ${tamanoTexto(total)} en total:\n${lista}${previa.length > 12 ? `\n… y ${previa.length - 12} más` : ''}`, ctx.cliente).catch(() => false)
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
        const ok = await this.confirmar(`${modo === 'papelera' ? 'Mover a la papelera' : 'Borrar'} ${elegidas.length} artefacto(s), ${tamanoTexto(total)}:\n${elegidas.slice(0, 12).map((c) => `• ${c.artefacto!.nombre} (${tamanoTexto(c.artefacto!.tamano)})${c.fijada ? ' — FIJADO' : ''}`).join('\n')}`, ctx.cliente).catch(() => false)
        if (!ok) return error('La persona no lo permitió en Odesk (o no había nadie para confirmarlo).')
        const r = await op('borrar', { ids: elegidas.map((c) => c.id), modo })
        return json({ liberado: tamanoTexto(r.liberado), borrados: r.borrados.length, ...(r.errores.length ? { errores: r.errores } : {}) })
      }
    }
    return error(`Herramienta desconocida: ${nombre}`)
  }
}
