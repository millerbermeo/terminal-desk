import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * Cada `pnpm test` trabaja en su propia carpeta temporal y la borra al terminar. Muchas pruebas crean carpetas con `mkdtemp` y
 * no las borran: dejaban ~580 entradas por ejecución en /tmp (en Linux suele ser tmpfs, es decir, RAM: 1,3 GB en un día).
 * Los procesos de las pruebas heredan TMPDIR/TMP/TEMP, así que `os.tmpdir()` apunta aquí en todas.
 */
export default function prepararTemporal(): () => void {
  const dir = mkdtempSync(join(tmpdir(), 'odesk-tests-'))
  for (const v of ['TMPDIR', 'TMP', 'TEMP']) process.env[v] = dir
  return () => rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
}
