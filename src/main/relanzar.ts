import { app } from 'electron'
import { lanzar } from './plataforma'

/**
 * Espera a que el puerto (argv[1]) quede libre en 127.0.0.1 y entonces lanza argv[2..] desacoplado. Corre como Node
 * (`ELECTRON_RUN_AS_NODE=1`), así que al lanzar quita esa variable para que el hijo arranque como Electron. Tope de 60 s: los hijos que hereden el socket (servidores MCP, `npx … install`, `git`) pueden tardar en salir.
 */
export const ESPERAR_PUERTO_Y_LANZAR = [
  "const net = require('net'), fs = require('fs'), { spawn } = require('child_process')",
  'const [puerto, bin, ...args] = process.argv.slice(1)',
  // El socket de DevTools de Chromium no es close-on-exec: este ayudante lo hereda de la app (y se lo pasaría a la nueva), así que
  // el puerto nunca quedaría libre. Se cierran SOLO los sockets heredados que escuchan en ese puerto (Linux; en otros sistemas nada).
  'try {',
  "  const hex = Number(puerto).toString(16).toUpperCase().padStart(4, '0')",
  "  const nodos = new Set(['/proc/net/tcp', '/proc/net/tcp6'].flatMap((f) => { try { return fs.readFileSync(f, 'utf8').split('\\n').slice(1) } catch { return [] } }).map((l) => l.trim().split(/\\s+/)).filter((c) => c[1]?.endsWith(':' + hex) && c[3] === '0A').map((c) => c[9]))",
  "  const enlace = (fd) => { try { return fs.readlinkSync('/proc/self/fd/' + fd) } catch { return '' } }",
  "  for (const fd of fs.readdirSync('/proc/self/fd')) { const m = /^socket:\\[(\\d+)\\]$/.exec(enlace(fd)); if (m && nodos.has(m[1])) try { fs.closeSync(Number(fd)) } catch {} }",
  '} catch {}',
  'const fin = Date.now() + 60000',
  'const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE',
  "const lanzar = () => { spawn(bin, args, { detached: true, stdio: 'ignore', env }).unref(); process.exit(0) }",
  "const probar = () => { const s = net.createServer(); s.once('error', () => (Date.now() > fin ? lanzar() : setTimeout(probar, 200))); s.listen(Number(puerto), '127.0.0.1', () => s.close(lanzar)) }",
  'probar()'
].join('\n')

/**
 * Reinicia la app. Con `--remote-debugging-port` en desarrollo (pruebas e2e por CDP), `app.relaunch` arranca el proceso nuevo en
 * cuanto sale el principal, pero los hijos de Chromium del viejo (renderer, GPU, zygote) aún tienen abierto el puerto de DevTools:
 * el nuevo no puede escucharlo y Chromium no lo reintenta (la prueba ya no podía reconectar). Ahí un ayudante espera a que el puerto
 * quede libre y lanza la app. En la app instalada sigue `app.relaunch` (en AppImage, el .AppImage: `execPath` es un montaje que
 * desaparece al salir).
 */
export function relanzarApp(): void {
  const puerto = app.commandLine.getSwitchValue('remote-debugging-port')
  if (!app.isPackaged && /^\d+$/.test(puerto)) {
    lanzar(process.execPath, ['-e', ESPERAR_PUERTO_Y_LANZAR, puerto, process.execPath, ...process.argv.slice(1)], {
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
    }).unref()
  } else {
    app.relaunch(process.env.APPIMAGE ? { execPath: process.env.APPIMAGE, args: process.argv.slice(1) } : undefined)
  }
  app.exit(0)
}
