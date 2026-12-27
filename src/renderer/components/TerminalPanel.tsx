import { memo, useEffect, useRef, useState, type DragEvent, type MouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { Terminal, type ILink } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebglAddon } from '@xterm/addon-webgl'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { SearchAddon } from '@xterm/addon-search'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import '@xterm/xterm/css/xterm.css'
import { FUENTE_MONO } from '../diseno/fuentes'
import { IconoAlerta, IconoBuscar, IconoChispa, IconoCopiar, IconoPegar, IconoSeleccionar, IconoLimpiar } from './Iconos'
import { fijarSugerencias, SugerenciasTerminal, sugerenciasActivadas } from '../terminal/sugerencias'
import { fijarWebglDesactivado, VigilanteAtlas, webglDesactivado } from '../terminal/reparacion'
import { ComandosTerminal, duracion, type ComandoTerminado } from '../terminal/comandos'
import { buscarRutas, candidatosRuta, comprobadorArchivos, elegirRuta, rutaEnProyecto } from '../terminal/rutas'
import { avisosPegado, citarRuta, limpiarPegado } from '../terminal/pegado'
import { alCambiarFuente, cambiarTamanoFuente, tamanoFuente } from '../terminal/fuente'
import { mensajeExplicar, pedirExplicacion } from '../terminal/explicar'
import { TEMA_TERMINAL } from '../terminal/tema'
import { pedirIrAArchivo } from '../irArchivo'
import { BuscadorTerminal } from './BuscadorTerminal'
import { ModalConfirmar } from './ModalConfirmar'
import { sinGpu } from '../gpu'
import { alCambiarAhorro, enAhorro, scrollbackTerminal } from '../ahorro'

interface Props {
  id: string
  cwd?: string
  proveedorId?: string
  proyectoId?: string
  ptyExistente?: string // si viene de otra ventana: se adjunta a ese pty en vez de crear uno
  onPty?: (id: string, ptyId: string) => void
  visible: boolean
  activa: boolean
  onActivar: (id: string) => void
}

/**
 * Chromium reparte unos 16 contextos WebGL por proceso; con muchas celdas (y más ventanas) los más viejos se pierden y dejan la terminal
 * en blanco. Solo las primeras 8 usan WebGL; el resto usa el renderer normal de xterm, que no tiene ese límite.
 * Además solo la terminal que se ve tiene contexto: al ocultarse lo suelta y al mostrarse crea uno (y un atlas de glifos) limpio.
 */
const MAX_WEBGL = 8
/** Líneas de historial de cada terminal (en modo ahorro, menos: `ahorro.ts`). */
const SCROLLBACK = 10_000
let contextosWebgl = 0
/** Un comando que tarda al menos esto avisa con una notificación al terminar si no se está mirando su terminal. */
const MS_AVISO_LARGO = 30_000
/** ¿Existe este archivo del proyecto? Para no enlazar rutas que no abren nada (compartido por todas las terminales de la ventana). */
const existeArchivo = comprobadorArchivos((proyectoId, carpeta) => window.api.archivos.listar(proyectoId, carpeta))

/** ptys que pasan a otra ventana: al desmontar el panel no se matan. */
export const transferidas = new Set<string>()

export const TerminalPanel = memo(function TerminalPanel({ id, cwd, proveedorId, proyectoId, ptyExistente, onPty, visible, activa, onActivar }: Props) {
  const contenedor = useRef<HTMLDivElement>(null)
  const term = useRef<Terminal | null>(null)
  const fit = useRef<FitAddon | null>(null)
  const remedirRef = useRef<() => void>(() => undefined)
  const webglRef = useRef<{ activar: () => void; soltar: () => void }>({ activar: () => undefined, soltar: () => undefined })
  const visibleRef = useRef(visible)
  visibleRef.current = visible
  const alPty = useRef(onPty)
  alPty.current = onPty
  const [menu, setMenu] = useState<{ x: number; y: number; haySeleccion: boolean } | null>(null)
  const [buscando, setBuscando] = useState(false)
  const [fallo, setFallo] = useState<ComandoTerminado | null>(null)
  const [pegado, setPegado] = useState<{ texto: string; avisos: string[] } | null>(null)
  const [soltando, setSoltando] = useState(false)
  const buscador = useRef<SearchAddon | null>(null)
  const comandos = useRef<ComandosTerminal | null>(null)
  const pegarRef = useRef<(texto: string) => void>(() => undefined)
  const activaRef = useRef(activa)
  activaRef.current = activa
  // Rutas: relativas a la carpeta actual del shell (OSC 7) o, sin integración, a la de la terminal.
  const datosRef = useRef({ cwd, proyectoId })
  datosRef.current = { cwd, proyectoId }

  // Menú contextual (clic derecho). Si el programa de la terminal usa el ratón (vim, tmux, htop…)
  // el clic derecho es suyo; con Mayús+clic derecho se abre igualmente el menú.
  const alMenuContextual = (e: MouseEvent): void => {
    const t = term.current
    if (!t) return
    if (t.modes.mouseTrackingMode !== 'none' && !e.shiftKey) return
    e.preventDefault()
    onActivar(id)
    setMenu({ x: e.clientX, y: e.clientY, haySeleccion: t.hasSelection() })
  }

  useEffect(() => {
    if (!menu) return
    const cerrar = (): void => setMenu(null)
    const tecla = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') cerrar()
    }
    window.addEventListener('mousedown', cerrar)
    window.addEventListener('keydown', tecla, true) // en captura: xterm no deja que la tecla suba hasta window
    window.addEventListener('blur', cerrar)
    window.addEventListener('resize', cerrar)
    return () => {
      window.removeEventListener('mousedown', cerrar)
      window.removeEventListener('keydown', tecla, true)
      window.removeEventListener('blur', cerrar)
      window.removeEventListener('resize', cerrar)
    }
  }, [menu])

  /** Copia al portapapeles sin romper si no hay permiso. */
  const copiar = (texto: string): void => void navigator.clipboard.writeText(texto).catch(() => undefined)
  const textoCompleto = (t: Terminal): string => {
    const buf = t.buffer.active
    const lineas: string[] = []
    for (let y = 0; y < buf.length; y++) {
      const l = buf.getLine(y)
      if (!l) continue
      const txt = l.translateToString(true)
      if (l.isWrapped && lineas.length) lineas[lineas.length - 1] += txt
      else lineas.push(txt)
    }
    return lineas.join('\n').replace(/\s+$/, '') + '\n'
  }
  const guardarSalida = (t: Terminal): void => {
    const url = URL.createObjectURL(new Blob([textoCompleto(t)], { type: 'text/plain;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `terminal-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.log`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  }

  const accion = (f: (t: Terminal) => void): void => {
    const t = term.current
    setMenu(null)
    if (t) {
      f(t)
      t.focus()
    }
  }

  useEffect(() => {
    const el = contenedor.current!
    const t = new Terminal({
      fontFamily: FUENTE_MONO,
      fontSize: tamanoFuente(),
      cursorBlink: !enAhorro(), // en ahorro no parpadea: sin WebGL el parpadeo pide un fotograma por refresco del monitor
      scrollOnUserInput: true, // al teclear siempre se vuelve al final (el cursor y el prompt)
      scrollback: scrollbackTerminal(SCROLLBACK, enAhorro()),
      allowProposedApi: true,
      overviewRuler: { width: 8 }, // marcas de los comandos y de la búsqueda junto a la barra de desplazamiento
      allowTransparency: true, // deja ver la marca de agua de `.terminal`
      theme: TEMA_TERMINAL
    })
    const f = new FitAddon()
    t.loadAddon(f)
    t.loadAddon(new WebLinksAddon((_e, uri) => window.open(uri)))
    // Anchos de emojis y símbolos según Unicode 11: sin esto, una línea con emojis desalinea lo que viene detrás.
    t.loadAddon(new Unicode11Addon())
    t.unicode.activeVersion = '11'
    const busqueda = new SearchAddon({ highlightLimit: 2000 })
    t.loadAddon(busqueda)
    buscador.current = busqueda
    t.open(el)

    // Integración con el shell: marcas de comando, duración y «Explicar con IA» si falla.
    const cmds = new ComandosTerminal(
      t,
      (c) => {
        if (c.codigo !== 0 && c.codigo !== 130 && c.comando) setFallo(c) // 130 = cortado con Ctrl+C: no es un error que explicar
        if (c.ms >= MS_AVISO_LARGO && (document.hidden || !document.hasFocus() || !visibleRef.current)) {
          void window.api.notificaciones.mostrar({
            titulo: c.codigo === 0 ? '✓ Terminó un comando' : `✗ Falló un comando (código ${c.codigo})`,
            cuerpo: `${c.comando.split('\n')[0]!.slice(0, 120)} · ${duracion(c.ms)}`,
            clave: `terminal:${id}`
          })
        }
      },
      () => setFallo(null)
    )
    comandos.current = cmds

    // Rutas de archivo clicables (errores de compilación, tests, trazas): abren el editor de Odesk en esa línea. Solo si el archivo
    // existe (una ruta con espacios se prueba entera primero: `candidatosRuta`), resuelta en la carpeta del comando que la escribió.
    const enlacesRutas = t.registerLinkProvider({
      provideLinks: (y, devolver) => {
        const { proyectoId: pid, cwd: raiz } = datosRef.current
        const linea = t.buffer.active.getLine(y - 1)
        if (!pid || !raiz || !linea) return devolver(undefined)
        const texto = linea.translateToString(true)
        const encontradas = buscarRutas(texto)
        if (!encontradas.length) return devolver(undefined)
        const base = cmds.cwdEnLinea(y - 1) ?? raiz
        const relativa = (ruta: string): string | null => rutaEnProyecto(ruta, base, raiz)
        void Promise.all(encontradas.map((r) => elegirRuta(candidatosRuta(texto, r), async (ruta) => !!relativa(ruta) && existeArchivo(pid, relativa(ruta)!)))).then((elegidas) => {
          const enlaces: ILink[] = []
          for (const r of elegidas) {
            const rel = r && relativa(r.ruta)
            if (!r || !rel || enlaces.some((e) => r.inicio < e.range.end.x && r.fin > e.range.start.x - 1)) continue
            enlaces.push({
              range: { start: { x: r.inicio + 1, y }, end: { x: r.fin, y } },
              text: texto.slice(r.inicio, r.fin),
              decorations: { pointerCursor: true, underline: true },
              activate: (e: globalThis.MouseEvent) => {
                if (e.button !== 0) return
                pedirIrAArchivo({ proyectoId: pid, ruta: rel, linea: r.linea ?? 1 })
              }
            })
          }
          devolver(enlaces.length ? enlaces : undefined)
        })
      }
    })

    let gl: WebglAddon | null = null
    const soltarWebgl = (): void => {
      if (!gl) return
      const g = gl
      gl = null
      contextosWebgl--
      try {
        g.dispose() // xterm vuelve solo al renderer normal (DOM)
      } catch {
        /* ya liberado */
      }
    }
    const activarWebgl = (): void => {
      // Sin GPU el WebGL de xterm se emula en la CPU y va más lento que el renderer DOM: se usa el DOM.
      if (gl || !vivo || webglDesactivado() || sinGpu() || contextosWebgl >= MAX_WEBGL) return
      const nuevo = new WebglAddon()
      contextosWebgl++
      try {
        nuevo.onContextLoss(() => {
          if (gl !== nuevo) return
          soltarWebgl()
          window.api.registro.enviar({ level: 'info', kind: 'webgl-context-lost', message: 'Se perdió el contexto WebGL de una terminal (usa el renderer normal)', context: { activos: contextosWebgl } })
        })
        t.loadAddon(nuevo)
        gl = nuevo
      } catch {
        // sin WebGL: xterm usa el renderer DOM
        contextosWebgl--
        try {
          nuevo.dispose()
        } catch {
          /* no llegó a cargarse */
        }
      }
    }
    webglRef.current = { activar: activarWebgl, soltar: soltarWebgl }
    let vivo = true
    if (visibleRef.current) activarWebgl()

    let ptyActual: string | null = null
    const sugerencias = new SugerenciasTerminal(t, () => ptyActual)

        // Ctrl+Shift+C / Ctrl+Shift+V; Ctrl+C copia solo si hay selección.
    // Pulsar y soltar Mayús solo (sin otra tecla en medio: las mayúsculas al escribir no cuentan) acepta la sugerencia entera.
    let mayusSola = false
    t.attachCustomKeyEventHandler((e) => {
      if (e.key === 'Shift') {
        if (e.type === 'keydown') mayusSola = !e.repeat && !e.ctrlKey && !e.altKey && !e.metaKey
        else if (e.type === 'keyup' && mayusSola) {
          mayusSola = false
          sugerencias.aceptar(false)
        }
        return true
      }
      if (e.type === 'keydown') mayusSola = false
      if (e.type === 'keydown' && !e.shiftKey && !e.altKey && !e.metaKey) {
        // Tab, → o End aceptan todo; Ctrl+→ una palabra; Ctrl+E (fin de línea en readline) también acepta todo. Sin sugerencia visible la tecla sigue su camino
        // (Tab vuelve a ser el autocompletado normal del shell).
        const aceptada = (e.key === 'Tab' && !e.ctrlKey && sugerencias.aceptar(false)) || (e.key === 'ArrowRight' && sugerencias.aceptar(e.ctrlKey)) || (e.key === 'End' && !e.ctrlKey && sugerencias.aceptar(false)) || (e.ctrlKey && e.key.toLowerCase() === 'e' && sugerencias.aceptar(false))
        if (aceptada) {
          e.preventDefault() // sin esto, Tab movería el foco fuera de la terminal
          return false
        }
      }
      if (e.type !== 'keydown' || !e.ctrlKey || e.altKey || e.metaKey) return true
      const k = e.key.toLowerCase()
      if (k === 'c' && (e.shiftKey || t.hasSelection())) {
        if (t.hasSelection()) void navigator.clipboard.writeText(t.getSelection())
        return false
      }
      if (k === 'v' && e.shiftKey) {
        e.preventDefault() // evita doble pegado nativo
        void navigator.clipboard.readText().then((txt) => pegarRef.current(txt))
        return false
      }
      // Buscar en la salida (Ctrl+F es de readline: avanzar un carácter).
      if (k === 'f' && e.shiftKey) {
        e.preventDefault()
        setBuscando(true)
        return false
      }
      // Tamaño de letra: Ctrl+= / Ctrl++ / Ctrl+- / Ctrl+0 (para todas las terminales).
      if (!e.shiftKey && (e.key === '=' || e.key === '+' || e.key === '-' || e.key === '0')) {
        e.preventDefault()
        cambiarTamanoFuente(e.key === '0' ? 0 : e.key === '-' ? -1 : 1)
        return false
      }
      if (e.shiftKey && e.key === '+') {
        e.preventDefault()
        cambiarTamanoFuente(1)
        return false
      }
      // Ctrl+↑ / Ctrl+↓: comando anterior / siguiente (solo con integración y fuera de programas a pantalla completa).
      if (!e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && cmds.integrado && t.buffer.active.type === 'normal') {
        e.preventDefault()
        cmds.ir(e.key === 'ArrowUp' ? -1 : 1)
        return false
      }
      return true
    })

    // Pegar pasa siempre por aquí (atajo, menú, ratón): si lo pegado puede ejecutar algo sin querer, se pide confirmación.
    pegarRef.current = (texto: string): void => {
      if (!texto) return
      const avisos = avisosPegado(texto, t.modes.bracketedPasteMode)
      const limpio = limpiarPegado(texto)
      if (avisos.length) setPegado({ texto: limpio, avisos })
      else t.paste(limpio)
    }
    const alPegarNativo = (e: ClipboardEvent): void => {
      const texto = e.clipboardData?.getData('text/plain') ?? ''
      e.preventDefault()
      e.stopImmediatePropagation()
      pegarRef.current(texto)
    }
    el.addEventListener('paste', alPegarNativo, true)

    term.current = t
    fit.current = f

    let ptyId: string | null = null
    const bajas: Array<() => void> = [() => el.removeEventListener('paste', alPegarNativo, true), () => enlacesRutas.dispose()]
    const alFuente = (): void => {
      t.options.fontSize = tamanoFuente()
      remedirRef.current()
    }
    bajas.push(alCambiarFuente(alFuente))
    // Modo ahorro activado o apagado con la terminal abierta: al bajar el historial xterm suelta las líneas más viejas
    bajas.push(
      alCambiarAhorro(() => {
        t.options.cursorBlink = !enAhorro()
        t.options.scrollback = scrollbackTerminal(SCROLLBACK, enAhorro())
      })
    )

    // Redimensionar un panel dispara muchos eventos: se ajusta como mucho cada INTERVALO ms
    // (con ajuste final garantizado) para no saturar ni el render de xterm ni el SIGWINCH del shell.
    const INTERVALO = 50
    let ultimo = 0
    let temporizador = 0
    const ajustarYa = (): void => {
      ultimo = performance.now()
      if (!el.offsetWidth || !el.offsetHeight) return
      const alFondo = t.buffer.active.viewportY >= t.buffer.active.baseY
      f.fit()
      if (alFondo) t.scrollToBottom() // un reajuste no deja la vista a medias lejos del cursor
      // solo se avisa al pty si el tamaño en celdas cambió respecto al último enviado
      if (ptyId && (t.cols !== enviado.cols || t.rows !== enviado.rows)) {
        enviado = { cols: t.cols, rows: t.rows }
        window.api.terminal.redimensionar(ptyId, t.cols, t.rows)
      }
    }
    const ajustar = (): void => {
      clearTimeout(temporizador)
      const espera = INTERVALO - (performance.now() - ultimo)
      if (espera <= 0) requestAnimationFrame(ajustarYa)
      else temporizador = window.setTimeout(ajustarYa, espera)
    }
    f.fit()
    let enviado = { cols: t.cols, rows: t.rows } // tamaño con el que nace el pty
    // Salida del pty -> terminal. Tras ráfagas grandes de salida se vacía el atlas de glifos (ver `VigilanteAtlas`).
    const vigilante = new VigilanteAtlas(() => repararAtlas())
    const escribir = (datos: string): void => {
      t.write(datos)
      vigilante.alEscribir(datos.length)
    }
    const repararAtlas = (): void => {
      if (!vivo) return
      try {
        t.clearTextureAtlas()
      } catch {
        // sin WebGL no hay atlas
      }
      t.refresh(0, t.rows - 1)
    }
    const conectar = (pid: string): void => {
      ptyId = pid
      ptyActual = pid
      const entrada = t.onData((d) => window.api.terminal.escribir(pid, d))
      bajas.push(() => entrada.dispose())
    }

    // Main no pudo crear o adjuntar el proceso (carpeta de red caída…): se dice en la terminal en vez de dejarla en blanco.
    const noAbrio = (err: unknown): void => {
      if (!vivo) return
      const motivo = (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '').replace(/[\x00-\x1f\x7f]+/g, ' ')
      t.write(`\x1b[31m[No se pudo abrir la terminal: ${motivo}]\x1b[0m\r\n`)
    }

    if (ptyExistente) {
      // Viene de otra ventana: se escucha primero (en cola), se repinta lo que ya mostraba y se suelta la cola.
      const pid = ptyExistente
      ptyId = pid
      let cola: { datos: string; fin: number }[] | null = []
      bajas.push(
        window.api.terminal.onDatos((e) => {
          if (e.id !== pid) return
          if (cola) cola.push({ datos: e.datos, fin: e.fin })
          else escribir(e.datos)
        }),
        window.api.terminal.onSalida((e) => e.id === pid && t.write('\r\n[proceso terminado]\r\n'))
      )
      void window.api.terminal.adjuntar(pid, t.cols, t.rows).then(({ texto, fin, terminada }) => {
        if (!vivo) return
        if (terminada) {
          // terminó mientras pasaba de una ventana a otra: su aviso de salida lo recibió la anterior
          cola = null
          t.write('[proceso terminado]\r\n')
          return
        }
        t.write(texto)
        // lo que ya viene incluido en el historial (fin <= histórico) no se vuelve a escribir
        cola?.forEach((d) => d.fin > fin && escribir(d.datos))
        cola = null
        conectar(pid)
        ajustarYa()
      }, noAbrio)
    } else {
      void window.api.terminal.crear({ cols: t.cols, rows: t.rows, cwd, proveedorId, proyectoId }).then((pid) => {
        if (!vivo) {
          window.api.terminal.cerrar(pid)
          return
        }
        bajas.push(
          window.api.terminal.onDatos((e) => e.id === pid && escribir(e.datos)),
          window.api.terminal.onSalida((e) => e.id === pid && t.write('\r\n[proceso terminado]\r\n'))
        )
        conectar(pid)
        alPty.current?.(id, pid)
        ajustarYa()
      }, noAbrio)
    }

    const ro = new ResizeObserver(ajustar)
    ro.observe(el)

    // El tamaño de la celda depende de la tipografía y del zoom, y ninguno de los dos cambia el tamaño del contenedor (no dispara el
    // ResizeObserver): si la fuente termina de cargar después de abrir la terminal, o se arrastra la ventana a otra pantalla / cambia el
    // zoom, xterm y el shell quedarían con columnas distintas y el cursor aparecería descolocado. Se vuelve a medir y a repintar.
    const remedir = (): void => {
      if (!vivo) return
      repararAtlas()
      vigilante.alReparar()
      ajustarYa()
      t.refresh(0, t.rows - 1)
    }
    void document.fonts?.ready.then(remedir)
    void document.fonts?.load(`${t.options.fontSize ?? 14}px 'JetBrains Mono'`).then(remedir, () => undefined)
    let consultaDpr: MediaQueryList | null = null
    const alCambiarDpr = (): void => {
      remedir()
      escucharDpr()
    }
    const escucharDpr = (): void => {
      consultaDpr?.removeEventListener('change', alCambiarDpr)
      consultaDpr = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
      consultaDpr.addEventListener('change', alCambiarDpr)
    }
    escucharDpr()
    bajas.push(() => consultaDpr?.removeEventListener('change', alCambiarDpr))
    remedirRef.current = remedir
    // Al volver a la ventana (otra pantalla, suspensión, cambio de aplicación) el controlador gráfico pudo perder texturas.
    const alVolver = (): void => {
      if (visibleRef.current && document.visibilityState === 'visible') remedir()
    }
    window.addEventListener('focus', alVolver)
    document.addEventListener('visibilitychange', alVolver)
    bajas.push(() => {
      window.removeEventListener('focus', alVolver)
      document.removeEventListener('visibilitychange', alVolver)
    })

    return () => {
      vivo = false
      ro.disconnect()
      clearTimeout(temporizador)
      bajas.forEach((b) => b())
      cmds.destruir()
      comandos.current = null
      buscador.current = null
      sugerencias.destruir()
      vigilante.destruir()
      soltarWebgl()
      if (ptyId && !transferidas.delete(ptyId)) window.api.terminal.cerrar(ptyId)
      t.dispose()
    }
  }, [id])

  // Al volver a verse (cambio de pestaña de la celda, otra ventana…) el lienzo pudo quedar sin repintar y con medidas viejas.
  useEffect(() => {
    if (!visible) {
      webglRef.current.soltar() // oculta no necesita contexto; al volver se crea uno limpio
      return
    }
    webglRef.current.activar()
    const r = requestAnimationFrame(() => {
      remedirRef.current()
      if (activa) {
        term.current?.focus()
        term.current?.scrollToBottom()
      }
    })
    return () => cancelAnimationFrame(r)
  }, [visible, activa])

  // Arrastrar archivos o carpetas: se escriben sus rutas entre comillas, separadas por espacios, sin ejecutar nada.
  const conArchivos = (e: DragEvent): boolean => [...e.dataTransfer.types].includes('Files')
  const alSoltar = (e: DragEvent): void => {
    setSoltando(false)
    if (!conArchivos(e)) return
    e.preventDefault()
    const rutas = [...e.dataTransfer.files].map((f) => window.api.terminal.rutaDeArchivo(f)).filter(Boolean)
    const t = term.current
    if (!t || !rutas.length) return
    t.paste(limpiarPegado(rutas.map(citarRuta).join(' ') + ' '))
    t.focus()
  }

  const explicar = (c: ComandoTerminado): void => {
    if (!proyectoId) return
    pedirExplicacion(proyectoId, mensajeExplicar(c))
    setFallo(null)
  }

  return (
    <>
      <div
        className={`terminal-caja${soltando ? ' soltando' : ''}`}
        onMouseDown={() => onActivar(id)}
        onContextMenu={alMenuContextual}
        onDragOver={(e) => {
          if (!conArchivos(e)) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
          if (!soltando) setSoltando(true)
        }}
        onDragLeave={(e) => e.currentTarget === e.target && setSoltando(false)}
        onDrop={alSoltar}
      >
        <div ref={contenedor} className="terminal" />
        {buscando && buscador.current && (
          <BuscadorTerminal
            buscador={buscador.current}
            onCerrar={() => {
              setBuscando(false)
              term.current?.focus()
            }}
          />
        )}
        {fallo && proyectoId && (
          <div className="terminal-fallo" role="status" onMouseDown={(e) => e.stopPropagation()}>
            <IconoAlerta />
            <span title={fallo.comando}>
              Salió con código {fallo.codigo} · {duracion(fallo.ms)}
            </span>
            <button className="primario" onClick={() => explicar(fallo)} title="Manda el comando y su salida al Asistente de este proyecto para que explique el error y cómo arreglarlo">
              <IconoChispa /> Explicar con IA
            </button>
            <button className="icono" onClick={() => setFallo(null)} aria-label="Cerrar" title="Cerrar">
              ×
            </button>
          </div>
        )}
      </div>
      {pegado && (
        <ModalConfirmar
          titulo="¿Pegar en la terminal?"
          texto={`${pegado.avisos.map((a) => `• ${a}`).join('\n')}\n\n${pegado.texto.length > 600 ? `${pegado.texto.slice(0, 600)}…` : pegado.texto}`}
          etiqueta="Pegar igual"
          tono="aviso"
          enfoque="cancelar"
          onConfirmar={() => {
            term.current?.paste(pegado.texto)
            term.current?.focus()
          }}
          onCerrar={() => setPegado(null)}
        />
      )}
      {menu &&
        createPortal(
          <div
            className="menu-ia menu-terminal"
            role="menu"
            style={{ left: Math.min(menu.x, window.innerWidth - 270), top: Math.max(8, Math.min(menu.y, window.innerHeight - 640)) }}
            onMouseDown={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
          >
            <button role="menuitem" disabled={!menu.haySeleccion} onClick={() => accion((t) => void navigator.clipboard.writeText(t.getSelection()))}>
              <IconoCopiar />
              <span>Copiar</span>
              <kbd>Ctrl+Shift+C</kbd>
            </button>
            <button role="menuitem" onClick={() => accion(() => void navigator.clipboard.readText().then((txt) => pegarRef.current(txt)))}>
              <IconoPegar />
              <span>Pegar</span>
              <kbd>Ctrl+Shift+V</kbd>
            </button>
            <div className="menu-sep" />
            <button role="menuitem" onClick={() => accion((t) => t.selectAll())}>
              <IconoSeleccionar />
              <span>Seleccionar todo</span>
            </button>
            <button role="menuitem" onClick={() => accion((t) => t.clear())}>
              <IconoLimpiar />
              <span>Limpiar pantalla</span>
            </button>
            <button role="menuitem" onClick={() => accion(() => setBuscando(true))}>
              <IconoBuscar />
              <span>Buscar</span>
              <kbd>Ctrl+Shift+F</kbd>
            </button>
            <div className="menu-sep" />
            <button
              role="menuitem"
              disabled={!comandos.current?.ultimo()}
              onClick={() => accion(() => copiar(comandos.current?.ultimo()?.salida ?? ''))}
              title={comandos.current?.integrado ? 'La salida del último comando terminado' : 'Necesita bash o zsh abiertos por Odesk'}
            >
              <IconoCopiar />
              <span>Copiar salida del último comando</span>
            </button>
            <button role="menuitem" onClick={() => accion((t) => copiar(textoCompleto(t)))}>
              <IconoCopiar />
              <span>Copiar toda la salida</span>
            </button>
            <button role="menuitem" onClick={() => accion((t) => guardarSalida(t))}>
              <IconoCopiar />
              <span>Guardar salida en archivo…</span>
            </button>
            {comandos.current?.integrado && (
              <>
                <button role="menuitem" onClick={() => accion(() => comandos.current?.ir(-1))}>
                  <IconoChispa />
                  <span>Ir al comando anterior</span>
                  <kbd>Ctrl+↑</kbd>
                </button>
                <button role="menuitem" onClick={() => accion(() => comandos.current?.ir(1))}>
                  <IconoChispa />
                  <span>Ir al comando siguiente</span>
                  <kbd>Ctrl+↓</kbd>
                </button>
              </>
            )}
            <div className="menu-sep" />
            <button role="menuitem" onClick={() => accion(() => cambiarTamanoFuente(1))}>
              <IconoChispa />
              <span>Letra más grande</span>
              <kbd>Ctrl+=</kbd>
            </button>
            <button role="menuitem" onClick={() => accion(() => cambiarTamanoFuente(-1))}>
              <IconoChispa />
              <span>Letra más pequeña</span>
              <kbd>Ctrl+-</kbd>
            </button>
            <button role="menuitem" onClick={() => accion(() => cambiarTamanoFuente(0))}>
              <IconoChispa />
              <span>Tamaño normal ({tamanoFuente()} px)</span>
              <kbd>Ctrl+0</kbd>
            </button>
            <div className="menu-sep" />
            <button role="menuitem" onClick={() => accion(() => remedirRef.current())} title="Si las letras se ven cambiadas, cortadas o borrosas: vuelve a dibujar la terminal">
              <IconoLimpiar />
              <span>Reparar pantalla</span>
            </button>
            <button
              role="menuitem"
              onClick={() =>
                accion(() => {
                  const desactivar = !webglDesactivado()
                  fijarWebglDesactivado(desactivar)
                  if (desactivar) webglRef.current.soltar()
                  else webglRef.current.activar()
                  remedirRef.current()
                })
              }
              title="Dibuja las terminales con la tarjeta gráfica (más rápido). Desactívala si el texto sigue saliendo roto: usa un modo más lento pero a prueba de fallos"
            >
              <IconoChispa />
              <span>Aceleración gráfica: {webglDesactivado() ? 'desactivada' : 'activada'}</span>
            </button>
            <button role="menuitem" onClick={() => accion(() => fijarSugerencias(!sugerenciasActivadas()))} title="Sugiere en gris comandos que ya escribiste; Tab, Mayús (pulsar y soltar) o → los aceptan, Ctrl+→ una palabra">
              <IconoChispa />
              <span>Sugerencias del historial: {sugerenciasActivadas() ? 'activadas' : 'desactivadas'}</span>
            </button>
          </div>,
          document.body
        )}
    </>
  )
})

