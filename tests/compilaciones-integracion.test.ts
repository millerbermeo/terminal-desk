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

  it('en «Autónomo» solo pregunta lo muy importante: créditos de EAS, borrar sin papelera o lo fijado', async () => {
    const llamadas: { op: string; e: unknown }[] = []
    const preguntas: string[] = []
    const ia = new ControlCompilacionesIA(moduloFalso(llamadas), async (p) => (preguntas.push(p), true))
    const auto = { proyectoId: 'p1', autonomo: true }
    await ia.ejecutar('compilaciones_limpiar', { categorias: ['gradle-caches'], papelera: true }, auto)
    expect(preguntas).toEqual([])
    expect(llamadas.find((l) => l.op === 'limpiar')!.e).toEqual({ categorias: ['gradle-caches'], modo: 'papelera' })
    await ia.ejecutar('compilaciones_limpiar', { categorias: ['gradle-caches'] }, auto)
    expect(preguntas).toHaveLength(1) // borrar sin papelera
    await ia.ejecutar('compilaciones_borrar', { ids: ['c1', 'c2'] }, auto)
    expect(preguntas.at(-1)).toContain('FIJADO')
    await ia.ejecutar('compilaciones_iniciar', { plataforma: 'android', motor: 'eas-nube', formato: 'aab', entorno: 'local' }, auto)
    expect(preguntas.at(-1)).toMatch(/GASTA CRÉDITOS/)
    expect(preguntas).toHaveLength(3)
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

describe('configurar y gestionar el módulo desde el Asistente', () => {
  /** Módulo falso con estado: variables, ajustes y lo que se pidió. */
  function moduloConEstado() {
    const llamadas: { op: string; e: unknown }[] = []
    const estado = {
      variables: [
        { clave: 'EXPO_PUBLIC_API_URL', valor: 'http://{{LAN_IP}}:3000/api' },
        { clave: 'SENTRY_TOKEN', valor: 'secreto-de-prueba' }
      ],
      enGitignore: false,
      ajustes: { carpetaArtefactos: '/a', carpetaTrabajo: '/t', retencionPorGrupo: 5, retencionTotalGb: 20, retencionModo: 'papelera', discoMinimoGb: 10, ramMinimaGb: 3, avisoDiscoGb: 15, paralelas: 1, gradle: { xmx: '4g', metaspace: '1g', workers: null, daemon: false }, rutas: {}, limpiezaProgramada: 'nunca', descargaMovilMaxMb: 100 }
    }
    const base = moduloFalso([])
    const operar = (async (op: string, e: Record<string, unknown>) => {
      llamadas.push({ op, e })
      switch (op) {
        case 'variables':
          return { variables: estado.variables.map((v) => ({ ...v })), archivo: '/p/movil/.env.appbuild.local', existe: true, enGitignore: estado.enGitignore }
        case 'guardarVariables':
          estado.variables = e.variables as typeof estado.variables
          return { ok: true }
        case 'ajustes':
          return estado.ajustes
        case 'guardarAjustes':
          Object.assign(estado.ajustes, e.ajustes)
          return estado.ajustes
        case 'keystores':
          return []
        case 'gradleBloque':
          return { aplicado: false, archivo: '/g', sugerido: { xmx: '6g', metaspace: '1g', workers: null, daemon: false } }
        case 'resumen':
          return { perfilBase: 'preview', perfil: {}, variables: [], avisos: [{ id: 'cleartext', texto: 'Release con http://' }], nombreArtefacto: 'movil.apk', autoIncrementoPerfil: false }
        case 'diagnostico':
          return [
            { id: 'java', grupo: 'android', nombre: 'Java', estado: 'error', detalle: 'No está instalado', solucion: 'Instala JDK 17', comando: 'sudo apt install openjdk-17-jdk' },
            { id: 'xcode', grupo: 'ios', nombre: 'Xcode', estado: 'error', detalle: 'Solo macOS' },
            { id: 'node', grupo: 'herramientas', nombre: 'Node', estado: 'ok', detalle: '22' }
          ]
        case 'recompilar':
          return { ok: true, compilacion: c({ id: 'c9', estado: 'en-cola' }) }
        case 'instalar':
          return { ok: true, mensaje: 'Instalada en Pixel.' }
        default:
          return base.operar(op as never, e as never)
      }
    }) as ModuloCompilaciones['operar']
    return { llamadas, estado, modulo: { ...base, operar } }
  }

  it('las nuevas tienen su riesgo y las que preguntan o tardan esperan más', () => {
    const r = Object.fromEntries(HERRAMIENTAS_COMPILACIONES.map((h) => [h.nombre, h.riesgo]))
    expect(r).toMatchObject({ compilaciones_revisar_app: 'lectura', compilaciones_resumen: 'lectura', compilaciones_variables: 'lectura', compilaciones_ajustes: 'lectura', compilaciones_dispositivos: 'lectura', compilaciones_almacenamiento: 'lectura', compilaciones_abrir: 'lectura', compilaciones_variables_guardar: 'escritura', compilaciones_entorno_guardar: 'escritura', compilaciones_entorno_eliminar: 'escritura', compilaciones_ajustes_guardar: 'escritura', compilaciones_fijar: 'escritura', compilaciones_recompilar: 'ejecucion', compilaciones_instalar: 'ejecucion' })
    for (const n of ['compilaciones_revisar_app', 'compilaciones_recompilar', 'compilaciones_instalar', 'compilaciones_ajustes_guardar', 'compilaciones_entorno_eliminar']) expect(PUEDEN_CONFIRMAR.has(n)).toBe(true)
  })

  it('las variables secretas salen tapadas y guardar con el valor tapado conserva el que había', async () => {
    const { modulo, estado } = moduloConEstado()
    const ia = new ControlCompilacionesIA(modulo, async () => true)
    const leidas = (await ia.ejecutar('compilaciones_variables', {}, { proyectoId: 'p1' })).texto
    expect(leidas).not.toContain('secreto-de-prueba')
    expect(leidas).toContain('••••••')
    expect(leidas).toContain('.gitignore')
    const r = await ia.ejecutar('compilaciones_variables_guardar', { variables: [{ clave: 'SENTRY_TOKEN', valor: '••••••' }, { clave: 'EXPO_PUBLIC_ENV', valor: 'local' }], quitar: ['EXPO_PUBLIC_API_URL'] }, { proyectoId: 'p1' })
    expect(r.error).toBeFalsy()
    expect(estado.variables).toEqual([
      { clave: 'SENTRY_TOKEN', valor: 'secreto-de-prueba' },
      { clave: 'EXPO_PUBLIC_ENV', valor: 'local' }
    ])
    expect(r.texto).not.toContain('secreto-de-prueba')
  })

  it('ajustes: memoria de Gradle sin preguntar; rutas de programas y carpetas solo si la persona lo confirma', async () => {
    const { modulo, estado } = moduloConEstado()
    let preguntas = 0
    let permitir = false
    const ia = new ControlCompilacionesIA(modulo, async () => (preguntas++, permitir))
    expect((await ia.ejecutar('compilaciones_ajustes_guardar', { gradle_xmx: 'mucha' }, {})).error).toBe(true)
    expect((await ia.ejecutar('compilaciones_ajustes_guardar', { gradle_xmx: '6g', paralelas: 2 }, {})).error).toBeFalsy()
    expect(estado.ajustes.gradle.xmx).toBe('6g')
    expect(estado.ajustes.paralelas).toBe(2)
    expect(preguntas).toBe(0)
    expect((await ia.ejecutar('compilaciones_ajustes_guardar', { ruta_eas: '/tmp/eas-raro' }, {})).error).toBe(true)
    expect(preguntas).toBe(1)
    expect(estado.ajustes.rutas).toEqual({})
    permitir = true
    expect((await ia.ejecutar('compilaciones_ajustes_guardar', { ruta_eas: '/opt/eas' }, {})).error).toBeFalsy()
    expect(estado.ajustes.rutas).toEqual({ eas: '/opt/eas' })
    const leidos = (await ia.ejecutar('compilaciones_ajustes', {}, {})).texto
    expect(leidos).toContain('gradle_sugerido_para_este_equipo')
  })

  it('revisar la app: pendientes con su arreglo, solo de esta plataforma, y si se puede compilar', async () => {
    const { modulo } = moduloConEstado()
    const ia = new ControlCompilacionesIA(modulo, async () => true)
    const r = JSON.parse((await ia.ejecutar('compilaciones_revisar_app', { plataforma: 'android' }, { proyectoId: 'p1' })).texto)
    expect(r.listo).toBe(false) // Java falta (error del diagnóstico)
    expect(r.motor).toBe('eas-local')
    const textos = r.pendientes.map((p: { que: string }) => p.que).join('\n')
    expect(textos).toContain('Java')
    expect(textos).not.toContain('Xcode')
    expect(textos).toContain('.gitignore')
    expect(textos).toContain('Release con http://')
    expect(r.pendientes.find((p: { que: string }) => p.que.startsWith('Java')).comando_para_la_persona).toBe('sudo apt install openjdk-17-jdk')
  })

  it('recompilar en EAS nube y desinstalar antes de instalar se confirman; abrir lleva a la pantalla', async () => {
    const { modulo, llamadas } = moduloConEstado()
    const preguntas: string[] = []
    const acciones: unknown[] = []
    const historial = [c({ config: { ...c({}).config, motor: 'eas-nube' } })]
    const conHistorial = { ...modulo, operar: (async (op: string, e: never) => (op === 'historial' ? historial : modulo.operar(op as never, e))) as ModuloCompilaciones['operar'] }
    const ia = new ControlCompilacionesIA(conHistorial, async (p) => (preguntas.push(p), false), (a) => acciones.push(a))
    expect((await ia.ejecutar('compilaciones_recompilar', { id: 'c1' }, {})).error).toBe(true)
    expect(preguntas[0]).toMatch(/GASTA CRÉDITOS/)
    expect(llamadas.some((l) => l.op === 'recompilar')).toBe(false)
    expect((await ia.ejecutar('compilaciones_instalar', { id: 'c1', dispositivo: 'R5', desinstalar_antes: true }, {})).error).toBe(true)
    expect(preguntas[1]).toMatch(/BORRA LOS DATOS/)
    expect((await ia.ejecutar('compilaciones_instalar', { id: 'c1', dispositivo: 'R5' }, {})).texto).toBe('Instalada en Pixel.')
    await ia.ejecutar('compilaciones_abrir', { id: 'c1' }, {})
    expect(acciones).toEqual([{ tipo: 'compilaciones', pestana: 'curso', id: 'c1' }])
  })

  it('quitar un entorno propio lo confirma la persona; uno de serie sin cambios no se quita', async () => {
    const { modulo, llamadas } = moduloConEstado()
    const opciones = await modulo.operar('opciones', { proyectoId: 'p1' })
    const conEntornos = {
      ...modulo,
      operar: (async (op: string, e: never) => (op === 'opciones' ? { ...opciones, entornos: [...opciones.entornos, { id: 'staging', nombre: 'Staging', perfilBase: 'preview' }] } : modulo.operar(op as never, e))) as ModuloCompilaciones['operar']
    }
    const preguntas: string[] = []
    const ia = new ControlCompilacionesIA(conEntornos, async (p) => (preguntas.push(p), false))
    expect((await ia.ejecutar('compilaciones_entorno_eliminar', { id: 'local' }, { proyectoId: 'p1' })).texto).toMatch(/de serie/)
    expect((await ia.ejecutar('compilaciones_entorno_eliminar', { id: 'staging' }, { proyectoId: 'p1' })).error).toBe(true)
    expect(preguntas).toHaveLength(1)
    expect(preguntas[0]).toContain('Staging')
    expect(llamadas.some((l) => l.op === 'eliminarEntorno')).toBe(false)
  })
})
