import type { ReactNode, SVGProps } from 'react'

function Icono({ children, ...p }: SVGProps<SVGSVGElement> & { children: ReactNode }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...p}>
      {children}
    </svg>
  )
}

export const IconoCarpeta = () => (
  <Icono><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></Icono>
)
export const IconoTareas = () => (
  <Icono><rect x="3" y="4" width="18" height="16" rx="2" /><path d="m8 12 3 3 5-6" /></Icono>
)
export const IconoChat = () => (
  <Icono><path d="M21 12a8 8 0 0 1-11.5 7.2L4 20l1-4.3A8 8 0 1 1 21 12z" /></Icono>
)
export const IconoMas = () => (
  <Icono><path d="M12 5v14M5 12h14" /></Icono>
)
export const IconoEngranaje = () => (
  <Icono>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h0a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5h0a1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v0a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
  </Icono>
)
export const IconoCandado = () => (
  <Icono><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></Icono>
)
export const IconoTerminal = () => (
  <Icono><path d="m4 17 6-6-6-6M12 19h8" /></Icono>
)
export const IconoRejilla = () => (
  <Icono><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></Icono>
)
export const IconoPestanas = () => (
  <Icono><path d="M3 8a2 2 0 0 1 2-2h4l1 2h9a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></Icono>
)
export const IconoCerrar = () => (
  <Icono width={14} height={14}><path d="M18 6 6 18M6 6l12 12" /></Icono>
)
export const IconoCheck = () => (
  <Icono width={14} height={14}><path d="M20 6 9 17l-5-5" /></Icono>
)
export const IconoChevron = () => (
  <Icono width={14} height={14}><path d="m9 6 6 6-6 6" /></Icono>
)
export const IconoBasura = () => (
  <Icono width={14} height={14}><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6" /></Icono>
)
export const IconoAbrirTodas = () => (
  <Icono width={14} height={14}><path d="m5 4 14 8-14 8z" /></Icono>
)
export const IconoDetener = () => (
  <Icono width={14} height={14}><rect x="6" y="6" width="12" height="12" rx="1.5" /></Icono>
)
export const IconoChispa = () => (
  <Icono width={14} height={14}><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9zM19 16l.7 1.8L21.5 18.5l-1.8.7L19 21l-.7-1.8-1.8-.7 1.8-.7z" /></Icono>
)
export const IconoLapiz = () => (
  <Icono width={14} height={14}><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></Icono>
)
export const IconoReiniciar = () => (
  <Icono width={14} height={14}><path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5" /></Icono>
)
export const IconoVentana = () => (
  <Icono width={14} height={14}><path d="M15 3h6v6M10 14 21 3M18 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5" /></Icono>
)
export const IconoCopiar = () => (
  <Icono width={14} height={14}><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></Icono>
)
export const IconoPegar = () => (
  <Icono width={14} height={14}><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" /><rect x="8" y="2" width="8" height="4" rx="1" /></Icono>
)
export const IconoSeleccionar = () => (
  <Icono width={14} height={14}><path d="M4 4h4M4 4v4M20 4h-4M20 4v4M4 20h4M4 20v-4M20 20h-4M20 20v-4M9 12h6" /></Icono>
)
export const IconoLimpiar = () => (
  <Icono width={14} height={14}><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" /></Icono>
)
export const IconoVolver = () => (
  <Icono width={14} height={14}><path d="M9 14 4 9l5-5M4 9h11a5 5 0 0 1 5 5v6" /></Icono>
)
export const IconoAgente = () => (
  <Icono><rect x="4" y="8" width="16" height="12" rx="3" /><path d="M12 8V4M9 14h.01M15 14h.01M2 14h2M20 14h2" /><circle cx="12" cy="3" r="1" /></Icono>
)

export const IconoActividad = () => (
  <Icono><path d="M22 12h-4l-3 9L9 3l-3 9H2" /></Icono>
)
export const IconoCerebro = () => (
  <Icono><path d="M9.5 3a3 3 0 0 0-3 3 3 3 0 0 0-2.5 4.6A3.5 3.5 0 0 0 6 17a3 3 0 0 0 3.5 3 2.5 2.5 0 0 0 2.5-2.5v-13A2.5 2.5 0 0 0 9.5 3zM14.5 3a3 3 0 0 1 3 3 3 3 0 0 1 2.5 4.6A3.5 3.5 0 0 1 18 17a3 3 0 0 1-3.5 3 2.5 2.5 0 0 1-2.5-2.5" /></Icono>
)
export const IconoRama = () => (
  <Icono><circle cx="6" cy="5" r="2" /><circle cx="6" cy="19" r="2" /><circle cx="18" cy="8" r="2" /><path d="M6 7v10M18 10c0 4-6 3-12 7" /></Icono>
)
export const IconoRayo = () => (
  <Icono><path d="M13 2 3 14h8l-1 8 10-12h-8z" /></Icono>
)
export const IconoEscudo = () => (
  <Icono><path d="M12 3 4 6v6c0 5 3.4 8.4 8 9 4.6-.6 8-4 8-9V6z" /><path d="m9 12 2 2 4-4" /></Icono>
)
export const IconoArchivo = () => (
  <Icono><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5M9 13h6M9 17h4" /></Icono>
)
export const IconoReloj = () => (
  <Icono><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></Icono>
)
export const IconoServidor = () => (
  <Icono><rect x="3" y="4" width="18" height="7" rx="2" /><rect x="3" y="13" width="18" height="7" rx="2" /><path d="M7 7.5h.01M7 16.5h.01" /></Icono>
)
export const IconoBuscar = () => (
  <Icono><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></Icono>
)
export const IconoEvals = () => (
  <Icono><path d="M9 11l3 3 8-8" /><path d="M20 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9" /></Icono>
)

export const IconoApi = () => (
  <Icono><path d="M4 8h6M4 16h6M14 6l6 6-6 6" /><circle cx="7" cy="12" r="1.5" /></Icono>
)
export const IconoGlobo = () => (
  <Icono><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3 3.2 3 14.8 0 18M12 3c-3 3.2-3 14.8 0 18" /></Icono>
)
export const IconoAlerta = () => (
  <Icono width={22} height={22}><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01" /></Icono>
)
export const IconoInfo = () => (
  <Icono width={22} height={22}><circle cx="12" cy="12" r="10" /><path d="M12 16v-4M12 8h.01" /></Icono>
)
export const IconoLibro = () => (
  <Icono><path d="M4 5a2 2 0 0 1 2-2h5v18H6a2 2 0 0 1-2-2zM11 3h7a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-7" /></Icono>
)
export const IconoTeclado = () => (
  <Icono><rect x="2" y="6" width="20" height="12" rx="2" /><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10" /></Icono>
)
export const IconoUsuario = () => (
  <Icono><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></Icono>
)
export const IconoPanelLateral = () => (
  <Icono><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /></Icono>
)
export const IconoNube = () => (
  <Icono><path d="M7 18a4 4 0 0 1-.6-7.96A6 6 0 0 1 18 9.5a4.5 4.5 0 0 1-.5 8.5z" /><path d="M12 11v6m0 0-2.5-2.5M12 17l2.5-2.5" /></Icono>
)
export const IconoMonitor = () => (
  <Icono><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></Icono>
)
export const IconoGitHub = () => (
  <Icono>
    <path d="M9 19c-4.3 1.4-4.3-2.5-6-3m12 5v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12.3 12.3 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21" />
  </Icono>
)
export const IconoCarpetaAbierta = () => (
  <Icono><path d="M3 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v1" /><path d="M3 17V9h16.5a1.5 1.5 0 0 1 1.4 2l-2 6a2 2 0 0 1-1.9 1.5H5a2 2 0 0 1-2-2z" /></Icono>
)
export const IconoArchivoNuevo = () => (
  <Icono><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5M12 11v6M9 14h6" /></Icono>
)
export const IconoCarpetaNueva = () => (
  <Icono><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><path d="M12 10v6M9 13h6" /></Icono>
)
export const IconoPlegar = () => (
  <Icono><path d="m7 20 5-5 5 5M7 4l5 5 5-5" /></Icono>
)
export const IconoClip = () => (
  <Icono><path d="m21 12-8.5 8.5a5 5 0 0 1-7-7L14 5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.4a1.7 1.7 0 0 1-2.4-2.4L15.5 8" /></Icono>
)
export const IconoImagen = () => (
  <Icono><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="1.6" /><path d="m21 16-4.5-4.5L8 20" /></Icono>
)
export const IconoEstrella = ({ llena = false }: { llena?: boolean }) => (
  <Icono fill={llena ? 'currentColor' : 'none'}><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" /></Icono>
)
export const IconoCampana = () => (
  <Icono><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></Icono>
)
export const IconoCampanaTachada = () => (
  <Icono><path d="M8.7 3A6 6 0 0 1 18 8a21.3 21.3 0 0 0 .6 5" /><path d="M17 17H3s3-2 3-9a4.67 4.67 0 0 1 .3-1.7" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /><path d="m2 2 20 20" /></Icono>
)

export const IconoInicio = () => (
  <Icono><path d="M3 11.5 12 4l9 7.5" /><path d="M5 10v9a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1v-9" /></Icono>
)
export const IconoNota = () => (
  <Icono><path d="M5 3h14a2 2 0 0 1 2 2v9l-7 7H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" /><path d="M14 21v-5a2 2 0 0 1 2-2h5M7 8h10M7 12h6" /></Icono>
)
export const IconoCelular = () => (
  <Icono><rect x="7" y="2.5" width="10" height="19" rx="2.5" /><path d="M11 18.5h2" /></Icono>
)
