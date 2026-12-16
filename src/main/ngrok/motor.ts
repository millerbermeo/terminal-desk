import type * as SdkNgrok from '@ngrok/ngrok'

/** Túnel ya publicado: su URL pública y cómo cerrarlo. */
export interface TunelAbierto {
  url: string
  cerrar(): Promise<void>
}

/** Una sesión de ngrok (una por cuenta): sobre ella se abren los túneles de los servicios que usan esa cuenta. */
export interface SesionNgrok {
  /** `destino`: `http://127.0.0.1:3000` o `http://[::1]:3000`. */
  abrir(op: { destino: string; dominio?: string }): Promise<TunelAbierto>
  cerrar(): Promise<void>
}

export interface AvisosSesion {
  /** Se cortó la conexión con ngrok; el SDK reintenta solo. */
  alDesconectar(error: string): void
  /** Latido recibido: la sesión está viva (sirve para saber que volvió tras un corte). */
  alLatido(): void
  /** Alguien pidió parar el agente desde el panel o la API de ngrok. */
  alParar(): void
}

/** Lo que el servicio necesita de ngrok. En producción, el SDK (`motorSdk`); en las pruebas, uno falso. */
export interface MotorNgrok {
  conectar(token: string, avisos: AvisosSesion): Promise<SesionNgrok>
}

/**
 * Motor con el SDK oficial `@ngrok/ngrok` (módulo nativo, va en `asarUnpack`). Se carga con `import()` al abrir la primera
 * sesión: quien no usa ngrok no lo carga.
 */
export function motorSdk(version: string): MotorNgrok {
  let sdk: Promise<typeof SdkNgrok> | undefined
  return {
    async conectar(token, avisos) {
      const ngrok = await (sdk ??= import('@ngrok/ngrok'))
      const sesion = await new ngrok.SessionBuilder()
        .authtoken(token)
        .clientInfo('odesk-code', version)
        // Devolver `false` haría que el SDK lance un error sin capturar: siempre se reintenta y la interfaz lo muestra.
        .handleDisconnection((_direccion, error) => {
          avisos.alDesconectar(error)
          return true
        })
        .handleHeartbeat(() => avisos.alLatido())
        // No se puede bloquear dentro: se avisa y se sigue.
        .handleStopCommand(() => setImmediate(() => avisos.alParar()))
        .connect()
      return {
        async abrir({ destino, dominio }) {
          const b = sesion.httpEndpoint()
          if (dominio) b.domain(dominio)
          const l = await b.listenAndForward(destino)
          return { url: l.url() ?? '', cerrar: () => l.close() }
        },
        cerrar: () => sesion.close()
      }
    }
  }
}
