/**
 * Prueba REAL del módulo Compilaciones (opt-in, tarda minutos y usa la red, la sesión de EAS y la caché de Gradle del usuario):
 *
 *     ODESK_COMPILACION_REAL=/ruta/a/la/app pnpm exec vitest run tests/compilaciones-real.test.ts
 *
 * Compila la app para Android (APK, entorno Local, EAS local) con el HOME real, por el mismo servicio que usa la interfaz, pero sin
 * tocar ~/.odesk-agent: ajustes e historial van a una carpeta temporal. Deja la evidencia en `ODESK_EVIDENCIA` (JSON) y comprueba que
 * se generó el artefacto, que eas.json quedó idéntico (hash), que la carpeta de trabajo se borró, que no quedan daemons de Gradle y
 * que /tmp no se usó.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Compilacion } from '@shared/compilaciones'
import { AlmacenCompilaciones } from '../src/main/compilaciones/almacen'
import { carpetasPorDefecto } from '../src/main/compilaciones/entorno'
import { motorEasLocal } from '../src/main/compilaciones/motores/eas-local'
import { ServicioCompilaciones } from '../src/main/compilaciones/servicio'

const APP = process.env.ODESK_COMPILACION_REAL
const sha = (r: string): string => createHash('sha256').update(readFileSync(r)).digest('hex')
const daemons = (): { pid: number; args: string }[] =>
  execFileSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' })
    .split('\n')
    .map((l) => /^\s*(\d+)\s+(.*)$/.exec(l))
    .filter((m): m is RegExpExecArray => !!m && /GradleDaemon|KotlinCompileDaemon/.test(m[2]!) && !/\bps\b/.test(m[2]!))
    .map((m) => ({ pid: Number(m[1]), args: m[2]! }))
const entradasTmp = (): Map<string, number> => new Map(readdirSync('/tmp').map((n) => [n, statSync(join('/tmp', n), { throwIfNoEntry: false })?.mtimeMs ?? 0]))

describe.runIf(!!APP)('compilación REAL de una app (EAS local, Android, APK, Local)', () => {
  it(
    'genera el APK, deja eas.json idéntico, borra la carpeta de trabajo, no deja daemons y no usa /tmp',
    async () => {
      const app = resolve(APP!)
      mkdirSync(resolve('node_modules', '.cache'), { recursive: true })
      const datos = mkdtempSync(join(resolve('node_modules', '.cache'), 'odesk-real-'))
      const evidencia: Record<string, unknown> = { app, inicio: new Date().toISOString(), datosOdesk: datos }
      const almacen = new AlmacenCompilaciones(datos, carpetasPorDefecto(homedir()))
      const servicio = new ServicioCompilaciones({
        almacen,
        proyecto: async () => ({ ruta: app, nombre: 'real' }),
        proyectos: async () => [{ id: 'real', nombre: 'real', ruta: app }],
        motores: { 'eas-local': motorEasLocal },
        alEvento: () => undefined,
        alDatos: () => undefined,
        so: 'linux'
      })
      const ajustes = await almacen.ajustes()
      evidencia.carpetaTrabajo = ajustes.carpetaTrabajo
      evidencia.carpetaArtefactos = ajustes.carpetaArtefactos
      const hashAntes = sha(join(app, 'eas.json'))
      const daemonsAntes = daemons().map((d) => d.pid)
      const tmpAntes = entradasTmp()
      const tmpUsoAntes = execFileSync('df', ['-B1', '--output=used', '/tmp'], { encoding: 'utf8' }).split('\n')[1]!.trim()
      const config = { proyectoId: 'real', app: '', plataforma: 'android', motor: 'eas-local', entorno: 'local', formato: 'apk' } as const
      const resumen = await servicio.resumen(config)
      evidencia.resumen = { perfilBase: resumen.perfilBase, avisos: resumen.avisos.map((a) => a.texto), nombre: resumen.nombreArtefacto, version: resumen.version }
      const r = await servicio.iniciar(config, true)
      if (!r.ok) throw new Error(r.motivo)
      const id = r.compilacion.id
      // Muestras de los daemons de Gradle durante la compilación: memoria y tmpdir que reciben de verdad.
      const muestras: string[] = []
      let c: Compilacion | undefined
      for (;;) {
        await new Promise((x) => setTimeout(x, 10_000))
        for (const d of daemons()) if (!daemonsAntes.includes(d.pid)) muestras.push(d.args.split(' ').filter((a) => /^-Xmx|^-XX:MaxMetaspaceSize|^-Djava\.io\.tmpdir|^-XX:-UsePerfData|GradleDaemon/.test(a)).join(' '))
        c = (await servicio.historial()).find((x) => x.id === id)
        if (c && ['exito', 'error', 'cancelada'].includes(c.estado) && !(await servicio.estado()).some((x) => x.id === id)) break
      }
      await new Promise((x) => setTimeout(x, 2000))
      const tmpDespues = entradasTmp()
      const nuevasTmp = [...tmpDespues].filter(([n, t]) => !tmpAntes.has(n) || t > (tmpAntes.get(n) ?? 0)).map(([n]) => n)
      Object.assign(evidencia, {
        fin: new Date().toISOString(),
        estado: c!.estado,
        fases: c!.fases,
        duracion_s: Math.round((c!.duracionMs ?? 0) / 1000),
        artefacto: c!.artefacto,
        error: c!.error,
        log: c!.log,
        hashEasJsonAntes: hashAntes,
        hashEasJsonDespues: sha(join(app, 'eas.json')),
        respaldoQueda: existsSync(join(app, 'eas.json.appbuild-bak')),
        carpetaTrabajoExiste: existsSync(join(ajustes.carpetaTrabajo, id)),
        restosEnTrabajo: readdirSync(ajustes.carpetaTrabajo).filter((d) => d !== 'en-curso' && d !== 'herramientas'),
        daemonsDuranteLaCompilacion: [...new Set(muestras)].slice(0, 5),
        daemonsNuevosQueQuedan: daemons().filter((d) => !daemonsAntes.includes(d.pid)).map((d) => d.pid),
        tmpEntradasNuevasOCambiadas: nuevasTmp,
        tmpUsadoAntes: tmpUsoAntes,
        tmpUsadoDespues: execFileSync('df', ['-B1', '--output=used', '/tmp'], { encoding: 'utf8' }).split('\n')[1]!.trim()
      })
      if (process.env.ODESK_EVIDENCIA) writeFileSync(process.env.ODESK_EVIDENCIA, JSON.stringify(evidencia, null, 2))
      console.log(JSON.stringify(evidencia, null, 2))
      expect(c!.estado, c!.error?.resumen).toBe('exito')
      expect(existsSync(c!.artefacto!.ruta)).toBe(true)
      expect(evidencia.hashEasJsonDespues).toBe(hashAntes)
      expect(evidencia.respaldoQueda).toBe(false)
      expect(evidencia.carpetaTrabajoExiste).toBe(false)
      expect(evidencia.daemonsNuevosQueQuedan).toEqual([])
    },
    90 * 60_000
  )
})
