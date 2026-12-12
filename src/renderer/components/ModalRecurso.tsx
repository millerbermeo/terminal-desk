import { useCallback, useEffect, useState } from 'react'
import type { BibliotecaAgentes, DatosProyectos, Recurso, TipoRecurso } from '@shared/modelos'
import { IconoCerrar } from './Iconos'

interface Props {
  tipo: TipoRecurso
  inicial?: Recurso // undefined = nuevo
  datos: DatosProyectos
  onGuardado: (b: BibliotecaAgentes) => void
  onCerrar: () => void
}

/** Esqueleto de una skill: lo que hace que Claude la siga bien (cuándo aplica, pasos concretos, qué evitar, cómo comprobar). */
export const PLANTILLA_SKILL = [
  '## Cuándo aplica',
  '- (situaciones concretas del proyecto en las que hay que seguir esta skill)',
  '',
  '## Pasos',
  '1. (qué hacer primero, con rutas o comandos exactos)',
  '2. …',
  '',
  '## Reglas',
  '- (convenciones que no se pueden romper)',
  '',
  '## Evitar',
  '- (errores típicos)',
  '',
  '## Comprobar',
  '- (cómo verificar que quedó bien: comando, test, revisión)'
].join('\n')

export function ModalRecurso({ tipo, inicial, datos, onGuardado, onCerrar }: Props) {
  const [nombre, setNombre] = useState(inicial?.nombre ?? '')
  const [descripcion, setDescripcion] = useState(inicial?.descripcion ?? '')
  const [contenido, setContenido] = useState(inicial?.contenido ?? '')
  const [ambito, setAmbito] = useState<'compartido' | 'proyecto'>(inicial?.ambito ?? 'compartido')
  const [proyectoId, setProyectoId] = useState(inicial?.proyectoId ?? datos.proyectos[0]?.id ?? '')
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)
  const [cerrando, setCerrando] = useState(false)

  const salir = useCallback((): void => {
    setCerrando(true)
    window.setTimeout(onCerrar, 200)
  }, [onCerrar])

  useEffect(() => {
    const tecla = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') salir()
    }
    window.addEventListener('keydown', tecla)
    return () => window.removeEventListener('keydown', tecla)
  }, [salir])

  const valido = nombre.trim() && descripcion.trim() && contenido.trim()

  const enviar = async (): Promise<void> => {
    setGuardando(true)
    const res = await window.api.agentes
      .guardar({
        id: inicial?.id ?? '',
        tipo,
        nombre,
        descripcion,
        contenido,
        ambito,
        ...(ambito === 'proyecto' ? { proyectoId } : {})
      })
      .catch(() => ({ ok: false as const, mensaje: 'No se pudo guardar. Reinicia la app (pnpm dev)' }))
    setGuardando(false)
    if (!res.ok) return setError(res.mensaje)
    onGuardado(res.biblioteca)
    salir()
  }

  const limpio = <T,>(f: (v: T) => void) => (v: T): void => {
    setError(null)
    f(v)
  }

  return (
    <div className={`modal-fondo${cerrando ? ' saliendo' : ''}`} onMouseDown={(e) => e.target === e.currentTarget && salir()}>
      <form
        className="modal modal-ancho"
        role="dialog"
        aria-modal="true"
        onSubmit={(e) => {
          e.preventDefault()
          if (valido && !guardando) void enviar()
        }}
      >
        <div className="modal-cab">
          <h3>
            {inicial ? 'Editar skill' : 'Nueva skill'}
          </h3>
          <button type="button" className="icono" onClick={salir} title="Cerrar (Esc)">
            <IconoCerrar />
          </button>
        </div>

        <label className="ancho">
          Nombre
          <input className="mono" value={nombre} onChange={(e) => limpio(setNombre)(e.target.value)} placeholder="revisar-sql" autoFocus />
          <span className="ayuda">Se convierte en kebab-case (letras, números y guiones).</span>
        </label>
        <label className="ancho">
          Descripción
          <input value={descripcion} onChange={(e) => limpio(setDescripcion)(e.target.value)} placeholder="Úsala al escribir o revisar consultas SQL: índices, N+1 y seguridad." />
          <span className="ayuda">Claude la lee en cada petición para decidir si la carga: empieza por el cuándo («Úsala al…»), en una frase.</span>
        </label>
        <label className="ancho">
          <span className="fila-etiqueta">
            Instrucciones de la skill
            {!contenido.trim() && (
              <button type="button" className="enlace" onClick={() => setContenido(PLANTILLA_SKILL)}>
                Usar plantilla
              </button>
            )}
          </span>
          <textarea className="mono" rows={11} value={contenido} onChange={(e) => limpio(setContenido)(e.target.value)} placeholder="Cuando se pida revisar SQL, comprueba…" />
          <span className="ayuda">Pasos concretos, rutas y comandos exactos. Solo se cargan cuando hacen falta, así que pueden ser detalladas.</span>
        </label>

        <div className="fila-opciones">
          <label>
            Ámbito
            <select value={ambito} onChange={(e) => setAmbito(e.target.value as 'compartido' | 'proyecto')}>
              <option value="compartido">Compartido (se activa por grupo o proyecto)</option>
              <option value="proyecto">Individual (de un solo proyecto)</option>
            </select>
          </label>
          {ambito === 'proyecto' && (
            <label>
              Proyecto
              <select value={proyectoId} onChange={(e) => setProyectoId(e.target.value)}>
                {datos.proyectos.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nombre}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        {error && <div className="cfg-error">{error}</div>}
        <div className="cfg-acciones">
          <button type="submit" className="primario" disabled={!valido || guardando}>
            Guardar
          </button>
          <button type="button" onClick={salir}>
            Cancelar
          </button>
        </div>
      </form>
    </div>
  )
}
