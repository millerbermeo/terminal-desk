import { describe, expect, it } from 'vitest'
import {
  anotarVisita,
  diaDeVisita,
  direccionOBusqueda,
  indiceTrasCerrar,
  MAX_HISTORIAL,
  moverEnLista,
  nombreDescarga,
  siguienteZoom,
  sugerencias,
  tituloVisita,
  type Visita
} from '../src/shared/navegador'

describe('pestañas', () => {
  it('al cerrar queda activa la de la derecha; si era la última, la de la izquierda', () => {
    expect(indiceTrasCerrar(3, 0)).toBe(0)
    expect(indiceTrasCerrar(3, 1)).toBe(1)
    expect(indiceTrasCerrar(3, 2)).toBe(1)
    expect(indiceTrasCerrar(1, 0)).toBe(-1)
  })

  it('mover reordena sin perder ni duplicar', () => {
    expect(moverEnLista(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd'])
    expect(moverEnLista(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b'])
    expect(moverEnLista(['a', 'b'], 0, 99)).toEqual(['b', 'a'])
    expect(moverEnLista(['a', 'b'], 5, 0)).toEqual(['a', 'b'])
  })
})

describe('zoom', () => {
  it('sigue los niveles de Chrome y se queda en los extremos', () => {
    expect(siguienteZoom(1, 'mas')).toBe(1.1)
    expect(siguienteZoom(1, 'menos')).toBe(0.9)
    expect(siguienteZoom(1.3, 'mas')).toBe(1.5)
    expect(siguienteZoom(1.3, 'menos')).toBe(1.25)
    expect(siguienteZoom(5, 'mas')).toBe(5)
    expect(siguienteZoom(0.25, 'menos')).toBe(0.25)
    expect(siguienteZoom(2, 'normal')).toBe(1)
  })
})

describe('barra de direcciones', () => {
  it('direcciones van tal cual; lo demás se busca', () => {
    expect(direccionOBusqueda('localhost:3000')).toEqual({ url: 'http://localhost:3000/' })
    expect(direccionOBusqueda('5173')).toEqual({ url: 'http://localhost:5173/' })
    expect(direccionOBusqueda('ejemplo.com/a')).toEqual({ url: 'https://ejemplo.com/a' })
    expect(direccionOBusqueda('cómo centrar un div')).toEqual({ url: 'https://www.google.com/search?q=c%C3%B3mo%20centrar%20un%20div', busqueda: true })
    expect(direccionOBusqueda('localhost')).toEqual({ url: 'http://localhost/' })
    expect(direccionOBusqueda('http://nas/')).toEqual({ url: 'http://nas/' })
    expect(direccionOBusqueda('react', 'duckduckgo')).toEqual({ url: 'https://duckduckgo.com/?q=react', busqueda: true })
    expect(direccionOBusqueda('vite config', 'bing')).toMatchObject({ busqueda: true, url: expect.stringContaining('bing.com') })
  })

  it('nunca busca ni abre un esquema peligroso', () => {
    expect(direccionOBusqueda('javascript:alert(1)')).toEqual({ error: expect.any(String) })
    expect(direccionOBusqueda('file:///etc/passwd')).toEqual({ error: expect.any(String) })
    expect(direccionOBusqueda('  ')).toEqual({ error: expect.any(String) })
  })
})

describe('historial', () => {
  it('agrupa la misma dirección, sube arriba y cuenta visitas', () => {
    let h: Visita[] = []
    h = anotarVisita(h, 'https://a.com/', 'A', 1)
    h = anotarVisita(h, 'https://b.com/', 'B', 2)
    h = anotarVisita(h, 'https://a.com/', '', 3)
    expect(h.map((v) => [v.url, v.titulo, v.veces, v.ultima])).toEqual([
      ['https://a.com/', 'A', 2, 3],
      ['https://b.com/', 'B', 1, 2]
    ])
    expect(anotarVisita(h, 'about:blank', '', 4)).toEqual(h)
    expect(tituloVisita(h, 'https://b.com/', 'B nuevo')[1]!.titulo).toBe('B nuevo')
  })

  it('tiene tope', () => {
    let h: Visita[] = Array.from({ length: MAX_HISTORIAL }, (_, i) => ({ url: `https://x.com/${i}`, titulo: '', ultima: i, veces: 1 }))
    h = anotarVisita(h, 'https://nuevo.com/', '', 1e9)
    expect(h).toHaveLength(MAX_HISTORIAL)
    expect(h[0]!.url).toBe('https://nuevo.com/')
  })

  it('sugiere primero lo que empieza por lo escrito (los marcadores antes) y luego lo más visitado', () => {
    const ahora = 10 * 86_400_000
    const historial: Visita[] = [
      { url: 'https://docs.github.com/es', titulo: 'GitHub Docs', ultima: ahora, veces: 2 },
      { url: 'https://github.com/odesk', titulo: 'Repositorio', ultima: ahora - 86_400_000, veces: 30 },
      { url: 'https://ejemplo.com/', titulo: 'Página de ejemplo', ultima: ahora, veces: 1 }
    ]
    const marcadores = [{ url: 'https://gitlab.com/', titulo: 'GitLab' }]
    const r = sugerencias('git', marcadores, historial, 8, ahora)
    expect(r.map((s) => s.url)).toEqual(['https://gitlab.com/', 'https://github.com/odesk', 'https://docs.github.com/es'])
    expect(r[0]!.tipo).toBe('marcador')
    expect(sugerencias('pagina ejemplo', [], historial, 8, ahora).map((s) => s.url)).toEqual(['https://ejemplo.com/']) // sin acentos, todas las palabras
    expect(sugerencias('', marcadores, historial)).toEqual([])
  })

  it('agrupa por día', () => {
    const ahora = new Date(2026, 11, 11, 15).getTime()
    expect(diaDeVisita(new Date(2026, 11, 11, 1).getTime(), ahora)).toBe('Hoy')
    expect(diaDeVisita(new Date(2026, 11, 10, 23).getTime(), ahora)).toBe('Ayer')
    expect(diaDeVisita(new Date(2026, 11, 1).getTime(), ahora)).toMatch(/1/)
  })
})

describe('descargas', () => {
  it('busca un nombre libre y limpia lo que no puede ir en un nombre', () => {
    const hay = new Set(['a.zip', 'a (1).zip', 'sin'])
    expect(nombreDescarga('a.zip', (n) => hay.has(n))).toBe('a (2).zip')
    expect(nombreDescarga('sin', (n) => hay.has(n))).toBe('sin (1)')
    expect(nombreDescarga('../../etc/passwd', () => false)).toBe('_.._etc_passwd')
    expect(nombreDescarga('a\u0000b:c?.txt', () => false)).toBe('a_b_c_.txt')
    expect(nombreDescarga('', () => false)).toBe('descarga')
    expect(nombreDescarga('...', () => false)).toBe('descarga')
  })
})
