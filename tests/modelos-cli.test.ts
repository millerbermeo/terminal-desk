import { chmod, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { MODELOS_CONOCIDOS } from '@shared/core/uso'
import type { Nucleo as TipoNucleo } from '../src/main/core/index'
import { ServidorFalso } from './servidor-falso'

// `claude` falso de una versión anterior a los modelos 5.6: a `initialize` responde con su lista (alias incluidos).
const FALSO = `#!/usr/bin/env node
let pendiente = ''
process.stdin.on('data', (d) => {
  pendiente += d
  if (!pendiente.includes('"initialize"')) return
  const models = [
    { value: 'default', resolvedModel: 'claude-opus-5-5', displayName: 'Default (recommended)' },
    { value: 'opus', resolvedModel: 'claude-opus-5-5', displayName: 'Opus 5.5' },
    { value: 'sonnet', resolvedModel: 'claude-sonnet-5-5', displayName: 'Sonnet 5.5' },
    { value: 'haiku', resolvedModel: 'claude-haiku-5-5', displayName: 'Haiku 5.5' },
    { value: 'claude-opus-4-8', resolvedModel: 'claude-opus-4-8', displayName: 'Opus 4.8' }
  ]
  console.log(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: 'modelos', response: { models } } }))
})
`

describe('Nucleo: modelos de la suscripción', () => {
  let Nucleo: new () => TipoNucleo
  beforeAll(async () => {
    const dir = await mkdtemp(join(tmpdir(), 'modelos-cli-'))
    await writeFile(join(dir, 'claude'), FALSO)
    await chmod(join(dir, 'claude'), 0o755)
    vi.stubEnv('PATH', `${dir}:${process.env.PATH}`)
    vi.stubEnv('HOME', await mkdtemp(join(tmpdir(), 'modelos-cli-home-')))
    const srv = await new ServidorFalso().iniciar()
    srv.apuntar()
    ;({ Nucleo } = await import('../src/main/core/index'))
    await srv.entrar()
  })

  it('añade delante los modelos conocidos que el CLI aún no ofrece, sin repetir los que sí', async () => {
    const n = new Nucleo()
    await n.preferencias.fijar('suscripcion')
    const ids = (await n.modelos()).map((m) => m.id)
    const delCli = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-4-8']
    const faltan = MODELOS_CONOCIDOS.map((m) => m.id).filter((id) => !delCli.includes(id))
    expect(faltan).toEqual(expect.arrayContaining(['claude-sonnet-5-6', 'claude-opus-5-6']))
    expect(ids).toEqual([...faltan, ...delCli])
  })
})
