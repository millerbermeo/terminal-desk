import { describe, expect, it } from 'vitest'
import type { Nota } from '../src/shared/notas'
import { BorradorNota, type EstadoGuardado } from '../src/renderer/notas/borrador'

const esperar = (ms = 5) => new Promise((r) => setTimeout(r, ms))

function montar() {
  const servidor = new Map<string, Nota>()
  const estados: EstadoGuardado[] = []
  const guardadas: { id: string; nueva: boolean }[] = []
  let n = 0
  const ajustes = { caido: false, pausa: 0 }
  const red = async () => {
    await esperar(ajustes.pausa)
    if (ajustes.caido) throw new Error('No se pudo conectar con el servidor.')
  }
  const b = new BorradorNota(
    {
      crear: async (c) => {
        await red()
        const nota: Nota = { id: `n${++n}`, ...c, fijada: false, creada: '', actualizada: '' }
        servidor.set(nota.id, nota)
        return nota
      },
      actualizar: async (id, c) => {
        await red()
        const previa = servidor.get(id)
        if (!previa) throw new Error('La nota no existe')
        const nota = { ...previa, ...c }
        servidor.set(id, nota)
        return nota
      }
    },
    { estado: (e) => estados.push(e), guardada: (nota, nueva) => guardadas.push({ id: nota.id, nueva }) }
  )
  return { b, servidor, estados, guardadas, ajustes }
}

describe('borrador de una nota', () => {
  it('crea una vez, luego actualiza, y no guarda una nota vacía', async () => {
    const { b, servidor, guardadas } = montar()
    b.cargar(null)
    b.editar('contenido', '   ')
    expect(await b.guardar()).toBe(true)
    expect(servidor.size).toBe(0)
    b.editar('contenido', 'hola')
    const a = b.guardar()
    b.editar('contenido', 'hola mundo')
    await Promise.all([a, b.guardar()])
    expect([...servidor.values()].map((x) => x.contenido)).toEqual(['hola mundo'])
    expect(guardadas).toEqual([{ id: 'n1', nueva: true }, { id: 'n1', nueva: false }])
  })

  it('lo escrito mientras se espera al servidor también se guarda antes de cambiar de nota', async () => {
    const { b, servidor, ajustes } = montar()
    b.cargar(null)
    b.editar('contenido', 'uno')
    await b.guardar()
    ajustes.pausa = 20
    b.editar('contenido', 'uno dos')
    const cambio = b.guardar().then((ok) => ok && b.cargar(null))
    await esperar(5)
    b.editar('contenido', 'uno dos tres')
    await cambio
    expect(servidor.get('n1')?.contenido).toBe('uno dos tres')
  })

  it('sin servidor dice que no se guardó y conserva lo escrito; al volver, se guarda', async () => {
    const { b, servidor, ajustes, estados } = montar()
    ajustes.caido = true
    b.cargar(null)
    b.editar('titulo', 'Importante')
    expect(await b.guardar()).toBe(false)
    expect(estados.at(-1)).toBe('error')
    expect(b).toMatchObject({ titulo: 'Importante', sucio: true })
    ajustes.caido = false
    expect(await b.guardar()).toBe(true)
    expect(servidor.get('n1')?.titulo).toBe('Importante')
  })

  it('si la nota se borró en otro equipo, lo escrito queda como una nota nueva', async () => {
    const { b, servidor, guardadas } = montar()
    b.cargar({ id: 'borrada', titulo: 'T', contenido: 'x' })
    b.editar('contenido', 'x y')
    expect(await b.guardar()).toBe(true)
    expect([...servidor.values()]).toMatchObject([{ titulo: 'T', contenido: 'x y' }])
    expect(guardadas).toEqual([{ id: 'n1', nueva: true }])
    expect(b.id).toBe('n1')
  })

  it('la versión cambia al editar, guardar o cambiar de nota: una lista pedida antes no pisa lo escrito', async () => {
    const { b } = montar()
    const v = b.version
    b.cargar(null)
    expect(b.version).not.toBe(v)
    const v2 = b.version
    b.editar('contenido', 'a')
    expect(b.version).not.toBe(v2)
    const v3 = b.version
    await b.guardar()
    expect(b.version).not.toBe(v3)
  })
})
