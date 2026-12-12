#!/usr/bin/env node
/* global process, console, Buffer */
// Genera el ZIP de la extensión «Odesk Code · Chrome» para subirlo a la Chrome Web Store:
//   pnpm extension:zip                       → dist/extension-chrome/odesk-chrome-<versión>.zip
//   pnpm extension:zip -- --clave <ruta.pem> → además mete la clave privada como key.pem (solo la PRIMERA subida, para intentar que la
//                                              tienda conserve el id de `IDS_EXTENSION_CHROME`; ver OBLIGATORIO.md §14)
// Quita `key` del manifiesto: la tienda pone la suya. Sin dependencias (zip escrito a mano con zlib).
import { readdirSync, readFileSync, statSync, mkdirSync, writeFileSync } from 'node:fs'
import { deflateRawSync, crc32 } from 'node:zlib'
import { join, relative, resolve } from 'node:path'

const raiz = resolve(import.meta.dirname, '..')
const origen = join(raiz, 'extension')
const args = process.argv.slice(2)
const iClave = args.indexOf('--clave')
const clave = iClave >= 0 ? args[iClave + 1] : undefined
if (iClave >= 0 && !clave) throw new Error('Falta la ruta tras --clave')

function archivos(dir) {
  return readdirSync(dir)
    .sort()
    .flatMap((n) => {
      const ruta = join(dir, n)
      if (n.startsWith('.')) return []
      return statSync(ruta).isDirectory() ? archivos(ruta) : [ruta]
    })
}

const entradas = archivos(origen).map((ruta) => {
  const nombre = relative(origen, ruta).split(/[\\/]/).join('/')
  let datos = readFileSync(ruta)
  if (nombre === 'manifest.json') {
    const m = JSON.parse(datos.toString('utf8'))
    delete m.key
    datos = Buffer.from(JSON.stringify(m, null, 2) + '\n')
  }
  return { nombre, datos }
})
if (clave) entradas.push({ nombre: 'key.pem', datos: readFileSync(clave) })
const version = JSON.parse(entradas.find((e) => e.nombre === 'manifest.json').datos.toString('utf8')).version

// Fecha fija (1-1-2024): el mismo contenido da el mismo zip.
const HORA = 0
const FECHA = ((2024 - 1980) << 9) | (1 << 5) | 1
const locales = []
const central = []
let desplazamiento = 0
for (const { nombre, datos } of entradas) {
  const n = Buffer.from(nombre, 'utf8')
  const comprimido = deflateRawSync(datos, { level: 9 })
  const crc = crc32(datos)
  const cab = Buffer.alloc(30)
  cab.writeUInt32LE(0x04034b50, 0)
  cab.writeUInt16LE(20, 4)
  cab.writeUInt16LE(0x0800, 6) // nombres en UTF-8
  cab.writeUInt16LE(8, 8) // deflate
  cab.writeUInt16LE(HORA, 10)
  cab.writeUInt16LE(FECHA, 12)
  cab.writeUInt32LE(crc, 14)
  cab.writeUInt32LE(comprimido.length, 18)
  cab.writeUInt32LE(datos.length, 22)
  cab.writeUInt16LE(n.length, 26)
  locales.push(cab, n, comprimido)
  const c = Buffer.alloc(46)
  c.writeUInt32LE(0x02014b50, 0)
  c.writeUInt16LE(20, 4)
  c.writeUInt16LE(20, 6)
  c.writeUInt16LE(0x0800, 8)
  c.writeUInt16LE(8, 10)
  c.writeUInt16LE(HORA, 12)
  c.writeUInt16LE(FECHA, 14)
  c.writeUInt32LE(crc, 16)
  c.writeUInt32LE(comprimido.length, 20)
  c.writeUInt32LE(datos.length, 24)
  c.writeUInt16LE(n.length, 28)
  c.writeUInt32LE(desplazamiento, 42)
  central.push(c, n)
  desplazamiento += cab.length + n.length + comprimido.length
}
const tamCentral = central.reduce((s, b) => s + b.length, 0)
const fin = Buffer.alloc(22)
fin.writeUInt32LE(0x06054b50, 0)
fin.writeUInt16LE(entradas.length, 8)
fin.writeUInt16LE(entradas.length, 10)
fin.writeUInt32LE(tamCentral, 12)
fin.writeUInt32LE(desplazamiento, 16)

const destino = join(raiz, 'dist', 'extension-chrome')
mkdirSync(destino, { recursive: true })
const salida = join(destino, `odesk-chrome-${version}${clave ? '-con-clave' : ''}.zip`)
writeFileSync(salida, Buffer.concat([...locales, ...central, fin]))
console.log(`${salida} (${entradas.length} archivos${clave ? ', con key.pem' : ''})`)
