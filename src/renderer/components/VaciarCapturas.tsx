import { useEffect, useState } from 'react'
import { ItemMenu } from './CompositorMenus'
import { IconoBasura } from './Iconos'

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
