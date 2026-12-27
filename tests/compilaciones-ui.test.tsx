import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Compilacion } from '@shared/compilaciones'

// Datos de prueba: solo en tests.
const base = (extra: Partial<Compilacion>): Compilacion => ({
  id: 'c1',
  config: { proyectoId: 'p1', app: 'mobile', plataforma: 'android', motor: 'eas-local', entorno: 'local', formato: 'apk' },
  proyectoNombre: 'Chatbot',
  appNombre: 'appdomi',
  estado: 'exito',
  fases: ['preparar', 'dependencias', 'prebuild', 'firmar', 'compilar', 'empaquetar'],
  creada: Date.now() - 60_000,
  inicio: Date.now() - 60_000,
  fin: Date.now(),
  duracionMs: 60_000,
  log: '/x.log',
  version: { version: '2.1.0', versionCode: 42 },
  ...extra
})

beforeEach(() => {
  vi.resetModules()
  vi.doMock('../src/renderer/compilaciones/TerminalCompilacion', () => ({ TerminalCompilacion: ({ id }: { id: string }) => <div className="terminal-falsa">{id}</div> }))
  ;(globalThis as unknown as { window: unknown }).window = {
    api: { compilaciones: { operar: async () => [], onEvento: () => () => undefined, onDatos: () => () => undefined } },
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => true
  }
})
afterEach(() => {
  delete (globalThis as { window?: unknown }).window
})

const limpio = (html: string): string => html.replace(/<!-- -->/g, '')

describe('ficha de una compilación', () => {
  it('lista: artefacto con abrir carpeta, copiar ruta e instalar; fases hechas', async () => {
    const { Detalle } = await import('../src/renderer/compilaciones/Detalle')
    const html = limpio(renderToString(<Detalle c={base({ artefacto: { ruta: '/home/u/Compilaciones/appdomi/android/a.apk', nombre: 'a.apk', tamano: 92_000_000 } })} onIrA={() => undefined} onRecompilada={() => undefined} onPedirAyuda={() => undefined} />))
    expect(html).toContain('Lista')
    expect(html).toContain('a.apk')
    expect(html).toContain('87,7 MB')
    expect(html).toContain('Abrir carpeta')
    expect(html).toContain('Copiar ruta')
    expect(html).toContain('Instalar')
    expect(html).toContain('Recompilar')
    expect(html).toContain('v2.1.0 (42)')
    expect((html.match(/class="hecha"/g) ?? []).length).toBe(6)
    expect(html).toContain('terminal-falsa')
  })

  it('notas de la versión: texto en el formato de Play Console listo para copiar, o el botón para pedirlas', async () => {
    const { Detalle } = await import('../src/renderer/compilaciones/Detalle')
    const pintar = (c: Compilacion): string => limpio(renderToString(<Detalle c={c} onIrA={() => undefined} onRecompilada={() => undefined} onPedirAyuda={() => undefined} />))
    const notas = { texto: '• Chat rediseñado.\n• Tu contraseña se conserva si falla la red.', origen: 'ia' as const, base: { commit: '02f2a3d', version: '2.3.2' }, commits: ['feat(chat): rediseñar', 'fix(auth): conservar la contraseña'], total: 2, creada: Date.now() }
    const con = pintar(base({ git: { rama: 'main', commit: 'a2d1ae6', sucio: false }, notas }))
    expect(con).toContain('&lt;es-419&gt;\n• Chat rediseñado.\n• Tu contraseña se conserva si falla la red.\n&lt;/es-419&gt;')
    expect(con.replace(/<[^>]+>/g, '')).toContain(`2 commits desde v2.3.2 · 02f2a3d · redactadas por IA · ${notas.texto.length} / 500`)
    expect(con).toContain('Regenerar')
    expect(con).toContain('Solo texto')
    expect(con).toContain('feat(chat): rediseñar')
    // iOS no lleva la etiqueta de Play Console.
    const ios = pintar(base({ config: { ...base({}).config, plataforma: 'ios', formato: 'ios-simulador' }, git: { commit: 'a2d1ae6', sucio: true }, notas: { ...notas, origen: 'commits' } }))
    expect(ios).not.toContain('es-419')
    expect(ios.replace(/<[^>]+>/g, '')).toMatch(/títulos de los commits · \d+ \/ 500 · se compiló con cambios sin commit/)
    // Sin notas todavía: el botón que las pide. Sin commit de git no hay con qué comparar: nada.
    const sin = pintar(base({ git: { commit: 'a2d1ae6', sucio: false } }))
    expect(sin).toContain('cmp-notas vacia')
    expect(sin).not.toContain('Regenerar')
    expect(pintar(base({}))).not.toContain('cmp-notas')
    expect(pintar(base({ estado: 'error', git: { commit: 'a2d1ae6', sucio: false } }))).not.toContain('cmp-notas')
  })

  it('error: causa y solución en claro, comando para copiar o abrir en terminal y ayuda del Asistente', async () => {
    const { Detalle } = await import('../src/renderer/compilaciones/Detalle')
    const c = base({
      estado: 'error',
      fase: 'compilar',
      error: {
        resumen: 'FAILURE: Build failed',
        diagnosticos: [
          { id: 'memoria-gradle', titulo: 'Gradle se quedó sin memoria', causa: 'La JVM agotó su heap.', solucion: 'Sube la memoria.', arreglo: 'subir-memoria-gradle', linea: 'java.lang.OutOfMemoryError: Java heap space' },
          { id: 'licencias', titulo: 'Licencias del Android SDK sin aceptar', causa: 'x', solucion: 'y', comando: '"$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --licenses', arreglo: 'aceptar-licencias' }
        ]
      }
    })
    const html = limpio(renderToString(<Detalle c={c} onIrA={() => undefined} onRecompilada={() => undefined} onPedirAyuda={() => undefined} />))
    expect(html).toContain('Gradle se quedó sin memoria')
    expect(html).toContain('Subir la memoria de Gradle')
    expect(html).toContain('Copiar comando')
    expect(html).toContain('Abrir en terminal')
    expect(html).toContain('Pedir ayuda al Asistente')
    expect(html).toContain('class="fallo"')
    expect(html).not.toContain('Abrir carpeta')
  })

  it('en curso: botón cancelar, fase actual y barra de progreso accesible', async () => {
    const { Detalle } = await import('../src/renderer/compilaciones/Detalle')
    const html = limpio(renderToString(<Detalle c={base({ estado: 'compilando', fase: 'prebuild', fin: undefined, duracionMs: undefined, estimadoMs: 300_000 })} onIrA={() => undefined} onRecompilada={() => undefined} onPedirAyuda={() => undefined} />))
    expect(html).toContain('Cancelar')
    expect(html).toContain('aria-current="step"')
    expect(html).toMatch(/role="progressbar"[^>]*aria-valuenow="\d+"/)
    // Prebuild (después de preparar y dependencias) con un minuto de los cinco estimados: 22 % y el tiempo que falta.
    expect(html).toContain('aria-valuenow="22"')
    expect(html).toContain('<span class="cmp-porcentaje vivo">22 %</span>')
    expect(html).toMatch(/quedan ~(4 min 00|3 min 59) s/)
    expect(html).not.toContain('Recompilar')
  })
})

describe('listas y estados vacíos', () => {
  it('En curso vacío dice qué hacer', async () => {
    const { EnCurso } = await import('../src/renderer/compilaciones/Listas')
    const html = limpio(renderToString(<EnCurso compilaciones={[]} cargado seleccion={null} onSeleccion={() => undefined} onIrA={() => undefined} onNueva={() => undefined} onPedirAyuda={() => undefined} />))
    expect(html).toContain('No hay compilaciones en curso')
    expect(html).toContain('Nueva compilación')
  })
  it('cargando: esqueletos', async () => {
    const { Historial } = await import('../src/renderer/compilaciones/Listas')
    const html = renderToString(<Historial compilaciones={[]} cargado={false} seleccion={null} onSeleccion={() => undefined} onIrA={() => undefined} onNueva={() => undefined} onPedirAyuda={() => undefined} />)
    expect(html).toContain('role="status"')
  })
  it('historial con filtros y la cola separada de las recientes', async () => {
    const { EnCurso, Historial } = await import('../src/renderer/compilaciones/Listas')
    const lista = [base({ id: 'a', estado: 'en-cola', motivoCola: 'Espera su turno' }), base({ id: 'b', estado: 'compilando', fase: 'compilar' }), base({ id: 'c', estado: 'error' })]
    const curso = limpio(renderToString(<EnCurso compilaciones={lista} cargado seleccion={null} onSeleccion={() => undefined} onIrA={() => undefined} onNueva={() => undefined} onPedirAyuda={() => undefined} />))
    expect(curso).toContain('En cola y compilando')
    expect(curso).toContain('Recientes')
    const hist = limpio(renderToString(<Historial compilaciones={lista} cargado seleccion="c" onSeleccion={() => undefined} onIrA={() => undefined} onNueva={() => undefined} onPedirAyuda={() => undefined} />))
    expect(hist).toContain('Todos los proyectos')
    expect(hist).toContain('Quitar del historial')
  })
})

describe('almacén y ayuda', () => {
  it('indicador de la barra lateral y eventos', async () => {
    const { _aplicarEvento, _estado, resumenActivas } = await import('../src/renderer/compilaciones/almacen')
    _aplicarEvento({ tipo: 'compilacion', compilacion: base({ id: 'x', estado: 'compilando', fase: 'compilar', fin: undefined }) })
    _aplicarEvento({ tipo: 'compilacion', compilacion: base({ id: 'y', estado: 'en-cola' }) })
    const r = resumenActivas(_estado().compilaciones)
    expect(r.activas).toBe(2)
    expect(r.titulo).toBe('appdomi · android')
    expect(r.progreso).toBeGreaterThan(0.5)
    _aplicarEvento({ tipo: 'quitada', id: 'y' })
    expect(_estado().compilaciones.map((c) => c.id)).toEqual(['x'])
  })
  it('mensaje al Asistente con el resumen y el final del log', async () => {
    const { mensajeAyuda } = await import('../src/renderer/compilaciones/util')
    const m = mensajeAyuda(base({ estado: 'error', git: { rama: 'main', commit: 'abc123', sucio: true }, error: { resumen: 'FAILURE', diagnosticos: [{ id: 'red', titulo: 'Problema de red', causa: 'sin conexión', solucion: 's' }] } }), 'línea final')
    expect(m).toContain('falló')
    expect(m).toContain('Rama main · commit abc123 (con cambios sin commit)')
    expect(m).toContain('Problema de red — sin conexión')
    expect(m).toContain('```text\nFAILURE\n```')
    expect(m).toContain('línea final')
  })
})
