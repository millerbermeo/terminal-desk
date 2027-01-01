import { describe, expect, it, vi } from 'vitest'
import type { EventoAgente } from '@shared/core/agente'
import { crearPermisoCli } from '../src/main/core/hitl/permiso-cli'
import { PuertaHumana } from '../src/main/core/orchestrator/puerta'

function montar(validar: (n: string) => string | null = () => null, autonomia?: 'autonomo') {
  const puerta = new PuertaHumana()
  const eventos: Extract<EventoAgente, { tipo: 'solicitud_humana' }>[] = []
  const permiso = crearPermisoCli({
    puerta,
    ejecucionId: 'e1',
    alEvento: (e) => void (e.tipo === 'solicitud_humana' && eventos.push(e)),
    validar: async (l) => validar(l.nombre),
    reglas: async () => [],
    guardarRegla: async () => undefined,
    ...(autonomia ? { autonomia } : {})
  })
  return { puerta, eventos, permiso }
}

describe('permiso del CLI de suscripción', () => {
  it('AskUserQuestion: muestra las opciones y devuelve las respuestas elegidas', async () => {
    const { puerta, eventos, permiso } = montar()
    const entrada = { questions: [{ question: '¿Color?', header: 'Color', multiSelect: false, options: [{ label: 'Rojo', description: 'r' }, { label: 'Azul' }] }] }
    const r = permiso({ herramienta: 'AskUserQuestion', entrada })
    await vi.waitFor(() => expect(eventos.length).toBeGreaterThan(0))
    expect(eventos[0]).toMatchObject({ clase: 'pregunta', preguntas: [{ pregunta: '¿Color?', opciones: [{ etiqueta: 'Rojo' }, { etiqueta: 'Azul' }] }] })
    puerta.responder(eventos[0]!.solicitudId, { aprobado: true, respuestas: { '¿Color?': 'Azul' } })
    expect(await r).toEqual({ permitir: true, entrada: { ...entrada, answers: { '¿Color?': 'Azul' } } })
  })

  it('AskUserQuestion en «Autónomo»: no espera a nadie; el modelo decide y sigue', async () => {
    const { eventos, permiso } = montar(undefined, 'autonomo')
    const r = await permiso({ herramienta: 'AskUserQuestion', entrada: { questions: [{ question: '¿Color?', header: 'Color', multiSelect: false, options: [{ label: 'Rojo' }, { label: 'Azul' }] }] } })
    expect(r).toMatchObject({ permitir: false, mensaje: expect.stringMatching(/Modo autónomo.*Decide tú/) })
    expect(eventos).toHaveLength(0)
  })

  it('Edit: pide confirmación y respeta el rechazo con su comentario', async () => {
    const { puerta, eventos, permiso } = montar()
    const r = permiso({ herramienta: 'Edit', entrada: { file_path: '/p/a.ts', old_string: 'a', new_string: 'b' } })
    await vi.waitFor(() => expect(eventos.length).toBeGreaterThan(0))
    expect(eventos[0]).toMatchObject({ clase: 'accion', herramienta: 'Edit' })
    puerta.responder(eventos[0]!.solicitudId, { aprobado: false, comentario: 'no' })
    expect(await r).toEqual({ permitir: false, mensaje: 'El usuario lo rechazó: no' })
  })

  it('un guardrail bloquea sin preguntar', async () => {
    const { eventos, permiso } = montar(() => 'archivo sensible')
    expect(await permiso({ herramienta: 'Write', entrada: { file_path: '/p/.env', content: 'x' } })).toEqual({ permitir: false, mensaje: 'Bloqueado: archivo sensible' })
    expect(eventos).toHaveLength(0)
  })

  it('un comando compuesto con un tramo destructivo se marca destructivo', async () => {
    const { puerta, eventos, permiso } = montar()
    const r = permiso({ herramienta: 'Bash', entrada: { command: 'ls && rm -rf build' } })
    await vi.waitFor(() => expect(eventos.length).toBeGreaterThan(0))
    expect(eventos[0]).toMatchObject({ destructivo: true })
    expect(eventos[0]!.puedeSiempre).toBeUndefined()
    puerta.responder(eventos[0]!.solicitudId, { aprobado: true, siempre: true })
    expect(await r).toEqual({ permitir: true })
  })

  it('en autónomo aprueba los comandos sin preguntar, salvo los catastróficos, que deniega avisando', async () => {
    const puerta = new PuertaHumana()
    const eventos: EventoAgente[] = []
    const permiso = crearPermisoCli({ puerta, ejecucionId: 'e1', alEvento: (e) => void eventos.push(e), validar: async () => null, reglas: async () => [], guardarRegla: async () => undefined, autonomia: 'autonomo' })
    expect(await permiso({ herramienta: 'Bash', entrada: { command: 'npm test && rm -rf build' } })).toEqual({ permitir: true })
    const r = await permiso({ herramienta: 'Bash', entrada: { command: 'git push origin main --force' } })
    expect(r).toMatchObject({ permitir: false, mensaje: expect.stringMatching(/autónomo.*push forzado/) })
    expect(eventos).toEqual([expect.objectContaining({ tipo: 'guardrail', herramienta: 'Bash' })])
    expect(eventos.some((e) => e.tipo === 'solicitud_humana')).toBe(false)
  })
  it('Bash de solo lectura se aprueba sin preguntar; con escritura sí pregunta', async () => {
    const { eventos, permiso } = montar()
    expect(await permiso({ herramienta: 'Bash', entrada: { command: 'grep -rn "aplicarIva" src' } })).toEqual({ permitir: true })
    expect(await permiso({ herramienta: 'Bash', entrada: { command: 'git log --oneline -5' } })).toEqual({ permitir: true })
    expect(eventos).toHaveLength(0)
    void permiso({ herramienta: 'Bash', entrada: { command: 'npm test' } })
    await vi.waitFor(() => expect(eventos).toHaveLength(1))
  })
})

describe('proyecto de otro grupo', () => {
  const montar = (aprobar: boolean) => {
    const eventos: Record<string, unknown>[] = []
    const puerta = new PuertaHumana()
    const permiso = crearPermisoCli({
      puerta,
      ejecucionId: 'e1',
      alEvento: (e) => {
        const ev = e as unknown as Record<string, unknown>
        if (ev.tipo !== 'solicitud_humana') return
        eventos.push(ev)
        // La contraseña no se verifica en la prueba: aprobar sin verificarla debe denegar.
        queueMicrotask(() => puerta.responder(ev.solicitudId as string, { aprobado: aprobar }))
      },
      validar: async () => null,
      reglas: async () => [],
      guardarRegla: async () => undefined,
      autonomia: 'autonomo',
      cwd: '/p/mio',
      ajenos: { proyectos: [{ nombre: 'Otro', ruta: '/p/otro' }], propias: ['/p/mio'] }
    })
    return { permiso, eventos }
  }

  it('editar o ejecutar sobre él pide confirmación con contraseña; sin verificarla no se permite', async () => {
    const { permiso, eventos } = montar(true)
    const llamadas = [
      { herramienta: 'Edit', entrada: { file_path: '/p/otro/a.ts', old_string: 'a', new_string: 'b' } },
      { herramienta: 'Bash', entrada: { command: 'echo x > ../otro/a.ts' } }
    ]
    for (const l of llamadas) expect((await permiso(l as never)).permitir).toBe(false)
    expect(eventos).toHaveLength(2)
    expect(eventos[0]).toMatchObject({ proyectoAjeno: 'Otro', sudo: true })
  })

  it('lo detecta tras un «cd» relativo o a través de una variable', async () => {
    for (const command of ['cd ../ && cd otro && rm -f a.ts', 'X=/p; rm -f $X/otro/a.ts', 'X=/p/otro && rm -rf "${X}"', 'cd /p; rm -rf otro', 'cp a.ts --target-directory=../otro']) {
      const { permiso, eventos } = montar(false)
      await permiso({ herramienta: 'Bash', entrada: { command } } as never)
      expect(eventos[0], command).toMatchObject({ proyectoAjeno: 'Otro' })
    }
  })

  it('leerlo, o escribir en el propio, no pregunta', async () => {
    const { permiso, eventos } = montar(false)
    await permiso({ herramienta: 'Bash', entrada: { command: 'cat /p/otro/a.ts' } } as never)
    await permiso({ herramienta: 'Bash', entrada: { command: 'echo x > ./a.ts' } } as never)
    await permiso({ herramienta: 'Bash', entrada: { command: 'echo x > /p/otro-mas/a.ts' } } as never)
    expect(eventos).toHaveLength(0)
  })
})

describe('proyecto de otro grupo: reglas', () => {
  it('una regla que deniega la edición gana, sin pedir la contraseña', async () => {
    const eventos: unknown[] = []
    const permiso = crearPermisoCli({
      puerta: new PuertaHumana(),
      ejecucionId: 'e1',
      alEvento: (e) => void eventos.push(e),
      validar: async () => null,
      reglas: async () => [{ tipo: 'herramienta', patron: 'escribir_archivo', accion: 'denegar' }] as never,
      guardarRegla: async () => undefined,
      autonomia: 'autonomo',
      cwd: '/p/mio',
      ajenos: { proyectos: [{ nombre: 'Otro', ruta: '/p/otro' }], propias: ['/p/mio'] }
    })
    const r = await permiso({ herramienta: 'Write', entrada: { file_path: '/p/otro/a.ts', content: 'x' } } as never)
    expect(r.permitir).toBe(false)
    expect(eventos).toEqual([])
  })
})
