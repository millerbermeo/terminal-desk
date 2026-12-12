import type { ReactNode } from 'react'

/** Iconos propios de la cabecera del navegador (mismo trazo que `components/Iconos.tsx`). */
function I({ children, t = 16 }: { children: ReactNode; t?: number }) {
  return (
    <svg width={t} height={t} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  )
}

export const IcAtras = () => <I><path d="M19 12H5" /><path d="m12 19-7-7 7-7" /></I>
export const IcAdelante = () => <I><path d="M5 12h14" /><path d="m12 5 7 7-7 7" /></I>
export const IcMas = () => <I><path d="M12 5v14M5 12h14" /></I>
export const IcCerrar = ({ t = 14 }: { t?: number }) => <I t={t}><path d="M18 6 6 18M6 6l12 12" /></I>
export const IcCandado = () => <I t={13}><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></I>
export const IcAviso = () => <I t={13}><path d="M12 3 2 21h20z" /><path d="M12 10v4M12 17.5v.01" /></I>
export const IcCasa = () => <I t={13}><path d="m3 11 9-8 9 8" /><path d="M5 10v10h14V10" /></I>
export const IcDescarga = () => <I><path d="M12 4v11" /><path d="m7 10 5 5 5-5" /><path d="M5 20h14" /></I>
export const IcPuntos = () => <I><circle cx="12" cy="5" r="1.4" /><circle cx="12" cy="12" r="1.4" /><circle cx="12" cy="19" r="1.4" /></I>
export const IcCodigo = () => <I><path d="m16 18 6-6-6-6" /><path d="m8 6-6 6 6 6" /></I>
export const IcExterno = () => <I><path d="M14 4h6v6" /><path d="M20 4 10 14" /><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5" /></I>
export const IcArriba = () => <I t={14}><path d="m18 15-6-6-6 6" /></I>
export const IcAbajo = () => <I t={14}><path d="m6 9 6 6 6-6" /></I>
export const IcLupa = ({ t = 16 }: { t?: number }) => <I t={t}><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></I>
export const IcReloj = () => <I><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></I>
export const IcAltavoz = ({ silenciado }: { silenciado?: boolean }) => (
  <I t={13}>
    <path d="M11 5 6 9H3v6h3l5 4z" />
    {silenciado ? <path d="m22 9-6 6M16 9l6 6" /> : <path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" />}
  </I>
)
export const IcCarpeta = () => <I t={14}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></I>
export const IcPausa = () => <I t={14}><path d="M9 5v14M15 5v14" /></I>
export const IcPlay = () => <I t={14}><path d="m7 4 13 8-13 8z" /></I>
export const IcGlobo = ({ t = 14 }: { t?: number }) => (
  <I t={t}><circle cx="12" cy="12" r="9" /><path d="M3 12h18" /><path d="M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" /></I>
)
