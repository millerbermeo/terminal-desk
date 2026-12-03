import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  DESCRIPCION_MOTOR,
  ENTORNO_LOCAL,
  ENTORNO_PRODUCCION,
  formatosDe,
  NOMBRE_FORMATO,
  NOMBRE_MOTOR,
  tamanoTexto,
  type AvisoConfig,
  type ConfigCompilacion,
  type Formato,
  type IdMotor,
  type OpcionesProyecto,
  type Plataforma,
  type RecursosInsuficientes,
  type ResumenCompilacion
} from '@shared/compilaciones'
import type { Proyecto } from '@shared/modelos'
import { Esqueletos } from '../components/Cargando'
import { EstadoVacio } from '../components/EstadoVacio'
import { IconoAlerta, IconoCelular, IconoChevron } from '../components/Iconos'
import { IconoAndroid, IconoApple, IconoEquipo, IconoMartillo, IconoNubeSubir, IconoPaquete, IconoRepetir, IconoSimulador, IconoTienda } from './Iconos'
import { Paso, Tarjeta } from './Tarjeta'
import { Entornos } from './Entornos'

interface Props {
  proyectos: Proyecto[]
  onIniciada(id: string): void
  onIrA(pestana: 'almacenamiento' | 'ajustes' | 'diagnostico'): void
}

const CLAVE_PROYECTO = 'compilaciones:proyecto'
const ICONO_MOTOR: Record<IdMotor, ReactNode> = { 'eas-local': <IconoEquipo tam={22} />, gradle: <IconoMartillo tam={22} />, 'eas-nube': <IconoNubeSubir tam={22} />, xcode: <IconoMartillo tam={22} /> }
const ICONO_FORMATO: Record<Formato, ReactNode> = { apk: <IconoPaquete tam={22} />, aab: <IconoTienda tam={22} />, 'ios-simulador': <IconoSimulador tam={22} />, 'ios-interna': <IconoCelular />, 'ios-tienda': <IconoTienda tam={22} /> }
const DETALLE_FORMATO: Record<Formato, string> = {
  apk: 'Se instala directo en el teléfono',
  aab: 'Para subir a Google Play',
  'ios-simulador': '.app para el simulador de Xcode',
  'ios-interna': '.ipa ad hoc para dispositivos registrados',
  'ios-tienda': '.ipa para App Store / TestFlight'
}

type Resultado = { motivo: string; avisos?: AvisoConfig[]; recursos?: RecursosInsuficientes } | null

/** «Nueva compilación»: Proyecto → App → Plataforma → Motor → Entorno → Formato → Resumen → Compilar. */
export function Nueva({ proyectos, onIniciada, onIrA }: Props) {
  const [proyectoId, setProyectoId] = useState(() => localStorage.getItem(CLAVE_PROYECTO) ?? proyectos[0]?.id ?? '')
  const [opciones, setOpciones] = useState<OpcionesProyecto | null>(null)
  const [cargando, setCargando] = useState(false)
  const [errorOpciones, setErrorOpciones] = useState('')
  const [config, setConfig] = useState<ConfigCompilacion | null>(null)
  const [resumen, setResumen] = useState<ResumenCompilacion | null>(null)
  const [errorResumen, setErrorResumen] = useState('')
  const [iniciando, setIniciando] = useState(false)
  const [resultado, setResultado] = useState<Resultado>(null)
  const [verPerfil, setVerPerfil] = useState(false)
  const [entornosAbierto, setEntornosAbierto] = useState(false)
  const [backend, setBackend] = useState<Record<string, { ok: boolean; detalle: string } | 'comprobando'>>({})
  const pedido = useRef(0)

  useEffect(() => {
    if (!proyectos.some((p) => p.id === proyectoId) && proyectos[0]) setProyectoId(proyectos[0].id)
  }, [proyectos, proyectoId])

  const disponible = useCallback((o: OpcionesProyecto, plataforma: Plataforma, motor: IdMotor): boolean => !!o.motores.find((m) => m.plataforma === plataforma && m.motor === motor)?.disponible, [])
  const motorPara = useCallback(
    (o: OpcionesProyecto, plataforma: Plataforma): IdMotor | undefined => (plataforma === 'android' ? (['eas-local', 'gradle', 'eas-nube'] as IdMotor[]) : (['eas-local', 'xcode', 'eas-nube'] as IdMotor[])).find((m) => disponible(o, plataforma, m)),
    [disponible]
  )

  const base = useCallback(
    (o: OpcionesProyecto, cambios: Partial<ConfigCompilacion> = {}): ConfigCompilacion | null => {
      if (!o.app) return null
      const plataforma = cambios.plataforma ?? 'android'
      const motor = cambios.motor && disponible(o, plataforma, cambios.motor) ? cambios.motor : motorPara(o, plataforma)
      if (!motor) return null
      const formato = cambios.formato && formatosDe(plataforma, motor).includes(cambios.formato) ? cambios.formato : formatosDe(plataforma, motor)[0]!
      const entorno = cambios.entorno && o.entornos.some((e) => e.id === cambios.entorno) ? cambios.entorno : ENTORNO_LOCAL
      return {
        proyectoId: o.app ? proyectoId : '',
        app: o.app.ruta,
        plataforma,
        motor,
        entorno,
        formato,
        ...(cambios.variante ? { variante: cambios.variante } : {}),
        ...(cambios.perfilBase && o.app.perfiles.includes(cambios.perfilBase) ? { perfilBase: cambios.perfilBase } : {}),
        ...(cambios.autoIncremento !== undefined ? { autoIncremento: cambios.autoIncremento } : {}),
        ...(cambios.keystoreId && o.keystores.some((k) => k.id === cambios.keystoreId) ? { keystoreId: cambios.keystoreId } : {}),
        ...(o.ipElegida ? { ip: cambios.ip && o.ips.some((i) => i.ip === cambios.ip) ? cambios.ip : o.ipElegida } : {})
      }
    },
    [disponible, motorPara, proyectoId]
  )

  const cargar = useCallback(
    async (app?: string, conservar?: ConfigCompilacion): Promise<void> => {
      if (!proyectoId) return
      const n = ++pedido.current
      setCargando(true)
      setErrorOpciones('')
      setResultado(null)
      try {
        const o = await window.api.compilaciones.operar('opciones', { proyectoId, ...(app !== undefined ? { app } : {}) })
        if (n !== pedido.current) return
        setOpciones(o)
        setConfig(base(o, conservar ?? o.ultima ?? {}))
      } catch (err) {
        if (n === pedido.current) setErrorOpciones((err as Error).message)
      } finally {
        if (n === pedido.current) setCargando(false)
      }
    },
    [proyectoId, base]
  )

  useEffect(() => {
    if (proyectoId) localStorage.setItem(CLAVE_PROYECTO, proyectoId)
    setOpciones(null)
    setConfig(null)
    setResumen(null)
    void cargar()
  }, [proyectoId]) // eslint-disable-line react-hooks/exhaustive-deps

  // Resumen del perfil final (con extends fusionado y variables), con una pequeña espera tras cada cambio.
  useEffect(() => {
    if (!config) return setResumen(null)
    let vigente = true
    setErrorResumen('')
    const t = setTimeout(() => {
      window.api.compilaciones
        .operar('resumen', { config })
        .then((r) => vigente && setResumen(r))
        .catch((err: Error) => vigente && (setResumen(null), setErrorResumen(err.message)))
    }, 250)
    return () => {
      vigente = false
      clearTimeout(t)
    }
  }, [config])

  const cambiar = (cambios: Partial<ConfigCompilacion>): void => {
    if (!opciones || !config) return
    setResultado(null)
    setConfig(base(opciones, { ...config, ...cambios }))
  }

  const preset = (p: 'local-apk' | 'prod-aab' | 'ios-sim'): void => {
    if (!opciones) return
    setResultado(null)
    if (p === 'local-apk') setConfig(base(opciones, { plataforma: 'android', entorno: ENTORNO_LOCAL, formato: 'apk' }))
    else if (p === 'prod-aab') setConfig(base(opciones, { plataforma: 'android', entorno: ENTORNO_PRODUCCION, formato: 'aab' }))
    else setConfig(base(opciones, { plataforma: 'ios', entorno: ENTORNO_LOCAL, formato: 'ios-simulador' }))
  }

  const compilar = async (ignorarAvisos = false): Promise<void> => {
    if (!config) return
    setIniciando(true)
    setResultado(null)
    try {
      const r = await window.api.compilaciones.operar('iniciar', { config, ignorarAvisos })
      if (r.ok) onIniciada(r.compilacion.id)
      else {
        setResultado({ motivo: r.motivo, ...(r.avisos ? { avisos: r.avisos } : {}), ...(r.recursos ? { recursos: r.recursos } : {}) })
        if (/Creé \.env\.appbuild/.test(r.motivo)) setEntornosAbierto(true)
      }
    } catch (err) {
      setResultado({ motivo: (err as Error).message })
    } finally {
      setIniciando(false)
    }
  }

  const comprobar = async (url: string): Promise<void> => {
    setBackend((b) => ({ ...b, [url]: 'comprobando' }))
    const r = await window.api.compilaciones.operar('comprobarBackend', { url }).catch((err: Error) => ({ ok: false, detalle: err.message }))
    setBackend((b) => ({ ...b, [url]: r }))
  }

  // Compilar con Ctrl+Intro (atajo del módulo).
  useEffect(() => {
    const tecla = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && config && !iniciando && document.querySelector('.cmp-nueva')?.closest('[data-visible="si"]')) {
        e.preventDefault()
        void compilar()
      }
    }
    window.addEventListener('keydown', tecla)
    return () => window.removeEventListener('keydown', tecla)
  })

  const urls = useMemo(() => (resumen ? resumen.variables.filter((v) => /^https?:\/\//.test(v.valor)).map((v) => v.valor) : []), [resumen])
  const app = opciones?.app
  const motoresPlat = opciones && config ? opciones.motores.filter((m) => m.plataforma === config.plataforma) : []
  const autoInc = config ? (config.autoIncremento ?? (config.entorno !== ENTORNO_LOCAL && !!resumen?.autoIncrementoPerfil)) : false
  const usaGradle = config?.motor === 'gradle' || config?.motor === 'xcode'
  const bloqueado = !!resumen?.avisos.some((a) => a.bloquea)
  let n = 0

  if (!proyectos.length) return <EstadoVacio icono={<IconoPaquete tam={28} />} titulo="Aún no hay proyectos" texto="Agrega la carpeta de tu app (Expo o React Native) como proyecto desde la barra lateral y vuelve aquí para compilarla." />

  return (
    <div className="cmp-nueva">
      <div className="cmp-presets" role="group" aria-label="Atajos de configuración">
        <button onClick={() => preset('local-apk')} disabled={!app}>
          <IconoAndroid /> Local APK
        </button>
        <button onClick={() => preset('prod-aab')} disabled={!app}>
          <IconoTienda /> Producción AAB
        </button>
        <button onClick={() => preset('ios-sim')} disabled={!app || !opciones?.motores.some((m) => m.plataforma === 'ios' && m.disponible)} title={opciones?.motores.some((m) => m.plataforma === 'ios' && m.disponible) ? undefined : 'Necesita macOS o EAS nube'}>
          <IconoApple /> iOS simulador
        </button>
        <button onClick={() => opciones?.ultima && (setResultado(null), setConfig(base(opciones, opciones.ultima)))} disabled={!opciones?.ultima} title={opciones?.ultima ? 'Misma configuración que la última vez en esta app' : 'Todavía no has compilado esta app'}>
          <IconoRepetir /> Repetir la última
        </button>
      </div>

      <Paso n={++n} titulo="Proyecto">
        <select className="cmp-select" value={proyectoId} onChange={(e) => setProyectoId(e.target.value)} aria-label="Proyecto">
          {proyectos.map((p) => (
            <option key={p.id} value={p.id}>
              {p.nombre}
            </option>
          ))}
        </select>
      </Paso>

      {cargando && !opciones && <Esqueletos forma="tarjetas" cuantos={3} texto="Buscando apps en el proyecto…" />}
      {errorOpciones && (
        <div className="vc-banner error" role="alert">
          {errorOpciones}
        </div>
      )}
      {opciones && !opciones.apps.length && (
        <EstadoVacio
          icono={<IconoPaquete tam={28} />}
          titulo="No encontré ninguna app móvil en este proyecto"
          texto="Busqué eas.json, app.json/app.config.* de Expo y package.json con react-native en la carpeta y hasta 3 niveles por debajo. Si la app está en otro sitio, agrega esa carpeta como proyecto."
          variante="compacto"
        />
      )}

      {opciones && app && config && (
        <>
          {opciones.apps.length > 1 && (
            <Paso n={++n} titulo="App">
              <div className="cmp-tarjetas" role="radiogroup" aria-label="App del monorepo">
                {opciones.apps.map((a) => (
                  <Tarjeta key={a.ruta} activa={a.ruta === app.ruta} icono={<IconoPaquete tam={22} />} titulo={a.nombre} detalle={`${a.ruta || '(raíz)'} · ${a.tipo === 'rn-bare' ? 'React Native' : a.tipo === 'expo-nativo' ? 'Expo + nativo' : 'Expo'} · ${a.gestor}`} onElegir={() => void cargar(a.ruta)} />
                ))}
              </div>
            </Paso>
          )}

          <Paso n={++n} titulo="Plataforma">
            <div className="cmp-tarjetas dos" role="radiogroup" aria-label="Plataforma">
              {(['android', 'ios'] as Plataforma[]).map((p) => {
                const alguno = opciones.motores.some((m) => m.plataforma === p && m.disponible)
                return (
                  <Tarjeta
                    key={p}
                    activa={config.plataforma === p}
                    deshabilitada={!alguno}
                    icono={p === 'android' ? <IconoAndroid tam={30} /> : <IconoApple tam={30} />}
                    titulo={p === 'android' ? 'Android' : 'iOS'}
                    detalle={p === 'android' ? 'APK o AAB' : 'Simulador, ad hoc o App Store'}
                    motivo={opciones.motores.find((m) => m.plataforma === p)?.motivo}
                    onElegir={() => cambiar({ plataforma: p, motor: undefined as never, formato: undefined as never })}
                  />
                )
              })}
            </div>
          </Paso>

          <Paso n={++n} titulo="Motor">
            <div className="cmp-tarjetas" role="radiogroup" aria-label="Motor">
              {motoresPlat.map((m) => (
                <Tarjeta
                  key={m.motor}
                  activa={config.motor === m.motor}
                  deshabilitada={!m.disponible}
                  icono={ICONO_MOTOR[m.motor]}
                  titulo={NOMBRE_MOTOR[m.motor]}
                  detalle={DESCRIPCION_MOTOR[m.motor]}
                  motivo={
                    <>
                      {m.motivo}
                      {m.alternativa && motoresPlat.find((x) => x.motor === m.alternativa)?.disponible && (
                        <button className="cmp-enlace" onClick={(e) => (e.stopPropagation(), cambiar({ motor: m.alternativa! }))}>
                          Usar {NOMBRE_MOTOR[m.alternativa]}
                        </button>
                      )}
                    </>
                  }
                  onElegir={() => cambiar({ motor: m.motor })}
                />
              ))}
            </div>
            {config.motor === 'eas-nube' && <p className="cmp-nota aviso">EAS nube gasta créditos de tu cuenta de Expo y sube el código del proyecto a sus servidores.</p>}
          </Paso>

          <Paso
            n={++n}
            titulo="Entorno (backend)"
            accion={
              <button className="cmp-enlace" onClick={() => setEntornosAbierto(true)}>
                Entornos y variables…
              </button>
            }
          >
            <div className="cmp-tarjetas" role="radiogroup" aria-label="Entorno">
              {opciones.entornos.map((e) => (
                <Tarjeta key={e.id} activa={config.entorno === e.id} titulo={e.nombre} detalle={`.env.appbuild.${e.id}${e.perfilBase ? ` · base ${e.perfilBase}` : ''}`} onElegir={() => cambiar({ entorno: e.id, perfilBase: undefined as never, autoIncremento: undefined as never })} />
              ))}
            </div>
            {opciones.ips.length > 1 && resumen?.variables.some((v) => v.origen === 'entorno') && (
              <label className="cmp-linea">
                <span>IP de este PC para {'{{LAN_IP}}'}</span>
                <select className="cmp-select chico" value={config.ip ?? ''} onChange={(e) => cambiar({ ip: e.target.value })}>
                  {opciones.ips.map((i) => (
                    <option key={i.ip} value={i.ip}>
                      {i.ip} ({i.interfaz})
                    </option>
                  ))}
                </select>
              </label>
            )}
          </Paso>

          <Paso n={++n} titulo="Formato">
            <div className="cmp-tarjetas" role="radiogroup" aria-label="Formato">
              {formatosDe(config.plataforma, config.motor).map((f) => (
                <Tarjeta key={f} activa={config.formato === f} icono={ICONO_FORMATO[f]} titulo={NOMBRE_FORMATO[f]} detalle={DETALLE_FORMATO[f]} onElegir={() => cambiar({ formato: f })} />
              ))}
            </div>
            {usaGradle && (
              <div className="cmp-linea">
                <span>Variante</span>
                <div className="segmentado" role="radiogroup" aria-label="Variante">
                  {(['release', 'debug'] as const).map((v) => (
                    <button key={v} role="radio" aria-checked={(config.variante ?? 'release') === v} className={(config.variante ?? 'release') === v ? 'on' : ''} onClick={() => cambiar({ variante: v })}>
                      {v === 'release' ? 'Release (firmada)' : 'Debug (pruebas)'}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {config.motor === 'gradle' && (config.variante ?? 'release') === 'release' && (
              <label className="cmp-linea">
                <span>Keystore</span>
                {opciones.keystores.length ? (
                  <select className="cmp-select chico" value={config.keystoreId ?? ''} onChange={(e) => cambiar({ keystoreId: e.target.value || (undefined as never) })}>
                    <option value="">Elige un keystore…</option>
                    {opciones.keystores.map((k) => (
                      <option key={k.id} value={k.id} disabled={!k.existe}>
                        {k.nombre} ({k.alias}){k.existe ? '' : ' — no está el archivo'}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="ayuda">No hay keystores guardados.</span>
                )}
                <button className="cmp-enlace" onClick={() => onIrA('ajustes')}>
                  Gestionar keystores
                </button>
              </label>
            )}
          </Paso>

          <Paso n={++n} titulo="Resumen">
            {!resumen && !errorResumen && <Esqueletos forma="lineas" cuantos={3} texto="Resolviendo el perfil…" />}
            {errorResumen && (
              <div className="vc-banner error" role="alert">
                {errorResumen}
              </div>
            )}
            {resumen && (
              <div className="cmp-resumen">
                <dl className="cmp-datos">
                  <div>
                    <dt>Versión</dt>
                    <dd>{resumen.version?.version ?? '—'}</dd>
                  </div>
                  <div>
                    <dt>{config.plataforma === 'android' ? 'versionCode' : 'buildNumber'}</dt>
                    <dd>{(config.plataforma === 'android' ? resumen.version?.versionCode : resumen.version?.buildNumber) ?? (app.versionEasCli ? 'lo gestiona EAS' : '—')}</dd>
                  </div>
                  <div>
                    <dt>Perfil base</dt>
                    <dd>
                      {app.perfiles.length ? (
                        <select className="cmp-select chico" value={resumen.perfilBase} onChange={(e) => cambiar({ perfilBase: e.target.value })} aria-label="Perfil base de eas.json">
                          {app.perfiles.map((p) => (
                            <option key={p}>{p}</option>
                          ))}
                        </select>
                      ) : (
                        '—'
                      )}
                    </dd>
                  </div>
                  {(config.motor === 'eas-local' || config.motor === 'eas-nube') && (
                    <div>
                      <dt>Subir versión sola (autoIncrement)</dt>
                      <dd>
                        <label className="interruptor" title={config.entorno === ENTORNO_LOCAL ? 'Apagado por defecto en Local: una build de pruebas no gasta versionCode' : undefined}>
                          <input type="checkbox" checked={autoInc} onChange={(e) => cambiar({ autoIncremento: e.target.checked })} aria-label="autoIncrement" />
                          <span />
                        </label>
                      </dd>
                    </div>
                  )}
                </dl>
                <p className="cmp-archivo" title="Dónde quedará el artefacto (dentro de la carpeta de artefactos)">
                  <IconoPaquete /> {resumen.nombreArtefacto}
                </p>

                {resumen.avisos.length > 0 && (
                  <ul className="cmp-avisos">
                    {resumen.avisos.map((a, i) => (
                      <li key={i} className={a.bloquea ? 'bloquea' : ''}>
                        <IconoAlerta /> {a.texto}
                      </li>
                    ))}
                  </ul>
                )}

                {resumen.variables.length > 0 && (
                  <table className="cmp-tabla-vars">
                    <thead>
                      <tr>
                        <th>Variable</th>
                        <th>Valor</th>
                        <th>De</th>
                      </tr>
                    </thead>
                    <tbody>
                      {resumen.variables.map((v) => (
                        <tr key={v.clave} className={v.origen === 'entorno' ? 'del-entorno' : ''}>
                          <td>{v.clave}</td>
                          <td className={v.secreta ? 'secreta' : ''}>
                            {v.valor}
                            {urls.includes(v.valor) && /^https?:\/\//.test(v.valor) && (
                              <button className="cmp-enlace" onClick={() => void comprobar(v.valor)} disabled={backend[v.valor] === 'comprobando'}>
                                {backend[v.valor] === 'comprobando' ? 'comprobando…' : 'comprobar'}
                              </button>
                            )}
                            {backend[v.valor] && backend[v.valor] !== 'comprobando' && (
                              <span className={`chip ${(backend[v.valor] as { ok: boolean }).ok ? 'chip-ok' : 'chip-aviso'}`}>{(backend[v.valor] as { detalle: string }).detalle}</span>
                            )}
                          </td>
                          <td>{v.origen === 'entorno' ? 'entorno' : 'perfil'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                <button className="cmp-enlace" onClick={() => setVerPerfil((v) => !v)} aria-expanded={verPerfil}>
                  <span className={`chevron${verPerfil ? ' abierto' : ''}`}>
                    <IconoChevron />
                  </span>
                  {verPerfil ? 'Ocultar' : 'Ver'} el perfil final{config.motor.startsWith('eas') ? ' (__appbuild)' : ''}
                </button>
                {verPerfil && <pre className="cmp-json">{JSON.stringify(resumen.perfil, null, 2)}</pre>}
              </div>
            )}
          </Paso>

          {resultado && (
            <div className={`vc-banner ${resultado.avisos?.every((a) => !a.bloquea) && resultado.avisos.length ? 'aviso' : 'error'}`} role="alert">
              <div className="cmp-resultado">
                <strong>{resultado.motivo}</strong>
                {resultado.avisos?.map((a, i) => (
                  <span key={i}>• {a.texto}</span>
                ))}
                {resultado.recursos && (
                  <span>
                    Libre donde se compila: {tamanoTexto(resultado.recursos.discoLibreTrabajo)} · en artefactos: {tamanoTexto(resultado.recursos.discoLibreArtefactos)} · RAM disponible: {tamanoTexto(resultado.recursos.ramDisponible)}
                    {resultado.recursos.liberable.length > 0 && ` · se pueden liberar ${tamanoTexto(resultado.recursos.liberable.reduce((s, x) => s + x.bytes, 0))} limpiando`}
                  </span>
                )}
              </div>
              <span className="ag-espacio" />
              {resultado.recursos && <button onClick={() => onIrA('almacenamiento')}>Liberar espacio…</button>}
              {resultado.avisos?.length && resultado.avisos.every((a) => !a.bloquea) ? (
                <button className="primario" onClick={() => void compilar(true)} disabled={iniciando}>
                  Compilar igual
                </button>
              ) : null}
            </div>
          )}

          <footer className="cmp-pie">
            <span className="cmp-pie-texto">
              {app.nombre} · {config.plataforma === 'android' ? 'Android' : 'iOS'} · {NOMBRE_MOTOR[config.motor]} · {opciones.entornos.find((e) => e.id === config.entorno)?.nombre} · {NOMBRE_FORMATO[config.formato]}
            </span>
            <span className="ag-espacio" />
            <kbd className="cmp-kbd">Ctrl+Intro</kbd>
            <button className="primario cmp-compilar" onClick={() => void compilar()} disabled={iniciando || !resumen || bloqueado} title={bloqueado ? 'Resuelve los avisos marcados antes de compilar' : undefined}>
              {iniciando ? <span className="spinner" /> : <IconoMartillo />} Compilar
            </button>
          </footer>
        </>
      )}

      {entornosAbierto && opciones?.app && config && (
        <Entornos
          proyectoId={proyectoId}
          app={opciones.app}
          entornoInicial={config.entorno}
          onCerrar={() => {
            setEntornosAbierto(false)
            void cargar(opciones.app!.ruta, config)
          }}
        />
      )}
    </div>
  )
}
