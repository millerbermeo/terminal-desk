# Videos: tutoriales de cualquier app

El módulo **Videos** hace videos tutoriales (paso a paso, con voz, subtítulos y toques resaltados) de una app Android, una web, el escritorio o un archivo de video ya grabado. Todo es gratis y local salvo la voz en línea (opcional); la voz por defecto (Kokoro) la instala y arranca Odesk en este mismo equipo, sin Docker. No usa Remotion: las capas se pintan con HTML/CSS en una ventana oculta de Electron y se montan con **ffmpeg** (`ffmpeg-static`, siempre como proceso aparte).

La **fuente única de verdad es el guion** (JSON validado, `shared/videos-guion.ts`): pasos → tramos (recorte de un clip, velocidad, narración, subtítulo, toques). La interfaz, la IA y el celular solo editan el guion; el montaje sale entero de él.

## Dónde está cada cosa

| Qué | Dónde |
| --- | --- |
| Tipos, operaciones, voces, ajustes | `src/shared/videos.ts` (copia en `terminal-desk-mobile/src/escritorio/videos.ts`) |
| Validación del guion (sin credenciales, rangos) | `src/shared/videos-guion.ts` |
| Línea de tiempo, disposición, toques, subtítulos por frases | `src/shared/videos-tiempos.ts` (puro) |
| Capas HTML (fondo, subtítulo, máscara, anillo, tarjetas) | `src/shared/videos-capas.ts` (puro) |
| Argumentos de ffmpeg | `src/shared/videos-ffmpeg.ts` (puro) |
| Herramientas MCP `video_*` | `src/shared/videos-herramientas.ts` → `src/main/videos/ia.ts` |
| Servicio (CRUD, cola, grabación, ajustes) | `src/main/videos/servicio.ts` → `ServicioVideos` |
| Montaje | `src/main/videos/montaje.ts` |
| Caché por huella con LRU | `src/main/videos/cache.ts` |
| Orígenes | `src/main/videos/origenes/{android,web,escritorio,archivo}.ts` |
| Voz | `src/main/videos/voz/{kokoro,kokoro-local,azure,piper,prueba,servicio}.ts`; cifras en palabras: `src/shared/videos-voz-texto.ts` (puro) |
| Interfaz | `src/renderer/videos/*`, `diseno/videos.css`, «Acerca de» en `components/AcercaDe.tsx` |
| Celular | `terminal-desk-mobile/src/features/remoto/pantallas/videos-screen.tsx` (sin editor: lista, estado, generar, descargar con «Abrir con…») |

Canales: `videos:operar` (todas las operaciones, `OperacionesVideos`) y `videos:evento` (progreso, grabación). Módulo remoto `videos` en `shared/remoto-modulos.ts`: leer libre; montar/cancelar/descargar con desbloqueo; borrar con contraseña.

## Almacenamiento

- **Metadatos** (videos, guiones, temas, ajustes): `~/.odesk-agent/videos/` (personales de la cuenta).
- **Clips y caché**: `~/.cache/odesk-videos` (`%LOCALAPPDATA%\odesk-videos`, `~/Library/Caches/odesk-videos`). Fuera de `~/.odesk-agent` a propósito: `cambiarPerfil` movería gigas al cambiar de cuenta. Tope por defecto 20 GB con limpieza LRU (lo que usa el montaje en curso nunca se borra) y botón «Vaciar caché».
- **Exportaciones**: `~/Vídeos/Odesk Code` (o la carpeta de Ajustes). «Quitar» manda el archivo a la papelera. `abrirCarpeta` solo abre exportaciones conocidas o la carpeta de exportación.

**Carpeta de trabajo.** Lo temporal (capas, montajes, fotogramas y lo crudo de cada grabación) va a `<caché>/trabajo/p<pid>-…/`, una
por cada Odesk abierto, con `dueno.json` (PID + inicio). Al arrancar se recoge solo la de un Odesk que ya no está abierto; una carpeta
sin dueño apuntado se borra a las 24 horas.

**Cerrar Odesk grabando.** La grabación se detiene (hasta 20 s) y queda apuntada en `pendiente.json` junto a lo crudo. En el siguiente
arranque se prepara el clip y sale el aviso «Grabación recuperada». Lo mismo si se cierra mientras se preparaba un clip, si se cambia
de cuenta o si no quedaba espacio en el disco (3 intentos). Si el video es de otra cuenta del equipo, se guarda 7 días. Un cierre de
golpe durante la grabación sí la pierde: al volver se restaura «Mostrar toques» y se borran sus partes del teléfono.

## Montaje

Etapas: `preparar → voz → capas → tramos → union → audio → final → comprobar`, en una cola (un montaje a la vez, cancelable).

1. **Voz**: una narración por tramo, con caché por huella (texto + proveedor + voz + velocidad).
2. **Línea de tiempo** (`calcularLinea`): cada segmento dura lo que pida su recorte o su voz; si la voz es más larga, se congela el último fotograma (y se avisa).
3. **Tramos** (`argsTramo`): fondo con el paso y el marco del dispositivo, clip recortado a su velocidad con esquinas redondeadas, difuminado de lo sensible, **subtítulo por frases** y un anillo por toque en su fotograma exacto. Cada tramo se guarda en la caché por huella: volver a montar sin cambios reutiliza todo (24 s → 2 s medido).
4. **Unión** con fundido cruzado (`xfade`; necesita tasa constante: `setpts` va antes de `fps`).
5. **Audio**: voces en su muestra exacta, música opcional que baja cuando hay voz (`sidechaincompress`), sonoridad a **−16 LUFS** (dos pasadas de `loudnorm`).
6. **Final** H.264 + AAC 48 kHz y **comprobación**: duración de audio y video (≤ 1 bloque AAC de diferencia) y LUFS integrados.

**Subtítulos**: `trocearSubtitulo` parte la narración por frases, luego por comas y, si hace falta, entre palabras, en trozos de hasta `maxCaracteresSubtitulo(d)` caracteres (≈ 2 líneas según el ancho del recuadro). `frasesSubtitulo` los reparte sobre la voz en proporción a su longitud. Cada frase es una imagen que solo genera fotogramas en su intervalo (`-t` + desfase de `setpts`): con `overlay=enable` se decodificaban todas en cada fotograma y el montaje tardaba casi el doble.

## Orígenes

- **Android** (`OrigenAndroid`): `adb shell screenrecord` en partes de 180 s encadenadas, a un tamaño que acepte el codificador del teléfono (`elegirTamano`). Activa «Mostrar toques» y lo restaura al terminar; el valor previo va a un diario para restaurarlo aunque la app se cierre a mitad. Registra los toques de la IA (`movil_*`, coordenadas exactas) y los de la persona (`getevent -lt`). Detiene con `pkill -2 -x screenrecord`. Si el texto escrito es una credencial de prueba o va a un campo de contraseña, ese intervalo se difumina y el texto nunca se guarda.
- **Web** (navegador integrado): clics y foco en campos de contraseña desde la página, con el reloj del sistema.
- **Escritorio** (`desktopCapturer`): Windows registra clics con `GetAsyncKeyState`; X11 con `xinput test-xi2` (si está instalado); Wayland y macOS solo marcadores con `Ctrl+Alt+M` / `⌘⌥M`. En Wayland cada grabación pide permiso al portal del sistema.
- **Archivo**: importa un video (p. ej. `.mov`) y lo pasa a 30 fps constantes sin tocar el original.

## Calibración de los toques en Android

El anillo de cada toque se coloca con el reloj del PC: `ms = t_toque − (lanzamiento de screenrecord + RETRASO_INICIO_MS) − RETRASO_INPUT_MS` (`origenes/android.ts`). `RETRASO_INICIO_MS` junta lo que tarda `screenrecord` en dar su primer fotograma y lo que tarda la app en pintar la reacción.

Medido el 2026-12-08 en un Redmi 25062RN2DL (Android 16, USB):

- **A mano** (adb directo, `input tap` sobre una cifra de la Calculadora 3 s después de lanzar la grabación): la cifra aparece en el clip normalizado 367–417 ms antes de lo que da el reloj del PC (mediana 384 ms, 5 tomas). El reloj del teléfono (`/proc/uptime`) confirma que la parte PC↔teléfono es estable (±15 ms).
- **Trampa**: el cursor de la pantalla de la Calculadora parpadea cada 0,5 s y cambia 12–22 de 3840 píxeles de la franja medida; una cifra nueva cambia ~135. Con un umbral bajo la medición caza el parpadeo (una primera medición dio 477 ms por eso). El umbral es 60.
- **En la grabación real** («Mostrar toques» activo, `getevent` en marcha, toques por `movil_tocar`) hace falta menos. Con `SOLO_TOQUES=1` (toque − reacción): 470 → −167 ms; 370 → −133; 300 → −33/0; **330 → −33/−67/−100** (4 tomas). Queda 330: el anillo sale 1–3 fotogramas antes de que la app reaccione, como un dedo real.

Repetir en otro teléfono (≈ 1 min por toma; cambia `PAQUETE` y las coordenadas `TECLA` si no es la Calculadora de MIUI):

```bash
pnpm build && env -u ELECTRON_RUN_AS_NODE SOLO_TOQUES=1 ODESK_VIDEO_REAL=<serie adb> pnpm e2e:videos-referencia
```

Objetivo: mediana entre −150 y +20 ms. Si sale más negativa, baja `RETRASO_INICIO_MS`; si sale positiva, súbelo.

## Voz

- **Kokoro** (por defecto; Kokoro-82M, Apache-2.0, a través de [Kokoro-FastAPI](https://github.com/remsky/Kokoro-FastAPI)): `voz/kokoro.ts`
  llama a `POST {KOKORO_URL}/v1/audio/speech` con `{model:"kokoro", input, voice, response_format:"wav", speed, stream:false,
  lang_code:"e"}` y recibe un WAV a 24 kHz (lo pasa a 48 kHz `ServicioVoz`, como a las demás). Voces: **Alex** (`em_alex`, la de los
  videos nuevos y la de «Escuchar» sin voz) y **Dora** (`ef_dora`).
  - **Una sola lista**: `VOCES` en `shared/videos.ts`. La interfaz, `validarGuion`/`validarVoz` (rechazan una voz que no esté, con la
    lista), `crear` (`vozDelNarrador`: sin voz = Alex) y las herramientas `video_*` salen de ahí. Otra voz de Kokoro = una línea más
    (ids de `VOICES.md` de Kokoro-82M; primera letra = idioma, `e` español).
  - **En este equipo, sin Docker** (`voz/kokoro-local.ts` → `KokoroLocal`; sin `KOKORO_URL`): Odesk la instala y la mantiene.
    - *Qué instala* (`VERSION_KOKORO_LOCAL`, en `<caché de Videos>/modelos/kokoro/<versión>/`, unos 2 GB; fuera de `~/.odesk-agent`
      y de la caché que vacía «Vaciar caché»): uv 0.13.17 (SHA-256 fijada por sistema), el código de Kokoro-FastAPI v0.10.0 (SHA-256
      fijada), `uv sync --frozen --extra cpu --no-install-project --no-default-groups --no-install-package pyopenjtalk` (Python 3.12
      propio y las dependencias exactas del `uv.lock`, cada una comprobada con su hash; torch para CPU; sin `pyopenjtalk`, que es
      solo para japonés y obligaría a compilar) y el modelo de una revisión fija de Hugging Face (o su copia en GitHub) con su
      SHA-256. Entorno limpio (`UV_*`, `PYTHON*`, `VIRTUAL_ENV`… del usuario no entran; `UV_NO_CONFIG=1`). La caché de uv se borra al
      terminar. Hace falta conexión la primera vez y ~5 GB libres.
    - *Cuándo*: en la app instalada, 20 s después de abrir Odesk (`kokoroLocal: 'al-arrancar'`); así una actualización de Odesk que
      cambie la receta instala la nueva y borra la anterior (salvo si otro Odesk abierto la usa: `en-uso/<pid>.json`). En `pnpm dev`
      y en los e2e (`'al-usar'`, o `ODESK_KOKORO_AUTOMATICO=1`), al narrar con Kokoro o con «Instalar». Se puede cerrar Odesk a mitad:
      cada paso se retoma (`uv/.listo`, `app/.fuente-lista`, `.modelo-listo`) y `listo.json` se escribe lo último. Una instalación a
      la vez entre varios Odesk (`instalando.json` con dueño; el otro enseña el mismo avance). «Quitar» la borra y apaga
      `kokoroAutomatico` (deja de instalarse sola); «Instalar» la vuelve a activar.
    - *Narrar sin estar lista*: error claro con el paso y el %, sin reintentos y sin MP4 («se está instalando… vuelve a generar»); si
      la instalación anterior falló, se reintenta y lo dice. Sistemas: Linux x64/arm64, macOS Apple Silicon y Windows x64 (en Mac
      Intel y Windows ARM no hay paquetes de torch: «No disponible», con `KOKORO_URL` como salida).
    - *Servidor*: se arranca al narrar (no al abrir Odesk), `python -c GUION_SERVIDOR <puerto>` con uvicorn solo en `127.0.0.1`, un
      puerto libre y una clave aleatoria por arranque (`API_KEYS`); espera a `/health` (~15 s; tope 180 s, dos intentos). Se apaga
      tras 10 min sin uso (`INACTIVIDAD_KOKORO_MS`) y al cerrar Odesk; si Odesk muere de golpe, el servidor sale solo al cerrarse su
      entrada estándar (no quedan procesos huérfanos). Si se cae, el siguiente intento lo vuelve a arrancar.
    - Prueba de verdad (descarga ~1,5 GB; aquí: 69 s, 2,04 GB, ~1,2 GB de RAM con el servidor en marcha, arranque en frío ~15 s):
      `ODESK_KOKORO_REAL=<carpeta> pnpm exec vitest run tests/videos-kokoro-real.test.ts`; con esa instalación, la app de punta a
      punta: `pnpm build && E2E_KOKORO=<carpeta> pnpm e2e:videos-kokoro` (sin `E2E_KOKORO`, solo el estado «Sin instalar»).
  - **Otro servicio** (`KOKORO_URL`, p. ej. Docker o otra máquina): por http solo a este equipo; a otra máquina hace falta https
    (si no, el texto y la clave irían sin cifrar; `ODESK_PERMITIR_HTTP=1` solo para pruebas). Si el servicio tiene `API_KEYS`,
    `KOKORO_API_KEY` va como `Authorization: Bearer`. En otra máquina cuenta como envío externo: pide la misma aceptación que Azure.
  - **Fallos**: red, tiempo agotado (30 s + 60 ms por carácter, tope 5 min), 5xx y 429 se reintentan 3 veces (pausas de 1 y 3 s); voz
    desconocida, clave, 404 o algo que no es un WAV fallan a la primera. **Sin respaldo**: si falla, el montaje acaba en error con el
    motivo y no se exporta nada (piper solo tiene voces de hombre: Dora saldría con otra voz).
  - **Cifras**: Kokoro-FastAPI solo normaliza el inglés; el español llega tal cual al fonemizador. `prepararTextoVoz` pasa antes las
    cifras a palabras («1.500» → «mil quinientos», «3,5» → «tres coma cinco», «15 %» → «quince por ciento», «1 paso» → «un paso»;
    «v2» y «1.2.3» no se tocan).
  - **Ajustes → Voz · Kokoro**: la de este equipo con su fase (sin instalar, instalando con paso y %, instalada, en marcha, error),
    lo que ocupa y «Instalar/Reintentar», «Cancelar», «Quitar» (operación `kokoroLocal`); con `KOKORO_URL`, la dirección, si responde
    (`GET /v1/audio/voices`, 2,5 s) y si le falta alguna voz de la lista.
- **Azure Speech** (en línea, gratis hasta 500 000 caracteres al mes en el plan F0, con la clave de la persona): API REST documentada. La clave va cifrada con `safeStorage` (o `AZURE_SPEECH_KEY` + `AZURE_SPEECH_REGION`). **Antes del primer uso** se pide aceptar que el texto de la narración salga a Azure (`envioExternoAceptado`); sin eso, `SinConsentimiento`.
- **piper** (sin conexión, MIT): binario y voces se descargan la primera vez a la caché, comprobando su SHA-256. Es el respaldo si Azure falla (`respaldoSinConexion`), con aviso.
- **Voz de pruebas** (`ODESK_VOZ_PRUEBA=1`, `voz/prueba.ts`): ruido con forma de voz de duración proporcional al texto, en lugar de piper y de Kokoro. **Solo** para comprobar tiempos y sonoridad en los e2e; no es una voz.

**Por qué no Edge TTS** (lo previsto al principio): el servicio de lectura de Edge exige ahora una firma anti-clientes-no-oficiales en cada petición. Imitarla sería saltarse un control del proveedor, así que se usa la API oficial de Azure (misma familia de voces neuronales, p. ej. `es-MX-JorgeNeural`).

Varias partes en Android: entre que una parte termina y la siguiente empieza a grabar pasan unos cientos de ms que no están en el clip unido. Al detener se mide lo que dura cada parte y los eventos, los intervalos sensibles y las uniones se pasan del reloj al clip (`tiempoEnClip`, `unionesEnClip` en `shared/videos-eventos.ts`). Medido en un teléfono real con un toque a los 189 s: sin el ajuste el anillo salía +533 ms después de la reacción de la app; con él, −33 ms.

Teléfono que deja de responder a mitad (cable): una parte que acaba en menos de 3 s no llegó al tope de 180 s. Se reintenta 3 veces con 1,5 s de pausa y, si sigue igual, la grabación se da por cortada: la pantalla lo avisa (`Grabacion.aviso`) y al volver a conectar y pulsar «Detener» se conserva lo grabado hasta ese momento. Antes se relanzaba `screenrecord` sin pausa ni límite (197 procesos adb en 4 s).

Si Odesk se cierra grabando, al volver a abrirlo `DiarioAjustes.restaurarPendientes` restaura «Mostrar toques», para el `screenrecord` que seguía en el teléfono y borra sus partes de `/sdcard`.

## Seguridad

- Las credenciales de prueba **nunca** se escriben en guiones, registros ni videos: `validarGuion` rechaza un guion con el valor de una credencial o con algo con forma de secreto, y lo escrito en campos sensibles se difumina sin guardarse.
- El título del video, las etiquetas de los marcadores y el nombre de un clip pasan por el mismo detector que el guion (`ServicioVideos.sinCredenciales`): también se guardan en el JSON del video y los ven la IA y el celular.
- **Límite del difuminado**: se difumina el intervalo en que se escribe (campo de contraseña o valor de una credencial de prueba), no una zona de la pantalla. Si la app deja el valor a la vista después de escribirlo (un campo de texto normal), sigue visible en el resto del clip y en los clips siguientes: usa campos de contraseña o recorta ese tramo. Los clips crudos de la caché no llevan difuminado (se aplica al montar).
- Lo que llega de fuera se valida antes de usarse: la resolución pedida al generar (`validarResolucionSalida`: 640×360 a 3840×3840, lados pares; 99999×99999 tumbaba la app al pintar las capas), la voz de «Escuchar» (`validarVoz`) y los temas propios (`validarTema`). Los mensajes de validación salen en español (locale `es` de zod).
- ffmpeg se ejecuta como proceso aparte con argumentos (sin shell). Licencia: `LICENCIAS-TERCEROS.md`, «Acerca de» y el instalador (`resources/licencia-instalador.txt`). La build de `ffmpeg-static` es GPL: al distribuir la app hay que ofrecer su código fuente (ver `LICENCIAS-TERCEROS.md`).

## Pruebas

- `pnpm exec vitest run tests/videos-*.test.ts`: guion, tiempos, subtítulos, ffmpeg, caché, eventos y almacén de la interfaz. La voz de este equipo con instalador y servidor imitados (`videos-kokoro-local`: instalar, avance, fallos, sin espacio, cancelar, dos Odesk, versiones viejas, arranque, apagado por inactividad, caídas). Voz de Kokoro contra un servicio imitado (`tests/kokoro-falso.ts`): `videos-voz-kokoro` (petición, reintentos, errores, cifras, tildes, guion largo, servicio apagado) y `videos-kokoro-montaje` (montaje entero con ffmpeg real: sin voz = Alex, Dora guardada y usada al regenerar, escenas alargadas a la voz, audio = video, música que baja al hablar, servicio apagado = error sin MP4).
- `pnpm build && pnpm e2e:control-remoto`: incluye el módulo remoto `videos` como lo usa el celular (lista, sin editor, resolución enorme rechazada, montar y seguir el estado, cancelar, exportaciones, bajar por trozos, quitar y borrar con la contraseña). Lleva `ODESK_VOZ_PRUEBA=1`: no descarga ni ejecuta piper.
- `pnpm build && pnpm e2e:videos`: la app real con HOME temporal y la voz de pruebas: importa un `.mov`, valida guiones, vista previa, exporta desde la interfaz, mide resolución, duración de audio y video, LUFS, posición y momento del anillo, caché, cancelar, descargar, Ajustes y «Acerca de».
- `pnpm build && ODESK_VIDEO_REAL=<serie> pnpm e2e:videos-referencia`: el tutorial de referencia de 6 pasos en un teléfono real, manejado solo con `movil_*` y `video_*` del MCP. Voz: Azure con `AZURE_SPEECH_KEY`, piper con `VOZ=piper`, si no, la de pruebas. Último resultado (2026-12-08, voz de pruebas): 14 toques y 6 marcadores, toque − reacción mediana −100 ms, 108,5 s, audio 108 480 ms y video 108 460 ms, −16 LUFS, 2560×1440 a 30 fps, montaje en 119 s.
