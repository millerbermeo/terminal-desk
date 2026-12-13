import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { disponibilidadMotor, ENTORNO_LOCAL, EXTENSION_FORMATO, PERFIL_TEMPORAL, type ContextoMotores, type Plataforma } from '@shared/compilaciones'
import { leerEasJson, perfilTemporal, textoEasJson } from '@shared/compilaciones-perfiles'
import { escribirTemporal, restaurar, restaurarRespaldoHuerfano, type EasJsonTemporal } from '../eas-json'
import { binario } from '../entorno'
import { ErrorCompilacion, type ContextoMotor, type MotorCompilacion } from './tipos'

/** Estado de `eas.json` por compilación (para `limpiar`). */
const temporales = new WeakMap<ContextoMotor, EasJsonTemporal>()

/**
 * Escribe el perfil temporal `__appbuild` en `eas.json` (respaldo + diario) y lo restaura en `limpiar`, con el hash verificado. Lo
 * comparten EAS local y EAS nube.
 */
export async function prepararPerfilEas(ctx: ContextoMotor): Promise<void> {
  const ruta = join(ctx.carpetaApp, 'eas.json')
  if (!existsSync(ruta)) throw new ErrorCompilacion('Esta app no tiene eas.json. Ejecuta «eas build:configure» en su carpeta o usa Gradle directo.', 'config')
  if (await restaurarRespaldoHuerfano(ruta)) ctx.terminal.linea('Había un eas.json.appbuild-bak de una ejecución anterior: restaurado antes de empezar.')
  const eas = leerEasJson(await readFile(ruta, 'utf8'))
  const r = perfilTemporal(eas, {
    perfilBase: ctx.perfilBase,
    plataforma: ctx.c.config.plataforma,
    formato: ctx.c.config.formato,
    variables: ctx.variables,
    local: ctx.c.config.entorno === ENTORNO_LOCAL,
    ...(ctx.c.config.autoIncremento !== undefined ? { autoIncremento: ctx.c.config.autoIncremento } : {})
  })
  for (const a of r.avisos) ctx.terminal.linea(`Aviso: ${a.texto}`)
  const t = await escribirTemporal(ruta, textoEasJson(r.easJson))
  temporales.set(ctx, t)
  await ctx.diario({ easJson: { ruta: t.ruta, respaldo: t.respaldo, hash: t.hash, temporal: t.temporal! } })
  ctx.terminal.linea(`Perfil temporal ${PERFIL_TEMPORAL} escrito en eas.json (base «${ctx.perfilBase}»); se restaura al terminar.`)
}

export async function restaurarPerfilEas(ctx: ContextoMotor): Promise<void> {
  const t = temporales.get(ctx)
  if (!t) return
  try {
    const r = await restaurar(t)
    temporales.delete(ctx) // solo si salió bien: `limpiar` lo vuelve a intentar (EAS nube restaura antes de terminar)
    ctx.terminal.linea(r.editado ? 'eas.json cambió mientras compilaba: se conservan esos cambios y solo se quitó el perfil temporal.' : `eas.json restaurado: idéntico al original (sha256 ${r.hash.slice(0, 12)}…).`, 'ok')
    await ctx.diario({ easJson: undefined })
  } catch (err) {
    ctx.terminal.linea((err as Error).message, 'error')
    throw err
  }
}

/** `eas` del entorno del usuario (o la ruta manual de Ajustes). */
export function binarioEas(ctx: ContextoMotor): string {
  const eas = binario('eas', ctx.env, ctx.ajustes)
  if (!eas) throw new ErrorCompilacion('No encuentro eas-cli. Instálalo con «npm install -g eas-cli» (o indica la ruta en Ajustes → Rutas).', 'sin-herramienta')
  return eas
}

export const nombreSalida = (ctx: ContextoMotor): string => join(ctx.salida, `app.${EXTENSION_FORMATO[ctx.c.config.formato]}`)

/** `eas build --local`: igual que en la nube pero en este equipo, con todo lo temporal en la carpeta de trabajo (nunca en /tmp). */
export const motorEasLocal: MotorCompilacion = {
  id: 'eas-local',
  disponibilidad: (plataforma: Plataforma, c: ContextoMotores) => disponibilidadMotor('eas-local', plataforma, c),
  preparar: prepararPerfilEas,
  async ejecutar(ctx) {
    const salida = nombreSalida(ctx)
    await ctx.correr({
      titulo: `eas build --platform ${ctx.c.config.plataforma} --profile ${PERFIL_TEMPORAL} --local`,
      bin: binarioEas(ctx),
      args: ['build', '--platform', ctx.c.config.plataforma, '--profile', PERFIL_TEMPORAL, '--local', '--output', salida],
      cwd: ctx.carpetaApp
    })
    if (!existsSync(salida)) throw new ErrorCompilacion('EAS terminó sin dejar el artefacto en la carpeta de salida.', 'sin-artefacto')
    return salida
  },
  async cancelar() {
    // El árbol de procesos lo mata el servicio; EAS local no tiene nada fuera de este equipo.
  },
  limpiar: restaurarPerfilEas
}
