import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { chmod, mkdir, rename, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { SERVIDOR_MCP } from '@shared/herramientas-odesk'
import { DIR } from '../../proyectos'
import type { ServidorMcpConfig } from '../mcp/config'

let raizApp = process.cwd()
let dirDatos = DIR

/** La app indica dónde está (para localizar `out/main/mcp-tareas.js`) y dónde guarda sus datos. */
export function configurarMcpTareas(opciones: { raizApp: string; dirDatos: string }): void {
  raizApp = opciones.raizApp
  dirDatos = opciones.dirDatos
}

/** Ruta del servidor MCP ya compilado (`out/main/mcp-tareas.js`), preferentemente la copia fuera del asar. */
export function rutaServidorMcp(): string | undefined {
  const candidatas = [join(raizApp, 'out', 'main', 'mcp-tareas.js'), join(__dirname, 'mcp-tareas.js'), join(__dirname, '..', 'mcp-tareas.js')]
  for (const c of candidatas) {
    const fuera = c.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1')
    if (fuera !== c && existsSync(fuera)) return fuera
    if (existsSync(c)) return c
  }
  return undefined
}

export interface ConfigMcpTareas {
  mcpServers: Record<string, { command: string; args: string[]; env: Record<string, string>; cwd?: string }>
}

/** Cómo lanzar el servidor: el propio Electron como Node (no hace falta tener Node instalado). */
export function configMcpTareas(proyectoId?: string, marcaAutonomo?: string): ConfigMcpTareas | undefined {
  const script = rutaServidorMcp()
  if (!script) return undefined
  return {
    mcpServers: {
      [SERVIDOR_MCP]: {
        command: process.execPath,
        args: [script],
        env: { ELECTRON_RUN_AS_NODE: '1', ODESK_DIR: dirDatos, ...(proyectoId ? { ODESK_PROYECTO_ID: proyectoId } : {}), ...(marcaAutonomo ? { ODESK_AUTONOMO: marcaAutonomo } : {}) }
      }
    }
  }
}

/** Servidores externos (Playwright de serie + los de `mcp.json`) que se suman al `--mcp-config` del CLI; los deshabilitados y el nombre reservado se omiten. */
export function servidoresExternos(servidores: Record<string, ServidorMcpConfig>): Record<string, ServidorMcpConfig> {
  return Object.fromEntries(Object.entries(servidores).filter(([nombre, s]) => !s.deshabilitado && nombre !== SERVIDOR_MCP))
}

/**
 * Lanzador con `cwd`: el CLI de Claude Code ignora `cwd` en los servidores stdio de `--mcp-config` (probado: arrancan en la carpeta
 * del proyecto). Este guion de Node se cambia a la carpeta pedida y ejecuta el comando con la misma entrada/salida; reenvía las
 * señales y sale con el mismo código. En Windows `npx`/`pnpm` son `.cmd` y hace falta el shell (argumentos entre comillas).
 */
export const LANZADOR_CWD = [
  "const { spawn } = require('child_process')",
  'const [dir, cmd, ...args] = process.argv.slice(1)',
  'process.chdir(dir)',
  "const win = process.platform === 'win32'",
  "const q = (a) => (/[\\s\"&|<>^]/.test(a) ? '\"' + a.replace(/\"/g, '\"\"') + '\"' : a)",
  "const h = win ? spawn([cmd, ...args].map(q).join(' '), { stdio: 'inherit', shell: true, windowsHide: true }) : spawn(cmd, args, { stdio: 'inherit' })",
  "h.on('error', (e) => { console.error(String(e)); process.exit(1) })",
  "h.on('exit', (c, s) => process.exit(c ?? (s ? 1 : 0)))",
  "for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(s, () => h.kill(s))"
].join('\n')

/** Entrada de `mcpServers` para el CLI; con `cwd`, envuelta en `LANZADOR_CWD` (el CLI no lo aplica por su cuenta). */
export function entradaCli(s: ServidorMcpConfig): { command: string; args: string[]; env: Record<string, string> } {
  if (!s.cwd) return { command: s.comando, args: s.args, env: s.env }
  return { command: 'node', args: ['-e', LANZADOR_CWD, s.cwd, s.comando, ...s.args], env: s.env }
}

/** Archivo de configuración para `claude --mcp-config` (el nombre lleva el hash del contenido: inmutable, varias sesiones no se pisan). */
export async function archivoMcpTareas(proyectoId?: string, externos: Record<string, ServidorMcpConfig> = {}, marcaAutonomo?: string): Promise<string | undefined> {
  const base = configMcpTareas(proyectoId, marcaAutonomo)?.mcpServers ?? {}
  if (Object.keys(base).length === 0 && Object.keys(externos).length === 0) return undefined
  const config: ConfigMcpTareas = {
    mcpServers: {
      ...Object.fromEntries(Object.entries(externos).map(([n, s]) => [n, entradaCli(s)])),
      ...base
    }
  }
  const contenido = JSON.stringify(config, null, 2) + '\n'
  const archivo = join(dirDatos, 'mcp', `tareas-${createHash('sha1').update(contenido).digest('hex').slice(0, 10)}.json`)
  // Solo para su dueño: lleva la marca de «Autónomo» y el entorno de los servidores de `mcp.json` (tokens), que es 0600.
  // También se corrigen la carpeta y el archivo que dejaron versiones anteriores (0775/0664).
  const carpeta = join(archivo, '..')
  await mkdir(carpeta, { recursive: true, mode: 0o700 })
  await chmod(carpeta, 0o700).catch(() => undefined)
  try {
    await stat(archivo)
    await chmod(archivo, 0o600).catch(() => undefined)
    return archivo
  } catch {
    /* hay que crearlo */
  }
  const tmp = `${archivo}.${process.pid}.tmp`
  await writeFile(tmp, contenido, { encoding: 'utf8', mode: 0o600 })
  await rename(tmp, archivo)
  return archivo
}
