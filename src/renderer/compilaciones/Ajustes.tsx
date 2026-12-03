import { useEffect, useState, type ReactNode } from 'react'
import { MEMORIA_JVM, tamanoTexto, type AjustesCompilaciones, type EstadoGradleBloque, type KeystorePublico } from '@shared/compilaciones'
import { confirmar } from '../confirmar'
import { Esqueletos } from '../components/Cargando'
import { IconoBasura, IconoCarpeta, IconoMas } from '../components/Iconos'

function Grupo({ titulo, ayuda, children }: { titulo: string; ayuda?: string; children: ReactNode }) {
  return (
    <section className="cmp-ajustes-grupo" aria-label={titulo}>
      <h4>{titulo}</h4>
      {ayuda && <p className="ayuda">{ayuda}</p>}
      <div className="cmp-ajustes-campos">{children}</div>
    </section>
  )
}

function Campo({ etiqueta, children, ayuda }: { etiqueta: string; children: ReactNode; ayuda?: string }) {
  return (
    <label className="cmp-campo">
      <span className="cmp-campo-etiqueta">{etiqueta}</span>
      <span className="cmp-campo-control">{children}</span>
      {ayuda && <span className="ayuda">{ayuda}</span>}
    </label>
  )
}

interface NuevoKeystore {
  id?: string
  nombre: string
  ruta: string
  alias: string
  claveAlmacen: string
  claveLlave: string
}

/** Ajustes del módulo: carpetas, retención, umbrales de disco y RAM, memoria de Gradle, rutas de herramientas, keystores y compilaciones a la vez. */
export function Ajustes() {
  const [a, setA] = useState<AjustesCompilaciones | null>(null)
  const [gradle, setGradle] = useState<EstadoGradleBloque | null>(null)
  const [keystores, setKeystores] = useState<KeystorePublico[]>([])
  const [error, setError] = useState('')
  const [guardado, setGuardado] = useState('')
  const [nuevo, setNuevo] = useState<NuevoKeystore | null>(null)

  useEffect(() => {
    void Promise.all([window.api.compilaciones.operar('ajustes', {}), window.api.compilaciones.operar('gradleBloque', {}), window.api.compilaciones.operar('keystores', {})])
      .then(([x, g, k]) => (setA(x), setGradle(g), setKeystores(k)))
      .catch((err: Error) => setError(err.message))
  }, [])

  const guardar = async (cambios: Partial<AjustesCompilaciones>): Promise<void> => {
    setError('')
    try {
      setA(await window.api.compilaciones.operar('guardarAjustes', { ajustes: cambios }))
      setGuardado('Guardado')
      setTimeout(() => setGuardado(''), 1500)
    } catch (err) {
      setError((err as Error).message)
    }
  }

  const elegir = async (para: 'artefactos' | 'trabajo'): Promise<void> => {
    const ruta = await window.api.compilaciones.operar('elegirCarpeta', { para })
    if (ruta) await guardar(para === 'trabajo' ? { carpetaTrabajo: ruta } : { carpetaArtefactos: ruta })
  }

  const bloque = async (aplicar: boolean): Promise<void> => {
    if (!gradle) return
    const ok = await confirmar(
      aplicar
        ? { titulo: 'Escribir la memoria en gradle.properties', texto: `Se añade un bloque marcado al final de ${gradle.archivo} (con respaldo la primera vez). Afecta a TODOS tus proyectos con Gradle, no solo a las compilaciones de Odesk.\n\nSolo hace falta si tu proyecto pisa la memoria que Odesk pasa por variables de entorno. Se quita desde aquí mismo.`, etiqueta: 'Escribir el bloque', tono: 'aviso' }
        : { titulo: 'Quitar el bloque de gradle.properties', texto: `Se quita el bloque de Odesk de ${gradle.archivo}; si no cambiaste nada más, el archivo vuelve a ser exactamente el de antes.`, etiqueta: 'Quitar', tono: 'info' }
    )
    if (!ok) return
    try {
      setGradle(await window.api.compilaciones.operar('gradleBloque', { aplicar }))
    } catch (err) {
      setError((err as Error).message)
    }
  }

  const guardarKeystore = async (): Promise<void> => {
    if (!nuevo) return
    try {
      setKeystores(await window.api.compilaciones.operar('guardarKeystore', { ...(nuevo.id ? { id: nuevo.id } : {}), nombre: nuevo.nombre, ruta: nuevo.ruta, alias: nuevo.alias, ...(nuevo.claveAlmacen ? { claveAlmacen: nuevo.claveAlmacen } : {}), ...(nuevo.claveLlave ? { claveLlave: nuevo.claveLlave } : {}) }))
      setNuevo(null)
    } catch (err) {
      setError((err as Error).message)
    }
  }

  const quitarKeystore = async (k: KeystorePublico): Promise<void> => {
    if (!(await confirmar({ titulo: `Quitar «${k.nombre}»`, texto: 'Odesk olvida la ruta, el alias y las contraseñas guardadas. El archivo .jks NO se borra (haz siempre copia de seguridad de tus keystores).', etiqueta: 'Quitar' }))) return
    setKeystores(await window.api.compilaciones.operar('eliminarKeystore', { id: k.id }))
  }

  if (!a) return error ? <div className="vc-banner error">{error}</div> : <Esqueletos forma="lineas" cuantos={8} />
  const num = (v: string, min: number): number => Math.max(min, Math.trunc(Number(v)) || min)

  return (
    <div className="cmp-ajustes">
      {(error || guardado) && (
        <div className={`vc-banner ${error ? 'error' : 'ok'}`} role={error ? 'alert' : 'status'}>
          {error || guardado}
        </div>
      )}
      <Grupo titulo="Carpetas" ayuda="Fuera de ~/.odesk-agent a propósito: al cambiar de cuenta, Odesk mueve esa carpeta y movería gigas.">
        <Campo etiqueta="Artefactos" ayuda="APK, AAB e IPA: <carpeta>/<app>/<plataforma>/…">
          <code className="cmp-ruta">{a.carpetaArtefactos}</code>
          <button onClick={() => void elegir('artefactos')}>
            <IconoCarpeta /> Cambiar…
          </button>
        </Campo>
        <Campo etiqueta="Trabajo" ayuda="Temporales de cada compilación; se borran al terminar. Siempre en disco, nunca en tmpfs.">
          <code className="cmp-ruta">{a.carpetaTrabajo}</code>
          <button onClick={() => void elegir('trabajo')}>
            <IconoCarpeta /> Cambiar…
          </button>
        </Campo>
      </Grupo>

      <Grupo titulo="Retención" ayuda="Tras cada compilación se recortan los artefactos más viejos; los fijados nunca.">
        <Campo etiqueta="Últimas por proyecto, plataforma y entorno">
          <input type="number" min={1} max={100} value={a.retencionPorGrupo} onChange={(e) => void guardar({ retencionPorGrupo: num(e.target.value, 1) })} />
        </Campo>
        <Campo etiqueta="Máximo total (GB)">
          <input type="number" min={1} value={a.retencionTotalGb} onChange={(e) => void guardar({ retencionTotalGb: num(e.target.value, 1) })} />
        </Campo>
        <Campo etiqueta="Lo que sobra">
          <select value={a.retencionModo} onChange={(e) => void guardar({ retencionModo: e.target.value as 'papelera' | 'borrar' })}>
            <option value="papelera">A la papelera</option>
            <option value="borrar">Borrar definitivamente</option>
          </select>
        </Campo>
      </Grupo>

      <Grupo titulo="Recursos" ayuda="Antes de compilar se comprueba que haya espacio y memoria; si no, Odesk propone limpiar y no empieza.">
        <Campo etiqueta="Disco libre mínimo (GB)">
          <input type="number" min={1} value={a.discoMinimoGb} onChange={(e) => void guardar({ discoMinimoGb: num(e.target.value, 1) })} />
        </Campo>
        <Campo etiqueta="RAM disponible mínima (GB)">
          <input type="number" min={1} value={a.ramMinimaGb} onChange={(e) => void guardar({ ramMinimaGb: num(e.target.value, 1) })} />
        </Campo>
        <Campo etiqueta="Avisar si el disco baja de (GB)">
          <input type="number" min={1} value={a.avisoDiscoGb} onChange={(e) => void guardar({ avisoDiscoGb: num(e.target.value, 1) })} />
        </Campo>
        <Campo etiqueta="Compilaciones a la vez" ayuda="Una a la vez evita quedarse sin RAM; dos sobre la misma app nunca.">
          <select value={a.paralelas} onChange={(e) => void guardar({ paralelas: num(e.target.value, 1) })}>
            {[1, 2, 3, 4].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </Campo>
        <Campo etiqueta="Limpieza programada" ayuda="Retención, logs viejos y restos (nunca cachés tuyas).">
          <select value={a.limpiezaProgramada} onChange={(e) => void guardar({ limpiezaProgramada: e.target.value as AjustesCompilaciones['limpiezaProgramada'] })}>
            <option value="nunca">Nunca</option>
            <option value="diaria">Cada día</option>
            <option value="semanal">Cada semana</option>
          </select>
        </Campo>
        <Campo etiqueta="Descarga al celular (MB máx.)">
          <input type="number" min={1} value={a.descargaMovilMaxMb} onChange={(e) => void guardar({ descargaMovilMaxMb: num(e.target.value, 1) })} />
        </Campo>
      </Grupo>

      <Grupo titulo="Memoria de Gradle" ayuda="Se aplica por variables de entorno (GRADLE_OPTS) solo a las compilaciones de Odesk, sin tocar tus archivos.">
        <Campo etiqueta="Heap (-Xmx)">
          <input defaultValue={a.gradle.xmx} key={a.gradle.xmx} onBlur={(e) => MEMORIA_JVM.test(e.target.value) && void guardar({ gradle: { ...a.gradle, xmx: e.target.value } })} placeholder="4g" />
        </Campo>
        <Campo etiqueta="Metaspace">
          <input defaultValue={a.gradle.metaspace} key={a.gradle.metaspace} onBlur={(e) => MEMORIA_JVM.test(e.target.value) && void guardar({ gradle: { ...a.gradle, metaspace: e.target.value } })} placeholder="1g" />
        </Campo>
        <Campo etiqueta="Workers">
          <input type="number" min={1} placeholder="automático" defaultValue={a.gradle.workers ?? ''} key={String(a.gradle.workers)} onBlur={(e) => void guardar({ gradle: { ...a.gradle, workers: e.target.value ? num(e.target.value, 1) : null } })} />
        </Campo>
        <Campo etiqueta="Daemon de Gradle" ayuda="Apagado: la memoria se libera al terminar cada compilación.">
          <label className="interruptor">
            <input type="checkbox" checked={a.gradle.daemon} onChange={(e) => void guardar({ gradle: { ...a.gradle, daemon: e.target.checked } })} aria-label="Daemon de Gradle" />
            <span />
          </label>
        </Campo>
        {gradle?.sugerido && (
          <div className="cmp-sugerido">
            Sugerido para este equipo ({tamanoTexto(gradle.ramTotal ?? 0)} de RAM): -Xmx{gradle.sugerido.xmx}, Metaspace {gradle.sugerido.metaspace}, {gradle.sugerido.workers} workers.
            <button className="cmp-enlace" onClick={() => void guardar({ gradle: gradle.sugerido! })}>
              Usar sugerido
            </button>
          </div>
        )}
        {gradle && (
          <div className="cmp-sugerido">
            {gradle.aplicado ? <>Bloque de Odesk activo en <code>{gradle.archivo}</code>.</> : <>Si un proyecto pisa esa memoria, puedes escribirla en <code>{gradle.archivo}</code> (afecta a todos tus proyectos).</>}
            <button className="cmp-enlace" onClick={() => void bloque(!gradle.aplicado)}>
              {gradle.aplicado ? 'Quitar el bloque' : 'Escribir el bloque…'}
            </button>
          </div>
        )}
      </Grupo>

      <Grupo titulo="Rutas de herramientas" ayuda="Vacío = las del PATH de tu shell de login (nvm, JAVA_HOME, ANDROID_HOME).">
        {(
          [
            ['node', 'node', '/ruta/a/node'],
            ['eas', 'eas', '/ruta/a/eas'],
            ['java', 'java', '/usr/lib/jvm/java-17/bin/java'],
            ['androidSdk', 'Android SDK', '~/Android/Sdk']
          ] as const
        ).map(([clave, nombre, ejemplo]) => (
          <Campo key={clave} etiqueta={nombre}>
            <input defaultValue={a.rutas[clave] ?? ''} key={a.rutas[clave] ?? ''} placeholder={ejemplo} onBlur={(e) => e.target.value.trim() !== (a.rutas[clave] ?? '') && void guardar({ rutas: { ...a.rutas, [clave]: e.target.value.trim() || undefined } })} spellCheck={false} />
          </Campo>
        ))}
      </Grupo>

      <Grupo titulo="Keystores de Android" ayuda="Para firmar en Gradle directo. Las contraseñas se guardan cifradas con el llavero del sistema; el archivo nunca sale de tu equipo.">
        <ul className="cmp-keystores">
          {keystores.map((k) => (
            <li key={k.id}>
              <div>
                <strong>{k.nombre}</strong>
                <span>
                  {k.alias} · <code>{k.ruta}</code>
                  {!k.existe && <span className="chip chip-aviso">el archivo no está</span>}
                </span>
              </div>
              <span className="ag-espacio" />
              <button onClick={() => setNuevo({ id: k.id, nombre: k.nombre, ruta: k.ruta, alias: k.alias, claveAlmacen: '', claveLlave: '' })}>Editar</button>
              <button className="icono peligro" onClick={() => void quitarKeystore(k)} aria-label={`Quitar ${k.nombre}`}>
                <IconoBasura />
              </button>
            </li>
          ))}
        </ul>
        {nuevo ? (
          <div className="cmp-keystore-form">
            <input placeholder="Nombre (p. ej. Subida Play)" value={nuevo.nombre} onChange={(e) => setNuevo({ ...nuevo, nombre: e.target.value })} aria-label="Nombre del keystore" />
            <span className="cmp-valor">
              <input placeholder="Ruta del .jks" value={nuevo.ruta} onChange={(e) => setNuevo({ ...nuevo, ruta: e.target.value })} aria-label="Ruta del keystore" spellCheck={false} />
              <button onClick={() => void window.api.compilaciones.operar('elegirKeystore', {}).then((r) => r && setNuevo((n) => (n ? { ...n, ruta: r } : n)))}>Elegir…</button>
            </span>
            <input placeholder="Alias de la llave" value={nuevo.alias} onChange={(e) => setNuevo({ ...nuevo, alias: e.target.value })} aria-label="Alias" spellCheck={false} />
            <input type="password" placeholder={nuevo.id ? 'Contraseña del almacén (vacío = no cambiar)' : 'Contraseña del almacén'} value={nuevo.claveAlmacen} onChange={(e) => setNuevo({ ...nuevo, claveAlmacen: e.target.value })} aria-label="Contraseña del almacén" autoComplete="off" />
            <input type="password" placeholder="Contraseña de la llave (vacío = la misma)" value={nuevo.claveLlave} onChange={(e) => setNuevo({ ...nuevo, claveLlave: e.target.value })} aria-label="Contraseña de la llave" autoComplete="off" />
            <div className="cmp-fila-botones">
              <button onClick={() => setNuevo(null)}>Cancelar</button>
              <button className="primario" onClick={() => void guardarKeystore()} disabled={!nuevo.nombre.trim() || !nuevo.ruta.trim() || !nuevo.alias.trim() || (!nuevo.id && !nuevo.claveAlmacen)}>
                Guardar
              </button>
            </div>
          </div>
        ) : (
          <button className="cmp-enlace" onClick={() => setNuevo({ nombre: '', ruta: '', alias: '', claveAlmacen: '', claveLlave: '' })}>
            <IconoMas /> Añadir keystore
          </button>
        )}
      </Grupo>
    </div>
  )
}
