import { describe, expect, it } from 'vitest'
import type { Compilacion, OperacionesCompilaciones } from '@shared/compilaciones'
import { HERRAMIENTAS_COMPILACIONES } from '@shared/compilaciones-herramientas'
import { HERRAMIENTAS_ODESK } from '@shared/herramientas-odesk'
import { PUEDEN_CONFIRMAR } from '@shared/app-herramientas'
import { politicaRemota } from '@shared/remoto-modulos'
import { ControlCompilacionesIA, resumenParaIa } from '../src/main/compilaciones/ia'
import { crearEjecutorOdesk } from '../src/main/core/herramientas-odesk'
import type { ModuloCompilaciones } from '../src/main/compilaciones/modulo'

// Datos falsos solo para la prueba.
const c = (extra: Partial<Compilacion>): Compilacion => ({
  id: 'c1',
  config: { proyectoId: 'p1', app: 'movil', plataforma: 'android', motor: 'eas-local', entorno: 'local', formato: 'apk' },
  proyectoNombre: 'Tienda',
  appNombre: 'movil',
  estado: 'exito',
  fases: [],
  creada: 0,
  log: '/l',
  artefacto: { ruta: '/a/movil.apk', nombre: 'movil.apk', tamano: 50 * 1024 * 1024 },
  ...extra
})

function moduloFalso(llamadas: { op: string; e: unknown }[]): ModuloCompilaciones {
  const respuestas: Partial<{ [K in keyof OperacionesCompilaciones]: OperacionesCompilaciones[K]['salida'] }> = {
    opciones: {
      so: 'linux',
      apps: [{ ruta: 'movil', nombre: 'movil', tipo: 'expo-administrado', gestor: 'npm', raizPaquetes: '', tieneEasJson: true, perfiles: ['preview'], androidNativo: false, iosNativo: false }],
      app: { ruta: 'movil', nombre: 'movil', tipo: 'expo-administrado', gestor: 'npm', raizPaquetes: '', tieneEasJson: true, perfiles: ['preview'], androidNativo: false, iosNativo: false },
      motores: [
        { motor: 'eas-local', plataforma: 'android', disponible: true },
        { motor: 'eas-nube', plataforma: 'android', disponible: true },
        { motor: 'eas-local', plataforma: 'ios', disponible: false, motivo: 'iOS local requiere macOS con Xcode. Usa EAS nube.', alternativa: 'eas-nube' }
      ],
      entornos: [{ id: 'local', nombre: 'Local', deSerie: true }],
      ips: [{ interfaz: 'wlan0', ip: '192.168.1.5' }],
      ipElegida: '192.168.1.5',
      keystores: []
    },
    iniciar: { ok: true, compilacion: c({ estado: 'en-cola' }) },
    historial: [c({}), c({ id: 'c2', fijada: true })],
    estado: [],
    previaLimpieza: [{ categoria: 'gradle-caches', ruta: '/h/.gradle/caches', bytes: 9 * 1024 ** 3, descripcion: 'x' }],
    limpiar: { liberado: 9 * 1024 ** 3, borrados: [{ categoria: 'gradle-caches', ruta: '/h/.gradle/caches', bytes: 9 * 1024 ** 3, descripcion: 'x' }], errores: [] },
    borrar: { liberado: 1, borrados: [], errores: [] }
  }
  return {
    servicio: {} as ModuloCompilaciones['servicio'],
    operar: (async (op: keyof OperacionesCompilaciones, e: unknown) => {
      llamadas.push({ op, e })
      return respuestas[op]
    }) as ModuloCompilaciones['operar'],
    arrancar: async () => undefined,
    cerrar: async () => undefined
  }
}

describe('herramientas compilaciones_* del MCP odesk', () => {
  it('están en el servidor odesk con sus niveles de riesgo', () => {
    const r = Object.fromEntries(HERRAMIENTAS_COMPILACIONES.map((h) => [h.nombre, h.riesgo]))
    expect(r).toMatchObject({ compilaciones_opciones: 'lectura', compilaciones_estado: 'lectura', compilaciones_historial: 'lectura', compilaciones_log: 'lectura', compilaciones_diagnostico: 'lectura', compilaciones_cancelar: 'escritura', compilaciones_iniciar: 'ejecucion', compilaciones_limpiar: 'ejecucion', compilaciones_borrar: 'ejecucion' })
    for (const h of HERRAMIENTAS_COMPILACIONES) expect(HERRAMIENTAS_ODESK).toContain(h)
    expect(PUEDEN_CONFIRMAR.has('compilaciones_limpiar')).toBe(true)
    expect(PUEDEN_CONFIRMAR.has('compilaciones_esperar')).toBe(true)
  })

  it('iniciar local elige el mejor motor sin pedir confirmación', async () => {
    const llamadas: { op: string; e: unknown }[] = []
    let preguntas = 0
    const ia = new ControlCompilacionesIA(moduloFalso(llamadas), async () => (preguntas++, true))
    const r = await ia.ejecutar('compilaciones_iniciar', { plataforma: 'android' }, { proyectoId: 'p1' })
    expect(r.error).toBeFalsy()
    expect(preguntas).toBe(0)
    const iniciar = llamadas.find((l) => l.op === 'iniciar')!.e as { config: { motor: string; entorno: string; formato: string; ip: string } }
    expect(iniciar.config).toMatchObject({ motor: 'eas-local', entorno: 'local', formato: 'apk', ip: '192.168.1.5' })
  })

  it('EAS nube gasta créditos: se confirma en Odesk y sin permiso no compila', async () => {
    const llamadas: { op: string; e: unknown }[] = []
    let pregunta = ''
    const ia = new ControlCompilacionesIA(moduloFalso(llamadas), async (p) => ((pregunta = p), false))
    const r = await ia.ejecutar('compilaciones_iniciar', { plataforma: 'android', motor: 'eas-nube', formato: 'aab', entorno: 'local' }, { proyectoId: 'p1', cliente: 'claude-code' })
    expect(r.error).toBe(true)
    expect(pregunta).toMatch(/GASTA CRÉDITOS/)
    expect(llamadas.some((l) => l.op === 'iniciar')).toBe(false)
  })

  it('limpiar pregunta con el tamaño real y solo borra si se acepta', async () => {
    const llamadas: { op: string; e: unknown }[] = []
    let pregunta = ''
    const ia = new ControlCompilacionesIA(moduloFalso(llamadas), async (p) => ((pregunta = p), true))
    const r = await ia.ejecutar('compilaciones_limpiar', { categorias: ['gradle-caches', 'no-existe'] }, {})
    expect(pregunta).toContain('9,0 GB')
    expect(pregunta).toContain('/h/.gradle/caches')
    expect(llamadas.find((l) => l.op === 'limpiar')!.e).toEqual({ categorias: ['gradle-caches'], modo: 'borrar' })
    expect(r.texto).toContain('9,0 GB')
  })

  it('borrar artefactos avisa de los fijados y va a la papelera por defecto', async () => {
    const llamadas: { op: string; e: unknown }[] = []
    let pregunta = ''
    const ia = new ControlCompilacionesIA(moduloFalso(llamadas), async (p) => ((pregunta = p), true))
    await ia.ejecutar('compilaciones_borrar', { ids: ['c1', 'c2'] }, {})
    expect(pregunta).toContain('FIJADO')
    expect(pregunta).toContain('100 MB')
    expect(llamadas.find((l) => l.op === 'borrar')!.e).toEqual({ ids: ['c1', 'c2'], modo: 'papelera' })
  })

  it('el ejecutor común valida y delega (y sin Odesk abierto lo dice)', async () => {
    const llamadas: { op: string; e: unknown }[] = []
    const ia = new ControlCompilacionesIA(moduloFalso(llamadas), async () => true)
    const base = { tareas: {} as never, github: {} as never, carpetaDe: async () => '/x' }
    const con = crearEjecutorOdesk({ ...base, compilaciones: () => ia })
    const sin = crearEjecutorOdesk(base)
    expect((await con('compilaciones_historial', {})).texto).toContain('"id": "c1"')
    expect((await sin('compilaciones_historial', {})).texto).toMatch(/Odesk Code abierto/)
    expect((await con('compilaciones_iniciar', { plataforma: 'windows' })).error).toBe(true)
  })

  it('resumen para la IA: estado, versión, artefacto y diagnóstico con el comando para la persona', () => {
    const r = resumenParaIa(c({ estado: 'error', error: { resumen: 'FAILURE', diagnosticos: [{ id: 'licencias', titulo: 'Licencias', causa: 'x', solucion: 'y', comando: 'sdkmanager --licenses' }] } }))
    expect(r).toMatchObject({ id: 'c1', estado: 'error', diagnostico: [{ causa: 'Licencias', comando_para_la_persona: 'sdkmanager --licenses' }] })
  })
})

describe('control desde el celular', () => {
  it('libre: estado, historial y opciones; desbloqueo: iniciar y cancelar; contraseña: limpiar y borrar', () => {
    for (const op of ['estado', 'historial', 'opciones']) expect(politicaRemota('compilaciones', op, {})?.nivel).toBe('libre')
    for (const op of ['iniciar', 'cancelar', 'instalar', 'descargar', 'variables']) expect(politicaRemota('compilaciones', op, {})?.nivel).toBe('desbloqueo')
    for (const op of ['limpiar', 'borrar']) expect(politicaRemota('compilaciones', op, { categorias: ['npm'] })?.nivel).toBe('contrasena')
    expect(politicaRemota('compilaciones', 'escribir', {})).toBeUndefined() // escribir en la pty no se expone
    expect(politicaRemota('compilaciones', 'guardarAjustes', {})).toBeUndefined()
  })
})
