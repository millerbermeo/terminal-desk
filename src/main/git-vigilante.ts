import { execFile } from 'node:child_process'
import { watch, type FSWatcher } from 'node:fs'
import { join, resolve } from 'node:path'
import { VigilanteProyecto } from './historial/vigilante'

/** Archivos de la carpeta de git cuyo cambio altera lo que se ve: preparar, confirmar, cambiar de rama, traer. */
const DE_GIT = new Set(['index', 'HEAD', 'ORIG_HEAD', 'MERGE_HEAD', 'FETCH_HEAD', 'packed-refs'])
const ESPERA_MS = 300

const git = (cwd: string, args: string[]): Promise<string> =>
  new Promise((res) => execFile('git', args, { cwd, timeout: 5000, windowsHide: true }, (_err, salida) => res(String(salida))))

interface Vigilancia {
  ventanas: Set<number>
  aviso?: NodeJS.Timeout
  detener: () => void
}

/**
 * «Cambios» en tiempo real: avisa a las ventanas que lo piden cuando cambia algo en un proyecto (editado por la IA, una terminal u
 * otro editor) o en su carpeta de git. Una sola vigilancia por proyecto, compartida; se suelta cuando ya nadie la mira.
 */
export class VigilanteGit {
  private readonly proyectos = new Map<string, Vigilancia>()

  constructor(
    private readonly raiz: (proyectoId: string) => Promise<string>,
    private readonly avisar: (ventana: number, proyectoId: string) => void,
    private readonly esperaMs = ESPERA_MS
  ) {}

  async vigilar(ventana: number, proyectoId: string): Promise<void> {
    const ya = this.proyectos.get(proyectoId)
    if (ya) return void ya.ventanas.add(ventana)
    let arbol: VigilanteProyecto | undefined
    let dirGit: FSWatcher | undefined
    let detenida = false
    const v: Vigilancia = {
      ventanas: new Set([ventana]),
      detener: () => {
        detenida = true
        clearTimeout(v.aviso)
        arbol?.detener()
        dirGit?.close()
      }
    }
    this.proyectos.set(proyectoId, v)
    const cambio = (): void => {
      if (detenida) return
      clearTimeout(v.aviso)
      v.aviso = setTimeout(() => v.ventanas.forEach((w) => this.avisar(w, proyectoId)), this.esperaMs)
    }
    try {
      const raiz = await this.raiz(proyectoId)
      const carpetaGit = resolve(raiz, (await git(raiz, ['rev-parse', '--absolute-git-dir'])).trim() || join(raiz, '.git'))
      if (detenida) return
      dirGit = watch(carpetaGit, { persistent: false }, (_ev, nombre) => nombre && DE_GIT.has(nombre.toString()) && cambio())
      dirGit.on('error', () => dirGit?.close())
      arbol = new VigilanteProyecto({
        raiz,
        carpetaGit,
        debounceMs: this.esperaMs,
        alCambio: cambio,
        alGit: cambio,
        ignoradasPorGit: async (carpetas) => new Set((await git(raiz, ['-c', 'core.quotePath=false', 'check-ignore', '--', ...carpetas])).split('\n').filter(Boolean))
      })
      await arbol.iniciar()
      if (detenida) arbol.detener()
    } catch {
      // sin repositorio o sin «watches» libres: queda la relectura al volver a la ventana
    }
  }

  soltar(ventana: number, proyectoId: string): void {
    const v = this.proyectos.get(proyectoId)
    if (!v) return
    v.ventanas.delete(ventana)
    if (v.ventanas.size) return
    v.detener()
    this.proyectos.delete(proyectoId)
  }

  /** La ventana se cerró o se recargó. */
  soltarVentana(ventana: number): void {
    for (const id of [...this.proyectos.keys()]) this.soltar(ventana, id)
  }
}
