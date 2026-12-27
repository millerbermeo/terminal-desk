import { useState } from 'react'
import { equipoActual, equipoJusto, fijarPreferenciaAhorro, preferenciaAhorro, SCROLLBACK_AHORRO, useAhorro, type Equipo, type PreferenciaAhorro } from '../ahorro'

const OPCIONES: { valor: PreferenciaAhorro; texto: string; titulo: string }[] = [
  { valor: 'auto', texto: 'Automático', titulo: 'Se activa solo si este equipo es justo: pocos núcleos, poca memoria o sin tarjeta gráfica' },
  { valor: 'si', texto: 'Activado', titulo: 'Siempre activado en este equipo' },
  { valor: 'no', texto: 'Desactivado', titulo: 'Nunca en este equipo' }
]

/** `3000` → `3.000` (en español `toLocaleString` no separa los números de cuatro cifras). */
const miles = (n: number): string => String(n).replace(/\B(?=(\d{3})+$)/g, '.')

/** Lo que el navegador dice del equipo, en una frase. La memoria llega redondeada: de 8 GB en adelante no se distingue. */
function describirEquipo(e: Equipo): string {
  const partes: string[] = []
  if (e.nucleos !== undefined) partes.push(`${e.nucleos} ${e.nucleos === 1 ? 'núcleo' : 'núcleos'}`)
  if (e.memoriaGb !== undefined) partes.push(e.memoriaGb >= 8 ? '8 GB de memoria o más' : `unos ${e.memoriaGb} GB de memoria`)
  partes.push(e.sinGpu ? 'sin aceleración gráfica' : 'con aceleración gráfica')
  return partes.join(' · ')
}

/**
 * Ajustes → Rendimiento: el modo ahorro (`renderer/ahorro.ts`). La preferencia es de este equipo y se aplica al momento en todas las
 * ventanas abiertas.
 */
export function Rendimiento() {
  const [preferencia, setPreferencia] = useState(preferenciaAhorro)
  const activo = useAhorro()
  const equipo = equipoActual()
  const elegir = (valor: PreferenciaAhorro): void => {
    fijarPreferenciaAhorro(valor)
    setPreferencia(valor)
  }
  return (
    <main className="acerca">
      <header className="tareas-barra">
        <h2 className="vd-titulo">Rendimiento</h2>
      </header>
      <div className="acerca-contenido">
        <section className="vd-bloque" aria-labelledby="rendimiento-ahorro">
          <h4 id="rendimiento-ahorro">Modo ahorro</h4>
          <p>
            Reduce el uso de procesador, tarjeta gráfica y memoria. No quita ninguna función: cambia cómo se dibuja la interfaz y cuánto
            historial guardan las terminales.
          </p>
          <div className="segmentado" role="radiogroup" aria-label="Modo ahorro">
            {OPCIONES.map((o) => (
              <button key={o.valor} type="button" role="radio" aria-checked={preferencia === o.valor} className={preferencia === o.valor ? 'on' : ''} title={o.titulo} onClick={() => elegir(o.valor)}>
                {o.texto}
              </button>
            ))}
          </div>
          <p role="status">
            Ahora está <strong>{activo ? 'activado' : 'desactivado'}</strong>
            {preferencia === 'auto' && (equipoJusto(equipo) ? ' porque este equipo es justo' : ' porque este equipo va sobrado')}. Este equipo:{' '}
            {describirEquipo(equipo)}.
          </p>
        </section>
        <section className="vd-bloque" aria-labelledby="rendimiento-cambios">
          <h4 id="rendimiento-cambios">Qué cambia con el modo ahorro</h4>
          <ul className="acerca-enlaces">
            <li>Se quitan las animaciones que no paran (brillos, latidos, halos y el fondo animado de «Ver trabajo»).</li>
            <li>Lo que aparece o cambia lo hace al instante, sin animación de entrada ni transición.</li>
            <li>Los indicadores de carga siguen girando, pero a saltos y más despacio.</li>
            <li>El cursor de las terminales no parpadea.</li>
            <li>Cada terminal guarda {miles(SCROLLBACK_AHORRO)} líneas de historial en vez de 10.000.</li>
          </ul>
          <p>
            Mientras algo se anima en pantalla, la app dibuja un fotograma por cada refresco del monitor. Con el Asistente trabajando eso
            puede ocupar un núcleo entero y buena parte de la tarjeta gráfica; con el modo ahorro baja a cerca de una décima parte.
          </p>
        </section>
      </div>
    </main>
  )
}
