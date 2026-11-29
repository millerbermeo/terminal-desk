import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: {} }))
const { ESPERAR_PUERTO_Y_LANZAR } = await import('../src/main/relanzar')

const esperar = async (cond: () => boolean, ms: number): Promise<boolean> => {
  const fin = Date.now() + ms
  while (Date.now() < fin) {
    if (cond()) return true
    await new Promise((r) => setTimeout(r, 50))
  }
  return cond()
}

describe('relanzar con puerto de depuración', () => {
  it('no lanza la app nueva hasta que el puerto queda libre', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'relanzar-'))
    const marca = join(dir, 'lanzado')
    const ocupado = createServer()
    await new Promise<void>((r) => ocupado.listen(0, '127.0.0.1', () => r()))
    const puerto = (ocupado.address() as { port: number }).port
    const ayudante = execFile('node', ['-e', ESPERAR_PUERTO_Y_LANZAR, String(puerto), 'node', '-e', `require('fs').writeFileSync(${JSON.stringify(marca)}, process.env.ELECTRON_RUN_AS_NODE ?? 'sin')`], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
    })
    await new Promise((r) => setTimeout(r, 700))
    expect(existsSync(marca)).toBe(false) // el puerto sigue ocupado: espera
    await new Promise<void>((r) => ocupado.close(() => r()))
    expect(await esperar(() => existsSync(marca), 5000)).toBe(true)
    expect(readFileSync(marca, 'utf8')).toBe('sin') // el hijo arranca sin ELECTRON_RUN_AS_NODE (como Electron)
    ayudante.kill()
  })

  it.skipIf(process.platform !== 'linux' || !existsSync('/usr/bin/python3'))('cierra el socket que escucha heredado de la app (si no, el puerto nunca quedaría libre)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'relanzar-'))
    const marca = join(dir, 'lanzado')
    // Como Chromium con su socket de DevTools: un socket que escucha, heredable, que el ayudante recibe abierto. La «app» lo cierra
    // al salir a los 0,5 s; el ayudante tiene que cerrar su copia para ver el puerto libre.
    const py = [
      'import socket, subprocess, sys, time, os',
      's = socket.socket(); s.bind(("127.0.0.1", 0)); s.listen(5); os.set_inheritable(s.fileno(), True)',
      'p = subprocess.Popen(["node", "-e", sys.argv[1], str(s.getsockname()[1]), "node", "-e", sys.argv[2]], pass_fds=(s.fileno(),))',
      'time.sleep(0.5); s.close(); p.wait(timeout=20)'
    ].join('\n')
    const inicio = Date.now()
    await new Promise<void>((r, x) => execFile('python3', ['-c', py, ESPERAR_PUERTO_Y_LANZAR, `require('fs').writeFileSync(${JSON.stringify(marca)}, 'ok')`], (e) => (e ? x(e) : r())))
    expect(await esperar(() => existsSync(marca), 3000)).toBe(true)
    expect(Date.now() - inicio).toBeLessThan(8000) // sin el arreglo esperaba los 15 s del tope a su propia copia del socket
  }, 30_000)
})
