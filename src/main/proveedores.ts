import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import type { Proveedor, ProveedorEstado } from '@shared/modelos'
import type { ResultadoProveedor } from '@shared/ipc'
import { buscarEnPath, buscarHabitual, entornoDeLogin } from './plataforma'
import { DIR } from './proyectos'

const ARCHIVO = join(DIR, 'proveedores.json')
const CLAVE_ENV = /^[A-Za-z_][A-Za-z0-9_]*$/

const POR_DEFECTO: Proveedor[] = [
  { id: 'claude', nombre: 'Claude Code', comando: 'claude', env: {} },
  { id: 'codex', nombre: 'Codex CLI', comando: 'codex', env: {} },
  { id: 'gemini', nombre: 'Gemini CLI', comando: 'gemini', env: {} }
]

function normalizar(p: Partial<Proveedor>): Proveedor | null {
  if (typeof p.id !== 'string' || typeof p.nombre !== 'string' || typeof p.comando !== 'string') return null
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(p.env ?? {})) if (CLAVE_ENV.test(k) && typeof v === 'string') env[k] = v
  return { id: p.id, nombre: p.nombre, comando: p.comando, env }
}

async function escribir(lista: Proveedor[]): Promise<void> {
  await mkdir(DIR, { recursive: true })
  // Con un temporal y `rename`: quien lo lea a la vez (terminales, sincronización) nunca lo ve a medias. Puede contener claves en `env`.
  const tmp = `${ARCHIVO}.${process.pid}.tmp`
  await writeFile(tmp, JSON.stringify(lista, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
  await rename(tmp, ARCHIVO)
}

/** Lanza si el archivo existe pero no se puede leer: guardar encima perdería los proveedores que tiene. */
async function leerEstricto(): Promise<Proveedor[]> {
  let texto: string
  try {
    texto = await readFile(ARCHIVO, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    await escribir(POR_DEFECTO)
    return POR_DEFECTO
  }
  const crudo = JSON.parse(texto) as Partial<Proveedor>[]
  return crudo.map(normalizar).filter((p): p is Proveedor => p !== null)
}

export async function leerProveedores(): Promise<Proveedor[]> {
  return leerEstricto().catch((err) => {
    console.error('proveedores.json inválido:', err)
    return []
  })
}

const DANADO = `No se puede leer la lista de proveedores (${ARCHIVO}): está dañada. Corrige ese archivo o bórralo para empezar de cero.`

export async function obtenerProveedor(id: string): Promise<Proveedor | undefined> {
  return (await leerProveedores()).find((p) => p.id === id)
}

/**
 * ¿Está instalado el programa del comando (su primer token)? La app abierta desde el menú no tiene el PATH del shell (nvm, pnpm…), así
 * que si no aparece se mira donde suelen instalarse y con el entorno de login, que es el que tendrá la terminal.
 */
async function comandoDisponible(comando: string): Promise<boolean> {
  const bin = comando.trim().split(/\s+/)[0]
  if (!bin) return false
  return Boolean(buscarEnPath(bin) ?? buscarHabitual(bin) ?? buscarEnPath(bin, await entornoDeLogin()))
}

export async function listarProveedores(): Promise<ProveedorEstado[]> {
  const lista = await leerProveedores()
  return Promise.all(lista.map(async (p) => ({ ...p, disponible: await comandoDisponible(p.comando) })))
}

let cola: Promise<unknown> = Promise.resolve()
export function enCola<T>(fn: () => Promise<T>): Promise<T> {
  const p = cola.then(fn, fn)
  cola = p.catch(() => undefined)
  return p
}

export function guardarProveedor(entrada: Proveedor): Promise<ResultadoProveedor> {
  return enCola(async () => {
    const nombre = entrada.nombre.trim()
    const comando = entrada.comando.trim()
    if (!nombre) return { ok: false, mensaje: 'Falta el nombre' }
    if (!comando) return { ok: false, mensaje: 'Falta el comando' }
    for (const k of Object.keys(entrada.env)) {
      if (!CLAVE_ENV.test(k)) return { ok: false, mensaje: `Nombre de variable inválido: ${k}` }
    }
    const lista = await leerEstricto().catch(() => undefined)
    if (!lista) return { ok: false, mensaje: DANADO }
    if (lista.some((p) => p.id !== entrada.id && p.nombre.toLowerCase() === nombre.toLowerCase())) {
      return { ok: false, mensaje: 'Ya existe un proveedor con ese nombre' }
    }
    const nuevo: Proveedor = { id: entrada.id || randomUUID().slice(0, 8), nombre, comando, env: entrada.env }
    const i = lista.findIndex((p) => p.id === nuevo.id)
    if (i >= 0) lista[i] = nuevo
    else lista.push(nuevo)
    await escribir(lista)
    return { ok: true, proveedores: await listarProveedores() }
  })
}

export function eliminarProveedor(id: string): Promise<ProveedorEstado[]> {
  return enCola(async () => {
    const lista = await leerEstricto().catch(() => {
      throw new Error(DANADO)
    })
    await escribir(lista.filter((p) => p.id !== id))
    return listarProveedores()
  })
}
