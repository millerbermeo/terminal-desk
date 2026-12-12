import { useEffect, useState } from 'react'
import { ItemMenu } from './CompositorMenus'
import { IconoBasura, IconoGlobo } from './Iconos'
import { confirmar } from '../confirmar'
import type { ResumenSesionesNavegador } from '@shared/navegador'

const tamano = (b: number): string => (b < 1024 ? `${b} B` : b < 1024 * 1024 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} MB`)

/**
 * Entrada del menú «⋯»: vacía las capturas, snapshots y logs que dejó Playwright en esta conversación
 * (`~/.odesk-agent/navegador/<conversación>/salida/`; nunca toca el proyecto). Mide al abrirse el menú.
 */
export function ItemVaciarCapturas({ sesionId, indice }: { sesionId?: string; indice: number }): React.JSX.Element {
  const [bytes, setBytes] = useState<number | undefined>()
  const [liberado, setLiberado] = useState<number | undefined>()
  const [ocupado, setOcupado] = useState(false)
  useEffect(() => {
    if (!sesionId) return
    let vigente = true
    void window.api.core.navegadorSesion(sesionId).then((b) => vigente && setBytes(b), () => undefined)
    return () => {
      vigente = false
    }
  }, [sesionId])
  const vaciar = async (): Promise<void> => {
    if (!sesionId) return
    setOcupado(true)
    try {
      setLiberado(await window.api.core.navegadorSesion(sesionId, true))
      setBytes(0)
    } finally {
      setOcupado(false)
    }
  }
  const detalle =
    liberado !== undefined
      ? `Listo: liberados ${tamano(liberado)}`
      : bytes
        ? `${tamano(bytes)} del navegador de esta conversación (no toca el proyecto)`
        : 'No hay capturas del navegador en esta conversación'
  return <ItemMenu indice={indice} icono={<IconoBasura />} texto="Vaciar capturas" detalle={detalle} disabled={!sesionId || !bytes || ocupado} onClick={() => void vaciar()} />
}

/**
 * Entrada del menú «⋯»: sesiones (cookies) que el navegador de Playwright de la IA guarda entre conversaciones
 * (`~/.odesk-agent/navegador-ia/estado.json`). Clic = borrarlas o apagar el guardado, tras confirmar.
 */
export function ItemSesionesNavegador({ indice }: { indice: number }): React.JSX.Element {
  const [r, setR] = useState<ResumenSesionesNavegador | undefined>()
  const [ocupado, setOcupado] = useState(false)
  useEffect(() => {
    let vigente = true
    void window.api.core.navegadorSesiones().then((v) => vigente && setR(v), () => undefined)
    return () => {
      vigente = false
    }
  }, [])
  const gestionar = async (): Promise<void> => {
    if (!r) return
    setOcupado(true)
    try {
      if (!r.activo) {
        if (await confirmar({ titulo: 'Guardar sesiones del navegador de la IA', texto: 'Los inicios de sesión que se hagan en el navegador de Playwright se guardarán y las próximas conversaciones los tendrán.\n\nLa IA podrá usar esas cuentas: inicia sesión solo en las que quieras que maneje.', etiqueta: 'Guardar sesiones', tono: 'aviso' }))
          setR(await window.api.core.navegadorSesiones('activar'))
        return
      }
      if (!r.sitios.length) {
        if (await confirmar({ titulo: 'Dejar de guardar sesiones', texto: 'Cada conversación empezará con el navegador de la IA sin iniciar sesión en ningún sitio.', etiqueta: 'Dejar de guardar', tono: 'aviso' }))
          setR(await window.api.core.navegadorSesiones('desactivar'))
        return
      }
      const lista = r.sitios.slice(0, 12).join(', ') + (r.sitios.length > 12 ? ` y ${r.sitios.length - 12} más` : '')
      const borrar = await confirmar({
        titulo: 'Borrar sesiones del navegador de la IA',
        texto: `${r.sitios.length ? `Sitios con sesión guardada: ${lista}.` : 'No hay sesiones guardadas.'}\n\nLas conversaciones nuevas empezarán sin iniciar sesión. Un navegador que ya esté abierto conserva las suyas hasta cerrarse, pero no las vuelve a guardar.`,
        etiqueta: 'Borrar sesiones',
        tono: 'peligro'
      })
      if (borrar) setR(await window.api.core.navegadorSesiones('borrar'))
    } finally {
      setOcupado(false)
    }
  }
  const detalle = !r
    ? 'Cargando…'
    : !r.activo
      ? 'Apagado: cada conversación empieza sin sesiones'
      : r.sitios.length
        ? `Guardadas en ${r.sitios.length} ${r.sitios.length === 1 ? 'sitio' : 'sitios'}: ${r.sitios.slice(0, 3).join(', ')}${r.sitios.length > 3 ? '…' : ''}`
        : 'Se guardan al iniciar sesión en el navegador de la IA'
  return <ItemMenu indice={indice} icono={<IconoGlobo />} texto="Sesiones del navegador" detalle={detalle} disabled={!r || ocupado} onClick={() => void gestionar()} />
}
