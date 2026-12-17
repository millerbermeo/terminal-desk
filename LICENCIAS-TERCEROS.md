# Licencias de terceros

Odesk Code incluye o descarga el siguiente software de terceros. Este archivo acompaña al instalador
(`<recursos de la app>/licencias/`) y lo resume la pantalla **Ajustes → Acerca de**.

## FFmpeg 7.0.2 (módulo Videos)

- **Qué es**: compilación estática de FFmpeg de John Van Sickle (<https://johnvansickle.com/ffmpeg/>), distribuida con el paquete
  npm [`ffmpeg-static`](https://github.com/eugeneware/ffmpeg-static) 5.3.
- **Licencia**: GNU General Public License v3 o posterior (GPL-3.0-or-later). La compilación incluye bibliotecas GPL (x264, x265…).
  Texto completo: `licencias/ffmpeg.LICENSE` y <https://www.gnu.org/licenses/gpl-3.0.html>. Datos de la compilación:
  `licencias/ffmpeg.README`.
- **Código fuente**: <https://ffmpeg.org/download.html> (versión 7.0.2) y la receta de la compilación estática en la web de John Van
  Sickle (GPL v3 §6 d: el código fuente queda disponible en esos servidores).
- **Cómo se usa**: siempre como **programa aparte** (proceso hijo con su lista de argumentos). Odesk Code no enlaza FFmpeg ni sus
  bibliotecas, y no lo modifica. Puedes sustituirlo por otro ffmpeg con la variable de entorno `ODESK_FFMPEG`.
- FFmpeg es una marca de Fabrice Bellard.

## Kokoro (voz por defecto, servicio aparte)

- Modelo Kokoro-82M (<https://huggingface.co/hexgrad/Kokoro-82M>), licencia Apache-2.0, servido con Kokoro-FastAPI
  (<https://github.com/remsky/Kokoro-FastAPI>), licencia Apache-2.0.
- No se distribuye con el instalador ni se descarga desde Odesk: la persona ejecuta el servicio (p. ej. su imagen de Docker) y Odesk
  le envía el texto por HTTP (`KOKORO_URL`).

## piper (voz sin conexión, se descarga al primer uso)

- <https://github.com/rhasspy/piper>, versión 2023.11.14-2. Licencia MIT. Incluye espeak-ng (GPL v3) y onnxruntime (MIT).
- Voces desde <https://huggingface.co/rhasspy/piper-voices> (v1.0.0). Cada voz tiene su propia licencia en su ficha (`MODEL_CARD`).
- No se distribuye con el instalador: se descarga desde esas publicaciones y se comprueba con su huella SHA-256.

## Inter (tipografía de las capas de los videos)

- <https://rsms.me/inter/>, por Rasmus Andersson, vía `@fontsource-variable/inter`. SIL Open Font License 1.1.

## Resto de dependencias

Las demás bibliotecas (Electron, React, xterm.js, CodeMirror, node-pty, zod, mermaid, transformers.js, onnxruntime…) tienen
licencias permisivas (MIT, Apache-2.0, BSD); sus avisos van dentro de cada paquete en `node_modules`.
