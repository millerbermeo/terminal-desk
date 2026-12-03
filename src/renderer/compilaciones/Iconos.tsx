import type { ReactNode } from 'react'

/** Iconos propios del módulo Compilaciones (trazo como los de `components/Iconos.tsx`; tamaño libre para las tarjetas grandes). */
function Icono({ children, tam = 16 }: { children: ReactNode; tam?: number }) {
  return (
    <svg width={tam} height={tam} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  )
}

export const IconoAndroid = ({ tam }: { tam?: number }) => (
  <Icono tam={tam}>
    <path d="M5 16V11a7 7 0 0 1 14 0v5z" />
    <path d="M8.5 6.3 7 4M15.5 6.3 17 4" />
    <circle cx="9.5" cy="11" r=".6" fill="currentColor" />
    <circle cx="14.5" cy="11" r=".6" fill="currentColor" />
    <path d="M7 16v3.5M17 16v3.5" />
  </Icono>
)
export const IconoApple = ({ tam }: { tam?: number }) => (
  <Icono tam={tam}>
    <path d="M16.4 12.7c0-2.3 1.9-3.4 2-3.5a4.4 4.4 0 0 0-3.4-1.9c-1.5-.1-2.8.9-3.5.9s-1.9-.9-3.1-.8A4.6 4.6 0 0 0 4.5 10c-1.7 2.9-.4 7.1 1.2 9.4.8 1.1 1.7 2.4 2.9 2.4s1.6-.8 3-.8 1.8.8 3 .7 2-1.1 2.8-2.3a9.4 9.4 0 0 0 1.3-2.6 4 4 0 0 1-2.3-4.1z" />
    <path d="M14 5.2A3.6 3.6 0 0 0 14.9 2a3.7 3.7 0 0 0-2.4 1.3 3.4 3.4 0 0 0-.9 3.1 3 3 0 0 0 2.4-1.2z" />
  </Icono>
)
export const IconoPaquete = ({ tam }: { tam?: number }) => (
  <Icono tam={tam}>
    <path d="M21 8 12 3 3 8v8l9 5 9-5z" />
    <path d="m3 8 9 5 9-5M12 13v8" />
  </Icono>
)
export const IconoTienda = ({ tam }: { tam?: number }) => (
  <Icono tam={tam}>
    <path d="M4 7h16l-1 13H5z" />
    <path d="M9 7a3 3 0 0 1 6 0" />
    <path d="m9.5 14 2 2 3.5-4" />
  </Icono>
)
export const IconoSimulador = ({ tam }: { tam?: number }) => (
  <Icono tam={tam}>
    <rect x="3" y="4" width="18" height="12" rx="2" />
    <rect x="9.5" y="6" width="5" height="8" rx="1" />
    <path d="M8 20h8M12 16v4" />
  </Icono>
)
export const IconoEquipo = ({ tam }: { tam?: number }) => (
  <Icono tam={tam}>
    <rect x="3" y="4" width="18" height="12" rx="2" />
    <path d="M8 20h8M12 16v4" />
    <path d="m9 10 2 2 4-4" />
  </Icono>
)
export const IconoNubeSubir = ({ tam }: { tam?: number }) => (
  <Icono tam={tam}>
    <path d="M7 18a4.5 4.5 0 0 1-.5-9 6 6 0 0 1 11.5 1.5A3.8 3.8 0 0 1 17.5 18" />
    <path d="M12 12v8M9 15l3-3 3 3" />
  </Icono>
)
export const IconoEngranes = ({ tam }: { tam?: number }) => (
  <Icono tam={tam}>
    <circle cx="9" cy="9" r="2.5" />
    <path d="M9 3.5v2M9 12.5v2M3.5 9h2M12.5 9h2M5.1 5.1l1.4 1.4M11.5 11.5l1.4 1.4M5.1 12.9l1.4-1.4M11.5 6.5l1.4-1.4" />
    <circle cx="17" cy="17" r="2" />
    <path d="M17 13v1.5M17 19.5V21M13 17h1.5M19.5 17H21" />
  </Icono>
)
export const IconoMartillo = ({ tam }: { tam?: number }) => (
  <Icono tam={tam}>
    <path d="m14 7 3-3 3 3-3 3" />
    <path d="m15.5 8.5-11 11a1.5 1.5 0 0 1-2-2l11-11" />
    <path d="m11 4 4 4" />
  </Icono>
)
export const IconoDescargar = ({ tam }: { tam?: number }) => (
  <Icono tam={tam}>
    <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />
  </Icono>
)
export const IconoPin = ({ tam, lleno }: { tam?: number; lleno?: boolean }) => (
  <Icono tam={tam}>
    <path d="M9 4h6l-1 5 3 3v2H7v-2l3-3z" fill={lleno ? 'currentColor' : 'none'} />
    <path d="M12 14v6" />
  </Icono>
)
export const IconoRepetir = ({ tam }: { tam?: number }) => (
  <Icono tam={tam}>
    <path d="M4 11a8 8 0 0 1 14-4.5L20 8" />
    <path d="M20 3v5h-5" />
    <path d="M20 13a8 8 0 0 1-14 4.5L4 16" />
    <path d="M4 21v-5h5" />
  </Icono>
)
export const IconoInstalar = ({ tam }: { tam?: number }) => (
  <Icono tam={tam}>
    <rect x="7" y="2.5" width="10" height="19" rx="2.5" />
    <path d="M12 7v7M9.5 11.5 12 14l2.5-2.5" />
  </Icono>
)
export const IconoDisco = ({ tam }: { tam?: number }) => (
  <Icono tam={tam}>
    <ellipse cx="12" cy="6" rx="8" ry="3" />
    <path d="M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6" />
    <path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" />
  </Icono>
)
export const IconoEstetoscopio = ({ tam }: { tam?: number }) => (
  <Icono tam={tam}>
    <path d="M6 3v6a4 4 0 0 0 8 0V3" />
    <path d="M10 13v2a5 5 0 0 0 10 0v-2" />
    <circle cx="20" cy="11" r="2" />
  </Icono>
)
