/**
 * Extensiones de CodeMirror del editor tipo VS Code: marcas de git en el margen (contra `HEAD`), minimapa, ajuste de línea y tamaño
 * de letra. Las preferencias son comunes a todos los editores (`localStorage` `editor:preferencias`).
 */
import { Compartment, RangeSet, StateEffect, StateField, type Extension } from '@codemirror/state'
import { EditorView, GutterMarker, ViewPlugin, gutter, type ViewUpdate } from '@codemirror/view'
import { showMinimap } from '@replit/codemirror-minimap'
import { marcasMargen, type MarcaMargen } from './vscode'

// ---------------------------------------------------------------- margen de git

/** Fija el texto de `HEAD` del archivo (null = no versionado: sin marcas). */
export const fijarBaseGit = StateEffect.define<string | null>()
const fijarMarcas = StateEffect.define<MarcaMargen[]>()

class Marca extends GutterMarker {
  constructor(readonly tipo: MarcaMargen['tipo']) {
    super()
  }
  override eq(o: GutterMarker): boolean {
    return o instanceof Marca && o.tipo === this.tipo
  }
  override toDOM(): Node {
    const el = document.createElement('div')
    el.className = `cm-git-${this.tipo}`
    el.title = this.tipo === 'agregada' ? 'Línea nueva (no está en HEAD)' : this.tipo === 'modificada' ? 'Línea modificada respecto a HEAD' : 'Aquí se quitaron líneas'
    return el
  }
}
const MARCAS = { agregada: new Marca('agregada'), modificada: new Marca('modificada'), borrada: new Marca('borrada') }

interface EstadoMargen {
  base: string | null
  marcas: RangeSet<GutterMarker>
}

const campoMargen = StateField.define<EstadoMargen>({
  create: () => ({ base: null, marcas: RangeSet.empty }),
  update(v, tr) {
    let { base, marcas } = v
    if (tr.docChanged) marcas = marcas.map(tr.changes)
    for (const e of tr.effects) {
      if (e.is(fijarBaseGit)) {
        base = e.value
        if (base === null) marcas = RangeSet.empty
      } else if (e.is(fijarMarcas)) {
        const doc = tr.state.doc
        const rangos = e.value
          .filter((m) => m.linea <= doc.lines)
          .map((m) => MARCAS[m.tipo].range(doc.line(Math.max(1, m.linea)).from))
        marcas = RangeSet.of(rangos, true)
      }
    }
    return base === v.base && marcas === v.marcas ? v : { base, marcas }
  }
})

/** Recalcula las marcas un rato después del último cambio (el diff de líneas no debe ir en cada tecla). */
const recalculo = ViewPlugin.fromClass(
  class {
    t: number | undefined
    constructor(readonly v: EditorView) {
      this.programar(0)
    }
    update(u: ViewUpdate): void {
      const cambioBase = u.transactions.some((t) => t.effects.some((e) => e.is(fijarBaseGit)))
      if (u.docChanged || cambioBase) this.programar(cambioBase ? 0 : 300)
    }
    programar(ms: number): void {
      window.clearTimeout(this.t)
      this.t = window.setTimeout(() => {
        const { base } = this.v.state.field(campoMargen)
        if (base === null) return
        this.v.dispatch({ effects: fijarMarcas.of(marcasMargen(base, this.v.state.doc.toString())) })
      }, ms)
    }
    destroy(): void {
      window.clearTimeout(this.t)
    }
  }
)

export const margenGit: Extension = [
  campoMargen,
  recalculo,
  gutter({ class: 'cm-git-margen', markers: (v) => v.state.field(campoMargen).marcas }),
  EditorView.baseTheme({
    '.cm-git-margen': { width: '4px', paddingLeft: '1px' },
    '.cm-git-margen .cm-gutterElement': { padding: '0', position: 'relative' },
    '.cm-git-agregada': { position: 'absolute', inset: '0 0 0 0', background: '#3fb950' },
    '.cm-git-modificada': { position: 'absolute', inset: '0 0 0 0', background: '#1f6feb' },
    '.cm-git-borrada': { position: 'absolute', left: '0', right: '-4px', top: '-3px', height: '0', borderTop: '4px solid transparent', borderLeft: '5px solid #f85149', borderBottom: '4px solid transparent' }
  })
]

// ---------------------------------------------------------------- preferencias

export interface PreferenciasEditor {
  minimapa: boolean
  ajuste: boolean
  /** Tamaño de letra en px (10–24). */
  letra: number
}

export const PREFERENCIAS_POR_DEFECTO: PreferenciasEditor = { minimapa: true, ajuste: false, letra: 13 }
const CLAVE = 'editor:preferencias'

export function leerPreferencias(): PreferenciasEditor {
  try {
    const p = JSON.parse(localStorage.getItem(CLAVE) ?? '{}') as Partial<PreferenciasEditor>
    return {
      minimapa: typeof p.minimapa === 'boolean' ? p.minimapa : PREFERENCIAS_POR_DEFECTO.minimapa,
      ajuste: typeof p.ajuste === 'boolean' ? p.ajuste : PREFERENCIAS_POR_DEFECTO.ajuste,
      letra: typeof p.letra === 'number' && p.letra >= 10 && p.letra <= 24 ? p.letra : PREFERENCIAS_POR_DEFECTO.letra
    }
  } catch {
    return { ...PREFERENCIAS_POR_DEFECTO }
  }
}
export function guardarPreferencias(p: PreferenciasEditor): void {
  try {
    localStorage.setItem(CLAVE, JSON.stringify(p))
  } catch {
    /* sin almacenamiento */
  }
}

export const compMinimapa = new Compartment()
export const compAjuste = new Compartment()
export const compLetra = new Compartment()

const minimapa: Extension = showMinimap.compute([], () => ({
  create: () => ({ dom: document.createElement('div') }),
  displayText: 'blocks',
  showOverlay: 'mouse-over'
}))

export const extMinimapa = (p: PreferenciasEditor): Extension => (p.minimapa ? minimapa : [])
export const extAjuste = (p: PreferenciasEditor): Extension => (p.ajuste ? EditorView.lineWrapping : [])
export const extLetra = (p: PreferenciasEditor): Extension => EditorView.theme({ '&': { fontSize: `${p.letra}px` } })

/** Las tres preferencias como extensiones (para crear un estado). */
export const extPreferencias = (p: PreferenciasEditor): Extension => [compMinimapa.of(extMinimapa(p)), compAjuste.of(extAjuste(p)), compLetra.of(extLetra(p))]

/** Efectos para aplicar unas preferencias nuevas a un estado ya creado. */
export const efectosPreferencias = (p: PreferenciasEditor): StateEffect<unknown>[] => [
  compMinimapa.reconfigure(extMinimapa(p)),
  compAjuste.reconfigure(extAjuste(p)),
  compLetra.reconfigure(extLetra(p))
]
