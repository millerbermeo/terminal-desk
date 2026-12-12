import { execFile } from 'node:child_process'
import { existsSync, unlinkSync } from 'node:fs'
import { chmod, mkdir, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { HOST_NATIVO_CHROME } from '@shared/chrome'

/**
 * Emparejamiento automático de la extensión por *native messaging*.
 *
 * Odesk deja en una carpeta compartida por todos sus procesos (instalado y `pnpm dev`) un archivo `odesk-<puerto>.json` con el puerto
 * de su puente y un secreto de esta ejecución, y registra en cada navegador Chromium un host nativo (`HOST_NATIVO_CHROME`) cuyo
 * manifiesto solo admite las extensiones oficiales (`allowed_origins`; lo comprueba el navegador, no se puede falsear). Cuando la
 * extensión no tiene token, le pide al host la lista de Odesk abiertos y se empareja con el secreto, sin código.
 *
 * El host es un script sin dependencias (sh en Linux/macOS; .bat + PowerShell en Windows): no depende de la ruta del ejecutable de
 * Odesk, que en AppImage cambia en cada arranque. Ignora lo que le manda la extensión y responde un solo mensaje:
 * `{ odesks: [{ puerto, secreto }] }` (longitud de 4 bytes little-endian + JSON, el formato de native messaging).
 */

export const ARCHIVO_HOST = 'odesk-chrome-host'

/** Dónde se registra el host en un navegador: carpeta `NativeMessagingHosts` (Linux/macOS) o clave del registro (Windows). */
export interface DestinoNativo {
  navegador: string
  carpeta?: string
  registro?: string
}

type Entorno = Record<string, string | undefined>

/** Carpeta compartida con el host, los secretos y el manifiesto. */
export function carpetaNativa(plataforma: NodeJS.Platform = process.platform, home = homedir(), env: Entorno = process.env): string {
  if (plataforma === 'win32') return join(env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'odesk-chrome')
  if (plataforma === 'darwin') return join(home, 'Library', 'Application Support', 'odesk-chrome')
  return join(env.XDG_CONFIG_HOME || join(home, '.config'), 'odesk-chrome')
}

/** Navegadores Chromium conocidos y dónde busca cada uno los hosts nativos del usuario. */
export function destinosNativos(plataforma: NodeJS.Platform = process.platform, home = homedir(), env: Entorno = process.env): DestinoNativo[] {
  if (plataforma === 'win32') {
    const clave = (ruta: string): string => `HKCU\\Software\\${ruta}\\NativeMessagingHosts\\${HOST_NATIVO_CHROME}`
    return [
      { navegador: 'Chrome', registro: clave('Google\\Chrome') },
      { navegador: 'Chromium', registro: clave('Chromium') },
      { navegador: 'Edge', registro: clave('Microsoft\\Edge') },
      { navegador: 'Brave', registro: clave('BraveSoftware\\Brave-Browser') }
    ]
  }
  const base = plataforma === 'darwin' ? join(home, 'Library', 'Application Support') : env.XDG_CONFIG_HOME || join(home, '.config')
  const perfiles: [string, string][] =
    plataforma === 'darwin'
      ? [
          ['Chrome', 'Google/Chrome'],
          ['Chrome Beta', 'Google/Chrome Beta'],
          ['Chromium', 'Chromium'],
          ['Brave', 'BraveSoftware/Brave-Browser'],
          ['Edge', 'Microsoft Edge'],
          ['Vivaldi', 'Vivaldi']
        ]
      : [
          ['Chrome', 'google-chrome'],
          ['Chrome Beta', 'google-chrome-beta'],
          ['Chrome Dev', 'google-chrome-unstable'],
          ['Chromium', 'chromium'],
          ['Brave', 'BraveSoftware/Brave-Browser'],
          ['Edge', 'microsoft-edge'],
          ['Vivaldi', 'vivaldi']
        ]
  return perfiles.map(([navegador, d]) => ({ navegador, carpeta: join(base, d, 'NativeMessagingHosts') }))
}

/** Script del host para Linux/macOS: une los `odesk-*.json` de la carpeta y los escribe con la cabecera de longitud. */
export function scriptSh(carpeta: string): string {
  const q = `'${carpeta.replace(/'/g, `'\\''`)}'`
  return `#!/bin/sh
# Host nativo de Odesk Code para su extensión de Chrome (lo genera Odesk; se reescribe en cada arranque).
# Responde una vez con los Odesk abiertos en este equipo: {"odesks":[{"puerto":…,"secreto":…}]}.
DIR=${q}
lista=''
for f in "$DIR"/odesk-*.json; do
  [ -f "$f" ] || continue
  linea=$(cat "$f")
  lista="$lista\${lista:+,}$linea"
done
json="{\\"odesks\\":[$lista]}"
n=$(printf '%s' "$json" | wc -c | tr -d ' ')
printf "$(printf '\\\\%03o\\\\%03o\\\\%03o\\\\%03o' $((n & 255)) $((n >> 8 & 255)) $((n >> 16 & 255)) $((n >> 24 & 255)))"
printf '%s' "$json"
`
}

/** Script del host para Windows (lo lanza el .bat). */
export function scriptPs1(carpeta: string): string {
  return `# Host nativo de Odesk Code para su extensión de Chrome (lo genera Odesk; se reescribe en cada arranque).
$dir = '${carpeta.replace(/'/g, "''")}'
$lista = @(Get-ChildItem -LiteralPath $dir -Filter 'odesk-*.json' -File -ErrorAction SilentlyContinue | ForEach-Object { [IO.File]::ReadAllText($_.FullName).Trim() })
$bytes = [Text.Encoding]::UTF8.GetBytes('{"odesks":[' + ($lista -join ',') + ']}')
$salida = [Console]::OpenStandardOutput()
$salida.Write([BitConverter]::GetBytes([int32]$bytes.Length), 0, 4)
$salida.Write($bytes, 0, $bytes.Length)
$salida.Flush()
`
}

export const scriptBat = (): string => `@echo off\r\npowershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%~dp0${ARCHIVO_HOST}.ps1"\r\n`

export function manifiestoHost(ruta: string, ids: readonly string[]): string {
  return JSON.stringify(
    { name: HOST_NATIVO_CHROME, description: 'Odesk Code: emparejamiento automático de la extensión de Chrome', path: ruta, type: 'stdio', allowed_origins: ids.map((id) => `chrome-extension://${id}/`) },
    null,
    2
  )
}

async function escribir(ruta: string, contenido: string, modo: number): Promise<void> {
  await mkdir(dirname(ruta), { recursive: true, mode: 0o700 })
  const tmp = `${ruta}.${process.pid}.tmp`
  await writeFile(tmp, contenido, { mode: modo })
  await rename(tmp, ruta)
  await chmod(ruta, modo).catch(() => undefined)
}

const reg = (args: string[]): Promise<void> => new Promise((r, x) => execFile('reg.exe', args, { windowsHide: true }, (e) => (e ? x(e) : r())))

/**
 * Escribe el host y su manifiesto en `carpeta` y lo registra en los navegadores de `destinos` (en Linux/macOS, solo en los que tienen
 * perfil: la carpeta del navegador ya existe). Devuelve los navegadores en los que quedó registrado. No lanza.
 */
export async function instalarHostNativo(o: { carpeta: string; ids: readonly string[]; destinos: DestinoNativo[]; plataforma?: NodeJS.Platform }): Promise<string[]> {
  const win = (o.plataforma ?? process.platform) === 'win32'
  const ejecutable = join(o.carpeta, win ? `${ARCHIVO_HOST}.bat` : `${ARCHIVO_HOST}.sh`)
  const manifiesto = manifiestoHost(ejecutable, o.ids)
  const hechos: string[] = []
  try {
    if (win) {
      await escribir(join(o.carpeta, `${ARCHIVO_HOST}.ps1`), scriptPs1(o.carpeta), 0o600)
      await escribir(ejecutable, scriptBat(), 0o600)
    } else await escribir(ejecutable, scriptSh(o.carpeta), 0o700)
    await escribir(join(o.carpeta, `${HOST_NATIVO_CHROME}.json`), manifiesto, 0o600)
  } catch {
    return hechos
  }
  for (const d of o.destinos) {
    try {
      if (d.registro) {
        await reg(['add', d.registro, '/ve', '/t', 'REG_SZ', '/d', join(o.carpeta, `${HOST_NATIVO_CHROME}.json`), '/f'])
      } else if (d.carpeta) {
        if (!existsSync(dirname(d.carpeta))) continue
        await escribir(join(d.carpeta, `${HOST_NATIVO_CHROME}.json`), manifiesto, 0o644)
      } else continue
      if (!hechos.includes(d.navegador)) hechos.push(d.navegador)
    } catch {
      // ese navegador no: los demás sí
    }
  }
  return hechos
}

const archivoSecreto = (carpeta: string, puerto: number): string => join(carpeta, `odesk-${puerto}.json`)

/** Publica el puerto y el secreto de este Odesk para el host (solo legible por el usuario). */
export function publicarSecreto(carpeta: string, puerto: number, secreto: string): Promise<void> {
  return escribir(archivoSecreto(carpeta, puerto), JSON.stringify({ puerto, secreto }), 0o600)
}

/** Lo retira al cerrar (síncrono: se llama desde `will-quit`). */
export function retirarSecreto(carpeta: string, puerto: number): void {
  try {
    unlinkSync(archivoSecreto(carpeta, puerto))
  } catch {
    // ya no estaba
  }
}
