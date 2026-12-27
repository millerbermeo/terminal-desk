import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DatosProyectos } from '@shared/modelos'
import type { GestorPendientes } from '../src/renderer/github/usePendientes'

// Datos de prueba: solo en tests.
const datos: DatosProyectos = {
  grupos: [],
  proyectos: [
    { id: 'p1', nombre: 'Backend', ruta: '/dev/backend' },
    { id: 'p2', nombre: 'App de pedidos', ruta: '/dev/app', movil: true }
  ]
}
const nada = (): void => undefined

beforeEach(() => {
  vi.resetModules()
  ;(globalThis as unknown as { window: unknown }).window = {
    api: new Proxy({}, { get: () => new Proxy({}, { get: () => () => () => undefined }) }),
    matchMedia: () => ({ matches: false, addEventListener: nada, removeEventListener: nada }),
    addEventListener: nada,
    removeEventListener: nada,
    setTimeout: () => 0,
    clearTimeout: nada
  }
})
afterEach(() => {
  delete (globalThis as { window?: unknown }).window
})

const limpio = (html: string): string => html.replace(/<!-- -->/g, '')
/** El `<select>` cuyo `aria-label` contiene el texto, con sus opciones. */
const selectDe = (html: string, etiqueta: string): string => html.split('<select').find((t) => t.includes(etiqueta))?.split('</select>')[0] ?? ''

describe('proyecto de app móvil en la interfaz', () => {
  it('al agregar, cada fila trae el select «Móvil» en «no»', async () => {
    const { ModalAgregar } = await import('../src/renderer/components/ModalAgregar')
    const html = limpio(renderToString(<ModalAgregar datos={datos} onGuardado={nada} onCerrar={nada} rutasIniciales={['/dev/uno', '/dev/dos']} />))
    const selects = html.split('<select').filter((t) => t.includes('¿Es una app móvil?'))
    expect(selects).toHaveLength(2)
    for (const s of selects) {
      expect(s).toMatch(/<option value="no" selected="">Móvil: no<\/option>/)
      expect(s).toMatch(/<option value="si">Móvil: sí<\/option>/)
    }
  })

  it('en Proyectos, cada tarjeta deja cambiarlo y la móvil lleva su etiqueta', async () => {
    const { ConfigProyectos } = await import('../src/renderer/components/ConfigProyectos')
    const gestor: GestorPendientes = {
      estados: {}, trabajando: false, hechos: [], olvidarHechos: nada, diagnostico: undefined, pedirDiagnostico: nada,
      clonar: async () => undefined, enlazar: async () => true, eliminar: async () => true
    }
    const html = limpio(renderToString(<ConfigProyectos datos={datos} onDatos={nada} pendientes={[]} gestor={gestor} verSinEnlazar={false} onVerSinEnlazar={nada} onEnfocado={nada} />))
    expect(selectDe(html, '¿«Backend» es una app móvil?')).toMatch(/<option value="no" selected="">/)
    expect(selectDe(html, '¿«App de pedidos» es una app móvil?')).toMatch(/<option value="si" selected="">/)
    expect(html.match(/title="Proyecto de una app móvil">móvil<\/span>/g)).toHaveLength(1)
    expect(html).toMatch(/<button class="pj-btn pj-filtro" aria-pressed="false"[^>]*>.*?Solo móviles<\/button>/)
  })

  it('la barra lateral trae el botón «solo móviles», sin pulsar: se ven todos', async () => {
    vi.doMock('../src/renderer/videos/almacen', () => ({ useVideos: () => ({}), resumenVideosActivos: () => ({ activos: 0, grabando: false }) }))
    vi.doMock('../src/renderer/compilaciones/Indicador', () => ({ IndicadorCompilaciones: () => null }))
    const { Sidebar } = await import('../src/renderer/components/Sidebar')
    const html = limpio(renderToString(
      <Sidebar
        datos={datos} abiertos={new Set()} terminalesPorProyecto={{}} caidos={new Set()} proveedores={[]} vista="inicio" pendientesAsistente={0} enMarcha={new Set()} serviciosActivos={0}
        pendientes={[]} avisosPorProyecto={{}} verSinEnlazar={false} proyectosCargados
        onAbrir={nada} onAbrirGrupo={nada} onNueva={nada} onMulti={nada} onAbrirCarpeta={nada} onAgregarRuta={nada} onAbrirConProveedor={nada} onVista={nada} onAbrirAsistente={nada} onArranque={nada} onCuenta={nada} onNotas={nada} onSinEnlazar={nada}
      />
    ))
    expect(html).toMatch(/<button type="button" class="icono filtro-movil" aria-pressed="false" aria-label="Ver solo los proyectos móviles"/)
    expect(html).toContain('Backend')
    expect(html).toContain('App de pedidos')
  })
})
