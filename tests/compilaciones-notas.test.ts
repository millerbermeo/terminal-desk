import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { compilacionBase, limpiarNotas, MAX_NOTAS, NOTAS_GENERICAS, notasDeCommits, notasPlayStore, type Compilacion, type EventoCompilaciones } from '@shared/compilaciones'
import { AlmacenCompilaciones } from '../src/main/compilaciones/almacen'
import { commitsEntre } from '../src/main/compilaciones/detectar'
import { PROMPT_NOTAS } from '../src/main/compilaciones/notas'
import { ServicioCompilaciones } from '../src/main/compilaciones/servicio'

const RAIZ = mkdtempSync(join(tmpdir(), 'odesk-notas-'))
const REPO = join(RAIZ, 'repo')
const APP = join(REPO, 'mobile')
const git = (...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=Prueba', '-c', 'user.email=prueba@ejemplo.com', '-c', 'commit.gpgsign=false', ...args], { cwd: REPO, encoding: 'utf8' }).trim()

/** Un commit que toca `archivo` (relativo al repositorio) y devuelve su hash corto. */
function commit(titulo: string, archivo: string): string {
  writeFileSync(join(REPO, archivo), `${titulo}\n${Math.random()}\n`)
  git('add', '-A')
  git('commit', '-q', '-m', titulo)
  return git('rev-parse', '--short', 'HEAD')
}

let n = 0
const comp = (cambios: Partial<Compilacion> & { commit?: string; version?: string; entorno?: string }): Compilacion => {
  const { commit: c, version, entorno, ...resto } = cambios
  n++
  return {
    id: `c${n}`,
    config: { proyectoId: 'p1', app: 'mobile', plataforma: 'android', motor: 'eas-local', entorno: entorno ?? 'prod', formato: 'aab' },
    proyectoNombre: 'Proyecto',
    appNombre: 'appdomi',
    estado: 'exito',
    fases: [],
    creada: n * 1000,
    log: '',
    ...(c ? { git: { commit: c, sucio: false } } : {}),
    ...(version ? { version: { version } } : {}),
    ...resto
  }
}

afterAll(() => rmSync(RAIZ, { recursive: true, force: true }))

describe('notas de la versión: lógica pura', () => {
  it('el formato de Play Console envuelve el texto en la etiqueta del idioma', () => {
    expect(notasPlayStore('• Chat más rápido.')).toBe('<es-419>\n• Chat más rápido.\n</es-419>')
  })

  it('limpia lo que añade el modelo (etiqueta, vallas, líneas vacías) y respeta el tope', () => {
    expect(limpiarNotas('```text\n<es-419>\n• Uno.  \n\n\n\n• Dos.\n</es-419>\n```')).toBe('• Uno.\n\n• Dos.')
    const largo = Array.from({ length: 30 }, (_, i) => `• Cambio número ${i} con bastante texto para llenar`).join('\n')
    const corto = limpiarNotas(largo)
    expect(corto.length).toBeLessThanOrEqual(MAX_NOTAS)
    expect(corto.split('\n').every((l) => /^• Cambio número \d+ con bastante texto para llenar$/.test(l))).toBe(true)
    expect(limpiarNotas('palabra '.repeat(200)).length).toBeLessThanOrEqual(MAX_NOTAS)
  })

  it('sin modelo: títulos en limpio, sin repetir y sin los commits internos', () => {
    expect(notasDeCommits(['feat(chat): notas de voz (#41)', 'fix: el login fallaba sin red', 'chore: subir dependencias', 'Fix: el login fallaba sin red', 'test: más casos'])).toBe('• Notas de voz\n• El login fallaba sin red')
    expect(notasDeCommits(['chore: lint', 'ci: caché'])).toBe(NOTAS_GENERICAS)
    expect(notasDeCommits(Array.from({ length: 80 }, (_, i) => `feat: una novedad bastante larga número ${i}`)).length).toBeLessThanOrEqual(MAX_NOTAS)
  })

  it('compara con la última compilación de otra versión, antes la del mismo entorno', () => {
    const v1prod = comp({ commit: 'aaa1111', version: '2.3.1' })
    const v2prod = comp({ commit: 'bbb2222', version: '2.3.2' })
    const v2sim = comp({ commit: 'ccc3333', version: '2.3.2', entorno: 'simulador' })
    const v3sim = comp({ commit: 'ddd4444', version: '2.3.3', entorno: 'simulador' })
    const fallida = comp({ commit: 'eee5555', version: '2.3.2', estado: 'error' })
    const otraApp = { ...comp({ commit: 'fff6666', version: '2.3.2' }), config: { ...v1prod.config, app: 'clientes' } }
    const actual = comp({ commit: 'abc7777', version: '2.3.3' })
    const historial = [actual, otraApp, fallida, v3sim, v2sim, v2prod, v1prod]
    expect(compilacionBase(actual, historial)?.id).toBe(v2prod.id)
    // Sin ninguna del mismo entorno con otra versión: la más reciente de otra versión.
    expect(compilacionBase(actual, [actual, v2sim, v3sim])?.id).toBe(v2sim.id)
    // Todas de la misma versión: la última en otro commit (y nunca ella misma ni una del mismo commit).
    const mismo = comp({ commit: 'abc7777', version: '2.3.3' })
    const reciente = comp({ commit: 'abc7777', version: '2.3.3' })
    expect(compilacionBase(reciente, [reciente, mismo, v3sim])?.id).toBe(v3sim.id)
    expect(compilacionBase(reciente, [reciente, mismo])).toBeUndefined()
    expect(compilacionBase(comp({ version: '9.9.9' }), historial)).toBeUndefined()
  })
})

describe('notas de la versión: git y servicio', () => {
  let base = ''
  let cabeza = ''
  let almacen: AlmacenCompilaciones
  const eventos: EventoCompilaciones[] = []
  const pedidos: { sistema: string; entrada: string }[] = []
  let respuesta: string | Error = '<es-419>\n• Ahora puedes enviar notas de voz.\n• Arreglamos el inicio de sesión sin conexión.\n</es-419>'

  const servicio = (conModelo = true): ServicioCompilaciones =>
    new ServicioCompilaciones({
      almacen,
      proyecto: async () => ({ ruta: REPO, nombre: 'Proyecto' }),
      proyectos: async () => [{ id: 'p1', nombre: 'Proyecto', ruta: REPO }],
      motores: {},
      alEvento: (e) => eventos.push(e),
      alDatos: () => undefined,
      ...(conModelo
        ? {
            redactar: async (sistema: string, entrada: string) => {
              pedidos.push({ sistema, entrada })
              if (respuesta instanceof Error) throw respuesta
              return respuesta
            }
          }
        : {})
    })

  beforeAll(async () => {
    mkdirSync(APP, { recursive: true })
    mkdirSync(join(REPO, 'backend'), { recursive: true })
    git('init', '-q')
    base = commit('feat: primera versión', 'mobile/a.txt')
    commit('feat(chat): notas de voz (#41)', 'mobile/b.txt')
    commit('fix(api): índice de pedidos', 'backend/c.txt')
    commit('fix: el login fallaba sin red; token ghp_abcdefghijklmnopqrstuvwxyz0123456789', 'mobile/d.txt')
    cabeza = commit('chore: subir dependencias', 'mobile/e.txt')
    almacen = new AlmacenCompilaciones(join(RAIZ, 'datos'), { carpetaArtefactos: join(RAIZ, 'Compilaciones'), carpetaTrabajo: join(RAIZ, 'cache') })
  })

  it('lista solo los commits que tocan la app, los más recientes primero', async () => {
    expect(await commitsEntre(APP, base, cabeza)).toEqual(['chore: subir dependencias', 'fix: el login fallaba sin red; token ghp_abcdefghijklmnopqrstuvwxyz0123456789', 'feat(chat): notas de voz (#41)'])
    expect(await commitsEntre(APP, cabeza, cabeza)).toEqual([])
    expect(await commitsEntre(APP, 'abcdef0', cabeza)).toBeUndefined()
    expect(await commitsEntre(APP, '--all', cabeza)).toBeUndefined()
  })

  it('redacta con el modelo, lo guarda con la compilación y avisa a la interfaz', async () => {
    const anterior = comp({ commit: base, version: '2.3.2' })
    const actual = comp({ commit: cabeza, version: '2.3.3', fijada: true })
    await almacen.guardarCompilacion(anterior)
    await almacen.guardarCompilacion(actual)
    const r = await servicio().notas(actual.id)
    expect(r.notas).toMatchObject({ texto: '• Ahora puedes enviar notas de voz.\n• Arreglamos el inicio de sesión sin conexión.', origen: 'ia', base: { commit: base, version: '2.3.2' }, total: 3 })
    expect(r.fijada).toBe(true)
    expect(pedidos).toHaveLength(1)
    expect(pedidos[0]!.sistema).toBe(PROMPT_NOTAS)
    expect(pedidos[0]!.entrada).toContain('- feat(chat): notas de voz (#41)')
    // Ni al modelo ni al historial llega una credencial escrita en un commit.
    expect(pedidos[0]!.entrada).not.toContain('ghp_abcdefghijklmnopqrstuvwxyz0123456789')
    expect(JSON.stringify(r.notas)).not.toContain('ghp_abcdefghijklmnopqrstuvwxyz0123456789')
    expect((await almacen.historial()).find((x) => x.id === actual.id)?.notas?.origen).toBe('ia')
    expect(eventos.some((e) => e.tipo === 'compilacion' && e.compilacion.id === actual.id && !!e.compilacion.notas)).toBe(true)
    // Ya las tiene: no se vuelve a preguntar al modelo.
    await servicio().notas(actual.id)
    expect(pedidos).toHaveLength(1)

    // Recompilar el mismo commit reutiliza el texto.
    const otraVez = comp({ commit: cabeza, version: '2.3.3' })
    await almacen.guardarCompilacion(otraVez)
    expect((await servicio().notas(otraVez.id)).notas?.texto).toBe(r.notas!.texto)
    expect(pedidos).toHaveLength(1)

    // «Regenerar» sí pregunta; si el modelo falla, se conservan las anteriores.
    respuesta = '• Texto nuevo.'
    expect((await servicio().notas(actual.id, true)).notas?.texto).toBe('• Texto nuevo.')
    respuesta = new Error('sin sesión')
    await expect(servicio().notas(actual.id, true)).rejects.toThrow(/se conservan las anteriores/)
    expect((await almacen.historial()).find((x) => x.id === actual.id)?.notas?.texto).toBe('• Texto nuevo.')
  })

  it('sin modelo (o si falla) van los títulos de los commits en limpio', async () => {
    const actual = comp({ commit: cabeza, version: '2.4.0', entorno: 'simulador' })
    await almacen.guardarCompilacion(actual)
    const r = await servicio(false).notas(actual.id, true)
    expect(r.notas?.origen).toBe('commits')
    expect(r.notas?.texto).toMatch(/^• El login fallaba sin red; token .+\n• Notas de voz$/)
    respuesta = new Error('sin sesión')
    const otra = comp({ commit: cabeza, version: '2.5.0', entorno: 'pruebas' })
    await almacen.guardarCompilacion(otra)
    expect((await servicio().notas(otra.id, true)).notas?.origen).toBe('commits')
  })

  it('dice por qué no hay notas', async () => {
    const s = servicio(false)
    await expect(s.notas('no-existe')).rejects.toThrow(/No encuentro/)
    const fallida = comp({ commit: cabeza, version: '3.0.0', estado: 'error' })
    const sinGit = comp({ version: '3.0.0' })
    const sola = { ...comp({ commit: cabeza, version: '3.0.0' }), config: { ...sinGit.config, app: 'otra' } }
    const perdido = { ...comp({ commit: 'abcdef0', version: '1.0.0' }), config: { ...sinGit.config, plataforma: 'ios' as const } }
    const trasPerdido = { ...comp({ commit: cabeza, version: '1.1.0' }), config: perdido.config }
    for (const c of [fallida, sinGit, sola, perdido, trasPerdido]) await almacen.guardarCompilacion(c)
    await expect(s.notas(fallida.id)).rejects.toThrow(/terminaron bien/)
    await expect(s.notas(sinGit.id)).rejects.toThrow(/commit de git/)
    await expect(s.notas(sola.id)).rejects.toThrow(/compilación anterior/)
    await expect(s.notas(trasPerdido.id)).rejects.toThrow(/Git no puede comparar/)
  })
})
