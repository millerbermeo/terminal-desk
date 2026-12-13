import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { Annotation, Compartment, EditorState, type Extension } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { oneDark } from '@codemirror/theme-one-dark'
import { basicSetup } from 'codemirror'
import { openSearchPanel, search, searchPanelOpen } from '@codemirror/search'
import { BuscarEnArchivo } from './BuscarEnArchivo'
import { semillaDeSeleccion } from './busquedaArchivo'
import { FUENTE_MONO } from '../diseno/fuentes'
import { cargarLenguaje, lenguajeDe } from './lenguajes'
import { foldAll, unfoldAll } from '@codemirror/language'
import { toggleComment } from '@codemirror/commands'
import { efectosPreferencias, extPreferencias, fijarBaseGit, margenGit, type PreferenciasEditor } from './extensiones'

/** Resaltado del archivo: se reconfigura cuando llega el lenguaje cargado aparte (PHP, Go, Rust…). */
const resaltado = new Compartment()

/** Marca los cambios que vienen del disco (no son del usuario: no ensucian el archivo ni entran en el historial de deshacer). */
const externa = Annotation.define<boolean>()

const tema = EditorView.theme(
  {
    '&': { height: '100%', backgroundColor: 'var(--bg)' },
    '.cm-scroller': { fontFamily: FUENTE_MONO, lineHeight: '1.55' },
    '.cm-gutters': { backgroundColor: 'var(--bg)', borderRight: '1px solid var(--borde)', color: '#6e6e7c' },
    '.cm-activeLine': { backgroundColor: 'rgba(129, 140, 248, 0.07)' },
    '.cm-activeLineGutter': { backgroundColor: 'rgba(129, 140, 248, 0.12)' },
    '&.cm-focused': { outline: 'none' }
  },
  { dark: true }
)

export interface ManejoEditor {
  /** Texto actual de un archivo abierto (el del editor, aunque no esté guardado). */
  texto(ruta: string): string | undefined
  /** Sustituye el contenido por el del disco, sin ensuciar el archivo. */
  reemplazar(ruta: string, texto: string): void
  /** Olvida el estado (deshacer, cursor) de un archivo que se cerró. */
  olvidar(ruta: string): void
  enfocar(): void
  /** Lleva el cursor a una línea (desde 1) de un archivo y la centra; si aún no se muestra, lo hace al mostrarlo. */
  irALinea(ruta: string, linea: number): void
  /** Como `irALinea`, pero selecciona `largo` caracteres desde la columna `col` (desde 1). */
  irAPosicion(ruta: string, linea: number, col: number, largo: number): void
  /** Texto de `HEAD` para las marcas del margen (null = sin marcas). */
  fijarBase(ruta: string, base: string | null): void
  /** Comandos del editor visible (paleta de comandos). */
  comando(c: ComandoEditor): void
  /** Texto seleccionado en el editor visible ('' sin selección). */
  seleccion(): string
  /** Número de líneas del archivo visible (0 sin archivo). */
  lineas(): number
}

export type ComandoEditor = 'plegarTodo' | 'desplegarTodo' | 'comentar' | 'seleccionarTodo' | 'buscar' | 'reemplazar'

interface Props {
  ruta: string | null
  /** Contenido con el que se crea el editor de un archivo la primera vez que se muestra. */
  inicial: string
  onCambio: (ruta: string) => void
  onGuardar: (ruta: string) => void
  onCursor?: (linea: number, columna: number, seleccion: number) => void
  preferencias: PreferenciasEditor
  /** El editor recibió el foco (para saber qué grupo está activo). */
  onFoco?: () => void
  /** Texto de `HEAD` ya conocido de cada archivo (marcas del margen al crear su estado). */
  basesGit?: ReadonlyMap<string, string | null>
}

/**
 * Un único CodeMirror que intercambia el estado de cada archivo abierto (así cada uno conserva su historial de deshacer,
 * su cursor y su desplazamiento al cambiar de pestaña).
 */
export const EditorCodigo = forwardRef<ManejoEditor, Props>(function EditorCodigo({ ruta, inicial, onCambio, onGuardar, onCursor, preferencias, onFoco, basesGit }, ref) {
  const contenedor = useRef<HTMLDivElement>(null)
  const vista = useRef<EditorView | null>(null)
  const estados = useRef(new Map<string, EditorState>())
  const actual = useRef<string | null>(null)
  const cb = useRef({ onCambio, onGuardar, onCursor, onFoco })
  cb.current = { onCambio, onGuardar, onCursor, onFoco }
  const prefs = useRef(preferencias)
  prefs.current = preferencias
  /** Texto de `HEAD` de cada archivo, para aplicarlo también a los que aún no tienen estado. */
  const bases = useRef(new Map<string, string | null>())
  /** Buscador dentro del archivo (Ctrl+F / Ctrl+H). `pedido` cambia en cada apertura para volver a enfocar el campo. */
  const [buscador, setBuscador] = useState<{ pedido: number; reemplazo: boolean; semilla?: string } | null>(null)
  const [version, setVersion] = useState(0)
  const pedirBuscador = (v: EditorView, reemplazo: boolean): boolean => {
    const semilla = semillaDeSeleccion(v.state)
    openSearchPanel(v)
    setBuscador((b) => ({ pedido: (b?.pedido ?? 0) + 1, reemplazo, semilla }))
    return true
  }

  const crear = (r: string, doc: string): EditorState => {
    const extensiones: Extension[] = [
      // Antes que basicSetup para ganarle a sus atajos: Ctrl+F y Ctrl+H abren el buscador propio (estilo VS Code).
      keymap.of([
        { key: 'Mod-f', preventDefault: true, run: (v) => pedirBuscador(v, false) },
        { key: 'Mod-h', preventDefault: true, run: (v) => pedirBuscador(v, true) }
      ]),
      // El panel de CodeMirror queda vacío y oculto: solo se usa su estado (resaltado de coincidencias, F3, Enter).
      search({
        createPanel: () => {
          const dom = document.createElement('div')
          dom.className = 'ed-buscar-ancla'
          return {
            dom,
            mount: () => setBuscador((b) => b ?? { pedido: 1, reemplazo: false }),
            destroy: () => setBuscador(null)
          }
        }
      }),
      basicSetup,
      oneDark,
      tema,
      margenGit,
      extPreferencias(prefs.current),
      EditorView.domEventHandlers({ focus: () => void cb.current.onFoco?.() }),
      keymap.of([{ key: 'Mod-s', preventDefault: true, run: () => (cb.current.onGuardar(r), true) }]),
      EditorView.updateListener.of((u) => {
        if (u.docChanged && !u.transactions.some((t) => t.annotation(externa))) cb.current.onCambio(r)
        if (searchPanelOpen(u.state)) setVersion((n) => n + 1)
        if (u.selectionSet || u.docChanged) {
          const sel = u.state.selection.main
          const l = u.state.doc.lineAt(sel.head)
          cb.current.onCursor?.(l.number, sel.head - l.from + 1, u.state.selection.ranges.reduce((n, x) => n + x.to - x.from, 0))
        }
      })
    ]
    const primera = doc.slice(0, 300).split('\n', 1)[0] ?? ''
    extensiones.push(resaltado.of(lenguajeDe(r, primera).extension ?? []))
    void cargarLenguaje(r, primera).then((l) => {
      if (!l) return
      const efecto = resaltado.reconfigure(l)
      if (actual.current === r && vista.current) vista.current.dispatch({ effects: efecto })
      else {
        const e = estados.current.get(r)
        if (e) estados.current.set(r, e.update({ effects: efecto }).state)
      }
    })
    const estado = EditorState.create({ doc, extensions: extensiones })
    const base = bases.current.has(r) ? bases.current.get(r) : basesGit?.get(r)
    return base === undefined ? estado : estado.update({ effects: fijarBaseGit.of(base) }).state
  }

  // Preferencias nuevas: al editor visible y a los estados guardados de los demás archivos.
  useEffect(() => {
    const efectos = efectosPreferencias(preferencias)
    for (const [r, e] of estados.current) if (r !== actual.current) estados.current.set(r, e.update({ effects: efectos }).state)
    if (actual.current && vista.current) vista.current.dispatch({ effects: efectos })
  }, [preferencias])

  useEffect(() => {
    const v = new EditorView({ parent: contenedor.current! })
    vista.current = v
    return () => {
      if (actual.current) estados.current.set(actual.current, v.state) // el texto sigue disponible para el último guardado
      vista.current = null
      v.destroy()
    }
  }, [])

  useEffect(() => {
    const v = vista.current
    if (!v) return
    if (actual.current) estados.current.set(actual.current, v.state)
    actual.current = ruta
    if (!ruta) return v.setState(EditorState.create({ doc: '', extensions: [EditorState.readOnly.of(true), oneDark, tema] }))
    v.setState(estados.current.get(ruta) ?? crear(ruta, inicial))
    // La barra de estado muestra la posición del archivo que se acaba de mostrar, no la del anterior.
    const sel = v.state.selection.main
    const l = v.state.doc.lineAt(sel.head)
    cb.current.onCursor?.(l.number, sel.head - l.from + 1, v.state.selection.ranges.reduce((n, x) => n + x.to - x.from, 0))
    aplicarSalto()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ruta])

  /** Salto pedido con `irALinea` que espera a que su archivo sea el que se muestra. */
  const salto = useRef<{ ruta: string; linea: number; col?: number; largo?: number } | null>(null)
  function aplicarSalto(): void {
    const v = vista.current
    const s = salto.current
    if (!v || !s || s.ruta !== actual.current) return
    salto.current = null
    const l = v.state.doc.line(Math.min(Math.max(1, s.linea), v.state.doc.lines))
    const desde = s.col ? Math.min(l.to, l.from + s.col - 1) : l.from
    const hasta = s.col ? Math.min(l.to, desde + (s.largo ?? 0)) : l.to
    v.dispatch({ selection: { anchor: desde, head: hasta }, effects: EditorView.scrollIntoView(l.from, { y: 'center' }) })
    // Si el panel acaba de hacerse visible, CodeMirror aún no midió: se repite el desplazamiento en el siguiente cuadro.
    requestAnimationFrame(() => {
      v.dispatch({ effects: EditorView.scrollIntoView(l.from, { y: 'center' }) })
      // No quita el foco a otro campo que se abrió entretanto (la paleta, el buscador del proyecto).
      const a = document.activeElement
      if (!a || a === document.body || !a.matches('input, textarea') || v.dom.contains(a)) v.focus()
    })
  }

  useImperativeHandle(ref, () => ({
    texto: (r) => (r === actual.current && vista.current ? vista.current.state.doc.toString() : estados.current.get(r)?.doc.toString()),
    reemplazar: (r, texto) => {
      const v = vista.current
      if (r === actual.current && v) {
        // con la longitud del documento ya partido en líneas: con la del texto, un «\r\n» contaba dos y el cursor podía caer
        // fuera («Selection points outside of document») y el cambio no se aplicaba
        const sel = Math.min(v.state.selection.main.head, v.state.toText(texto).length)
        v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: texto }, selection: { anchor: sel }, annotations: [externa.of(true)] })
      } else {
        const e = estados.current.get(r)
        if (e) estados.current.set(r, e.update({ changes: { from: 0, to: e.doc.length, insert: texto }, annotations: [externa.of(true)] }).state)
      }
    },
    olvidar: (r) => {
      estados.current.delete(r)
      bases.current.delete(r)
    },
    enfocar: () => vista.current?.focus(),
    irALinea: (r, linea) => {
      salto.current = { ruta: r, linea }
      aplicarSalto()
    },
    irAPosicion: (r, linea, col, largo) => {
      salto.current = { ruta: r, linea, col, largo }
      aplicarSalto()
    },
    fijarBase: (r, base) => {
      bases.current.set(r, base)
      const efecto = fijarBaseGit.of(base)
      if (r === actual.current && vista.current) vista.current.dispatch({ effects: efecto })
      else {
        const e = estados.current.get(r)
        if (e) estados.current.set(r, e.update({ effects: efecto }).state)
      }
    },
    comando: (c) => {
      const v = vista.current
      if (!v || !actual.current) return
      if (c === 'plegarTodo') foldAll(v)
      else if (c === 'desplegarTodo') unfoldAll(v)
      else if (c === 'comentar') toggleComment(v)
      else if (c === 'seleccionarTodo') v.dispatch({ selection: { anchor: 0, head: v.state.doc.length } })
      else if (c === 'buscar' || c === 'reemplazar') return void pedirBuscador(v, c === 'reemplazar')
      v.focus()
    },
    seleccion: () => {
      const v = vista.current
      if (!v || !actual.current) return ''
      const m = v.state.selection.main
      return v.state.sliceDoc(m.from, m.to)
    },
    lineas: () => (vista.current && actual.current ? vista.current.state.doc.lines : 0)
  }))

  return (
    <>
      <div className="ed-codigo" ref={contenedor} style={{ display: ruta ? 'block' : 'none' }} />
      {ruta && buscador && vista.current && (
        <BuscarEnArchivo
          vista={vista.current}
          version={version}
          pedido={buscador.pedido}
          conReemplazo={buscador.reemplazo}
          semilla={buscador.semilla}
          onCerrar={() => setBuscador(null)}
        />
      )}
    </>
  )
})
