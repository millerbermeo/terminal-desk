import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ConversacionChat, EventoChat, MensajeChat, PaginaMensajes } from '../src/shared/chat'
import type * as Almacen from '../src/renderer/chat/almacen'

const YO = 'yo'
const msg = (c: string, seq: number, o: Partial<MensajeChat> = {}): MensajeChat => ({
  id: `${c}-${seq}`, conversacionId: c, seq, emisorId: 'otro', tipo: 'text', texto: `m${seq}`, adjunto: null, respondeA: null, reacciones: [], meta: {},
  creado: `2026-11-13T10:00:${String(seq).padStart(2, '0')}.000Z`, editado: null, eliminado: false, clienteId: `cli-${c}-${seq}`, ...o
})
const pausa = (ms = 5) => new Promise((r) => setTimeout(r, ms))

/** Servidor falso: guarda los mensajes de cada chat; el almacén habla con él por `window.api.chat`, como en la app. */
function montar() {
  const chats: Record<string, MensajeChat[]> = { a: [msg('a', 1)], b: [msg('b', 1)] }
  let avisar: (e: EventoChat) => void = () => undefined
  const red = { caida: false }
  const conv = (id: string): ConversacionChat => ({
    id, otro: { id: 'otro', email: 'o@x', nombre: 'Otro' }, ultimo: null, noLeidos: 0, silenciada: false, archivada: false, ultimoSeq: chats[id].at(-1)?.seq ?? 0, leidoPorOtro: 0, entregadoAlOtro: 0, actividad: ''
  })
  const operar = vi.fn(async (op: string, e: Record<string, unknown>): Promise<unknown> => {
    if (red.caida) throw new Error('No se pudo conectar')
    if (op === 'estado') return { conexion: 'conectado' }
    if (op === 'perfil') return { id: YO }
    if (op === 'contactos') return { contactos: [], bloqueados: [] }
    if (op === 'conversaciones') return { conversaciones: Object.keys(chats).map(conv) }
    if (op === 'cifrado') return { estado: 'listo', llaveroSeguro: true }
    if (op === 'mensajes') {
      const todos = chats[String(e.conversacionId)]
      const filtrados = e.desde !== undefined ? todos.filter((m) => m.seq > Number(e.desde)).slice(0, Number(e.limite)) : todos.filter((m) => !e.antes || m.seq < Number(e.antes)).slice(-Number(e.limite))
      return { mensajes: structuredClone(filtrados), hayMas: (filtrados[0]?.seq ?? 0) > (todos[0]?.seq ?? 0), ultimoSeq: todos.at(-1)?.seq ?? 0, leidoPorOtro: 0, entregadoAlOtro: 0 } satisfies PaginaMensajes
    }
    if (op === 'enviarTexto') {
      const c = String(e.conversacionId)
      const m = msg(c, (chats[c].at(-1)?.seq ?? 0) + 1, { emisorId: YO, texto: String(e.texto), clienteId: String(e.clienteId) })
      chats[c].push(m)
      return m
    }
    return {}
  })
  vi.stubGlobal('window', { api: { chat: { operar, onEvento: (f: (e: EventoChat) => void) => ((avisar = f), () => undefined) }, notificaciones: { mostrar: async () => undefined } }, setTimeout, clearTimeout })
  vi.stubGlobal('document', { hasFocus: () => true })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined })
  return { chats, red, operar, avisar: (e: EventoChat) => avisar(e) }
}

describe('almacén del chat', () => {
  let m: ReturnType<typeof montar>
  let almacen: (typeof Almacen)['almacenChat']
  const textos = (id: string) => almacen.obtener().hilos[id]?.mensajes.map((x) => x.texto)
  beforeEach(async () => {
    vi.resetModules()
    m = montar()
    almacen = (await import('../src/renderer/chat/almacen')).almacenChat
    almacen.iniciar()
    almacen.fijarVisible(true)
    await pausa()
  })
  afterEach(() => vi.unstubAllGlobals())

  it('tras un corte, un chat ya cargado que no estaba a la vista enseña los mensajes que llegaron mientras tanto', async () => {
    await almacen.abrir('a')
    await almacen.abrir('b')
    m.avisar({ t: 'conexion', estado: 'desconectado' })
    m.chats.a.push(msg('a', 2))
    m.chats.b.push(msg('b', 2))
    m.chats.b[0].texto = 'editado durante el corte'
    m.avisar({ t: 'conexion', estado: 'conectado' })
    await pausa()
    expect(textos('b')).toEqual(['editado durante el corte', 'm2'])
    await almacen.abrir('a')
    expect(textos('a')).toEqual(['m1', 'm2'])
  })

  it('silenciar, archivar o vaciar el chat abierto no lo deja cargando para siempre', async () => {
    await almacen.abrir('a')
    m.avisar({ t: 'conversacion.cambio', conversacionId: 'a' }) // silenciada
    await pausa()
    expect(textos('a')).toEqual(['m1'])
    m.chats.a = []
    m.avisar({ t: 'conversacion.cambio', conversacionId: 'a' }) // vaciada
    await pausa()
    expect(textos('a')).toEqual([])
  })

  it('escribir en un chat cuyo historial no se pudo cargar no lo da por completo', async () => {
    m.red.caida = true
    await almacen.abrir('a')
    await almacen.enviarTexto('a', 'hola')
    expect(almacen.obtener().hilos.a.mensajes[0]).toMatchObject({ texto: 'hola', local: 'fallido' })
    m.red.caida = false
    await almacen.reintentar(almacen.obtener().hilos.a.mensajes[0])
    await pausa()
    expect(textos('a')).toEqual(['m1', 'hola'])
  })
})
