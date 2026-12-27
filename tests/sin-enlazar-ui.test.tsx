import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DatosProyectos } from '@shared/modelos'
import type { PendienteClonar } from '@shared/equipos'
import type { GestorPendientes } from '../src/renderer/github/usePendientes'

const datos: DatosProyectos = {
  grupos: [
    { id: 'g1', nombre: 'Tienda' },
    { id: 'g2', nombre: 'Todo fuera' },
    { id: 'g3', nombre: 'Grupo vacío' }
  ],
  proyectos: [{ id: 'p1', nombre: 'Backend', ruta: '/dev/backend', grupo: 'g1' }]
}
const pendientes: PendienteClonar[] = [
  { id: 'x1', nombre: 'Monolito', repo: 'https://github.com/yo/monolito.git', grupoId: 'g2' },
  { id: 'x2', nombre: 'Panel sin repo', repo: '', grupoId: 'g1' }
]
const nada = (): void => undefined

beforeEach(() => {
  vi.resetModules()
  ;(globalThis as unknown as { window: unknown }).window = {
    api: new Proxy({}, { get: () => new Proxy({}, { get: () => () => () => undefined }) }),
    matchMedia: () => ({ matches: false, addEventListener: nada, removeEventListener: nada }),
    addEventListener: nada,
    removeEventListener: nada
  }
})
afterEach(() => {
  delete (globalThis as { window?: unknown }).window
})

async function barra(cambios: { verSinEnlazar?: boolean; abiertos?: string[]; datos?: DatosProyectos; proyectosCargados?: boolean } = {}): Promise<string> {
  vi.doMock('../src/renderer/videos/almacen', () => ({ useVideos: () => ({}), resumenVideosActivos: () => ({ activos: 0, grabando: false }) })) // su almacén no tiene versión de servidor
  vi.doMock('../src/renderer/compilaciones/Indicador', () => ({ IndicadorCompilaciones: () => null }))
  const { Sidebar } = await import('../src/renderer/components/Sidebar')
  const html = renderToString(
    <Sidebar
      datos={cambios.datos ?? datos} abiertos={new Set(cambios.abiertos)} terminalesPorProyecto={{}} caidos={new Set()} proveedores={[]} vista="inicio" pendientesAsistente={0} enMarcha={new Set()} serviciosActivos={0}
      pendientes={pendientes} avisosPorProyecto={{}} verSinEnlazar={cambios.verSinEnlazar ?? false} proyectosCargados={cambios.proyectosCargados ?? true}
      onAbrir={nada} onAbrirGrupo={nada} onNueva={nada} onMulti={nada} onAbrirCarpeta={nada} onAgregarRuta={nada} onAbrirConProveedor={nada} onVista={nada} onAbrirAsistente={nada} onArranque={nada} onCuenta={nada} onNotas={nada} onSinEnlazar={nada}
    />
  )
  return html.replace(/<!-- -->/g, '')
}

describe('barra lateral: solo lo que tiene carpeta en este equipo', () => {
  it('oculta los grupos sin ningún proyecto enlazado y los proyectos sin carpeta, y cuenta los que faltan', async () => {
    const html = await barra()
    expect(html).toContain('Backend')
    expect(html).toContain('Tienda')
    for (const oculto of ['Todo fuera', 'Grupo vacío', 'Monolito', 'Panel sin repo']) expect(html).not.toContain(oculto)
    expect(html).toContain('2 de tu cuenta sin enlazar en este equipo')
  })

  it('un grupo con su pestaña abierta no desaparece', async () => {
    expect(await barra({ abiertos: ['g3'] })).toContain('Grupo vacío')
  })

  it('con «Mostrar también en la barra lateral» se ven todos, cada uno en su grupo', async () => {
    const html = await barra({ verSinEnlazar: true })
    for (const visible of ['Todo fuera', 'Grupo vacío', 'Monolito', 'Panel sin repo']) expect(html).toContain(visible)
  })

  it('sin nada enlazado ofrece clonar o enlazar, pero no antes de que llegue la lista', async () => {
    const vacios = { ...datos, proyectos: [] }
    expect(await barra({ datos: vacios })).toContain('Clonar o enlazar los 2 de tu cuenta')
    expect(await barra({ datos: vacios, proyectosCargados: false })).not.toContain('Ningún proyecto en este equipo')
  })
})

describe('sección «Sin enlazar en este equipo»', () => {
  const gestor = (g: Partial<GestorPendientes> = {}): GestorPendientes => ({
    estados: {}, trabajando: false, hechos: [], olvidarHechos: nada, diagnostico: undefined, pedirDiagnostico: nada,
    clonar: async () => undefined, enlazar: async () => true, eliminar: async () => true, ...g
  })
  async function seccion(g?: Partial<GestorPendientes>, lista = pendientes, filtro = ''): Promise<string> {
    const { ProyectosSinEnlazar } = await import('../src/renderer/components/ProyectosSinEnlazar')
    return renderToString(<ProyectosSinEnlazar grupos={datos.grupos} pendientes={lista} gestor={gestor(g)} filtro={filtro} verEnBarra={false} onVerEnBarra={nada} onEnfocado={nada} />).replace(/<!-- -->/g, '')
  }

  it('ofrece clonar solo si hay repositorio y enlazar siempre', async () => {
    const html = await seccion()
    expect(html).toContain('aria-label="Clonar Monolito"')
    expect(html).not.toContain('aria-label="Clonar Panel sin repo"')
    expect(html).toContain('aria-label="Enlazar la carpeta de Monolito"')
    expect(html).toContain('aria-label="Enlazar la carpeta de Panel sin repo"')
  })

  it('enseña el error de cada proyecto y bloquea los botones mientras trabaja', async () => {
    expect(await seccion({ estados: { x1: { fase: 'error', mensaje: 'No se pudo clonar' } } })).toMatch(/Reintentar.*No se pudo clonar/s)
    expect(await seccion({ trabajando: true, estados: { x1: { fase: 'clonando' } } })).toMatch(/<button[^>]*disabled=""[^>]*aria-label="Clonar Monolito"[^>]*>.*Clonando…/s)
  })

  it('sin pendientes queda el interruptor; el buscador filtra la sección', async () => {
    expect(await seccion({}, [])).toMatch(/tienen su carpeta en este equipo.*Mostrar también en la barra lateral/s)
    expect(await seccion({}, pendientes, 'mono')).not.toContain('Panel sin repo')
    expect(await seccion({}, pendientes, 'zzz')).toBe('')
  })
})
