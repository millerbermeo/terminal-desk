import type { AjustesCompilaciones, AppDetectada, Compilacion, ContextoMotores, DisponibilidadMotor, IdMotor, InfoVersion, Plataforma } from '@shared/compilaciones'
import type { EntradaDiario } from '../eas-json'
import type { PasoPty, TerminalCompilacion } from '../terminal'
import type { AlmacenCompilaciones } from '../almacen'

/** Todo lo que un motor necesita para una compilación concreta (lo arma el servicio). */
export interface ContextoMotor {
  c: Compilacion
  carpetaProyecto: string
  carpetaApp: string
  app: AppDetectada
  /** Carpeta de trabajo de esta compilación (`<trabajo>/<id>`), en disco; se borra al terminar. */
  trabajo: string
  tmp: string
  /** Donde el motor deja el artefacto antes de moverlo a la carpeta de artefactos. */
  salida: string
  /** Entorno del shell de login + variables de la compilación (TMPDIR, GRADLE_OPTS, marca…). */
  env: NodeJS.ProcessEnv
  /** Variables del entorno elegido (`.env.appbuild.<entorno>`), con `{{LAN_IP}}` ya sustituido. */
  variables: Record<string, string>
  perfilBase: string
  version?: InfoVersion
  ajustes: AjustesCompilaciones
  almacen: AlmacenCompilaciones
  terminal: TerminalCompilacion
  senal: AbortSignal
  /** Ejecuta un paso en la pty de la compilación; lanza si sale con error o se cancela. */
  correr(paso: Omit<PasoPty, 'env'> & { env?: NodeJS.ProcessEnv }): Promise<void>
  /** Anota en el diario (para recuperar `eas.json` si Odesk se cierra de golpe). */
  diario(cambio: Partial<EntradaDiario>): Promise<void>
  /** Recibe la salida (sin códigos ANSI) a medida que llega; devuelve la función para dejar de escuchar. */
  escuchar(cb: (texto: string) => void): () => void
  /** Mensaje de progreso propio (fase explícita, descarga…). */
  progreso(cambio: Partial<Pick<Compilacion, 'fase' | 'descarga' | 'urlNube'>>): void
}

export interface MotorCompilacion {
  id: IdMotor
  disponibilidad(plataforma: Plataforma, c: ContextoMotores): DisponibilidadMotor
  /** Deja todo listo (perfil temporal, copia del proyecto…). Lo que toque fuera de la carpeta de trabajo lo deshace `limpiar`. */
  preparar(ctx: ContextoMotor): Promise<void>
  /** Compila y devuelve la ruta del artefacto (dentro de `ctx.salida` o de la carpeta de trabajo). */
  ejecutar(ctx: ContextoMotor): Promise<string>
  /** Lo propio del motor al cancelar (el árbol de procesos lo mata el servicio). */
  cancelar(ctx: ContextoMotor): Promise<void>
  /** Siempre se llama (éxito, error o cancelación): restaura lo que se tocó fuera de la carpeta de trabajo. Idempotente. */
  limpiar(ctx: ContextoMotor): Promise<void>
}

export class ErrorCompilacion extends Error {
  constructor(
    mensaje: string,
    readonly codigo?: 'sin-herramienta' | 'salida' | 'cancelada' | 'sin-artefacto' | 'config'
  ) {
    super(mensaje)
  }
}
