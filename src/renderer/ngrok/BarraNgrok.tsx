import { useState } from 'react'
import { claveServicio } from '@shared/ngrok'
import { IconoCopiar, IconoDetener, IconoGlobo } from '../components/Iconos'
import { ETIQUETA_TUNEL, useNgrok } from './almacen'

interface Props {
  proyectoId: string
  comandoId: string
  /** El servicio está listo: solo entonces se puede publicar a mano. */
  enMarcha: boolean
}

const limpiar = (m: string): string => m.replace(/^Error invoking remote method '[^']+': (Error: )?/, '').replace(/^ngrok: /, '')

/** Túnel de ngrok de un servicio (sección «Servicios»): la URL pública con copiar y abrir, y cortar o publicar a mano. */
export function BarraNgrok({ proyectoId, comandoId, enMarcha }: Props) {
  const { tuneles, ajustes } = useNgrok()
  const t = tuneles[claveServicio(proyectoId, comandoId)]
  const ajuste = ajustes[proyectoId]?.[comandoId]
  const [error, setError] = useState('')
  const [copiado, setCopiado] = useState(false)
  if (!t && !ajuste) return null

  const intentar = async (f: () => Promise<void>): Promise<void> => {
    setError('')
    try {
      await f()
    } catch (e) {
      setError(limpiar((e as Error).message))
    }
  }
  const publicar = (): Promise<void> =>
    intentar(async () => {
      const r = await window.api.ngrok.operar('abrir', { proyectoId, comandoId })
      if (!r.ok && r.mensaje !== 'Cancelado') setError(r.mensaje)
    })
  const cortar = (): Promise<void> => intentar(async () => void (await window.api.ngrok.operar('cerrar', { proyectoId, comandoId })))
  const copiar = async (url: string): Promise<void> => {
    await navigator.clipboard.writeText(url)
    setCopiado(true)
    setTimeout(() => setCopiado(false), 1500)
  }

  const publicado = !!t?.url && (t.estado === 'abierto' || t.estado === 'reconectando')
  const mensaje = t && t.estado !== 'abierto' ? (t.mensaje ?? error) : error
  return (
    <div className={`ngrok-barra est-${t?.estado ?? 'sin'}`} aria-label="Túnel de ngrok" data-testid="ngrok-barra">
      <IconoGlobo />
      {publicado ? (
        <>
          <a className="ngrok-url mono" href={t.url} target="_blank" rel="noreferrer" title="Abrir en el navegador">{t.url}</a>
          <button className="icono" onClick={() => void copiar(t.url!)} title="Copiar la URL pública" aria-label="Copiar la URL pública"><IconoCopiar /></button>
          {copiado && <span className="ngrok-texto">Copiada</span>}
        </>
      ) : (
        <span className="ngrok-texto">{t ? ETIQUETA_TUNEL[t.estado] : ajuste?.exponer ? 'Se publica con ngrok al quedar en marcha' : 'Sin publicar en ngrok'}</span>
      )}
      {mensaje && <span className={`ngrok-msg${t?.estado === 'error' || error ? ' error' : ''}`} role={t?.estado === 'error' || error ? 'alert' : undefined}>{mensaje}</span>}
      <div className="ngrok-acciones">
        {t && t.estado !== 'error' ? (
          <button onClick={() => void cortar()} title="Cerrar el túnel (el servicio sigue en marcha)"><IconoDetener /> Cortar</button>
        ) : (
          <button onClick={() => void publicar()} disabled={!ajuste || !enMarcha} title={!enMarcha ? 'El servicio no está en marcha' : 'Publicar este servicio en internet con ngrok'}>
            <IconoGlobo /> {t ? 'Reintentar' : 'Publicar'}
          </button>
        )}
      </div>
    </div>
  )
}
