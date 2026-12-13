import { chmod, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as Proveedores from '../src/main/proveedores'

let casa: string
let archivo: string
let p: typeof Proveedores

beforeAll(async () => {
  casa = await mkdtemp(join(tmpdir(), 'home-proveedores-'))
  vi.stubEnv('HOME', casa)
  vi.stubEnv('PATH', '/usr/bin:/bin')
  await mkdir(join(casa, '.odesk-agent'))
  archivo = join(casa, '.odesk-agent', 'proveedores.json')
  const bin = join(casa, 'nvm', 'bin')
  await mkdir(bin, { recursive: true })
  await writeFile(join(bin, 'solo-en-el-shell'), '#!/bin/sh\n')
  await chmod(join(bin, 'solo-en-el-shell'), 0o755)
  await writeFile(join(casa, '.bash_profile'), `export PATH="${bin}:$PATH"\n`)
  vi.stubEnv('SHELL', '/bin/bash')
  p = await import('../src/main/proveedores')
})
beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => undefined))

describe('proveedores de IA', () => {
  it('con el archivo dañado no guarda encima (se perderían los que tiene) y lo explica', async () => {
    const roto = '[{"id":"mio","nombre":"Mío","comando":"mi-ia","env":{"CLAVE":"x"}},'
    await writeFile(archivo, roto)
    expect(await p.leerProveedores()).toEqual([])
    expect(await p.guardarProveedor({ id: '', nombre: 'Otro', comando: 'otra-ia', env: {} })).toMatchObject({ ok: false, mensaje: expect.stringContaining('dañada') })
    await expect(p.eliminarProveedor('mio')).rejects.toThrow(/dañada/)
    expect(await readFile(archivo, 'utf8')).toBe(roto)
  })

  it('quien lee mientras se guarda nunca ve el archivo a medias', async () => {
    await writeFile(archivo, '[]')
    for (let i = 0; i < 40; i++) await p.guardarProveedor({ id: `p${i}`, nombre: `P${i}`, comando: 'x'.repeat(2000), env: {} })
    let vacias = 0
    let fin = false
    const lector = (async () => {
      while (!fin) if ((await p.leerProveedores()).length < 40) vacias++
    })()
    for (let i = 0; i < 60; i++) await p.guardarProveedor({ id: 'p0', nombre: 'P0', comando: `y${i}`, env: {} })
    fin = true
    await lector
    expect(vacias).toBe(0)
  })

  it('detecta un CLI que solo está en el PATH del shell de la persona (app abierta desde el menú)', async () => {
    await writeFile(archivo, JSON.stringify([{ id: 'a', nombre: 'A', comando: 'solo-en-el-shell --x', env: {} }, { id: 'b', nombre: 'B', comando: 'no-existe-en-ningun-sitio', env: {} }]))
    expect((await p.listarProveedores()).map((x) => x.disponible)).toEqual([true, false])
  })
})
