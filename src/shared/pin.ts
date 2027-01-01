import type { EstadoSesion } from './sesion'

/**
 * PIN de inicio (opcional): 4 cifras que se piden al abrir la app con la sesión ya iniciada. No sustituye a la contraseña de la
 * cuenta: al cerrar sesión, o tras `MAX_FALLOS_PIN` intentos fallidos, se vuelve a entrar con el correo y la contraseña.
 */
export const MAX_FALLOS_PIN = 5

export const pinValido = (pin: unknown): pin is string => typeof pin === 'string' && /^\d{4}$/.test(pin)

/** Deja solo cifras y como mucho 4 (para los campos de la interfaz). */
export const limpiarPin = (texto: string): string => texto.replace(/\D/g, '').slice(0, 4)

export interface EstadoPin {
  /** Esta cuenta tiene PIN en este equipo. */
  configurado: boolean
  /** Hay que escribirlo antes de mostrar la app. */
  bloqueado: boolean
  /** Intentos que quedan antes de cerrar la sesión. */
  restantes: number
  /**
   * Para cambiarlo o quitarlo hay que escribir el actual. `false` si en esta ejecución se entró con la contraseña de la cuenta:
   * así, quien olvidó el PIN cierra sesión, entra con su contraseña y lo quita o lo cambia.
   */
  pideActual: boolean
}

export type ResultadoPin =
  | { ok: true; estado: EstadoPin; mensaje?: string }
  /** `sesion`: se agotaron los intentos y se cerró la sesión (hay que entrar con la contraseña). */
  | { ok: false; mensaje: string; estado: EstadoPin; agotado?: boolean; sesion?: EstadoSesion }

/** Operaciones del PIN: un solo canal IPC tipado (`sesion:pin`). */
export interface OperacionesPin {
  estado: { entrada: Record<string, never>; salida: EstadoPin }
  desbloquear: { entrada: { pin: string }; salida: ResultadoPin }
  bloquear: { entrada: Record<string, never>; salida: ResultadoPin }
  crear: { entrada: { pin: string }; salida: ResultadoPin }
  /** `actual` solo hace falta si `EstadoPin.pideActual`. */
  cambiar: { entrada: { actual?: string; nuevo: string }; salida: ResultadoPin }
  quitar: { entrada: { actual?: string }; salida: ResultadoPin }
}

export type NombreOperacionPin = keyof OperacionesPin
