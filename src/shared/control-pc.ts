/**
 * «Controlar otro PC»: Odesk Code de escritorio maneja otro Odesk de la misma cuenta. Muestra dentro de su ventana la app de control
 * (la misma del celular y del navegador, incluida en la instalación) en un `<webview>` aislado. Ver `main/remoto/control-pc.ts`.
 * Se ve en la ventana principal y, además, cada PC remoto se puede abrir en su propia ventana (una por PC, las que se quiera).
 */

/** Almacenamiento propio de la app de control (preferencias). La sesión y las claves no van ahí: las da y las guarda main. */
export const PARTICION_CONTROL_PC = 'persist:control-pc'

/** Lo que necesita la interfaz para mostrarla, o por qué no se puede. */
export type EstadoControlPc =
  | {
      ok: true
      /** Página que carga el `<webview>` (main rechaza cualquier otra). */
      url: string
      /** La vinculación se guarda cifrada en disco; si no (sin llavero del sistema), dura mientras Odesk esté abierto. */
      persistente: boolean
      /** PC al que está dedicada esta ventana (no está en la principal, donde se elige de la lista). */
      equipo?: { id: string; nombre: string }
    }
  | { ok: false; mensaje: string }

/** Lo que recibe la app de control al arrancar (mismo tipo que `DatosEscritorio` en `terminal-desk-mobile/src/lib/puente-escritorio.ts`). */
export interface DatosControlPc {
  servidor: string
  sesion: { token: string; user: { id: string; email: string } } | null
  equipo: { id: string; nombre: string; plataforma: string; version: string }
  vinculos: string | null
  /** La ventana que lo pide está dedicada a ese PC; `null` en la principal. */
  ventana: { equipoId: string } | null
  /** PCs con ventana propia abierta. */
  ventanas: string[]
}

/** Lo que se avisa a las demás vistas de control: los vínculos que guardó una o qué PCs tienen ventana. */
export interface CambioControlPc {
  vinculos?: string | null
  ventanas?: string[]
}

/** Nombre legible de la plataforma de un controlador («celular», «navegador», «Odesk en Windows»), para la lista de vinculados. */
export function tipoControlador(plataforma: string | null | undefined): string {
  switch (plataforma) {
    case 'android':
      return 'Celular Android'
    case 'ios':
      return 'iPhone o iPad'
    case 'web':
      return 'Navegador'
    case 'linux':
      return 'Odesk en Linux'
    case 'darwin':
      return 'Odesk en macOS'
    case 'win32':
      return 'Odesk en Windows'
    default:
      return plataforma || 'Celular'
  }
}
