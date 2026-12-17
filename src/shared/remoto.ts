import type { Adjunto } from './core/adjuntos'

/**
 * Control remoto desde el celular (app «terminal-desk-mobile»). El escritorio abre un WebSocket saliente a `/remoto/ws` del API
 * (relevo) y solo obedece a celulares vinculados por QR; todo lo que va dentro de los sobres está cifrado de extremo a extremo
 * (`remoto-cripto.ts`). Aquí: tipos del protocolo interno (dentro de los sobres) y del panel de la interfaz.
 */

/** Métodos que un celular puede pedir. Lista cerrada: cualquier otro se rechaza. */
export const METODOS_REMOTOS = [
  'info',
  'proyectos',
  'conversaciones',
  'transcripcion',
  'ejecuciones',
  'enviar',
  'cancelar',
  'responder',
  'herramientas',
  'herramienta',
  'opciones',
  'adjunto',
  'lateral',
  'deshacer',
  'operar',
  'descarga',
  'preguntas',
  'contestar'
] as const
export type MetodoRemoto = (typeof METODOS_REMOTOS)[number]

/** Mensajes dentro de un sobre (en claro solo para los dos extremos). `id` + `ts` = protección contra repeticiones. */
export type MensajeRemoto = { id: string; ts: number } & (
  | { k: 'req'; metodo: MetodoRemoto; params?: Record<string, unknown> }
  | { k: 'suscribir'; activo: boolean }
  | { k: 'res'; ref: string; ok: true; datos: unknown }
  | { k: 'res'; ref: string; ok: false; error: string; codigo?: CodigoErrorRemoto }
  | { k: 'evt'; canal: CanalRemoto; datos: unknown }
)

/**
 * `chat`: eventos del chat entre cuentas (sin señalización de llamadas) · `modulo`: algo cambió en un módulo (`{ modulo }`), para releer ·
 * `pregunta`: una confirmación de Odesk empezó o terminó de esperar (`CambioPregunta`).
 */
export type CanalRemoto = 'asistente' | 'ejecucion' | 'resuelta' | 'chat' | 'modulo' | 'pregunta'

export type CodigoErrorRemoto = 'metodo' | 'entrada' | 'contrasena' | 'bloqueado' | 'confirmar' | 'interno' | 'no-encontrado'

/** Ejecución del Asistente en marcha (iniciada aquí o desde un celular). */
export interface EjecucionRemota {
  ejecucionId: string
  sesionId?: string
  proyectoId?: string
  prompt: string
  origen: 'escritorio' | 'celular'
  inicio: number
  /** Solicitudes de aprobación esperando respuesta (con lo necesario para mostrarlas en el celular). */
  pendientes: SolicitudPendiente[]
  /**
   * Número del último evento de esta ejecución que refleja `turno` (cada evento del canal `asistente` lleva el suyo en `n`, 1, 2…).
   * Con él el celular descarta lo repetido y detecta lo perdido (y entonces pide el estado completo). Ausente en escritorios antiguos.
   */
  seq?: number
}

export interface SolicitudPendiente {
  solicitudId: string
  ejecucionId: string
  clase: string
  contenido: string
  detalle?: string
  destructivo?: boolean
  herramienta?: string
  sudo?: boolean
  credenciales?: boolean
  preguntas?: { pregunta: string; encabezado?: string; opciones: { etiqueta: string; descripcion?: string }[]; multiple?: boolean }[]
}

/**
 * Confirmación de Odesk (el diálogo nativo del escritorio: un asistente quiere cerrar una terminal, hacer un commit con posibles
 * credenciales, usar un sitio en Chrome…) que también se contesta desde el celular. La primera respuesta gana y cierra la otra.
 * `botones[0]` siempre niega (no pide contraseña); cualquier otro, desde el celular, exige la contraseña del PC.
 */
export interface PreguntaOdesk {
  id: string
  mensaje: string
  detalle: string
  botones: string[]
  creada: number
}

/** Evento del canal `pregunta`. */
export type CambioPregunta = { accion: 'nueva'; pregunta: PreguntaOdesk } | { accion: 'resuelta'; id: string }

// --- Panel de la interfaz ---

export interface VinculoRemoto {
  id: string
  controladorId: string
  nombre: string
  plataforma: string | null
  creado: string
  ultimoUso: string
  enLinea: boolean
}

export interface ActividadRemota {
  cuando: number
  controlador: string
  accion: string
}

export interface EstadoRemoto {
  /** La persona permitió controlar este equipo desde el celular (apagado por defecto). */
  activo: boolean
  conexion: 'desconectado' | 'conectando' | 'conectado'
  equipoId?: string
  nombre?: string
  vinculos: VinculoRemoto[]
  /** QR de vinculación vigente (caduca solo y es de un solo uso). */
  qr?: { texto: string; imagen: string; expira: number }
  actividad: ActividadRemota[]
  error?: string
}

export interface OperacionesRemoto {
  estado: { entrada: Record<string, never>; salida: EstadoRemoto }
  activar: { entrada: { activo: boolean }; salida: EstadoRemoto }
  /** `minutos`: uno de `VIGENCIAS_QR` (cualquier otra cosa, el valor por defecto). */
  nuevoQr: { entrada: { minutos?: number }; salida: EstadoRemoto }
  cancelarQr: { entrada: Record<string, never>; salida: EstadoRemoto }
  revocar: { entrada: { vinculoId: string }; salida: EstadoRemoto }
}
export type NombreOperacionRemoto = keyof OperacionesRemoto

/** Cuánto puede valer un código de vinculación (minutos). Siempre es de un solo uso, pide la misma cuenta y deja de valer al cerrar Odesk. */
export const VIGENCIAS_QR: readonly { minutos: number; etiqueta: string }[] = [
  { minutos: 5, etiqueta: '5 min' },
  { minutos: 15, etiqueta: '15 min' },
  { minutos: 30, etiqueta: '30 min' },
  { minutos: 60, etiqueta: '1 h' },
  { minutos: 240, etiqueta: '4 h' }
]
export const VIGENCIA_QR_MIN = 30
/** Vigencia pedida, si es una de las permitidas; si no, la de por defecto. */
export const vigenciaQr = (minutos: unknown): number => (VIGENCIAS_QR.some((v) => v.minutos === minutos) ? (minutos as number) : VIGENCIA_QR_MIN)
/** Intentos de contraseña fallidos por celular antes de bloquear las aprobaciones un rato. */
export const MAX_FALLOS_CONTRASENA = 5
export const BLOQUEO_CONTRASENA_MS = 5 * 60_000
/** Tras dar la contraseña para escribir en una terminal, ese celular puede seguir escribiendo este tiempo sin repetirla. */
export const DESBLOQUEO_TERMINALES_MS = 15 * 60_000
/**
 * Herramientas que, desde el celular, exigen el desbloqueo: ejecutan lo que se escriba (una terminal, un comando de arranque) o usan
 * el cliente API, con sus tokens. Mismo nivel que sus equivalentes de `MODULOS_REMOTOS`.
 */
export const HERRAMIENTAS_CON_DESBLOQUEO: Readonly<Record<string, string>> = {
  terminal_escribir: 'Escribir en una terminal ejecuta comandos en este equipo.',
  servicio_guardar: 'Un comando de arranque ejecuta lo que se escriba en este equipo.',
  api_enviar: 'El cliente API usa los tokens guardados en este equipo.',
  api_guardar_peticion: 'El cliente API usa los tokens guardados en este equipo.'
}

/**
 * Aviso de main a la ventana principal (canal `core:externa`) para que el Asistente del escritorio vea en vivo lo que se lanza
 * desde el celular: `iniciada` anuncia la ejecución (sus eventos llegan después por `core:evento`, en orden) y `resuelta` quita
 * del modal una solicitud que ya se respondió en otro sitio (el celular o la propia interfaz).
 */
export type AvisoExterno =
  | {
      tipo: 'iniciada'
      ejecucionId: string
      sesionId: string
      prompt: string
      modo: 'chat' | 'flujo' | 'grupo'
      proyectoId?: string
      destino?: string
      autonomia?: 'preguntar' | 'ediciones' | 'autonomo'
      /** «Preguntar ahora» sobre una tarea en marcha: solo la recoge el chat que muestra esa conversación. */
      lateral?: boolean
      /** Archivos que se mandaron con el mensaje (se pintan en su burbuja). */
      adjuntos?: Adjunto[]
    }
  | { tipo: 'resuelta'; solicitudId: string }

/** Ruta donde el API sirve la versión web del control (la app móvil para navegador): `terminal-desk-api/src/control-web.ts`. */
export const RUTA_CONTROL_WEB = '/control'

/**
 * Enlace para vincular desde el navegador de otro PC: `<servidor>/control/vincular#codigo=<código del QR>`.
 * El código va en el fragmento (`#`), que el navegador nunca manda al servidor; la web lo lee y lo quita de la barra.
 * `null` si el texto no es un código de vinculación con servidor http(s).
 */
export function enlaceControlWeb(codigoQr: string): string | null {
  const i = codigoQr.indexOf('?')
  if (!codigoQr.startsWith('odesk://vincular?') || i < 0) return null
  const servidor = (new URLSearchParams(codigoQr.slice(i + 1)).get('s') ?? '').replace(/\/+$/, '')
  if (!/^https?:\/\/[^/?#\s]+(\/[^?#\s]*)?$/.test(servidor)) return null
  return `${servidor}${RUTA_CONTROL_WEB}/vincular#codigo=${encodeURIComponent(codigoQr)}`
}

/** Dirección de la web de control de un servidor (`https://dominio/control`), para mostrarla en el panel. */
export function direccionControlWeb(codigoQr: string): string | null {
  const enlace = enlaceControlWeb(codigoQr)
  return enlace ? enlace.slice(0, enlace.indexOf(`${RUTA_CONTROL_WEB}/vincular`) + RUTA_CONTROL_WEB.length) : null
}
