import { beforeEach, describe, expect, it } from 'vitest'
import { balanceado, calcular, conRazon, hojas, normalizar, reconciliar, renumerar, type Division, type Medidas, type Nodo } from '../src/renderer/arbol'
import { cargarLayout, guardarLayout } from '../src/renderer/layoutGuardado'

const M: Medidas = { ancho: 1200, alto: 800, minAncho: 260, minAlto: 150 }

/** Ids de todas las divisiones del árbol (en orden). */
const idsDivision = (n: Nodo | null): number[] => (!n || n.t === 'hoja' ? [] : [n.id, ...idsDivision(n.a), ...idsDivision(n.b)])

// localStorage mínimo para el renderer (vitest corre en Node)
const almacen = new Map<string, string>()
beforeEach(() => {
  almacen.clear()
  globalThis.localStorage = {
    getItem: (k: string) => almacen.get(k) ?? null,
    setItem: (k: string, v: string) => void almacen.set(k, v),
    removeItem: (k: string) => void almacen.delete(k)
  } as Storage
})

describe('árbol de divisiones', () => {
  it('la cuadrícula cubre todo el lienzo sin huecos', () => {
    const { hojas: rects } = calcular(balanceado(['a', 'b', 'c', 'd', 'e']))
    const area = Object.values(rects).reduce((s, r) => s + r.w * r.h, 0)
    expect(Object.keys(rects).sort()).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(area).toBeCloseTo(1, 10)
  })

  it('al cerrar una terminal personalizada su hermano ocupa su sitio y al abrir otra parte la más grande', () => {
    const base = conRazon(balanceado(['a', 'b'])!, (balanceado(['a', 'b']) as Division).id, 0.5)
    const sinB = reconciliar(base, ['a'], true, M)
    expect(hojas(sinB.arbol)).toEqual(['a'])
    const conC = reconciliar(sinB.arbol, ['a', 'c'], true, M)
    expect(hojas(conC.arbol)).toEqual(['a', 'c'])
    expect(conC.personalizado).toBe(true)
  })

  it('normalizar respeta los mínimos sin tocar las proporciones guardadas', () => {
    const arbol = { ...(balanceado(['a', 'b']) as Division), razon: 0.05 }
    const vista = normalizar(arbol, 1000, 600, M) as Division
    expect(vista.razon).toBeCloseTo(260 / 1000)
    expect(arbol.razon).toBe(0.05)
  })

  it('renumerar da ids nuevos y conserva hojas, direcciones y proporciones', () => {
    const arbol = balanceado(['a', 'b', 'c']) as Division
    const copia = renumerar(arbol) as Division
    expect(hojas(copia)).toEqual(hojas(arbol))
    expect(copia.razon).toBe(arbol.razon)
    expect(copia.dir).toBe(arbol.dir)
    expect(idsDivision(copia).some((id) => idsDivision(arbol).includes(id))).toBe(false)
  })
})

describe('distribución guardada', () => {
  const terminales = [
    { id: 't1', titulo: 'Uno', proyectoId: 'p1' },
    { id: 't2', titulo: 'Dos', proyectoId: 'p2' },
    { id: 't3', titulo: 'Tres', proyectoId: 'p3' }
  ]

  it('se recupera con las terminales de esta sesión', () => {
    const arbol = balanceado(['t1', 't2', 't3'])!
    guardarLayout('g', arbol, terminales)
    const cargado = cargarLayout('g', [{ id: 'x1', titulo: 'Uno', proyectoId: 'p1' }, { id: 'x2', titulo: 'Dos', proyectoId: 'p2' }, { id: 'x3', titulo: 'Tres', proyectoId: 'p3' }])
    expect(hojas(cargado)).toEqual(['x1', 'x2', 'x3'])
  })

  it('una guardada en otra sesión no repite ids de división al abrir otra terminal (los divisores no se mueven juntos)', () => {
    // El contador de ids empieza de nuevo en cada sesión: lo guardado lleva ids que esta sesión aún va a crear.
    const siguiente = (balanceado(['sonda1', 'sonda2']) as Division).id + 1
    const deOtraSesion: Nodo = {
      t: 'div',
      id: siguiente,
      dir: 'h',
      razon: 0.38,
      a: { t: 'hoja', id: 'p1#0' },
      b: { t: 'div', id: siguiente + 1, dir: 'v', razon: 0.5, a: { t: 'hoja', id: 'p2#0' }, b: { t: 'hoja', id: 'p3#0' } }
    }
    localStorage.setItem('odesk.layout.g', JSON.stringify(deOtraSesion))
    const cargado = cargarLayout('g', terminales)
    expect(hojas(cargado)).toEqual(['t1', 't2', 't3'])
    expect((cargado as Division).razon).toBe(0.38)
    const conOtra = reconciliar(cargado, ['t1', 't2', 't3', 't4'], true, M)
    const ids = idsDivision(conOtra.arbol)
    expect(ids).toHaveLength(3)
    expect(new Set(ids).size).toBe(3)
  })
})
