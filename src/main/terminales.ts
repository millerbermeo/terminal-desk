import { basename } from 'node:path'
import { homedir } from 'node:os'
import { existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import * as pty from 'node-pty'
import type { OpcionesTerminal } from '@shared/ipc'
import { integracionShell } from './integracion-shell'

const LIMITE_HISTORIAL = 512 * 1024 // caracteres por terminal

interface Callbacks {
  onDatos(id: string, datos: string, fin: number): void
  onSalida(id: string, codigo: number): void
  /** Se cerró a propósito (`cerrar`): no hay `onSalida`, pero quien guarda datos de esa terminal debe soltarlos. */
  onCerrada?(id: string): void
}

function shellPorDefecto(): { shell: string; args: string[] } {
  if (process.platform === 'win32') {
    return { shell: process.env.COMSPEC ?? 'powershell.exe', args: [] }
  }
  const shell = process.env.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/bash')
  return { shell, args: ['-l'] }
}

export class GestorTerminales {
  private terminales = new Map<string, pty.IPty>()
  private shells = new Map<string, string>() // nombre del shell de cada terminal
  // Lo último que mostró cada terminal: sirve para repintarla si pasa a otra ventana.
  private historial = new Map<string, { trozos: string[]; largo: number; fin: number }>()

  /** `integracion`: carpeta donde escribir los guiones de integración con el shell (sin ella, el shell arranca como siempre). */
  constructor(
    private cb: Callbacks,
    private opciones: { integracion?: string } = {}
  ) {}

  crear({ cwd, cols, rows }: OpcionesTerminal, extra?: { comando: string; env: Record<string, string> }): string {
    const id = randomUUID()
    const { shell, args: argsBase } = shellPorDefecto()
    const integracion = this.opciones.integracion ? integracionShell(shell, this.opciones.integracion) : null
    const args = integracion?.args ?? argsBase
    const dir = cwd && existsSync(cwd) ? cwd : homedir()
    const proc = pty.spawn(shell, args, {
      name: 'xterm-256color',
      cols: Math.max(cols, 2),
      rows: Math.max(rows, 1),
      cwd: dir,
      env: { ...process.env, ...integracion?.env, ...extra?.env, TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'OdeskCode' } as Record<string, string>
    })
    this.terminales.set(id, proc)
    this.shells.set(id, basename(shell).toLowerCase().replace(/\.exe$/, ''))
    // Se escribe en el shell interactivo (no se hace spawn directo) para heredar PATH/nvm/etc. y que la terminal siga viva al salir del CLI.
    if (extra?.comando) proc.write(extra.comando + '\r')
    const hist = { trozos: [] as string[], largo: 0, fin: 0 }
    this.historial.set(id, hist)
    proc.onData((d) => {
      // se guardan los trozos tal cual y se descartan los más antiguos al pasar el límite (sin copiar todo cada vez)
      hist.trozos.push(d)
      hist.largo += d.length
      hist.fin += d.length
      while (hist.largo > LIMITE_HISTORIAL && hist.trozos.length > 1) hist.largo -= hist.trozos.shift()!.length
      this.cb.onDatos(id, d, hist.fin)
    })
    proc.onExit(({ exitCode }) => {
      this.historial.delete(id)
      this.shells.delete(id)
      if (this.terminales.delete(id)) this.cb.onSalida(id, exitCode)
    })
    return id
  }

  /** Ids de las terminales vivas. */
  ids(): string[] {
    return [...this.terminales.keys()]
  }

  /** ¿Sigue vivo el proceso de esa terminal? */
  viva(id: string): boolean {
    return this.terminales.has(id)
  }

  historialDe(id: string): { texto: string; fin: number } {
    const h = this.historial.get(id)
    return { texto: h?.trozos.join('') ?? '', fin: h?.fin ?? 0 }
  }

  /** ¿Lo que está en primer plano en esa terminal es el propio shell (esperando una orden), y no un programa que la ocupa? Solo en Linux y macOS. */
  enShell(id: string): boolean {
    const proc = this.terminales.get(id)
    if (!proc || process.platform === 'win32') return false
    try {
      return basename(proc.process).toLowerCase().replace(/^-/, '') === this.shells.get(id)
    } catch {
      return false
    }
  }

  /**
   * ¿Hay un programa en primer plano (no el shell esperando una orden)? `false` si la terminal ya no existe o no se puede saber
   * (Windows): no es lo mismo que `!enShell`, que también es `false` en esos casos.
   */
  ocupada(id: string): boolean {
    const proc = this.terminales.get(id)
    if (!proc || process.platform === 'win32') return false
    try {
      return basename(proc.process).toLowerCase().replace(/^-/, '') !== this.shells.get(id)
    } catch {
      return false
    }
  }

  /** Pid del shell de la terminal (para saber si un proceso cuelga de ella). */
  pid(id: string): number | undefined {
    return this.terminales.get(id)?.pid
  }

  escribir(id: string, datos: string): void {
    this.terminales.get(id)?.write(datos)
  }

  redimensionar(id: string, cols: number, rows: number): void {
    if (cols < 2 || rows < 1) return
    try {
      this.terminales.get(id)?.resize(cols, rows)
    } catch {
      // el proceso ya terminó
    }
  }

  cerrar(id: string): void {
    const proc = this.terminales.get(id)
    if (!proc) return
    this.terminales.delete(id)
    this.historial.delete(id)
    this.shells.delete(id)
    this.matar(proc)
    this.cb.onCerrada?.(id)
  }

  cerrarTodas(): void {
    for (const proc of this.terminales.values()) this.matar(proc)
    this.terminales.clear()
    this.historial.clear()
    this.shells.clear()
  }

  private matar(proc: pty.IPty): void {
    try {
      proc.kill() // SIGHUP al grupo de sesión del pty en POSIX
    } catch {
      // ya terminado
    }
    if (process.platform === 'win32') return
    // Si el shell ignora SIGHUP, asegurar con SIGKILL.
    const pid = proc.pid
    setTimeout(() => {
      try {
        process.kill(pid, 0)
        process.kill(pid, 'SIGKILL')
      } catch {
        // ya no existe
      }
    }, 1000).unref()
  }
}
