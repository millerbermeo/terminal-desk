import { useCallback, useEffect, useState } from 'react'
import { NOMBRE_ORIGEN, PRESETS_WEB, duracionTexto, type ConfigOrigen, type OrigenesDisponibles, type PresetWeb, type TipoOrigen, type Video } from '@shared/videos'
import { IconoAndroid } from '../compilaciones/Iconos'
import { mensajeError, useVideos } from './almacen'

const ORIGENES: { tipo: Exclude<TipoOrigen, 'ios'>; detalle: string }[] = [
  { tipo: 'android', detalle: 'Cualquier app del celular por USB (adb). Los toques se resaltan solos.' },
  { tipo: 'web', detalle: 'Cualquier URL en el navegador de Odesk, con tamaño de escritorio, tablet o celular.' },
  { tipo: 'escritorio', detalle: 'Toda la pantalla o una ventana. Los clics se registran donde el sistema lo permite.' },
  { tipo: 'archivo', detalle: 'Un video que ya tienes: MP4, MKV o MOV.' }
]

/** Grabar un clip nuevo para este video desde uno de los cuatro orígenes, o importarlo. */
export function Grabar({ video, onClip }: { video: Video; onClip(v: Video): void }) {
  const { grabacion } = useVideos()
  const [tipo, setTipo] = useState<Exclude<TipoOrigen, 'ios'>>('android')
  const [origenes, setOrigenes] = useState<OrigenesDisponibles | null>(null)
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [serie, setSerie] = useState('')
  const [url, setUrl] = useState('http://localhost:3000')
  const [preset, setPreset] = useState<PresetWeb>('escritorio')
  const [fuente, setFuente] = useState('')
  const [avisos, setAvisos] = useState<string[]>([])

  const cargar = useCallback(async (miniaturas: boolean) => {
    setCargando(true)
    try {
      const o = await window.api.videos.operar('origenes', { miniaturas })
      setOrigenes(o)
      setSerie((s) => s || o.android.dispositivos.find((d) => d.estado === 'listo')?.serie || '')
      setError(null)
    } catch (err) {
      setError(mensajeError(err))
    } finally {
      setCargando(false)
    }
  }, [])

  useEffect(() => {
    // Las miniaturas del escritorio solo al elegir ese origen: en Wayland cada listado abre el diálogo del sistema.
    void cargar(false)
  }, [cargar])

  const grabandoEste = grabacion?.videoId === video.id
  const grabandoOtro = !!grabacion && !grabandoEste
  // En Wayland no se listan fuentes (cada listado abre el selector del sistema): la persona elige en ese aviso al empezar. Antes el
  // botón «Empezar a grabar» quedaba desactivado para siempre porque no había ninguna fuente que marcar.
  const portal = origenes?.escritorio.sistema === 'wayland' && !origenes.escritorio.fuentes

  const iniciar = async (): Promise<void> => {
    let origen: ConfigOrigen
    if (tipo === 'android') origen = { tipo: 'android', ...(serie ? { serie } : {}) }
    else if (tipo === 'web') origen = { tipo: 'web', url: url.trim(), preset }
    else if (tipo === 'escritorio') origen = { tipo: 'escritorio', fuenteId: portal ? 'portal' : fuente }
    else return void importar()
    setOcupado(true)
    setError(null)
    setAvisos([])
    try {
      await window.api.videos.operar('grabarIniciar', { id: video.id, origen })
    } catch (err) {
      setError(mensajeError(err))
    } finally {
      setOcupado(false)
    }
  }

  const detener = async (descartar = false): Promise<void> => {
    setOcupado(true)
    try {
      const r = await window.api.videos.operar('grabarDetener', { id: video.id, descartar })
      if (r.clip) {
        setAvisos(r.clip.avisos)
        onClip(r.video)
      }
    } catch (err) {
      setError(mensajeError(err))
    } finally {
      setOcupado(false)
    }
  }

  const importar = async (): Promise<void> => {
    setOcupado(true)
    setError(null)
    try {
      const r = await window.api.videos.operar('importar', { id: video.id })
      if (r.clip) {
        setAvisos(r.clip.avisos)
        onClip(r.video)
      }
    } catch (err) {
      setError(mensajeError(err))
    } finally {
      setOcupado(false)
    }
  }

  const marcar = async (): Promise<void> => {
    try {
      await window.api.videos.operar('marcar', {})
    } catch (err) {
      setError(mensajeError(err))
    }
  }

  if (grabandoEste && grabacion)
    return (
      <div className="vd-grabacion-viva" role="region" aria-label="Grabación en curso">
        <div className="vd-rec-cab">
          <span className="vd-punto-rec grande" aria-hidden="true" />
          <div>
            <strong>Grabando · {NOMBRE_ORIGEN[grabacion.origen]}</strong>
            <span className="ayuda">{grabacion.descripcion}</span>
          </div>
          <Cronometro desde={grabacion.inicio} />
        </div>
        <dl className="vd-datos">
          <div>
            <dt>Eventos</dt>
            <dd>{grabacion.eventos}</dd>
          </div>
          <div>
            <dt>Marcadores</dt>
            <dd>{grabacion.marcadores}</dd>
          </div>
          {grabacion.partes > 1 && (
            <div>
              <dt>Partes</dt>
              <dd>{grabacion.partes}</dd>
            </div>
          )}
        </dl>
        {grabacion.aviso && (
          <p className="vd-mensaje aviso" role="alert">
            {grabacion.aviso}
          </p>
        )}
        <p className="ayuda">
          Lo que escribas en un campo de contraseña o con el valor de una credencial de prueba se marca y se difumina al montar. Para separar
          momentos del guion pon un marcador (también con Ctrl+Alt+M en el escritorio).
        </p>
        <div className="vd-linea">
          <button onClick={() => void marcar()} disabled={ocupado}>
            ⚑ Marcador
          </button>
          <span className="vd-espacio" />
          <button onClick={() => void detener(true)} disabled={ocupado}>
            Descartar
          </button>
          <button className="primario" onClick={() => void detener()} disabled={ocupado}>
            {ocupado ? 'Guardando el clip…' : '■ Detener y guardar'}
          </button>
        </div>
        {error && <p className="vd-error-linea" role="alert">{error}</p>}
      </div>
    )

  const a = origenes?.android
  const esc = origenes?.escritorio
  const puede =
    !grabandoOtro &&
    !ocupado &&
    (tipo === 'archivo' ||
      (tipo === 'android' && !!a?.dispositivos.some((d) => d.estado === 'listo' && (!serie || d.serie === serie))) ||
      (tipo === 'web' && /^https?:\/\/\S+$/i.test(url.trim())) ||
      (tipo === 'escritorio' && (portal || !!fuente)))

  return (
    <div className="vd-grabar">
      {grabandoOtro && <p className="vd-mensaje aviso">Hay otra grabación en marcha ({grabacion?.descripcion}). Detenla antes de grabar aquí.</p>}
      <div className="vd-origenes" role="radiogroup" aria-label="Origen de la grabación">
        {ORIGENES.map((o) => (
          <button
            key={o.tipo}
            role="radio"
            aria-checked={tipo === o.tipo}
            className={`cmp-tarjeta${tipo === o.tipo ? ' on' : ''}`}
            onClick={() => {
              setTipo(o.tipo)
              if (o.tipo === 'escritorio' && !esc?.fuentes) void cargar(true)
            }}
          >
            <span className="cmp-tarjeta-icono">{o.tipo === 'android' ? <IconoAndroid tam={20} /> : <span aria-hidden="true">{o.tipo === 'web' ? '🌐' : o.tipo === 'escritorio' ? '🖥' : '📁'}</span>}</span>
            <span className="cmp-tarjeta-texto">
              <span className="cmp-tarjeta-titulo">{NOMBRE_ORIGEN[o.tipo]}</span>
              <span className="cmp-tarjeta-detalle">{o.detalle}</span>
            </span>
          </button>
        ))}
      </div>

      <section className="vd-bloque">
        {tipo === 'android' && (
          <>
            <div className="vd-linea">
              <h4>Celular</h4>
              <span className="vd-espacio" />
              <button onClick={() => void cargar(false)} disabled={cargando}>
                {cargando ? 'Buscando…' : 'Buscar de nuevo'}
              </button>
            </div>
            {a?.error && <p className="vd-mensaje aviso">{a.error}</p>}
            {a && !a.dispositivos.length && !a.error && (
              <div className="vd-vacio">
                <p>No hay ningún celular conectado.</p>
                <p className="ayuda">Conéctalo por USB con la depuración USB activada y acepta la huella del equipo en el teléfono.</p>
              </div>
            )}
            <ul className="vd-dispositivos">
              {a?.dispositivos.map((d) => (
                <li key={d.serie}>
                  <label className={`vd-dispositivo${d.estado !== 'listo' ? ' no' : ''}`}>
                    <input type="radio" name="serie" checked={serie === d.serie} disabled={d.estado !== 'listo'} onChange={() => setSerie(d.serie)} />
                    <span>
                      <strong>{d.modelo || d.serie}</strong> <span className="ayuda">{d.serie}</span>
                      {d.ayuda && <span className="vd-aviso-chico">{d.ayuda}</span>}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            <p className="ayuda">Se activa «Mostrar toques» mientras se graba y se restaura al terminar. Cada 3 minutos se encadena otra parte sola.</p>
          </>
        )}
        {tipo === 'web' && (
          <>
            <label>
              Dirección
              <input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" spellCheck={false} />
            </label>
            <div className="segmentado" role="radiogroup" aria-label="Tamaño de la ventana">
              {(Object.keys(PRESETS_WEB) as PresetWeb[]).map((p) => (
                <button key={p} role="radio" aria-checked={preset === p} className={preset === p ? 'on' : ''} onClick={() => setPreset(p)}>
                  {PRESETS_WEB[p].nombre}
                </button>
              ))}
            </div>
            <p className="ayuda">Se abre en el navegador integrado de Odesk. Los clics y lo que escribas en campos de contraseña se registran solos.</p>
          </>
        )}
        {tipo === 'escritorio' && (
          <>
            <div className="vd-linea">
              <h4>Pantalla o ventana</h4>
              <span className="vd-espacio" />
              <button onClick={() => void cargar(true)} disabled={cargando}>
                {cargando ? 'Buscando…' : 'Actualizar'}
              </button>
            </div>
            {esc?.nota && <p className="vd-mensaje aviso">{esc.nota}</p>}
            {esc?.clics === 'solo-marcadores' && <p className="ayuda">En este sistema los clics no se pueden leer: pon marcadores con Ctrl+Alt+M donde quieras resaltar algo.</p>}
            {portal && <p className="ayuda">En Wayland la pantalla o la ventana se eligen en el aviso del sistema que aparece al pulsar «Empezar a grabar».</p>}
            {esc?.fuentes && !esc.fuentes.length && <p className="vd-vacio">No hay pantallas ni ventanas para grabar.</p>}
            <div className="vd-fuentes" role="radiogroup" aria-label="Fuentes de escritorio">
              {esc?.fuentes?.map((f) => (
                <button key={f.id} role="radio" aria-checked={fuente === f.id} className={`vd-fuente${fuente === f.id ? ' on' : ''}`} onClick={() => setFuente(f.id)}>
                  {f.miniatura ? <img src={f.miniatura} alt="" /> : <span className="vd-miniatura-vacia" />}
                  <span>{f.tipo === 'pantalla' ? '🖥 ' : ''}{f.nombre}</span>
                </button>
              ))}
            </div>
          </>
        )}
        {tipo === 'archivo' && <p className="ayuda">Se copia y se convierte a fotogramas constantes; tu archivo original no se toca.</p>}
      </section>

      <div className="vd-linea">
        <span className="vd-espacio" />
        <button className="primario" onClick={() => void iniciar()} disabled={!puede}>
          {tipo === 'archivo' ? (ocupado ? 'Importando…' : 'Elegir archivo e importar…') : ocupado ? 'Empezando…' : '● Empezar a grabar'}
        </button>
      </div>
      {error && <p className="vd-error-linea" role="alert">{error}</p>}
      {avisos.length > 0 && (
        <ul className="vd-avisos">
          {avisos.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Cronometro({ desde }: { desde: number }) {
  const [ahora, setAhora] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setAhora(Date.now()), 500)
    return () => clearInterval(t)
  }, [])
  return <span className="vd-cronometro" aria-live="off">{duracionTexto(ahora - desde)}</span>
}
