import { esComandoSlash } from '@shared/core/comandos'
import { esEnvioDuplicado } from '@shared/core/duplicados'
import { notificarRespuesta } from './notificaciones'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { EventoAgente, SolicitudAgente } from '@shared/core/agente'
import type { EjecucionEnVivo } from '@shared/core/en-vivo'
import type { Adjunto } from '@shared/core/adjuntos'
import type { EstadoTurno, SesionGuardada, TurnoGuardado } from '@shared/core/sesion'
import type { AvisoExterno } from '@shared/remoto'
import { etiquetarEjecucion, limpiarEjecucion, quitarSolicitud, sembrarSolicitud } from './solicitudes'
import { marcarDeshechosDesde, tituloRama, turnosParaRama } from './utilidades-chat'
import { cargarEnVivo, ejecucionesPorAdoptar, observarEnVivo, solicitudesEsperando, turnoEnVivo, verEnVivo } from './en-vivo'
import { bloqueFijado, FIJADO_VACIO, guardarFijado, guardarHuellaEnviada, huellaFijado, leerFijado, leerHuellaEnviada, olvidarFijado, type ContextoFijado } from './fijado'

export type { EstadoTurno }

export interface Turno {
  clave: string
  ejecucionId?: string
  prompt: string
  modo: 'chat' | 'flujo' | 'grupo' | 'comando'
  destino: string // nombre del proyecto o grupo (para mostrar)
  raiz: string // nombre del agente cuyo `fin` cierra el turno
  eventos: EventoAgente[]
  parcial: string // texto que el modelo está escribiendo ahora mismo (streaming)
  estado: EstadoTurno
  error?: string
  proyectoId?: string
  autonomia?: 'preguntar' | 'ediciones' | 'autonomo'
  adjuntos?: Adjunto[]
  /** Pregunta lateral: respondida aparte mientras otra tarea seguía en marcha (no es parte del hilo principal). */
  lateral?: boolean
  /** Id del mensaje en el CLI (para deshacer los cambios de archivos de este turno). */
  mensajeId?: string
  /** Cuándo empezó (ms): el cronómetro de la barra «trabajando». Los turnos recuperados del historial no lo tienen. */
  inicio?: number
  /** Copiado de la conversación original al ramificar (sus ids del CLI son de aquella: no se deshace desde aquí). */
  heredado?: boolean
  /** Respuesta descartada con «Regenerar». */
  descartado?: boolean
  /** Sus cambios de archivos se deshicieron («Deshacer todo» desde este turno o uno anterior). */
  archivosDeshechos?: boolean
  /**
   * Cuándo llegó cada evento (ms, paralelo a `eventos`): la línea de tiempo de «Ver trabajo». Solo en turnos vistos en vivo; los
   * recuperados del historial no lo tienen y la vista ordena por secuencia.
   */
  tiempos?: number[]
  /** Lanzado desde el celular: se ve aquí en vivo, pero cerrar esta celda no lo cancela (no lo lanzó ella). */
  externo?: boolean
}

export interface OpcionesEnvio {
  solicitud: SolicitudAgente
  destino: string
  /** Archivos ya subidos (se envían por id y se muestran en el mensaje). */
  adjuntos?: Adjunto[]
  /** Va delante del mensaje para el modelo, pero no se muestra (p. ej. la indicación de «Regenerar»). */
  oculto?: string
}

export interface ContextoActual {
  tokens: number
  aprox: boolean // estimación (tras comprimir o al retomar) en vez de un dato real de la API
  modelo?: string // último modelo conocido del agente raíz
  ventana?: number // ventana real informada por el CLI (suscripción); si falta, se usa la del modelo
}

/** Lo que ocupa el contexto ahora: el dato real de la última llamada, o una estimación si aún no hay. */
export function contextoDe(turnos: readonly Turno[], estimado?: number): ContextoActual | undefined {
  let modelo: string | undefined
  for (let i = turnos.length - 1; i >= 0; i--) {
    const evs = turnos[i]!.eventos
    for (let j = evs.length - 1; j >= 0; j--) {
      const e = evs[j]!
      if (!modelo && (e.tipo === 'uso_contexto' || e.tipo === 'ruta') && e.modelo) modelo = e.modelo
      if (e.tipo === 'uso_contexto') return { tokens: e.tokens, aprox: false, ...((modelo ?? e.modelo) ? { modelo: modelo ?? e.modelo! } : {}), ...(e.ventana ? { ventana: e.ventana } : {}) }
      if (e.tipo === 'contexto') return { tokens: e.tokensDespues, aprox: true, ...(modelo ? { modelo } : {}) }
    }
  }
  return estimado !== undefined ? { tokens: estimado, aprox: true } : undefined
}

/** Aplica un evento a un turno y anota cuándo llegó (si los tiempos siguen alineados con los eventos). */
function aplicar(t: Turno, e: EventoAgente): Turno {
  const n = aplicarEvento(t, e)
  if (n.eventos.length === t.eventos.length) return n
  const previos = t.tiempos ?? (t.eventos.length === 0 ? [] : undefined)
  if (!previos || previos.length !== t.eventos.length) return n
  return { ...n, tiempos: [...previos, Date.now()] }
}

/** Aplica un evento a un turno (el resultado de `fin`/`flujo_fin` cierra el turno). */
export function aplicarEvento(t: Turno, e: EventoAgente): Turno {
  switch (e.tipo) {
    case 'texto_delta':
      return { ...t, parcial: t.parcial + e.texto }
    case 'inicio':
      return { ...t, parcial: '', eventos: [...t.eventos, e], ...(e.mensajeId ? { mensajeId: e.mensajeId } : {}) }
    case 'texto':
    case 'paso':
      return { ...t, parcial: '', eventos: [...t.eventos, e] }
    case 'fin':
      return e.agente === t.raiz && t.modo !== 'flujo'
        ? { ...t, parcial: '', eventos: [...t.eventos, e], estado: e.resultado.estado, ...(e.resultado.error ? { error: e.resultado.error } : {}) }
        : { ...t, eventos: [...t.eventos, e] }
    case 'flujo_fin':
      return { ...t, parcial: '', eventos: [...t.eventos, e], estado: e.estado }
    case 'comando_salida':
      return { ...t, parcial: '', eventos: [...t.eventos, e], estado: e.ok ? 'completado' : 'fallido' }
    default:
      return { ...t, eventos: [...t.eventos, e] }
  }
}

// Conversación activa de cada proyecto (clave -> id de sesión), recordada entre reinicios en el almacenamiento del renderer.
const leerActiva = (clave: string): string | undefined => {
  try {
    return localStorage.getItem(clave) ?? undefined
  } catch {
    return undefined
  }
}
const guardarActiva = (clave: string, id: string | undefined): void => {
  try {
    if (id) localStorage.setItem(clave, id)
    else localStorage.removeItem(clave)
  } catch {
    /* sin almacenamiento: la conversación no se recordará al reiniciar */
  }
}
// Solo una instancia por clave recupera la conversación activa (dos celdas del mismo proyecto no deben compartirla).
const reclamadas = new Set<string>()
const reclamar = (clave: string): boolean => (reclamadas.has(clave) ? false : (reclamadas.add(clave), true))
const liberar = (clave: string): void => void reclamadas.delete(clave)
// Ejecuciones del celular que ya muestra algún chat (solo una pantalla las recoge).
const adoptadas = new Set<string>()

/** Turno en vivo de una ejecución lanzada desde el celular. */
function turnoExterno(a: Extract<AvisoExterno, { tipo: 'iniciada' }>, clave: string): Turno {
  const modo = a.modo
  return {
    clave, ejecucionId: a.ejecucionId, prompt: a.prompt, modo, destino: a.destino ?? 'general', raiz: modo === 'flujo' ? 'flujo' : modo === 'grupo' ? 'coordinador' : 'asistente',
    eventos: [], parcial: '', estado: 'en_curso', inicio: Date.now(), externo: true,
    ...(a.proyectoId ? { proyectoId: a.proyectoId } : {}), ...(a.autonomia ? { autonomia: a.autonomia } : {}), ...(a.lateral ? { lateral: true } : {}),
    ...(a.adjuntos?.length ? { adjuntos: a.adjuntos } : {})
  }
}

/**
 * Conversación con el agente. Cada llamada es independiente (una por celda o pantalla): solo atiende los eventos de las
 * ejecuciones que lanzó ella. Las confirmaciones pendientes van a un almacén global (`solicitudes.ts`).
 */
export function useAgente(
  opciones: {
    clave?: string
    /** ¿Este chat se ve ahora en pantalla? Si se ve y la ventana está enfocada, no se notifica. */
    aLaVista?: () => boolean
    /** Conversación con la que empieza (la que traía la celda al separarla o devolverla a otra ventana). */
    sesionInicial?: string
  } = {}
) {
  const claveActiva = `asistente:activa:${opciones.clave ?? 'global'}`
  const [turnos, setTurnos] = useState<Turno[]>([])
  const [sesionId, setSesionId] = useState<string | undefined>()
  /** Contexto compactado traído de otra conversación: viaja (oculto) con el primer mensaje de la nueva. */
  const [herencia, setHerencia] = useState<Herencia | undefined>()
  const [traspasando, setTraspasando] = useState(false)
  /** Abriendo una conversación guardada: `cargando` (pidiéndola) → `pintando` (ya en pantalla, falta bajar al final) → nada. */
  const [abriendo, setAbriendo] = useState<'cargando' | 'pintando' | false>(false)
  const guardados = useRef(0) // cuántos turnos terminados ya están guardados
  const [contextoEstimado, setContextoEstimado] = useState<number | undefined>() // al retomar una conversación, hasta que haya un dato real
  const ref = useRef<Turno[]>([]) // fuente de verdad: los efectos secundarios no van dentro de actualizadores de estado
  // Los eventos pueden llegar antes de que `ejecutar` devuelva el id: se guardan solo mientras esta instancia tiene un envío en vuelo.
  const huerfanos = useRef(new Map<string, EventoAgente[]>())
  const enVuelo = useRef(0)
  const contador = useRef(0)
  const salidasPendientes = useRef<string[]>([]) // salidas de comandos `/`: el agente las ve en el siguiente mensaje
  /** Contexto fijado de esta conversación (archivos clave y una nota): viaja delante del mensaje solo cuando cambia. */
  const [fijado, setFijado] = useState<ContextoFijado>(FIJADO_VACIO)
  const fijadoRef = useRef(fijado)
  fijadoRef.current = fijado
  const fijadoDesde = useRef(0) // turnos que había cuando se envió por última vez (una compactación posterior obliga a reenviarlo)

  const opcionesRef = useRef(opciones)
  opcionesRef.current = opciones
  const sesionRef = useRef(sesionId)
  sesionRef.current = sesionId
  /** Proyecto al que enviaría ahora este chat (`undefined` = sin proyecto; `null` = grupo o aún no se sabe): decide si recoge lo del celular. */
  const destinoActual = useRef<string | undefined | null>(null)
  const fijarDestino = useCallback((proyectoId: string | undefined | null): void => void (destinoActual.current = proyectoId), [])
  const pintado = useRef<ReturnType<typeof setTimeout> | undefined>(undefined) // repintado pendiente del texto en streaming
  /**
   * Ejecuciones de la conversación que siguen en main sin que este chat las lanzara (la ventana se recargó a mitad de una respuesta,
   * se cerró la ventana que la lanzó…): se pintan con lo que guarda `MonitorEnVivo`, que llega a todas las ventanas, y al terminar
   * se guardan como cualquier turno. Sus eventos de `core:evento` se ignoran (llegarían dos veces, o a otra ventana).
   */
  const porMonitor = useRef(new Map<string, EjecucionEnVivo | undefined>()) // ejecucionId -> última versión pintada
  const sembradasMonitor = useRef(new Set<string>()) // aprobaciones de esas ejecuciones que añadió este chat
  const actualizar = useCallback((f: (ts: Turno[]) => Turno[]): void => {
    ref.current = f(ref.current)
    setTurnos(ref.current)
  }, [])

  const procesar = useCallback(
    (e: EventoAgente): void => {
      if (porMonitor.current.has(e.ejecucionId)) return // ese turno lo alimenta el monitor de main (ver `adoptarVivas`)
      const i = ref.current.findIndex((t) => t.ejecucionId === e.ejecucionId)
      if (i < 0) {
        if (enVuelo.current > 0) huerfanos.current.set(e.ejecucionId, [...(huerfanos.current.get(e.ejecucionId) ?? []), e])
        return
      }
      if (e.tipo === 'comando_salida') salidasPendientes.current.push(`[Salida del comando /${e.nombre} (${e.ok ? 'correcto' : 'falló'}): ${e.linea}]\n${e.salida.slice(0, 4000)}`)
      if (e.tipo === 'texto_delta') {
        // El texto llega en decenas de trozos por segundo: se acumula ya en `ref` y se pinta como mucho cada 50 ms.
        ref.current = ref.current.map((t, j) => (j === i ? aplicar(t, e) : t))
        pintado.current ??= setTimeout(() => {
          pintado.current = undefined
          setTurnos(ref.current)
        }, 50)
        return
      }
      const antes = ref.current[i]!
      actualizar((ts) => ts.map((t, j) => (j === i ? aplicar(t, e) : t)))
      // El turno acaba de terminar: notificación del sistema (si están activas y no se está mirando este chat).
      const ahora = ref.current[i]
      if (ahora && antes.estado === 'en_curso' && ahora.estado !== 'en_curso') notificarRespuesta(ahora, opcionesRef.current.clave, opcionesRef.current.aLaVista?.() ?? false)
    },
    [actualizar]
  )
  useEffect(() => () => clearTimeout(pintado.current), [])

  useEffect(() => window.api.core.onEvento(procesar), [procesar])

  // Lo lanzado desde el celular se ve aquí en vivo: lo recoge el chat que ya muestra esa conversación o, si ninguno, un chat vacío
  // del mismo proyecto (el que está a la vista primero). Los demás no lo pintan (queda en el historial al terminar).
  useEffect(
    () =>
      window.api.core.onExterna((a) => {
        if (a.tipo !== 'iniciada' || !a.sesionId || adoptadas.has(a.ejecucionId)) return
        if (sesionRef.current === a.sesionId) {
          adoptadas.add(a.ejecucionId)
          actualizar((ts) => [...ts, turnoExterno(a, `t${++contador.current}`)])
          return
        }
        const libre = (): boolean => ref.current.length === 0 && !sesionRef.current && destinoActual.current !== null && destinoActual.current === a.proyectoId
        if (a.lateral || !libre()) return
        enVuelo.current++ // mientras se decide, los eventos de esa ejecución se guardan como huérfanos
        setTimeout(
          () =>
            void (async () => {
              try {
                if (!libre() || adoptadas.has(a.ejecucionId)) return
                adoptadas.add(a.ejecucionId)
                const s = await window.api.core.sesionObtener(a.sesionId).catch(() => undefined)
                if (!libre()) return void adoptadas.delete(a.ejecucionId) // la persona empezó otra cosa mientras tanto
                const recuperados: Turno[] = (s?.transcripcion ?? []).map((t, i) => ({ ...t, clave: `r${i}`, parcial: '' }))
                guardados.current = recuperados.length
                contador.current = recuperados.length
                fijadoDesde.current = recuperados.length
                const previos = huerfanos.current.get(a.ejecucionId) ?? []
                actualizar(() => [...recuperados, previos.reduce(aplicar, turnoExterno(a, `t${++contador.current}`))])
                setSesionId(a.sesionId)
                if (s) setContextoEstimado(s.tokensContexto)
              } finally {
                if (--enVuelo.current === 0) huerfanos.current.clear()
              }
            })(),
          opcionesRef.current.aLaVista?.() ? 0 : 40
        )
      }),
    [actualizar]
  )

  // Pinta los turnos adoptados con lo último del monitor; al terminar dejan de seguirse (y el efecto de guardar los guarda).
  const sincronizarMonitor = useCallback((): void => {
    if (!porMonitor.current.size) return
    let terminado: Turno | undefined
    let cambio = false
    const nuevos = ref.current.map((t) => {
      if (!t.ejecucionId || !porMonitor.current.has(t.ejecucionId)) return t
      const v = verEnVivo(t.ejecucionId)
      if (!v || v === porMonitor.current.get(t.ejecucionId)) return t // olvidada por main (queda como estaba) o sin cambios
      porMonitor.current.set(t.ejecucionId, v)
      const esperando = solicitudesEsperando(v)
      for (const e of esperando) if (sembrarSolicitud(e)) sembradasMonitor.current.add(e.solicitudId)
      for (const id of v.resueltas ?? []) if (sembradasMonitor.current.delete(id)) quitarSolicitud(id)
      if (esperando.length) etiquetarEjecucion(t.ejecucionId, t.destino)
      const n: Turno = { ...turnoEnVivo(v, t.destino), clave: t.clave }
      if (n.estado !== 'en_curso') {
        porMonitor.current.delete(t.ejecucionId)
        if (t.estado === 'en_curso') terminado = n
      }
      cambio = true
      return n
    })
    if (!cambio) return
    actualizar(() => nuevos)
    if (terminado) notificarRespuesta(terminado, opcionesRef.current.clave, opcionesRef.current.aLaVista?.() ?? false)
  }, [actualizar])
  useEffect(() => observarEnVivo(sincronizarMonitor), [sincronizarMonitor])
  useEffect(() => () => sembradasMonitor.current.forEach(quitarSolicitud), [])

  /** Tras abrir una conversación guardada: recoge lo que main sigue ejecutando (o acaba de terminar) de ella y aún no está guardado. */
  const adoptarVivas = useCallback(
    async (s: SesionGuardada, recuperados: readonly Turno[]): Promise<void> => {
      const vivas = await cargarEnVivo()
      if (sesionRef.current !== s.id || ref.current[recuperados.length - 1] !== recuperados[recuperados.length - 1]) return // ya se abrió otra
      const nuevas = ejecucionesPorAdoptar(vivas, s.id, s.transcripcion, (id) => adoptadas.has(id) || ref.current.some((t) => t.ejecucionId === id))
      if (!nuevas.length) return
      const destino = recuperados[recuperados.length - 1]?.destino ?? 'general'
      const turnosNuevos = nuevas.map((v): Turno => {
        adoptadas.add(v.ejecucionId)
        if (v.estado === 'en_curso') porMonitor.current.set(v.ejecucionId, undefined) // lo terminado entra tal cual y se guarda ya
        return { ...turnoEnVivo(v, destino), clave: `t${++contador.current}` }
      })
      // Van justo tras lo guardado, por si la persona ya escribió algo mientras tanto.
      actualizar((ts) => [...ts.slice(0, recuperados.length), ...turnosNuevos, ...ts.slice(recuperados.length)])
      sincronizarMonitor()
    },
    [actualizar, sincronizarMonitor]
  )

  // Al montar: se retoma la conversación activa de este proyecto (sobrevive a cerrar la celda o reiniciar la app).
  useEffect(() => {
    const propia = reclamar(claveActiva) // si otra celda del mismo proyecto ya la tiene, esta empieza la suya
    const id = opcionesRef.current.sesionInicial ?? (propia ? leerActiva(claveActiva) : undefined)
    if (id)
      void window.api.core.sesionObtener(id).then((s) => {
        if (!s) return propia && !opcionesRef.current.sesionInicial ? guardarActiva(claveActiva, undefined) : undefined
        if (ref.current.length > 0) return // el usuario ya empezó otra cosa
        const recuperados: Turno[] = s.transcripcion.map((t, i) => ({ ...t, clave: `r${i}`, parcial: '' }))
        guardados.current = recuperados.length
        contador.current = recuperados.length
        fijadoDesde.current = recuperados.length
        setFijado(leerFijado(s.id) ?? FIJADO_VACIO)
        actualizar(() => recuperados)
        setSesionId(s.id)
        sesionRef.current = s.id
        setContextoEstimado(s.tokensContexto)
        void adoptarVivas(s, recuperados)
      })
    return () => {
      if (propia) liberar(claveActiva)
    }
  }, [claveActiva, actualizar, adoptarVivas])

  // La conversación actual es la «activa» del proyecto hasta que se abra otra o se empiece una nueva.
  useEffect(() => {
    if (sesionId) guardarActiva(claveActiva, sesionId)
  }, [claveActiva, sesionId])

  // Lo que se ve en pantalla se guarda al terminar cada turno (para poder releerlo y retomarlo).
  useEffect(() => {
    const terminados = turnos.filter((t) => t.estado !== 'en_curso')
    if (!sesionId || terminados.length === guardados.current || terminados.length === 0) return
    guardados.current = terminados.length
    const pid = terminados.find((t) => t.proyectoId)?.proyectoId
    const lista: TurnoGuardado[] = terminados.map(({ clave: _c, ejecucionId: _e, parcial: _p, externo: _x, ...t }) => t)
    void window.api.core.sesionTranscripcion(sesionId, lista, pid).catch(() => undefined)
  }, [turnos, sesionId])

  // Una ejecución que terminó (o se canceló) ya no espera confirmaciones.
  useEffect(() => {
    for (const t of turnos) if (t.ejecucionId && t.estado !== 'en_curso') limpiarEjecucion(t.ejecucionId)
  }, [turnos])

  // Si la celda se cierra con una ejecución en marcha, se cancela (no debe seguir pidiendo confirmaciones sin pantalla).
  useEffect(
    () => () => {
      for (const t of ref.current) if (t.estado === 'en_curso' && t.ejecucionId && !t.externo) void window.api.core.cancelar(t.ejecucionId)
    },
    []
  )

  const enviar = useCallback(
    async ({ solicitud: solicitudBase, destino, adjuntos, oculto }: OpcionesEnvio): Promise<void> => {
      const solicitud: SolicitudAgente = adjuntos?.length ? { ...solicitudBase, adjuntos: adjuntos.map((a) => a.id) } : solicitudBase
      const clave = `t${++contador.current}`
      const modo = solicitud.modo === 'flujo' ? 'flujo' : solicitud.grupoId ? 'grupo' : 'chat'
      const raiz = modo === 'flujo' ? 'flujo' : modo === 'grupo' ? 'coordinador' : (solicitud.agenteId ?? 'asistente')
      actualizar((ts) => [
        ...ts,
        { clave, prompt: solicitud.prompt, modo, destino, raiz, eventos: [], parcial: '', estado: 'en_curso', inicio: Date.now(), ...(solicitud.proyectoId ? { proyectoId: solicitud.proyectoId } : {}), ...(solicitud.autonomia && solicitud.autonomia !== 'preguntar' ? { autonomia: solicitud.autonomia } : {}), ...(adjuntos?.length ? { adjuntos } : {}) }
      ])
      enVuelo.current++
      try {
        // Las salidas de comandos `/` recientes se adjuntan al mensaje para que el agente sepa qué pasó.
        // Un comando oficial de Claude Code (`/compact`…) va solo: cualquier texto delante dejaría de ser un comando.
        const esComando = esComandoSlash(solicitud.prompt) // una ruta al principio (`/home/…`) no es un comando
        const compactado = ref.current.slice(fijadoDesde.current).some((t) => t.eventos.some((e) => e.tipo === 'contexto_compactado' || e.tipo === 'contexto'))
        const fijo = esComando ? undefined : bloqueFijado(fijadoRef.current, sesionId ? leerHuellaEnviada(sesionId) : '', compactado)
        const contexto = esComando ? '' : [fijo, ...salidasPendientes.current.splice(0), oculto].filter(Boolean).join('\n\n')
        const heredado = !sesionId && herencia && !esComando ? herencia : undefined
        const { ejecucionId, sesionId: sid } = await window.api.core.ejecutar({
          ...solicitud,
          ...(contexto ? { prompt: `${contexto}\n\n${solicitud.prompt}` } : {}),
          ...(sesionId ? { sesionId } : {}),
          ...(heredado ? { contextoPrevio: heredado.resumen } : {})
        })
        if (heredado) setHerencia(undefined)
        if (!esComando) {
          guardarHuellaEnviada(sid, huellaFijado(fijadoRef.current))
          guardarFijado(sid, fijadoRef.current)
          fijadoDesde.current = ref.current.length
        }
        setSesionId(sid)
        etiquetarEjecucion(ejecucionId, destino)
        const previos = huerfanos.current.get(ejecucionId) ?? []
        actualizar((ts) => ts.map((t) => (t.clave === clave ? previos.reduce(aplicar, { ...t, ejecucionId }) : t)))
      } catch (err) {
        // Doble clic o doble envío: el mismo mensaje ya está en marcha en esta conversación; este turno sobra y se quita sin error.
        if (esEnvioDuplicado(err)) return actualizar((ts) => ts.filter((t) => t.clave !== clave))
        const mensaje = (err as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
        actualizar((ts) => ts.map((t) => (t.clave === clave ? { ...t, estado: 'error', error: mensaje } : t)))
      } finally {
        if (--enVuelo.current === 0) huerfanos.current.clear()
      }
    },
    [actualizar, sesionId, herencia]
  )

  /**
   * Pregunta lateral: se responde ya, en paralelo, sin cancelar ni esperar a la tarea en marcha (que sigue su curso).
   * Devuelve false si no hay una tarea en marcha a la que preguntar.
   */
  const preguntarAhora = useCallback(
    async (prompt: string, destino: string, proyectoId?: string, adjuntos: Adjunto[] = []): Promise<boolean> => {
      const principal = [...ref.current].reverse().find((t) => t.estado === 'en_curso' && !t.lateral && t.ejecucionId && t.modo === 'chat')
      if (!principal?.ejecucionId) return false
      const clave = `t${++contador.current}`
      actualizar((ts) => [
        ...ts,
        { clave, prompt, modo: 'chat', destino, raiz: 'asistente', eventos: [], parcial: '', estado: 'en_curso', inicio: Date.now(), lateral: true, ...(proyectoId ? { proyectoId } : {}), ...(adjuntos.length ? { adjuntos } : {}) }
      ])
      enVuelo.current++
      try {
        const { ejecucionId } = await window.api.core.lateral(principal.ejecucionId, prompt, adjuntos.length ? adjuntos.map((a) => a.id) : undefined)
        etiquetarEjecucion(ejecucionId, destino)
        const previos = huerfanos.current.get(ejecucionId) ?? []
        actualizar((ts) => ts.map((t) => (t.clave === clave ? previos.reduce(aplicar, { ...t, ejecucionId }) : t)))
      } catch (err) {
        const mensaje = (err as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
        actualizar((ts) => ts.map((t) => (t.clave === clave ? { ...t, estado: 'error', error: mensaje } : t)))
      } finally {
        if (--enVuelo.current === 0) huerfanos.current.clear()
      }
      return true
    },
    [actualizar]
  )

  /** Ejecuta un comando propio `/nombre` (tipo ejecutable); el resultado llega como un turno más. */
  const ejecutarComando = useCallback(
    async (o: { proyectoId: string; nombre: string; argumentos: string; destino: string }): Promise<void> => {
      const clave = `t${++contador.current}`
      actualizar((ts) => [
        ...ts,
        { clave, prompt: `/${o.nombre}${o.argumentos ? ` ${o.argumentos}` : ''}`, modo: 'comando', destino: o.destino, raiz: 'comando', eventos: [], parcial: '', estado: 'en_curso', inicio: Date.now(), proyectoId: o.proyectoId }
      ])
      enVuelo.current++
      try {
        const { ejecucionId } = await window.api.core.comandoEjecutar(o.proyectoId, o.nombre, o.argumentos)
        etiquetarEjecucion(ejecucionId, o.destino)
        const previos = huerfanos.current.get(ejecucionId) ?? []
        for (const p of previos) if (p.tipo === 'comando_salida') salidasPendientes.current.push(`[Salida del comando /${p.nombre} (${p.ok ? 'correcto' : 'falló'}): ${p.linea}]\n${p.salida.slice(0, 4000)}`)
        actualizar((ts) => ts.map((t) => (t.clave === clave ? previos.reduce(aplicar, { ...t, ejecucionId }) : t)))
      } catch (err) {
        const mensaje = (err as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
        actualizar((ts) => ts.map((t) => (t.clave === clave ? { ...t, estado: 'error', error: mensaje } : t)))
      } finally {
        if (--enVuelo.current === 0) huerfanos.current.clear()
      }
    },
    [actualizar]
  )

  /** Muestra un aviso (p. ej. un comando `/` desconocido) como un turno con error. */
  const avisar = useCallback(
    (prompt: string, mensaje: string, destino = ''): void => {
      actualizar((ts) => [...ts, { clave: `t${++contador.current}`, prompt, modo: 'comando', destino, raiz: 'comando', eventos: [], parcial: '', estado: 'error', error: mensaje }])
    },
    [actualizar]
  )

  const cancelar = useCallback((t: Turno): void => {
    if (t.ejecucionId) void window.api.core.cancelar(t.ejecucionId)
  }, [])

  /** La conversación actual queda en el historial; se empieza una nueva en blanco. */
  const nuevaConversacion = useCallback((): void => {
    setHerencia(undefined)
    setFijado(FIJADO_VACIO)
    fijadoDesde.current = 0
    guardarActiva(claveActiva, undefined)
    setSesionId(undefined)
    setContextoEstimado(undefined)
    guardados.current = 0
    actualizar(() => [])
  }, [actualizar, claveActiva])

  /**
   * «Nueva con contexto»: resume la conversación actual (lo importante) y empieza otra en blanco que lo recibe con el primer
   * mensaje. La actual queda en el historial. Lanza si no se pudo resumir (la actual sigue abierta).
   */
  const nuevaConContexto = useCallback(async (): Promise<void> => {
    if (!sesionId) throw new Error('Esta conversación aún no tiene nada guardado que pasar.')
    setTraspasando(true)
    try {
      const r = await window.api.core.traspasar(sesionId)
      const fijo = fijadoRef.current
      nuevaConversacion()
      setFijado(fijo) // como al ramificar: sigue el contexto fijado
      setHerencia({ resumen: r.resumen, titulo: r.titulo, conModelo: r.conModelo })
    } catch (err) {
      throw new Error((err as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    } finally {
      setTraspasando(false)
    }
  }, [nuevaConversacion, sesionId])

  /** Retoma una conversación del historial (el modelo continúa con su contexto). */
  const abrirSesion = useCallback(
    async (id: string): Promise<void> => {
      setAbriendo('cargando')
      const s = await window.api.core.sesionObtener(id).catch((err: unknown) => {
        setAbriendo(false)
        throw err
      })
      if (!s) return setAbriendo(false)
      const recuperados: Turno[] = s.transcripcion.map((t, i) => ({ ...t, clave: `r${i}`, parcial: '' }))
      guardados.current = recuperados.length
      contador.current = recuperados.length
      fijadoDesde.current = recuperados.length
      setHerencia(undefined)
      setFijado(leerFijado(s.id) ?? FIJADO_VACIO)
      actualizar(() => recuperados)
      setSesionId(s.id)
      sesionRef.current = s.id
      setContextoEstimado(s.tokensContexto)
      setAbriendo('pintando')
      void adoptarVivas(s, recuperados)
    },
    [actualizar, adoptarVivas]
  )

  /** Cambia el contexto fijado (se guarda ya si la conversación existe; si no, con el primer mensaje). */
  const fijar = useCallback(
    (f: ContextoFijado): void => {
      setFijado(f)
      if (sesionId) guardarFijado(sesionId, f)
    },
    [sesionId]
  )

  /**
   * Ramifica desde un turno: empieza otra conversación con los turnos hasta ese (copiados, se ven como historia) y un resumen de ellos
   * que viaja con el primer mensaje. La original no cambia y sigue en el historial. Los archivos no se tocan aquí.
   */
  const ramificar = useCallback(
    async (clave: string): Promise<void> => {
      const i = ref.current.findIndex((t) => t.clave === clave)
      if (i < 0) return
      const llevados = turnosParaRama(ref.current, i)
      if (!llevados.length) throw new Error('No hay nada terminado que llevar a la rama.')
      const guardables: TurnoGuardado[] = llevados.map(({ clave: _c, ejecucionId: _e, parcial: _p, inicio: _i, externo: _x, ...t }) => t)
      const { resumen } = await window.api.core.ramificar(guardables).catch((err: Error) => {
        throw new Error(err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
      })
      const fijo = fijadoRef.current
      const origen = tituloRama(llevados[0]!.prompt)
      nuevaConversacion()
      setFijado(fijo) // la rama conserva el contexto fijado de la original
      const copias: Turno[] = guardables.map((t, j) => ({ ...t, clave: `h${j}`, parcial: '', heredado: true }))
      contador.current = copias.length
      guardados.current = 0 // se guardan con el primer mensaje de la rama (antes no hay conversación a la que guardarlos)
      actualizar(() => copias)
      setHerencia({ resumen, titulo: origen, conModelo: true, rama: true })
    },
    [actualizar, nuevaConversacion]
  )

  /** Marca una respuesta como descartada (la sustituye la regenerada). */
  const descartar = useCallback(
    (clave: string): void => actualizar((ts) => ts.map((t) => (t.clave === clave ? { ...t, descartado: true } : t))),
    [actualizar]
  )

  /**
   * Los archivos volvieron a como estaban antes del turno `clave` (punto de control del CLI): se deshizo ese turno y todos los
   * posteriores. Se marcan y se guarda ya, para que el panel de cambios lo diga también al volver a abrir la conversación.
   */
  const marcarDeshechos = useCallback(
    (clave: string): void => {
      const i = ref.current.findIndex((t) => t.clave === clave)
      if (i < 0) return
      guardados.current = -1 // fuerza el guardado aunque no haya turnos nuevos
      actualizar((ts) => marcarDeshechosDesde(ts, i))
    },
    [actualizar]
  )

  /** Borra una conversación del historial; si era la actual, se vacía la pantalla. */
  const borrarSesion = useCallback(
    async (id: string): Promise<void> => {
      await window.api.core.sesionBorrar(id)
      olvidarFijado(id)
      if (id === sesionId) nuevaConversacion()
    },
    [nuevaConversacion, sesionId]
  )

  // Las preguntas laterales no cuentan: la tarea principal es la que bloquea «Enviar», «Nueva conversación», etc.
  const enCurso = turnos.some((t) => t.estado === 'en_curso' && !t.lateral)
  const contexto = contextoDe(turnos, contextoEstimado)
  const tokensSesion = turnos.reduce((s, t) => s + t.eventos.reduce((x, e) => (e.tipo === 'fin' ? x + e.resultado.uso.tokensEntrada + e.resultado.uso.tokensSalida : x), 0), 0)
  return {
    contexto,
    tokensSesion, turnos, enCurso, sesionId, enviar, preguntarAhora, ejecutarComando, avisar, cancelar, nuevaConversacion, abrirSesion, borrarSesion,
    herencia, traspasando, abriendo, terminarApertura: () => setAbriendo(false), nuevaConContexto, ramificar, descartar, marcarDeshechos, fijado, fijar, fijarDestino, quitarHerencia: () => setHerencia(undefined), editarHerencia: (resumen: string) => setHerencia((h) => (h ? { ...h, resumen } : h)) }
}

export interface Herencia {
  resumen: string
  titulo: string
  conModelo: boolean
  /** Viene de ramificar (los turnos de la original ya se ven en pantalla). */
  rama?: boolean
}

export type Agente = ReturnType<typeof useAgente>
