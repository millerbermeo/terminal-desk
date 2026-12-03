import { existsSync } from 'node:fs'
import { chmod, copyFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { disponibilidadMotor, type ContextoMotores, type Plataforma } from '@shared/compilaciones'
import { buscarSalida, copiarProyecto, existeNodeModules, instalarDependencias, prebuild } from './copia'
import { ErrorCompilacion, type ContextoMotor, type MotorCompilacion } from './tipos'

const WINDOWS = process.platform === 'win32'
const carpetas = new WeakMap<ContextoMotor, { app: string; copia: boolean }>()

/** Tarea de Gradle según formato y variante (`:app:assembleRelease`, `:app:bundleDebug`…). */
export function tareaGradle(formato: 'apk' | 'aab', variante: 'release' | 'debug'): string {
  return `:app:${formato === 'aab' ? 'bundle' : 'assemble'}${variante === 'release' ? 'Release' : 'Debug'}`
}

/**
 * Firma de release sin que las contraseñas aparezcan en la lista de procesos: van como propiedades de sistema
 * `org.gradle.project.android.injected.signing.*` dentro de JAVA_TOOL_OPTIONS (una variable de entorno: no está en argv). La vía
 * `ORG_GRADLE_PROJECT_android.injected…` NO sirve: `gradlew` es un guion `/bin/sh` y dash descarta las variables con puntos (probado).
 * JAVA_TOOL_OPTIONS no admite comillas: una ruta con espacios se copia antes a la carpeta de trabajo.
 */
export function opcionesFirma(base: string | undefined, f: { archivo: string; claveAlmacen: string; alias: string; claveLlave: string }): string {
  const props = [
    `-Dorg.gradle.project.android.injected.signing.store.file=${f.archivo}`,
    `-Dorg.gradle.project.android.injected.signing.store.password=${f.claveAlmacen}`,
    `-Dorg.gradle.project.android.injected.signing.key.alias=${f.alias}`,
    `-Dorg.gradle.project.android.injected.signing.key.password=${f.claveLlave}`
  ]
  if (props.some((p) => /\s/.test(p))) throw new ErrorCompilacion('La ruta, el alias o una contraseña del keystore tiene espacios: Gradle no los recibe bien por el entorno. Quítalos o usa otro keystore.', 'config')
  return [base, ...props].filter(Boolean).join(' ')
}

/**
 * Gradle directo. Expo administrado: copia el proyecto a la carpeta de trabajo (respetando .gitignore), instala dependencias, ejecuta
 * `expo prebuild --platform android` y compila ahí: nunca se crea android/ en el proyecto del usuario. RN bare o Expo con android/
 * propia: compila en su sitio (como haría la persona). Release firmada con el keystore elegido; debug sin keystore.
 */
export const motorGradle: MotorCompilacion = {
  id: 'gradle',
  disponibilidad: (plataforma: Plataforma, c: ContextoMotores) => disponibilidadMotor('gradle', plataforma, c),
  async preparar(ctx) {
    if (ctx.c.config.plataforma !== 'android') throw new ErrorCompilacion('Gradle solo compila para Android.', 'config')
    if (ctx.app.androidNativo) {
      if (!existeNodeModules(ctx.carpetaApp) && !existeNodeModules(join(ctx.carpetaProyecto, ctx.app.raizPaquetes)))
        throw new ErrorCompilacion('El proyecto no tiene node_modules: instala las dependencias antes de compilar con Gradle en su sitio.', 'config')
      ctx.terminal.linea('El proyecto tiene su propia carpeta android/: se compila en su sitio (solo cambia android/app/build).')
      carpetas.set(ctx, { app: ctx.carpetaApp, copia: false })
      return
    }
    const { raiz, app } = await copiarProyecto(ctx)
    await instalarDependencias(ctx, raiz)
    await prebuild(ctx, app, 'android')
    carpetas.set(ctx, { app, copia: true })
  },
  async ejecutar(ctx) {
    const dir = carpetas.get(ctx)
    if (!dir) throw new ErrorCompilacion('Gradle no está preparado.', 'config')
    const android = join(dir.app, 'android')
    const gradlew = join(android, WINDOWS ? 'gradlew.bat' : 'gradlew')
    if (!existsSync(gradlew)) throw new ErrorCompilacion('No encuentro android/gradlew en la app.', 'config')
    if (!WINDOWS) await chmod(gradlew, 0o755).catch(() => undefined)
    const formato = ctx.c.config.formato === 'aab' ? 'aab' : 'apk'
    const variante = ctx.c.config.variante ?? 'release'
    const env: NodeJS.ProcessEnv = { ...ctx.env }
    if (variante === 'release') {
      if (!ctx.c.config.keystoreId) throw new ErrorCompilacion('Para una release firmada elige un keystore (Ajustes → Keystores), o compila en debug.', 'config')
      const k = await ctx.almacen.clavesKeystore(ctx.c.config.keystoreId)
      if (!k) throw new ErrorCompilacion('Ese keystore ya no está guardado en Ajustes.', 'config')
      if (!existsSync(k.keystore.ruta)) throw new ErrorCompilacion(`No encuentro el keystore en ${k.keystore.ruta}.`, 'config')
      if (!k.almacen) throw new ErrorCompilacion('El keystore no tiene contraseña guardada (o el llavero del sistema no está disponible).', 'config')
      let archivo = k.keystore.ruta
      if (/\s/.test(archivo)) {
        await mkdir(join(ctx.trabajo, 'firma'), { recursive: true, mode: 0o700 })
        archivo = join(ctx.trabajo, 'firma', 'keystore.jks')
        await copyFile(k.keystore.ruta, archivo)
      }
      ctx.terminal.tapar([k.almacen, k.llave])
      env.JAVA_TOOL_OPTIONS = opcionesFirma(env.JAVA_TOOL_OPTIONS, { archivo, claveAlmacen: k.almacen, alias: k.keystore.alias, claveLlave: k.llave })
      ctx.terminal.linea(`Firma de release con «${k.keystore.nombre}» (alias ${k.keystore.alias}); las contraseñas no aparecen en la lista de procesos.`)
    }
    ctx.progreso({ fase: 'compilar' })
    const tarea = tareaGradle(formato, variante)
    await ctx.correr({ titulo: `gradlew ${tarea}`, bin: gradlew, args: [tarea, '--console=plain'], cwd: android, env })
    const salidas = join(android, 'app', 'build', 'outputs', formato === 'aab' ? 'bundle' : 'apk')
    const encontrado = await buscarSalida(salidas, formato === 'aab' ? '.aab' : '.apk')
    if (!encontrado) throw new ErrorCompilacion(`Gradle terminó sin dejar un ${formato.toUpperCase()} en ${salidas}.`, 'sin-artefacto')
    // En la copia se mueve; en el proyecto del usuario se copia (no se le quita su salida).
    const destino = join(ctx.salida, `app.${formato}`)
    await copyFile(encontrado, destino)
    return destino
  },
  async cancelar() {
    // El árbol (gradlew y su daemon) lo mata el servicio.
  },
  async limpiar(ctx) {
    carpetas.delete(ctx) // la copia se borra con la carpeta de trabajo
  }
}
