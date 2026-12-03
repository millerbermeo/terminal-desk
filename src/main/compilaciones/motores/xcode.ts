import { existsSync } from 'node:fs'
import { readdir, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { disponibilidadMotor, type ContextoMotores, type Formato, type Plataforma } from '@shared/compilaciones'
import { buscarSalida, copiarProyecto, existeNodeModules, instalarDependencias, prebuild } from './copia'
import { ErrorCompilacion, type ContextoMotor, type MotorCompilacion } from './tipos'

const carpetas = new WeakMap<ContextoMotor, string>()

/** exportOptions.plist para `xcodebuild -exportArchive` (ad hoc o App Store; firma automática). */
export function opcionesExportacion(formato: Formato): string {
  const metodo = formato === 'ios-tienda' ? 'app-store' : 'ad-hoc'
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key>
  <string>${metodo}</string>
  <key>signingStyle</key>
  <string>automatic</string>
  <key>compileBitcode</key>
  <false/>
</dict>
</plist>
`
}

/** Argumentos de xcodebuild para cada formato (pura: probada en tests). */
export function argumentosXcode(o: { workspace: string; esquema: string; formato: Formato; configuracion: 'Release' | 'Debug'; derivados: string; archivo: string }): string[] {
  const base = ['-workspace', o.workspace, '-scheme', o.esquema, '-configuration', o.configuracion, '-derivedDataPath', o.derivados]
  if (o.formato === 'ios-simulador') return [...base, '-sdk', 'iphonesimulator', '-destination', 'generic/platform=iOS Simulator', 'build']
  return [...base, '-destination', 'generic/platform=iOS', '-archivePath', o.archivo, '-allowProvisioningUpdates', 'archive']
}

/**
 * xcodebuild directo (solo macOS con Xcode). Expo administrado: copia + dependencias + `expo prebuild --platform ios` (incluye
 * `pod install`) en la carpeta de trabajo. RN bare: en su sitio, con `pod install` si faltan los Pods. Simulador: `.app` empaquetada en
 * `.tar.gz` (como EAS). Dispositivo/App Store: `archive` + `-exportArchive` con firma automática. No probado en hardware real.
 */
export const motorXcode: MotorCompilacion = {
  id: 'xcode',
  disponibilidad: (plataforma: Plataforma, c: ContextoMotores) => disponibilidadMotor('xcode', plataforma, c),
  async preparar(ctx) {
    if (process.platform !== 'darwin') throw new ErrorCompilacion('xcodebuild solo funciona en macOS con Xcode.', 'config')
    if (ctx.app.iosNativo) {
      if (!existeNodeModules(ctx.carpetaApp) && !existeNodeModules(join(ctx.carpetaProyecto, ctx.app.raizPaquetes))) throw new ErrorCompilacion('El proyecto no tiene node_modules: instala las dependencias antes de compilar con xcodebuild.', 'config')
      const ios = join(ctx.carpetaApp, 'ios')
      if (existsSync(join(ios, 'Podfile')) && !existsSync(join(ios, 'Pods'))) {
        ctx.progreso({ fase: 'dependencias' })
        await ctx.correr({ titulo: 'pod install', bin: 'pod', args: ['install'], cwd: ios })
      }
      carpetas.set(ctx, ctx.carpetaApp)
      return
    }
    const { raiz, app } = await copiarProyecto(ctx)
    await instalarDependencias(ctx, raiz)
    await prebuild(ctx, app, 'ios')
    carpetas.set(ctx, app)
  },
  async ejecutar(ctx) {
    const app = carpetas.get(ctx)
    if (!app) throw new ErrorCompilacion('xcodebuild no está preparado.', 'config')
    const ios = join(app, 'ios')
    const workspace = (await readdir(ios).catch(() => [] as string[])).find((f) => f.endsWith('.xcworkspace'))
    if (!workspace) throw new ErrorCompilacion('No encuentro el .xcworkspace en ios/ (¿falta pod install?).', 'config')
    const esquema = basename(workspace, '.xcworkspace')
    const formato = ctx.c.config.formato
    const configuracion = ctx.c.config.variante === 'debug' ? 'Debug' : 'Release'
    const archivo = join(ctx.trabajo, `${esquema}.xcarchive`)
    ctx.progreso({ fase: 'compilar' })
    await ctx.correr({ titulo: `xcodebuild (${esquema}, ${configuracion})`, bin: 'xcodebuild', args: argumentosXcode({ workspace: join(ios, workspace), esquema, formato, configuracion, derivados: join(ctx.trabajo, 'derivados'), archivo }), cwd: ios })
    if (formato === 'ios-simulador') {
      const appSim = await buscarSalida(join(ctx.trabajo, 'derivados', 'Build', 'Products'), '.app')
      if (!appSim) throw new ErrorCompilacion('xcodebuild terminó sin dejar la .app del simulador.', 'sin-artefacto')
      const destino = join(ctx.salida, 'app.tar.gz')
      ctx.progreso({ fase: 'empaquetar' })
      await ctx.correr({ titulo: 'Empaquetando la .app en .tar.gz', bin: 'tar', args: ['-czf', destino, '-C', dirname(appSim), basename(appSim)], cwd: ctx.trabajo })
      return destino
    }
    const plist = join(ctx.trabajo, 'exportOptions.plist')
    await writeFile(plist, opcionesExportacion(formato))
    ctx.progreso({ fase: 'firmar' })
    const exportar = join(ctx.trabajo, 'exportar')
    await ctx.correr({ titulo: 'xcodebuild -exportArchive', bin: 'xcodebuild', args: ['-exportArchive', '-archivePath', archivo, '-exportPath', exportar, '-exportOptionsPlist', plist, '-allowProvisioningUpdates'], cwd: ctx.trabajo })
    const ipa = await buscarSalida(exportar, '.ipa')
    if (!ipa) throw new ErrorCompilacion('La exportación terminó sin .ipa.', 'sin-artefacto')
    return ipa
  },
  async cancelar() {
    // El árbol de xcodebuild lo mata el servicio.
  },
  async limpiar(ctx) {
    carpetas.delete(ctx)
  }
}
