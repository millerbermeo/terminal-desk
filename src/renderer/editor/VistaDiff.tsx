import { useEffect, useRef } from 'react'
import { Compartment, EditorState } from '@codemirror/state'
import { EditorView, lineNumbers } from '@codemirror/view'
import { MergeView } from '@codemirror/merge'
import { oneDark } from '@codemirror/theme-one-dark'
import { FUENTE_MONO } from '../diseno/fuentes'
import { cargarLenguaje, lenguajeDe } from './lenguajes'

const tema = EditorView.theme(
  {
    '&': { backgroundColor: 'var(--bg)' },
    '.cm-scroller': { fontFamily: FUENTE_MONO, lineHeight: '1.55' },
    '.cm-gutters': { backgroundColor: 'var(--bg)', borderRight: '1px solid var(--borde)', color: '#6e6e7c' }
  },
  { dark: true }
)

interface Props {
  ruta: string
  /** Texto en `HEAD` (izquierda); null = archivo nuevo. */
  base: string | null
  /** Texto actual (derecha), con lo que aún no se guardó. */
  actual: string
  letra: number
}

/** Diff lado a lado del archivo contra `HEAD` (solo lectura; las líneas iguales largas se pliegan). */
export function VistaDiff({ ruta, base, actual, letra }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const vista = useRef<MergeView | null>(null)

  useEffect(() => {
    const primera = actual.slice(0, 300).split('\n', 1)[0] ?? ''
    const compA = new Compartment()
    const compB = new Compartment()
    const inicial = lenguajeDe(ruta, primera).extension ?? []
    const comunes = [lineNumbers(), oneDark, tema, EditorView.theme({ '&': { fontSize: `${letra}px` } }), EditorState.readOnly.of(true), EditorView.editable.of(false)]
    const mv = new MergeView({
      a: { doc: base ?? '', extensions: [...comunes, compA.of(inicial)] },
      b: { doc: actual, extensions: [...comunes, compB.of(inicial)] },
      parent: ref.current!,
      collapseUnchanged: { margin: 3, minSize: 6 },
      gutter: true,
      highlightChanges: true
    })
    vista.current = mv
    void cargarLenguaje(ruta, primera).then((l) => {
      if (!l || vista.current !== mv) return
      mv.a.dispatch({ effects: compA.reconfigure(l) })
      mv.b.dispatch({ effects: compB.reconfigure(l) })
    })
    return () => {
      vista.current = null
      mv.destroy()
    }
  }, [ruta, base, actual, letra])

  return (
    <div className="ed-diff">
      <div className="ed-diff-cab">
        <span>{base === null ? 'Nuevo (no está en HEAD)' : 'HEAD'}</span>
        <span>Actual{actual !== base ? '' : ' · sin cambios'}</span>
      </div>
      <div className="ed-diff-cuerpo" ref={ref} />
    </div>
  )
}
