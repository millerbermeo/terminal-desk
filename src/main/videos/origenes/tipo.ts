import type { EventoClip, IntervaloSensible, TipoMarco, TipoOrigen } from '@shared/videos'

/** Lo que deja una grabación al detenerse: archivos crudos (el servicio los normaliza a fotogramas constantes) y sus eventos. */
export interface ResultadoGrabacion {
  /** Partes en orden (Android encadena clips de 180 s); con `concat`, lista para el demuxer concat (imágenes con duración). */
  archivos: string[]
  /** Contenido para `-f concat` ya escrito (web: fotogramas JPEG con su duración). */
  listaConcat?: string
  nombre: string
  marco: TipoMarco
  rotulo?: string
  dispositivo?: { serie?: string; modelo?: string; anchoPantalla?: number; altoPantalla?: number }
  eventos: EventoClip[]
  sensibles: IntervaloSensible[]
  uniones?: number[]
  avisos: string[]
  /** Comprobar si la imagen sale en negro (apps que bloquean la captura). */
  revisarNegro?: boolean
}

/**
 * Un origen de grabación. Los cuatro de esta versión (Android, web, escritorio y archivo) y el futuro iPhone cumplen lo mismo:
 * iniciar, marcar, contar eventos y detener (o descartar). Los eventos van en ms desde el inicio del clip y con coordenadas 0..1.
 */
export interface OrigenGrabacion {
  readonly tipo: TipoOrigen
  /** Prepara y empieza a grabar en `dir` (carpeta del clip). Devuelve una descripción para la interfaz. */
  iniciar(dir: string): Promise<{ descripcion: string }>
  /** Marcador manual (y, si se conoce, dónde). */
  marcar(etiqueta?: string, x?: number, y?: number): void
  eventos(): EventoClip[]
  detener(): Promise<ResultadoGrabacion>
  descartar(): Promise<void>
  /** Partes grabadas hasta ahora (Android corta cada 180 s). */
  numeroPartes?(): number
  /** Si la grabación se cortó sola, por qué (para avisar sin esperar a «Detener»). */
  problema?(): string | undefined
  /** Lo fija el servicio: el origen lo llama cuando cambian las partes o aparece un problema. */
  alCambio?: () => void
}

/** Intervalos sensibles a partir de pares inicio/fin (texto escrito en un campo de contraseña o con el valor de una credencial). */
export class RegistroSensible {
  private abierto?: number
  readonly lista: IntervaloSensible[] = []

  abrir(ms: number): void {
    if (this.abierto === undefined) this.abierto = Math.max(0, ms - 300)
  }
  cerrar(ms: number, motivo: string): void {
    if (this.abierto === undefined) return
    this.lista.push({ desdeMs: this.abierto, hastaMs: ms + 1200, motivo })
    this.abierto = undefined
  }
  /** Al detener: lo que quedó abierto llega hasta el final. */
  cerrarTodo(ms: number, motivo: string): void {
    this.cerrar(ms, motivo)
  }
}
