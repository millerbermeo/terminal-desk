import { useEffect, useState } from 'react'
import { duracionTexto, esActiva, FASES_MOTOR, NOMBRE_FASE, porcentaje, progreso, restanteMs, tamanoTexto, type Compilacion, type DiagnosticoError } from '@shared/compilaciones'
import { confirmar } from '../confirmar'
import { EVENTO_EJECUTAR_EN_TERMINAL, type DetalleEjecutarEnTerminal } from '../components/Markdown'
import { IconoAlerta, IconoCarpetaAbierta, IconoChispa, IconoCopiar, IconoDetener, IconoTerminal } from '../components/Iconos'
import { IconoInstalar, IconoPin, IconoRepetir } from './Iconos'
import { Notas } from './Notas'
import { TerminalCompilacion } from './TerminalCompilacion'
import { claseEstado, descripcion, fechaCorta, mensajeAyuda, NOMBRE_ESTADO, versionTexto } from './util'

export type DestinoArreglo = 'ajustes' | 'almacenamiento' | 'diagnostico' | 'dispositivos'

interface Props {
  c: Compilacion
  onIrA(p: DestinoArreglo, compilacionId?: string): void
  onRecompilada(id: string): void
  onPedirAyuda(proyectoId: string, mensaje: string): void
}

function ejecutarEnTerminal(proyectoId: string, comando: string): void {
  window.dispatchEvent(new CustomEvent<DetalleEjecutarEnTerminal>(EVENTO_EJECUTAR_EN_TERMINAL, { detail: { proyectoId, comando, soloEscribir: true } }))
}

/** Reloj de 1 s mientras `activo`: la barra avanza con el tiempo dentro de cada fase. */
export function useAhora(activo: boolean): number {
  const [ahora, setAhora] = useState(Date.now())
  useEffect(() => {
    if (!activo) return
    const t = setInterval(() => setAhora(Date.now()), 1000)
    return () => clearInterval(t)
  }, [activo])
  return ahora
}

/** Ficha de una compilación: estado y fases, tiempo, terminal en vivo, errores explicados con su arreglo y el artefacto. */
export function Detalle({ c, onIrA, onRecompilada, onPedirAyuda }: Props) {
  const activa = esActiva(c.estado)
  const ahora = useAhora(activa)
  const [aviso, setAviso] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const fases = FASES_MOTOR[c.config.motor]
  const iActual = c.fase ? fases.indexOf(c.fase) : -1
  const transcurrido = c.inicio ? (c.fin ?? ahora) - c.inicio : 0
  const p = progreso(c, ahora)
  const pct = porcentaje(p)
  const restante = restanteMs(c, ahora)

  const avisar = (t: string): void => {
    setAviso(t)
    setTimeout(() => setAviso(''), 2500)
  }

  const cancelar = async (): Promise<void> => {
    if (!(await confirmar({ titulo: 'Cancelar la compilación', texto: 'Se detiene el proceso y todo lo que lanzó (Gradle, Metro…), se restaura eas.json y se borra la carpeta de trabajo.', etiqueta: 'Cancelar compilación', tono: 'aviso', cancelar: 'Seguir compilando' }))) return
    await window.api.compilaciones.operar('cancelar', { id: c.id })
  }

  const recompilar = async (): Promise<void> => {
    setOcupado(true)
    try {
      const r = await window.api.compilaciones.operar('recompilar', { id: c.id })
      if (r.ok) onRecompilada(r.compilacion.id)
      else avisar(r.motivo)
    } finally {
      setOcupado(false)
    }
  }

  const ayuda = async (): Promise<void> => {
    const { texto } = await window.api.compilaciones.operar('log', { id: c.id, lineas: 150 })
    onPedirAyuda(c.config.proyectoId, mensajeAyuda(c, texto))
  }

  const arreglar = (d: DiagnosticoError): void => {
    switch (d.arreglo) {
      case 'subir-memoria-gradle':
        return onIrA('ajustes')
      case 'abrir-almacenamiento':
        return onIrA('almacenamiento')
      case 'abrir-diagnostico':
        return onIrA('diagnostico')
      case 'desinstalar-anterior':
        return onIrA('dispositivos', c.id)
      case 'reintentar':
        return void recompilar()
      case 'aceptar-licencias':
      case 'eas-login':
        if (d.comando) ejecutarEnTerminal(c.config.proyectoId, d.comando)
        return
    }
  }

  const textoArreglo: Record<NonNullable<DiagnosticoError['arreglo']>, string> = {
    'subir-memoria-gradle': 'Subir la memoria de Gradle',
    'abrir-almacenamiento': 'Liberar espacio',
    'aceptar-licencias': 'Aceptar licencias en una terminal',
    'eas-login': 'Iniciar sesión en una terminal',
    'desinstalar-anterior': 'Ir a Dispositivos',
    'abrir-diagnostico': 'Abrir Diagnóstico',
    reintentar: 'Volver a compilar'
  }

  return (
    <article className="cmp-detalle" aria-label={`Compilación de ${c.appNombre}`}>
      <header className="cmp-detalle-cab">
        <div>
          <h3>
            {c.appNombre} <span className={`cmp-estado ${claseEstado(c.estado)}`}>{NOMBRE_ESTADO[c.estado]}</span>
            {c.fijada && (
              <span className="cmp-fijada" title="Fijada: la limpieza no la borra">
                <IconoPin lleno />
              </span>
            )}
          </h3>
          <p>
            {c.proyectoNombre} · {descripcion(c)}
            {versionTexto(c) ? ` · v${versionTexto(c)}` : ''}
            {c.git?.commit ? ` · ${c.git.rama ?? ''}@${c.git.commit}${c.git.sucio ? ' (con cambios)' : ''}` : ''}
          </p>
        </div>
        <span className="ag-espacio" />
        {aviso && <span className="chip">{aviso}</span>}
        {activa ? (
          <button className="peligro" onClick={() => void cancelar()}>
            <IconoDetener /> Cancelar
          </button>
        ) : (
          <>
            <button onClick={() => void window.api.compilaciones.operar('fijar', { id: c.id, fijada: !c.fijada })} title={c.fijada ? 'Quitar la protección contra la limpieza' : 'Proteger de la retención y la limpieza'} aria-pressed={!!c.fijada}>
              <IconoPin lleno={!!c.fijada} /> {c.fijada ? 'Fijada' : 'Fijar'}
            </button>
            <button onClick={() => void recompilar()} disabled={ocupado}>
              <IconoRepetir /> Recompilar
            </button>
          </>
        )}
      </header>

      {c.estado === 'en-cola' && c.motivoCola && <p className="cmp-nota">{c.motivoCola}</p>}

      <div className="cmp-progreso" aria-label="Progreso por fases">
        <ol className="cmp-fases">
          {fases.map((f, i) => {
            const hecha = c.estado === 'exito' || i < iActual
            const actual = activa && i === iActual
            const fallo = c.estado === 'error' && i === iActual
            return (
              <li key={f} className={hecha ? 'hecha' : actual ? 'actual' : fallo ? 'fallo' : ''} aria-current={actual ? 'step' : undefined}>
                <span className="cmp-fase-punto" aria-hidden="true" />
                {NOMBRE_FASE[f]}
              </li>
            )
          })}
        </ol>
        <div className="cmp-medidor-fila">
          <div className="cmp-medidor grande" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-valuetext={`${pct} %${c.fase ? ` · ${NOMBRE_FASE[c.fase]}` : ''}`}>
            <span className={activa ? 'vivo' : claseEstado(c.estado)} style={{ width: `${pct}%` }} />
          </div>
          <span className={`cmp-porcentaje ${activa ? 'vivo' : claseEstado(c.estado)}`}>{pct} %</span>
        </div>
        <p className="cmp-tiempos">
          {c.inicio ? `Transcurrido ${duracionTexto(transcurrido)}` : `En cola desde ${fechaCorta(c.creada)}`}
          {restante ? ` · quedan ~${duracionTexto(restante)}` : activa && c.estimadoMs ? ` · estimado ${duracionTexto(c.estimadoMs)} (según compilaciones anteriores)` : ''}
          {activa && c.fase === 'compilar' && c.tareas ? ` · ${c.tareas}${c.tareasEstimadas ? ` de ~${c.tareasEstimadas}` : ''} pasos del compilador` : ''}
          {c.descarga !== undefined ? ` · descargando ${Math.round(c.descarga * 100)} %` : ''}
          {c.urlNube && (
            <>
              {' · '}
              <a href={c.urlNube} target="_blank" rel="noreferrer">
                ver en expo.dev
              </a>
            </>
          )}
        </p>
      </div>

      {c.estado === 'exito' && c.artefacto && (
        <div className={`cmp-artefacto${c.artefacto.borrado ? ' borrado' : ''}`}>
          <div>
            <strong>{c.artefacto.nombre}</strong>
            <span>
              {tamanoTexto(c.artefacto.tamano)} · {c.artefacto.borrado ? 'ya no está en disco (limpieza o retención)' : c.artefacto.ruta}
            </span>
          </div>
          <span className="ag-espacio" />
          {!c.artefacto.borrado && (
            <>
              <button onClick={() => void window.api.compilaciones.operar('mostrarArtefacto', { id: c.id }).catch((e: Error) => avisar(e.message))}>
                <IconoCarpetaAbierta /> Abrir carpeta
              </button>
              <button onClick={() => void navigator.clipboard.writeText(c.artefacto!.ruta).then(() => avisar('Ruta copiada'))}>
                <IconoCopiar /> Copiar ruta
              </button>
              {(c.config.formato === 'apk' || c.config.formato === 'aab' || c.config.formato === 'ios-simulador' || c.config.formato === 'ios-interna') && (
                <button className="primario" onClick={() => onIrA('dispositivos', c.id)}>
                  <IconoInstalar /> Instalar
                </button>
              )}
            </>
          )}
        </div>
      )}

      {c.estado === 'exito' && c.git?.commit && <Notas key={`notas-${c.id}`} c={c} avisar={avisar} />}

      {c.estado === 'error' && c.error && (
        <div className="cmp-error" role="alert">
          {c.error.diagnosticos.length > 0 ? (
            c.error.diagnosticos.map((d) => (
              <div key={d.id} className="cmp-diagnostico">
                <h4>
                  <IconoAlerta /> {d.titulo}
                </h4>
                <p>
                  <strong>Causa:</strong> {d.causa}
                </p>
                <p>
                  <strong>Solución:</strong> {d.solucion}
                </p>
                {d.linea && <code className="cmp-linea-log">{d.linea}</code>}
                <div className="cmp-fila-botones">
                  {d.comando && (
                    <>
                      <code className="cmp-comando">{d.comando}</code>
                      <button onClick={() => void navigator.clipboard.writeText(d.comando!).then(() => avisar('Comando copiado'))}>
                        <IconoCopiar /> Copiar comando
                      </button>
                      <button onClick={() => ejecutarEnTerminal(c.config.proyectoId, d.comando!)} title="Lo escribe en una terminal de Odesk del proyecto (si lleva sudo, te pedirá la contraseña allí)">
                        <IconoTerminal /> Abrir en terminal
                      </button>
                    </>
                  )}
                  {d.arreglo && d.arreglo !== 'aceptar-licencias' && d.arreglo !== 'eas-login' && (
                    <button className="primario" onClick={() => arreglar(d)}>
                      {textoArreglo[d.arreglo]}
                    </button>
                  )}
                </div>
              </div>
            ))
          ) : (
            <pre className="cmp-resumen-error">{c.error.resumen}</pre>
          )}
          <div className="cmp-fila-botones">
            <button onClick={() => void ayuda()}>
              <IconoChispa /> Pedir ayuda al Asistente
            </button>
          </div>
        </div>
      )}

      <TerminalCompilacion key={c.id} id={c.id} viva={!!c.ptyViva} nombreLog={`${c.appNombre}-${c.config.plataforma}-${c.config.entorno}-${c.id.slice(0, 8)}.log`} />
    </article>
  )
}
