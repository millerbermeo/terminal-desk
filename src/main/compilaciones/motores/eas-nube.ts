import { createWriteStream } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { disponibilidadMotor, EXTENSION_FORMATO, PERFIL_TEMPORAL, type ContextoMotores, type Plataforma } from '@shared/compilaciones'
import { buildNubeDeLog, sinAnsi, urlArtefactoNube } from '@shared/compilaciones-log'
import { lanzar } from '../../plataforma'
import { binarioEas, prepararPerfilEas, restaurarPerfilEas } from './eas-local'
import { ErrorCompilacion, type ContextoMotor, type MotorCompilacion } from './tipos'

const builds = new WeakMap<ContextoMotor, { id: string; url: string }>()

/** `eas …` sin pty (salida capturada), para `build:view --json` y `build:cancel`. */
function easCapturado(ctx: ContextoMotor, args: string[], timeoutMs = 60_000): Promise<{ codigo: number | null; salida: string }> {
  return new Promise((r) => {
    const h = lanzar(binarioEas(ctx), args, { cwd: ctx.carpetaApp, env: ctx.env, stdio: ['ignore', 'pipe', 'pipe'] })
    let salida = ''
    const t = setTimeout(() => h.kill(), timeoutMs)
    h.stdout?.on('data', (d: Buffer) => (salida += d))
    h.on('error', () => (clearTimeout(t), r({ codigo: null, salida })))
    h.on('close', (codigo) => (clearTimeout(t), r({ codigo, salida })))
  })
}

/** Descarga el artefacto con progreso (0–1) a `destino`. */
async function descargar(ctx: ContextoMotor, url: string, destino: string): Promise<void> {
  ctx.progreso({ fase: 'descargar', descarga: 0 })
  ctx.terminal.linea('Descargando el artefacto de EAS…')
  const r = await fetch(url, { signal: ctx.senal })
  if (!r.ok || !r.body) throw new ErrorCompilacion(`No se pudo descargar el artefacto (HTTP ${r.status}).`, 'sin-artefacto')
  const total = Number(r.headers.get('content-length')) || 0
  let recibido = 0
  let ultimo = 0
  const origen = Readable.fromWeb(r.body as never)
  origen.on('data', (trozo: Buffer) => {
    recibido += trozo.length
    if (total && Date.now() - ultimo > 250) {
      ultimo = Date.now()
      ctx.progreso({ descarga: recibido / total })
    }
  })
  try {
    await pipeline(origen, createWriteStream(destino))
  } catch (err) {
    await rm(destino, { force: true })
    throw err
  }
  ctx.progreso({ descarga: 1 })
}

/**
 * EAS en la nube: el log se transmite en la pty (las preguntas de credenciales o del login de Apple se responden escribiendo en la
 * terminal). En cuanto EAS crea la build (ya subió el proyecto) se restaura eas.json; al terminar se pide la URL del artefacto con
 * `eas build:view <id> --json` y se descarga a la carpeta de artefactos con progreso. Cancelar también cancela la build en EAS.
 */
export const motorEasNube: MotorCompilacion = {
  id: 'eas-nube',
  disponibilidad: (plataforma: Plataforma, c: ContextoMotores) => disponibilidadMotor('eas-nube', plataforma, c),
  async preparar(ctx) {
    await prepararPerfilEas(ctx)
    ctx.terminal.linea('Esta compilación usa créditos de tu cuenta de EAS y sube el proyecto a los servidores de Expo.')
  },
  async ejecutar(ctx) {
    ctx.progreso({ fase: 'subir' })
    let restaurado = false
    let acumulado = ''
    const dejar = ctx.escuchar((texto) => {
      if (builds.has(ctx)) return
      acumulado = (acumulado + texto).slice(-8192) // la URL puede llegar partida en dos trozos
      const b = buildNubeDeLog(acumulado)
      if (!b) return
      builds.set(ctx, b)
      ctx.progreso({ fase: 'nube', urlNube: b.url })
      // El proyecto ya está subido: eas.json vuelve a su estado original sin esperar a que termine la build en la nube.
      if (!restaurado) {
        restaurado = true
        void restaurarPerfilEas(ctx).catch(() => undefined)
      }
    })
    try {
      await ctx.correr({
        titulo: `eas build --platform ${ctx.c.config.plataforma} --profile ${PERFIL_TEMPORAL} --wait`,
        bin: binarioEas(ctx),
        args: ['build', '--platform', ctx.c.config.plataforma, '--profile', PERFIL_TEMPORAL, '--wait'],
        cwd: ctx.carpetaApp
      })
    } finally {
      dejar()
    }
    const b = builds.get(ctx) ?? buildNubeDeLog(sinAnsi(ctx.terminal.historial().texto))
    if (!b) throw new ErrorCompilacion('EAS terminó sin dar la URL de la build: no sé qué descargar.', 'sin-artefacto')
    builds.set(ctx, b)
    const vista = await easCapturado(ctx, ['build:view', b.id, '--json'])
    let json: unknown
    try {
      json = JSON.parse(vista.salida.slice(vista.salida.indexOf('{')))
    } catch {
      throw new ErrorCompilacion(`«eas build:view --json» no devolvió JSON (código ${vista.codigo}).`, 'sin-artefacto')
    }
    const { url, estado } = urlArtefactoNube(json)
    if (estado && estado !== 'FINISHED') throw new ErrorCompilacion(`La build en EAS terminó en estado ${estado}. Mira el log en ${b.url}.`, 'salida')
    if (!url) throw new ErrorCompilacion('La build no tiene artefacto descargable.', 'sin-artefacto')
    const destino = join(ctx.salida, `app.${EXTENSION_FORMATO[ctx.c.config.formato]}`)
    await descargar(ctx, url, destino)
    return destino
  },
  async cancelar(ctx) {
    const b = builds.get(ctx)
    if (!b) return
    ctx.terminal.linea(`Cancelando también la build en EAS (${b.id})…`)
    const r = await easCapturado(ctx, ['build:cancel', b.id, '--non-interactive'], 60_000)
    ctx.terminal.linea(r.codigo === 0 ? 'Build cancelada en EAS.' : `No se pudo cancelar en EAS: hazlo en ${b.url}`, r.codigo === 0 ? 'info' : 'error')
  },
  async limpiar(ctx) {
    builds.delete(ctx)
    await restaurarPerfilEas(ctx)
  }
}
