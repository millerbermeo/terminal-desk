import { useEffect, useState } from 'react'
import { Markdown } from '../components/Markdown'

export const EXT_IMAGEN = /\.(png|jpe?g|gif|webp|bmp|ico|avif|svg)$/i
export const EXT_MARKDOWN = /\.(md|markdown|mdx)$/i

interface Props {
  proyectoId: string
  ruta: string
  /** Texto en vivo del archivo (Markdown); undefined para imágenes. */
  texto?: string
}

const tamano = (b: number): string => (b < 1024 ? `${b} B` : b < 1024 * 1024 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`)

/** Vista previa de Markdown (se actualiza mientras se escribe) o de una imagen (con zoom y fondo a cuadros). */
export function VistaPrevia({ proyectoId, ruta, texto }: Props) {
  const imagen = EXT_IMAGEN.test(ruta)
  const [img, setImg] = useState<{ url: string; bytes: number } | { error: string } | null>(null)
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null)
  const [zoom, setZoom] = useState<number | null>(null) // null = ajustar a la ventana

  useEffect(() => {
    if (!imagen) return
    let vigente = true
    setImg(null)
    setDims(null)
    window.api.archivos
      .leerImagen(proyectoId, ruta)
      .then((r) => vigente && setImg(r.ok ? { url: r.url, bytes: r.bytes } : { error: r.motivo === 'demasiado-grande' ? 'La imagen pasa de 10 MB.' : r.motivo === 'no-existe' ? 'La imagen ya no existe.' : 'No es una imagen.' }))
      .catch((e: Error) => vigente && setImg({ error: e.message }))
    return () => {
      vigente = false
    }
  }, [imagen, proyectoId, ruta])

  if (!imagen) {
    return (
      <div className="ed-previa ed-previa-md">
        <div className="md ed-previa-doc">
          <Markdown texto={texto ?? ''} />
        </div>
      </div>
    )
  }
  return (
    <div className="ed-previa ed-previa-img">
      {!img && <div className="ed-previa-nota">Cargando…</div>}
      {img && 'error' in img && <div className="ed-previa-nota">{img.error}</div>}
      {img && 'url' in img && (
        <>
          <div className="ed-previa-lienzo" onDoubleClick={() => setZoom((z) => (z === null ? 1 : null))}>
            <img
              src={img.url}
              alt={ruta}
              draggable={false}
              onLoad={(e) => setDims({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
              style={zoom === null ? { maxWidth: '100%', maxHeight: '100%' } : dims ? { width: dims.w * zoom, height: dims.h * zoom, maxWidth: 'none' } : undefined}
            />
          </div>
          <div className="ed-previa-pie">
            {dims && <span>{dims.w} × {dims.h}</span>}
            <span>{tamano(img.bytes)}</span>
            <span className="ag-espacio" />
            <button onClick={() => setZoom((z) => Math.max(0.1, (z ?? 1) / 1.25))} aria-label="Alejar">−</button>
            <button onClick={() => setZoom(null)} className={zoom === null ? 'on' : undefined}>Ajustar</button>
            <button onClick={() => setZoom(1)} className={zoom === 1 ? 'on' : undefined}>100 %</button>
            <button onClick={() => setZoom((z) => Math.min(16, (z ?? 1) * 1.25))} aria-label="Acercar">+</button>
          </div>
        </>
      )}
    </div>
  )
}
