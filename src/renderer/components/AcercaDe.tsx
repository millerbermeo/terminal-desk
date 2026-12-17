/**
 * «Acerca de»: qué es Odesk Code y los avisos de licencia del software de terceros que se distribuye con la app. FFmpeg (GPL v3) va
 * como programa aparte (ffmpeg-static) y Odesk solo lo ejecuta; su licencia completa viaja en el instalador
 * (`resources/licencias/ffmpeg.LICENSE`) y en `LICENCIAS-TERCEROS.md`.
 */
export function AcercaDe() {
  return (
    <main className="acerca">
      <header className="tareas-barra">
        <h2 className="vd-titulo">Acerca de Odesk Code</h2>
      </header>
      <div className="acerca-contenido">
        <section className="vd-bloque">
          <h4>Odesk Code</h4>
          <p>Proyectos, terminales y asistentes de IA en una sola app de escritorio.</p>
        </section>
        <section className="vd-bloque" aria-labelledby="acerca-ffmpeg">
          <h4 id="acerca-ffmpeg">FFmpeg</h4>
          <p>
            El módulo Videos usa <strong>FFmpeg 7.0.2</strong> (compilación estática de John Van Sickle, distribuida con el paquete{' '}
            <code>ffmpeg-static</code> 5.3) para convertir, montar y codificar los videos. Se ejecuta siempre como un programa aparte: Odesk no
            lo enlaza ni lo modifica.
          </p>
          <p>
            FFmpeg es software libre bajo la <strong>Licencia Pública General de GNU, versión 3</strong> (GPL v3). Esta compilación incluye
            bibliotecas con licencia GPL (x264, x265 y otras). Puedes redistribuirlo y modificarlo bajo los términos de esa licencia; se
            distribuye SIN NINGUNA GARANTÍA.
          </p>
          <ul className="acerca-enlaces">
            <li>
              Código fuente de FFmpeg: <code>https://ffmpeg.org/download.html</code> (versión 7.0.2)
            </li>
            <li>
              Compilación estática y su receta: <code>https://johnvansickle.com/ffmpeg/</code>
            </li>
            <li>
              Paquete: <code>https://github.com/eugeneware/ffmpeg-static</code>
            </li>
            <li>
              Texto completo de la GPL v3: <code>https://www.gnu.org/licenses/gpl-3.0.html</code> y en la carpeta de recursos de la app
              (<code>licencias/ffmpeg.LICENSE</code>).
            </li>
          </ul>
          <p className="ayuda">FFmpeg es una marca de Fabrice Bellard, creador del proyecto FFmpeg.</p>
        </section>
        <section className="vd-bloque">
          <h4>Voces</h4>
          <p>
            <strong>Kokoro-82M</strong> (licencia Apache-2.0, de hexgrad) a través de <strong>Kokoro-FastAPI</strong> (Apache-2.0): Odesk no los
            incluye; los descarga en este equipo la primera vez (con <strong>uv</strong>, MIT/Apache-2.0, un Python propio y los paquetes que
            fija Kokoro-FastAPI, como PyTorch, BSD-3-Clause, y espeak-ng, GPL-3.0), comprobando sus huellas, y los ejecuta como un programa
            aparte que solo escucha dentro del equipo.
          </p>
          <p>
            <strong>piper</strong> (licencia MIT, de Rhasspy) y sus voces se descargan al primer uso desde sus publicaciones oficiales y se
            comprueban con su huella SHA-256. Cada voz tiene su propia licencia (ver la ficha del modelo en Hugging Face,{' '}
            <code>rhasspy/piper-voices</code>).
          </p>
          <p>
            <strong>Azure Speech</strong> es un servicio de Microsoft que se usa con la clave de la propia persona y según sus condiciones.
          </p>
        </section>
        <section className="vd-bloque">
          <h4>Tipografía</h4>
          <p>
            <strong>Inter</strong> (Rasmus Andersson), licencia SIL Open Font License 1.1.
          </p>
        </section>
        <p className="ayuda">La lista completa de licencias de terceros está en el archivo LICENCIAS-TERCEROS.md que acompaña al instalador.</p>
      </div>
    </main>
  )
}
