import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { MAX_FALLOS_PIN, pinValido, type EstadoPin, type ResultadoPin } from '@shared/pin'

/** En la carpeta de datos: personal (cada cuenta tiene el suyo y se aparta con su perfil). */
export const ARCHIVO_PIN = 'pin.json'
/** Marca de un solo uso: el reinicio por cambio de cuenta hecho con la app desbloqueada no vuelve a pedir el PIN. */
export const ARCHIVO_REINICIO = 'pin-reinicio.json'
export const VIGENCIA_REINICIO_MS = 2 * 60_000

interface Archivo {
  version: 1
  sal: string
  hash: string
  fallos: number
}

type Resultado = ResultadoPin & { agotado?: boolean }

const derivar = (pin: string, sal: Buffer): Promise<Buffer> =>
  new Promise((res, rej) => scrypt(pin, sal, 32, (err, clave) => (err ? rej(err) : res(clave))))

async function escribir(ruta: string, valor: unknown): Promise<void> {
  const tmp = `${ruta}.${process.pid}.tmp`
  await writeFile(tmp, JSON.stringify(valor) + '\n', { encoding: 'utf8', mode: 0o600 })
  await rename(tmp, ruta)
}

/**
 * PIN local de inicio (opcional). Solo guarda la sal y el hash scrypt del PIN (`pin.json`, 0600). Si está bloqueado o no vive en
 * la memoria del proceso: cada arranque empieza bloqueado; entrar con la contraseña (o Google) lo abre; cerrar la sesión lo vuelve a
 * bloquear, así entrar luego en una cuenta guardada sin contraseña pide su PIN. Tras `MAX_FALLOS_PIN` fallos seguidos (también al
 * cambiarlo o quitarlo) devuelve `agotado` y quien llama cierra la sesión.
 */
export class PinLocal {
  private bloqueado = true
  /** En esta ejecución se entró con la contraseña: cambiar o quitar el PIN no pide el actual. */
  private porContrasena = false
  private cola: Promise<unknown> = Promise.resolve()
  private readonly inicio: Promise<void>

  constructor(
    private readonly dir: string,
    private readonly ahora: () => number = Date.now
  ) {
    this.inicio = this.revisarMarca()
  }

  private get ruta(): string {
    return join(this.dir, ARCHIVO_PIN)
  }

  private async revisarMarca(): Promise<void> {
    const ruta = join(this.dir, ARCHIVO_REINICIO)
    try {
      const m = JSON.parse(await readFile(ruta, 'utf8')) as { creada?: unknown; porContrasena?: unknown }
      const edad = this.ahora() - Number(m.creada)
      if (edad >= 0 && edad < VIGENCIA_REINICIO_MS) {
        this.bloqueado = false
        this.porContrasena = m.porContrasena === true
      }
    } catch {
      return // sin marca (lo normal) o dañada: sigue bloqueado
    }
    await rm(ruta, { force: true }).catch(() => undefined)
  }

  private enCola<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.cola.then(async () => {
      await this.inicio
      return fn()
    })
    this.cola = p.catch(() => undefined)
    return p
  }

  /** Un archivo dañado o ilegible cuenta como «sin PIN»: quien puede tocar la carpeta de datos también podría borrarlo. */
  private async leer(): Promise<Archivo | null> {
    try {
      const a = JSON.parse(await readFile(this.ruta, 'utf8')) as Partial<Archivo>
      if (typeof a.sal !== 'string' || !/^[0-9a-f]{32}$/.test(a.sal) || typeof a.hash !== 'string' || !/^[0-9a-f]{64}$/.test(a.hash)) return null
      const fallos = Number.isInteger(a.fallos) && a.fallos! > 0 ? a.fallos! : 0
      return { version: 1, sal: a.sal, hash: a.hash, fallos }
    } catch {
      return null
    }
  }

  private async guardar(a: Archivo): Promise<void> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 })
    await escribir(this.ruta, a)
  }

  private estadoDe(a: Archivo | null): EstadoPin {
    return {
      configurado: !!a,
      bloqueado: !!a && this.bloqueado,
      restantes: Math.max(0, MAX_FALLOS_PIN - (a?.fallos ?? 0)),
      pideActual: !!a && !this.porContrasena
    }
  }

  private async nuevo(pin: string): Promise<Archivo> {
    const sal = randomBytes(16)
    return { version: 1, sal: sal.toString('hex'), hash: (await derivar(pin, sal)).toString('hex'), fallos: 0 }
  }

  /** Compara el PIN y anota el fallo. Con el último fallo pone la cuenta a cero (se entrará con la contraseña) y avisa `agotado`. */
  private async comprobar(a: Archivo, pin: unknown): Promise<Resultado> {
    if (!pinValido(pin)) return { ok: false, mensaje: 'El PIN son 4 cifras.', estado: this.estadoDe(a) }
    const esperado = Buffer.from(a.hash, 'hex')
    const dado = await derivar(pin, Buffer.from(a.sal, 'hex'))
    if (timingSafeEqual(esperado, dado)) {
      if (a.fallos) await this.guardar({ ...a, fallos: 0 })
      return { ok: true, estado: this.estadoDe({ ...a, fallos: 0 }) }
    }
    const fallos = a.fallos + 1
    if (fallos >= MAX_FALLOS_PIN) {
      await this.guardar({ ...a, fallos: 0 })
      this.bloqueado = true
      this.porContrasena = false
      return { ok: false, agotado: true, mensaje: 'Demasiados intentos. Se cerró la sesión: entra con tu correo y tu contraseña.', estado: this.estadoDe({ ...a, fallos: 0 }) }
    }
    await this.guardar({ ...a, fallos })
    const restantes = MAX_FALLOS_PIN - fallos
    return { ok: false, mensaje: `PIN incorrecto. ${restantes === 1 ? 'Queda 1 intento' : `Quedan ${restantes} intentos`} antes de cerrar la sesión.`, estado: this.estadoDe({ ...a, fallos }) }
  }

  estado(): Promise<EstadoPin> {
    return this.enCola(async () => this.estadoDe(await this.leer()))
  }

  desbloquear(pin: unknown): Promise<Resultado> {
    return this.enCola(async () => {
      const a = await this.leer()
      if (!a) {
        this.bloqueado = false
        return { ok: true, estado: this.estadoDe(null) }
      }
      const r = await this.comprobar(a, pin)
      if (r.ok) {
        this.bloqueado = false
        this.porContrasena = false
        r.estado = this.estadoDe(await this.leer())
      }
      return r
    })
  }

  crear(pin: unknown): Promise<Resultado> {
    return this.enCola(async () => {
      const a = await this.leer()
      if (a) return { ok: false, mensaje: 'Ya tienes un PIN: cámbialo o quítalo.', estado: this.estadoDe(a) }
      if (!pinValido(pin)) return { ok: false, mensaje: 'El PIN son 4 cifras.', estado: this.estadoDe(null) }
      const n = await this.nuevo(pin)
      await this.guardar(n)
      this.bloqueado = false
      return { ok: true, mensaje: 'PIN activado. Se pedirá cada vez que abras Odesk Code.', estado: this.estadoDe(n) }
    })
  }

  cambiar(actual: unknown, nuevoPin: unknown): Promise<Resultado> {
    return this.enCola(async () => {
      const a = await this.leer()
      if (!a) return { ok: false, mensaje: 'No tienes PIN.', estado: this.estadoDe(null) }
      if (!pinValido(nuevoPin)) return { ok: false, mensaje: 'El PIN nuevo son 4 cifras.', estado: this.estadoDe(a) }
      if (!this.porContrasena) {
        const r = await this.comprobar(a, actual)
        if (!r.ok) return r
      }
      const n = await this.nuevo(nuevoPin)
      await this.guardar(n)
      return { ok: true, mensaje: 'PIN cambiado.', estado: this.estadoDe(n) }
    })
  }

  quitar(actual: unknown): Promise<Resultado> {
    return this.enCola(async () => {
      const a = await this.leer()
      if (!a) return { ok: true, estado: this.estadoDe(null) }
      if (!this.porContrasena) {
        const r = await this.comprobar(a, actual)
        if (!r.ok) return r
      }
      await rm(this.ruta, { force: true })
      return { ok: true, mensaje: 'PIN quitado. Odesk Code se abrirá sin pedirlo.', estado: this.estadoDe(null) }
    })
  }

  /** «Bloquear» desde la app abierta: pide el PIN otra vez. Sin PIN no hace nada (no habría con qué desbloquear). */
  bloquear(): Promise<Resultado> {
    return this.enCola(async () => {
      const a = await this.leer()
      if (!a) return { ok: false, mensaje: 'No tienes PIN.', estado: this.estadoDe(null) }
      this.bloqueado = true
      this.porContrasena = false
      return { ok: true, estado: this.estadoDe(a) }
    })
  }

  /** Se entró con la contraseña de la cuenta (o con Google). Llamar con los datos de ESA cuenta ya en la carpeta. */
  abrir(): Promise<void> {
    return this.enCola(async () => {
      this.bloqueado = false
      this.porContrasena = true
      const a = await this.leer()
      if (a?.fallos) await this.guardar({ ...a, fallos: 0 })
    })
  }

  /** Se cerró la sesión: entrar después en una cuenta guardada (sin contraseña) pedirá su PIN. */
  cerrar(): Promise<void> {
    return this.enCola(async () => {
      this.bloqueado = true
      this.porContrasena = false
    })
  }

  /**
   * Antes de reiniciar por un cambio de cuenta (con los datos de la nueva ya en la carpeta): si la app estaba desbloqueada, el
   * arranque siguiente no pide el PIN (y, si se entró con la contraseña, tampoco el actual para cambiarlo o quitarlo).
   */
  recordarAlReiniciar(): Promise<void> {
    return this.enCola(async () => {
      if (this.bloqueado) return
      await mkdir(this.dir, { recursive: true, mode: 0o700 })
      await escribir(join(this.dir, ARCHIVO_REINICIO), { creada: this.ahora(), porContrasena: this.porContrasena })
    })
  }
}
