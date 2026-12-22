import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { guionPaginaError, MARCO_VENTANA, tamanoQueCabe } from '@shared/navegador'

describe('tamanoQueCabe: la ventana del navegador nunca es más grande que el monitor', () => {
  const portatil = { width: 1366, height: 728 }
  it('deja igual lo que ya cabe', () => {
    expect(tamanoQueCabe({ ancho: 390, alto: 844 + 84 }, { width: 1440, height: 2560 })).toEqual({ ancho: 390, alto: 928 })
  })
  it('recorta ancho y alto al área útil, dejando sitio al marco', () => {
    expect(tamanoQueCabe({ ancho: 1920, alto: 1080 + 84 }, portatil)).toEqual({ ancho: 1366, alto: 728 - MARCO_VENTANA })
  })
  it('respeta el mínimo de la ventana salvo en un monitor aún más pequeño', () => {
    expect(tamanoQueCabe({ ancho: 100, alto: 100 }, portatil)).toEqual({ ancho: 320, alto: 320 })
    expect(tamanoQueCabe({ ancho: 1000, alto: 1000 }, { width: 300, height: 300 })).toEqual({ ancho: 300, alto: 300 - MARCO_VENTANA })
  })
})

/** DOM mínimo: lo justo para ejecutar el guion y ver qué se pinta. */
function domFalso() {
  type Nodo = { tag: string; textContent: string; hijos: Nodo[]; type?: string; onclick?: () => void; append: (...n: Nodo[]) => void }
  const crear = (tag: string): Nodo => {
    const n: Nodo = { tag, textContent: '', hijos: [], append: (...h) => void n.hijos.push(...h) }
    return n
  }
  const cabeza = crear('head')
  const cuerpo = crear('body')
  const reemplazar = (n: Nodo) => (...h: Nodo[]) => void (n.hijos = h)
  const location = { replace: (u: string) => void (location.ultima = u), ultima: '' }
  const document = {
    title: '',
    createElement: crear,
    head: { ...cabeza, replaceChildren: reemplazar(cabeza) },
    body: { ...cuerpo, replaceChildren: reemplazar(cuerpo) },
    get innerHTML(): string {
      throw new Error('el guion no debe usar innerHTML')
    }
  }
  return { document, location, cuerpo, cabeza }
}

describe('guionPaginaError: la pestaña que no carga no se queda en blanco', () => {
  it('pinta el motivo, la dirección y Reintentar sin interpretar nada como HTML', () => {
    const url = 'http://localhost:5173/</script><img src=x onerror=alert(1)>'
    const dom = domFalso()
    runInNewContext(guionPaginaError(url, 'connection refused', true), { document: dom.document, location: dom.location })
    const textos = JSON.stringify(dom.cuerpo.hijos)
    expect(dom.document.title).toBe('No se pudo abrir la página')
    expect(textos).toContain('connection refused')
    expect(textos).toContain('¿Está arrancado el servidor?')
    expect(textos).toContain(JSON.stringify(url).slice(1, -1)) // la dirección va tal cual, como texto
    const main = dom.cuerpo.hijos[0]!
    const boton = main.hijos.find((h) => h.tag === 'button')!
    expect(boton.textContent).toBe('Reintentar')
    boton.onclick!()
    expect(dom.location.ultima).toBe(url)
  })

  it('fuera de este equipo no habla de arrancar un servidor', () => {
    const dom = domFalso()
    runInNewContext(guionPaginaError('https://ejemplo.com/', 'name not resolved', false), { document: dom.document, location: dom.location })
    expect(JSON.stringify(dom.cuerpo.hijos)).toContain('Revisa la dirección')
  })
})
