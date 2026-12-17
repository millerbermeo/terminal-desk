import { useEffect, useState } from 'react'
import { tamanoTexto, type AjustesVideos as Ajustes, type EstadoCache, type EstadoKokoroLocal, type EstadoVoz } from '@shared/videos'
import { confirmar } from '../confirmar'
import { mensajeError, useVideos } from './almacen'
import { TEXTO_PRIVACIDAD_VOZ } from './util'

/** Etiqueta y color de cada fase de la voz Kokoro de este equipo. */
const FASES_KOKORO: Record<EstadoKokoroLocal['fase'], [string, string]> = {
  'no-disponible': ['No disponible en este sistema', 'error'],
  'sin-instalar': ['Sin instalar', 'tenue'],
  instalando: ['Instalando…', 'listo'],
  instalada: ['Instalada · se arranca al narrar', 'ok'],
  arrancando: ['Arrancando…', 'listo'],
  'en-marcha': ['En marcha', 'ok'],
  error: ['No se pudo instalar', 'error']
}

const REGIONES = ['eastus', 'eastus2', 'westus', 'westus2', 'westeurope', 'northeurope', 'francecentral', 'uksouth', 'brazilsouth', 'southcentralus', 'centralus', 'canadacentral', 'japaneast', 'southeastasia', 'australiaeast']

/** Ajustes del módulo: carpeta de exportación, caché, voz (Kokoro, Azure, privacidad, respaldo sin conexión), descarga al celular y licencias. */
export function AjustesVideos() {
  const { ajustes } = useVideos()
  const [voz, setVoz] = useState<EstadoVoz | null>(null)
  const [cache, setCache] = useState<EstadoCache | null>(null)
  const [clave, setClave] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [ok, setOk] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)

  useEffect(() => {
    window.api.videos.operar('voces', {}).then((r) => setVoz(r.estado)).catch((err) => setError(mensajeError(err)))
    window.api.videos.operar('cache', {}).then(setCache).catch((err) => setError(mensajeError(err)))
  }, [])

  // La voz Kokoro de este equipo cambia sola (se instala, arranca al narrar, se apaga sin uso): se sigue su estado, más a menudo
  // mientras se instala o arranca.
  const faseKokoro = voz?.kokoro.local?.fase
  useEffect(() => {
    if (!faseKokoro || faseKokoro === 'no-disponible') return
    const t = setInterval(
      () => {
        window.api.videos
          .operar('voces', {})
          .then((r) => setVoz(r.estado))
          .catch(() => undefined)
      },
      faseKokoro === 'instalando' || faseKokoro === 'arrancando' ? 1500 : 5000
    )
    return () => clearInterval(t)
  }, [faseKokoro])

  const kokoro = (accion: 'instalar' | 'cancelar' | 'quitar', exito?: string): Promise<void> => hacer(async () => setVoz(await window.api.videos.operar('kokoroLocal', { accion })), exito)

  const hacer = async (f: () => Promise<unknown>, exito?: string): Promise<void> => {
    setOcupado(true)
    setError(null)
    setOk(null)
    try {
      await f()
      if (exito) setOk(exito)
    } catch (err) {
      setError(mensajeError(err))
    } finally {
      setOcupado(false)
    }
  }
  const fijar = (cambio: Partial<Ajustes>): Promise<void> => hacer(() => window.api.videos.operar('fijarAjustes', cambio))

  if (!ajustes) return <p className="vd-vacio">Cargando…</p>

  return (
    <div className="vd-ajustes">
      {error && <p className="vd-error-linea" role="alert">{error}</p>}
      {ok && <p className="vd-mensaje ok" role="status">{ok}</p>}

      <section className="vd-bloque">
        <h4>Exportación</h4>
        <div className="vd-linea">
          <span className="vd-etiqueta">Carpeta</span>
          <code>{ajustes.carpetaExportacion || '«Odesk Code», dentro de la carpeta de videos del sistema (por defecto)'}</code>
          <span className="vd-espacio" />
          <button onClick={() => void hacer(() => window.api.videos.operar('elegirCarpetaExportacion', {}))} disabled={ocupado}>
            Cambiar…
          </button>
          {ajustes.carpetaExportacion && (
            <button onClick={() => void fijar({ carpetaExportacion: '' })} disabled={ocupado}>
              Por defecto
            </button>
          )}
          <button onClick={() => void hacer(() => window.api.videos.operar('abrirCarpeta', {}))}>Abrir</button>
        </div>
        <label className="vd-en-linea">
          Tope de descarga al celular
          <input type="number" min={10} max={4000} step={10} defaultValue={ajustes.descargaMovilMaxMb} onBlur={(e) => void fijar({ descargaMovilMaxMb: Math.max(10, Math.round(Number(e.target.value) || 300)) })} />
          MB
        </label>
      </section>

      <section className="vd-bloque">
        <h4>Caché</h4>
        <p className="ayuda">
          Voz sintetizada, capas y tramos ya montados: volver a exportar solo rehace lo que cambió. Al pasar del tope se borra lo más antiguo.
          {cache && <> Carpeta: <code>{cache.carpeta}</code></>}
        </p>
        {cache && (
          <div className="vd-progreso" role="meter" aria-valuemin={0} aria-valuemax={cache.maxBytes} aria-valuenow={cache.bytes} aria-label="Uso de la caché">
            <span style={{ width: `${Math.min(100, (cache.bytes / Math.max(1, cache.maxBytes)) * 100)}%` }} />
          </div>
        )}
        <div className="vd-linea">
          {cache && (
            <span className="ayuda">
              {tamanoTexto(cache.bytes)} de {tamanoTexto(cache.maxBytes)}
            </span>
          )}
          <label className="vd-en-linea">
            Tope
            <input type="number" min={1} max={500} step={1} defaultValue={Math.round(ajustes.cacheMaxMb / 1024)}
              onBlur={(e) => {
                // Vacío o no numérico: se conserva el tope actual; fuera de rango se acota. El campo muestra siempre lo que quedó guardado
                // (antes «0» guardaba 20 GB y el campo seguía en 0).
                const campo = e.currentTarget
                const n = Number(campo.value)
                const gb = campo.value.trim() !== '' && Number.isFinite(n) ? Math.min(500, Math.max(1, Math.round(n))) : Math.round(ajustes.cacheMaxMb / 1024)
                campo.value = String(gb)
                void fijar({ cacheMaxMb: gb * 1024 }).then(() => window.api.videos.operar('cache', {}).then(setCache))
              }}
            />
            GB
          </label>
          <span className="vd-espacio" />
          <button
            className="peligro"
            disabled={ocupado}
            onClick={() =>
              void (async () => {
                if (!(await confirmar({ titulo: 'Vaciar la caché de videos', texto: 'Se borran la voz, las capas y los tramos ya montados. Los clips grabados y las exportaciones no se tocan.\n\nLa próxima exportación tardará más.', etiqueta: 'Vaciar caché', tono: 'aviso' }))) return
                await hacer(async () => setCache(await window.api.videos.operar('vaciarCache', {})), 'Caché vaciada.')
              })()
            }
          >
            Vaciar caché
          </button>
        </div>
      </section>

      <section className="vd-bloque">
        <h4>Voz · Kokoro</h4>
        {voz?.kokoro.local ? (
          <KokoroEnEsteEquipo
            l={voz.kokoro.local}
            motivo={voz.kokoro.motivo}
            ocupado={ocupado}
            comprobar={() => void hacer(async () => setVoz((await window.api.videos.operar('voces', {})).estado))}
            accion={(a) => {
              if (a !== 'quitar') return void kokoro(a)
              void (async () => {
                const ok = await confirmar({
                  titulo: 'Quitar la voz Kokoro de este equipo',
                  texto: 'Se borra la instalación (Python, dependencias y modelo) y deja de instalarse sola. Los videos ya exportados no cambian.\n\nPara volver a narrar con Alex o Dora habrá que instalarla de nuevo.',
                  etiqueta: 'Quitar',
                  tono: 'aviso'
                })
                if (ok) await kokoro('quitar', 'Voz Kokoro quitada de este equipo.')
              })()
            }}
          />
        ) : (
          <>
        <p className="ayuda">
          Voces Alex (hombre, la de los videos nuevos) y Dora (mujer) con Kokoro-82M, en un servicio propio (Kokoro-FastAPI), normalmente en Docker en este equipo: así el
          texto no sale de aquí. Dirección: variable de entorno <code>KOKORO_URL</code> (por defecto <code>http://127.0.0.1:8880</code>); si el servicio pide clave
          (<code>API_KEYS</code>), <code>KOKORO_API_KEY</code>. Al cambiarlas hay que reiniciar Odesk.
        </p>
        <div className="vd-linea">
          <span className={`vd-estado ${!voz ? 'tenue' : voz.kokoro.responde && !voz.kokoro.motivo ? 'ok' : 'error'}`}>
            {!voz ? 'Comprobando…' : voz.kokoro.responde ? (voz.kokoro.motivo ? 'Responde, con avisos' : 'Responde') : 'No responde'}
          </span>
          {voz && <code>{voz.kokoro.url}</code>}
          {voz?.kokoro.externo && <span className="vd-estado listo">En otra máquina: envía el texto</span>}
          <button type="button" disabled={ocupado} onClick={() => void hacer(async () => setVoz((await window.api.videos.operar('voces', {})).estado))}>
            Comprobar
          </button>
        </div>
        {voz?.kokoro.motivo && <p className="vd-error-linea">{voz.kokoro.motivo}</p>}
        <p className="ayuda">
          Para tenerlo en este equipo: <code>docker run -d --name kokoro --restart unless-stopped -p 127.0.0.1:8880:8880 ghcr.io/remsky/kokoro-fastapi-cpu:latest</code>. La parte{' '}
          <code>127.0.0.1:</code> hace que solo lo vea este equipo, no la red.
        </p>
          </>
        )}
      </section>

      <section className="vd-bloque">
        <h4>Voz en línea · Azure Speech</h4>
        <p className="ayuda">
          Voces neuronales de Microsoft (Jorge, Dalia, Álvaro…). Hace falta una clave propia de un recurso «Speech» de Azure: el plan gratuito F0
          incluye 500 000 caracteres al mes. La clave se guarda cifrada con el llavero del sistema.
        </p>
        <div className="vd-linea">
          <span className={`vd-estado ${voz?.azure.clave ? 'ok' : 'tenue'}`}>{voz?.azure.clave ? 'Clave configurada' : 'Sin clave'}</span>
          <label className="vd-en-linea">
            Región
            <select value={voz?.azure.region ?? ajustes.azureRegion} onChange={(e) => void hacer(async () => setVoz(await window.api.videos.operar('vozClave', { region: e.target.value })))}>
              {!REGIONES.includes(voz?.azure.region ?? ajustes.azureRegion) && <option>{voz?.azure.region ?? ajustes.azureRegion}</option>}
              {REGIONES.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </label>
        </div>
        <form
          className="vd-linea"
          onSubmit={(e) => {
            e.preventDefault()
            if (!clave.trim()) return
            void hacer(async () => {
              setVoz(await window.api.videos.operar('vozClave', { clave: clave.trim() }))
              setClave('')
            }, 'Clave guardada.')
          }}
        >
          <input type="password" className="vd-crece" value={clave} onChange={(e) => setClave(e.target.value)} placeholder={voz?.azure.clave ? 'Pegar otra clave para cambiarla' : 'Clave del recurso Speech'} autoComplete="off" spellCheck={false} aria-label="Clave de Azure Speech" />
          <button type="submit" className="primario" disabled={!clave.trim() || ocupado}>
            Guardar clave
          </button>
          {voz?.azure.clave && (
            <button type="button" className="peligro" onClick={() => void hacer(async () => setVoz(await window.api.videos.operar('vozClave', { clave: null })), 'Clave quitada.')}>
              Quitar
            </button>
          )}
        </form>
        <div className="vd-privacidad">
          <strong>Privacidad</strong>
          {TEXTO_PRIVACIDAD_VOZ.split('\n\n').map((p) => (
            <p key={p} className="ayuda">
              {p}
            </p>
          ))}
          <label className="vd-en-linea">
            <input type="checkbox" checked={ajustes.envioExternoAceptado} onChange={(e) => void hacer(() => window.api.videos.operar('aceptarEnvioExterno', { aceptar: e.target.checked }))} />
            Acepto enviar el texto de la narración fuera de este equipo (Azure Speech, o Kokoro en otra máquina)
          </label>
        </div>
      </section>

      <section className="vd-bloque">
        <h4>Voz sin conexión · piper</h4>
        <p className="ayuda">
          Funciona en este equipo sin enviar nada. El programa (~25 MB) y cada voz (~60 MB) se descargan la primera vez que se usan y se comprueban con su huella SHA-256.
        </p>
        <div className="vd-linea">
          <span className={`vd-estado ${voz?.piper.binario ? 'ok' : 'tenue'}`}>{voz?.piper.binario ? 'Instalado' : 'Se descarga al primer uso'}</span>
          {voz?.piper.voces.length ? <span className="ayuda">Voces: {voz.piper.voces.join(', ')}</span> : null}
        </div>
        <label className="vd-en-linea">
          <input type="checkbox" checked={ajustes.respaldoSinConexion} onChange={(e) => void fijar({ respaldoSinConexion: e.target.checked })} />
          Si la voz en línea falla, usar piper (avisando del cambio)
        </label>
      </section>

      <section className="vd-bloque">
        <h4>Licencias</h4>
        <p className="ayuda">
          El montaje usa <strong>FFmpeg</strong> (licencia GPL v3, compilación de ffmpeg-static) como programa aparte: Odesk lo ejecuta, no lo enlaza. Detalles y código fuente en
          Ajustes → Acerca de.
        </p>
      </section>
    </div>
  )
}

/** La voz Kokoro que instala y arranca Odesk en este equipo (sin `KOKORO_URL`): estado, avance y botones. */
function KokoroEnEsteEquipo({ l, motivo, ocupado, comprobar, accion }: { l: EstadoKokoroLocal; motivo?: string; ocupado: boolean; comprobar: () => void; accion: (a: 'instalar' | 'cancelar' | 'quitar') => void }) {
  const [etiqueta, clase] = FASES_KOKORO[l.fase]
  const pct = l.progreso !== undefined ? Math.round(l.progreso * 100) : undefined
  return (
    <>
      <p className="ayuda">
        Voces Alex (hombre, la de los videos nuevos) y Dora (mujer) con Kokoro-82M. Odesk la instala en este equipo sin Docker (unos 2 GB, una sola vez) y la pone al
        día con cada versión; se arranca sola al narrar, solo escucha dentro de este equipo y se apaga tras 10 minutos sin uso. El texto no sale de aquí.
      </p>
      <div className="vd-linea">
        <span className={`vd-estado ${clase}`}>
          {etiqueta}
          {l.fase === 'instalando' && pct !== undefined ? ` ${pct} %` : ''}
        </span>
        {l.bytes !== undefined && <span className="tenue">Ocupa {tamanoTexto(l.bytes)}</span>}
        <span className="vd-espacio" />
        {(l.fase === 'sin-instalar' || l.fase === 'error') && (
          <button type="button" className="primario" disabled={ocupado} onClick={() => accion('instalar')}>
            {l.fase === 'error' ? 'Reintentar' : 'Instalar'}
          </button>
        )}
        {l.fase === 'instalando' && !l.otroOdesk && (
          <button type="button" disabled={ocupado} onClick={() => accion('cancelar')}>
            Cancelar
          </button>
        )}
        {(l.fase === 'instalada' || l.fase === 'en-marcha') && (
          <button type="button" disabled={ocupado} onClick={() => accion('quitar')}>
            Quitar
          </button>
        )}
        <button type="button" disabled={ocupado} onClick={comprobar}>
          Comprobar
        </button>
      </div>
      {l.fase === 'instalando' && (
        <>
          <div className="vd-progreso" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? 0} aria-label="Instalación de la voz Kokoro">
            <span style={{ width: `${pct ?? 0}%` }} />
          </div>
          <p className="ayuda">
            {l.paso ?? 'Preparando'}
            {l.otroOdesk ? ' (la está instalando otro Odesk abierto en este equipo)' : ''}. Se puede seguir usando Odesk; si se cierra, continúa donde quedó.
          </p>
        </>
      )}
      {(l.motivo ?? motivo) && <p className="vd-error-linea">{l.motivo ?? motivo}</p>}
      {l.fase === 'sin-instalar' && !l.automatico && <p className="ayuda">No se instala sola porque se quitó; «Instalar» la vuelve a poner y a mantener al día.</p>}
      <p className="ayuda">
        Carpeta: <code>{l.carpeta}</code>. Para usar otro servicio Kokoro (Docker, otra máquina), define <code>KOKORO_URL</code> y reinicia Odesk.
      </p>
    </>
  )
}
