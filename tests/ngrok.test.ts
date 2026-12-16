import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import type { EstadoArranque, EstadoComando } from '../src/shared/arranque'
import { codigoErrorNgrok, mensajeErrorNgrok, normalizarDominio, validarAjuste, validarCuenta, type TunelNgrok } from '../src/shared/ngrok'
import type { Cifrador } from '../src/main/github/token'
import { AjustesNgrok } from '../src/main/ngrok/ajustes'
import { AlmacenCuentasNgrok } from '../src/main/ngrok/cuentas'
import type { AvisosSesion, MotorNgrok, SesionNgrok, TunelAbierto } from '../src/main/ngrok/motor'
import { ejecutarOperacionNgrok } from '../src/main/ngrok/operaciones'
import { ServicioNgrok } from '../src/main/ngrok/servicio'
import { seccionesSecretas } from '../src/main/servidor/secretos'

const TOKEN_A = '2abcdefghijklmnopqrstuvwxyz_AAAA'
const TOKEN_B = '2abcdefghijklmnopqrstuvwxyz_BBBB'
const P = 'proyecto-1'

const esperar = async (cond: () => boolean | Promise<boolean>, ms = 2000): Promise<void> => {
  const fin = Date.now() + ms
  while (!(await cond())) {
    if (Date.now() > fin) throw new Error('tiempo agotado esperando la condición')
    await new Promise((r) => setTimeout(r, 5))
  }
}

/** Cifrado reversible de mentira (el de verdad es el llavero del sistema). */
const cifrador = (disponible = true): Cifrador => ({
  disponible: () => disponible,
  cifrar: (t) => 'c:' + Buffer.from(t).toString('base64'),
  descifrar: (c) => Buffer.from(c.slice(2), 'base64').toString()
})

const dir = async (): Promise<string> => mkdtemp(join(tmpdir(), 'odesk-ngrok-'))

/** Motor falso: cuenta sesiones y túneles, y deja al test decidir cuándo conectan y si fallan. */
class MotorFalso implements MotorNgrok {
  conexiones: { token: string; avisos: AvisosSesion; cerrada: boolean }[] = []
  tuneles: { token: string; destino: string; dominio?: string; url: string; cerrado: boolean }[] = []
  fallarConectar?: Error
  fallarAbrir?: Error
  /** Si está, `abrir` espera a que se resuelva antes de publicar. */
  retenerAbrir?: Promise<void>
  /** Si está, toda URL sale igual (para probar la red de seguridad de URL repetida). */
  urlFija?: string
  /** Las próximas N conexiones fallan con ERR_NGROK_108 (ngrok aún no soltó la sesión anterior). */
  fallos108 = 0
  /** Si está, cerrar una sesión espera a que se resuelva. */
  retenerCerrar?: Promise<void>
  orden: string[] = []
  async conectar(token: string, avisos: AvisosSesion): Promise<SesionNgrok> {
    this.orden.push('conectar')
    if (this.fallarConectar) throw this.fallarConectar
    if (this.fallos108 > 0) {
      this.fallos108--
      throw Object.assign(new Error('Your account is limited to 1 simultaneous ngrok agent sessions. error_code: ERR_NGROK_108'), { errorCode: 'ERR_NGROK_108' })
    }
    const c = { token, avisos, cerrada: false }
    this.conexiones.push(c)
    return {
      abrir: async ({ destino, dominio }): Promise<TunelAbierto> => {
        if (this.retenerAbrir) await this.retenerAbrir
        if (this.fallarAbrir) throw this.fallarAbrir
        // Como ngrok: sin dominio, el de la cuenta (uno por cuenta en el plan gratis).
        const t = { token, destino, ...(dominio ? { dominio } : {}), url: this.urlFija ?? `https://${dominio ?? `cuenta-${token.slice(-4).toLowerCase()}.ngrok-free.app`}`, cerrado: false }
        this.tuneles.push(t)
        return { url: t.url, cerrar: async () => void (t.cerrado = true) }
      },
      cerrar: async () => {
        if (this.retenerCerrar) await this.retenerCerrar
        c.cerrada = true
        this.orden.push('cerrada')
      }
    }
  }
  get abiertas(): number {
    return this.conexiones.filter((c) => !c.cerrada).length
  }
  get publicados(): number {
    return this.tuneles.filter((t) => !t.cerrado).length
  }
}

describe('ngrok: validación pura', () => {
  it('valida nombre y token de una cuenta', () => {
    expect(validarCuenta({ nombre: '  Personal  ', token: TOKEN_A }, [], '', true)).toEqual({ ok: true, valor: { nombre: 'Personal', token: TOKEN_A } })
    expect(validarCuenta({ nombre: '', token: TOKEN_A }, [], '', true).ok).toBe(false)
    expect(validarCuenta({ nombre: 'x', token: 'corto' }, [], '', true).ok).toBe(false)
    expect(validarCuenta({ nombre: 'x' }, [], '', true).ok).toBe(false)
    // al editar, sin token se conserva el guardado
    expect(validarCuenta({ nombre: 'x' }, [], 'a', false)).toEqual({ ok: true, valor: { nombre: 'x' } })
    const r = validarCuenta({ nombre: 'PERSONAL', token: TOKEN_B }, [{ id: 'a', nombre: 'Personal' }], 'b', true)
    expect(r.ok ? '' : r.mensaje).toContain('Ya hay una cuenta')
  })

  it('normaliza y valida el dominio del servicio', () => {
    expect(normalizarDominio(' https://Mi-App.ngrok-free.app/ruta ')).toBe('mi-app.ngrok-free.app')
    expect(validarAjuste({ cuentaId: 'a', exponer: true, dominio: 'https://mi-app.ngrok-free.app/' }, ['a'])).toEqual({ ok: true, valor: { cuentaId: 'a', exponer: true, dominio: 'mi-app.ngrok-free.app' } })
    expect(validarAjuste({ cuentaId: 'a', dominio: 'no valido' }, ['a']).ok).toBe(false)
    expect(validarAjuste({ cuentaId: 'b', exponer: true }, ['a']).ok).toBe(false)
    expect(validarAjuste({ cuentaId: 'a' }, ['a'])).toEqual({ ok: true, valor: { cuentaId: 'a', exponer: false } })
  })

  it('traduce los errores conocidos de ngrok y deja el enlace en los demás', () => {
    expect(codigoErrorNgrok({ message: 'failed to connect, error_code: ERR_NGROK_108' })).toBe('ERR_NGROK_108')
    expect(codigoErrorNgrok({ errorCode: 'ERR_NGROK_105', message: '' })).toBe('ERR_NGROK_105')
    expect(mensajeErrorNgrok(new Error('session limit error_code: ERR_NGROK_108'))).toContain('ya tiene una sesión abierta')
    expect(mensajeErrorNgrok(new Error('x error_code: ERR_NGROK_334'), 'a.ngrok-free.app')).toContain('a.ngrok-free.app')
    expect(mensajeErrorNgrok(new Error('algo raro error_code: ERR_NGROK_999'))).toBe('algo raro (ERR_NGROK_999: https://ngrok.com/docs/errors/err_ngrok_999)')
    expect(mensajeErrorNgrok(new Error('sin código'))).toBe('sin código')
  })
})

describe('ngrok: cuentas', () => {
  it('guarda el token cifrado, no lo devuelve a la interfaz y lo conserva al renombrar', async () => {
    const ruta = join(await dir(), 'ngrok', 'cuentas.json')
    const a = new AlmacenCuentasNgrok(ruta, cifrador())
    const r = await a.guardar({ nombre: 'Personal', token: TOKEN_A })
    expect(r.ok).toBe(true)
    const [c] = r.ok ? r.valor : []
    expect(c).toMatchObject({ nombre: 'Personal', pista: 'AAAA', persistente: true })
    expect(JSON.stringify(c)).not.toContain(TOKEN_A)
    const enDisco = await readFile(ruta, 'utf8')
    expect(enDisco).not.toContain(TOKEN_A)
    expect(await a.token(c!.id)).toBe(TOKEN_A)

    const r2 = await a.guardar({ id: c!.id, nombre: 'Trabajo' })
    expect(r2.ok && r2.valor[0]).toMatchObject({ id: c!.id, nombre: 'Trabajo', pista: 'AAAA' })
    expect(await a.token(c!.id)).toBe(TOKEN_A)
    expect((await a.guardar({ nombre: 'trabajo', token: TOKEN_B })).ok).toBe(false)
    expect(await a.eliminar(c!.id)).toEqual([])
  })

  it('sin llavero seguro la cuenta vive solo en memoria y no va a la bóveda', async () => {
    const ruta = join(await dir(), 'cuentas.json')
    const a = new AlmacenCuentasNgrok(ruta, cifrador(false))
    const r = await a.guardar({ nombre: 'Personal', token: TOKEN_A })
    expect(r.ok && r.valor[0]?.persistente).toBe(false)
    await expect(readFile(ruta, 'utf8')).rejects.toThrow()
    expect(await a.paraBoveda()).toBeUndefined()
  })

  it('no pisa un archivo dañado', async () => {
    const ruta = join(await dir(), 'cuentas.json')
    await writeFile(ruta, '{roto')
    const a = new AlmacenCuentasNgrok(ruta, cifrador())
    const r = await a.guardar({ nombre: 'Personal', token: TOKEN_A })
    expect(r.ok ? '' : r.mensaje).toContain('dañado')
    expect(await readFile(ruta, 'utf8')).toBe('{roto')
  })

  it('viaja por la bóveda: sale con su token y llega a otro equipo con el mismo id', async () => {
    const a = new AlmacenCuentasNgrok(join(await dir(), 'cuentas.json'), cifrador())
    await a.guardar({ nombre: 'Personal', token: TOKEN_A })
    const b = new AlmacenCuentasNgrok(join(await dir(), 'cuentas.json'), cifrador())
    await b.guardar({ nombre: 'Personal', token: TOKEN_B }) // mismo nombre, otra cuenta: se distingue al llegar

    const dirA = await dir()
    const secA = seccionesSecretas(dirA, { leer: async () => undefined } as never, undefined, {}, { ngrok: a })
    const leido = await secA.leer()
    const seccion = leido.ngrok as Record<string, { nombre: string; token: string }>
    expect(Object.values(seccion)).toEqual([expect.objectContaining({ nombre: 'Personal', token: TOKEN_A })])

    const aplicadas: string[] = []
    const secB = seccionesSecretas(await dir(), { leer: async () => undefined } as never, (s) => aplicadas.push(s), {}, { ngrok: b })
    await secB.aplicar('ngrok', seccion)
    expect(aplicadas).toEqual(['ngrok'])
    const cuentasB = await b.listar()
    expect(cuentasB.map((c) => c.nombre).sort()).toEqual(['Personal', 'Personal (2)'])
    const id = Object.keys(seccion)[0]!
    expect(await b.token(id)).toBe(TOKEN_A)
    expect(await b.aplicarDeBoveda(seccion)).toBe(false) // lo mismo otra vez no cambia nada
  })
})

describe('ngrok: túneles de los servicios', () => {
  let motor: MotorFalso
  let cuentas: AlmacenCuentasNgrok
  let ajustes: AjustesNgrok
  let servicio: ServicioNgrok
  let avisos: TunelNgrok[]
  let estado: Record<string, EstadoComando>
  let puertos: Record<string, number | undefined>
  let cuentaA: string
  let cuentaB: string

  const listo = (comandoId: string): void => {
    estado[comandoId] = 'listo'
    servicio.alEstadoArranque({ proyectoId: P, comandoId, estado: 'listo', desde: Date.now() } satisfies EstadoArranque)
  }
  const detenido = (comandoId: string): void => {
    estado[comandoId] = 'detenido'
    servicio.alEstadoArranque({ proyectoId: P, comandoId, estado: 'detenido', desde: Date.now() })
  }
  const tunel = (comandoId: string): TunelNgrok | undefined => servicio.tunelesDe(P).find((t) => t.comandoId === comandoId)

  beforeEach(async () => {
    const d = await dir()
    motor = new MotorFalso()
    cuentas = new AlmacenCuentasNgrok(join(d, 'cuentas.json'), cifrador())
    ajustes = new AjustesNgrok(join(d, 'servicios.json'))
    avisos = []
    estado = {}
    puertos = { api: 4000, web: 5173, db: undefined }
    servicio = new ServicioNgrok(
      {
        motor,
        cuentas,
        ajustes,
        servicio: async (_p, c) => (c in puertos ? { nombre: `web-${c}`, ...(puertos[c] !== undefined ? { puerto: puertos[c] } : {}), ...(estado[c] ? { estado: estado[c] } : {}) } : undefined),
        destinoDe: async (p) => (p === 9999 ? undefined : `http://127.0.0.1:${p}`),
        alEstado: (t) => avisos.push(t)
      },
      { esperaMs: 300, reintentoMs: 5, graciaMs: 0 }
    )
    const r1 = await cuentas.guardar({ nombre: 'A', token: TOKEN_A })
    const r2 = await cuentas.guardar({ nombre: 'B', token: TOKEN_B })
    cuentaA = r1.ok ? r1.valor[0]!.id : ''
    cuentaB = r2.ok ? r2.valor[1]!.id : ''
  })

  it('con «Exponer» activo publica al quedar listo y cierra túnel y sesión al detenerse', async () => {
    expect((await servicio.ajustar(P, 'api', { cuentaId: cuentaA, exponer: true })).ok).toBe(true)
    expect(motor.conexiones).toHaveLength(0) // el servicio aún no está en marcha
    listo('api')
    await esperar(() => tunel('api')?.estado === 'abierto')
    expect(tunel('api')).toMatchObject({ cuentaId: cuentaA, puerto: 4000, url: 'https://cuenta-aaaa.ngrok-free.app' })
    expect(motor.tuneles[0]).toMatchObject({ token: TOKEN_A, destino: 'http://127.0.0.1:4000' })
    expect(avisos.map((a) => a.estado)).toEqual(['abriendo', 'abierto'])

    detenido('api')
    await esperar(() => motor.abiertas === 0)
    expect(motor.publicados).toBe(0)
    expect(tunel('api')).toBeUndefined()
    expect(avisos.at(-1)).toMatchObject({ estado: 'cerrado', mensaje: 'El servicio se detuvo' })
  })

  it('sin «Exponer» no publica solo, pero se puede publicar a mano', async () => {
    await servicio.ajustar(P, 'api', { cuentaId: cuentaA, exponer: false })
    listo('api')
    await new Promise((r) => setTimeout(r, 30))
    expect(motor.conexiones).toHaveLength(0)
    const r = await servicio.abrir(P, 'api')
    expect(r.ok && r.valor.estado).toBe('abierto')
  })

  it('dos servicios con la misma cuenta comparten una sesión; con otra cuenta, otra sesión', async () => {
    await servicio.ajustar(P, 'api', { cuentaId: cuentaA, exponer: true })
    await servicio.ajustar(P, 'web', { cuentaId: cuentaA, exponer: true, dominio: 'mi-web.ngrok-free.app' })
    listo('api')
    listo('web')
    await esperar(() => tunel('api')?.estado === 'abierto' && tunel('web')?.estado === 'abierto')
    expect(motor.conexiones).toHaveLength(1)
    expect(tunel('web')?.url).toBe('https://mi-web.ngrok-free.app')

    detenido('api')
    await esperar(() => motor.publicados === 1)
    expect(motor.abiertas).toBe(1) // «web» sigue usando la sesión

    await servicio.ajustar(P, 'web', { cuentaId: cuentaB, exponer: true }) // cambiar de cuenta con el servicio en marcha: se reabre
    await esperar(() => tunel('web')?.cuentaId === cuentaB && tunel('web')?.estado === 'abierto')
    expect(motor.abiertas).toBe(1)
    expect(motor.conexiones.filter((c) => !c.cerrada)[0]?.token).toBe(TOKEN_B)
  })

  it('no abre dos túneles en la misma URL: ngrok le quitaría las visitas al primero sin avisar', async () => {
    puertos.otro = 7000
    await servicio.ajustar(P, 'api', { cuentaId: cuentaA, exponer: true })
    await servicio.ajustar(P, 'web', { cuentaId: cuentaA, exponer: true })
    listo('api')
    await esperar(() => tunel('api')?.estado === 'abierto')
    // misma cuenta y ninguno con dominio: los dos acabarían en el dominio de la cuenta
    const r = await servicio.abrir(P, 'web')
    expect(r.ok ? '' : r.mensaje).toContain('ya lo usa «web-api»')
    expect(tunel('web')?.estado).toBe('error')
    expect(motor.tuneles).toHaveLength(1)
    expect(tunel('api')?.estado).toBe('abierto')
    // el mismo dominio pedido (aunque sea con otra cuenta), tampoco
    await servicio.ajustar(P, 'web', { cuentaId: cuentaB, exponer: false, dominio: 'cuenta-aaaa.ngrok-free.app' })
    expect((await servicio.abrir(P, 'web')).ok).toBe(false)
    // con otro dominio sí
    await servicio.ajustar(P, 'web', { cuentaId: cuentaA, exponer: false, dominio: 'mi-web.ngrok-free.app' })
    expect((await servicio.abrir(P, 'web')).ok).toBe(true)
    // red de seguridad: si ngrok devuelve igualmente una URL ya publicada, se cierra el nuevo
    motor.urlFija = 'https://mi-web.ngrok-free.app'
    await servicio.ajustar(P, 'otro', { cuentaId: cuentaB, exponer: false, dominio: 'otra.ngrok-free.app' })
    const r2 = await servicio.abrir(P, 'otro')
    expect(r2.ok ? '' : r2.mensaje).toContain('https://mi-web.ngrok-free.app ya lo usa «web-web»')
    expect(motor.tuneles.at(-1)?.cerrado).toBe(true)
    expect(tunel('web')?.estado).toBe('abierto')
  })

  it('traduce el error de ngrok y no deja la sesión abierta', async () => {
    motor.fallarConectar = new Error('authentication failed: Your account is limited to 1 simultaneous ngrok agent sessions. error_code: ERR_NGROK_108')
    await servicio.ajustar(P, 'api', { cuentaId: cuentaA, exponer: true })
    listo('api')
    await esperar(() => tunel('api')?.estado === 'error')
    expect(tunel('api')?.mensaje).toContain('ya tiene una sesión abierta')

    motor.fallarConectar = undefined
    listo('api') // al volver a quedar listo se reintenta
    await esperar(() => tunel('api')?.estado === 'abierto')
  })

  it('al volver a arrancar espera a que se cierre la sesión anterior y reintenta si ngrok aún no la soltó', async () => {
    await servicio.ajustar(P, 'api', { cuentaId: cuentaA, exponer: true })
    listo('api')
    await esperar(() => tunel('api')?.estado === 'abierto')
    let soltar!: () => void
    motor.retenerCerrar = new Promise((r) => (soltar = r))
    motor.fallos108 = 2
    detenido('api')
    await new Promise((r) => setTimeout(r, 20)) // pasa la gracia (0 ms): la sesión se está cerrando
    listo('api')
    await new Promise((r) => setTimeout(r, 30))
    expect(motor.orden).toEqual(['conectar']) // no conecta mientras la anterior se cierra
    soltar()
    await esperar(() => tunel('api')?.estado === 'abierto')
    expect(motor.orden).toEqual(['conectar', 'cerrada', 'conectar', 'conectar', 'conectar'])
    expect(motor.abiertas).toBe(1)
  })

  it('parar y volver a arrancar dentro de la gracia reutiliza la sesión; pasada la gracia se cierra', async () => {
    const conGracia = new ServicioNgrok(
      { motor, cuentas, ajustes, servicio: async () => ({ puerto: 4000, nombre: 'api', estado: 'listo' }), destinoDe: async (p) => `http://127.0.0.1:${p}`, alEstado: () => undefined },
      { esperaMs: 300, graciaMs: 80 }
    )
    await conGracia.ajustar(P, 'api', { cuentaId: cuentaA, exponer: true })
    expect((await conGracia.abrir(P, 'api')).ok).toBe(true)
    await conGracia.cerrar(P, 'api')
    expect(motor.abiertas).toBe(1) // ociosa, por si vuelve
    expect((await conGracia.abrir(P, 'api')).ok).toBe(true)
    expect(motor.conexiones).toHaveLength(1) // reutilizada, sin reconectar
    await conGracia.cerrar(P, 'api')
    await esperar(() => motor.abiertas === 0)
    expect(motor.conexiones).toHaveLength(1)
  })

  it('cerrar mientras se abre no deja nada publicado', async () => {
    let soltar!: () => void
    motor.retenerAbrir = new Promise((r) => (soltar = r))
    await servicio.ajustar(P, 'api', { cuentaId: cuentaA, exponer: true })
    listo('api')
    await esperar(() => motor.conexiones.length === 1)
    await servicio.cerrar(P, 'api')
    soltar()
    await esperar(() => motor.tuneles.length === 1)
    await esperar(() => motor.publicados === 0 && motor.abiertas === 0)
    expect(tunel('api')).toBeUndefined()
  })

  it('si ngrok no publica a tiempo, falla y cierra lo que llegue tarde', async () => {
    let soltar!: () => void
    motor.retenerAbrir = new Promise((r) => (soltar = r))
    await servicio.ajustar(P, 'api', { cuentaId: cuentaA, exponer: true })
    const r = await servicio.abrir(P, 'api')
    expect(r.ok ? '' : r.mensaje).toContain('a tiempo')
    soltar()
    await esperar(() => motor.tuneles.length === 1)
    await esperar(() => motor.publicados === 0 && motor.abiertas === 0)
  })

  it('desactivar «Exponer» o desvincular la cuenta cierra el túnel', async () => {
    await servicio.ajustar(P, 'api', { cuentaId: cuentaA, exponer: true })
    listo('api')
    await esperar(() => tunel('api')?.estado === 'abierto')
    await servicio.ajustar(P, 'api', { cuentaId: cuentaA, exponer: false })
    expect(tunel('api')).toBeUndefined()
    expect(motor.publicados).toBe(0)
    expect(await ajustes.de(P, 'api')).toEqual({ cuentaId: cuentaA, exponer: false })
    await servicio.ajustar(P, 'api', null)
    expect(await ajustes.de(P, 'api')).toBeUndefined()
  })

  it('un corte de conexión pasa a «reconectando» y el siguiente latido lo devuelve a «abierto»', async () => {
    await servicio.ajustar(P, 'api', { cuentaId: cuentaA, exponer: true })
    listo('api')
    await esperar(() => tunel('api')?.estado === 'abierto')
    motor.conexiones[0]!.avisos.alDesconectar('connection reset')
    expect(tunel('api')).toMatchObject({ estado: 'reconectando', url: 'https://cuenta-aaaa.ngrok-free.app' })
    motor.conexiones[0]!.avisos.alLatido()
    expect(tunel('api')?.estado).toBe('abierto')
    expect(tunel('api')?.mensaje).toBeUndefined()
  })

  it('un token nuevo rehace los túneles de esa cuenta con una sesión nueva', async () => {
    await servicio.ajustar(P, 'api', { cuentaId: cuentaA, exponer: true })
    listo('api')
    await esperar(() => tunel('api')?.estado === 'abierto')
    const nuevo = '2zyxwvutsrqponmlkjihgfedcba_NUEV'
    expect((await servicio.guardarCuenta({ id: cuentaA, nombre: 'A', token: nuevo })).ok).toBe(true)
    await esperar(() => motor.conexiones.length === 2 && tunel('api')?.estado === 'abierto')
    expect(motor.conexiones[0]!.cerrada).toBe(true)
    expect(motor.conexiones[1]!.token).toBe(nuevo)
  })

  it('quitar la cuenta cierra sus túneles; sin puerto o sin respuesta no se publica', async () => {
    await servicio.ajustar(P, 'api', { cuentaId: cuentaA, exponer: true })
    listo('api')
    await esperar(() => tunel('api')?.estado === 'abierto')
    await servicio.eliminarCuenta(cuentaA)
    expect(motor.publicados).toBe(0)
    expect(avisos.at(-1)?.mensaje).toContain('Se quitó la cuenta')

    await servicio.ajustar(P, 'db', { cuentaId: cuentaB, exponer: true })
    expect((await servicio.abrir(P, 'db')).ok).toBe(false)
    puertos.web = 9999
    await servicio.ajustar(P, 'web', { cuentaId: cuentaB, exponer: false })
    const r = await servicio.abrir(P, 'web')
    expect(r.ok ? '' : r.mensaje).toContain('Nada responde en el puerto 9999')
  })

  it('las operaciones validan lo que llega de la interfaz', async () => {
    await expect(ejecutarOperacionNgrok(servicio, 'ajustes', { proyectoId: '../x' })).rejects.toThrow('proyecto no válido')
    await expect(ejecutarOperacionNgrok(servicio, 'eliminarCuenta', { id: '' })).rejects.toThrow('cuenta no válido')
    const r = await ejecutarOperacionNgrok(servicio, 'ajustar', { proyectoId: P, comandoId: 'api', ajuste: { cuentaId: cuentaA, exponer: true, dominio: 'https://X.ngrok-free.app' } })
    expect(r).toEqual({ ok: true, valor: { cuentaId: cuentaA, exponer: true, dominio: 'x.ngrok-free.app' } })
    expect(await ejecutarOperacionNgrok(servicio, 'ajustes', { proyectoId: P })).toEqual({ api: { cuentaId: cuentaA, exponer: true, dominio: 'x.ngrok-free.app' } })
  })
})
