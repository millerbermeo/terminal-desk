import { EventEmitter } from 'node:events'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Canales } from '@shared/ipc'

const manejadores = new Map<string, (e: unknown, ...a: unknown[]) => unknown>()
vi.mock('electron', () => ({
  ipcMain: { handle: (canal: string, fn: (e: unknown, ...a: unknown[]) => unknown) => manejadores.set(canal, fn) },
  session: { fromPartition: () => ({ protocol: { handle: () => undefined }, setPermissionRequestHandler: () => undefined, setPermissionCheckHandler: () => undefined }) },
  shell: {},
  app: { getPath: () => tmpdir() }
}))
const { VistaControlPc } = await import('../src/main/remoto/control-pc-vista')
const { ServicioControlPc } = await import('../src/main/remoto/control-pc')

const SERVIDOR = 'https://odesk.ejemplo.com'

class Wc extends EventEmitter {
  enviados: { canal: string; datos: unknown }[] = []
  mainFrame = { url: `${SERVIDOR}/control/` }
  hostWebContents: Wc | null = null
  isDestroyed = () => false
  getURL = () => this.mainFrame.url
  setWindowOpenHandler = () => undefined
  send = (canal: string, datos: unknown) => void this.enviados.push({ canal, datos })
  ultimo = () => this.enviados.at(-1)?.datos
}
class Win extends EventEmitter {
  webContents = new Wc()
  destruida = false
  minimizada = false
  alFrente = 0
  constructor(readonly titulo = '') {
    super()
  }
  isDestroyed = () => this.destruida
  isMinimized = () => this.minimizada
  restore = () => void (this.minimizada = false)
  show = () => undefined
  focus = () => void this.alFrente++
  close = () => this.destroy()
  destroy = () => {
    if (this.destruida) return
    this.destruida = true
    this.emit('closed')
  }
}

let vista: InstanceType<typeof VistaControlPc>
let creadas: Win[]
let principal: Win
let lista: Wc

/** Monta el `<webview>` de una ventana, como hace Electron. */
const montar = (win: Win): Wc => {
  const invitado = new Wc()
  invitado.hostWebContents = win.webContents
  win.webContents.emit('did-attach-webview', {}, invitado)
  return invitado
}
const pedir = async (canal: string, wc: Wc, ...a: unknown[]): Promise<{ url?: string }> => manejadores.get(canal)!({ sender: wc, senderFrame: wc.mainFrame }, ...a) as { url?: string }
const vinculos = (...ids: string[]) => JSON.stringify({ state: { identidad: null, equipos: Object.fromEntries(ids.map((id) => [id, { nombre: `PC ${id}` }])) }, version: 0 })

beforeEach(async () => {
  const dir = await mkdtemp(join(tmpdir(), 'control-pc-ventanas-'))
  await writeFile(join(dir, 'index.html'), '')
  creadas = []
  vista = new VistaControlPc(
    new ServicioControlPc({
      archivo: join(dir, 'control-pc.json'),
      cifrador: { disponible: () => true, cifrar: (t) => t, descifrar: (t) => t },
      carpeta: dir,
      servidor: { url: () => SERVIDOR, token: async () => 'tok', estado: async () => ({ activa: true, email: 'a@b.c', usuarioId: 'u1' }) },
      equipo: async () => ({ id: 'equipo-propio-1', nombre: 'Portátil' }),
      plataforma: 'linux',
      version: '1.0.0'
    }),
    '/preload.js',
    (titulo) => {
      const w = new Win(titulo)
      creadas.push(w)
      return w as never
    }
  )
  vista.registrarIpc()
  principal = new Win()
  vista.permitirEn(principal as never)
  lista = montar(principal)
  await pedir(Canales.controlPcGuardarVinculos, lista, vinculos('casa-0001', 'taller-01'))
})

describe('una ventana por PC remoto', () => {
  it('abre una por PC, cada una en el suyo, y avisa a la lista', async () => {
    await pedir(Canales.controlPcAbrirVentana, lista, 'casa-0001')
    await pedir(Canales.controlPcAbrirVentana, lista, 'taller-01')
    expect(creadas.map((w) => w.titulo)).toEqual(['PC casa-0001 · Odesk Code', 'PC taller-01 · Odesk Code'])
    expect(lista.ultimo()).toEqual({ ventanas: ['casa-0001', 'taller-01'] })
    expect((await pedir(Canales.controlPcEstado, creadas[1].webContents)).url).toBe(`${SERVIDOR}/control/equipo/taller-01`)
    expect((await pedir(Canales.controlPcEstado, principal.webContents)).url).toBe(`${SERVIDOR}/control/`)
    expect(await pedir(Canales.controlPcInicial, montar(creadas[1]))).toMatchObject({ ventana: { equipoId: 'taller-01' }, ventanas: ['casa-0001', 'taller-01'] })
    expect(await pedir(Canales.controlPcInicial, lista)).toMatchObject({ ventana: null })
  })

  it('pedir la de un PC que ya la tiene la trae al frente en vez de abrir otra', async () => {
    await pedir(Canales.controlPcAbrirVentana, lista, 'casa-0001')
    creadas[0].minimizada = true
    await pedir(Canales.controlPcAbrirVentana, lista, 'casa-0001')
    expect(creadas).toHaveLength(1)
    expect(creadas[0]).toMatchObject({ minimizada: false, alFrente: 1 })
  })

  it('no abre la de un PC sin vincular ni obedece a quien no es la app de control', async () => {
    await expect(pedir(Canales.controlPcAbrirVentana, lista, 'otro-pc-99')).rejects.toThrow('no está vinculado')
    await expect(pedir(Canales.controlPcAbrirVentana, principal.webContents, 'casa-0001')).rejects.toThrow('No permitido')
    expect(creadas).toHaveLength(0)
  })

  it('al cerrarla, la lista se entera y se puede volver a abrir', async () => {
    await pedir(Canales.controlPcAbrirVentana, lista, 'casa-0001')
    await pedir(Canales.controlPcCerrarVentana, montar(creadas[0]))
    expect(creadas[0].destruida).toBe(true)
    expect(lista.ultimo()).toEqual({ ventanas: [] })
    await pedir(Canales.controlPcAbrirVentana, lista, 'casa-0001')
    expect(creadas).toHaveLength(2)
    await pedir(Canales.controlPcCerrarVentana, lista) // desde la principal no cierra nada
    expect(principal.destruida || creadas[1].destruida).toBe(false)
  })

  it('un vínculo nuevo llega a las demás ventanas, no a la que lo guardó', async () => {
    await pedir(Canales.controlPcAbrirVentana, lista, 'casa-0001')
    const enCasa = montar(creadas[0])
    const antes = lista.enviados.length
    const nuevos = vinculos('casa-0001', 'taller-01', 'oficina-1')
    await pedir(Canales.controlPcGuardarVinculos, lista, nuevos)
    expect(enCasa.ultimo()).toEqual({ vinculos: nuevos })
    expect(lista.enviados).toHaveLength(antes)
    await pedir(Canales.controlPcGuardarVinculos, enCasa, nuevos) // lo mismo: no se reenvía
    expect(lista.enviados).toHaveLength(antes)
  })

  it('al cerrar la sesión se cierran todas las de los PCs, no la principal', async () => {
    await pedir(Canales.controlPcAbrirVentana, lista, 'casa-0001')
    await pedir(Canales.controlPcAbrirVentana, lista, 'taller-01')
    vista.cerrarVentanas()
    expect(creadas.every((w) => w.destruida)).toBe(true)
    expect(principal.destruida).toBe(false)
    expect(lista.ultimo()).toEqual({ ventanas: [] })
  })
})
