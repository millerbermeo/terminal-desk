/**
 * Plugin de PostCSS del «modo ahorro» (`renderer/ahorro.ts`): por cada regla con una animación genera su versión bajo `:root.ahorro`,
 * justo detrás.
 *
 * Por qué: mientras hay una animación infinita en pantalla, Chromium produce un fotograma por cada refresco del monitor (60–240 por
 * segundo), aunque lo animado sea un punto de 7 px. Medido en un monitor de 200 Hz: un solo latido cuesta ~4 % de un núcleo en el
 * renderer y ~20 % en el proceso de GPU; si además pinta en el hilo principal (sombras, degradados, propiedades registradas), 13–29 %
 * más. Con el Asistente trabajando y el panel de trabajo abierto eran ~85 % + ~120 %.
 *
 * Qué hace con cada animación infinita:
 *  - un indicador de carga que gira (`*-girar`): se conserva, pero a saltos y más lento (`steps(8)`, 1,6 s): sigue diciendo «trabajando»
 *    con ~5 fotogramas por segundo en vez de uno por refresco;
 *  - una que ya va a saltos (`steps(…)`): se deja como está;
 *  - cualquier otra (brillos, latidos, auroras…): se quita.
 *
 * Y con las de entrada (las que terminan): duran 1 ms. Una sola no cuesta nada, pero con el Asistente trabajando llega un paso nuevo
 * varias veces por segundo y cada uno entra animado: la interfaz acaba pintando casi sin parar (medido con 3 subagentes: 25 % de un
 * núcleo y 45 % de GPU solo por las entradas).
 *
 * Se genera desde las propias hojas de estilo para que una animación nueva quede cubierta sin acordarse de este archivo, y regla a
 * regla (no con un `*` general) para no tocar las animaciones que traen xterm, CodeMirror o Mermaid: a una infinita de fuera, 1 ms
 * de duración la haría parpadear en cada fotograma.
 */

/** Prefijo de las reglas generadas: la clase la pone `marcarAhorro()` en `<html>`. */
export const RAIZ = ':root.ahorro'

/** Animaciones que giran pero son adorno (bordes de luz), no indicadores de carga. */
const ADORNOS = new Set(['cmp-girar'])
const ES_GIRO = /(^|-)girar(-arco)?$|^ag-voz-giro$/
const GIRO_AHORRO = '1.6s steps(8, end) infinite'

/** Palabras de `animation` que no son el nombre de los fotogramas clave. */
const RESERVADAS = new Set([
  'infinite', 'linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out', 'step-start', 'step-end', 'normal', 'reverse', 'alternate',
  'alternate-reverse', 'none', 'forwards', 'backwards', 'both', 'running', 'paused'
])

/** Parte un valor por un separador solo fuera de paréntesis (`cubic-bezier(0.4, 0, 0.2, 1)` no se parte). */
export function partir(valor, separador) {
  const partes = []
  let nivel = 0
  let actual = ''
  for (const c of valor) {
    if (c === '(') nivel++
    else if (c === ')') nivel--
    if (nivel === 0 && (separador === ' ' ? /\s/.test(c) : c === separador)) {
      if (actual.trim()) partes.push(actual.trim())
      actual = ''
    } else actual += c
  }
  if (actual.trim()) partes.push(actual.trim())
  return partes
}

/** Nombre de los fotogramas clave de una animación (`ag-girar 0.8s linear infinite` → `ag-girar`). */
export function nombreDe(animacion) {
  return partir(animacion, ' ').find((p) => !RESERVADAS.has(p) && !/^[\d.+-]/.test(p) && !p.includes('(')) ?? ''
}

export const esGiro = (nombre) => ES_GIRO.test(nombre) && !ADORNOS.has(nombre)

const BREVE = [
  { prop: 'animation-duration', value: '1ms' },
  { prop: 'animation-delay', value: '0s' }
]

/**
 * Declaraciones del modo ahorro para un valor de `animation`, o `null` si no hay nada que cambiar (`none`, o solo animaciones
 * infinitas que ya van a saltos). Las animaciones de entrada no se quitan: duran 1 ms, así terminan en su estado final y siguen
 * avisando con `animationend`.
 */
export function declaracionesAhorro(valor) {
  if (/^(none|inherit|initial|unset|revert)$/.test(valor.trim())) return null
  const conservadas = []
  let cambia = false
  let finitas = false
  let infinitas = false
  for (const a of partir(valor, ',')) {
    if (!partir(a, ' ').includes('infinite')) {
      conservadas.push(a)
      finitas = true
    } else if (/\bsteps\(|\bstep-(start|end)\b/.test(a)) {
      conservadas.push(a)
      infinitas = true
    } else {
      cambia = true
      const nombre = nombreDe(a)
      if (!esGiro(nombre)) continue
      conservadas.push(`${nombre} ${GIRO_AHORRO}`)
      infinitas = true
    }
  }
  const declaraciones = []
  if (cambia) declaraciones.push({ prop: 'animation', value: conservadas.length ? conservadas.join(', ') : 'none' })
  // La duración es de toda la lista: solo se acorta si no queda ninguna infinita (a 1 ms giraría en cada fotograma).
  if (finitas && !infinitas) declaraciones.push(...BREVE)
  return declaraciones.length ? declaraciones : null
}

/** `.a, :root .b` → `:root.ahorro .a, :root.ahorro .b`. */
export function prefijar(selector) {
  const s = selector.trim()
  const raiz = /^(:root|html)(?![\w-])/.exec(s)
  return raiz ? `${RAIZ}${s.slice(raiz[0].length)}` : `${RAIZ} ${s}`
}

export default function ahorro() {
  return {
    postcssPlugin: 'odesk-ahorro',
    Once(root) {
      const pendientes = []
      root.walkDecls('animation', (decl) => {
        const regla = decl.parent
        if (regla?.type !== 'rule') return
        if (regla.parent?.type === 'atrule' && /keyframes$/.test(regla.parent.name)) return
        if (regla.selector.includes(RAIZ)) return // ya es una regla del modo ahorro
        const declaraciones = declaracionesAhorro(decl.value)
        if (declaraciones) pendientes.push({ regla, declaraciones })
      })
      for (const { regla, declaraciones } of pendientes) {
        const selectores = regla.selectors.map(prefijar)
        const siguiente = regla.next()
        if (siguiente?.type === 'rule' && siguiente.selectors.join() === selectores.join()) continue // ya generada (hoja procesada dos veces)
        const nueva = regla.cloneAfter({ selectors: selectores })
        nueva.raws.before = '\n'
        nueva.removeAll()
        for (const d of declaraciones) nueva.append({ ...d, important: true })
      }
    }
  }
}
ahorro.postcss = true
