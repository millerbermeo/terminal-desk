import { createHash } from 'node:crypto'
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { DIR } from '../../proyectos'
import { moduloAjuste } from './navegador-ajuste'
import { dirNavegadorSesion, dirSalidaSesion } from './navegador-sesion'

const ARCHIVO = join(DIR, 'mcp.json')

const ServidorSchema = z.object({
  comando: z.string().min(1),
  args: z.array(z.string()).default([]),
  env: z.record(z.string(), z.string()).default({}),
  cwd: z.string().optional(),
  deshabilitado: z.boolean().default(false),
  /** Riesgo asignado a TODAS las herramientas del servidor (no se puede saber lo que hacen). */
  riesgo: z.enum(['lectura', 'escritura', 'ejecucion']).default('ejecucion')
})

export const ConfigMcpSchema = z.object({
  servidores: z.record(z.string().regex(/^[a-zA-Z0-9_-]{1,32}$/), ServidorSchema).default({})
})

export type ServidorMcpConfig = z.infer<typeof ServidorSchema>
export type ConfigMcp = z.infer<typeof ConfigMcpSchema>

export function analizarConfigMcp(crudo: unknown): ConfigMcp {
  return ConfigMcpSchema.parse(crudo)
}

/**
 * Servidores que Odesk Code trae de serie para todos los proyectos. Lo que el usuario declare en mcp.json con el mismo nombre
 * manda (para cambiar los args o apagarlo: `"playwright": { "comando": "npx", "deshabilitado": true }`).
 */
const SERVIDORES_DE_SERIE: Record<string, ServidorMcpConfig> = {
  // Navegador controlado por la IA (pruebas de UI, capturas, scraping), con ventana visible: se ve en directo lo que hace. `--isolated`:
  // cada sesión lanza su propio Chromium con perfil temporal, así varias conversaciones pueden usarlo a la vez sin chocar por el perfil.
  // (El navegador integrado de Odesk tiene además sus propias herramientas `navegador_*` en el servidor «odesk».)
  // «escritura»: en suscripción se permite desde «Aceptar ediciones» (en «Preguntar» no hay quien confirme); en modo API sigue pidiendo confirmación.
  playwright: { comando: 'npx', args: ['-y', '@playwright/mcp@latest', '--isolated'], env: {}, deshabilitado: false, riesgo: 'escritura' },
  // Chrome DevTools sobre el MISMO navegador que abre Playwright (ver `navegadorCompartido`): consola, red (peticiones, respuestas,
  // códigos), DOM, rendimiento. No lanza Chrome propio: se conecta por CDP al Chromium de Playwright de esa conversación.
  'chrome-devtools': { comando: 'npx', args: ['-y', 'chrome-devtools-mcp@latest', '--no-usage-statistics'], env: {}, deshabilitado: false, riesgo: 'escritura' }
}

const PUERTO_BASE = 20_000
const PUERTOS = 10_000

/** Puerto CDP estable por conversación (cambiarlo relanzaría el proceso persistente del CLI en cada mensaje). */
export function puertoNavegador(clave: string): number {
  return PUERTO_BASE + (createHash('sha1').update(clave).digest().readUInt32BE(0) % PUERTOS)
}

const mismosArgs = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i])

/** Tope de lo que guarda Playwright por conversación: al pasarlo borra él mismo lo más viejo. */
export const MAX_SALIDA_PLAYWRIGHT = 64 * 1024 * 1024

/**
 * Prepara el Playwright de serie de una conversación (`clave`):
 * - Todo lo que genera (capturas, snapshots, logs, PDFs) va a `~/.odesk-agent/navegador/<clave>/salida/` (`navegador-sesion.ts`), nunca
 *   al proyecto: `outputDir` para los nombres automáticos y `cwd` del servidor para los explícitos («header.png»), que Playwright
 *   resuelve contra su directorio de trabajo. Rutas absolutas en sus respuestas para que el modelo pueda leerlas con `Read`.
 * - Une Playwright y Chrome DevTools en un solo navegador: el Chromium de Playwright abre además un puerto de depuración (solo
 *   127.0.0.1) y chrome-devtools-mcp se conecta a él (`--browserUrl`). La conexión es perezosa: hasta que Playwright abre una página,
 *   las herramientas de DevTools responden «Could not connect to Chrome».
 * - Sesiones guardadas (`sesiones-navegador.ts`): con `estado`, el Chromium arranca con esas cookies. El puerto de depuración se abre
 *   siempre (aunque DevTools esté apagado) porque Odesk lee por él las cookies para guardarlas.
 * - La página se adapta a la ventana: el tamaño que fija `browser_resize` se suelta al acabar el turno (`navegador-ajuste.ts`).
 * Solo si son los de serie (sin args propios en mcp.json).
 */
export async function navegadorCompartido(
  servidores: Record<string, ServidorMcpConfig>,
  clave: string,
  dir: string = DIR,
  estado?: string
): Promise<Record<string, ServidorMcpConfig>> {
  const pw = servidores.playwright
  const dt = servidores['chrome-devtools']
  if (!pw || pw.deshabilitado || pw.cwd || !mismosArgs(pw.args, SERVIDORES_DE_SERIE.playwright!.args)) return servidores
  const unir = !!dt && !dt.deshabilitado && mismosArgs(dt.args, SERVIDORES_DE_SERIE['chrome-devtools']!.args)
  const puerto = puertoNavegador(clave)
  const salida = dirSalidaSesion(clave, dir)
  const archivo = join(dirNavegadorSesion(clave, dir), 'playwright.json')
  const config = {
    browser: {
      launchOptions: { args: [`--remote-debugging-port=${puerto}`, '--remote-debugging-address=127.0.0.1'] },
      ...(estado ? { contextOptions: { storageState: estado } } : {}),
      initPage: [await moduloAjuste(clave, dir)]
    },
    outputDir: salida,
    outputMaxSize: MAX_SALIDA_PLAYWRIGHT,
    filePaths: 'absolute',
    // Con el cwd en la carpeta de la conversación, sin esto no podría subir (browser_file_upload) archivos del proyecto.
    allowUnrestrictedFileAccess: true
  }
  await mkdir(salida, { recursive: true })
  const contenido = JSON.stringify(config, null, 2) + '\n'
  if ((await readFile(archivo, 'utf8').catch(() => '')) !== contenido) {
    const tmp = `${archivo}.${process.pid}.tmp`
    await writeFile(tmp, contenido, 'utf8')
    await rename(tmp, archivo)
  }
  return {
    ...servidores,
    playwright: { ...pw, args: [...pw.args, '--config', archivo], cwd: salida },
    ...(unir ? { 'chrome-devtools': { ...dt!, args: [...dt!.args, '--browserUrl', `http://127.0.0.1:${puerto}`] } } : {})
  }
}

export function conServidoresDeSerie(config: ConfigMcp): ConfigMcp {
  return { servidores: { ...SERVIDORES_DE_SERIE, ...config.servidores } }
}

/** Lee ~/.odesk-agent/mcp.json (+ servidores de serie); si no existe lo crea vacío (0600: `env` puede llevar claves). */
export async function leerConfigMcp(): Promise<ConfigMcp> {
  try {
    return conServidoresDeSerie(analizarConfigMcp(JSON.parse(await readFile(ARCHIVO, 'utf8'))))
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`mcp.json inválido: ${(err as Error).message}`, { cause: err })
    const vacia = analizarConfigMcp({})
    await mkdir(DIR, { recursive: true })
    await writeFile(ARCHIVO, JSON.stringify(vacia, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
    if (process.platform !== 'win32') await chmod(ARCHIVO, 0o600)
    return conServidoresDeSerie(vacia)
  }
}
