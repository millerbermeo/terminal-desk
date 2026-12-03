import { useCallback, useEffect, useMemo, useState } from 'react'
import { tamanoTexto, type Compilacion, type DispositivoInstalable, type ResultadoInstalar } from '@shared/compilaciones'
import { confirmar } from '../confirmar'
import { Esqueletos } from '../components/Cargando'
import { EstadoVacio } from '../components/EstadoVacio'
import { IconoCelular, IconoReiniciar } from '../components/Iconos'
import { useCompilaciones } from './almacen'
import { IconoAndroid, IconoApple, IconoInstalar, IconoSimulador } from './Iconos'
import { descripcion, fechaCorta, versionTexto } from './util'

const CONEXION: Record<DispositivoInstalable['conexion'], string> = { usb: 'USB', wifi: 'Wi-Fi', emulador: 'Emulador', simulador: 'Simulador', dispositivo: 'Dispositivo' }

/**
 * Dispositivos: teléfonos Android (USB, Wi-Fi, emuladores) por adb y, en macOS, simuladores y dispositivos iOS. Instala el artefacto
 * elegido (APK directo, AAB con bundletool, .app en el simulador), lo abre si se pide y, si hay conflicto de firma, ofrece desinstalar la
 * versión anterior con confirmación.
 */
export function Dispositivos({ compilacionInicial, visible }: { compilacionInicial?: string; visible: boolean }) {
  const { compilaciones } = useCompilaciones()
  const instalables = useMemo(() => compilaciones.filter((c) => c.estado === 'exito' && c.artefacto && !c.artefacto.borrado && c.config.formato !== 'ios-tienda'), [compilaciones])
  const [elegida, setElegida] = useState<string>(compilacionInicial ?? instalables[0]?.id ?? '')
  const [lista, setLista] = useState<{ dispositivos: DispositivoInstalable[]; ayuda?: string } | null>(null)
  const [abrir, setAbrir] = useState(true)
  const [instalando, setInstalando] = useState<string | null>(null)
  const [resultado, setResultado] = useState<(ResultadoInstalar & { serie: string }) | null>(null)
  const [error, setError] = useState('')
  const c: Compilacion | undefined = instalables.find((x) => x.id === elegida)

  useEffect(() => {
    if (compilacionInicial) setElegida(compilacionInicial)
  }, [compilacionInicial])
  useEffect(() => {
    if (!elegida && instalables[0]) setElegida(instalables[0].id)
  }, [elegida, instalables])

  const refrescar = useCallback(async (): Promise<void> => {
    try {
      setLista(await window.api.compilaciones.operar('dispositivos', {}))
      setError('')
    } catch (err) {
      setError((err as Error).message)
    }
  }, [])

  // Se refresca cada 5 s mientras la pestaña está a la vista (conectar o autorizar un teléfono se ve solo).
  useEffect(() => {
    if (!visible) return
    void refrescar()
    const t = setInterval(() => void refrescar(), 5000)
    return () => clearInterval(t)
  }, [visible, refrescar])

  const instalar = async (d: DispositivoInstalable, desinstalarAntes = false): Promise<void> => {
    if (!c) return
    setInstalando(d.serie)
    setResultado(null)
    try {
      const r = await window.api.compilaciones.operar('instalar', { id: c.id, dispositivo: d.serie, abrir, desinstalarAntes })
      setResultado({ ...r, serie: d.serie })
      if (!r.ok && r.codigo === 'conflicto-firma') {
        const ok = await confirmar({
          titulo: 'Desinstalar la versión anterior',
          texto: `${r.mensaje}\n\nSe borrarán los datos de ${r.paquete ?? 'la app'} en ${d.nombre} (sesión, caché, archivos locales).`,
          etiqueta: 'Desinstalar e instalar',
          tono: 'peligro'
        })
        if (ok) await instalar(d, true)
      }
    } catch (err) {
      setResultado({ ok: false, mensaje: (err as Error).message, serie: d.serie })
    } finally {
      setInstalando(null)
    }
  }

  const compatibles = (lista?.dispositivos ?? []).filter((d) => !c || d.plataforma === c.config.plataforma)

  return (
    <div className="cmp-dispositivos">
      <section className="cmp-paso">
        <header>
          <h3>Qué instalar</h3>
        </header>
        {instalables.length ? (
          <>
            <select className="cmp-select" value={elegida} onChange={(e) => (setElegida(e.target.value), setResultado(null))} aria-label="Artefacto a instalar">
              {instalables.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.appNombre} · {descripcion(x)}
                  {versionTexto(x) ? ` · v${versionTexto(x)}` : ''} · {fechaCorta(x.creada)}
                </option>
              ))}
            </select>
            {c && (
              <p className="ayuda">
                {c.artefacto!.nombre} · {tamanoTexto(c.artefacto!.tamano)}
                {c.config.formato === 'aab' ? ' · el AAB se instala con bundletool (la primera vez se descarga, ~30 MB)' : ''}
              </p>
            )}
            <label className="cmp-linea">
              <label className="interruptor">
                <input type="checkbox" checked={abrir} onChange={(e) => setAbrir(e.target.checked)} aria-label="Abrir la app al terminar" />
                <span />
              </label>
              <span>Abrir la app al terminar</span>
            </label>
          </>
        ) : (
          <p className="ayuda">No hay artefactos instalables: compila primero un APK, AAB o una build de simulador.</p>
        )}
      </section>

      <section className="cmp-paso">
        <header>
          <h3>Dispositivos</h3>
          <span className="ag-espacio" />
          <button onClick={() => void refrescar()}>
            <IconoReiniciar /> Actualizar
          </button>
        </header>
        {error && <div className="vc-banner error">{error}</div>}
        {!lista && !error && <Esqueletos forma="filas" cuantos={3} texto="Buscando dispositivos…" />}
        {lista && !compatibles.length && <EstadoVacio icono={<IconoCelular />} titulo={c?.config.plataforma === 'ios' ? 'No hay simuladores ni iPhones' : 'No hay ningún teléfono Android conectado'} texto={lista.ayuda ?? 'Conecta un dispositivo o abre un emulador.'} variante="compacto" />}
        <ul className="cmp-dispositivos-lista">
          {compatibles.map((d) => (
            <li key={d.serie} className={d.listo ? '' : 'no-listo'}>
              <span className="cmp-fila-icono">{d.plataforma === 'android' ? <IconoAndroid /> : d.conexion === 'simulador' ? <IconoSimulador /> : <IconoApple />}</span>
              <div className="cmp-dispositivo-texto">
                <strong>{d.nombre}</strong>
                <span>
                  {CONEXION[d.conexion]} · {d.estado} · <code>{d.serie}</code>
                </span>
                {d.ayuda && <span className="cmp-dispositivo-ayuda">{d.ayuda}</span>}
                {resultado?.serie === d.serie && <span className={`chip ${resultado.ok ? 'chip-ok' : 'chip-aviso'}`}>{resultado.mensaje}</span>}
              </div>
              <span className="ag-espacio" />
              <button className="primario" onClick={() => void instalar(d)} disabled={!c || !d.listo || instalando !== null}>
                {instalando === d.serie ? <span className="spinner" /> : <IconoInstalar />} Instalar
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
