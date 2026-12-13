import { notaVacia, type Nota } from '@shared/notas'

export type EstadoGuardado = 'guardado' | 'pendiente' | 'guardando' | 'error'

export interface ApiNotas {
  crear(c: { titulo: string; contenido: string }): Promise<Nota>
  actualizar(id: string, c: { titulo: string; contenido: string }): Promise<Nota>
}

export interface AvisosBorrador {
  estado(e: EstadoGuardado, error?: string): void
  /** Se guardó. `nueva`: acaba de crearse en la cuenta (la nota abierta ya tiene id). */
  guardada(n: Nota, nueva: boolean): void
}

/** El servidor respondió que esa nota ya no está (se borró en otro equipo o en el celular). */
export const YA_NO_EXISTE = /no existe/i

/**
 * Lo que se está escribiendo en la nota abierta y su guardado, sin nada de la interfaz. Los guardados van en orden. `version` cambia
 * con cada edición, guardado o cambio de nota: quien pide la lista al servidor la compara antes y después, y si cambió no toca el
 * editor (la lista puede ser anterior a lo último que se escribió).
 */
export class BorradorNota {
  id: string | null = null
  titulo = ''
  contenido = ''
  sucio = false
  version = 0
  private cola: Promise<void> = Promise.resolve()

  constructor(
    private readonly api: ApiNotas,
    private readonly avisos: AvisosBorrador
  ) {}

  cargar(n: Pick<Nota, 'id' | 'titulo' | 'contenido'> | null): void {
    this.version++
    this.id = n?.id ?? null
    this.titulo = n?.titulo ?? ''
    this.contenido = n?.contenido ?? ''
    this.sucio = false
  }

  editar(campo: 'titulo' | 'contenido', valor: string): void {
    this.version++
    this[campo] = valor
    this.sucio = true
  }

  /** Espera a los guardados en marcha, sin empezar otro. */
  asentado(): Promise<void> {
    return this.cola
  }

  /**
   * Guarda lo pendiente. Con `asentar` (antes de soltar la nota), también lo que se escriba mientras tanto; sin él, una sola vez: el
   * guardado automático no puede mandar una petición tras otra mientras se teclea. Devuelve si quedó todo guardado.
   */
  async guardar(asentar = true): Promise<boolean> {
    for (;;) {
      if (this.sucio) {
        this.sucio = false
        this.version++
        this.cola = this.cola.then(() => this.enviar())
      }
      const version = this.version
      await this.cola
      if (this.fallo) return false
      if (!asentar) return !this.sucio
      if (!this.sucio && this.version === version) return true
    }
  }

  private fallo = false

  private async enviar(): Promise<void> {
    const datos = { titulo: this.titulo, contenido: this.contenido }
    const id = this.id
    this.fallo = false
    try {
      if (!id && notaVacia(datos)) return this.avisos.estado('guardado')
      this.avisos.estado('guardando')
      let nueva = !id
      let nota: Nota
      try {
        nota = id ? await this.api.actualizar(id, datos) : await this.api.crear(datos)
      } catch (e) {
        // Se borró en otro sitio mientras se escribía aquí: lo escrito no se pierde, queda como una nota nueva.
        if (!id || notaVacia(datos) || !YA_NO_EXISTE.test((e as Error).message)) throw e
        nota = await this.api.crear(datos)
        nueva = true
      }
      this.id = nota.id
      this.avisos.guardada(nota, nueva)
      this.avisos.estado(this.sucio ? 'pendiente' : 'guardado')
    } catch (e) {
      this.fallo = true
      this.sucio = true
      this.avisos.estado('error', (e as Error).message)
    }
  }
}
