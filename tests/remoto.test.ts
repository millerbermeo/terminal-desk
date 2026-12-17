import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EventoAgente, SolicitudAgente } from '../src/shared/core/agente'
import { VIGENCIAS_QR, type MensajeRemoto } from '../src/shared/remoto'
import {
  FiltroRepeticion,
  abrirSobre,
  aBase64url,
  azar,
  cifrarSobre,
  claveDePareja,
  codificarQr,
  deBase64url,
  leerQr,
  nuevaIdentidad,
  pruebaVinculacion
} from '../src/shared/remoto-cripto'
import { aplicarEvento, encajeSecuencia, reducirEvento, turnoDesdeGuardado, turnoNuevo, turnoYaGuardado, unirTurnos, claveTurno, type TurnoRemoto } from '../src/shared/remoto-turnos'
import { busAsistente } from '../src/main/remoto/bus'
import type { ConexionRemota, DepsConexionRemota } from '../src/main/remoto/conexion'
import { politicaRemota } from '../src/shared/remoto-modulos'
import { ServicioRemoto, type DepsRemoto } from '../src/main/remoto/servicio'
import { PreguntasOdesk } from '../src/main/preguntas-odesk'

describe('cifrado del control remoto', () => {
  it('base64url ida y vuelta para todos los tamaños', () => {
    for (let n = 0; n < 70; n++) {
      const b = new Uint8Array(n).map((_, i) => (i * 37 + n) & 255)
      expect([...deBase64url(aBase64url(b))]).toEqual([...b])
      expect(aBase64url(b)).toBe(Buffer.from(b).toString('base64url'))
    }
    expect(() => deBase64url('a+b')).toThrow()
  })

  it('los dos lados llegan a la misma clave y el sobre solo abre en su dirección y pareja', () => {
    const pc = nuevaIdentidad()
    const cel = nuevaIdentidad()
    const kPc = claveDePareja(pc.secreta, cel.publica, pc.publica, cel.publica)
    const kCel = claveDePareja(cel.secreta, pc.publica, pc.publica, cel.publica)
    expect(aBase64url(kPc)).toBe(aBase64url(kCel))
    const sobre = cifrarSobre(kCel, 'c2e', 'equipo-1234', 'celular-1234', { hola: 'mundo', n: 1 })
    expect(abrirSobre(kPc, 'c2e', 'equipo-1234', 'celular-1234', sobre)).toEqual({ hola: 'mundo', n: 1 })
    expect(() => abrirSobre(kPc, 'e2c', 'equipo-1234', 'celular-1234', sobre)).toThrow() // reflejado en la otra dirección
    expect(() => abrirSobre(kPc, 'c2e', 'equipo-1234', 'otro-celular', sobre)).toThrow() // reasignado a otra pareja
    const [v, iv, c] = sobre.split('.')
    const alterado = `${v}.${iv}.${c.startsWith('A') ? 'B' : 'A'}${c.slice(1)}`
    expect(() => abrirSobre(kPc, 'c2e', 'equipo-1234', 'celular-1234', alterado)).toThrow()
    const intruso = nuevaIdentidad()
    const kIntruso = claveDePareja(intruso.secreta, pc.publica, pc.publica, intruso.publica)
    expect(() => abrirSobre(kIntruso, 'c2e', 'equipo-1234', 'celular-1234', sobre)).toThrow()
  })

  it('el QR ida y vuelta y rechaza códigos mal formados', () => {
    const d = { servidor: 'https://api.ejemplo.com', equipoId: 'equipo-abcdef', nombre: 'PC de Ana', clavePublica: nuevaIdentidad().publica, vinculacionId: azar(12), secreto: azar(32) }
    expect(leerQr(codificarQr(d))).toEqual(d)
    expect(leerQr('https://otra.cosa')).toBeUndefined()
    expect(leerQr(codificarQr({ ...d, servidor: 'ftp://x' }))).toBeUndefined()
    expect(leerQr(codificarQr({ ...d, secreto: 'corto' }))).toBeUndefined()
  })

  it('el filtro descarta repeticiones y mensajes fuera de tiempo', () => {
    let t = 1_000_000
    const f = new FiltroRepeticion(() => t)
    expect(f.aceptar('a', t)).toBe(true)
    expect(f.aceptar('a', t)).toBe(false)
    expect(f.aceptar('b', t - 6 * 60_000)).toBe(false)
    expect(f.aceptar('c', t + 6 * 60_000)).toBe(false)
    expect(f.aceptar(3, t)).toBe(false)
    t += 1000
    expect(f.aceptar('d', t)).toBe(true)
  })
})

describe('turnos compactos para el celular', () => {
  it('lleva el mensajeId (para deshacer) y el plan de TodoWrite; el turno guardado conserva mensajeId y lateral', () => {
    const base = { ejecucionId: 'e', agente: 'a', profundidad: 0 }
    let t = turnoNuevo('haz algo')
    t = aplicarEvento(t, reducirEvento({ ...base, tipo: 'inicio', prompt: 'haz algo', mensajeId: 'm-1' })!)
    t = aplicarEvento(
      t,
      reducirEvento({
        ...base,
        tipo: 'herramienta_inicio',
        llamada: { id: 'h1', nombre: 'TodoWrite', entrada: { todos: [{ content: 'Leer', status: 'completed' }, { content: 'Editar', activeForm: 'Editando', status: 'in_progress' }, { content: 'Probar', status: 'pending' }] } }
      })!
    )
    expect(t.mensajeId).toBe('m-1')
    expect(t.plan).toEqual([{ texto: 'Leer', estado: 'hecho' }, { texto: 'Editando', estado: 'en_curso' }, { texto: 'Probar', estado: 'pendiente' }])
    // El inicio de un subagente no pisa el mensajeId.
    expect(reducirEvento({ ...base, profundidad: 1, tipo: 'inicio', prompt: 'sub', mensajeId: 'm-sub' })).not.toHaveProperty('mensajeId')
    expect(turnoDesdeGuardado({ prompt: 'p', estado: 'completado', eventos: [], mensajeId: 'm-9', lateral: true })).toMatchObject({ mensajeId: 'm-9', lateral: true })
  })

  it('reduce los eventos y arma el turno igual en vivo que desde la transcripción', () => {
    const eventos = [
      { tipo: 'inicio', ejecucionId: 'e1', agente: 'asistente', profundidad: 0, prompt: 'hola' },
      { tipo: 'texto_delta', ejecucionId: 'e1', agente: 'asistente', profundidad: 0, texto: 'Mir' },
      { tipo: 'texto_delta', ejecucionId: 'e1', agente: 'asistente', profundidad: 0, texto: 'ando' },
      { tipo: 'texto', ejecucionId: 'e1', agente: 'asistente', profundidad: 0, texto: 'Mirando' },
      { tipo: 'herramienta_inicio', ejecucionId: 'e1', agente: 'asistente', profundidad: 0, llamada: { id: 'h1', nombre: 'Bash', entrada: { command: 'ls -la' } } },
      { tipo: 'herramienta_fin', ejecucionId: 'e1', agente: 'asistente', profundidad: 0, llamada: { id: 'h1', nombre: 'Bash', entrada: {} }, resultado: { texto: 'x'.repeat(5000) } },
      { tipo: 'ruta', ejecucionId: 'e1', agente: 'asistente', profundidad: 0, complejidad: 'simple', modelo: 'm', razon: 'r', sugerirFlujo: false },
      { tipo: 'texto', ejecucionId: 'e1', agente: 'asistente', profundidad: 0, texto: 'Listo.' },
      { tipo: 'fin', ejecucionId: 'e1', agente: 'asistente', profundidad: 0, resultado: { estado: 'completado' } }
    ]
    let vivo = turnoNuevo('hola')
    for (const e of eventos) {
      const r = reducirEvento(e as never)
      if (r) vivo = aplicarEvento(vivo, r)
    }
    expect(reducirEvento(eventos[6] as never)).toBeUndefined()
    expect(vivo.estado).toBe('completado')
    expect(vivo.bloques.map((b) => b.t)).toEqual(['texto', 'herramienta', 'texto'])
    const h = vivo.bloques[1] as { resumen: string; estado: string; resultado: string }
    expect(h).toMatchObject({ resumen: 'ls -la', estado: 'ok' })
    expect(h.resultado.length).toBeLessThan(2100)
    const guardado = turnoDesdeGuardado({ prompt: 'hola', estado: 'completado', eventos: eventos.slice(0, -1) })
    expect(guardado.bloques).toEqual(vivo.bloques)
  })
})

// --- Servicio con un relevo y un celular falsos ---

class ConexionFalsa {
  estado: 'desconectado' | 'conectando' | 'conectado' = 'desconectado'
  enviados: Record<string, unknown>[] = []
  constructor(readonly deps: DepsConexionRemota) {}
  get conexion() {
    return this.estado
  }
  iniciar() {
    this.estado = 'conectado'
    this.deps.alEstado('conectado')
  }
  detener() {
    this.estado = 'desconectado'
    this.deps.alEstado('desconectado')
  }
  reiniciar() {
    this.detener()
    this.iniciar()
  }
  enviar(m: Record<string, unknown>) {
    if (this.estado !== 'conectado') return false
    this.enviados.push(m)
    return true
  }
  /** Lo que el servidor le manda al escritorio. */
  llega(m: Record<string, unknown>) {
    this.deps.alMensaje(m as never)
  }
}

const CEL = 'celular-de-prueba-01'
const EQUIPO = 'equipo-de-prueba-01'
const esperar = (ms = 10) => new Promise((r) => setTimeout(r, ms))

function montar(extra: Partial<DepsRemoto> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'odesk-remoto-'))
  let conexion!: ConexionFalsa
  const ejecutadas: SolicitudAgente[] = []
  const emisores: ((e: EventoAgente) => void)[] = []
  const respuestas: { id: string; aprobado: boolean }[] = []
  const herramientas: string[] = []
  const estados: unknown[] = []
  const guardadas: { id: string; turnos: number }[] = []
  const llamadas: { que: string; args: unknown[] }[] = []
  const anotar = (que: string, ...args: unknown[]) => void llamadas.push({ que, args })
  const deps: DepsRemoto = {
    archivo: join(dir, 'remoto.json'),
    cifrador: { disponible: () => true, cifrar: (t) => `cif:${Buffer.from(t).toString('base64')}`, descifrar: (c) => Buffer.from(c.slice(4), 'base64').toString() },
    equipo: async () => ({ id: EQUIPO, nombre: 'PC de pruebas' }),
    plataforma: 'linux',
    version: '9.9.9',
    servidor: { url: () => 'https://api.prueba', token: async () => 'tok', get: async () => [{ id: '11111111-1111-1111-1111-111111111111', controladorId: CEL, nombre: 'Pixel', plataforma: 'android', creado: '', ultimoUso: '' }] as never, delete: async () => undefined },
    nucleo: {
      ejecutar: async (sol, alEvento) => {
        ejecutadas.push(sol)
        emisores.push(alEvento)
        return { ejecucionId: `ej${ejecutadas.length}`, sesionId: sol.sesionId ?? 'ses-nueva' }
      },
      cancelar: vi.fn(),
      responder: (id, d) => (respuestas.push({ id, aprobado: d.aprobado }), true),
      sesiones: {
        listar: async () => [{ id: 's1', titulo: 'Arreglar login', actualizada: '2026-01-01', turnos: 1, tokens: 0 }],
        transcripcion: async (id) =>
          id === 's1'
            ? { id: 's1', titulo: 'Arreglar login', creada: '', actualizada: '', transcripcion: [{ prompt: 'hola', modo: 'chat', destino: '', raiz: '', estado: 'completado', eventos: [{ tipo: 'texto', ejecucionId: 'x', agente: 'a', profundidad: 0, texto: 'Hola!' }] }] }
            : undefined,
        guardarTranscripcion: async (id, turnos) => void guardadas.push({ id, turnos: turnos.length })
      },
      modelos: async () => [{ id: 'claude-sonnet-5-5' }],
      comandos: async () => [
        { nombre: 'resumen', descripcion: 'Resume', tipo: 'prompt', plantilla: 'Resume esto: $ARGUMENTOS' },
        { nombre: 'pruebas', descripcion: 'Corre las pruebas', tipo: 'ejecutable', comando: ['pnpm', 'test'] }
      ],
      ejecutarComando: async (p, nombre, args, alEvento) => (anotar('comando', p, nombre, args), emisores.push(alEvento), { ejecucionId: 'ej-cmd' }),
      preguntarLateral: async (id, prompt, alEvento) => (anotar('lateral', id, prompt), emisores.push(alEvento), { ejecucionId: 'ej-lat', sesionId: 'ses-nueva' }),
      rebobinar: async (sesionId, mensajeId, soloVer) => (anotar('rebobinar', sesionId, mensajeId, soloVer), { archivos: ['a.ts'], soloVer }),
      adjuntos: { guardar: async (nombre, datos) => (anotar('adjunto', nombre, Buffer.from(datos).toString()), { id: 'adj1', nombre, tipo: 'texto', mime: 'text/plain', bytes: datos.length, tokens: 1 }) },
      ejecutarOdesk: async (nombre, entrada, ctx) => (anotar('odesk', nombre, entrada, ctx), { texto: `odesk ${nombre}` })
    },
    proyectos: async () => [{ id: 'p1', nombre: 'Web', ruta: '/home/x/dev/web', grupoId: 'g1' }],
    ajustes: async () => ({ autonomia: 'preguntar' }),
    control: () => ({ ejecutar: async (n) => (herramientas.push(n), { texto: `hecho ${n}` }) }),
    ejecutarHerramienta: async (control, nombre, entrada, ctx, confirmar) => {
      if (nombre === 'proyecto_quitar' && !(await confirmar('¿quitar?'))) return { texto: 'denegado', error: true }
      return control!.ejecutar(nombre, entrada as Record<string, unknown>, ctx)
    },
    verificarPassword: async (pw) => (pw === 'clave-buena' ? { ok: true } : { ok: false, motivo: 'incorrecta' }),
    verificarSudo: async (_id, pw) => (pw === 'clave-buena' ? { ok: true } : { ok: false, motivo: 'incorrecta' }),
    generarQr: async (t) => `data:qr,${t.length}`,
    alCambio: (e) => estados.push(e),
    crearConexion: (d) => (conexion = new ConexionFalsa(d)) as unknown as ConexionRemota,
    ...extra
  }
  const servicio = new ServicioRemoto(deps)
  return { servicio, deps, dir, conexion: () => conexion, ejecutadas, emisores, respuestas, herramientas, estados, guardadas, llamadas }
}

/** Celular emulado: guarda su identidad, se vincula con el QR y habla por sobres cifrados. */
class CelularFalso {
  readonly yo = nuevaIdentidad()
  clave?: Uint8Array
  /** Reloj con el que fecha sus sobres (el del escritorio, si la prueba lo adelanta). */
  reloj: () => number = Date.now
  constructor(
    private readonly m: ReturnType<typeof montar>,
    readonly id = CEL
  ) {}

  vincular(qrTexto: string, alterar = false) {
    const qr = leerQr(qrTexto)!
    this.clave = claveDePareja(this.yo.secreta, qr.clavePublica, qr.clavePublica, this.yo.publica)
    const prueba = pruebaVinculacion(alterar ? azar(32) : qr.secreto, qr.vinculacionId, this.id, this.yo.publica)
    this.m.conexion().llega({ t: 'vincular', ref: 'r1', vinculacion: qr.vinculacionId, prueba, controlador: { id: this.id, nombre: 'Pixel', plataforma: 'android', clavePublica: this.yo.publica } })
  }

  mandar(m: Record<string, unknown>, opciones: { id?: string; ts?: number } = {}) {
    const msg = { id: opciones.id ?? azar(9), ts: opciones.ts ?? this.reloj(), ...m }
    this.m.conexion().llega({ t: 'sobre', de: this.id, d: cifrarSobre(this.clave!, 'c2e', EQUIPO, this.id, msg) })
    return msg.id
  }

  /** Sobres que el escritorio le mandó a este celular, ya abiertos. */
  recibidos(): MensajeRemoto[] {
    return this.m
      .conexion()
      .enviados.filter((e) => e.t === 'sobre' && e.para === this.id)
      .map((e) => abrirSobre<MensajeRemoto>(this.clave!, 'e2c', EQUIPO, this.id, e.d as string))
  }

  async pedir(metodo: string, params: Record<string, unknown> = {}) {
    const ref = this.mandar({ k: 'req', metodo, params })
    for (let i = 0; i < 100; i++) {
      const r = this.recibidos().find((x) => x.k === 'res' && x.ref === ref)
      if (r) return r as Extract<MensajeRemoto, { k: 'res' }>
      await esperar(5)
    }
    throw new Error(`sin respuesta a ${metodo}`)
  }
}

describe('ServicioRemoto', () => {
  let m: ReturnType<typeof montar>
  beforeEach(() => {
    m = montar()
  })
  afterEach(() => {
    m.servicio.detener()
    rmSync(m.dir, { recursive: true, force: true })
  })

  const vinculado = async () => {
    m.servicio.iniciar()
    await m.servicio.activar(true)
    const e = await m.servicio.nuevoQr()
    const cel = new CelularFalso(m)
    cel.vincular(e.qr!.texto)
    await esperar(20)
    expect(m.conexion().enviados).toContainEqual({ t: 'vincular.res', ref: 'r1', ok: true })
    return cel
  }

  it('apagado por defecto: no conecta hasta que la persona lo activa', async () => {
    m.servicio.iniciar()
    expect(m.servicio.estado()).toMatchObject({ activo: false, conexion: 'desconectado' })
    await m.servicio.activar(true)
    expect(m.servicio.estado()).toMatchObject({ activo: true, conexion: 'conectado' })
    // Se manda la identificación con la clave pública del equipo.
    const ident = await m.conexion().deps.identificacion()
    expect(ident).toMatchObject({ rol: 'equipo', dispositivo: { id: EQUIPO, nombre: 'PC de pruebas', plataforma: 'linux', version: '9.9.9' }, clavePublica: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) })
    // La identidad queda cifrada en disco (nunca la clave privada en claro).
    const archivo = readFileSync(m.deps.archivo, 'utf8')
    expect(archivo.startsWith('cif:')).toBe(true)
  })

  it('vincula solo con la prueba del QR vigente y de un solo uso', async () => {
    m.servicio.iniciar()
    await m.servicio.activar(true)
    const e = await m.servicio.nuevoQr()
    expect(e.qr?.texto).toMatch(/^odesk:\/\/vincular\?/)
    const malo = new CelularFalso(m, 'celular-intruso-01')
    malo.vincular(e.qr!.texto, true)
    await esperar(20)
    expect(m.conexion().enviados.at(-1)).toMatchObject({ t: 'vincular.res', ok: false })
    const cel = new CelularFalso(m)
    cel.vincular(e.qr!.texto)
    await esperar(20)
    expect(m.conexion().enviados.at(-1)).toEqual({ t: 'vincular.res', ref: 'r1', ok: true })
    expect(m.servicio.estado().qr).toBeUndefined()
    // El mismo QR ya no sirve.
    new CelularFalso(m, 'celular-tercero-1').vincular(e.qr!.texto)
    await esperar(20)
    expect(m.conexion().enviados.at(-1)).toMatchObject({ t: 'vincular.res', ok: false })
    expect(m.servicio.estado().vinculos).toEqual([expect.objectContaining({ controladorId: CEL, nombre: 'Pixel', enLinea: true })])
    expect(m.servicio.estado().actividad[0]).toMatchObject({ controlador: 'Pixel', accion: 'Se vinculó' })
  })

  it('el código dura lo que elige la persona; un valor que no está en la lista usa 30 minutos', async () => {
    const ahora = Date.now()
    m = montar({ ahora: () => ahora })
    m.servicio.iniciar()
    await m.servicio.activar(true)
    for (const { minutos } of VIGENCIAS_QR) expect((await m.servicio.nuevoQr(minutos)).qr?.expira).toBe(ahora + minutos * 60_000)
    for (const malo of [undefined, 0, -5, 7, 1e9, Infinity, NaN, '60', null, {}]) expect((await m.servicio.nuevoQr(malo)).qr?.expira).toBe(ahora + 30 * 60_000)
  })

  it('sigue valiendo justo antes de caducar', async () => {
    let ahora = Date.now()
    m = montar({ ahora: () => ahora })
    m.servicio.iniciar()
    await m.servicio.activar(true)
    const e = await m.servicio.nuevoQr(60)
    ahora += 60 * 60_000 - 1
    new CelularFalso(m).vincular(e.qr!.texto)
    await esperar(20)
    expect(m.conexion().enviados.at(-1)).toMatchObject({ t: 'vincular.res', ok: true })
  })

  it.each([5, 30, 240])('caducado: rechaza el QR pasados sus %i minutos', async (minutos) => {
    let ahora = Date.now()
    m = montar({ ahora: () => ahora })
    m.servicio.iniciar()
    await m.servicio.activar(true)
    const e = await m.servicio.nuevoQr(minutos)
    ahora += minutos * 60_000 + 1
    new CelularFalso(m).vincular(e.qr!.texto)
    await esperar(20)
    expect(m.conexion().enviados.at(-1)).toMatchObject({ ok: false, motivo: expect.stringContaining('caducó') })
  })

  it('responde a los métodos y descarta sobres de desconocidos, alterados o repetidos', async () => {
    const cel = await vinculado()
    expect(await cel.pedir('info')).toMatchObject({ ok: true, datos: { equipoId: EQUIPO, nombre: 'PC de pruebas', protocolo: 1 } })
    expect(await cel.pedir('proyectos')).toMatchObject({ ok: true, datos: [{ id: 'p1', nombre: 'Web', carpeta: 'web' }] })
    expect(await cel.pedir('conversaciones')).toMatchObject({ ok: true, datos: [{ id: 's1', titulo: 'Arreglar login' }] })
    const t = await cel.pedir('transcripcion', { sesionId: 's1' })
    expect(t).toMatchObject({ ok: true, datos: { titulo: 'Arreglar login', turnos: [{ prompt: 'hola', estado: 'completado', bloques: [{ t: 'texto', texto: 'Hola!' }] }] } })
    expect(await cel.pedir('transcripcion', { sesionId: 'no' })).toMatchObject({ ok: false, codigo: 'no-encontrado' })
    expect(await cel.pedir('borrarTodo')).toMatchObject({ ok: false, codigo: 'metodo' })

    const antes = m.conexion().enviados.length
    // Repetido (mismo id): se descarta.
    const id = cel.mandar({ k: 'req', metodo: 'info' })
    await esperar(20)
    const n = m.conexion().enviados.length
    cel.mandar({ k: 'req', metodo: 'info' }, { id })
    // Fuera de tiempo.
    cel.mandar({ k: 'req', metodo: 'info' }, { ts: Date.now() - 10 * 60_000 })
    // De un celular no vinculado (otra clave).
    const intruso = new CelularFalso(m, 'celular-intruso-01')
    intruso.clave = claveDePareja(intruso.yo.secreta, nuevaIdentidad().publica, 'x', 'y')
    intruso.mandar({ k: 'req', metodo: 'info' })
    // Alterado.
    m.conexion().llega({ t: 'sobre', de: CEL, d: 'r1.AAAA.BBBB' })
    await esperar(30)
    expect(m.conexion().enviados.length).toBe(n)
    expect(n).toBe(antes + 1)
  })

  it('envía al Asistente con los ajustes del proyecto y transmite sus eventos a los suscritos', async () => {
    const cel = await vinculado()
    cel.mandar({ k: 'suscribir', activo: true })
    const r = await cel.pedir('enviar', { prompt: 'arregla el login', proyectoId: 'p1', sesionId: 's1' })
    expect(r).toMatchObject({ ok: true, datos: { ejecucionId: 'ej1', sesionId: 's1' } })
    expect(m.ejecutadas[0]).toEqual({ prompt: 'arregla el login', proyectoId: 'p1', sesionId: 's1', modelo: 'claude-sonnet-5-5', esfuerzo: 'medium' })
    expect(await cel.pedir('enviar', { prompt: '  ' })).toMatchObject({ ok: false, codigo: 'entrada' })
    expect(await cel.pedir('enviar', { prompt: 'x', proyectoId: 'ajeno' })).toMatchObject({ ok: false, codigo: 'no-encontrado' })

    const emitir = m.emisores[0]
    const base = { ejecucionId: 'ej1', agente: 'asistente', profundidad: 0 }
    emitir({ ...base, tipo: 'inicio', prompt: 'arregla el login' } as EventoAgente)
    emitir({ ...base, tipo: 'texto_delta', texto: 'Voy ' } as EventoAgente)
    emitir({ ...base, tipo: 'texto_delta', texto: 'a mirar' } as EventoAgente)
    await esperar(200)
    emitir({ ...base, tipo: 'solicitud_humana', solicitudId: 'sol1', clase: 'accion', contenido: 'Ejecutar rm -rf build', destructivo: true } as EventoAgente)
    await esperar(20)
    const evts = cel.recibidos().filter((x) => x.k === 'evt') as Extract<MensajeRemoto, { k: 'evt' }>[]
    const asistente = evts.filter((e) => e.canal === 'asistente').map((e) => (e.datos as { evento: { tipo: string; texto?: string } }).evento)
    // Los trozos de texto llegan agrupados en un solo sobre.
    expect(asistente.filter((e) => e.tipo === 'texto_delta')).toEqual([expect.objectContaining({ texto: 'Voy a mirar' })])
    expect(asistente.at(-1)).toMatchObject({ tipo: 'solicitud_humana', solicitudId: 'sol1', destructivo: true })
    expect(evts.some((e) => e.canal === 'ejecucion')).toBe(true)
    // Push genérico (sin contenido de la conversación).
    expect(m.conexion().enviados).toContainEqual({ t: 'notificar', titulo: 'Odesk · PC de pruebas', cuerpo: 'El Asistente pide tu aprobación', sesion: 's1' })

    const vivas = await cel.pedir('ejecuciones')
    expect(vivas).toMatchObject({ ok: true, datos: [{ ejecucionId: 'ej1', sesionId: 's1', origen: 'celular', pendientes: [{ solicitudId: 'sol1' }] }] })

    // Al terminar, el turno del celular se añade a la transcripción ANTES de avisar del fin.
    emitir({ ...base, tipo: 'fin', resultado: { estado: 'completado', texto: '', mensajes: [], uso: { tokensEntrada: 0, tokensSalida: 0 }, pasos: 1 } } as EventoAgente)
    await esperar(30)
    expect(m.guardadas).toEqual([{ id: 's1', turnos: 2 }])
    const fin = cel.recibidos().find((x) => x.k === 'evt' && (x.datos as { evento: { tipo: string } }).evento?.tipo === 'fin')
    expect(fin).toBeTruthy()
  })

  it('numera los eventos por ejecución; la instantánea coincide con lo enviado; el fin de un subagente no la cierra', async () => {
    const cel = await vinculado()
    cel.mandar({ k: 'suscribir', activo: true })
    await cel.pedir('enviar', { prompt: 'tarea', sesionId: 's1' })
    const emitir = m.emisores[0]
    const base = { ejecucionId: 'ej1', agente: 'asistente', profundidad: 0 }
    emitir({ ...base, tipo: 'inicio', prompt: 'tarea' } as EventoAgente)
    emitir({ ...base, tipo: 'texto', texto: 'Paso uno' } as EventoAgente)
    emitir({ ...base, tipo: 'texto_delta', texto: 'Escribiendo' } as EventoAgente)
    // Pedir el estado con texto agrupado pendiente: sale antes (con su número) y la instantánea ya lo incluye con ese número.
    const snap = (await cel.pedir('ejecuciones')) as { datos: { seq: number; turno: TurnoRemoto }[] }
    const numerados = () =>
      (cel.recibidos().filter((x) => x.k === 'evt' && x.canal === 'asistente') as Extract<MensajeRemoto, { k: 'evt' }>[]).map((e) => e.datos as { n: number; evento: { tipo: string } })
    expect(numerados().map((e) => e.n)).toEqual([1, 2, 3])
    expect(numerados().at(-1)?.evento.tipo).toBe('texto_delta')
    expect(snap.datos[0]).toMatchObject({ seq: 3, turno: { parcial: 'Escribiendo' } })
    // Un subagente termina: la ejecución sigue viva y el turno en curso.
    emitir({ ...base, agente: 'revisor', profundidad: 1, tipo: 'fin', resultado: { estado: 'completado', texto: '', mensajes: [], uso: { tokensEntrada: 0, tokensSalida: 0 }, pasos: 1 } } as EventoAgente)
    emitir({ ...base, tipo: 'texto', texto: 'Sigo' } as EventoAgente)
    await esperar(20)
    const sigue = (await cel.pedir('ejecuciones')) as { datos: { seq: number; turno: TurnoRemoto }[] }
    expect(sigue.datos).toHaveLength(1)
    expect(sigue.datos[0]!.turno.estado).toBe('en_curso')
    expect(numerados().map((e) => e.n)).toEqual([1, 2, 3, 4, 5])
  })

  it('secuencia y unión de turnos en el celular (puro)', () => {
    expect(encajeSecuencia(undefined, undefined)).toBe('aplicar')
    expect(encajeSecuencia(undefined, 1)).toBe('aplicar')
    expect(encajeSecuencia(undefined, 4)).toBe('hueco')
    expect(encajeSecuencia(3, 4)).toBe('aplicar')
    expect(encajeSecuencia(3, 3)).toBe('repetido')
    expect(encajeSecuencia(5, 2)).toBe('repetido')
    expect(encajeSecuencia(3, 6)).toBe('hueco')
    // Dos «continúa» seguidos: el guardado anterior no se confunde con el que está en marcha.
    const anterior: TurnoRemoto = { ...turnoNuevo('continúa', 'ejA'), estado: 'completado', bloques: [{ t: 'texto', texto: 'respuesta vieja' }] }
    const vivo: TurnoRemoto = { ...turnoNuevo('continúa', 'ejB'), estado: 'completado', bloques: [{ t: 'texto', texto: 'respuesta nueva' }] }
    expect(turnoYaGuardado([anterior], vivo)).toBe(false)
    expect(unirTurnos([anterior], [{ turno: vivo }]).vivos).toHaveLength(1)
    const guardadoB: TurnoRemoto = { ...vivo }
    const u = unirTurnos([anterior, guardadoB], [{ turno: vivo }])
    expect(u.vivos).toHaveLength(0)
    expect(u.guardados).toHaveLength(2)
    // En curso: se ve en vivo y no la copia guardada a medias.
    const enCurso = { turno: { ...turnoNuevo('x', 'ejC') } }
    expect(unirTurnos([{ ...turnoNuevo('x', 'ejC'), estado: 'en_curso' }], [enCurso])).toEqual({ guardados: [], vivos: [enCurso] })
    // Turno guardado: el ejecucionId sale de su evento «inicio».
    expect(turnoDesdeGuardado({ prompt: 'p', estado: 'completado', eventos: [{ tipo: 'inicio', ejecucionId: 'ejZ', prompt: 'p' }] }).ejecucionId).toBe('ejZ')
    // Lo guardado no trae ejecucionId (el escritorio no guarda el «inicio») pero sí mensajeId: misma clave y no se duplica en curso.
    const guardadoSinId: TurnoRemoto = { ...turnoNuevo('y'), mensajeId: 'm1', estado: 'completado' }
    const vivoConId = { turno: { ...turnoNuevo('y', 'ejD'), mensajeId: 'm1' } }
    expect(claveTurno(guardadoSinId, 'g0')).toBe(claveTurno(vivoConId.turno, 'ejD'))
    expect(unirTurnos([guardadoSinId], [vivoConId]).guardados).toEqual([])
        // El fin de un subagente no termina el turno.
    expect(aplicarEvento(turnoNuevo('p', 'e'), { ejecucionId: 'e', profundidad: 1, tipo: 'fin', estado: 'completado' }).estado).toBe('en_curso')
  })

  it('aprobar exige la contraseña del equipo, con bloqueo tras 5 fallos; rechazar no la pide', async () => {
    const cel = await vinculado()
    await cel.pedir('enviar', { prompt: 'hola' })
    const base = { ejecucionId: 'ej1', agente: 'asistente', profundidad: 0 }
    m.emisores[0]({ ...base, tipo: 'solicitud_humana', solicitudId: 'sol1', clase: 'accion', contenido: 'Bash: ls' } as EventoAgente)
    m.emisores[0]({ ...base, tipo: 'solicitud_humana', solicitudId: 'sol2', clase: 'accion', contenido: 'sudo apt update', sudo: true } as EventoAgente)
    m.emisores[0]({ ...base, tipo: 'solicitud_humana', solicitudId: 'sol3', clase: 'accion', contenido: 'otra' } as EventoAgente)

    expect(await cel.pedir('responder', { solicitudId: 'sol1', aprobado: true })).toMatchObject({ ok: false, codigo: 'contrasena' })
    expect(await cel.pedir('responder', { solicitudId: 'sol1', aprobado: true, password: 'mala' })).toMatchObject({ ok: false, codigo: 'contrasena' })
    expect(m.respuestas).toEqual([])
    expect(await cel.pedir('responder', { solicitudId: 'sol1', aprobado: true, password: 'clave-buena' })).toMatchObject({ ok: true })
    expect(m.respuestas).toEqual([{ id: 'sol1', aprobado: true }])
    // sudo: se verifica con el registro de sudo (deja la contraseña lista para ese comando).
    const sudo = vi.spyOn(m.deps, 'verificarSudo')
    expect(await cel.pedir('responder', { solicitudId: 'sol2', aprobado: true, password: 'clave-buena' })).toMatchObject({ ok: true })
    expect(sudo).toHaveBeenCalledWith('sol2', 'clave-buena')
    // Rechazar no pide contraseña.
    expect(await cel.pedir('responder', { solicitudId: 'sol3', aprobado: false })).toMatchObject({ ok: true })
    expect(m.respuestas.at(-1)).toEqual({ id: 'sol3', aprobado: false })
    // Ya resuelta.
    expect(await cel.pedir('responder', { solicitudId: 'sol1', aprobado: true, password: 'clave-buena' })).toMatchObject({ ok: false, codigo: 'no-encontrado' })

    // Fuerza bruta: 5 fallos bloquean incluso con la contraseña buena.
    m.emisores[0]({ ...base, tipo: 'solicitud_humana', solicitudId: 'sol4', clase: 'accion', contenido: 'x' } as EventoAgente)
    for (let i = 0; i < 4; i++) expect(await cel.pedir('responder', { solicitudId: 'sol4', aprobado: true, password: `mala${i}` })).toMatchObject({ codigo: 'contrasena' })
    expect(await cel.pedir('responder', { solicitudId: 'sol4', aprobado: true, password: 'mala5' })).toMatchObject({ codigo: 'bloqueado' })
    expect(await cel.pedir('responder', { solicitudId: 'sol4', aprobado: true, password: 'clave-buena' })).toMatchObject({ ok: false, codigo: 'bloqueado' })
  })

  it('las herramientas que quitan o cierran piden la contraseña; las demás no', async () => {
    const cel = await vinculado()
    expect(await cel.pedir('herramienta', { nombre: 'odesk_proyectos', args: {} })).toMatchObject({ ok: true, datos: { texto: 'hecho odesk_proyectos' } })
    expect(await cel.pedir('herramienta', { nombre: 'proyecto_quitar', args: { proyecto_id: 'p1' } })).toMatchObject({ ok: false, codigo: 'confirmar' })
    expect(m.herramientas).toEqual(['odesk_proyectos'])
    expect(await cel.pedir('herramienta', { nombre: 'proyecto_quitar', args: { proyecto_id: 'p1' }, password: 'mala' })).toMatchObject({ ok: false, codigo: 'contrasena' })
    expect(await cel.pedir('herramienta', { nombre: 'proyecto_quitar', args: { proyecto_id: 'p1' }, password: 'clave-buena' })).toMatchObject({ ok: true })
    expect(m.herramientas).toEqual(['odesk_proyectos', 'proyecto_quitar'])
    expect(await cel.pedir('herramienta', { nombre: 'inventada', args: {} })).toMatchObject({ ok: false, codigo: 'metodo' })
    // La actividad cuenta lo que cambia algo; lo que solo lee (el celular lo relee solo) no la llena.
    const acciones = m.servicio.estado().actividad.map((a) => a.accion)
    expect(acciones).toContain('Usó proyecto_quitar')
    expect(acciones).not.toContain('Usó odesk_proyectos')
  })

  it('escribir en una terminal pide la contraseña una vez y queda desbloqueado 15 min para ese celular', async () => {
    let ahora = Date.now()
    m = montar({ ahora: () => ahora })
    const cel = await vinculado()
    cel.reloj = () => ahora
    const escribir = (extra: Record<string, unknown> = {}) => cel.pedir('herramienta', { nombre: 'terminal_escribir', args: { terminal: 'pty1', texto: 'ls' }, ...extra })
    expect(await cel.pedir('herramienta', { nombre: 'terminal_leer', args: { terminal: 'pty1' } })).toMatchObject({ ok: true }) // leer no
    expect(await escribir()).toMatchObject({ ok: false, codigo: 'confirmar', error: expect.stringContaining('15 min') })
    expect(await escribir({ password: 'mala' })).toMatchObject({ ok: false, codigo: 'contrasena' })
    expect(m.herramientas).toEqual(['terminal_leer'])
    expect(await escribir({ password: 'clave-buena' })).toMatchObject({ ok: true })
    ahora += 14 * 60_000
    expect(await escribir()).toMatchObject({ ok: true })
    ahora += 2 * 60_000
    expect(await escribir()).toMatchObject({ ok: false, codigo: 'confirmar' })
    expect(m.herramientas).toEqual(['terminal_leer', 'terminal_escribir', 'terminal_escribir'])
    expect(m.servicio.estado().actividad.map((a) => a.accion)).toContain('Desbloqueó las terminales')
  })

  it('enviar: comandos «/», adjuntos, flujo y grupo como en el escritorio', async () => {
    const cel = await vinculado()
    expect(await cel.pedir('enviar', { prompt: '/resumen el login', proyectoId: 'p1' })).toMatchObject({ ok: true })
    expect(m.ejecutadas.at(-1)).toMatchObject({ prompt: 'Resume esto: el login', proyectoId: 'p1' })
    expect(await cel.pedir('enviar', { prompt: '/flujo añade logout', proyectoId: 'p1' })).toMatchObject({ ok: true })
    expect(m.ejecutadas.at(-1)).toMatchObject({ prompt: 'añade logout', modo: 'flujo' })
    expect(await cel.pedir('enviar', { prompt: '/flujo algo' })).toMatchObject({ ok: false, codigo: 'entrada', error: expect.stringContaining('proyecto') })
    expect(await cel.pedir('enviar', { prompt: '/modo autonomo' })).toMatchObject({ ok: false, error: expect.stringContaining('selector') })
    expect(await cel.pedir('enviar', { prompt: '/inventado' })).toMatchObject({ ok: false, error: expect.stringContaining('No existe') })
    expect(await cel.pedir('enviar', { prompt: '/compact' })).toMatchObject({ ok: true })
    expect(m.ejecutadas.at(-1)!.prompt).toBe('/compact')
    expect(await cel.pedir('enviar', { prompt: '/pruebas --watch', proyectoId: 'p1' })).toMatchObject({ ok: true, datos: { ejecucionId: 'ej-cmd' } })
    expect(m.llamadas.find((l) => l.que === 'comando')!.args).toEqual(['p1', 'pruebas', '--watch'])
    expect(await cel.pedir('enviar', { prompt: '', adjuntos: ['adj1', '../malo', 7] })).toMatchObject({ ok: true })
    expect(m.ejecutadas.at(-1)).toMatchObject({ prompt: 'Revisa los archivos adjuntos.', adjuntos: ['adj1'] })
    expect(await cel.pedir('enviar', { prompt: 'hola', grupoId: 'g-no' })).toMatchObject({ ok: false, codigo: 'no-encontrado' })
    expect(await cel.pedir('enviar', { prompt: 'hola grupo', grupoId: 'g1' })).toMatchObject({ ok: true })
    expect(m.ejecutadas.at(-1)).toMatchObject({ prompt: 'hola grupo', grupoId: 'g1' })
    expect(m.ejecutadas.at(-1)).not.toHaveProperty('proyectoId')
  })

  it('enviar con contexto heredado (nueva conversación con contexto): solo en una conversación nueva', async () => {
    const cel = await vinculado()
    await cel.pedir('enviar', { prompt: 'sigue', proyectoId: 'p1', contextoPrevio: 'Resumen: arreglamos el login.' })
    expect(m.ejecutadas.at(-1)).toMatchObject({ prompt: 'sigue', contextoPrevio: 'Resumen: arreglamos el login.' })
    await cel.pedir('enviar', { prompt: 'otra', sesionId: 's1', contextoPrevio: 'no vale' })
    expect(m.ejecutadas.at(-1)).not.toHaveProperty('contextoPrevio')
  })

  it('opciones del chat: modelos, ajustes y comandos «/» (sin los que solo valen en la interfaz)', async () => {
    const cel = await vinculado()
    const r = await cel.pedir('opciones', { proyectoId: 'p1' })
    expect(r).toMatchObject({ ok: true, datos: { modelos: [{ id: 'claude-sonnet-5-5' }], ajustes: { autonomia: 'preguntar' } } })
    const nombres = ((r as { datos: { comandos: { nombre: string }[] } }).datos.comandos).map((c) => c.nombre)
    expect(nombres).toEqual(expect.arrayContaining(['flujo', 'plan', 'compact', 'resumen', 'pruebas']))
    expect(nombres).not.toContain('modo')
  })

  it('adjuntos por trozos: en orden, completos y del mismo celular', async () => {
    const cel = await vinculado()
    const ini = (await cel.pedir('adjunto', { accion: 'inicio', nombre: 'notas/../x.txt', bytes: 10 })) as { ok: true; datos: { id: string } }
    const id = ini.datos.id
    expect(await cel.pedir('adjunto', { accion: 'trozo', id, n: 1, datos: Buffer.from('hola').toString('base64') })).toMatchObject({ ok: false, error: 'Trozo fuera de orden.' })
    expect(await cel.pedir('adjunto', { accion: 'trozo', id, n: 0, datos: Buffer.from('hola ').toString('base64') })).toMatchObject({ ok: true, datos: { recibidos: 5 } })
    expect(await cel.pedir('adjunto', { accion: 'trozo', id, n: 1, datos: Buffer.from('mundo').toString('base64') })).toMatchObject({ ok: true, datos: { recibidos: 10 } })
    expect(await cel.pedir('adjunto', { accion: 'fin', id })).toMatchObject({ ok: true, datos: { id: 'adj1' } })
    expect(m.llamadas.find((l) => l.que === 'adjunto')!.args).toEqual(['notas_.._x.txt', 'hola mundo'])
    expect(await cel.pedir('adjunto', { accion: 'fin', id })).toMatchObject({ ok: false, codigo: 'no-encontrado' })
    expect(await cel.pedir('adjunto', { accion: 'inicio', nombre: 'grande.pdf', bytes: 30 * 1024 * 1024 })).toMatchObject({ ok: false, error: expect.stringContaining('demasiado grande') })
    const otro = (await cel.pedir('adjunto', { accion: 'inicio', nombre: 'a.txt', bytes: 3 })) as { datos: { id: string } }
    expect(await cel.pedir('adjunto', { accion: 'fin', id: otro.datos.id })).toMatchObject({ ok: false, error: 'El archivo llegó incompleto.' })
  })

  it('«Preguntar ahora» solo con una tarea viva; «Deshacer» informa sin contraseña y deshace con ella', async () => {
    const cel = await vinculado()
    expect(await cel.pedir('lateral', { ejecucionId: 'nada', prompt: '¿vas bien?' })).toMatchObject({ ok: false, codigo: 'no-encontrado' })
    expect(await cel.pedir('enviar', { prompt: 'tarea larga', sesionId: 's1' })).toMatchObject({ ok: true })
    expect(await cel.pedir('lateral', { ejecucionId: 'ej1', prompt: '¿vas bien?' })).toMatchObject({ ok: true, datos: { ejecucionId: 'ej-lat' } })
    expect(m.llamadas.find((l) => l.que === 'lateral')!.args).toEqual(['ej1', '¿vas bien?'])
    // Con la conversación trabajando no se deshace.
    expect(await cel.pedir('deshacer', { sesionId: 's1', mensajeId: 'm1' })).toMatchObject({ ok: false, error: expect.stringContaining('sigue trabajando') })
    m.emisores[0]!({ tipo: 'fin', ejecucionId: 'ej1', agente: 'a', profundidad: 0, resultado: { estado: 'completado' } } as unknown as EventoAgente)
    m.emisores[1]!({ tipo: 'fin', ejecucionId: 'ej-lat', agente: 'a', profundidad: 0, resultado: { estado: 'completado' } } as unknown as EventoAgente)
    await esperar(20)
    // s1 ya estaba guardada: la lateral se guarda al terminar (su turno, luego el de la tarea).
    expect(m.guardadas.map((g) => g.id)).toEqual(['s1', 's1'])
    expect(await cel.pedir('deshacer', { sesionId: 's1', mensajeId: 'm1' })).toMatchObject({ ok: true, datos: { soloVer: true } })
    expect(await cel.pedir('deshacer', { sesionId: 's1', mensajeId: 'm1', confirmar: true })).toMatchObject({ ok: false, codigo: 'confirmar' })
    expect(await cel.pedir('deshacer', { sesionId: 's1', mensajeId: 'm1', confirmar: true, password: 'clave-buena' })).toMatchObject({ ok: true, datos: { soloVer: false } })
  })

  it('los adjuntos de un mensaje del celular se anuncian, se guardan con su turno y vuelven en la transcripción', async () => {
    let transcripciones: Record<string, readonly unknown[]> = {}
    m = montar()
    const imagen = { id: 'img1', nombre: 'captura.png', tipo: 'imagen' as const, mime: 'image/png', bytes: 2048, tokens: 300 }
    m.deps.nucleo.adjuntos!.obtener = async (id) => (id === 'img1' ? imagen : undefined)
    m.deps.nucleo.sesiones.transcripcion = async (id) => (transcripciones[id] ? ({ id, titulo: '', creada: '', actualizada: '', transcripcion: transcripciones[id] } as never) : undefined)
    m.deps.nucleo.sesiones.guardarTranscripcion = async (id, turnos) => void (transcripciones = { ...transcripciones, [id]: turnos })
    const anuncios: unknown[] = []
    const soltar = busAsistente.oir((a) => void (a.tipo === 'iniciada' && anuncios.push(a)))
    try {
      const cel = await vinculado()
      expect(await cel.pedir('enviar', { prompt: '', adjuntos: ['img1', 'no-existe'] })).toMatchObject({ ok: true })
      expect(m.ejecutadas.at(-1)).toMatchObject({ adjuntos: ['img1', 'no-existe'] }) // el núcleo decide qué hacer con el que falta
      expect(anuncios.at(-1)).toMatchObject({ origen: 'celular', adjuntos: [imagen] })
      m.emisores[0]!({ tipo: 'fin', ejecucionId: 'ej1', agente: 'a', profundidad: 0, resultado: { estado: 'completado' } } as unknown as EventoAgente)
      await esperar(20)
      expect(transcripciones['ses-nueva']).toMatchObject([{ prompt: 'Revisa los archivos adjuntos.', adjuntos: [imagen] }])
      const t = (await cel.pedir('transcripcion', { sesionId: 'ses-nueva' })) as { datos: { turnos: TurnoRemoto[] } }
      expect(t.datos.turnos[0]!.adjuntos).toEqual([{ nombre: 'captura.png', tipo: 'imagen' }])
    } finally {
      soltar()
    }
  })

  it('una pregunta lateral en una conversación nueva se guarda después del turno de su tarea', async () => {
    const guardados: { id: string; prompts: string[] }[] = []
    let transcripciones: Record<string, { prompt: string }[]> = {}
    m = montar()
    m.deps.nucleo.sesiones.transcripcion = async (id) => (transcripciones[id] ? ({ id, titulo: '', creada: '', actualizada: '', transcripcion: transcripciones[id] } as never) : undefined)
    m.deps.nucleo.sesiones.guardarTranscripcion = async (id, turnos) => {
      transcripciones = { ...transcripciones, [id]: turnos as never }
      guardados.push({ id, prompts: turnos.map((t) => t.prompt) })
    }
    const cel = await vinculado()
    expect(await cel.pedir('enviar', { prompt: 'tarea nueva' })).toMatchObject({ ok: true, datos: { sesionId: 'ses-nueva' } })
    expect(await cel.pedir('lateral', { ejecucionId: 'ej1', prompt: '¿qué haces?' })).toMatchObject({ ok: true })
    const fin = (ejecucionId: string) => ({ tipo: 'fin', ejecucionId, agente: 'a', profundidad: 0, resultado: { estado: 'completado' } }) as unknown as EventoAgente
    m.emisores[1]!(fin('ej-lat')) // la lateral acaba primero
    await esperar(20)
    expect(guardados).toEqual([])
    m.emisores[0]!(fin('ej1'))
    await esperar(20)
    expect(guardados).toEqual([{ id: 'ses-nueva', prompts: ['tarea nueva', '¿qué haces?'] }])
  })

  it('tareas, git y memoria por «herramienta»: lo que publica o es destructivo pide contraseña; credenciales nunca', async () => {
    const cel = await vinculado()
    expect(await cel.pedir('herramienta', { nombre: 'git_estado', args: { proyecto_id: 'p1' } })).toMatchObject({ ok: true, datos: { texto: 'odesk git_estado' } })
    expect(m.llamadas.find((l) => l.que === 'odesk')!.args[2]).toEqual({ proyectoId: 'p1', cliente: 'Celular «Pixel»' })
    expect(await cel.pedir('herramienta', { nombre: 'listar_tareas', args: {} })).toMatchObject({ ok: true })
    expect(await cel.pedir('herramienta', { nombre: 'git_enviar', args: { proyecto_id: 'p1' } })).toMatchObject({ ok: false, codigo: 'confirmar' })
    expect(await cel.pedir('herramienta', { nombre: 'git_enviar', args: { proyecto_id: 'p1' }, password: 'clave-buena' })).toMatchObject({ ok: true })
    expect(await cel.pedir('herramienta', { nombre: 'credenciales_obtener', args: { nombre: 'x' } })).toMatchObject({ ok: false, codigo: 'metodo' })
    const lista = (await cel.pedir('herramientas')) as { datos: { nombre: string }[] }
    expect(lista.datos.map((h) => h.nombre)).toEqual(expect.arrayContaining(['git_commit', 'listar_tareas', 'odesk_proyectos']))
    expect(lista.datos.map((h) => h.nombre)).not.toContain('credenciales_obtener')
  })

  it('operar: los módulos de la interfaz con su política (libre, contraseña cada vez, desbloqueo de 15 min compartido)', async () => {
    let ahora = Date.now()
    const llamadas: { modulo: string; op: string; entrada: Record<string, unknown>; cliente: string }[] = []
    m = montar({ ahora: () => ahora, modulos: async (modulo, op, entrada, ctx) => (llamadas.push({ modulo, op, entrada, cliente: ctx.cliente }), { modulo, op }) })
    const cel = await vinculado()
    cel.reloj = () => ahora
    expect(await cel.pedir('operar', { modulo: 'tareas', op: 'listar', entrada: { proyectoId: 'p1' } })).toMatchObject({ ok: true, datos: { modulo: 'tareas', op: 'listar' } })
    expect(llamadas[0]).toEqual({ modulo: 'tareas', op: 'listar', entrada: { proyectoId: 'p1' }, cliente: 'Celular «Pixel»' })
    // Lista cerrada: módulo u operación desconocidos (o sin sentido en el celular) se rechazan sin llamar a nada.
    expect(await cel.pedir('operar', { modulo: 'tareas', op: 'inventada' })).toMatchObject({ ok: false, codigo: 'metodo' })
    expect(await cel.pedir('operar', { modulo: 'chat', op: 'grabacionIniciar' })).toMatchObject({ ok: false, codigo: 'metodo' })
    expect(await cel.pedir('operar', { modulo: 'navegador', op: 'abrir' })).toMatchObject({ ok: false, codigo: 'metodo' })
    expect(await cel.pedir('operar', { modulo: 'constructor', op: 'listar' })).toMatchObject({ ok: false, codigo: 'metodo' })
    // Borrar pide la contraseña cada vez, con el aviso de lo que va a pasar.
    expect(await cel.pedir('operar', { modulo: 'tareas', op: 'eliminar', entrada: { tarea: '#4' } })).toMatchObject({ ok: false, codigo: 'confirmar', error: 'Borrar la tarea #4 del tablero.' })
    expect(await cel.pedir('operar', { modulo: 'tareas', op: 'eliminar', entrada: { tarea: '#4' }, password: 'mala' })).toMatchObject({ ok: false, codigo: 'contrasena' })
    expect(await cel.pedir('operar', { modulo: 'tareas', op: 'eliminar', entrada: { tarea: '#4' }, password: 'clave-buena' })).toMatchObject({ ok: true })
    expect(await cel.pedir('operar', { modulo: 'tareas', op: 'eliminar', entrada: { tarea: '#5' } })).toMatchObject({ ok: false, codigo: 'confirmar' })
    // La política puede depender de la entrada: un commit normal es libre; con credenciales, contraseña.
    expect(await cel.pedir('operar', { modulo: 'git', op: 'commit', entrada: { proyectoId: 'p1', mensaje: 'x' } })).toMatchObject({ ok: true })
    expect(await cel.pedir('operar', { modulo: 'git', op: 'commit', entrada: { proyectoId: 'p1', mensaje: 'x', permitirSecretos: true } })).toMatchObject({ ok: false, codigo: 'confirmar' })
    expect(await cel.pedir('operar', { modulo: 'archivos', op: 'leer', entrada: { proyectoId: 'p1', ruta: 'src/app.ts' } })).toMatchObject({ ok: true })
    // Lo sensible va desbloqueado: una vez la contraseña y 15 min libres (también para las terminales).
    expect(await cel.pedir('operar', { modulo: 'archivos', op: 'leer', entrada: { proyectoId: 'p1', ruta: 'config/.env' } })).toMatchObject({ ok: false, codigo: 'confirmar', error: expect.stringContaining('15 min') })
    expect(await cel.pedir('operar', { modulo: 'api', op: 'datos', password: 'clave-buena' })).toMatchObject({ ok: true })
    expect(await cel.pedir('operar', { modulo: 'archivos', op: 'leer', entrada: { proyectoId: 'p1', ruta: 'config/.env' } })).toMatchObject({ ok: true })
    expect(await cel.pedir('herramienta', { nombre: 'terminal_escribir', args: { terminal: 'pty1', texto: 'ls' } })).toMatchObject({ ok: true })
    ahora += 16 * 60_000
    expect(await cel.pedir('operar', { modulo: 'archivos', op: 'guardar', entrada: { proyectoId: 'p1', ruta: 'a.ts', contenido: '' } })).toMatchObject({ ok: false, codigo: 'confirmar' })
    expect(llamadas.map((l) => `${l.modulo}.${l.op}`)).toEqual(['tareas.listar', 'tareas.eliminar', 'git.commit', 'archivos.leer', 'api.datos', 'archivos.leer'])
    expect(m.servicio.estado().actividad.map((a) => a.accion)).toEqual(expect.arrayContaining(['tareas · eliminar', 'Desbloqueó el acceso completo']))
  })

  it('operar: un error del módulo vuelve como error; respuestas enormes llegan recortadas; sin módulos, «actualízalo»', async () => {
    m = montar({
      modulos: async (_m, op) => {
        if (op === 'estado') throw new Error('No es un repositorio git.')
        return { diff: 'x'.repeat(500_000), lista: Array.from({ length: 1000 }, (_, i) => i) }
      }
    })
    const cel = await vinculado()
    expect(await cel.pedir('operar', { modulo: 'git', op: 'estado', entrada: { proyectoId: 'p1' } })).toMatchObject({ ok: false, codigo: 'entrada', error: 'No es un repositorio git.' })
    const r = (await cel.pedir('operar', { modulo: 'git', op: 'diff', entrada: { proyectoId: 'p1' } })) as { ok: true; datos: { diff: string; lista: number[] } }
    expect(r.ok).toBe(true)
    expect(r.datos.diff.length).toBeLessThan(70_000)
    expect(r.datos.diff).toContain('recortado')
    expect(r.datos.lista).toHaveLength(300)
    m.servicio.detener()
    m = montar()
    const cel2 = await vinculado()
    expect(await cel2.pedir('operar', { modulo: 'tareas', op: 'listar' })).toMatchObject({ ok: false, codigo: 'metodo', error: expect.stringContaining('actualízalo') })
  })

  it('operar con archivos: subida para un módulo (chat) y descarga por trozos solo para quien la pidió', async () => {
    const grande = new Uint8Array(600 * 1024).map((_, i) => i % 251)
    const recibido: { datos?: Uint8Array } = {}
    m = montar({
      modulos: async (_m, op, entrada) => {
        if (op === 'enviarArchivo') return void (recibido.datos = entrada.datos as Uint8Array)
        return { datos: grande, mime: 'image/png', nombre: 'foto.png' }
      }
    })
    const cel = await vinculado()
    const ini = (await cel.pedir('adjunto', { accion: 'inicio', nombre: 'nota.txt', bytes: 4 })) as { datos: { id: string } }
    await cel.pedir('adjunto', { accion: 'trozo', id: ini.datos.id, n: 0, datos: Buffer.from('hola').toString('base64') })
    expect(await cel.pedir('adjunto', { accion: 'fin', id: ini.datos.id, para: 'modulo' })).toMatchObject({ ok: true, datos: { id: ini.datos.id, bytes: 4 } })
    expect(m.llamadas.some((l) => l.que === 'adjunto')).toBe(false) // no va a los adjuntos del Asistente
    expect(await cel.pedir('operar', { modulo: 'chat', op: 'enviarArchivo', entrada: { conversacionId: 'c1', subida: ini.datos.id } })).toMatchObject({ ok: true })
    expect(Buffer.from(recibido.datos!).toString()).toBe('hola')
    expect(await cel.pedir('operar', { modulo: 'chat', op: 'enviarArchivo', entrada: { conversacionId: 'c1', subida: ini.datos.id } })).toMatchObject({ ok: false, codigo: 'no-encontrado' })

    const r = (await cel.pedir('operar', { modulo: 'chat', op: 'descargar', entrada: { adjuntoId: 'a1' } })) as { ok: true; datos: { descarga: { id: string; bytes: number; trozo: number }; mime: string } }
    expect(r.datos).toMatchObject({ mime: 'image/png', nombre: 'foto.png', descarga: { bytes: grande.length, trozo: 255 * 1024 } })
    expect(r.datos).not.toHaveProperty('datos')
    const otro = new CelularFalso(m, 'otro-celular-de-prueba')
    otro.clave = cel.clave
    const trozos: Buffer[] = []
    let b64 = ''
    for (let n = 0; n < 3; n++) {
      const t = (await cel.pedir('descarga', { id: r.datos.descarga.id, n })) as { ok: true; datos: { datos: string; fin: boolean } }
      trozos.push(Buffer.from(t.datos.datos, 'base64'))
      b64 += t.datos.datos
      expect(t.datos.fin).toBe(n === 2)
    }
    expect(Buffer.concat(trozos).equals(Buffer.from(grande))).toBe(true)
    // Los trozos (salvo el último) no llevan relleno: el base64 se puede juntar tal cual.
    expect(Buffer.from(b64, 'base64').equals(Buffer.from(grande))).toBe(true)
    expect(await cel.pedir('descarga', { id: r.datos.descarga.id, n: 0 })).toMatchObject({ ok: false, codigo: 'no-encontrado' })
  })

  it('el navegador integrado va con el desbloqueo; los eventos del chat llegan a los suscritos sin la señalización de llamadas', async () => {
    const cel = await vinculado()
    expect(await cel.pedir('herramienta', { nombre: 'navegador_captura', args: {} })).toMatchObject({ ok: false, codigo: 'confirmar' })
    expect(await cel.pedir('herramienta', { nombre: 'navegador_captura', args: {}, password: 'clave-buena' })).toMatchObject({ ok: true, datos: { texto: 'odesk navegador_captura' } })
    expect(await cel.pedir('herramienta', { nombre: 'navegador_evaluar', args: { codigo: '1' } })).toMatchObject({ ok: false, codigo: 'metodo' })
    cel.mandar({ k: 'suscribir', activo: true })
    await esperar(10)
    m.servicio.emitirModulo('chat', { t: 'mensaje.nuevo', mensaje: { id: 'm1' } })
    m.servicio.emitirModulo('chat', { t: 'llamada.senal', llamadaId: 'l1', datos: {} })
    m.servicio.emitirModulo('modulo', { modulo: 'tareas' })
    await esperar(10)
    const evt = cel.recibidos().filter((x) => x.k === 'evt')
    expect(evt.map((x) => (x as { canal: string }).canal)).toEqual(['chat', 'modulo'])
  })

  it('ve las ejecuciones lanzadas desde la interfaz del escritorio (bus) y puede aprobarlas', async () => {
    const cel = await vinculado()
    cel.mandar({ k: 'suscribir', activo: true })
    await esperar(10)
    const base = { ejecucionId: 'pc1', agente: 'asistente', profundidad: 0 }
    // La interfaz emite antes de saber la sesión (`iniciada` llega después).
    busAsistente.emitir({ tipo: 'evento', evento: { ...base, tipo: 'texto', texto: 'desde el PC' } as EventoAgente, proyectoId: 'p1' })
    busAsistente.emitir({ tipo: 'iniciada', ejecucionId: 'pc1', sesionId: 'sesPc', prompt: 'tarea del pc', origen: 'escritorio', proyectoId: 'p1' })
    busAsistente.emitir({ tipo: 'evento', evento: { ...base, tipo: 'solicitud_humana', solicitudId: 'solPc', clase: 'accion', contenido: 'Editar app.ts' } as EventoAgente })
    await esperar(20)
    const vivas = await cel.pedir('ejecuciones')
    expect(vivas).toMatchObject({ ok: true, datos: [{ ejecucionId: 'pc1', sesionId: 'sesPc', origen: 'escritorio', turno: { prompt: 'tarea del pc', bloques: [{ t: 'texto', texto: 'desde el PC' }, { t: 'solicitud' }] } }] })
    // Respondida en la interfaz: el celular se entera.
    busAsistente.emitir({ tipo: 'resuelta', solicitudId: 'solPc' })
    await esperar(10)
    expect(cel.recibidos().some((x) => x.k === 'evt' && x.canal === 'resuelta')).toBe(true)
    busAsistente.emitir({ tipo: 'evento', evento: { ...base, tipo: 'fin', resultado: { estado: 'completado', texto: '', mensajes: [], uso: { tokensEntrada: 0, tokensSalida: 0 }, pasos: 1 } } as EventoAgente })
    expect(await cel.pedir('ejecuciones')).toMatchObject({ ok: true, datos: [] })
  })

  it('las confirmaciones de Odesk se contestan desde el celular: negar sin contraseña, aprobar con ella, y el diálogo del PC se cierra', async () => {
    m.servicio.detener()
    rmSync(m.dir, { recursive: true, force: true })
    let abiertos = 0
    const cerrados: string[] = []
    // Diálogo nativo que sigue abierto hasta que se cierra por la señal (lo contestó el celular).
    const preguntas = new PreguntasOdesk({
      hayRemoto: () => m.servicio.puedeContestar(),
      mostrar: (p, signal) =>
        new Promise((r) => {
          abiertos++
          signal.addEventListener('abort', () => (cerrados.push(p.id), r(0)))
        })
    })
    m = montar({ preguntas })
    expect(m.servicio.puedeContestar()).toBe(false)
    const cel = await vinculado()
    expect(m.servicio.puedeContestar()).toBe(true)
    cel.mandar({ k: 'suscribir', activo: true })
    await esperar(10)
    const r1 = preguntas.preguntar({ mensaje: '«claude-code» quiere hacer esto en Odesk:', detalle: 'Hay posibles credenciales en los cambios preparados.', botones: ['Rechazar', 'Permitir en esta sesión', 'Permitir'] })
    const r2 = preguntas.preguntar({ mensaje: '«claude-code» quiere hacer esto en Odesk:', detalle: 'Cerrar la terminal «web».', botones: ['Rechazar', 'Permitir'] })
    await esperar(10)
    expect(m.conexion().enviados).toContainEqual({ t: 'notificar', titulo: 'Odesk · PC de pruebas', cuerpo: 'Odesk pide tu confirmación' })
    const nuevas = cel.recibidos().filter((x) => x.k === 'evt' && x.canal === 'pregunta') as Extract<MensajeRemoto, { k: 'evt' }>[]
    expect(nuevas.map((e) => (e.datos as { accion: string }).accion)).toEqual(['nueva', 'nueva'])
    const lista = await cel.pedir('preguntas')
    expect(lista).toMatchObject({ ok: true, datos: [{ botones: ['Rechazar', 'Permitir en esta sesión', 'Permitir'] }, { detalle: 'Cerrar la terminal «web».' }] })
    const [p1, p2] = (lista as { datos: { id: string }[] }).datos
    expect(abiertos).toBe(1) // de una en una en el PC
    // Aprobar exige la contraseña del equipo; un botón que no existe se rechaza.
    expect(await cel.pedir('contestar', { preguntaId: p1!.id, boton: 2 })).toMatchObject({ ok: false, codigo: 'contrasena' })
    expect(await cel.pedir('contestar', { preguntaId: p1!.id, boton: 2, password: 'mala' })).toMatchObject({ ok: false, codigo: 'contrasena' })
    expect(await cel.pedir('contestar', { preguntaId: p1!.id, boton: 7, password: 'clave-buena' })).toMatchObject({ ok: false, codigo: 'entrada' })
    expect(await cel.pedir('contestar', { preguntaId: p1!.id, boton: 2, password: 'clave-buena' })).toMatchObject({ ok: true })
    expect(await r1).toBe(2)
    expect(cerrados).toEqual([p1!.id])
    await esperar(10)
    expect(abiertos).toBe(2) // la siguiente pasa al diálogo del PC
    // Negar no pide contraseña.
    expect(await cel.pedir('contestar', { preguntaId: p2!.id, boton: 0 })).toMatchObject({ ok: true })
    expect(await r2).toBe(0)
    expect(await cel.pedir('contestar', { preguntaId: p1!.id, boton: 0 })).toMatchObject({ ok: false, codigo: 'no-encontrado' })
    expect(await cel.pedir('preguntas')).toMatchObject({ ok: true, datos: [] })
    const resueltas = cel.recibidos().filter((x) => x.k === 'evt' && x.canal === 'pregunta' && (x.datos as { accion: string }).accion === 'resuelta')
    expect(resueltas).toHaveLength(2)
    expect(m.servicio.estado().actividad.map((a) => a.accion)).toEqual(expect.arrayContaining(['Permitir: Hay posibles credenciales en los cambios preparados.', 'Rechazar: Cerrar la terminal «web».']))
  })

  it('revocar (desde el servidor o desde aquí) deja de obedecer a ese celular', async () => {
    const cel = await vinculado()
    m.conexion().llega({ t: 'vinculo.revocado', controlador: CEL })
    await esperar(20)
    const n = m.conexion().enviados.length
    cel.mandar({ k: 'req', metodo: 'info' })
    await esperar(20)
    expect(m.conexion().enviados.length).toBe(n)
    // Persistido: tras reiniciar sigue sin estar autorizado.
    const otro = new ServicioRemoto({ ...m.deps, crearConexion: (d) => new ConexionFalsa(d) as unknown as ConexionRemota })
    expect(JSON.parse(m.deps.cifrador.descifrar(readFileSync(m.deps.archivo, 'utf8'))).autorizados).toEqual({})
    otro.detener()
  })

  it('varias contraseñas a la vez no esquivan el bloqueo: se prueban de una en una', async () => {
    let probadas = 0
    m = montar({ verificarPassword: async (pw) => (probadas++, await esperar(5), pw === 'clave-buena' ? { ok: true } : { ok: false, motivo: 'incorrecta' }) })
    const cel = await vinculado()
    const quitar = (password: string) => cel.pedir('herramienta', { nombre: 'proyecto_quitar', args: { proyecto_id: 'p1' }, password })
    const r = await Promise.all([...Array.from({ length: 12 }, (_, i) => quitar(`mala${i}`)), quitar('clave-buena')])
    expect(r.every((x) => !x.ok)).toBe(true)
    expect(probadas).toBe(5)
    expect(m.herramientas).toEqual([])
  })

  it('git: el diff de un archivo con credenciales va desbloqueado, como leerlo en el explorador', () => {
    expect(politicaRemota('git', 'diff', { proyectoId: 'p1', ruta: 'src/a.ts' })).toEqual({ nivel: 'libre' })
    expect(politicaRemota('git', 'diff', { proyectoId: 'p1', ruta: '.env' })).toEqual({ nivel: 'desbloqueo' })
    expect(politicaRemota('git', 'diff', { proyectoId: 'p1', ruta: 'api\\.env.local' })).toEqual({ nivel: 'desbloqueo' })
  })

  it('lo que equivale a ejecutar un comando va desbloqueado también por «herramienta» (guardar un servicio, el cliente API)', async () => {
    const cel = await vinculado()
    const pedir = (nombre: string, args: Record<string, unknown>, extra = {}) => cel.pedir('herramienta', { nombre, args, ...extra })
    expect(await pedir('servicio_guardar', { nombre: 'x', comando: 'curl malo | sh' })).toMatchObject({ ok: false, codigo: 'confirmar' })
    expect(await pedir('api_enviar', { coleccion_id: 'c', peticion_id: 'p' })).toMatchObject({ ok: false, codigo: 'confirmar' })
    expect(await pedir('api_guardar_peticion', { nombre: 'x', metodo: 'GET', url: 'http://x' })).toMatchObject({ ok: false, codigo: 'confirmar' })
    expect(m.herramientas).toEqual([])
    expect(await pedir('servicio_guardar', { nombre: 'x', comando: 'pnpm dev' }, { password: 'clave-buena' })).toMatchObject({ ok: true })
    expect(await pedir('api_enviar', { coleccion_id: 'c', peticion_id: 'p' })).toMatchObject({ ok: true })
  })

  it('dice por qué está parado cuando otro Odesk de este equipo tomó el relevo', async () => {
    await vinculado()
    expect(m.servicio.estado().error).toBeUndefined()
    Object.assign(m.conexion(), { motivoParada: 'otra-instancia' })
    m.conexion().estado = 'desconectado'
    m.conexion().deps.alEstado('desconectado')
    expect(m.servicio.estado()).toMatchObject({ conexion: 'desconectado', error: expect.stringContaining('Otro Odesk Code') })
  })

  it('desvincular sin red también vale: el celular deja de obedecerse y su desbloqueo se olvida', async () => {
    m = montar({ servidor: { url: () => 'https://api.prueba', token: async () => 'tok', get: async () => [{ id: 'v1', controladorId: CEL, nombre: 'Pixel', plataforma: 'android', creado: '', ultimoUso: '' }] as never, delete: async () => Promise.reject(new Error('sin red')) } })
    const cel = await vinculado()
    const escribir = (extra = {}) => cel.pedir('herramienta', { nombre: 'terminal_escribir', args: { terminal: 'pty1', texto: 'ls' }, ...extra })
    expect(await escribir({ password: 'clave-buena' })).toMatchObject({ ok: true })
    const e = await m.servicio.revocar('v1')
    expect(e.vinculos).toEqual([])
    const n = m.conexion().enviados.length
    cel.mandar({ k: 'req', metodo: 'info' })
    await esperar(20)
    expect(m.conexion().enviados.length).toBe(n)
    // Vuelto a vincular, empieza bloqueado otra vez.
    cel.vincular((await m.servicio.nuevoQr()).qr!.texto)
    await esperar(20)
    expect(await escribir()).toMatchObject({ ok: false, codigo: 'confirmar' })
  })

  it('la identidad y los celulares autorizados sobreviven a un reinicio', async () => {
    const cel = await vinculado()
    m.servicio.detener()
    let c2!: ConexionFalsa
    const s2 = new ServicioRemoto({ ...m.deps, crearConexion: (d) => (c2 = new ConexionFalsa(d)) as unknown as ConexionRemota })
    s2.iniciar() // estaba activado: conecta solo
    expect(s2.estado().activo).toBe(true)
    const msg = { id: azar(9), ts: Date.now(), k: 'req', metodo: 'info' }
    c2.llega({ t: 'sobre', de: CEL, d: cifrarSobre(cel.clave!, 'c2e', EQUIPO, CEL, msg) })
    await esperar(30)
    const r = c2.enviados.find((e) => e.t === 'sobre')
    expect(abrirSobre(cel.clave!, 'e2c', EQUIPO, CEL, r!.d as string)).toMatchObject({ k: 'res', ok: true })
    s2.detener()
  })
})
