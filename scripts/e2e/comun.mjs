/**
 * Cierre común de las pruebas de punta a punta. Antes se mandaba SIGTERM, se esperaban 1,5 s fijos y se borraba el HOME temporal:
 * Electron seguía escribiendo en él mientras se cerraba (perfil, registro, sincronización…) y quedaban carpetas `/tmp/odesk-e2e-*`
 * (o el borrado fallaba con ENOTEMPTY). Además, matar con SIGKILL el lanzador `node_modules/.bin/electron` dejaba huérfano al
 * Electron real, que no recibe esa señal.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'

const dormir = (ms) => new Promise((r) => setTimeout(r, ms))
const vive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** Descendientes de un proceso (Electron real, sus procesos auxiliares, los shells de las terminales…). */
function descendientes(pid) {
  try {
    const hijos = execFileSync('pgrep', ['-P', String(pid)], { encoding: 'utf8' }).split('\n').filter(Boolean).map(Number)
    return hijos.flatMap((h) => [h, ...descendientes(h)])
  } catch {
    return [] // sin hijos (pgrep sale con 1) o sin pgrep
  }
}

/**
 * Cierra un proceso lanzado por la prueba como al salir de la app (SIGTERM; el lanzador de Electron la reenvía) y ESPERA a que
 * termine. Si en `ms` no salió, o deja descendientes vivos, los mata a la fuerza.
 */
export async function cerrarApp(proc, ms = 10_000) {
  if (!proc?.pid || proc.exitCode !== null || proc.signalCode !== null) return
  const familia = descendientes(proc.pid)
  const salida = new Promise((r) => proc.once('exit', () => r(true)))
  try {
    proc.kill('SIGTERM')
  } catch {
    /* ya terminó */
  }
  const salio = await Promise.race([salida, dormir(ms).then(() => false)])
  // los auxiliares de Electron salen con él; se les da un momento y lo que quede se mata (también si la app no salió a tiempo)
  for (let i = 0; i < 20 && familia.some(vive); i++) await dormir(100)
  for (const pid of salio ? familia : [proc.pid, ...familia]) {
    try {
      if (vive(pid)) process.kill(pid, 'SIGKILL')
    } catch {
      /* ya no está */
    }
  }
}

/** Borra la carpeta de la prueba; reintenta si algún proceso rezagado aún escribía en ella. */
export async function borrarCarpeta(dir) {
  for (let i = 0; i < 10; i++) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    } catch {
      /* se reintenta */
    }
    await dormir(300)
    if (!existsSync(dir)) return
  }
  console.warn(`No se pudo borrar ${dir}`)
}
