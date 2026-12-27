import { mkdtemp, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { conServidoresDeSerie, navegadorCompartido } from '../src/main/core/mcp/config'
import { MAX_COOKIES, mezclarCookies, normalizarCookie, SesionesNavegador, sitiosDe, type CookieGuardada } from '../src/main/core/mcp/sesiones-navegador'

const ck = (name: string, value = 'v', domain = '.ejemplo.com', expires = -1): CookieGuardada => ({ name, value, domain, path: '/', expires, httpOnly: true, secure: true, sameSite: 'Lax' })
const AHORA = 1_800_000_000

describe('mezclarCookies', () => {
  it('lo del navegador manda y lo demás se conserva', () => {
    const r = mezclarCookies([ck('a', '1'), ck('b', '1', '.otro.com')], undefined, [ck('a', '2')], AHORA)
    expect(r.map((c) => `${c.name}=${c.value}`).sort()).toEqual(['a=2', 'b=1'])
  })

  it('sin lectura anterior no borra (otra conversación pudo iniciar sesión después)', () => {
    expect(mezclarCookies([ck('x')], undefined, [], AHORA)).toHaveLength(1)
  })

  it('lo que el navegador tenía y ya no tiene se borra (cerró sesión)', () => {
    const r = mezclarCookies([ck('s'), ck('otra', 'v', '.b.com')], [ck('s')], [], AHORA)
    expect(r.map((c) => c.name)).toEqual(['otra'])
  })

  it('quita las caducadas y respeta el tope quedándose las de caducidad más lejana', () => {
    expect(mezclarCookies([ck('vieja', 'v', '.a.com', AHORA - 1)], undefined, [], AHORA)).toEqual([])
    const muchas = Array.from({ length: MAX_COOKIES + 5 }, (_, i) => ck(`c${i}`, 'v', '.a.com', AHORA + 1000 + i))
    const r = mezclarCookies(muchas, undefined, [], AHORA)
    expect(r).toHaveLength(MAX_COOKIES)
    expect(r.some((c) => c.name === 'c0')).toBe(false)
  })

  it('normaliza las cookies de CDP y descarta lo inválido', () => {
    expect(normalizarCookie({ name: 'a', value: 'b', domain: 'x.com', path: '', expires: 123, session: false, sameSite: 'None', secure: true })).toEqual({ name: 'a', value: 'b', domain: 'x.com', path: '/', expires: 123, httpOnly: false, secure: true, sameSite: 'None' })
    expect(normalizarCookie({ name: 'a', value: 'b', domain: 'x.com', expires: 99, session: true })?.expires).toBe(-1)
    expect(normalizarCookie({ name: 'a', value: 1, domain: 'x.com' })).toBeUndefined()
    expect(normalizarCookie(null)).toBeUndefined()
    expect(sitiosDe([ck('a', 'v', '.www.github.com'), ck('b', 'v', 'github.com'), ck('c', 'v', 'a.com')])).toEqual(['a.com', 'github.com'])
  })
})

describe('SesionesNavegador', () => {
  const crear = async (lecturas: Map<number, CookieGuardada[] | undefined>) => {
    const dir = await mkdtemp(join(tmpdir(), 'sesnav-'))
    const s = new SesionesNavegador({ dir, leerCookies: async (p) => lecturas.get(p), ahora: () => AHORA * 1000 })
    return { dir, s }
  }

  it('guarda lo capturado (0600) y lo ofrece a los navegadores nuevos', async () => {
    const lecturas = new Map<number, CookieGuardada[] | undefined>([[1, [ck('sid', 'abc', '.github.com')]]])
    const { s } = await crear(lecturas)
    expect(await s.rutaParaNavegador()).toBeUndefined() // aún nada guardado: sin storageState
    expect(await s.capturar('c1', 1)).toBe(true)
    const ruta = await s.rutaParaNavegador()
    expect(ruta).toBe(s.archivoEstado)
    const datos = JSON.parse(await readFile(ruta!, 'utf8'))
    expect(datos.cookies[0]).toMatchObject({ name: 'sid', value: 'abc', domain: '.github.com' })
    expect(datos.origins).toEqual([])
    if (process.platform !== 'win32') expect((await stat(ruta!)).mode & 0o777).toBe(0o600)
    expect((await s.resumen()).sitios).toEqual(['github.com'])
    s.detener()
  })

  it('sin navegador abierto no cambia nada', async () => {
    const { s } = await crear(new Map())
    expect(await s.capturar('c1', 9)).toBe(false)
    expect((await s.resumen()).cookies).toBe(0)
  })

  it('cerrar sesión en un navegador la borra de lo guardado; otro navegador no la resucita sin haberla visto', async () => {
    const lecturas = new Map<number, CookieGuardada[] | undefined>([[1, [ck('sid', 'a', '.x.com')]], [2, []]])
    const { s } = await crear(lecturas)
    await s.capturar('c1', 1)
    await s.capturar('c2', 2) // otro navegador sin esa cookie (arrancó antes): no la borra
    expect((await s.resumen()).cookies).toBe(1)
    lecturas.set(1, []) // c1 cierra sesión
    await s.capturar('c1', 1)
    expect((await s.resumen()).cookies).toBe(0)
    s.detener()
  })

  it('borrar quita lo guardado y los navegadores ya abiertos no lo vuelven a guardar hasta cerrarse', async () => {
    const lecturas = new Map<number, CookieGuardada[] | undefined>([[1, [ck('sid')]]])
    const { s } = await crear(lecturas)
    await s.capturar('c1', 1)
    expect((await s.borrar()).cookies).toBe(0)
    await s.capturar('c1', 1)
    expect((await s.resumen()).cookies).toBe(0)
    lecturas.set(1, undefined) // se cerró
    await s.capturar('c1', 1)
    lecturas.set(1, [ck('nueva')]) // navegador nuevo en esa conversación
    await s.capturar('c1', 1)
    expect((await s.resumen()).cookies).toBe(1)
    s.detener()
  })

  it('apagado no guarda ni carga nada, y borra lo que había', async () => {
    const lecturas = new Map<number, CookieGuardada[] | undefined>([[1, [ck('sid')]]])
    const { s } = await crear(lecturas)
    await s.capturar('c1', 1)
    const r = await s.fijarActivo(false)
    expect(r).toEqual({ activo: false, sitios: [], cookies: 0 })
    expect(await s.capturar('c1', 1)).toBe(false)
    expect(await s.rutaParaNavegador()).toBeUndefined()
    expect((await s.fijarActivo(true)).activo).toBe(true)
    s.detener()
  })
})

describe('config de Playwright con sesiones', () => {
  it('pasa el estado guardado como storageState y abre siempre el puerto CDP', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nav-'))
    const serie = conServidoresDeSerie({ servidores: { 'chrome-devtools': { comando: 'npx', args: [], env: {}, deshabilitado: true, riesgo: 'escritura' } } }).servidores
    const a = await navegadorCompartido(serie, 'c9', dir, '/ruta/estado.json')
    const config = JSON.parse(await readFile(a.playwright!.args[a.playwright!.args.indexOf('--config') + 1]!, 'utf8'))
    expect(config.browser.contextOptions).toEqual({ storageState: '/ruta/estado.json' })
    expect(config.browser.launchOptions.args.some((x: string) => x.startsWith('--remote-debugging-port='))).toBe(true)
    expect(a.playwright!.args).toContain('--isolated')
    const sin = await navegadorCompartido(serie, 'c9', dir)
    const config2 = JSON.parse(await readFile(sin.playwright!.args[sin.playwright!.args.indexOf('--config') + 1]!, 'utf8'))
    expect(config2.browser.contextOptions).toBeUndefined()
    // la página se adapta a la ventana (`navegador-ajuste.ts`): el módulo existe donde dice la configuración
    expect(await readFile(config2.browser.initPage[0], 'utf8')).toContain('setViewportSize')
    expect(sin.playwright!.args).toEqual(a.playwright!.args) // mismos args: no relanza el proceso del CLI
  })
})
