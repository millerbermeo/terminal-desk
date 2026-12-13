import { execFile } from 'node:child_process'
import { readdir, readFile } from 'node:fs/promises'
import { uptime } from 'node:os'

/**
 * Procesos que lanza una compilación (Gradle, sus daemons, Metro, Java…). Se registran por PID + hora de inicio mientras corre la
 * compilación (para no confundir un PID reutilizado) y, al terminar o al arrancar Odesk tras un cierre de golpe, se matan SOLO esos:
 * nunca procesos ajenos. En Linux además se exige la marca `ODESK_COMPILACION=<id>` en su entorno (la heredan todos los hijos).
 */

export const VARIABLE_MARCA = 'ODESK_COMPILACION'

export interface ProcesoRegistrado {
  pid: number
  /** Hora de inicio tal como la da el sistema (ticks en Linux, texto de `ps` en macOS). */
  inicio: string
  nombre?: string
}

interface InfoProceso {
  pid: number
  ppid: number
  inicio: string
  nombre: string
}

const WINDOWS = process.platform === 'win32'
const LINUX = process.platform === 'linux'

async function procesosLinux(): Promise<InfoProceso[]> {
  const lista: InfoProceso[] = []
  for (const d of await readdir('/proc').catch(() => [] as string[])) {
    if (!/^\d+$/.test(d)) continue
    const stat = await readFile(`/proc/${d}/stat`, 'utf8').catch(() => '')
    // pid (comm) estado ppid … ; el nombre puede tener espacios y paréntesis: se corta por el último «)»
    const cierre = stat.lastIndexOf(')')
    if (cierre < 0) continue
    const campos = stat.slice(cierre + 2).split(' ')
    lista.push({ pid: Number(d), ppid: Number(campos[1]), inicio: campos[19] ?? '', nombre: stat.slice(stat.indexOf('(') + 1, cierre) })
  }
  return lista
}

function procesosPs(): Promise<InfoProceso[]> {
  return new Promise((resolver) => {
    execFile('ps', ['-A', '-o', 'pid=,ppid=,lstart=,comm='], { maxBuffer: 16 * 1024 * 1024, timeout: 10_000 }, (err, salida) => {
      if (err) return resolver([])
      const lista: InfoProceso[] = []
      for (const l of String(salida).split('\n')) {
        const m = /^\s*(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]+\s+\d{4})\s+(.*)$/.exec(l)
        if (m) lista.push({ pid: Number(m[1]), ppid: Number(m[2]), inicio: m[3]!.replace(/\s+/g, ' '), nombre: m[4]!.split('/').pop() ?? '' })
      }
      resolver(lista)
    })
  })
}

export const listarProcesos = (): Promise<InfoProceso[]> => (WINDOWS ? Promise.resolve([]) : LINUX ? procesosLinux() : procesosPs())

/** Minuto en que arrancó el equipo. */
const minutoArranque = (): number => Math.round((Date.now() / 1000 - uptime()) / 60)

/**
 * Un proceso vivo con su hora de inicio (para no confundir un PID reutilizado). Windows no da la hora sin lanzar otro programa: ahí se
 * guarda el arranque del equipo, que basta para descartar los PID de antes de reiniciar.
 */
export async function identidad(pid: number = process.pid): Promise<ProcesoRegistrado | undefined> {
  if (WINDOWS) return vive(pid) ? { pid, inicio: `equipo-${minutoArranque()}` } : undefined
  const p = (await listarProcesos()).find((x) => x.pid === pid)
  return p ? { pid: p.pid, inicio: p.inicio } : undefined
}

/** ¿Sigue vivo ese mismo proceso? */
export async function sigueVivo(p: ProcesoRegistrado | undefined): Promise<boolean> {
  if (!p) return false
  const ahora = await identidad(p.pid)
  if (!ahora) return false
  if (!WINDOWS) return ahora.inicio === p.inicio
  return Math.abs(Number(ahora.inicio.slice(7)) - Number(p.inicio.slice(7))) <= 2
}

/** Descendientes (hijos, nietos…) de `raiz`, sin incluirla. */
export function descendientes(lista: readonly InfoProceso[], raiz: number): InfoProceso[] {
  const hijos = new Map<number, InfoProceso[]>()
  for (const p of lista) hijos.set(p.ppid, [...(hijos.get(p.ppid) ?? []), p])
  const salida: InfoProceso[] = []
  const pendientes = [raiz]
  const vistos = new Set<number>([raiz])
  while (pendientes.length) {
    for (const h of hijos.get(pendientes.pop()!) ?? []) {
      if (vistos.has(h.pid)) continue
      vistos.add(h.pid)
      salida.push(h)
      pendientes.push(h.pid)
    }
  }
  return salida
}

/** ¿Lleva el proceso la marca de esta compilación en su entorno? Solo se puede saber en Linux; en el resto, `undefined`. */
export async function tieneMarca(pid: number, id: string): Promise<boolean | undefined> {
  if (!LINUX) return undefined
  const env = await readFile(`/proc/${pid}/environ`, 'latin1').catch(() => undefined)
  if (env === undefined) return false
  return env.split('\0').includes(`${VARIABLE_MARCA}=${id}`)
}

/** Procesos vivos que llevan la marca de esa compilación (solo Linux): huérfanos que ya no cuelgan de la pty. */
export async function conMarca(id: string): Promise<InfoProceso[]> {
  if (!LINUX) return []
  const salida: InfoProceso[] = []
  for (const p of await procesosLinux()) if (p.pid !== process.pid && (await tieneMarca(p.pid, id))) salida.push(p)
  return salida
}

const vive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** De los registrados, los que siguen vivos y son el mismo proceso (mismo inicio y, en Linux, con la marca). */
export async function registradosVivos(registrados: readonly ProcesoRegistrado[], id: string): Promise<ProcesoRegistrado[]> {
  if (WINDOWS || !registrados.length) return []
  const actuales = new Map((await listarProcesos()).map((p) => [p.pid, p]))
  const salida: ProcesoRegistrado[] = []
  for (const r of registrados) {
    const p = actuales.get(r.pid)
    if (!p || p.inicio !== r.inicio || !vive(r.pid)) continue
    if ((await tieneMarca(r.pid, id)) === false) continue
    salida.push(r)
  }
  return salida
}

const espera = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

function senal(pid: number, s: NodeJS.Signals): void {
  try {
    process.kill(pid, s)
  } catch {
    // ya terminó
  }
}

/**
 * Mata el árbol de la pty (grupo de procesos en Unix: node-pty la abre en su propia sesión, así que su pgid es su pid; `taskkill /T /F` en
 * Windows) y los procesos registrados de la compilación: SIGTERM, y SIGKILL a los que sigan tras `graciaMs`.
 */
export async function matarArbol(pidRaiz: number | undefined, registrados: readonly ProcesoRegistrado[], id: string, graciaMs = 3000): Promise<number> {
  if (WINDOWS) {
    if (pidRaiz) await new Promise<void>((r) => execFile('taskkill', ['/PID', String(pidRaiz), '/T', '/F'], { windowsHide: true }, () => r()))
    for (const p of registrados) await new Promise<void>((r) => execFile('taskkill', ['/PID', String(p.pid), '/T', '/F'], { windowsHide: true }, () => r()))
    return registrados.length
  }
  const vivos = await registradosVivos(registrados, id)
  const huerfanos = (await conMarca(id)).filter((p) => !vivos.some((v) => v.pid === p.pid))
  const objetivo = [...vivos.map((v) => v.pid), ...huerfanos.map((h) => h.pid)]
  if (pidRaiz && vive(pidRaiz)) senal(-pidRaiz, 'SIGTERM')
  for (const pid of objetivo) senal(pid, 'SIGTERM')
  if (pidRaiz || objetivo.length) {
    const limite = Date.now() + graciaMs
    while (Date.now() < limite && [pidRaiz ?? 0, ...objetivo].some((p) => p > 0 && vive(p))) await espera(150)
  }
  if (pidRaiz && vive(pidRaiz)) senal(-pidRaiz, 'SIGKILL')
  for (const pid of objetivo) if (vive(pid)) senal(pid, 'SIGKILL')
  return objetivo.length
}
