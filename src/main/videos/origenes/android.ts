import { spawn, execFile, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { analizarDispositivos, analizarTamano, ayudaEstado } from '@shared/movil'
import type { DispositivoVideo, EventoClip } from '@shared/videos'
import { analizarRangos, analizarRotacion, esValorCredencial, eventoDeGesto, LectorGetevent, rechazoCodificador, tamanosScreenrecord, tiempoEnClip, unionesEnClip, unirEventos } from '@shared/videos-eventos'
import { localizarAdb, type AccionMovil } from '../../movil'
import { cargarPathShell } from '../../core/suscripcion'
import { identidad, sigueVivo, type ProcesoRegistrado } from '../../compilaciones/procesos'
import { escribirJson, leerJson } from '../almacen'
import { infoMedio } from '../ffmpeg'
import { RegistroSensible, type OrigenGrabacion, type ResultadoGrabacion } from './tipo'

/** screenrecord tiene un tope de 180 s por archivo: se encadenan partes. */
const TOPE_PARTE_S = 180
/**
 * Retraso entre lanzar `adb shell screenrecord` y su primer fotograma (adb + arranque del codificador), más lo que tarda la app en
 * pintar la reacción. Medido el 2026-12-08 en un Redmi 25062RN2DL (Android 16, USB): `input tap` sobre una cifra de la Calculadora
 * 3 s después de lanzar la grabación; la cifra aparece en el clip normalizado 367–417 ms antes de lo que daría el reloj del PC
 * (mediana 384 ms, 5 tomas). OJO al medir: el cursor de la pantalla de la Calculadora parpadea cada 0,5 s y, con un umbral bajo,
 * se confunde con la cifra (una medición anterior dio 477 por eso). En la grabación real («Mostrar toques» activo, getevent en marcha,
 * toques por `movil_tocar`) hace falta menos: ajustado con `SOLO_TOQUES=1 pnpm e2e:videos-referencia` (470 → −167 ms, 370 → −133,
 * 300 → −33/0, 330 → −33/−67 de toque − reacción). Con 330 el anillo sale 1–2 fotogramas antes de que la app reaccione, como un dedo
 * real. Detalle y cómo repetirlo: docs/videos.md.
 */
export const RETRASO_INICIO_MS = 330
/** `input tap` termina unos ms después de inyectar el toque. */
const RETRASO_INPUT_MS = 60
/** Una parte que acaba antes de esto no llegó al tope de 180 s: el teléfono no responde o screenrecord no arranca. */
const PARTE_MINIMA_MS = 3000
/** Reintentos (con pausa) antes de dar la grabación por cortada. */
const REINTENTOS_PARTE = 3
const PAUSA_REINTENTO_MS = 1500

export async function adbBinario(): Promise<string> {
  await cargarPathShell().catch(() => undefined)
  const adb = localizarAdb()
  if (!adb) throw new Error('No encuentro adb (Android SDK Platform-Tools). Instálalo y déjalo en el PATH o en ANDROID_HOME (o indica ODESK_ADB).')
  return adb
}

export function adb(bin: string, args: string[], timeoutMs = 20_000): Promise<string> {
  return new Promise((resolver, rechazar) => {
    execFile(bin, args, { encoding: 'utf8', timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (err) return rechazar(new Error((stderr || stdout || err.message).trim().split('\n').slice(-2).join(' ')))
      resolver(stdout)
    })
  })
}

export async function dispositivosAndroid(): Promise<DispositivoVideo[]> {
  const bin = await adbBinario()
  return analizarDispositivos(await adb(bin, ['devices', '-l'])).map((d) => ({
    serie: d.serie,
    modelo: d.modelo ?? d.serie,
    estado: d.estado === 'listo' ? 'listo' : d.estado === 'sin_autorizar' ? 'no-autorizado' : d.estado === 'sin_permiso_usb' ? 'sin-permiso' : 'desconectado',
    ...(d.estado !== 'listo' ? { ayuda: ayudaEstado(d) } : {})
  }))
}

interface ApunteTelefono {
  valor: string
  /** El Odesk que está grabando con ese teléfono. */
  dueno?: ProcesoRegistrado
}

/**
 * Diario de ajustes del teléfono que se cambian al grabar (`show_touches`): se apunta el valor previo ANTES de cambiarlo, así se
 * restaura aunque la app se cierre de golpe (al arrancar, `restaurarPendientes`). Cada apunte lleva su dueño: abrir un segundo Odesk
 * (instalado + `pnpm dev`) cortaba y borraba la grabación en marcha del primero.
 */
export class DiarioAjustes {
  private cola: Promise<unknown> = Promise.resolve()

  constructor(private readonly archivo: string) {}

  private async leer(): Promise<Record<string, ApunteTelefono>> {
    const d = await leerJson<Record<string, ApunteTelefono | string>>(this.archivo, {})
    // Las versiones anteriores guardaban solo el valor.
    return Object.fromEntries(Object.entries(d).map(([k, x]) => [k, typeof x === 'string' ? { valor: x } : x]))
  }
  private cambiar(f: (d: Record<string, ApunteTelefono>) => void): Promise<void> {
    const r = this.cola.then(async () => {
      const d = await this.leer()
      f(d)
      await mkdir(dirname(this.archivo), { recursive: true })
      await escribirJson(this.archivo, d)
    })
    this.cola = r.catch(() => undefined)
    return r
  }
  async apuntar(serie: string, valor: string): Promise<void> {
    const dueno = await identidad()
    // Un apunte anterior sin restaurar conserva su valor (el de ahora ya es el cambiado).
    await this.cambiar((d) => void (d[serie] = { valor: d[serie]?.valor ?? valor, ...(dueno ? { dueno } : {}) }))
  }
  async quitar(serie: string): Promise<void> {
    await this.cambiar((d) => void delete d[serie]).catch(() => undefined)
  }
  async restaurarPendientes(): Promise<void> {
    if (!existsSync(this.archivo)) return
    const bin = await adbBinario().catch(() => undefined)
    if (!bin) return
    for (const [serie, { valor, dueno }] of Object.entries(await this.leer())) {
      if (await sigueVivo(dueno)) continue
      try {
        await adb(bin, ['-s', serie, 'shell', 'settings', 'put', 'system', 'show_touches', /^[01]$/.test(valor) ? valor : '0'], 8000)
        await this.quitar(serie)
        // La app se cerró grabando: la grabación sigue en el teléfono (hasta 180 s) y sus partes se quedan en /sdcard.
        await adb(bin, ['-s', serie, 'shell', 'pkill -2 -x screenrecord; sleep 1; rm -f /sdcard/odesk-video-*.mp4'], 8000).catch(() => undefined)
      } catch {
        // El teléfono no está: se intenta en el siguiente arranque.
      }
    }
  }
}

export interface DepsAndroid {
  diario: DiarioAjustes
  /** Acciones de `movil_*` (toques exactos de la IA). */
  observarMovil?: (cb: (a: AccionMovil) => void) => () => void
  /** Valores de las credenciales de prueba del proyecto (para difuminar si se escriben). */
  valoresSensibles: () => Promise<string[]>
}

/** Graba la pantalla completa de un Android con `adb screenrecord` (cualquier app) y registra toques (de la IA y de la persona). */
export class OrigenAndroid implements OrigenGrabacion {
  readonly tipo = 'android' as const
  private bin = ''
  private serie = ''
  private modelo = ''
  private tamano = { ancho: 0, alto: 0 }
  private tamanoGrabacion = { ancho: 0, alto: 0 }
  private inicio = 0
  private parte = 0
  private partes: string[] = []
  private uniones: number[] = []
  private proceso?: ChildProcess
  private getevent?: ChildProcess
  private deteniendo = false
  private terminoParte?: Promise<void>
  private readonly lista: EventoClip[] = []
  private readonly sensibles = new RegistroSensible()
  private dejarDeObservar?: () => void
  private valores: string[] = []
  private readonly id = Date.now().toString(36)
  private readonly avisos: string[] = []
  /** Valor de «Mostrar toques» antes de grabar; sin él (no se llegó a leer) no se toca al parar. */
  private showTouchesPrevio?: string
  private dir = '.'
  private fallosSeguidos = 0
  private cortada?: string
  private huboCorte = false
  private reintento?: ReturnType<typeof setTimeout>
  alCambio?: () => void

  constructor(
    private readonly d: DepsAndroid,
    private readonly pedida?: string
  ) {}

  private sh(args: string[], t?: number): Promise<string> {
    return adb(this.bin, ['-s', this.serie, ...args], t)
  }

  private async elegirTamano(): Promise<{ ancho: number; alto: number }> {
    for (const t of tamanosScreenrecord(this.tamano.ancho, this.tamano.alto)) {
      const salida = await this.sh(['shell', `screenrecord --time-limit 1 --size ${t.ancho}x${t.alto} /sdcard/odesk-video-prueba.mp4 2>&1; rm -f /sdcard/odesk-video-prueba.mp4`], 15_000).catch((e: Error) => e.message)
      if (!rechazoCodificador(salida)) return t
    }
    throw new Error('El codificador del teléfono no acepta ningún tamaño que conserve la proporción de la pantalla.')
  }

  async iniciar(dir: string): Promise<{ descripcion: string }> {
    this.dir = dir
    this.bin = await adbBinario()
    const lista = await dispositivosAndroid()
    const listos = lista.filter((x) => x.estado === 'listo')
    const elegido = this.pedida ? lista.find((x) => x.serie === this.pedida) : listos.length === 1 ? listos[0] : undefined
    if (!elegido && this.pedida) throw new Error(`No encuentro el teléfono «${this.pedida}» conectado por USB.`)
    if (!elegido) throw new Error(listos.length ? 'Hay varios teléfonos conectados: elige uno.' : lista.length ? `El teléfono no está listo: ${lista[0]!.ayuda ?? lista[0]!.estado}` : 'No hay ningún teléfono Android conectado por USB.')
    if (elegido.estado !== 'listo') throw new Error(elegido.ayuda ?? 'El teléfono no está listo.')
    this.serie = elegido.serie
    this.modelo = elegido.modelo
    const [wm, rot] = await Promise.all([this.sh(['shell', 'wm size']), this.sh(['shell', "dumpsys input | grep -m1 SurfaceOrientation; dumpsys window displays | grep -m1 -o 'mCurrentRotation=[A-Z_0-9]*'"]).catch(() => '')])
    const t = analizarTamano(wm) ?? { ancho: 1080, alto: 1920 }
    const rotacion = analizarRotacion(rot)
    this.tamano = rotacion % 2 ? { ancho: t.alto, alto: t.ancho } : t
    this.tamanoGrabacion = await this.elegirTamano()
    this.valores = await this.d.valoresSensibles().catch(() => [])

    // show_touches: el valor previo al diario ANTES de cambiarlo.
    // Se apunta aunque ya estuviera activado: si Odesk se cierra de golpe, al volver hay que parar la grabación y borrar sus partes.
    const previo = (await this.sh(['shell', 'settings get system show_touches']).catch(() => '0')).trim() || '0'
    await this.d.diario.apuntar(this.serie, previo)
    this.showTouchesPrevio = previo
    if (previo !== '1') {
      await this.sh(['shell', 'settings put system show_touches 1']).catch(() => this.avisos.push('No se pudo activar «Mostrar toques» (en Xiaomi hace falta «Depuración USB (ajustes de seguridad)»).'))
    }

    // Toques de la persona: getevent con el reloj alineado.
    const rangos = analizarRangos(await this.sh(['shell', 'getevent -p']).catch(() => ''))
    if (rangos) {
      const lector = new LectorGetevent(rangos, rotacion)
      this.getevent = spawn(this.bin, ['-s', this.serie, 'shell', 'getevent', '-lt'], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
      this.getevent.on('error', () => undefined)
      createInterface({ input: this.getevent.stdout! }).on('line', (l) => {
        const g = lector.alimentar(l, Date.now())
        if (g && this.inicio) this.lista.push(eventoDeGesto(g, this.inicio))
      })
    } else this.avisos.push('No se encontró el panel táctil en getevent: solo se registran los toques hechos por la IA.')

    // Toques de la IA (movil_*): coordenadas exactas.
    this.dejarDeObservar = this.d.observarMovil?.((a) => this.accion(a))
    this.partes = []
    this.siguienteParte()
    return { descripcion: `${this.modelo} · ${this.tamanoGrabacion.ancho}×${this.tamanoGrabacion.alto}` }
  }

  private siguienteParte(): void {
    const n = this.parte++
    const remoto = `/sdcard/odesk-video-${this.id}-${n}.mp4`
    this.partes.push(remoto)
    const lanzado = Date.now()
    if (n === 0) this.inicio = lanzado + RETRASO_INICIO_MS
    else this.uniones.push(lanzado + RETRASO_INICIO_MS - this.inicio)
    const p = spawn(this.bin, ['-s', this.serie, 'shell', 'screenrecord', '--time-limit', String(TOPE_PARTE_S), '--bit-rate', '16000000', '--size', `${this.tamanoGrabacion.ancho}x${this.tamanoGrabacion.alto}`, remoto], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    this.proceso = p
    this.terminoParte = new Promise((r) => {
      p.on('close', () => {
        r()
        if (this.deteniendo || this.proceso !== p) return
        // Llegó al tope de 180 s: la siguiente parte, sin pausa.
        if (Date.now() - lanzado >= PARTE_MINIMA_MS) {
          this.fallosSeguidos = 0
          this.siguienteParte()
          return this.alCambio?.()
        }
        // Acabó casi al instante: no es el tope, es que el teléfono no responde (cable desconectado) o screenrecord no arranca.
        // Antes se relanzaba sin pausa ni límite (un proceso adb tras otro). Esa parte no existe: se descuenta.
        this.partes.pop()
        if (n > 0) this.uniones.pop()
        this.parte = n
        if (++this.fallosSeguidos > REINTENTOS_PARTE) {
          this.cortada = 'La grabación se cortó: el teléfono dejó de responder (¿se desconectó el cable?). Vuelve a conectarlo y pulsa «Detener» para conservar lo grabado hasta ese momento.'
          return this.alCambio?.()
        }
        this.huboCorte = true
        this.reintento = setTimeout(() => {
          if (!this.deteniendo) this.siguienteParte()
        }, PAUSA_REINTENTO_MS)
      })
      p.on('error', () => r())
    })
  }

  numeroPartes(): number {
    return Math.max(1, this.partes.length)
  }

  problema(): string | undefined {
    return this.cortada
  }

  private accion(a: AccionMovil): void {
    if (a.serie !== this.serie || !this.inicio || !a.ancho) return
    const ms = Math.max(0, a.t - this.inicio - RETRASO_INPUT_MS)
    const nx = (v?: number): number | undefined => (v === undefined ? undefined : Math.min(1, Math.max(0, v / a.ancho)))
    const ny = (v?: number): number | undefined => (v === undefined ? undefined : Math.min(1, Math.max(0, v / a.alto)))
    if (a.tipo === 'toque') this.lista.push({ tipo: 'toque', ms, x: nx(a.x)!, y: ny(a.y)!, fuente: 'herramienta' })
    else if (a.tipo === 'deslizar') this.lista.push({ tipo: 'deslizar', ms, x: nx(a.x)!, y: ny(a.y)!, x2: nx(a.x2)!, y2: ny(a.y2)!, fuente: 'herramienta' })
    else if (a.tipo === 'tecla') this.lista.push({ tipo: 'tecla', ms, etiqueta: a.tecla ?? '', fuente: 'herramienta' })
    else if (a.tipo === 'texto-inicio') {
      // El texto NO se guarda: solo se decide si el intervalo es sensible.
      this.lista.push({ tipo: 'texto', ms, etiqueta: '‹oculto›', fuente: 'herramienta' })
      if (a.contrasena || (a.texto && esValorCredencial(a.texto, this.valores))) this.sensibles.abrir(ms)
    } else if (a.tipo === 'texto-fin') this.sensibles.cerrar(ms, a.contrasena ? 'campo de contraseña' : 'credencial de prueba')
  }

  marcar(etiqueta?: string, x?: number, y?: number): void {
    if (!this.inicio) return
    this.lista.push({ tipo: 'marcador', ms: Math.max(0, Date.now() - this.inicio), ...(etiqueta ? { etiqueta: etiqueta.slice(0, 120) } : {}), ...(x !== undefined && y !== undefined ? { x, y } : {}), fuente: 'manual' })
  }

  eventos(): EventoClip[] {
    return this.lista
  }

  private async parar(): Promise<void> {
    this.deteniendo = true
    clearTimeout(this.reintento)
    this.dejarDeObservar?.()
    // SIGINT: screenrecord cierra el MP4 bien (con SIGKILL quedaría sin índice).
    if (this.parte) await this.sh(['shell', 'pkill -2 -x screenrecord']).catch(() => undefined)
    await Promise.race([this.terminoParte, new Promise((r) => setTimeout(r, 6000))])
    this.proceso?.kill()
    this.getevent?.kill()
    await this.sh(['shell', 'pkill -x getevent']).catch(() => undefined)
    if (this.showTouchesPrevio !== undefined)
      await this.sh(['shell', `settings put system show_touches ${/^[01]$/.test(this.showTouchesPrevio) ? this.showTouchesPrevio : '0'}`])
        .then(() => this.d.diario.quitar(this.serie))
        .catch(() => this.avisos.push('No se pudo restaurar «Mostrar toques»: se reintentará al volver a abrir Odesk.'))
  }

  async detener(): Promise<ResultadoGrabacion> {
    const fin = Date.now() - this.inicio
    await this.parar()
    const archivos: string[] = []
    /** Lo que dura el archivo de cada parte (0 si no se pudo traer): para situar los eventos en el clip unido. */
    const duraciones: number[] = []
    for (const [i, remoto] of this.partes.entries()) {
      const local = join(this.dir, `parte-${i}.mp4`)
      try {
        await adb(this.bin, ['-s', this.serie, 'pull', remoto, local], 120_000)
        archivos.push(local)
        duraciones.push(await infoMedio(local).then((m) => m.duracionMs, () => 0))
      } catch (e) {
        duraciones.push(0)
        this.avisos.push(`No se pudo traer la parte ${i + 1}: ${(e as Error).message}`)
      }
      await this.sh(['shell', `rm -f ${remoto}`]).catch(() => undefined)
    }
    if (!archivos.length) throw new Error('No se pudo traer la grabación del teléfono.')
    if (this.cortada) this.avisos.push('La grabación se cortó a mitad (el teléfono dejó de responder): el clip solo tiene lo grabado hasta entonces.')
    else if (this.huboCorte) this.avisos.push('La grabación se interrumpió un momento (el teléfono dejó de responder) y siguió sola: en el clip falta ese trozo.')
    this.sensibles.cerrarTodo(fin, 'texto sensible')
    // Del reloj al clip unido: entre parte y parte hay un hueco que no está en el clip (sin esto, los toques tras la unión salían tarde).
    const inicios = [0, ...this.uniones]
    const aClip = (ms: number): number => tiempoEnClip(ms, inicios, duraciones)
    const uniones = unionesEnClip(duraciones).filter((u) => u > 0)
    return {
      archivos,
      nombre: `${this.modelo} · ${new Date().toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })}`,
      marco: 'celular',
      dispositivo: { serie: this.serie, modelo: this.modelo, anchoPantalla: this.tamano.ancho, altoPantalla: this.tamano.alto },
      eventos: unirEventos(this.lista.map((e) => ({ ...e, ms: aClip(e.ms) }))),
      sensibles: this.sensibles.lista.map((x) => ({ ...x, desdeMs: aClip(x.desdeMs), hastaMs: aClip(x.hastaMs) })),
      ...(uniones.length ? { uniones } : {}),
      avisos: this.avisos,
      revisarNegro: true
    }
  }

  async descartar(): Promise<void> {
    await this.parar()
    for (const remoto of this.partes) await this.sh(['shell', `rm -f ${remoto}`]).catch(() => undefined)
  }
}
