import { useEffect, useMemo, useRef, useState } from 'react'
import {
  FPS_VALIDOS,
  NOMBRE_ORIGEN,
  RESOLUCIONES,
  VOCES,
  duracionTexto,
  nuevoId,
  type Clip,
  type ConfigVoz,
  type Guion,
  type Paso,
  type Tarjeta,
  type Tema,
  type TipoMarco,
  type Tramo,
  type Video,
  type VistaPrevia
} from '@shared/videos'
import { recorteEfectivo, validarGuion } from '@shared/videos-guion'
import { mensajeError } from './almacen'
import { asegurarConsentimientoVoz, reproducir, segundos, useUrlBlob } from './util'

const MARCOS: { id: TipoMarco | 'auto'; nombre: string }[] = [
  { id: 'auto', nombre: 'Según el origen de cada clip' },
  { id: 'celular', nombre: 'Celular' },
  { id: 'navegador', nombre: 'Navegador' },
  { id: 'ventana', nombre: 'Ventana' },
  { id: 'ninguno', nombre: 'Sin marco' }
]
const VELOCIDADES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]

/** Duración aproximada de un tramo sin la voz (la real se ajusta a la narración al montar). */
const duracionTramo = (t: Tramo, clip: Clip | undefined): number => {
  if (!clip) return 0
  const r = recorteEfectivo(t, clip.duracionMs)
  return Math.max(0, r.finMs - r.inicioMs) / t.velocidad
}

/** Unos 14 caracteres por segundo a velocidad 1: para avisar si la narración no cabe en el tramo (el montaje lo alarga). */
const msNarracion = (texto: string, velocidad: number): number => (texto.trim().length / 14) * 1000 / velocidad

interface Props {
  video: Video
  onGuardado(v: Video): void
  onIrAGrabar(): void
  /** Avisa de si hay cambios sin guardar (para no perderlos al salir del video). */
  onSucio?(sucio: boolean): void
}

/**
 * Campo de segundos (un decimal). Mientras tiene el foco muestra lo tecleado tal cual: antes el valor se reformateaba y se acotaba
 * en cada tecla y no se podía escribir «4.5» ni «11» (quedaban 4.0 y 1.0). El valor se aplica al momento y se normaliza al salir.
 */
function CampoSegundos({ valorMs, onCambio }: { valorMs: number; onCambio(ms: number): void }) {
  const [texto, setTexto] = useState<string | null>(null)
  return (
    <input
      type="number"
      min={0}
      step={0.1}
      value={texto ?? (valorMs / 1000).toFixed(1)}
      onFocus={(e) => setTexto(e.target.value)}
      onChange={(e) => {
        setTexto(e.target.value)
        const n = Number(e.target.value.replace(',', '.'))
        if (e.target.value.trim() !== '' && Number.isFinite(n)) onCambio(Math.max(0, Math.round(n * 1000)))
      }}
      onBlur={() => setTexto(null)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
      }}
    />
  )
}

/**
 * Editor del guion: datos generales, portada y cierre, y los pasos con sus tramos (clip, recorte, velocidad, narración, subtítulo,
 * toques). Se valida en el momento con el mismo esquema que main (que vuelve a validar al guardar, también contra credenciales).
 */
export function EditorGuion({ video, onGuardado, onIrAGrabar, onSucio }: Props) {
  const [g, setG] = useState<Guion>(video.guion)
  const [sucio, setSucio] = useState(false)
  const [guardando, setGuardando] = useState(false)
  const [mensaje, setMensaje] = useState<{ tipo: 'ok' | 'error' | 'aviso'; texto: string } | null>(null)
  const [temas, setTemas] = useState<Tema[]>([])
  const [previa, setPrevia] = useState<{ tramoId: string; estado: 'cargando' | 'lista' | 'error'; datos?: VistaPrevia; error?: string } | null>(null)
  /** Sube con cada cambio: así se sabe si se siguió escribiendo mientras se guardaba. */
  const version = useRef(0)
  const enviando = useRef(false)
  const sucioRef = useRef(sucio)
  sucioRef.current = sucio
  useEffect(() => onSucio?.(sucio), [sucio, onSucio])

  // Lo que cambie fuera (la IA, el celular) entra si no hay cambios sin guardar aquí.
  useEffect(() => {
    if (!sucioRef.current) setG(video.guion)
  }, [video.guion])

  useEffect(() => {
    void window.api.videos.operar('temas', {}).then(setTemas).catch(() => undefined)
  }, [])

  const validacion = useMemo(() => validarGuion(g, video.clips), [g, video.clips])
  const clips = useMemo(() => new Map(video.clips.map((c) => [c.id, c])), [video.clips])
  const total = useMemo(
    () =>
      (g.portada?.duracionMs ?? 0) +
      (g.cierre?.duracionMs ?? 0) +
      g.pasos.reduce((n, p) => n + p.tramos.reduce((m, t) => m + Math.max(duracionTramo(t, clips.get(t.clip)), msNarracion(t.narracion, g.voz.velocidad) + 700), 0), 0),
    [g, clips]
  )

  const cambiar = (f: (x: Guion) => Guion): void => {
    version.current++
    setG((x) => f(x))
    setSucio(true)
    setMensaje(null)
  }

  const guardar = async (): Promise<void> => {
    if (!validacion.ok || enviando.current) return
    enviando.current = true
    setGuardando(true)
    const enviada = version.current
    try {
      const r = await window.api.videos.operar('guardarGuion', { id: video.id, guion: g })
      // Lo escrito mientras se guardaba sigue en el editor y sin guardar (antes se sustituía por lo guardado y se perdía).
      const alDia = version.current === enviada
      if (alDia) setSucio(false)
      onGuardado(r.video)
      if (alDia) setMensaje(r.avisos.length ? { tipo: 'aviso', texto: r.avisos.join(' · ') } : { tipo: 'ok', texto: 'Guion guardado.' })
    } catch (err) {
      setMensaje({ tipo: 'error', texto: mensajeError(err) })
    } finally {
      enviando.current = false
      setGuardando(false)
    }
  }

  const descartar = (): void => {
    setG(video.guion)
    setSucio(false)
    setMensaje(null)
  }

  const verPrevia = async (tramoId: string): Promise<void> => {
    if (sucio) {
      setMensaje({ tipo: 'aviso', texto: 'Guarda el guion antes de ver la vista previa (se monta lo guardado).' })
      return
    }
    setPrevia({ tramoId, estado: 'cargando' })
    try {
      const datos = await window.api.videos.operar('previa', { id: video.id, tramoId })
      // Solo si sigue siendo la pedida: una anterior que tarda más no sustituye a la del tramo que se mira ahora.
      setPrevia((p) => (p?.tramoId === tramoId ? { tramoId, estado: 'lista', datos } : p))
    } catch (err) {
      setPrevia((p) => (p?.tramoId === tramoId ? { tramoId, estado: 'error', error: mensajeError(err) } : p))
    }
  }

  const nuevoTramo = (): Tramo => {
    const c = video.clips[0]
    return { id: nuevoId().slice(0, 8), clip: c?.id ?? '', inicioMs: 0, finMs: Math.min(c?.duracionMs ?? 5000, 8000), velocidad: 1, narracion: '', toques: 'auto' }
  }

  const pasoCambiar = (i: number, f: (p: Paso) => Paso): void => cambiar((x) => ({ ...x, pasos: x.pasos.map((p, j) => (j === i ? f(p) : p)) }))
  const mover = <T,>(lista: T[], i: number, d: number): T[] => {
    const j = i + d
    if (j < 0 || j >= lista.length) return lista
    const n = [...lista]
    ;[n[i], n[j]] = [n[j]!, n[i]!]
    return n
  }

  return (
    <div
      className="vd-editor"
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          e.preventDefault()
          void guardar()
        }
      }}
    >
      <div className="vd-editor-barra">
        <span className="ayuda">
          {g.pasos.length} paso{g.pasos.length === 1 ? '' : 's'} · ≈ {duracionTexto(total)} {sucio && <strong className="vd-sucio">· cambios sin guardar</strong>}
        </span>
        <span className="vd-espacio" />
        {sucio && (
          <button onClick={descartar} disabled={guardando}>
            Descartar
          </button>
        )}
        <button className="primario" onClick={() => void guardar()} disabled={!sucio || guardando || !validacion.ok} title="Ctrl+S">
          {guardando ? 'Guardando…' : 'Guardar guion'}
        </button>
      </div>
      {!validacion.ok && (
        <ul className="vd-avisos error" role="alert" aria-label="Errores del guion">
          {validacion.errores.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      )}
      {validacion.ok && validacion.avisos.length > 0 && (
        <ul className="vd-avisos">
          {validacion.avisos.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      )}
      {mensaje && (
        <p className={`vd-mensaje ${mensaje.tipo}`} role={mensaje.tipo === 'error' ? 'alert' : 'status'}>
          {mensaje.texto}
        </p>
      )}

      <section className="vd-bloque" aria-label="Datos generales">
        <h4>General</h4>
        <div className="vd-rejilla">
          <label className="ancho">
            Título
            <input value={g.titulo} maxLength={160} onChange={(e) => cambiar((x) => ({ ...x, titulo: e.target.value }))} />
          </label>
          <label>
            Resolución
            <select
              value={`${g.resolucion.ancho}x${g.resolucion.alto}`}
              onChange={(e) => {
                const [an, al] = e.target.value.split('x').map(Number)
                cambiar((x) => ({ ...x, resolucion: { ...x.resolucion, ancho: an!, alto: al! } }))
              }}
            >
              {RESOLUCIONES.map((r) => (
                <option key={r.nombre} value={`${r.ancho}x${r.alto}`}>
                  {r.nombre} · {r.ancho}×{r.alto}
                </option>
              ))}
            </select>
          </label>
          <label>
            Fotogramas por segundo
            <select value={g.resolucion.fps} onChange={(e) => cambiar((x) => ({ ...x, resolucion: { ...x.resolucion, fps: Number(e.target.value) } }))}>
              {FPS_VALIDOS.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </label>
          <label>
            Tema
            <select value={g.tema} onChange={(e) => cambiar((x) => ({ ...x, tema: e.target.value }))}>
              {!temas.some((t) => t.id === g.tema) && <option value={g.tema}>{g.tema}</option>}
              {temas.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.nombre}
                </option>
              ))}
            </select>
          </label>
          <label>
            Marco
            <select value={g.marco} onChange={(e) => cambiar((x) => ({ ...x, marco: e.target.value as Guion['marco'] }))}>
              {MARCOS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.nombre}
                </option>
              ))}
            </select>
          </label>
          <label>
            Transición entre tramos
            <select value={g.transicionMs} onChange={(e) => cambiar((x) => ({ ...x, transicionMs: Number(e.target.value) }))}>
              {[0, 250, 400, 600, 800].map((ms) => (
                <option key={ms} value={ms}>
                  {ms ? `Fundido de ${ms} ms` : 'Corte directo'}
                </option>
              ))}
            </select>
          </label>
        </div>
        <Voz voz={g.voz} onCambio={(voz) => cambiar((x) => ({ ...x, voz }))} />
        <Musica musica={g.musica} onCambio={(musica) => cambiar((x) => { const { musica: _m, ...resto } = x; return musica ? { ...resto, musica } : resto })} />
      </section>

      <div className="vd-tarjetas-guion">
        <EditorTarjeta nombre="Portada" tarjeta={g.portada} voz={g.voz} onCambio={(t) => cambiar((x) => { const { portada: _p, ...resto } = x; return t ? { ...resto, portada: t } : resto })} />
        <EditorTarjeta nombre="Cierre" tarjeta={g.cierre} voz={g.voz} onCambio={(t) => cambiar((x) => { const { cierre: _c, ...resto } = x; return t ? { ...resto, cierre: t } : resto })} />
      </div>

      <section className="vd-bloque" aria-label="Pasos">
        <h4>Pasos</h4>
        {!video.clips.length && (
          <div className="vd-vacio">
            <p>Para escribir los tramos hace falta al menos un clip.</p>
            <button className="primario" onClick={onIrAGrabar}>
              Grabar o importar un clip
            </button>
          </div>
        )}
        <ol className="vd-pasos">
          {g.pasos.map((p, i) => (
            <li key={p.id} className="vd-paso">
              <header>
                <span className="vd-paso-n">{i + 1}</span>
                <input className="vd-paso-titulo" value={p.titulo} maxLength={120} placeholder="Título del paso" aria-label={`Título del paso ${i + 1}`} onChange={(e) => pasoCambiar(i, (x) => ({ ...x, titulo: e.target.value }))} />
                <button className="icono" onClick={() => cambiar((x) => ({ ...x, pasos: mover(x.pasos, i, -1) }))} disabled={i === 0} aria-label="Subir paso" title="Subir">
                  ↑
                </button>
                <button className="icono" onClick={() => cambiar((x) => ({ ...x, pasos: mover(x.pasos, i, 1) }))} disabled={i === g.pasos.length - 1} aria-label="Bajar paso" title="Bajar">
                  ↓
                </button>
                <button className="icono" onClick={() => cambiar((x) => ({ ...x, pasos: x.pasos.filter((_, j) => j !== i) }))} aria-label="Quitar paso" title="Quitar paso">
                  ✕
                </button>
              </header>
              <ol className="vd-tramos">
                {p.tramos.map((t, k) => (
                  <EditorTramo
                    key={t.id}
                    tramo={t}
                    n={k + 1}
                    video={video}
                    voz={g.voz}
                    clip={clips.get(t.clip)}
                    primero={k === 0}
                    ultimo={k === p.tramos.length - 1}
                    onCambio={(nt) => pasoCambiar(i, (x) => ({ ...x, tramos: x.tramos.map((y) => (y.id === t.id ? nt : y)) }))}
                    onMover={(d) => pasoCambiar(i, (x) => ({ ...x, tramos: mover(x.tramos, k, d) }))}
                    onQuitar={() => pasoCambiar(i, (x) => ({ ...x, tramos: x.tramos.filter((y) => y.id !== t.id) }))}
                    onPrevia={() => void verPrevia(t.id)}
                  />
                ))}
              </ol>
              <button onClick={() => pasoCambiar(i, (x) => ({ ...x, tramos: [...x.tramos, nuevoTramo()] }))} disabled={!video.clips.length}>
                + Tramo
              </button>
            </li>
          ))}
        </ol>
        <button onClick={() => cambiar((x) => ({ ...x, pasos: [...x.pasos, { id: nuevoId().slice(0, 8), titulo: `Paso ${x.pasos.length + 1}`, tramos: video.clips.length ? [nuevoTramo()] : [] }] }))}>
          + Paso
        </button>
      </section>

      {previa && <ModalPrevia previa={previa} onCerrar={() => setPrevia(null)} />}
    </div>
  )
}

function Voz({ voz, onCambio }: { voz: ConfigVoz; onCambio(v: ConfigVoz): void }) {
  return (
    <div className="vd-rejilla">
      <label>
        Voz
        <select
          value={`${voz.proveedor}:${voz.voz}`}
          onChange={(e) => {
            const [proveedor, id] = e.target.value.split(':') as [ConfigVoz['proveedor'], string]
            onCambio({ ...voz, proveedor, voz: id })
          }}
        >
          <optgroup label="Kokoro (servicio de voz propio)">
            {VOCES.filter((v) => v.proveedor === 'kokoro').map((v) => (
              <option key={v.id} value={`kokoro:${v.id}`}>
                {v.nombre}
              </option>
            ))}
          </optgroup>
          <optgroup label="En línea (Azure Speech · envía el texto)">
            {VOCES.filter((v) => v.proveedor === 'azure').map((v) => (
              <option key={v.id} value={`azure:${v.id}`}>
                {v.nombre} · {v.genero}
              </option>
            ))}
          </optgroup>
          <optgroup label="Sin conexión (piper)">
            {VOCES.filter((v) => v.proveedor === 'piper').map((v) => (
              <option key={v.id} value={`piper:${v.id}`}>
                {v.nombre}
              </option>
            ))}
          </optgroup>
        </select>
      </label>
      <label>
        Velocidad de la voz · {voz.velocidad.toLocaleString('es')}×
        <input type="range" min={0.7} max={1.4} step={0.05} value={voz.velocidad} onChange={(e) => onCambio({ ...voz, velocidad: Number(e.target.value) })} />
      </label>
      <div className="vd-campo-boton">
        <BotonEscuchar texto="Hola. Este es un ejemplo de la voz del tutorial." voz={voz} etiqueta="Probar voz" />
      </div>
    </div>
  )
}

function Musica({ musica, onCambio }: { musica: Guion['musica']; onCambio(m: Guion['musica'] | undefined): void }) {
  const [error, setError] = useState<string | null>(null)
  const elegir = async (): Promise<void> => {
    try {
      const { ruta } = await window.api.videos.operar('elegirMusica', {})
      if (ruta) onCambio({ archivo: ruta, volumen: musica?.volumen ?? 0.18 })
    } catch (err) {
      setError(mensajeError(err))
    }
  }
  return (
    <div className="vd-rejilla">
      <div className="ancho vd-musica">
        <span className="vd-etiqueta">Música de fondo</span>
        {musica ? (
          <>
            <code title={musica.archivo}>{musica.archivo.split(/[\\/]/).pop()}</code>
            <label className="vd-en-linea">
              Volumen · {Math.round(musica.volumen * 100)} %
              <input type="range" min={0.02} max={0.6} step={0.01} value={musica.volumen} onChange={(e) => onCambio({ ...musica, volumen: Number(e.target.value) })} />
            </label>
            <button onClick={() => void elegir()}>Cambiar</button>
            <button onClick={() => onCambio(undefined)}>Quitar</button>
          </>
        ) : (
          <>
            <span className="ayuda">Opcional. Baja sola mientras habla la voz.</span>
            <button onClick={() => void elegir()}>Elegir archivo…</button>
          </>
        )}
        {error && <span className="vd-error-linea">{error}</span>}
      </div>
    </div>
  )
}

function EditorTarjeta({ nombre, tarjeta, voz, onCambio }: { nombre: string; tarjeta: Tarjeta | undefined; voz: ConfigVoz; onCambio(t: Tarjeta | undefined): void }) {
  return (
    <section className="vd-bloque vd-tarjeta-guion" aria-label={nombre}>
      <header>
        <h4>{nombre}</h4>
        <label className="vd-en-linea">
          <input type="checkbox" checked={!!tarjeta} onChange={(e) => onCambio(e.target.checked ? { titulo: nombre === 'Cierre' ? 'Gracias por ver' : '', duracionMs: 3000 } : undefined)} />
          Incluir
        </label>
      </header>
      {tarjeta && (
        <>
          <label>
            Título
            <input value={tarjeta.titulo} maxLength={160} onChange={(e) => onCambio({ ...tarjeta, titulo: e.target.value })} />
          </label>
          <label>
            Subtítulo
            <input
              value={tarjeta.subtitulo ?? ''}
              maxLength={300}
              onChange={(e) => {
                const { subtitulo: _s, ...resto } = tarjeta
                onCambio(e.target.value ? { ...resto, subtitulo: e.target.value } : resto)
              }}
            />
          </label>
          <label>
            Narración (opcional)
            <textarea
              rows={2}
              value={tarjeta.narracion ?? ''}
              maxLength={2000}
              onChange={(e) => {
                const { narracion: _n, ...resto } = tarjeta
                onCambio(e.target.value ? { ...resto, narracion: e.target.value } : resto)
              }}
            />
          </label>
          <div className="vd-linea">
            <label className="vd-en-linea">
              Duración
              <input type="number" min={1} max={15} step={0.5} value={tarjeta.duracionMs / 1000} onChange={(e) => onCambio({ ...tarjeta, duracionMs: Math.round(Number(e.target.value) * 1000) })} />s
            </label>
            {tarjeta.narracion && <BotonEscuchar texto={tarjeta.narracion} voz={voz} />}
          </div>
        </>
      )}
    </section>
  )
}

interface PropsTramo {
  tramo: Tramo
  n: number
  video: Video
  voz: ConfigVoz
  clip: Clip | undefined
  primero: boolean
  ultimo: boolean
  onCambio(t: Tramo): void
  onMover(d: number): void
  onQuitar(): void
  onPrevia(): void
}

function EditorTramo({ tramo: t, n, video, voz, clip, primero, ultimo, onCambio, onMover, onQuitar, onPrevia }: PropsTramo) {
  const dur = duracionTramo(t, clip)
  const habla = t.narracion.trim() ? msNarracion(t.narracion, voz.velocidad) : 0
  const toquesAuto = clip ? clip.eventos.filter((e) => (e.tipo === 'toque' || e.tipo === 'clic') && e.ms >= t.inicioMs && e.ms <= t.finMs).length : 0
  const modoSub = t.subtitulo === undefined ? 'igual' : t.subtitulo === '' ? 'ninguno' : 'otro'
  return (
    <li className="vd-tramo">
      <div className="vd-tramo-cab">
        <span className="vd-tramo-n">Tramo {n}</span>
        <select value={t.clip} onChange={(e) => onCambio({ ...t, clip: e.target.value })} aria-label="Clip">
          {!clip && <option value={t.clip}>(clip que ya no existe)</option>}
          {video.clips.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nombre} · {NOMBRE_ORIGEN[c.origen]} · {duracionTexto(c.duracionMs)}
            </option>
          ))}
        </select>
        <span className="vd-espacio" />
        <span className="ayuda" title="Duración del recorte a esa velocidad; al montar se alarga si la narración no cabe">
          {segundos(dur)}
          {habla > dur + 200 && <span className="vd-aviso-chico"> · la voz dura ≈ {segundos(habla)}: se alarga</span>}
        </span>
        <button onClick={onPrevia} disabled={!clip} title="Montar solo este tramo (con capas y voz) y verlo">
          ▶ Vista previa
        </button>
        <button className="icono" onClick={() => onMover(-1)} disabled={primero} aria-label="Subir tramo">
          ↑
        </button>
        <button className="icono" onClick={() => onMover(1)} disabled={ultimo} aria-label="Bajar tramo">
          ↓
        </button>
        <button className="icono" onClick={onQuitar} aria-label="Quitar tramo">
          ✕
        </button>
      </div>
      {clip && (
        <div className="vd-recorte">
          <Miniatura videoId={video.id} clipId={clip.id} ms={t.inicioMs} etiqueta="Inicio" />
          <div className="vd-recorte-campos">
            <BarraRecorte clip={clip} inicio={t.inicioMs} fin={t.finMs} onCambio={(inicioMs, finMs) => onCambio({ ...t, inicioMs, finMs })} />
            <div className="vd-linea">
              <label className="vd-en-linea">
                Desde
                <CampoSegundos valorMs={t.inicioMs} onCambio={(v) => onCambio({ ...t, inicioMs: Math.max(0, Math.min(v, t.finMs - 100)) })} />s
              </label>
              <label className="vd-en-linea">
                Hasta
                <CampoSegundos valorMs={t.finMs} onCambio={(v) => onCambio({ ...t, finMs: Math.min(Math.max(v, t.inicioMs + 100), clip.duracionMs) })} />s
              </label>
              <label className="vd-en-linea">
                Velocidad
                <select value={t.velocidad} onChange={(e) => onCambio({ ...t, velocidad: Number(e.target.value) })}>
                  {!VELOCIDADES.includes(t.velocidad) && <option value={t.velocidad}>{t.velocidad}×</option>}
                  {VELOCIDADES.map((v) => (
                    <option key={v} value={v}>
                      {v.toLocaleString('es')}×
                    </option>
                  ))}
                </select>
              </label>
              <label className="vd-en-linea" title="Anillo en cada toque o clic registrado durante la grabación">
                Toques
                <select value={t.toques === 'auto' ? 'auto' : 'ninguno'} onChange={(e) => onCambio({ ...t, toques: e.target.value === 'auto' ? 'auto' : [] })}>
                  <option value="auto">Los registrados ({toquesAuto})</option>
                  <option value="ninguno">{Array.isArray(t.toques) && t.toques.length ? `Propios (${t.toques.length})` : 'Ninguno'}</option>
                </select>
              </label>
            </div>
          </div>
          <Miniatura videoId={video.id} clipId={clip.id} ms={t.finMs} etiqueta="Fin" />
        </div>
      )}
      <label>
        Narración
        <textarea rows={2} value={t.narracion} maxLength={2000} placeholder="Lo que dice la voz en este tramo" onChange={(e) => onCambio({ ...t, narracion: e.target.value })} />
      </label>
      <div className="vd-linea">
        {t.narracion.trim() && <BotonEscuchar texto={t.narracion} voz={voz} />}
        <label className="vd-en-linea">
          Subtítulo
          <select
            value={modoSub}
            onChange={(e) => {
              const { subtitulo: _s, ...resto } = t
              // Sin narración, «Otro texto» empieza con un espacio (vacío significa «Sin subtítulo» y el selector saltaba a esa opción).
              onCambio(e.target.value === 'igual' ? resto : { ...resto, subtitulo: e.target.value === 'ninguno' ? '' : t.narracion.trim() ? t.narracion.slice(0, 400) : ' ' })
            }}
          >
            <option value="igual">Igual que la narración</option>
            <option value="otro">Otro texto</option>
            <option value="ninguno">Sin subtítulo</option>
          </select>
        </label>
        {modoSub === 'otro' && <input className="vd-crece" value={t.subtitulo ?? ''} maxLength={300} aria-label="Texto del subtítulo" onChange={(e) => onCambio({ ...t, subtitulo: e.target.value || ' ' })} />}
      </div>
    </li>
  )
}

/** Barra del recorte sobre la duración del clip: dos tiradores (inicio y fin), uniones y marcas de los toques. */
function BarraRecorte({ clip, inicio, fin, onCambio }: { clip: Clip; inicio: number; fin: number; onCambio(inicio: number, fin: number): void }) {
  const ref = useRef<HTMLDivElement>(null)
  const pct = (ms: number): string => `${(ms / clip.duracionMs) * 100}%`
  const arrastrar = (cual: 'inicio' | 'fin') => (e: React.PointerEvent) => {
    const barra = ref.current
    if (!barra) return
    e.preventDefault()
    const r = barra.getBoundingClientRect()
    const mover = (ev: PointerEvent): void => {
      const ms = Math.round(Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)) * clip.duracionMs / 100) * 100
      if (cual === 'inicio') onCambio(Math.min(ms, fin - 100), fin)
      else onCambio(inicio, Math.max(ms, inicio + 100))
    }
    const soltar = (): void => {
      window.removeEventListener('pointermove', mover)
      window.removeEventListener('pointerup', soltar)
    }
    window.addEventListener('pointermove', mover)
    window.addEventListener('pointerup', soltar)
  }
  const teclado = (cual: 'inicio' | 'fin') => (e: React.KeyboardEvent) => {
    const paso = e.shiftKey ? 1000 : 100
    const d = e.key === 'ArrowLeft' ? -paso : e.key === 'ArrowRight' ? paso : 0
    if (!d) return
    e.preventDefault()
    if (cual === 'inicio') onCambio(Math.min(Math.max(0, inicio + d), fin - 100), fin)
    else onCambio(inicio, Math.max(Math.min(clip.duracionMs, fin + d), inicio + 100))
  }
  return (
    <div className="vd-barra-recorte" ref={ref}>
      <div className="vd-barra-sel" style={{ left: pct(inicio), width: pct(fin - inicio) }} />
      {clip.eventos
        .filter((e) => e.tipo === 'toque' || e.tipo === 'clic' || e.tipo === 'marcador')
        .map((e, i) => (
          <span key={i} className={`vd-barra-evento ${e.tipo}`} style={{ left: pct(e.ms) }} title={`${e.tipo}${e.etiqueta ? `: ${e.etiqueta}` : ''} · ${segundos(e.ms)}`} />
        ))}
      {clip.sensibles.map((s, i) => (
        <span key={`s${i}`} className="vd-barra-sensible" style={{ left: pct(s.desdeMs), width: pct(s.hastaMs - s.desdeMs) }} title={`Se difumina: ${s.motivo}`} />
      ))}
      <span className="vd-tirador" role="slider" tabIndex={0} aria-label="Inicio del recorte" aria-valuemin={0} aria-valuemax={clip.duracionMs} aria-valuenow={inicio} aria-valuetext={segundos(inicio)} style={{ left: pct(inicio) }} onPointerDown={arrastrar('inicio')} onKeyDown={teclado('inicio')} />
      <span className="vd-tirador" role="slider" tabIndex={0} aria-label="Fin del recorte" aria-valuemin={0} aria-valuemax={clip.duracionMs} aria-valuenow={fin} aria-valuetext={segundos(fin)} style={{ left: pct(fin) }} onPointerDown={arrastrar('fin')} onKeyDown={teclado('fin')} />
    </div>
  )
}

/** Fotograma del clip en ese momento (lo extrae main con ffmpeg; espera 350 ms a que el valor deje de moverse). */
function Miniatura({ videoId, clipId, ms, etiqueta }: { videoId: string; clipId: string; ms: number; etiqueta: string }) {
  const [datos, setDatos] = useState<Uint8Array | null>(null)
  const url = useUrlBlob(datos, 'image/png')
  useEffect(() => {
    let vivo = true
    const t = setTimeout(() => {
      window.api.videos
        .operar('fotograma', { id: videoId, clipId, ms: Math.round(ms / 100) * 100 })
        .then((r) => vivo && setDatos(r.datos))
        .catch(() => vivo && setDatos(null))
    }, 350)
    return () => {
      vivo = false
      clearTimeout(t)
    }
  }, [videoId, clipId, ms])
  return (
    <figure className="vd-miniatura">
      {url ? <img src={url} alt={`${etiqueta}: ${segundos(ms)}`} /> : <span className="vd-miniatura-vacia" />}
      <figcaption>
        {etiqueta} · {segundos(ms)}
      </figcaption>
    </figure>
  )
}

/** Sintetiza el texto con la voz elegida y lo reproduce (usa la caché: escuchar dos veces no vuelve a pedirlo). */
/** `nombre`: qué suena, también en «Parar» (con varias muestras juntas, para saber cuál está sonando). */
export function BotonEscuchar({ texto, voz, etiqueta = 'Escuchar', nombre }: { texto: string; voz: ConfigVoz; etiqueta?: string; nombre?: string }) {
  const [estado, setEstado] = useState<'listo' | 'cargando' | 'sonando'>('listo')
  const [aviso, setAviso] = useState<string | null>(null)
  const parar = useRef<(() => void) | null>(null)
  useEffect(() => () => parar.current?.(), [])
  const escuchar = async (): Promise<void> => {
    if (estado === 'sonando') {
      parar.current?.()
      setEstado('listo')
      return
    }
    if (!(await asegurarConsentimientoVoz(voz.proveedor))) return
    setEstado('cargando')
    setAviso(null)
    try {
      const r = await window.api.videos.operar('vozProbar', { texto, voz })
      if (r.aviso) setAviso(r.aviso)
      parar.current = reproducir(r.datos)
      setEstado('sonando')
      setTimeout(() => setEstado((e) => (e === 'sonando' ? 'listo' : e)), r.duracionMs + 200)
    } catch (err) {
      setAviso(mensajeError(err))
      setEstado('listo')
    }
  }
  return (
    <span className="vd-escuchar">
      <button type="button" onClick={() => void escuchar()} disabled={estado === 'cargando' || !texto.trim()}>
        {estado === 'cargando' ? 'Generando…' : estado === 'sonando' ? `■ Parar${nombre ? ` · ${nombre}` : ''}` : `🔊 ${etiqueta}`}
      </button>
      {aviso && <span className="vd-aviso-chico">{aviso}</span>}
    </span>
  )
}

function ModalPrevia({ previa, onCerrar }: { previa: { estado: 'cargando' | 'lista' | 'error'; datos?: VistaPrevia; error?: string }; onCerrar(): void }) {
  const url = useUrlBlob(previa.datos?.datos, 'video/mp4')
  return (
    <div className="modal-fondo" onMouseDown={(e) => e.target === e.currentTarget && onCerrar()}>
      <div className="modal vd-modal vd-modal-previa" role="dialog" aria-modal="true" aria-label="Vista previa del tramo" onKeyDown={(e) => e.key === 'Escape' && onCerrar()}>
        <header className="vd-modal-cab">
          <h3>Vista previa del tramo</h3>
          <button className="cerrar" onClick={onCerrar} aria-label="Cerrar" autoFocus>
            ✕
          </button>
        </header>
        {previa.estado === 'cargando' && <p className="vd-vacio">Montando el tramo con sus capas y la voz…</p>}
        {previa.estado === 'error' && (
          <p className="vd-error-linea" role="alert">
            {previa.error}
          </p>
        )}
        {url && <video className="vd-reproductor" src={url} controls autoPlay />}
        {previa.datos?.avisos.length ? (
          <ul className="vd-avisos">
            {previa.datos.avisos.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  )
}
