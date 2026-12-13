import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EventoAgente } from '@shared/core/agente'
import type { AvisoExterno } from '@shared/remoto'

type Oyente = (e: EventoAgente) => void
let emitir: Oyente = () => undefined
let avisar: (a: AvisoExterno) => void = () => undefined
const responder = vi.fn(async () => undefined)

beforeEach(() => {
  vi.resetModules()
  responder.mockClear()
  ;(globalThis as unknown as { window: unknown }).window = {
    api: { core: { onEvento: (cb: Oyente) => ((emitir = cb), () => undefined), onExterna: (cb: typeof avisar) => ((avisar = cb), () => undefined), responder } }
  }
})
afterEach(() => {
  delete (globalThis as { window?: unknown }).window
})

const pregunta = (ejecucionId: string, solicitudId: string): EventoAgente =>
  ({
    tipo: 'solicitud_humana', ejecucionId, solicitudId, agente: 'a', profundidad: 0, clase: 'pregunta', contenido: '',
    preguntas: [{ pregunta: '¿Qué base de datos?', encabezado: 'BD', opciones: [{ etiqueta: 'Postgres', descripcion: 'sql' }, { etiqueta: 'Mongo' }] }]
  }) as unknown as EventoAgente

describe('solicitudes dentro del chat', () => {
  it('responder una solicitud la envía al proceso principal con su id', async () => {
    const m = await import('../src/renderer/agente/solicitudes')
    m.escucharSolicitudes()
    emitir(pregunta('e1', 's1'))
    emitir(pregunta('e2', 's2'))
    m.responderSolicitud({ solicitudId: 's1', ejecucionId: 'e1', agente: 'a', clase: 'pregunta', contenido: '' }, { aprobado: true, respuestas: { x: 'y' } })
    expect(responder).toHaveBeenCalledWith('s1', { aprobado: true, respuestas: { x: 'y' } })
    m.limpiarEjecucion('e2')
  })

  it('una solicitud respondida desde el celular sale del modal del escritorio', async () => {
    const m = await import('../src/renderer/agente/solicitudes')
    const quitar = m.escucharSolicitudes()
    let vistas: { solicitudId: string }[] = []
    const { useSolicitudes } = m
    const Espia = () => ((vistas = useSolicitudes()), null)
    renderToString(<Espia />)
    emitir(pregunta('e1', 's1'))
    emitir(pregunta('e1', 's2'))
    avisar({ tipo: 'resuelta', solicitudId: 's1' })
    renderToString(<Espia />)
    expect(vistas.map((s) => s.solicitudId)).toEqual(['s2'])
    avisar({ tipo: 'resuelta', solicitudId: 'no-existe' })
    renderToString(<Espia />)
    expect(vistas.map((s) => s.solicitudId)).toEqual(['s2'])
    expect(responder).not.toHaveBeenCalled()
    quitar()
  })

  it('el panel de pregunta pinta opciones y no es modal', async () => {
    const { PanelSolicitud } = await import('../src/renderer/components/ModalSolicitud')
    const html = renderToString(
      <PanelSolicitud
        solicitud={{ solicitudId: 's', ejecucionId: 'e', agente: 'a', clase: 'pregunta', contenido: '', preguntas: [{ pregunta: '¿Qué base de datos?', opciones: [{ etiqueta: 'Postgres' }, { etiqueta: 'Mongo' }] }] }}
        pendientes={1}
        onResponder={() => undefined}
      />
    )
    expect(html).toContain('El asistente te pregunta')
    expect(html).toContain('Postgres')
    expect(html).toContain('Otra respuesta')
    expect(html).not.toContain('modal-fondo')
    expect(html).not.toContain('aria-modal')
  })
})

describe('nota del modal de contraseña', () => {
  it('dice cuánto vale de verdad la autorización', async () => {
    const { notaContrasena } = await import('../src/renderer/agente/solicitudes')
    // Leer credenciales queda autorizado para el resto de la conversación (Nucleo.credencialesAutorizadas).
    expect(notaContrasena({ credenciales: true })).toMatch(/resto de esta conversación/)
    expect(notaContrasena({ credenciales: true })).not.toMatch(/no para los siguientes/)
    // Escribir en algo protegido y `sudo` se autorizan cada vez.
    expect(notaContrasena({ credenciales: true, escritura: true })).toMatch(/solo para este cambio/)
    expect(notaContrasena({})).toMatch(/solo para este comando/)
  })
})
