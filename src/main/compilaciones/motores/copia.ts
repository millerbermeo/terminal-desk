import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { chmod, copyFile, mkdir, readdir, lstat, readlink, symlink } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { CARPETAS_OMITIDAS, comandoInstalar, tieneLockfile } from '@shared/compilaciones-proyecto'
import { ErrorCompilacion, type ContextoMotor } from './tipos'

/** Archivos que verían git (`ls-files` con los no ignorados): así la copia respeta .gitignore. `undefined` si no es un repo. */
function archivosGit(dir: string): Promise<string[] | undefined> {
  return new Promise((r) =>
    execFile('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: dir, maxBuffer: 256 * 1024 * 1024, timeout: 120_000, windowsHide: true }, (err, out) => r(err ? undefined : String(out).split('\0').filter(Boolean)))
  )
}

function carpetaIgnorada(dir: string): Promise<boolean> {
  return new Promise((r) => execFile('git', ['check-ignore', '-q', '--', '.'], { cwd: dir, timeout: 5000, windowsHide: true }, (err) => r(!err)))
}

/** Sin git: todo menos carpetas generadas (node_modules, android, ios, build…) y ocultas pesadas. */
async function archivosSinGit(dir: string): Promise<string[]> {
  const salida: string[] = []
  const pila = ['']
  while (pila.length) {
    const rel = pila.pop()!
    for (const e of await readdir(join(dir, rel), { withFileTypes: true }).catch(() => [])) {
      const r = rel ? join(rel, e.name) : e.name
      if (e.isDirectory()) {
        if (!CARPETAS_OMITIDAS.has(e.name) && e.name !== '.git') pila.push(r)
      } else salida.push(r)
      if (salida.length > 200_000) throw new ErrorCompilacion('El proyecto tiene demasiados archivos para copiarlo (más de 200.000 sin node_modules).', 'config')
    }
  }
  return salida
}

/**
 * Copia el proyecto (desde la carpeta del lockfile, para que un monorepo instale bien) a `<trabajo>/copia`, respetando .gitignore. Las
 * carpetas android/ios que git ignora (Expo CNG) no se copian: el prebuild las genera en la copia, nunca en el proyecto del usuario.
 * Devuelve la carpeta de la app dentro de la copia.
 */
export async function copiarProyecto(ctx: ContextoMotor): Promise<{ raiz: string; app: string }> {
  const origen = resolve(ctx.carpetaProyecto, ctx.app.raizPaquetes)
  const destino = join(ctx.trabajo, 'copia')
  ctx.progreso({ fase: 'preparar' })
  ctx.terminal.linea(`Copiando el proyecto (respetando .gitignore) a la carpeta de trabajo…`)
  // Con git (y si la carpeta no está ignorada entera por un repo de más arriba), lo que vería git; si no, todo menos lo generado.
  const deGit = (await carpetaIgnorada(origen)) ? undefined : await archivosGit(origen)
  const lista = deGit?.length ? deGit : await archivosSinGit(origen)
  await mkdir(destino, { recursive: true })
  let copiados = 0
  for (const rel of lista) {
    if (ctx.senal.aborted) throw new ErrorCompilacion('Cancelada.', 'cancelada')
    const partes = rel.split(/[\\/]/)
    if (partes.includes('node_modules') || partes.includes('..')) continue
    const de = join(origen, rel)
    const a = join(destino, rel)
    const s = await lstat(de).catch(() => undefined)
    if (!s) continue // borrado y aún en el índice
    await mkdir(dirname(a), { recursive: true })
    if (s.isSymbolicLink()) {
      const objetivo = await readlink(de)
      // Solo enlaces que se queden dentro del proyecto.
      if (!resolve(dirname(de), objetivo).startsWith(origen + sep)) continue
      await symlink(objetivo, a).catch(() => undefined)
    } else if (s.isFile()) {
      await copyFile(de, a)
      if (s.mode & 0o111) await chmod(a, s.mode & 0o777)
      copiados++
    }
  }
  ctx.terminal.linea(`${copiados} archivos copiados.`)
  return { raiz: destino, app: join(destino, relative(origen, ctx.carpetaApp)) }
}

/** Instala las dependencias en la copia con el gestor del lockfile (npm ci, pnpm install --frozen-lockfile…). */
export async function instalarDependencias(ctx: ContextoMotor, raiz: string): Promise<void> {
  ctx.progreso({ fase: 'dependencias' })
  const conLock = tieneLockfile(await readdir(raiz).catch(() => [] as string[]))
  const c = comandoInstalar(ctx.app.gestor, conLock)
  await ctx.correr({ titulo: `Instalando dependencias: ${c.bin} ${c.args.join(' ')}`, bin: c.bin, args: c.args, cwd: raiz, env: { ...ctx.env, CI: '1' } })
}

/** `npx expo prebuild --platform <p>` (limpia y regenera la carpeta nativa: en la versión actual de Expo CLI es lo que hace por defecto). */
export async function prebuild(ctx: ContextoMotor, app: string, plataforma: 'android' | 'ios'): Promise<void> {
  ctx.progreso({ fase: 'prebuild' })
  await ctx.correr({ titulo: `npx expo prebuild --platform ${plataforma}`, bin: 'npx', args: ['expo', 'prebuild', '--platform', plataforma], cwd: app, env: { ...ctx.env, CI: '1', EXPO_NO_GIT_STATUS: '1' } })
}

/** El archivo más reciente con esa extensión dentro de `dir` (salidas de Gradle o xcodebuild). */
export async function buscarSalida(dir: string, extension: string): Promise<string | undefined> {
  let mejor: { ruta: string; t: number } | undefined
  const pila = [dir]
  while (pila.length) {
    const d = pila.pop()!
    for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
      const r = join(d, e.name)
      if (e.isDirectory()) {
        if (extension === '.app' && e.name.endsWith('.app')) {
          const t = (await lstat(r)).mtimeMs
          if (!mejor || t > mejor.t) mejor = { ruta: r, t }
        } else pila.push(r)
      } else if (e.name.endsWith(extension)) {
        const t = (await lstat(r)).mtimeMs
        if (!mejor || t > mejor.t) mejor = { ruta: r, t }
      }
    }
  }
  return mejor?.ruta
}

export const existeNodeModules = (dir: string): boolean => existsSync(join(dir, 'node_modules'))
