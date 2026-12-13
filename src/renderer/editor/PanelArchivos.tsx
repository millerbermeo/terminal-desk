import { createPortal } from 'react-dom'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { EVENTO_IR_A_ARCHIVO, tomarIrAArchivo } from '../irArchivo'
import type { CambioArchivo, EntradaArchivo, MarcaGit } from '@shared/archivos'
import { atajoEditor, atajoDe, formatearCombo } from '@shared/atajos'
import { EstadoVacio } from '../components/EstadoVacio'
import { ModalHistorialArchivo } from '../components/ModalHistorialArchivo'
import { IconoArchivo, IconoArchivoNuevo, IconoBuscar, IconoCarpetaNueva, IconoCerrar, IconoPlegar, IconoRama, IconoReiniciar, IconoReloj } from '../components/Iconos'
import { ArbolArchivos, type CreandoEn } from './ArbolArchivos'
import { EditorCodigo, type ComandoEditor, type ManejoEditor } from './EditorCodigo'
import { guardarPreferencias, leerPreferencias, type PreferenciasEditor } from './extensiones'
import { insigniaDe, lenguajeDe } from './lenguajes'
import { Paleta, type ComandoPaleta } from './Paleta'
import { PanelBuscar, type ManejoBuscar } from './PanelBuscar'
import { PanelGit } from './PanelGit'
import { VistaDiff } from './VistaDiff'
import { EXT_IMAGEN, EXT_MARKDOWN, VistaPrevia } from './VistaPrevia'
import {
  PREFIJO_DIFF,
  PREFIJO_PREVIA,
  abrirPestana,
  apilarCerradas,
  fijarPestana,
  finDeLinea,
  textoDisco,
  textoEditor,
  grupoDe,
  grupoVacio,
  moverPestana,
  pestanasACerrar,
  quitarPestanas,
  rutaDePestana,
  sangriaDe,
  simbolosDe,
  tipoPestana,
  type CerrarVarias,
  type Grupo
} from './vscode'
import { confirmar } from '../confirmar'

interface Abierto {
  ruta: string
  original: string // lo que hay en disco (según lo último que se leyó o guardó), con «\n» como el editor (`textoEditor`)
  eol: 'LF' | 'CRLF' // fin de línea del archivo en disco: se le devuelve al guardar
  mtimeMs: number
  sucio: boolean
  estado: 'ok' | 'guardando' | 'error' | 'conflicto'
  mensaje?: string
  /** El archivo cambió o desapareció en disco mientras había cambios sin guardar. */
  externo?: { tipo: 'cambiado' | 'borrado'; mtimeMs?: number }
  noEditable?: string // motivo por el que no se puede mostrar
}

interface Props {
  proyectoId: string
  nombre: string
  visible: boolean
}

type Vista = 'explorador' | 'buscar' | 'git'

/** Texto de disco tal como lo guarda `Abierto`: con «\n» (como el editor) y el fin de línea del archivo aparte. */
const deDisco = (contenido: string): Pick<Abierto, 'original' | 'eol'> => ({ original: textoEditor(contenido), eol: finDeLinea(contenido) })

const MOTIVOS: Record<string, string> = {
  binario: 'Es un archivo binario: no se puede mostrar como texto.',
  'demasiado-grande': 'Es demasiado grande para el editor (más de 1 MB).',
  'no-utf8': 'No está codificado en UTF-8: abrirlo aquí podría estropearlo.',
  'no-existe': 'El archivo ya no existe.',
  'no-es-archivo': 'No es un archivo.'
}
const limpiar = (m: string): string => m.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
const carpetaDe = (ruta: string): string => ruta.split('/').slice(0, -1).join('/')
const base = (ruta: string): string => ruta.split('/').pop() ?? ruta
const unir = (padre: string, nombre: string): string => (padre ? `${padre}/${nombre}` : nombre)
const clave = (id: string): string => `editor:estado:${id}`
const atajo = (id: string): string | undefined => {
  const c = atajoDe(id)?.combos[0]
  return c ? formatearCombo(c) : undefined
}
const leer = <T,>(k: string, defecto: T): T => {
  try {
    const v = localStorage.getItem(k)
    return v === null ? defecto : (JSON.parse(v) as T)
  } catch {
    return defecto
  }
}
const escribir = (k: string, v: unknown): void => {
  try {
    localStorage.setItem(k, JSON.stringify(v))
  } catch {
    /* sin almacenamiento */
  }
}

type ItemMenu = 'separador' | { etiqueta: string; atajo?: string; peligro?: boolean; accion: () => void }

/** Menú flotante del clic derecho: se mantiene dentro de la ventana, se maneja con flechas, Enter y Esc. */
function MenuArchivos({ menu, items }: { menu: { x: number; y: number }; items: ItemMenu[] }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ x: menu.x, y: menu.y })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const r = el.getBoundingClientRect()
    setPos({ x: Math.max(4, Math.min(menu.x, window.innerWidth - r.width - 4)), y: Math.max(4, Math.min(menu.y, window.innerHeight - r.height - 4)) })
    el.querySelector<HTMLButtonElement>('button')?.focus()
  }, [menu.x, menu.y])
  const mover = (ev: React.KeyboardEvent): void => {
    const botones = [...(ref.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
    const i = botones.indexOf(document.activeElement as HTMLButtonElement)
    if (ev.key === 'ArrowDown') (ev.preventDefault(), botones[(i + 1) % botones.length]?.focus())
    else if (ev.key === 'ArrowUp') (ev.preventDefault(), botones[(i - 1 + botones.length) % botones.length]?.focus())
  }
  // En un portal al <body>: `position: fixed` dentro de un ancestro con transform/filter/contain se coloca respecto a ese ancestro, no a la ventana.
  return createPortal(
    <div ref={ref} className="menu-ia ed-menu" style={{ top: pos.y, left: pos.x }} role="menu" onMouseDown={(e) => e.stopPropagation()} onContextMenu={(e) => e.preventDefault()} onKeyDown={mover}>
      {items.map((it, i) =>
        it === 'separador' ? (
          i > 0 && items[i - 1] !== 'separador' && i < items.length - 1 ? <div key={i} className="ed-menu-sep" role="separator" /> : null
        ) : (
          <button key={it.etiqueta} role="menuitem" className={it.peligro ? 'peligro' : undefined} onClick={it.accion}>
            {it.etiqueta}
            {it.atajo && <small>{it.atajo}</small>}
          </button>
        )
      )}
    </div>,
    document.body
  )
}

/** Texto que se vuelve a pedir cada vez que cambia `tick` (vista previa de Markdown y diff con lo que aún no se guardó). */
function useTextoVivo(obtener: () => Promise<string>, tick: number): string | undefined {
  const [texto, setTexto] = useState<string>()
  const ref = useRef(obtener)
  ref.current = obtener
  useEffect(() => {
    let vigente = true
    void ref.current().then((t) => vigente && setTexto(t))
    return () => {
      vigente = false
    }
  }, [tick])
  return texto
}

function PestanaDiff({ proyectoId, ruta, tick, versionGit, letra, obtener }: { proyectoId: string; ruta: string; tick: number; versionGit: number; letra: number; obtener: () => Promise<string> }) {
  const actual = useTextoVivo(obtener, tick)
  const [baseGit, setBaseGit] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    let vigente = true
    void window.api.archivos.contenidoGit(proyectoId, ruta).then((b) => vigente && setBaseGit(b === null ? null : textoEditor(b)), () => vigente && setBaseGit(null))
    return () => {
      vigente = false
    }
  }, [proyectoId, ruta, versionGit])
  if (actual === undefined || baseGit === undefined) return <div className="ed-previa-nota">Cargando el diff…</div>
  return <VistaDiff ruta={ruta} base={baseGit} actual={actual} letra={letra} />
}

function PestanaPrevia({ proyectoId, ruta, tick, obtener }: { proyectoId: string; ruta: string; tick: number; obtener: () => Promise<string> }) {
  const imagen = EXT_IMAGEN.test(ruta)
  const texto = useTextoVivo(imagen ? () => Promise.resolve('') : obtener, imagen ? 0 : tick)
  return <VistaPrevia proyectoId={proyectoId} ruta={ruta} {...(imagen ? {} : { texto: texto ?? '' })} />
}

/** Editor de archivos de la celda, al estilo de VS Code: barra de actividad, explorador, buscar, git, dos columnas y paleta. */
export function PanelArchivos({ proyectoId, nombre, visible }: Props) {
  const api = window.api.archivos
  const raiz = useRef<HTMLDivElement>(null)
  const editores = useRef(new Map<number, ManejoEditor>())
  const buscarRef = useRef<ManejoBuscar>(null)
  const [hijos, setHijos] = useState<Record<string, EntradaArchivo[]>>({})
  const [expandidas, setExpandidas] = useState<Set<string>>(new Set(['']))
  const [marcas, setMarcas] = useState<Record<string, MarcaGit>>({})
  const [rama, setRama] = useState<string | null>(null)
  const [abiertos, setAbiertos] = useState<Abierto[]>([])
  const [grupos, setGruposEstado] = useState<Grupo[]>([grupoVacio()])
  const [foco, setFocoEstado] = useState(0)
  const [creando, setCreando] = useState<CreandoEn | null>(null)
  const [renombrando, setRenombrando] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; items: ItemMenu[] } | null>(null)
  const [historialDe, setHistorialDe] = useState<string | null>(null) // archivo cuyo historial de versiones está abierto
  const [errorArbol, setErrorArbol] = useState('')
  const [vista, setVista] = useState<Vista | null>(() => leer<Vista | null>('editor:lateral', 'explorador'))
  const [estrecho, setEstrecho] = useState(false)
  const [paleta, setPaleta] = useState<string | null>(null)
  const [rutasPaleta, setRutasPaleta] = useState<string[] | null>(null)
  const [cursor, setCursor] = useState({ l: 1, c: 1, sel: 0 })
  const [prefs, setPrefs] = useState<PreferenciasEditor>(leerPreferencias)
  const [tick, setTick] = useState(0) // cambia (con pausa) al editar: vistas previas y diffs
  const [versionGit, setVersionGit] = useState(0)
  const [auto, setAuto] = useState<boolean>(() => {
    try {
      return localStorage.getItem('editor:autoguardado') !== '0'
    } catch {
      return true
    }
  })

  // Referencias con el último valor: los avisos del disco y los temporizadores llegan fuera del ciclo de render.
  const refAbiertos = useRef<Abierto[]>([])
  const refGrupos = useRef<Grupo[]>(grupos)
  const refFoco = useRef(0)
  const refExpandidas = useRef(expandidas)
  refExpandidas.current = expandidas
  const refAuto = useRef(auto)
  refAuto.current = auto
  const temporizadores = useRef(new Map<string, number>())
  const colas = useRef(new Map<string, Promise<void>>())
  const temporizadorGit = useRef<number | undefined>(undefined)
  const temporizadorTick = useRef<number | undefined>(undefined)
  const cerradas = useRef<string[]>([])
  const recientes = useRef<string[]>([])
  const basesGit = useRef(new Map<string, string | null>())

  const poner = useCallback((f: (a: Abierto[]) => Abierto[]): void => {
    refAbiertos.current = f(refAbiertos.current)
    setAbiertos(refAbiertos.current)
  }, [])
  const parche = useCallback((ruta: string, p: Partial<Abierto>): void => poner((as) => as.map((a) => (a.ruta === ruta ? { ...a, ...p } : a))), [poner])
  const buscar = (ruta: string): Abierto | undefined => refAbiertos.current.find((a) => a.ruta === ruta)
  const fijarFoco = useCallback((g: number): void => {
    refFoco.current = g
    setFocoEstado(g)
  }, [])
  /** Editor del grupo que tiene abierto ese archivo. */
  const editorDe = useCallback((ruta: string): ManejoEditor | undefined => {
    const g = refGrupos.current[grupoDe(refGrupos.current, ruta)]
    return g ? editores.current.get(g.id) : undefined
  }, [])
  const editorFoco = (): ManejoEditor | undefined => {
    const g = refGrupos.current[Math.min(refFoco.current, refGrupos.current.length - 1)]
    return g ? editores.current.get(g.id) : undefined
  }
  const avisarCambio = useCallback((): void => {
    window.clearTimeout(temporizadorTick.current)
    temporizadorTick.current = window.setTimeout(() => setTick((n) => n + 1), 350)
  }, [])

  /**
   * Única forma de cambiar las pestañas: lo que deja de estar en algún grupo se cierra de verdad (se olvida su estado del editor y
   * se anota para Ctrl+Shift+T).
   */
  const aplicarGrupos = useCallback(
    (nuevos: Grupo[]): void => {
      const antes = refGrupos.current
      const quedan = new Set(nuevos.flatMap((g) => g.pestanas))
      const idos: string[] = []
      for (const g of antes)
        for (const k of g.pestanas) {
          if (quedan.has(k)) continue
          idos.push(k)
          if (tipoPestana(k) !== 'archivo') continue
          window.clearTimeout(temporizadores.current.get(k))
          editores.current.get(g.id)?.olvidar(k)
          poner((as) => as.filter((a) => a.ruta !== k))
        }
      if (idos.length) cerradas.current = apilarCerradas(cerradas.current, idos)
      refGrupos.current = nuevos
      setGruposEstado(nuevos)
      if (refFoco.current > nuevos.length - 1) fijarFoco(nuevos.length - 1)
    },
    [poner, fijarFoco]
  )

  // ---- árbol ----
  const cargar = useCallback(
    async (ruta: string): Promise<void> => {
      try {
        const lista = await api.listar(proyectoId, ruta)
        setHijos((h) => ({ ...h, [ruta]: lista }))
        if (ruta === '') setErrorArbol('')
      } catch (e) {
        if (ruta === '') setErrorArbol(limpiar((e as Error).message))
      }
    },
    [api, proyectoId]
  )
  const refrescarGit = useCallback((): void => {
    window.clearTimeout(temporizadorGit.current)
    temporizadorGit.current = window.setTimeout(() => {
      void api.estadoGit(proyectoId).then(setMarcas).catch(() => setMarcas({}))
      void api.rama(proyectoId).then(setRama).catch(() => setRama(null))
      setVersionGit((n) => n + 1)
    }, 600)
  }, [api, proyectoId])
  /** Texto de HEAD de un archivo abierto, para las marcas del margen. */
  const cargarBase = useCallback(
    (ruta: string): void => {
      void api.contenidoGit(proyectoId, ruta).then(
        (b) => {
          basesGit.current.set(ruta, b)
          editorDe(ruta)?.fijarBase(ruta, b)
        },
        () => undefined
      )
    },
    [api, proyectoId, editorDe]
  )
  const refrescarTodo = useCallback((): void => {
    for (const r of refExpandidas.current) void cargar(r)
    refrescarGit()
    for (const a of refAbiertos.current) if (!a.noEditable) cargarBase(a.ruta)
  }, [cargar, refrescarGit, cargarBase])

  const alternar = (ruta: string): void => {
    setExpandidas((s) => {
      const n = new Set(s)
      if (n.delete(ruta)) return n
      n.add(ruta)
      void cargar(ruta)
      return n
    })
  }
  /** Despliega las carpetas de una ruta en el árbol y la marca. */
  const revelar = (ruta: string, mostrar = true): void => {
    const carpetas = ruta.split('/').slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join('/'))
    setExpandidas((s) => new Set([...s, ...carpetas]))
    for (const c of carpetas) void cargar(c)
    if (mostrar) setVista('explorador')
    window.setTimeout(() => raiz.current?.querySelector(`.ed-fila[title="${CSS.escape(ruta)}"]`)?.scrollIntoView({ block: 'nearest' }), 200)
  }

  // ---- guardado ----
  const guardar = useCallback(
    (ruta: string): Promise<void> => {
      const previa = colas.current.get(ruta) ?? Promise.resolve()
      const siguiente = previa.then(async () => {
        const a = refAbiertos.current.find((x) => x.ruta === ruta)
        if (!a || a.noEditable || a.externo?.tipo === 'cambiado') return // con un conflicto sin resolver no se escribe
        const texto = editorDe(ruta)?.texto(ruta)
        if (texto === undefined || (texto === a.original && !a.sucio)) return
        parche(ruta, { estado: 'guardando' })
        try {
          const r = await api.guardar(proyectoId, ruta, textoDisco(texto, a.eol), a.externo?.tipo === 'borrado' ? undefined : a.mtimeMs)
          if (r.ok) {
            const ahora = editorDe(ruta)?.texto(ruta)
            parche(ruta, { original: texto, mtimeMs: r.mtimeMs, sucio: ahora !== texto, estado: 'ok', externo: undefined })
            if (ahora !== texto && refAuto.current) programar(ruta) // se siguió escribiendo mientras se guardaba
            refrescarGit()
          } else if (r.motivo === 'conflicto') {
            parche(ruta, { estado: 'conflicto', externo: { tipo: 'cambiado', ...(r.mtimeMs !== undefined ? { mtimeMs: r.mtimeMs } : {}) } })
          } else {
            parche(ruta, { estado: 'error', mensaje: r.mensaje ?? (r.motivo === 'demasiado-grande' ? 'Demasiado grande para guardar (más de 5 MB)' : 'No se pudo guardar') })
          }
        } catch (e) {
          parche(ruta, { estado: 'error', mensaje: limpiar((e as Error).message) })
        }
      })
      colas.current.set(ruta, siguiente.catch(() => undefined))
      return siguiente
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [api, proyectoId, parche, refrescarGit, editorDe]
  )
  const programar = useCallback(
    (ruta: string): void => {
      window.clearTimeout(temporizadores.current.get(ruta))
      temporizadores.current.set(ruta, window.setTimeout(() => void guardar(ruta), 1000))
    },
    [guardar]
  )
  const guardarYa = useCallback(
    (ruta: string): Promise<void> => {
      window.clearTimeout(temporizadores.current.get(ruta))
      return guardar(ruta)
    },
    [guardar]
  )
  const guardarPendientes = useCallback((): Promise<void> => {
    return Promise.all(refAbiertos.current.filter((a) => a.sucio).map((a) => guardarYa(a.ruta))).then(() => undefined)
  }, [guardarYa])

  const alEditar = useCallback(
    (ruta: string): void => {
      const a = buscar(ruta)
      if (a && !a.sucio) parche(ruta, { sucio: true, estado: 'ok', mensaje: '' })
      // Editar fija la pestaña de vista previa (deja de ir en cursiva).
      if (refGrupos.current.some((g) => g.previa === ruta)) aplicarGrupos(fijarPestana(refGrupos.current, ruta))
      if (refAuto.current) programar(ruta)
      avisarCambio()
    },
    [parche, programar, avisarCambio, aplicarGrupos]
  )

  // ---- abrir y cerrar ----
  const abrir = useCallback(
    async (ruta: string, o: { grupo?: number; fijar?: boolean; activar?: boolean } = {}): Promise<void> => {
      const imagen = EXT_IMAGEN.test(ruta)
      const k = imagen ? `${PREFIJO_PREVIA}${ruta}` : ruta
      if (!imagen && !buscar(ruta)) {
        try {
          const r = await api.leer(proyectoId, ruta)
          poner((as) =>
            as.some((a) => a.ruta === ruta)
              ? as
              : [...as, r.ok ? { ruta, ...deDisco(r.contenido), mtimeMs: r.mtimeMs, sucio: false, estado: 'ok' } : { ruta, original: '', eol: 'LF', mtimeMs: 0, sucio: false, estado: 'ok', noEditable: MOTIVOS[r.motivo] ?? 'No se puede abrir.' }]
          )
          if (r.ok) cargarBase(ruta)
        } catch (e) {
          setErrorArbol(limpiar((e as Error).message))
          return
        }
      }
      const g = Math.min(o.grupo ?? refFoco.current, refGrupos.current.length)
      const r = abrirPestana(refGrupos.current, g, k, !o.fijar)
      aplicarGrupos(r.grupos)
      if (o.activar !== false) fijarFoco(r.grupo)
      recientes.current = [ruta, ...recientes.current.filter((x) => x !== ruta)].slice(0, 30)
    },
    [api, proyectoId, poner, aplicarGrupos, fijarFoco, cargarBase]
  )
  const abrirEspecial = (prefijo: string, ruta: string, o: { grupo?: number; fijar?: boolean } = {}): void => {
    const g = Math.min(o.grupo ?? refFoco.current, refGrupos.current.length)
    const r = abrirPestana(refGrupos.current, g, `${prefijo}${ruta}`, !o.fijar)
    aplicarGrupos(r.grupos)
    fijarFoco(r.grupo)
  }
  /** Columna «de al lado» de la que tiene el foco (la crea si hace falta). */
  const otraColumna = (): number => (refGrupos.current.length > 1 ? 1 - Math.min(refFoco.current, 1) : 1)
  const abrirDiff = (ruta: string, fijar = false): void => abrirEspecial(PREFIJO_DIFF, ruta, { fijar })
  const abrirPreviaAlLado = (ruta: string): void => abrirEspecial(PREFIJO_PREVIA, ruta, { grupo: otraColumna(), fijar: true })

  /** Cierra pestañas; las de archivos con cambios se guardan antes (o se pide confirmación si no se puede). */
  const cerrarPestanas = useCallback(
    async (claves: string[]): Promise<void> => {
      const sucias = claves.filter((k) => tipoPestana(k) === 'archivo' && buscar(k)?.sucio)
      if (refAuto.current) for (const k of sucias) await guardarYa(k)
      const siguen = sucias.filter((k) => buscar(k)?.sucio)
      if (siguen.length && !(await confirmar({ titulo: 'Cambios sin guardar', tono: 'aviso', etiqueta: 'Descartar cambios', cancelar: 'Seguir editando', texto: `${siguen.map((k) => `«${base(k)}»`).join(', ')} ${siguen.length === 1 ? 'tiene' : 'tienen'} cambios sin guardar.\n\nSi lo cierras ahora se perderán.` }))) return
      aplicarGrupos(quitarPestanas(refGrupos.current, new Set(claves)))
    },
    [guardarYa, aplicarGrupos]
  )
  const cerrar = useCallback((ruta: string): Promise<void> => cerrarPestanas([ruta]), [cerrarPestanas])
  const cerrarVarias = (g: Grupo, k: string, como: CerrarVarias): void =>
    void cerrarPestanas(pestanasACerrar(g, k, como, (x) => tipoPestana(x) === 'archivo' && Boolean(buscar(x)?.sucio)))
  const reabrirCerrada = (): void => {
    const k = cerradas.current.pop()
    if (!k) return
    const t = tipoPestana(k)
    if (t === 'archivo') void abrir(k, { fijar: true })
    else abrirEspecial(t === 'diff' ? PREFIJO_DIFF : PREFIJO_PREVIA, rutaDePestana(k), { fijar: true })
  }
  /** Pasa una pestaña a la otra columna (un archivo solo vive en una: se guarda antes para no perder lo escrito). */
  const moverAColumna = async (k: string, destino: number): Promise<void> => {
    const origen = grupoDe(refGrupos.current, k)
    if (origen < 0 || origen === destino) return
    if (refGrupos.current.length === 1 && refGrupos.current[0]!.pestanas.length === 1) return // nada que dividir
    if (tipoPestana(k) === 'archivo') {
      if (buscar(k)?.sucio) await guardarYa(k)
      if (buscar(k)?.sucio) return
      editores.current.get(refGrupos.current[origen]!.id)?.olvidar(k)
    }
    const nuevos = moverPestana(refGrupos.current, k, destino)
    refGrupos.current = nuevos
    setGruposEstado(nuevos)
    fijarFoco(grupoDe(nuevos, k))
  }

  // «Ir a la línea» desde el historial local o una ruta de la terminal: lo recoge el panel visible de este proyecto.
  const [avisoIr, setAvisoIr] = useState(0)
  useEffect(() => {
    const alPedir = (): void => setAvisoIr((n) => n + 1)
    window.addEventListener(EVENTO_IR_A_ARCHIVO, alPedir)
    return () => window.removeEventListener(EVENTO_IR_A_ARCHIVO, alPedir)
  }, [])
  useEffect(() => {
    if (!visible) return
    const d = tomarIrAArchivo(proyectoId)
    if (!d) return
    void abrir(d.ruta, { fijar: true }).then(() => editorDe(d.ruta)?.irALinea(d.ruta, d.linea))
  }, [visible, avisoIr, proyectoId, abrir, editorDe])

  // ---- cambios en disco (el agente u otro programa) ----
  const alCambioDisco = useCallback(
    async (c: CambioArchivo): Promise<void> => {
      if (c.proyectoId !== proyectoId) return
      if (refExpandidas.current.has(c.carpeta)) void cargar(c.carpeta)
      refrescarGit()
      // todos los archivos de la ráfaga (un `git checkout` o la IA cambian varios a la vez)
      for (const nombre of c.nombres ?? []) {
        const ruta = unir(c.carpeta, nombre)
        if (refGrupos.current.some((g) => g.pestanas.some((k) => k !== ruta && rutaDePestana(k) === ruta))) avisarCambio() // vista previa o diff de ese archivo
        const a = buscar(ruta)
        if (!a || a.noEditable) continue
        const r = await api.leer(proyectoId, ruta).catch(() => undefined)
        if (!r) continue
        if (!r.ok) {
          if (r.motivo !== 'no-existe') continue
          if (a.sucio) parche(ruta, { externo: { tipo: 'borrado' } })
          else void cerrar(ruta)
          continue
        }
        const ed = editorDe(ruta)
        const disco = deDisco(r.contenido)
        if (r.mtimeMs === a.mtimeMs || disco.original === ed?.texto(ruta)) {
          if (r.mtimeMs !== a.mtimeMs) parche(ruta, { mtimeMs: r.mtimeMs, ...disco })
          continue // es nuestro propio guardado (o el contenido ya coincide)
        }
        if (!a.sucio) {
          ed?.reemplazar(ruta, disco.original) // sin cambios propios: se actualiza solo (p. ej. lo que acaba de escribir el agente)
          parche(ruta, { ...disco, mtimeMs: r.mtimeMs, estado: 'ok', externo: undefined })
          avisarCambio()
        } else parche(ruta, { externo: { tipo: 'cambiado', mtimeMs: r.mtimeMs }, estado: 'conflicto' })
      }
    },
    [api, proyectoId, cargar, refrescarGit, parche, cerrar, editorDe, avisarCambio]
  )
  useEffect(() => api.onCambio((c) => void alCambioDisco(c)), [api, alCambioDisco])

  /** Recarga del disco los archivos abiertos sin cambios propios (tras reemplazar en el proyecto). */
  const recargar = async (rutas: string[]): Promise<void> => {
    for (const ruta of rutas) {
      const a = buscar(ruta)
      if (!a || a.noEditable || a.sucio) continue
      const r = await api.leer(proyectoId, ruta).catch(() => undefined)
      if (!r?.ok) continue
      const disco = deDisco(r.contenido)
      editorDe(ruta)?.reemplazar(ruta, disco.original)
      parche(ruta, { ...disco, mtimeMs: r.mtimeMs, estado: 'ok', externo: undefined })
    }
    avisarCambio()
    refrescarGit()
  }

  const resolver = async (ruta: string, como: 'recargar' | 'conservar' | 'cerrar'): Promise<void> => {
    const a = buscar(ruta)
    if (!a) return
    if (como === 'cerrar') {
      parche(ruta, { sucio: false })
      return void cerrar(ruta)
    }
    if (como === 'conservar') {
      parche(ruta, { mtimeMs: a.externo?.mtimeMs ?? a.mtimeMs, externo: a.externo?.tipo === 'borrado' ? { tipo: 'borrado' } : undefined, estado: 'ok' })
      return void guardarYa(ruta)
    }
    const r = await api.leer(proyectoId, ruta)
    if (r.ok) {
      const disco = deDisco(r.contenido)
      editorDe(ruta)?.reemplazar(ruta, disco.original)
      parche(ruta, { ...disco, mtimeMs: r.mtimeMs, sucio: false, estado: 'ok', externo: undefined })
    }
  }

  // ---- vigilancia: carpetas desplegadas y carpetas de los archivos abiertos ----
  const carpetasVigiladas = useMemo(
    () => [...new Set([...expandidas, ...grupos.flatMap((g) => g.pestanas.map((k) => carpetaDe(rutaDePestana(k))))])],
    [expandidas, grupos]
  )
  useEffect(() => {
    void api.vigilar(proyectoId, carpetasVigiladas).catch(() => undefined)
  }, [api, proyectoId, carpetasVigiladas])
  useEffect(() => () => void api.vigilar(proyectoId, []).catch(() => undefined), [api, proyectoId])

  // ---- arranque: recuerda lo desplegado y lo abierto en este proyecto ----
  const restaurado = useRef(false)
  useEffect(() => {
    restaurado.current = false
    const guardado = leer<{ abiertos?: string[]; activa?: string | null; grupos?: { pestanas: string[]; activa: string | null }[]; expandidas?: string[] }>(clave(proyectoId), {})
    const desplegar = new Set(['', ...(guardado.expandidas ?? [])])
    setExpandidas(desplegar)
    for (const r of desplegar) void cargar(r)
    refrescarGit()
    // Formato anterior (una sola lista de pestañas) → primer grupo.
    const previos = guardado.grupos ?? [{ pestanas: guardado.abiertos ?? [], activa: guardado.activa ?? null }]
    void (async () => {
      for (let g = 0; g < Math.min(previos.length, 2); g++) {
        for (const k of previos[g]!.pestanas) {
          const t = tipoPestana(k)
          if (t === 'archivo') await abrir(k, { grupo: g, fijar: true, activar: false })
          else if (t === 'previa' && !EXT_IMAGEN.test(rutaDePestana(k))) abrirEspecial(PREFIJO_PREVIA, rutaDePestana(k), { grupo: g, fijar: true })
          else if (t === 'previa') await abrir(rutaDePestana(k), { grupo: g, fijar: true, activar: false })
        }
        const act = previos[g]!.activa
        const gs = refGrupos.current
        if (act && gs[g]?.pestanas.includes(act)) aplicarGrupos(gs.map((x, i) => (i === g ? { ...x, activa: act } : x)))
      }
      fijarFoco(0)
      cerradas.current = []
      restaurado.current = true
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [proyectoId])
  useEffect(() => {
    if (!restaurado.current) return
    escribir(clave(proyectoId), {
      grupos: grupos.map((g) => ({ pestanas: g.pestanas.filter((k) => tipoPestana(k) !== 'diff'), activa: g.activa && tipoPestana(g.activa) !== 'diff' ? g.activa : null })),
      expandidas: [...expandidas].filter(Boolean)
    })
  }, [proyectoId, grupos, expandidas])
  useEffect(() => {
    if (!estrecho) escribir('editor:lateral', vista)
  }, [vista, estrecho])

  // Panel estrecho: la barra lateral pasa a ser un cajón que tapa el editor (se cierra al abrir un archivo).
  useEffect(() => {
    const el = raiz.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => {
      const n = (e?.contentRect.width ?? 1000) < 560
      setEstrecho((v) => {
        if (n && !v) setVista(null)
        if (!n && v) setVista(leer<Vista | null>('editor:lateral', 'explorador'))
        return n
      })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const cerrarCajon = (): void => {
    if (estrecho) setVista(null)
  }

  // Guardar al cambiar de archivo, al perder el foco, al ocultar la pestaña y al cerrar.
  const focoReal = Math.min(foco, grupos.length - 1)
  const grupoActivo = grupos[focoReal]!
  const claveActiva = grupoActivo.activa
  const activa = claveActiva && tipoPestana(claveActiva) === 'archivo' ? claveActiva : null
  const anteriores = useRef<string[]>([])
  useEffect(() => {
    const ahora = grupos.map((g) => g.activa ?? '')
    for (const k of anteriores.current) if (k && !ahora.includes(k) && buscar(k)?.sucio) void guardarYa(k)
    anteriores.current = ahora
  }, [grupos, guardarYa])
  useEffect(() => {
    if (!visible) void guardarPendientes()
  }, [visible, guardarPendientes])
  useEffect(() => {
    const alto = (): void => void guardarPendientes()
    window.addEventListener('blur', alto)
    window.addEventListener('beforeunload', alto)
    return () => {
      window.removeEventListener('blur', alto)
      window.removeEventListener('beforeunload', alto)
      void guardarPendientes() // la celda se cierra: lo último que se escribió no se pierde
      for (const t of temporizadores.current.values()) window.clearTimeout(t)
    }
  }, [guardarPendientes])

  const cambiarAuto = (v: boolean): void => {
    setAuto(v)
    refAuto.current = v
    try {
      localStorage.setItem('editor:autoguardado', v ? '1' : '0')
    } catch {
      /* sin almacenamiento */
    }
    if (v) for (const a of refAbiertos.current) if (a.sucio) programar(a.ruta)
  }
  const cambiarPrefs = (f: (p: PreferenciasEditor) => PreferenciasEditor): void =>
    setPrefs((p) => {
      const n = f(p)
      guardarPreferencias(n)
      return n
    })

  // ---- crear, renombrar, mover, borrar ----
  const iniciarNuevo = (padre: string, tipo: 'archivo' | 'carpeta'): void => {
    setMenu(null)
    setRenombrando(null)
    if (padre && !expandidas.has(padre)) alternar(padre)
    setCreando({ padre, tipo })
    setVista('explorador')
  }
  /** Renombra o mueve; las pestañas abiertas de lo movido se reabren con su ruta nueva en la misma columna. */
  const moverRuta = async (viejo: string, nuevo: string): Promise<void> => {
    if (nuevo === viejo) return
    const dentro = (r: string): boolean => r === viejo || r.startsWith(`${viejo}/`)
    for (const a of refAbiertos.current.filter((x) => x.sucio && dentro(x.ruta))) await guardarYa(a.ruta)
    await api.renombrar(proyectoId, viejo, nuevo)
    const afectadas = refGrupos.current.flatMap((g, gi) => g.pestanas.filter((k) => dentro(rutaDePestana(k))).map((k) => ({ k, gi, activa: g.activa === k })))
    aplicarGrupos(quitarPestanas(refGrupos.current, new Set(afectadas.map((x) => x.k))))
    cerradas.current = cerradas.current.filter((k) => !dentro(rutaDePestana(k)))
    await Promise.all([cargar(carpetaDe(viejo)), cargar(carpetaDe(nuevo))])
    for (const x of afectadas) {
      const ruta = nuevo + rutaDePestana(x.k).slice(viejo.length)
      const t = tipoPestana(x.k)
      if (t === 'archivo' || EXT_IMAGEN.test(ruta)) await abrir(ruta, { grupo: x.gi, fijar: true, activar: x.activa })
      else abrirEspecial(t === 'diff' ? PREFIJO_DIFF : PREFIJO_PREVIA, ruta, { grupo: x.gi, fijar: true })
    }
  }
  const confirmarNombre = async (texto: string): Promise<void> => {
    const accion = creando
    const viejo = renombrando
    setCreando(null)
    setRenombrando(null)
    if (!texto || /[\\]|(^|\/)\.\.(\/|$)/.test(texto)) return setErrorArbol('Nombre no válido')
    try {
      if (accion) {
        const ruta = unir(accion.padre, texto)
        await api.crear(proyectoId, ruta, accion.tipo)
        await cargar(accion.padre)
        if (accion.padre) setExpandidas((x) => new Set(x).add(accion.padre)) // se ve lo recién creado
        if (accion.tipo === 'carpeta') setExpandidas((s) => new Set(s).add(ruta))
        else await abrir(ruta, { fijar: true })
      } else if (viejo) await moverRuta(viejo, unir(carpetaDe(viejo), texto))
      setErrorArbol('')
      refrescarGit()
    } catch (e) {
      setErrorArbol(limpiar((e as Error).message))
    }
  }
  const moverA = async (desde: string, carpeta: string): Promise<void> => {
    try {
      await moverRuta(desde, unir(carpeta, base(desde)))
      if (carpeta) setExpandidas((s) => new Set(s).add(carpeta))
      setErrorArbol('')
      refrescarGit()
    } catch (e) {
      setErrorArbol(limpiar((e as Error).message))
    }
  }
  const borrar = async (e: EntradaArchivo): Promise<void> => {
    setMenu(null)
    if (!(await confirmar({ titulo: `Mover «${e.nombre}» a la papelera`, etiqueta: 'Mover a la papelera', texto: e.tipo === 'carpeta' ? 'Se moverá la carpeta con todo su contenido.\n\nPodrás recuperarla desde la papelera del sistema.' : 'Podrás recuperarlo desde la papelera del sistema.' }))) return
    try {
      await api.borrar(proyectoId, e.ruta)
      const dentro = (r: string): boolean => r === e.ruta || r.startsWith(`${e.ruta}/`)
      for (const a of refAbiertos.current.filter((x) => dentro(x.ruta))) parche(a.ruta, { sucio: false })
      aplicarGrupos(quitarPestanas(refGrupos.current, new Set(refGrupos.current.flatMap((g) => g.pestanas.filter((k) => dentro(rutaDePestana(k)))))))
      await cargar(carpetaDe(e.ruta))
      refrescarGit()
    } catch (err) {
      setErrorArbol(limpiar((err as Error).message))
    }
  }

  useEffect(() => {
    if (!menu) return
    const cerrarMenu = (): void => setMenu(null)
    const tecla = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') cerrarMenu()
    }
    window.addEventListener('mousedown', cerrarMenu)
    window.addEventListener('keydown', tecla)
    return () => {
      window.removeEventListener('mousedown', cerrarMenu)
      window.removeEventListener('keydown', tecla)
    }
  }, [menu])

  const copiar = (texto: string): void => {
    setMenu(null)
    void navigator.clipboard?.writeText(texto).catch(() => undefined)
  }
  const copiarAbsoluta = (ruta: string): void => void api.rutaAbsoluta(proyectoId, ruta).then(copiar, () => setMenu(null))
  const duplicar = async (e: EntradaArchivo): Promise<void> => {
    setMenu(null)
    try {
      const nueva = await api.duplicar(proyectoId, e.ruta)
      await cargar(carpetaDe(e.ruta))
      setErrorArbol('')
      refrescarGit()
      if (e.tipo === 'archivo') await abrir(nueva, { fijar: true })
    } catch (err) {
      setErrorArbol(limpiar((err as Error).message))
    }
  }
  const plegarTodo = (): void => setExpandidas(new Set(['']))
  const verHistorial = async (ruta: string): Promise<void> => {
    if (buscar(ruta)?.sucio) await guardarYa(ruta) // que lo último que se escribió también esté en el historial
    setHistorialDe(ruta)
  }
  const abrirVscode = (): void =>
    void api.abrirVscode(proyectoId).then((r) => {
      if (!r.ok) window.alert(r.mensaje ?? 'No se pudo abrir VS Code')
    })

  /** Opciones del clic derecho en el árbol (como VS Code): sobre un elemento, o sobre el espacio vacío. */
  const itemsArbol = (e: EntradaArchivo | null): ItemMenu[] => {
    const padre = e ? (e.tipo === 'carpeta' ? e.ruta : carpetaDe(e.ruta)) : ''
    const cerrando = (f: () => void) => (): void => (setMenu(null), f())
    const items: ItemMenu[] = []
    if (e?.tipo === 'archivo') {
      items.push({ etiqueta: 'Abrir', accion: cerrando(() => (void abrir(e.ruta, { fijar: true }), cerrarCajon())) })
      items.push({ etiqueta: 'Abrir a un lado', atajo: atajo('ed-dividir'), accion: cerrando(() => (void abrir(e.ruta, { grupo: otraColumna(), fijar: true }), cerrarCajon())) })
      if (EXT_MARKDOWN.test(e.ruta)) items.push({ etiqueta: 'Abrir vista previa', accion: cerrando(() => abrirEspecial(PREFIJO_PREVIA, e.ruta, { fijar: true })) })
      if (marcas[e.ruta]) items.push({ etiqueta: 'Comparar con HEAD', accion: cerrando(() => abrirDiff(e.ruta, true)) })
      items.push({ etiqueta: 'Ver historial de versiones', accion: cerrando(() => void verHistorial(e.ruta)) })
      items.push('separador')
    } else if (e?.tipo === 'carpeta') {
      items.push({ etiqueta: expandidas.has(e.ruta) ? 'Contraer' : 'Expandir', accion: cerrando(() => alternar(e.ruta)) })
      items.push('separador')
    }
    items.push({ etiqueta: 'Nuevo archivo', accion: () => iniciarNuevo(padre, 'archivo') })
    items.push({ etiqueta: 'Nueva carpeta', accion: () => iniciarNuevo(padre, 'carpeta') })
    if (e) {
      items.push('separador')
      items.push({ etiqueta: 'Renombrar', atajo: 'F2', accion: cerrando(() => (setCreando(null), setRenombrando(e.ruta))) })
      items.push({ etiqueta: 'Duplicar', accion: () => void duplicar(e) })
      items.push('separador')
      items.push({ etiqueta: 'Copiar nombre', accion: () => copiar(e.nombre) })
      items.push({ etiqueta: 'Copiar ruta relativa', accion: () => copiar(e.ruta) })
      items.push({ etiqueta: 'Copiar ruta absoluta', accion: () => copiarAbsoluta(e.ruta) })
      items.push('separador')
    } else items.push('separador')
    items.push({ etiqueta: 'Mostrar en el explorador de archivos', accion: cerrando(() => void api.mostrar(proyectoId, e?.ruta ?? '').catch(() => undefined)) })
    if (!e) {
      items.push({ etiqueta: 'Actualizar', accion: cerrando(refrescarTodo) })
      items.push({ etiqueta: 'Plegar todo', accion: cerrando(plegarTodo) })
    }
    if (e) {
      items.push('separador')
      items.push({ etiqueta: 'Mover a la papelera', atajo: 'Supr', peligro: true, accion: () => void borrar(e) })
    }
    return items
  }

  /** Menú de una pestaña: cerrar esta, otras, a la derecha, guardadas o todas; copiar ruta; columna; vista previa. */
  const itemsPestana = (g: Grupo, gi: number, k: string): ItemMenu[] => {
    const ruta = rutaDePestana(k)
    const cerrando = (f: () => void) => (): void => (setMenu(null), f())
    const items: ItemMenu[] = [
      { etiqueta: 'Cerrar', atajo: atajo('ed-cerrar'), accion: cerrando(() => void cerrarPestanas([k])) },
      { etiqueta: 'Cerrar las otras', accion: cerrando(() => cerrarVarias(g, k, 'otras')) },
      { etiqueta: 'Cerrar las de la derecha', accion: cerrando(() => cerrarVarias(g, k, 'derecha')) },
      { etiqueta: 'Cerrar las guardadas', accion: cerrando(() => cerrarVarias(g, k, 'guardadas')) },
      { etiqueta: 'Cerrar todas', accion: cerrando(() => cerrarVarias(g, k, 'todas')) },
      'separador',
      { etiqueta: 'Copiar ruta relativa', accion: () => copiar(ruta) },
      { etiqueta: 'Copiar ruta absoluta', accion: () => copiarAbsoluta(ruta) },
      { etiqueta: 'Mostrar en el explorador', accion: cerrando(() => revelar(ruta)) },
      'separador'
    ]
    if (g.previa === k) items.push({ etiqueta: 'Mantener abierta', accion: cerrando(() => aplicarGrupos(fijarPestana(refGrupos.current, k))) })
    if (grupos.length > 1 || g.pestanas.length > 1) items.push({ etiqueta: gi === 0 ? 'Mover a la columna derecha' : 'Mover a la columna izquierda', atajo: atajo('ed-dividir'), accion: cerrando(() => void moverAColumna(k, gi === 0 ? 1 : 0)) })
    if (tipoPestana(k) === 'archivo') {
      if (EXT_MARKDOWN.test(ruta)) items.push({ etiqueta: 'Abrir vista previa al lado', atajo: atajo('ed-previa'), accion: cerrando(() => abrirPreviaAlLado(ruta)) })
      items.push({ etiqueta: 'Comparar con HEAD', accion: cerrando(() => abrirDiff(ruta, true)) })
      items.push({ etiqueta: 'Ver historial de versiones', accion: cerrando(() => void verHistorial(ruta)) })
    } else if (tipoPestana(k) === 'diff' || !EXT_IMAGEN.test(ruta)) items.push({ etiqueta: 'Abrir el archivo', accion: cerrando(() => void abrir(ruta, { fijar: true })) })
    return items
  }

  // F2 renombra y Supr borra el archivo activo cuando el foco está en el árbol (no al escribir en el editor).
  const teclaArbol = (ev: React.KeyboardEvent): void => {
    if (!activa || (ev.target as HTMLElement).closest('input, textarea')) return
    const e = Object.values(hijos).flat().find((x) => x.ruta === activa)
    if (!e) return
    if (ev.key === 'F2') (ev.preventDefault(), setCreando(null), setRenombrando(e.ruta))
    else if (ev.key === 'Delete') (ev.preventDefault(), void borrar(e))
  }

  const conCambios = useMemo(() => {
    const s = new Set<string>()
    for (const r of Object.keys(marcas)) for (let i = r.indexOf('/'); i !== -1; i = r.indexOf('/', i + 1)) s.add(r.slice(0, i))
    return s
  }, [marcas])
  const conConflictos = useMemo(() => {
    const s = new Set<string>()
    for (const [r, m] of Object.entries(marcas)) if (m === 'C') for (let i = r.indexOf('/'); i !== -1; i = r.indexOf('/', i + 1)) s.add(r.slice(0, i))
    return s
  }, [marcas])

  const actual = abiertos.find((a) => a.ruta === activa)
  const estado = !actual || actual.noEditable ? '' : actual.estado === 'guardando' ? 'Guardando…' : actual.estado === 'error' ? `Error: ${actual.mensaje}` : actual.estado === 'conflicto' ? 'Conflicto con el disco' : actual.sucio ? (auto ? 'Sin guardar…' : 'Sin guardar') : 'Guardado'
  const formato = useMemo(() => (actual && !actual.noEditable ? { sangria: sangriaDe(actual.original), eol: actual.eol } : null), [actual?.ruta, actual?.original, actual?.eol]) // eslint-disable-line react-hooks/exhaustive-deps
  const cambiosGit = Object.keys(marcas).length

  /** Texto actual de un archivo: el del editor si está abierto, si no el del disco. */
  const textoDe = useCallback(
    async (ruta: string): Promise<string> => {
      const t = editorDe(ruta)?.texto(ruta)
      if (t !== undefined) return t
      const r = await api.leer(proyectoId, ruta).catch(() => undefined)
      return r?.ok ? r.contenido : ''
    },
    [api, proyectoId, editorDe]
  )

  // ---- paleta y atajos ----
  const abrirPaleta = (inicial: string): void => {
    setPaleta(inicial)
    setRutasPaleta(null)
    void api.listarTodos(proyectoId).then(setRutasPaleta, () => setRutasPaleta([]))
  }
  const mostrarVista = (v: Vista): void => {
    setVista(v)
    if (v === 'buscar') buscarRef.current?.enfocar(editorFoco()?.seleccion())
  }
  const comandoEditor = (c: ComandoEditor): void => editorFoco()?.comando(c)
  const dividir = (): void => {
    if (claveActiva) void moverAColumna(claveActiva, focoReal === 0 ? 1 : 0)
  }
  const comandos: ComandoPaleta[] = [
    { id: 'guardar', etiqueta: 'Archivo: Guardar', atajo: 'Ctrl+S', accion: () => activa && void guardarYa(activa) },
    { id: 'guardar-todo', etiqueta: 'Archivo: Guardar todo', accion: () => void guardarPendientes() },
    { id: 'nuevo', etiqueta: 'Archivo: Nuevo archivo', accion: () => iniciarNuevo(activa ? carpetaDe(activa) : '', 'archivo') },
    { id: 'nueva-carpeta', etiqueta: 'Archivo: Nueva carpeta', accion: () => iniciarNuevo(activa ? carpetaDe(activa) : '', 'carpeta') },
    { id: 'cerrar', etiqueta: 'Ver: Cerrar la pestaña', atajo: atajo('ed-cerrar'), accion: () => claveActiva && void cerrarPestanas([claveActiva]) },
    { id: 'cerrar-todas', etiqueta: 'Ver: Cerrar todas las pestañas', accion: () => void cerrarPestanas(refGrupos.current.flatMap((g) => g.pestanas)) },
    { id: 'reabrir', etiqueta: 'Ver: Reabrir la pestaña cerrada', atajo: atajo('ed-reabrir'), accion: reabrirCerrada },
    { id: 'revelar', etiqueta: 'Archivo: Mostrar en el explorador', accion: () => claveActiva && revelar(rutaDePestana(claveActiva)) },
    { id: 'copiar-ruta', etiqueta: 'Archivo: Copiar ruta relativa', accion: () => claveActiva && copiar(rutaDePestana(claveActiva)) },
    { id: 'copiar-abs', etiqueta: 'Archivo: Copiar ruta absoluta', accion: () => claveActiva && copiarAbsoluta(rutaDePestana(claveActiva)) },
    { id: 'historial', etiqueta: 'Archivo: Ver historial de versiones', accion: () => activa && void verHistorial(activa) },
    { id: 'vscode', etiqueta: 'Archivo: Abrir el proyecto en VS Code', accion: abrirVscode },
    { id: 'sistema', etiqueta: 'Archivo: Mostrar en el explorador del sistema', accion: () => void api.mostrar(proyectoId, activa ?? '').catch(() => undefined) },
    { id: 'explorador', etiqueta: 'Ver: Explorador', atajo: atajo('ed-explorador'), accion: () => mostrarVista('explorador') },
    { id: 'buscar-proyecto', etiqueta: 'Ver: Buscar en el proyecto', atajo: atajo('ed-buscar-proyecto'), accion: () => mostrarVista('buscar') },
    { id: 'git', etiqueta: 'Ver: Control de código (git)', atajo: atajo('ed-git'), accion: () => mostrarVista('git') },
    { id: 'lateral', etiqueta: 'Ver: Mostrar u ocultar la barra lateral', atajo: atajo('ed-lateral'), accion: () => setVista((v) => (v ? null : 'explorador')) },
    { id: 'minimapa', etiqueta: `Ver: ${prefs.minimapa ? 'Ocultar' : 'Mostrar'} el minimapa`, accion: () => cambiarPrefs((p) => ({ ...p, minimapa: !p.minimapa })) },
    { id: 'ajuste', etiqueta: `Ver: ${prefs.ajuste ? 'Quitar' : 'Activar'} el ajuste de línea`, atajo: atajo('ed-ajuste'), accion: () => cambiarPrefs((p) => ({ ...p, ajuste: !p.ajuste })) },
    { id: 'letra-mas', etiqueta: 'Ver: Aumentar el tamaño de letra del editor', accion: () => cambiarPrefs((p) => ({ ...p, letra: Math.min(24, p.letra + 1) })) },
    { id: 'letra-menos', etiqueta: 'Ver: Reducir el tamaño de letra del editor', accion: () => cambiarPrefs((p) => ({ ...p, letra: Math.max(10, p.letra - 1) })) },
    { id: 'letra-cero', etiqueta: 'Ver: Restablecer el tamaño de letra del editor', accion: () => cambiarPrefs((p) => ({ ...p, letra: 13 })) },
    { id: 'dividir', etiqueta: 'Ver: Dividir el editor (pasar la pestaña a la otra columna)', atajo: atajo('ed-dividir'), accion: dividir },
    { id: 'unir', etiqueta: 'Ver: Unir las columnas', accion: () => void (async () => {
      const segunda = refGrupos.current[1]
      if (!segunda) return
      for (const k of [...segunda.pestanas]) await moverAColumna(k, 0)
    })() },
    { id: 'previa', etiqueta: 'Markdown: Abrir vista previa al lado', atajo: atajo('ed-previa'), accion: () => activa && EXT_MARKDOWN.test(activa) && abrirPreviaAlLado(activa) },
    { id: 'diff', etiqueta: 'Git: Comparar el archivo con HEAD', accion: () => activa && abrirDiff(activa, true) },
    { id: 'buscar', etiqueta: 'Editor: Buscar en el archivo', atajo: 'Ctrl+F', accion: () => comandoEditor('buscar') },
    { id: 'reemplazar', etiqueta: 'Editor: Reemplazar en el archivo', atajo: 'Ctrl+H', accion: () => comandoEditor('reemplazar') },
    { id: 'plegar', etiqueta: 'Editor: Plegar todo', accion: () => comandoEditor('plegarTodo') },
    { id: 'desplegar', etiqueta: 'Editor: Desplegar todo', accion: () => comandoEditor('desplegarTodo') },
    { id: 'comentar', etiqueta: 'Editor: Comentar o descomentar líneas', atajo: 'Ctrl+/', accion: () => comandoEditor('comentar') },
    { id: 'todo', etiqueta: 'Editor: Seleccionar todo', atajo: 'Ctrl+A', accion: () => comandoEditor('seleccionarTodo') },
    { id: 'ir-archivo', etiqueta: 'Ir a un archivo…', atajo: atajo('ed-abrir'), accion: () => abrirPaleta('') },
    { id: 'ir-simbolo', etiqueta: 'Ir a un símbolo del archivo…', atajo: atajo('ed-simbolos'), accion: () => abrirPaleta('@') },
    { id: 'ir-linea', etiqueta: 'Ir a una línea…', atajo: atajo('ed-linea'), accion: () => abrirPaleta(':') },
    { id: 'auto', etiqueta: `Archivo: ${auto ? 'Desactivar' : 'Activar'} el guardado automático`, accion: () => cambiarAuto(!auto) }
  ]

  const ejecutarAtajo = (id: string): void => {
    switch (id) {
      case 'ed-abrir':
        return abrirPaleta('')
      case 'ed-comandos':
        return abrirPaleta('>')
      case 'ed-simbolos':
        return abrirPaleta('@')
      case 'ed-linea':
        return abrirPaleta(':')
      case 'ed-lateral':
        return setVista((v) => (v ? null : 'explorador'))
      case 'ed-explorador':
        return mostrarVista('explorador')
      case 'ed-buscar-proyecto':
      case 'ed-reemplazar-proyecto':
        return mostrarVista('buscar')
      case 'ed-git':
        return mostrarVista('git')
      case 'ed-cerrar':
        return void (claveActiva && cerrarPestanas([claveActiva]))
      case 'ed-reabrir':
        return reabrirCerrada()
      case 'ed-dividir':
        return dividir()
      case 'ed-ajuste':
        return cambiarPrefs((p) => ({ ...p, ajuste: !p.ajuste }))
      case 'ed-previa':
        return void (activa && EXT_MARKDOWN.test(activa) && abrirPreviaAlLado(activa))
    }
  }

  // ---- pintado ----
  const iconoBarra = (v: Vista, titulo: string, icono: React.ReactNode, insignia?: number) => (
    <button
      className={`ed-act-boton${vista === v ? ' activo' : ''}`}
      title={titulo}
      aria-label={titulo}
      aria-pressed={vista === v}
      onClick={() => (vista === v ? setVista(null) : mostrarVista(v))}
    >
      {icono}
      {insignia ? <span className="ed-act-insignia">{insignia > 99 ? '99+' : insignia}</span> : null}
    </button>
  )

  const etiquetaPestana = (k: string): string => {
    const ruta = rutaDePestana(k)
    const t = tipoPestana(k)
    return t === 'diff' ? `${base(ruta)} (HEAD ↔ actual)` : t === 'previa' && !EXT_IMAGEN.test(ruta) ? `Vista previa ${base(ruta)}` : base(ruta)
  }

  const pintarGrupo = (g: Grupo, gi: number) => {
    const k = g.activa
    const t = k ? tipoPestana(k) : null
    const ruta = k ? rutaDePestana(k) : ''
    const ab = t === 'archivo' ? abiertos.find((a) => a.ruta === k) : undefined
    const segmentos = ruta ? ruta.split('/') : []
    return (
      <section
        key={g.id}
        className={`ed-grupo${gi === focoReal ? ' foco' : ''}`}
        onMouseDown={() => {
          if (gi !== refFoco.current) fijarFoco(gi)
          if (vista && estrecho) setVista(null)
        }}
      >
        <div
          className="ed-pestanas"
          role="tablist"
          onDoubleClick={(e) => e.target === e.currentTarget && iniciarNuevo('', 'archivo')}
          // Sin barra de desplazamiento visible: la rueda mueve las pestañas en horizontal (como VS Code).
          onWheel={(e) => {
            if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY
          }}
        >
          {g.pestanas.map((p) => {
            const pr = rutaDePestana(p)
            const tp = tipoPestana(p)
            const a = tp === 'archivo' ? abiertos.find((x) => x.ruta === p) : undefined
            const ins = tp === 'diff' ? { txt: '⇆', color: '#67e8f9' } : tp === 'previa' && !EXT_IMAGEN.test(pr) ? { txt: '👁', color: '#67e8f9' } : insigniaDe(base(pr))
            return (
              <div
                key={p}
                role="tab"
                aria-selected={p === g.activa}
                className={`ed-pestana${p === g.activa ? ' activa' : ''}${g.previa === p ? ' previa' : ''}${marcas[pr] === 'C' ? ' conflicto' : ''}`}
                title={`${pr}${marcas[pr] === 'C' ? ' — tiene conflictos' : ''}${g.previa === p ? ' (vista previa: doble clic para mantenerla abierta)' : ''}`}
                onClick={() => (aplicarGrupos(refGrupos.current.map((x, i) => (i === gi ? { ...x, activa: p } : x))), fijarFoco(gi))}
                onDoubleClick={() => aplicarGrupos(fijarPestana(refGrupos.current, p))}
                onAuxClick={(e) => {
                  if (e.button === 1) void cerrarPestanas([p])
                }}
                onContextMenu={(e) => (e.preventDefault(), e.stopPropagation(), setMenu({ x: e.clientX, y: e.clientY, items: itemsPestana(g, gi, p) }))}
              >
                <span className="ed-ins ed-pestana-ico" style={{ color: ins.color }}>{ins.txt}</span>
                <span className="ed-pestana-nombre" style={marcas[pr] && tp === 'archivo' && marcas[pr] !== 'C' ? { color: marcas[pr] === 'U' || marcas[pr] === 'A' ? '#34d399' : '#fbbf24' } : undefined}>
                  {etiquetaPestana(p)}
                </span>
                {a?.externo || a?.estado === 'conflicto' ? <span className="ed-sucio aviso" title="Cambió en disco">⚠</span> : a?.sucio ? <span className="ed-sucio" title="Sin guardar">●</span> : null}
                <button className="icono" aria-label={`Cerrar ${etiquetaPestana(p)}`} onClick={(e) => (e.stopPropagation(), void cerrarPestanas([p]))}><IconoCerrar /></button>
              </div>
            )
          })}
          <span className="ag-espacio" />
          <span className="ed-pestanas-acciones">
            {t === 'archivo' && EXT_MARKDOWN.test(ruta) && (
              <button className="icono" title={`Abrir vista previa al lado (${atajo('ed-previa')})`} aria-label="Vista previa al lado" onClick={() => abrirPreviaAlLado(ruta)}>👁</button>
            )}
            {t === 'archivo' && marcas[ruta] && (
              <button className="icono" title="Comparar con HEAD" aria-label="Comparar con HEAD" onClick={() => abrirDiff(ruta, true)}>⇆</button>
            )}
            {t === 'diff' && (
              <button className="icono" title="Abrir el archivo" aria-label="Abrir el archivo" onClick={() => void abrir(ruta, { fijar: true })}>↗</button>
            )}
            {k && (grupos.length > 1 || g.pestanas.length > 1) && (
              <button className="icono" title={`${gi === 0 ? 'Pasar a la columna derecha' : 'Pasar a la columna izquierda'} (${atajo('ed-dividir')})`} aria-label="Dividir el editor" onClick={() => void moverAColumna(k, gi === 0 ? 1 : 0)}>◫</button>
            )}
            {t === 'archivo' && (
              <button className="icono ed-historial" title="Ver las versiones guardadas de este archivo (a mano, de la IA, de otros programas), compararlas y restaurar" aria-label="Historial" onClick={() => void verHistorial(ruta)}>
                <IconoReloj />
              </button>
            )}
          </span>
        </div>

        {k && (
          <nav className="ed-migas" aria-label="Ruta del archivo">
            {segmentos.map((s, i) => {
              const ultimo = i === segmentos.length - 1
              const ins = ultimo ? insigniaDe(s) : null
              return (
                <span key={i} className="ed-miga">
                  {i > 0 && <span className="ed-miga-sep">›</span>}
                  <button
                    title={ultimo ? 'Ir a un símbolo del archivo' : 'Mostrar en el explorador'}
                    onClick={() => (ultimo ? (t === 'archivo' ? abrirPaleta('@') : undefined) : revelar(segmentos.slice(0, i + 1).join('/') + '/'))}
                  >
                    {ins && <span className="ed-ins" style={{ color: ins.color }}>{ins.txt}</span>}
                    {s}
                  </button>
                </span>
              )
            })}
          </nav>
        )}

        {ab?.externo && (
          <div className="ed-aviso" role="alert">
            {ab.externo.tipo === 'cambiado' ? 'Este archivo cambió en disco (¿el agente u otro programa?) y tienes cambios sin guardar.' : 'Este archivo se eliminó del disco y tienes cambios sin guardar.'}
            {ab.externo.tipo === 'cambiado' && <button onClick={() => void resolver(ab.ruta, 'recargar')}>Cargar el del disco</button>}
            <button onClick={() => void resolver(ab.ruta, 'conservar')}>{ab.externo.tipo === 'cambiado' ? 'Conservar los míos' : 'Guardar de nuevo'}</button>
            {ab.externo.tipo === 'borrado' && <button onClick={() => void resolver(ab.ruta, 'cerrar')}>Descartar</button>}
          </div>
        )}

        <div className="ed-cuerpo">
          {!k && gi === 0 && (
            <EstadoVacio
              icono={<IconoArchivo />}
              titulo={`Editor de ${nombre}`}
              texto={`Elige un archivo del explorador o pulsa ${atajo('ed-abrir')} para buscarlo. ${atajo('ed-comandos')} abre los comandos. Los cambios se guardan solos.`}
            />
          )}
          {ab?.noEditable && <EstadoVacio icono={<IconoArchivo />} titulo={base(ab.ruta)} texto={ab.noEditable} />}
          {t === 'diff' && <PestanaDiff proyectoId={proyectoId} ruta={ruta} tick={tick} versionGit={versionGit} letra={prefs.letra} obtener={() => textoDe(ruta)} />}
          {t === 'previa' && <PestanaPrevia proyectoId={proyectoId} ruta={ruta} tick={tick} obtener={() => textoDe(ruta)} />}
          <EditorCodigo
            ref={(m) => {
              if (m) editores.current.set(g.id, m)
              else editores.current.delete(g.id)
            }}
            ruta={ab && !ab.noEditable ? ab.ruta : null}
            inicial={ab?.original ?? ''}
            onCambio={alEditar}
            onGuardar={(r) => void guardarYa(r)}
            onCursor={(l, c, sel) => setCursor({ l, c, sel })}
            onFoco={() => refFoco.current !== gi && fijarFoco(gi)}
            preferencias={prefs}
            basesGit={basesGit.current}
          />
        </div>
      </section>
    )
  }

  return (
    <div
      ref={raiz}
      tabIndex={-1}
      className={`ed${estrecho ? ' estrecho' : ''}`}
      onKeyDownCapture={(e) => {
        if (e.nativeEvent.isComposing) return
        const id = atajoEditor(e.nativeEvent)
        if (!id) return
        e.preventDefault()
        e.stopPropagation()
        ejecutarAtajo(id)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && vista && estrecho) setVista(null)
      }}
    >
      <nav className="ed-actividad" aria-label="Barra de actividad">
        {iconoBarra('explorador', `Explorador (${atajo('ed-explorador')})`, <IconoArchivo />)}
        {iconoBarra('buscar', `Buscar en el proyecto (${atajo('ed-buscar-proyecto')})`, <IconoBuscar />)}
        {iconoBarra('git', `Control de código (${atajo('ed-git')})`, <IconoRama />, cambiosGit)}
        <span className="ag-espacio" />
        <button className="ed-act-boton" title={`Paleta de comandos (${atajo('ed-comandos')})`} aria-label="Paleta de comandos" onClick={() => abrirPaleta('>')}>⌘</button>
      </nav>

      <aside className={`ed-arbol${vista ? ' abierto' : ' oculto'}`} onMouseDown={(e) => e.stopPropagation()}>
        {vista === 'explorador' && (
          <>
            <div className="ed-arbol-cab">
              <strong title={nombre}>{nombre}</strong>
              <span className="ag-espacio" />
              <button title="Abrir este proyecto en una ventana de VS Code" onClick={abrirVscode}>VS Code</button>
              <button className="icono" title="Nuevo archivo" aria-label="Nuevo archivo" onClick={() => iniciarNuevo('', 'archivo')}><IconoArchivoNuevo /></button>
              <button className="icono" title="Nueva carpeta" aria-label="Nueva carpeta" onClick={() => iniciarNuevo('', 'carpeta')}><IconoCarpetaNueva /></button>
              <button className="icono" title="Actualizar" aria-label="Actualizar" onClick={refrescarTodo}><IconoReiniciar /></button>
              <button className="icono" title="Plegar todo" aria-label="Plegar todo" onClick={plegarTodo}><IconoPlegar /></button>
            </div>
            <button className="ed-ir-archivo" onClick={() => abrirPaleta('')} title="Buscar un archivo por nombre">
              <IconoBuscar /> Ir a un archivo… <kbd>{atajo('ed-abrir')}</kbd>
            </button>
            <div className="ed-arbol-cuerpo" tabIndex={-1} onKeyDown={teclaArbol} onContextMenu={(ev) => (ev.preventDefault(), setMenu({ x: ev.clientX, y: ev.clientY, items: itemsArbol(null) }))}>
              <ArbolArchivos
                hijos={hijos}
                expandidas={expandidas}
                marcas={marcas}
                conCambios={conCambios}
                conConflictos={conConflictos}
                activa={claveActiva ? rutaDePestana(claveActiva) : null}
                creando={creando}
                renombrando={renombrando}
                error={errorArbol}
                onAlternar={alternar}
                onAbrir={(r, fijar) => {
                  void abrir(r, { fijar })
                  cerrarCajon()
                }}
                onMover={(desde, carpeta) => void moverA(desde, carpeta)}
                onMenu={(x, y, entrada) => setMenu({ x, y, items: itemsArbol(entrada) })}
                onNombre={(t) => void confirmarNombre(t)}
                onCancelarNombre={() => {
                  setCreando(null)
                  setRenombrando(null)
                }}
              />
            </div>
          </>
        )}
        <div className="ed-lateral-vista" hidden={vista !== 'buscar'}>
          <div className="ed-arbol-cab"><strong>Buscar</strong></div>
          <PanelBuscar
            ref={buscarRef}
            proyectoId={proyectoId}
            antesDeReemplazar={guardarPendientes}
            trasReemplazar={(rutas) => void recargar(rutas)}
            onAbrir={(ruta, linea, col, largo, fijar) => {
              void abrir(ruta, { fijar }).then(() => editorDe(ruta)?.irAPosicion(ruta, linea, col, largo))
              cerrarCajon()
            }}
          />
        </div>
        {vista === 'git' && (
          <>
            <div className="ed-arbol-cab"><strong>Control de código{rama ? ` · ${rama}` : ''}</strong></div>
            <PanelGit
              proyectoId={proyectoId}
              version={versionGit}
              onDiff={(r) => (abrirDiff(r), cerrarCajon())}
              onAbrir={(r) => (void abrir(r, { fijar: true }), cerrarCajon())}
              onCambio={refrescarTodo}
            />
          </>
        )}
      </aside>

      <section className="ed-principal">
        <div className={`ed-grupos${grupos.length > 1 ? ' dividido' : ''}`}>{grupos.map(pintarGrupo)}</div>

        <footer className="ed-estado">
          {rama && (
            <button className="ed-estado-item" title="Rama actual · ver los cambios" onClick={() => mostrarVista('git')}>
              <IconoRama /> {rama}
            </button>
          )}
          {cambiosGit > 0 && (
            <button className="ed-estado-item" title="Archivos con cambios" onClick={() => mostrarVista('git')}>
              ● {cambiosGit}
            </button>
          )}
          <span className={`ed-estado-texto ${actual?.estado ?? ''}`}>{estado}</span>
          <span className="ag-espacio" />
          {actual && !actual.noEditable && formato && (
            <>
              <button className="ed-estado-item ed-pos" title={`Ir a la línea (${atajo('ed-linea')})`} onClick={() => abrirPaleta(':')}>
                Ln {cursor.l}, Col {cursor.c}
                {cursor.sel > 0 ? ` (${cursor.sel} seleccionado${cursor.sel === 1 ? '' : 's'})` : ''}
              </button>
              <span className="ed-estado-item largo" title="Sangría detectada">{formato.sangria.tipo === 'espacios' ? `Espacios: ${formato.sangria.ancho}` : 'Tabulaciones'}</span>
              <span className="ed-estado-item largo">UTF-8</span>
              <span className="ed-estado-item largo" title="Fin de línea">{formato.eol}</span>
              <span className="ed-estado-item largo">{lenguajeDe(actual.ruta).nombre}</span>
            </>
          )}
          <label className="ag-check" title="Guarda un segundo después de dejar de escribir (un servidor con recarga en caliente se reiniciará con cada guardado)">
            <input type="checkbox" checked={auto} onChange={(e) => cambiarAuto(e.target.checked)} /> Autoguardado
          </label>
          {actual && !actual.noEditable && !auto && actual.sucio && <button onClick={() => void guardarYa(actual.ruta)}>Guardar</button>}
        </footer>
      </section>

      {paleta !== null && (
        <Paleta
          inicial={paleta}
          rutas={rutasPaleta}
          recientes={recientes.current.filter((r) => r !== activa)}
          comandos={comandos}
          simbolos={() => (activa ? simbolosDe(activa, editorDe(activa)?.texto(activa) ?? '') : [])}
          lineas={activa ? (editorFoco()?.lineas() ?? 0) : 0}
          onArchivo={(r) => void abrir(r, { fijar: true })}
          onLinea={(l, c) => activa && editorDe(activa)?.irAPosicion(activa, l, c, 0)}
          onCerrar={() => {
            // El foco vuelve ya (no tras un instante): si no, el siguiente atajo cae en el <body> y no llega al editor.
            if (activa) editorFoco()?.enfocar()
            else raiz.current?.focus()
            setPaleta(null)
          }}
        />
      )}

      {historialDe && <ModalHistorialArchivo proyectoId={proyectoId} ruta={historialDe} onCerrar={() => setHistorialDe(null)} onCambio={() => void refrescarTodo()} />}

      {menu && <MenuArchivos menu={menu} items={menu.items} />}
    </div>
  )
}
