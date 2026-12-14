import { existsSync, readFileSync, statSync } from 'node:fs'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { Canales } from '@shared/ipc'
import { PARTICION_CONTROL_PC, tipoControlador } from '@shared/control-pc'
import { carpetaControlPc, CSP_CONTROL, esPaginaDeControl, servirArchivoControl, ServicioControlPc, webviewPermitido, type DepsControlPc } from '../src/main/remoto/control-pc'

const SERVIDOR = 'https://odesk.ejemplo.com'
const cifrador = (disponible = true) => ({
  disponible: () => disponible,
  cifrar: (t: string) => Buffer.from(`c:${t}`).toString('base64'),
  descifrar: (t: string) => {
    const s = Buffer.from(t, 'base64').toString('utf8')
    if (!s.startsWith('c:')) throw new Error('otro llavero')
    return s.slice(2)
  }
})

let dir: string
let web: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'control-pc-'))
  web = join(dir, 'control-web')
  await mkdir(join(web, '_expo'), { recursive: true })
  await writeFile(join(web, 'index.html'), '<!doctype html><title>control</title>')
  await writeFile(join(web, '_expo', 'app.js'), 'export {}')
  await writeFile(join(dir, 'secreto.txt'), 'no')
})

const servicio = (o: Partial<DepsControlPc> & { url?: string; token?: string | null } = {}): ServicioControlPc =>
  new ServicioControlPc({
    archivo: join(dir, 'control-pc.json'),
    cifrador: cifrador(),
    carpeta: web,
    servidor: {
      url: () => o.url ?? SERVIDOR,
      token: async () => (o.token === null ? undefined : (o.token ?? 'tok')),
      estado: async () => ({ activa: o.token !== null, email: 'a@b.c', usuarioId: 'u1' })
    },
    equipo: async () => ({ id: 'equipo-propio-1', nombre: 'Portátil' }),
    plataforma: 'linux',
    version: '1.2.3',
    ...o
  })

describe('archivos de la app de control', () => {
  it('sirve recursos con su tipo y la CSP cerrada', async () => {
    const r = await servirArchivoControl(web, '/control/_expo/app.js')
    expect(r.estado).toBe(200)
    expect(r.cabeceras['Content-Type']).toContain('text/javascript')
    expect(r.cabeceras['Content-Security-Policy']).toBe(CSP_CONTROL)
  })

  it('las rutas del enrutador devuelven la página; un recurso que falta, 404', async () => {
    for (const ruta of ['/control', '/control/', '/control/equipo/abc/chat']) expect(Buffer.from((await servirArchivoControl(web, ruta)).cuerpo!).toString()).toContain('<title>control</title>')
    expect((await servirArchivoControl(web, '/control/_expo/viejo.js')).estado).toBe(404)
  })

  it('no sale de su carpeta', async () => {
    for (const ruta of ['/control/../secreto.txt', '/control/%2e%2e/secreto.txt', '/control/..%2fsecreto.txt', '/control//etc/hosts.txt', '/control/%00.txt', '/control/%E0%A4%A.js'])
      expect((await servirArchivoControl(web, ruta)).estado, ruta).toBe(404)
  })

  it('usa la misma CSP que el API', () => {
    const api = resolve(__dirname, '../../terminal-desk-api/src/control-web.ts')
    if (!existsSync(api)) return // en el CI solo está este repositorio
    const codigo = readFileSync(api, 'utf8')
    for (const regla of CSP_CONTROL.split('; ')) expect(codigo).toContain(`"${regla}"`)
  })

  it('la encuentra junto al programa instalado o en el repositorio', () => {
    expect(carpetaControlPc({ empaquetada: true, recursos: '/r', rutaApp: '/a' })).toBe(join('/r', 'control-web'))
    expect(carpetaControlPc({ empaquetada: false, recursos: '/r', rutaApp: '/a' })).toBe(join('/a', 'control-web'))
  })
})

describe('qué se puede mostrar', () => {
  it('solo páginas de control del servidor de la sesión', () => {
    expect(esPaginaDeControl(`${SERVIDOR}/control/vincular`, SERVIDOR)).toBe(true)
    for (const mala of [`${SERVIDOR}/auth/me`, `${SERVIDOR}/controlador`, 'https://otra.cosa/control/', 'http://odesk.ejemplo.com/control/', 'file:///control/', 'javascript:alert(1)', ''])
      expect(esPaginaDeControl(mala, SERVIDOR), mala).toBe(false)
  })

  it('el webview solo se monta con esa página y en su partición', () => {
    const src = `${SERVIDOR}/control/`
    expect(webviewPermitido({ src, partition: PARTICION_CONTROL_PC }, SERVIDOR)).toBe(true)
    expect(webviewPermitido({ src, partition: 'persist:navegador' }, SERVIDOR)).toBe(false)
    expect(webviewPermitido({ src }, SERVIDOR)).toBe(false)
    expect(webviewPermitido({ src: 'https://otra.cosa/control/', partition: PARTICION_CONTROL_PC }, SERVIDOR)).toBe(false)
  })

  it('explica por qué no se puede: sin sesión, sin https o sin la app de control', async () => {
    expect(await servicio().estado()).toEqual({ ok: true, url: `${SERVIDOR}/control/`, persistente: true })
    expect(await servicio({ token: null }).estado()).toMatchObject({ ok: false, mensaje: expect.stringContaining('Inicia sesión') })
    expect(await servicio({ url: 'http://192.168.1.5:3000' }).estado()).toMatchObject({ ok: false, mensaje: expect.stringContaining('https') })
    expect(await servicio({ carpeta: join(dir, 'nada') }).estado()).toMatchObject({ ok: false, mensaje: expect.stringContaining('control-web') })
  })
})

describe('lo que recibe y guarda la app de control', () => {
  it('la sesión de Odesk y este equipo', async () => {
    expect(await servicio().inicial()).toEqual({
      servidor: SERVIDOR,
      sesion: { token: 'tok', user: { id: 'u1', email: 'a@b.c' } },
      equipo: { id: 'equipo-propio-1', nombre: 'Portátil', plataforma: 'linux', version: '1.2.3' },
      vinculos: null,
      ventana: null,
      ventanas: []
    })
    expect(await servicio().inicial({ propia: 'pc-de-casa', abiertas: () => ['pc-de-casa', 'pc-taller'] })).toMatchObject({ ventana: { equipoId: 'pc-de-casa' }, ventanas: ['pc-de-casa', 'pc-taller'] })
    await expect(servicio({ token: null }).inicial()).rejects.toThrow()
  })

  it('los PCs vinculados sobreviven al reinicio, cifrados', async () => {
    const datos = JSON.stringify({ state: { identidad: { secreta: 'CLAVE-PRIVADA' }, equipos: {} }, version: 0 })
    await servicio().guardarVinculos(datos)
    const archivo = join(dir, 'control-pc.json')
    expect(readFileSync(archivo, 'utf8')).not.toContain('CLAVE-PRIVADA')
    if (process.platform !== 'win32') expect(statSync(archivo).mode & 0o777).toBe(0o600)
    expect((await servicio().inicial()).vinculos).toBe(datos)
    await servicio().guardarVinculos(null)
    expect(existsSync(archivo)).toBe(false)
  })

  it('solo un PC vinculado puede tener ventana propia, y abre directamente su página', async () => {
    const s = servicio()
    expect(s.vinculado('pc-de-casa')).toBeUndefined() // aún no hay nada guardado
    expect(await s.guardarVinculos(JSON.stringify({ state: { identidad: null, equipos: { 'pc-de-casa': { nombre: ' Casa ' }, 'pc-taller': {} } }, version: 0 }))).toBe(true)
    expect(s.vinculado('pc-de-casa')).toEqual({ nombre: 'Casa' })
    expect(s.vinculado('pc-taller')).toEqual({ nombre: 'Otro PC' })
    for (const malo of ['otro-equipo', 'constructor', '__proto__', '../../auth/me', '', undefined, 5]) expect(s.vinculado(malo), String(malo)).toBeUndefined()
    expect(await s.estado('pc-de-casa')).toEqual({ ok: true, url: `${SERVIDOR}/control/equipo/pc-de-casa`, persistente: true, equipo: { id: 'pc-de-casa', nombre: 'Casa' } })
  })

  it('dice si los vínculos cambiaron, para avisar a las demás ventanas solo entonces', async () => {
    const s = servicio()
    expect(await s.guardarVinculos('{"a":1}')).toBe(true)
    expect(await s.guardarVinculos('{"a":1}')).toBe(false)
    expect(await s.guardarVinculos(null)).toBe(true)
  })

  it('varias escrituras seguidas dejan la última', async () => {
    const s = servicio()
    await Promise.all([1, 2, 3, 4, 5].map((n) => s.guardarVinculos(JSON.stringify({ n }))))
    expect((await servicio().inicial()).vinculos).toBe('{"n":5}')
  })

  it('sin llavero seguro no escribe la clave en el disco: dura lo que la app', async () => {
    const s = servicio({ cifrador: cifrador(false) })
    expect(await s.estado()).toMatchObject({ ok: true, persistente: false })
    await s.guardarVinculos('{"a":1}')
    expect(existsSync(join(dir, 'control-pc.json'))).toBe(false)
    expect((await s.inicial()).vinculos).toBe('{"a":1}')
  })

  it('un archivo dañado no impide abrirla y no se acepta cualquier cosa', async () => {
    await writeFile(join(dir, 'control-pc.json'), 'basura')
    expect((await servicio().inicial()).vinculos).toBeNull()
    for (const malo of [5, {}, undefined, 'no es json', '"' + 'x'.repeat(300_000) + '"']) await expect(servicio().guardarVinculos(malo)).rejects.toThrow()
  })
})

describe('preload de la app de control', () => {
  const codigo = readFileSync(resolve(__dirname, '../src/preload/control-pc.ts'), 'utf8')
  it('usa los canales de main y no importa código compartido (un preload con sandbox no puede cargarlo)', () => {
    expect(codigo).toContain(`'${Canales.controlPcInicial}'`)
    for (const canal of [Canales.controlPcGuardarVinculos, Canales.controlPcAbrirVentana, Canales.controlPcCerrarVentana, Canales.controlPcCambio]) expect(codigo).toContain(`'${canal}'`)
    expect(codigo.match(/^import (?!type ).*$/gm)).toEqual(["import { contextBridge, ipcRenderer } from 'electron'"])
  })
})

it('nombra cada tipo de controlador', () => {
  expect(tipoControlador('win32')).toBe('Odesk en Windows')
  expect(tipoControlador('web')).toBe('Navegador')
  expect(tipoControlador('android')).toBe('Celular Android')
  expect(tipoControlador(null)).toBe('Celular')
})
