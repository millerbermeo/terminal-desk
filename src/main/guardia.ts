import { createHash, randomUUID } from 'node:crypto'
import { mkdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DIR } from './proyectos'
import { FALSO_POSITIVO_SERIALIZADO, PATRONES_SERIALIZADOS } from './core/guardrails/secretos'

/**
 * Plugin de Claude Code «guardia de consumo»: un gancho `PreToolUse` sobre `Read` que acota lo que más infla el contexto sin que
 * se note, las imágenes. Cada captura que lee la IA se queda en el contexto y se reenvía en TODAS las llamadas siguientes: una
 * sesión de pruebas en el teléfono acumuló 147 capturas (79 MB, ~350 k tokens por llamada). El gancho:
 *  - reduce las capturas grandes (ImageMagick, ffmpeg, sips o Python+Pillow, lo que haya) antes de que entren;
 *  - limita las capturas por sesión y, pasado el tope, explica cómo seguir con texto (volcado de la UI, logs…).
 * Además, un gancho `PreCompact` limita el tamaño del resumen al compactar (`INSTRUCCIONES_COMPACTAR`).
 * Vive en `sesiones/` (compartida entre cuentas, plugins derivados e inmutables por contenido). Sin `node` en el PATH no hace nada.
 */

/** Script del gancho (CommonJS, sin dependencias). Lee el evento por stdin y contesta con JSON. Un fallo nunca bloquea la lectura. */
export const SCRIPT_IMAGENES = String.raw`'use strict'
const fs = require('fs')
const path = require('path')
const os = require('os')
const cp = require('child_process')

const MAX_IMAGENES = Number(process.env.ODESK_MAX_IMAGENES) || 25
const LADO = Number(process.env.ODESK_IMAGEN_LADO) || 1280
const GRANDE = 120 * 1024
const DURO = 2 * 1024 * 1024
const ES_IMAGEN = /\.(png|jpe?g|webp|gif|bmp)$/i

const PY = [
  'import sys',
  'from PIL import Image',
  'im = Image.open(sys.argv[1])',
  'im.thumbnail((int(sys.argv[3]), int(sys.argv[3])))',
  "im.convert('RGB').save(sys.argv[2], 'JPEG', quality=70)"
].join('\n')

function responder(obj) {
  if (obj) process.stdout.write(JSON.stringify(obj))
  process.exit(0)
}

function decidir(decision, motivo, extra) {
  responder({ hookSpecificOutput: Object.assign({ hookEventName: 'PreToolUse', permissionDecision: decision, permissionDecisionReason: motivo }, extra || {}) })
}

function reducir(origen, destino) {
  const l = String(LADO)
  const intentos = [
    ['magick', [origen + '[0]', '-resize', l + 'x' + l + '>', '-quality', '70', destino]],
    ['convert', [origen + '[0]', '-resize', l + 'x' + l + '>', '-quality', '70', destino]],
    ['ffmpeg', ['-v', 'error', '-y', '-i', origen, '-vf', "scale='min(" + l + ",iw)':-2", '-frames:v', '1', '-q:v', '5', destino]],
    ['sips', ['-Z', l, '-s', 'format', 'jpeg', '-s', 'formatOptions', '70', origen, '--out', destino]],
    ['python3', ['-c', PY, origen, destino, l]],
    ['python', ['-c', PY, origen, destino, l]]
  ]
  const tamanoOrigen = fs.statSync(origen).size
  for (const [cmd, args] of intentos) {
    try {
      const r = cp.spawnSync(cmd, args, { timeout: 10000, stdio: 'ignore', windowsHide: true })
      if (r.status === 0 && fs.existsSync(destino) && fs.statSync(destino).size > 0 && fs.statSync(destino).size < tamanoOrigen) return true
    } catch (e) {
      /* herramienta no disponible: se prueba la siguiente */
    }
  }
  return false
}

function principal(ev) {
  if (ev.tool_name !== 'Read') return responder()
  const entrada = ev.tool_input || {}
  if (typeof entrada.file_path !== 'string' || !ES_IMAGEN.test(entrada.file_path)) return responder()
  const origen = path.resolve(ev.cwd || process.cwd(), entrada.file_path)
  let tamano
  try {
    tamano = fs.statSync(origen).size
  } catch (e) {
    return responder() // no existe: que Read dé su propio error
  }

  const dir = path.join(os.tmpdir(), 'odesk-guardia')
  fs.mkdirSync(dir, { recursive: true })
  try {
    // Las reducciones y contadores de más de un día no sirven a nadie.
    for (const f of fs.readdirSync(dir).slice(0, 500)) {
      const p = path.join(dir, f)
      if (Date.now() - fs.statSync(p).mtimeMs > 86400000) fs.unlinkSync(p)
    }
  } catch (e) {
    /* limpieza best-effort */
  }
  const sesion = String(ev.session_id || 'sin-sesion').replace(/[^\w-]/g, '_')
  const contador = path.join(dir, sesion + '.json')
  let n = 0
  try {
    n = JSON.parse(fs.readFileSync(contador, 'utf8')).n || 0
  } catch (e) {
    /* primera imagen de la sesión */
  }
  if (n >= MAX_IMAGENES) {
    return decidir(
      'deny',
      'Odesk: límite de ' + MAX_IMAGENES + ' imágenes por sesión. Cada imagen leída se queda en el contexto y se reenvía en todas las llamadas, y multiplica el consumo de tokens. ' +
        'Sigue con texto: volcado de la interfaz (p. ej. adb shell uiautomator dump), logs, o el árbol de accesibilidad / DOM. Si de verdad necesitas otra captura, pide al usuario abrir una conversación nueva.'
    )
  }

  let destino = origen
  if (tamano > GRANDE) {
    const reducida = path.join(dir, sesion + '-' + (n + 1) + '-' + Date.now() + '.jpg')
    if (reducir(origen, reducida)) destino = reducida
    else if (tamano > DURO) {
      return decidir('deny', 'Odesk: la imagen pesa ' + Math.round(tamano / 1024) + ' KB y no hay herramienta para reducirla (ImageMagick, ffmpeg, sips o Python con Pillow). Redúcela a ' + LADO + ' px de lado mayor y vuelve a leerla, o describe lo que necesitas con texto.')
    }
  }
  fs.writeFileSync(contador, JSON.stringify({ n: n + 1 }))
  if (destino === origen) return responder()
  return decidir('allow', 'Odesk redujo la imagen (' + Math.round(tamano / 1024) + ' KB) para gastar menos contexto.', { updatedInput: Object.assign({}, entrada, { file_path: destino }) })
}

let crudo = ''
process.stdin.setEncoding('utf8') // un trozo puede acabar a mitad de un carácter (una ruta con acentos salía con «�»)
process.stdin.on('data', (d) => (crudo += d))
process.stdin.on('end', () => {
  try {
    principal(JSON.parse(crudo))
  } catch (e) {
    responder() // ante cualquier fallo, no se interfiere
  }
})
`

/**
 * Script del gancho de credenciales (CommonJS, sin dependencias): antes de que `Read` mande un archivo de texto al modelo, lo revisa
 * con los mismos patrones que `core/guardrails/secretos.ts`. Si parece tener credenciales contesta «ask»: en una terminal ✦ el CLI
 * pregunta a la persona; en el Asistente la petición llega a `permiso-cli.ts`, que muestra el aviso de la app. Ante cualquier fallo
 * no interfiere. Las imágenes las lleva el otro gancho.
 */
export const SCRIPT_SECRETOS = `'use strict'
const fs = require('fs')
const path = require('path')
const PATRONES = ${JSON.stringify(PATRONES_SERIALIZADOS)}.map((p) => ({ nombre: p.nombre, re: new RegExp(p.fuente, p.flags) }))
const FALSO = new RegExp(${JSON.stringify(FALSO_POSITIVO_SERIALIZADO.fuente)}, ${JSON.stringify(FALSO_POSITIVO_SERIALIZADO.flags)})
const MAX = 2 * 1024 * 1024
const ES_IMAGEN = /\\.(png|jpe?g|webp|gif|bmp|pdf)$/i

function responder(obj) {
  if (obj) process.stdout.write(JSON.stringify(obj))
  process.exit(0)
}

const redactar = (t) => (t.length <= 8 ? '****' : t.slice(0, 4) + '…(' + t.length + ' caracteres)')

// Mismo criterio que \`esArchivoSensible\` (shared/github.ts) y \`grepSensible\` (guardrails/acceso-sensible.ts).
function sensible(ruta) {
  const nombre = String(ruta).replace(/\\\\/g, '/').split('/').pop().toLowerCase()
  if (/^\\.env(\\..+)?$/.test(nombre)) return !/\\.(example|sample|template|dist)$/.test(nombre)
  if (/\\.(pem|key|p12|pfx|keystore|jks|ppk|kdbx)$/.test(nombre)) return true
  if (/^id_(rsa|dsa|ecdsa|ed25519)(\\.pub)?$/.test(nombre)) return !nombre.endsWith('.pub')
  return ['.npmrc', '.pypirc', '.netrc', '.git-credentials', 'credentials', 'credentials.json', 'secrets.json', 'secrets.yml', 'secrets.yaml', 'terraform.tfstate', 'service-account.json'].includes(nombre)
}

function preguntar(motivo) {
  responder({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: 'Odesk: ' + motivo } })
}

function principal(ev) {
  const entrada = ev.tool_input || {}
  if (ev.tool_name === 'Grep') {
    const glob = typeof entrada.glob === 'string' ? entrada.glob : ''
    if (typeof entrada.path === 'string' && sensible(entrada.path)) return preguntar('búsqueda dentro de «' + entrada.path + '», un archivo de credenciales.')
    if (/(^|[/{,*])\\.env\\b|\\b(credentials|secrets)\\b|\\.(pem|key)\\b|id_rsa/i.test(glob) && !/\\.(example|sample|template)\\b/.test(glob)) return preguntar('búsqueda en archivos de credenciales («' + glob + '»).')
    return responder()
  }
  if (ev.tool_name !== 'Read') return responder()
  if (typeof entrada.file_path === 'string' && sensible(entrada.file_path)) return preguntar('«' + entrada.file_path + '» es un archivo de credenciales. Si lo permites, su contenido se envía al modelo.')
  if (typeof entrada.file_path !== 'string' || ES_IMAGEN.test(entrada.file_path)) return responder()
  const ruta = path.resolve(ev.cwd || process.cwd(), entrada.file_path)
  let datos
  try {
    if (fs.statSync(ruta).size > MAX) return responder()
    datos = fs.readFileSync(ruta)
  } catch (e) {
    return responder() // no existe o no se puede leer: que Read dé su propio error
  }
  if (datos.subarray(0, 8000).includes(0)) return responder() // binario
  const hallazgos = []
  datos.toString('utf8').split('\\n').forEach((linea, i) => {
    if (linea.length > 5000 || hallazgos.length >= 5) return
    for (const p of PATRONES) {
      const m = p.re.exec(linea)
      if (!m || FALSO.test(m[0])) continue
      hallazgos.push('línea ' + (i + 1) + ': posible ' + p.nombre + ' (' + redactar(m[0]) + ')')
      break
    }
  })
  if (!hallazgos.length) return responder()
  responder({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'ask',
      permissionDecisionReason: 'Odesk: «' + entrada.file_path + '» parece contener credenciales (' + hallazgos.join('; ') + '). Si lo permites, su contenido se envía al modelo.'
    }
  })
}

let crudo = ''
process.stdin.setEncoding('utf8') // un trozo puede acabar a mitad de un carácter (una ruta con acentos salía con «�»)
process.stdin.on('data', (d) => (crudo += d))
process.stdin.on('end', () => {
  try {
    principal(JSON.parse(crudo))
  } catch (e) {
    responder()
  }
})
`

/**
 * Instrucciones para la compactación del CLI: lo que un gancho `PreCompact` escribe se añade a la petición del resumen. Sin ellas
 * cada resumen copiaba entero el anterior y crecía en cada compactación (21 k → 103 k caracteres en 21 compactaciones), hasta que
 * después de compactar ya no quedaba sitio para trabajar («Autocompact is thrashing»).
 */
export const INSTRUCCIONES_COMPACTAR = `LÍMITE OBLIGATORIO DEL RESUMEN: 12.000 caracteres en total (unas 1.800 palabras). Manda sobre cualquier petición de ser exhaustivo o de incluir código o mensajes completos.
- Si ya hay un resumen anterior, no lo copies ni lo amplíes: reescríbelo entero y quédate solo con lo que sigue vigente.
- No incluyas código ni salidas de herramientas: pon ruta:línea y qué hay ahí; se puede volver a leer.
- Mensajes del usuario: la petición vigente con sus requisitos y restricciones (textual si es corta); los demás, en una línea o fuera.
- Lo terminado o resuelto: una línea por elemento, con su identificador. Sin relato de los pasos.
- Conserva siempre: objetivo, restricciones y permisos dados por el usuario, decisiones, archivos tocados, errores abiertos (texto exacto), identificadores, estado actual, pendientes y siguiente paso.
`

export const comando = (script: string): string =>
  `command -v node >/dev/null 2>&1 || exit 0; HOOK_ROOT=$(printf %s "\${CLAUDE_PLUGIN_ROOT}" | sed 's|^/\\([a-zA-Z]\\)/|\\1:/|'); node "$HOOK_ROOT/hooks/${script}"`
const COMANDO = comando('imagenes.cjs')
// Sin `node`: solo escribe el texto. Si algo falla, la compactación sigue como siempre.
const COMANDO_COMPACTAR = 'cat "${CLAUDE_PLUGIN_ROOT}/hooks/compactar.md" 2>/dev/null || true'

/** Archivos del plugin (ruta relativa -> contenido). Exportado para probarlo. */
export function archivosGuardia(): Record<string, string> {
  return {
    '.claude-plugin/plugin.json':
      JSON.stringify({ name: 'odesk-guardia', version: '1.0.0', description: 'Acota las imágenes que entran al contexto y el resumen al compactar, y avisa antes de enviar archivos con credenciales', author: { name: 'Odesk Code' } }, null, 2) + '\n',
    'hooks/hooks.json':
      JSON.stringify(
        { description: 'Guardia de consumo de Odesk Code', hooks: { PreToolUse: [{ matcher: 'Read', hooks: [{ type: 'command', command: COMANDO, timeout: 20 }, { type: 'command', command: comando('secretos.cjs'), timeout: 10 }] }, { matcher: 'Grep', hooks: [{ type: 'command', command: comando('secretos.cjs'), timeout: 10 }] }], PreCompact: [{ hooks: [{ type: 'command', command: COMANDO_COMPACTAR, timeout: 10 }] }] } },
        null,
        2
      ) + '\n',
    'hooks/imagenes.cjs': SCRIPT_IMAGENES,
    'hooks/secretos.cjs': SCRIPT_SECRETOS,
    'hooks/compactar.md': INSTRUCCIONES_COMPACTAR
  }
}

/** Pone la fecha de hoy a una carpeta de `sesiones/` que se reutiliza: `limpiarSesiones` borra las que llevan semanas sin usarse. */
export async function tocarCarpeta(dir: string): Promise<void> {
  const ahora = new Date()
  await utimes(dir, ahora, ahora).catch(() => undefined)
}

/**
 * Escribe un plugin en `<base>/<prefijo>-<hash>/` (inmutable por contenido: si ya existe, se reutiliza; se crea en un temporal y se
 * renombra, así dos procesos a la vez no se pisan). Lanza si no puede.
 */
export async function materializarPlugin(prefijo: string, archivos: Record<string, string>, base: string): Promise<string> {
  const hash = createHash('sha1').update(JSON.stringify(archivos)).digest('hex').slice(0, 10)
  const dir = join(base, `${prefijo}-${hash}`)
  try {
    await stat(join(dir, '.claude-plugin', 'plugin.json'))
    await tocarCarpeta(dir)
    return dir
  } catch {
    /* hay que generarlo */
  }
  const tmp = `${dir}.tmp-${process.pid}-${randomUUID().slice(0, 6)}`
  for (const [ruta, texto] of Object.entries(archivos)) {
    const destino = join(tmp, ruta)
    await mkdir(join(destino, '..'), { recursive: true })
    await writeFile(destino, texto, 'utf8')
  }
  try {
    await rename(tmp, dir)
  } catch {
    await rm(tmp, { recursive: true, force: true }) // otro proceso lo creó a la vez: vale el suyo
  }
  return dir
}

/** Carpeta del plugin (la crea si hace falta, inmutable por contenido). `ODESK_SIN_GUARDIA=1` lo apaga. Nunca lanza. */
export async function pluginGuardia(base: string = join(DIR, 'sesiones')): Promise<string | undefined> {
  if (process.env.ODESK_SIN_GUARDIA === '1') return undefined
  try {
    return await materializarPlugin('guardia', archivosGuardia(), base)
  } catch (err) {
    console.error('No se pudo preparar la guardia de consumo:', err)
    return undefined
  }
}
