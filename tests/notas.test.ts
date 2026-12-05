import { describe, expect, it } from 'vitest'
import { cambiosAServidor, fechaNota, filtrarNotas, notaDeServidor, ordenarNotas, resumenNota, tituloNota, validarNota, type Nota, type NotaServidor } from '../src/shared/notas'
import { ServicioNotas, ejecutarOperacionNotas } from '../src/main/servidor/notas'
import { ErrorServidor } from '../src/main/servidor/cliente'

const ID = '0b6a3f8e-5d0c-4e4b-9a51-1f2d3c4b5a69'
const nota = (o: Partial<Nota>): Nota => ({ id: ID, titulo: '', contenido: '', fijada: false, creada: '2026-12-01T10:00:00Z', actualizada: '2026-12-01T10:00:00Z', ...o })
const delServidor = (o: Partial<NotaServidor>): NotaServidor => ({ id: ID, title: '', body: '', pinned: false, createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-01T10:00:00Z', ...o })

describe('notas: lógica pura', () => {
  it('título: el propio o la primera línea con texto; resumen sin repetirla', () => {
    expect(tituloNota(nota({ titulo: ' Compras ', contenido: 'leche' }))).toBe('Compras')
    expect(tituloNota(nota({ contenido: '\n  idea suelta \nmás' }))).toBe('idea suelta')
    expect(tituloNota(nota({}))).toBe('Nota sin título')
    expect(resumenNota(nota({ contenido: 'idea\nlínea 2\n\nlínea 3' }))).toBe('línea 2 · línea 3')
    expect(resumenNota(nota({ titulo: 'T', contenido: 'idea\nlínea 2' }))).toBe('idea · línea 2')
  })

  it('ordena fijadas primero y luego la más reciente; busca sin acentos ni mayúsculas, todas las palabras', () => {
    const a = nota({ id: 'a', titulo: 'Canción', actualizada: '2026-12-03T00:00:00Z' })
    const b = nota({ id: 'b', contenido: 'reunión del LUNES', fijada: true, actualizada: '2026-12-01T00:00:00Z' })
    const c = nota({ id: 'c', contenido: 'otra', actualizada: '2026-12-04T00:00:00Z' })
    expect(ordenarNotas([a, b, c]).map((n) => n.id)).toEqual(['b', 'c', 'a'])
    expect(filtrarNotas([a, b, c], 'cancion').map((n) => n.id)).toEqual(['a'])
    expect(filtrarNotas([a, b, c], 'lunes reunion').map((n) => n.id)).toEqual(['b'])
    expect(filtrarNotas([a, b, c], 'lunes canción')).toEqual([])
    expect(filtrarNotas([a, b, c], '  ')).toHaveLength(3)
  })

  it('convierte con el servidor, valida límites y da fechas cortas', () => {
    expect(notaDeServidor(delServidor({ title: 'T', body: 'B', pinned: true }))).toMatchObject({ titulo: 'T', contenido: 'B', fijada: true })
    expect(cambiosAServidor({ contenido: 'x', fijada: false })).toEqual({ body: 'x', pinned: false })
    expect(validarNota({ titulo: 'x'.repeat(201) })).toMatch(/título/)
    expect(validarNota({ contenido: 'x'.repeat(20_001) })).toMatch(/caracteres/)
    expect(validarNota({ titulo: 'ok', contenido: 'ok' })).toBeUndefined()
    const ahora = new Date('2026-12-04T15:00:00')
    expect(fechaNota('2026-12-04T09:05:00', ahora)).toMatch(/09:05/)
    expect(fechaNota('2026-12-03T22:00:00', ahora)).toBe('ayer')
    expect(fechaNota('2025-01-02T10:00:00', ahora)).toMatch(/2025/)
    expect(fechaNota('no-es-fecha', ahora)).toBe('')
  })
})

describe('notas: servicio del proceso principal', () => {
  function montar() {
    const llamadas: { metodo: string; ruta: string; cuerpo?: unknown }[] = []
    const servidor = {
      get: async <T,>(ruta: string) => (llamadas.push({ metodo: 'GET', ruta }), { notes: [delServidor({ id: 'b', updatedAt: '2026-12-01T00:00:00Z' }), delServidor({ id: 'a', pinned: true })] }) as T,
      post: async <T,>(ruta: string, cuerpo?: unknown) => (llamadas.push({ metodo: 'POST', ruta, cuerpo }), delServidor({ ...(cuerpo as object) })) as T,
      put: async <T,>(ruta: string, cuerpo?: unknown) => (llamadas.push({ metodo: 'PUT', ruta, cuerpo }), delServidor({ ...(cuerpo as object) })) as T,
      delete: async <T,>(ruta: string) => (llamadas.push({ metodo: 'DELETE', ruta }), undefined) as T
    }
    return { s: new ServicioNotas(servidor), llamadas }
  }

  it('lista ordenada, crea, actualiza solo lo que cambia y elimina', async () => {
    const { s, llamadas } = montar()
    const l = await ejecutarOperacionNotas(s, 'listar', {})
    expect(l.ok && (l.valor as Nota[]).map((n) => n.id)).toEqual(['a', 'b'])
    const c = await ejecutarOperacionNotas(s, 'crear', { titulo: 'T', contenido: 'hola', otro: 'x' })
    expect(c).toMatchObject({ ok: true, valor: { titulo: 'T', contenido: 'hola' } })
    expect(llamadas.at(-1)).toEqual({ metodo: 'POST', ruta: '/notas', cuerpo: { title: 'T', body: 'hola' } })
    await ejecutarOperacionNotas(s, 'actualizar', { id: ID, fijada: true })
    expect(llamadas.at(-1)).toEqual({ metodo: 'PUT', ruta: `/notas/${ID}`, cuerpo: { pinned: true } })
    expect(await ejecutarOperacionNotas(s, 'eliminar', { id: ID })).toEqual({ ok: true, valor: { ok: true } })
    expect(llamadas.at(-1)).toEqual({ metodo: 'DELETE', ruta: `/notas/${ID}` })
  })

  it('los errores viajan como datos y no llama al servidor con datos no válidos', async () => {
    const { s, llamadas } = montar()
    expect(await ejecutarOperacionNotas(s, 'crear', { titulo: ' ', contenido: '' })).toEqual({ ok: false, mensaje: 'La nota está vacía.' })
    expect(await ejecutarOperacionNotas(s, 'actualizar', { id: '../../auth', contenido: 'x' })).toEqual({ ok: false, mensaje: 'Nota no válida.' })
    expect((await ejecutarOperacionNotas(s, 'actualizar', { id: ID, contenido: 'x'.repeat(20_001) })).ok).toBe(false)
    expect(await ejecutarOperacionNotas(s, 'borrarTodo', {})).toMatchObject({ ok: false })
    expect(llamadas).toEqual([])
  })

  it('un servidor sin notas avisa de actualizar el backend', async () => {
    const s = new ServicioNotas({
      get: async () => {
        throw new ErrorServidor('Cannot GET /notas', 404)
      },
      post: async () => undefined as never,
      put: async () => undefined as never,
      delete: async () => undefined as never
    })
    expect(await ejecutarOperacionNotas(s, 'listar', {})).toEqual({ ok: false, mensaje: expect.stringContaining('actualiza el backend') })
  })
})
