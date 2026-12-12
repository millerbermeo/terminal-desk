import { randomBytes, timingSafeEqual } from 'node:crypto'

/**
 * Marca de «esta conversación del Asistente está en Autónomo». Main la pone en el entorno del servidor MCP `odesk` de los CLI que
 * lanza en ese modo (`ODESK_AUTONOMO`), el MCP la reenvía en cada petición y main solo la acepta si coincide. Es aleatoria por
 * ejecución de la app y vive solo en memoria: un cliente externo (Cursor, Claude Desktop, terminales ✦) no la tiene y sigue
 * preguntando. Estable mientras la app está abierta, para que el `--mcp-config` (y la firma del proceso del CLI) no cambie en cada
 * mensaje.
 */
const MARCA = randomBytes(16).toString('hex')

export const marcaAutonomo = (): string => MARCA

export function esMarcaAutonomo(valor: unknown): boolean {
  if (typeof valor !== 'string' || valor.length !== MARCA.length) return false
  return timingSafeEqual(Buffer.from(valor), Buffer.from(MARCA))
}
