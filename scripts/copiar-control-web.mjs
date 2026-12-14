/* global process, console */
/**
 * Copia la app de control compilada para web (`terminal-desk-mobile/dist-web`, `pnpm build:web`) a `control-web/`: la que muestra
 * «Controlar otro PC» y va dentro del instalador. Se sube al repositorio porque el CI de los instaladores solo tiene este repo.
 * Uso: `pnpm control:web` (compila y copia). Repetirlo cuando cambie la app móvil, igual que `pnpm web:control` en el API.
 */
import { cpSync, existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const APP = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const origen = resolve(APP, '..', 'terminal-desk-mobile', 'dist-web')
const destino = join(APP, 'control-web')
if (!existsSync(join(origen, 'index.html'))) {
  console.error(`Falta ${origen}: ejecuta «pnpm control:web», que la compila antes de copiarla.`)
  process.exit(1)
}
rmSync(destino, { recursive: true, force: true })
cpSync(origen, destino, { recursive: true })

// Expo deja las fuentes en `assets/node_modules/`: git la ignora y electron-builder puede saltarla, y la app saldría sin sus letras.
if (existsSync(join(destino, 'assets', 'node_modules'))) {
  renameSync(join(destino, 'assets', 'node_modules'), join(destino, 'assets', 'modulos'))
  for (const f of readdirSync(destino, { recursive: true, encoding: 'utf8' })) {
    if (!/\.(js|css|html|json)$/.test(f)) continue
    const ruta = join(destino, f)
    const texto = readFileSync(ruta, 'utf8')
    if (texto.includes('/assets/node_modules/')) writeFileSync(ruta, texto.replaceAll('/assets/node_modules/', '/assets/modulos/'))
  }
}
console.log(`Copiada en ${destino}`)
