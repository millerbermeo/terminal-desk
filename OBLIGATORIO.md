# ⚠️ Cosas obligatorias (no olvidar)

Lista corta de lo que **hay que hacer a mano** para que Odesk Code funcione entre varias computadoras. Si algo falla "raro", empieza por aquí.

## 1. Subir `.odesk/project.json` a git — en CADA proyecto

Es el archivo que dice a qué proyecto del servidor corresponde una carpeta. Contiene solo un `projectId`; sin él, la otra computadora **no sabe qué proyecto es**, no baja las tareas ni las conversaciones y crea uno nuevo vacío.

```bash
cd <carpeta-del-proyecto>
git add .odesk/project.json
git commit -m "chore: enlace con Odesk Code"
git push
```

- La app te lo recuerda al agregar un proyecto nuevo si el archivo aún no está en git (y avisa con más fuerza si un `.gitignore` lo excluye).
- **No lo metas en `.gitignore`.** Comprobación rápida: `git ls-files .odesk/project.json` debe devolver la ruta.
- Un proyecto = un archivo. Si copias una carpeta con su `.odesk/` para hacer otro proyecto distinto, bórrala antes en la copia o ambos compartirán tareas y chats.
- En la computadora 2: `git pull` → *Abrir carpeta* en la app. El proyecto se retoma solo.
- Los proyectos **locales** (§15) no llevan `.odesk/project.json`: no hace falta subir nada.

## 2. El servidor (API) tiene que estar en marcha

La app no guarda proyectos ni skills en local: sin API no hay sesión ni proyectos.

- Local: en `terminal-desk-api` → `pnpm dev` (`http://localhost:3000`).
- Servidor propio (VPS): ver la sección *Despliegue* del README de `terminal-desk-api`. Para apuntar la app a él: pantalla de acceso → **cambiar** servidor, o `servidor.json` en `~/.odesk-agent/`, o la variable `ODESK_API_URL`. **Usa https**: con http viajan las contraseñas sin cifrar.

## 3. Migraciones antes de arrancar una versión nueva del API

```bash
cd terminal-desk-api
pnpm migration:estado     # qué falta aplicar
pnpm migration:ejecutar   # aplica las pendientes
```

Una migración ya aplicada **no se edita**: el cambio va en una migración nueva (`pnpm migration:crear <nombre>`).

## 4. Copias de seguridad de Postgres

Todo (proyectos, tareas, conversaciones, trazas, skills, notas, chat) vive en la base de datos del servidor. Programa un `pg_dump` periódico y guarda las copias fuera del servidor:

```bash
pg_dump -h localhost -U postgres -Fc desk > desk-$(date +%F).dump
```

## 5. Correo (SMTP) para los códigos

Crear cuenta y recuperar la contraseña funcionan con un código que llega por correo. En el `.env` del API rellena `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` y `SMTP_FROM` (Gmail con contraseña de aplicación, Resend, Brevo, Amazon SES…). Sin SMTP, en desarrollo el código aparece en la consola del API; **en producción el API no arranca sin SMTP**.

## 6. Secretos del API (`terminal-desk-api/.env`)

- `JWT_SECRET`: propio, aleatorio y de al menos 32 caracteres (`openssl rand -hex 32`). El API no arranca con el valor de ejemplo. Cambiarlo cierra todas las sesiones.
- `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET`: solo si quieres «Continuar con Google» (cómo obtenerlos: README del API). En producción cambia también `GOOGLE_CALLBACK_URL` a tu dominio y regístralo en Google.
- El `.env` nunca se sube a git.

## 7. Varias cuentas en el mismo equipo

Los datos locales (tareas, conversaciones, memoria, token de GitHub, proveedores con sus claves, historial del navegador integrado…) son de la cuenta que entró. Al entrar con **otra** cuenta, la app los aparta en `~/.odesk-agent/perfiles/` y **se reinicia sola** una vez; al volver la primera, recupera lo suyo. La primera cuenta que entra tras actualizar adopta lo que ya había.

Lo que **no** se separa por cuenta: el login de Claude Code (`~/.claude`, es del usuario del sistema), los worktrees y el propio código de tus carpetas. Para separación total, usa un usuario del sistema operativo por persona.

## 8. Frase de la bóveda de claves (si la activas)

Las claves de API (proveedores de IA, servidores MCP), el cliente API y el token de GitHub viajan a tus otros equipos **cifrados en tu equipo** con una frase que solo tú conoces (panel **Cuenta → Claves en la nube**). El servidor no puede leerlas. **Si olvidas la frase, lo guardado en la bóveda no se puede recuperar**: guárdala en tu gestor de contraseñas. En cada equipo nuevo: Cuenta → Desbloquear con la frase.

## Qué se guarda en la nube y qué no

| Se guarda en tu cuenta (servidor) | Cómo |
|---|---|
| Proyectos, grupos y skills | Solo en el servidor (los proyectos y grupos **locales** también, pero atados a un equipo: ver §15) |
| Tareas (de proyecto y sueltas), columnas del tablero | Copia local + sincronización |
| Conversaciones y trazas del asistente (y sus borrados) | Copia local + sincronización |
| Memoria, permisos, preferencias | Copia local + sincronización |
| Comandos `/` | Solo en el servidor (tabla `commands`; migración 0006) |
| Proveedores de IA y servidores MCP (sin claves) | Copia local + sincronización |
| Claves de proveedores y MCP, cliente API, token de GitHub | Bóveda cifrada con tu frase (opcional) |

Se sincroniza solo cada 30 segundos (y al entrar y al cerrar la app); también hay **Cuenta → Sincronizar ahora**. Si cambias lo mismo en dos equipos, gana el cambio más reciente. Sin conexión la app sigue funcionando con su copia local y sube los cambios al volver la red.

**Se queda en cada equipo** (a propósito): las rutas de tus carpetas, la sesión, los worktrees, las terminales, el login de Claude Code (`~/.claude`), el uso de tokens, los informes de evals y los adjuntos.

«Quitar» un proyecto solo lo suelta de ese equipo; en el servidor se conserva.

## 9. Historial local de versiones

- **Migraciones 0008 y 0009** del API (`project_devices`: archivos cambiados, actividad e historial) y reiniciar el API.
- **Migración 0011** del API (`project_start_commands`: comandos de arranque de cada proyecto, ver `docs/arranque.md`): `pnpm migration:ejecutar` y reiniciar el API **antes** de usar el escritorio nuevo; sin ella el ⚡ de los proyectos da error.
- El historial vive en `~/.odesk-agent/historial/` (por proyecto, comprimido, con límite de 500 MB y recorte automático). **No sale del equipo**: a «Mis equipos» solo viajan nombres de archivo, número de versiones y fecha. Se puede apagar por proyecto o borrar desde Versiones → Historial local.
- Los ganchos de `claude` en terminales ✦ funcionan con Linux/macOS; en Windows usan `cmd /c` (sin probar).

## 10. Pruebas en móviles Android (adb)

- Instalar **Android SDK Platform-Tools** (adb) y dejarlo en el PATH o en `ANDROID_HOME` (o `ODESK_ADB=/ruta/adb`).
- En cada teléfono: activar **Depuración USB** y **aceptar en el teléfono** el aviso de depuración la primera vez (Odesk no puede hacerlo por ti). En Xiaomi: también «Depuración USB (ajustes de seguridad)» e «Instalar vía USB».
- Linux con `no permissions`: reglas udev (`sudo apt install android-sdk-platform-tools-common`) y `sudo usermod -aG plugdev $USER`, cerrar sesión y reconectar.
- Ver `docs/movil.md`.

## 11. Dictado por voz del Asistente (Whisper local)

- No hace falta ninguna clave ni el backend: el audio se transcribe en el propio equipo con Whisper (`onnx-community/whisper-base`).
- El **primer** dictado descarga el modelo (~130 MB, desde huggingface.co) a `~/.odesk-agent/modelos/`; hace falta conexión esa vez. Después funciona sin internet.
- `GROQ_API_KEY` y las rutas `/voz/*` del backend ya no se usan: se pueden quitar del `.env` y del API.
- En macOS la app empaquetada pide permiso de micrófono la primera vez (`NSMicrophoneUsageDescription` en `electron-builder.yml`); en Linux depende del sistema de audio (PipeWire/PulseAudio).

## 12. Chat entre cuentas

- **Migración del backend**: `pnpm migration:ejecutar` en `terminal-desk-api` (crea las tablas `chat_*`, migración `0012_chat`). Sin ella el chat responde 500.
- **El API tiene que estar actualizado y reiniciado**: el chat usa rutas `/chat/*` y un WebSocket en `/chat/ws`. Un servidor antiguo responde 404 y el escritorio pide actualizar el backend. Detrás de un proxy (nginx, Caddy…) hay que **dejar pasar el upgrade de WebSocket** en `/chat/ws` (`proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection "upgrade";`) y subir `proxy_read_timeout` por encima de 60 s (el API manda un latido cada 30 s).
- **Archivos y notas de voz**: se guardan en disco en `CHAT_STORAGE_DIR` (por defecto `storage/chat/` junto al API). **Incluir esa carpeta en las copias de seguridad** y asegurar que el disco tiene sitio (límite de 25 MB por archivo, `CHAT_MAX_MB`). El cuerpo de la subida pasa por el proxy: si es nginx, `client_max_body_size 26m;`.
- **Llamadas fuera de la misma red**: WebRTC necesita un servidor TURN para atravesar routers estrictos. Instalar `coturn` con `use-auth-secret` y poner en el `.env` del API `CHAT_TURN_URL=turn:turn.midominio.com:3478` y `CHAT_TURN_SECRET=<el mismo secreto de coturn>`. Sin TURN solo se usa STUN (`CHAT_STUN_URL`, por defecto el de Google) y algunas llamadas no conectarán.
- **Permisos del sistema**: la primera llamada o nota de voz pide acceso al micrófono (y a la cámara en videollamada). En macOS ver `NSMicrophoneUsageDescription` / `NSCameraUsageDescription` en `electron-builder.yml`.
- El correo de invitación a quien aún no tiene cuenta sale por el mismo SMTP que los códigos de verificación.

- **Cifrado de extremo a extremo** (migración `0014_chat_cifrado`: tabla `chat_keys` y columna `chat_attachments.encrypted`). **Ejecútala y actualiza a la vez el API y todas las apps**: el API nuevo **rechaza mensajes y archivos sin cifrar** (`CHAT_EXIGIR_CIFRADO`, `=0` solo para pruebas) y una app antigua ya no puede enviar ni descifrar. Cada usuario crea al abrir el chat una **frase de seguridad** (mín. 12 caracteres) que **nunca llega al servidor**: si la olvida, nadie puede recuperar sus claves (puede crear otras y pierde lo cifrado con las anteriores en los equipos que no las tengan). Los mensajes antiguos siguen en claro en la base (`body` sin prefijo `e2e1.`) y se ven marcados «sin cifrar»; si quieres que desaparezcan, bórralos tú (no hay migración que lo haga).
- **Privacidad de las IP en llamadas**: con TURN configurado, `CHAT_ICE_SOLO_RELAY=1` obliga a que todo pase por el TURN y ningún equipo ve la IP pública del otro (más latencia y tráfico en el TURN). El audio y el video van cifrados de extremo a extremo igualmente.
- **Linux sin llavero** (sin gnome-keyring/kwallet): la clave privada no se guarda en disco y la app pide la frase en cada arranque.

## 13. Dispositivos conectados (Cuenta)

- **Migración del backend**: `pnpm migration:ejecutar` en `terminal-desk-api` (añade a `sessions` las columnas del equipo: `device_id`, `device_name`, `platform`, `app_version`, `user_agent`, `ip`; migración `0013_dispositivos_de_sesion`). Sin ella el API falla al validar cualquier sesión: **ejecútala antes de reiniciar el API nuevo**.
- **API actualizado y reiniciado**: rutas `GET /auth/sessions`, `DELETE /auth/sessions/:id` y `POST /auth/sessions/close-others`. Con un servidor antiguo la lista no carga.
- La IP solo es la real del cliente con `TRUST_PROXY` puesto detrás del proxy (ya está en `ecosystem.config.cjs`).
- Las sesiones abiertas antes de actualizar aparecen como «Equipo sin identificar» hasta que ese equipo, ya con la app nueva, haga una petición.

## 14. Controlar tu Chrome real desde los asistentes

- **Publicarla en la Chrome Web Store (una vez, a mano)**: cuenta de desarrollador (pago único de 5 USD) → `pnpm extension:zip` → subir `dist/extension-chrome/odesk-chrome-<versión>.zip` como elemento **no listado**. El permiso `debugger` y `nativeMessaging` piden justificar su uso en la ficha. Para intentar que la tienda conserve el id actual (`dlmeppiljbddiieclgjlbnheoboijgoj`), en la **primera** subida usar `pnpm extension:zip -- --clave <ruta a odesk-chrome.pem>` (la clave privada está fuera del repositorio; **guárdala con copia**: sin ella ese id no se puede volver a generar). Si la tienda da otro id: añadirlo a `IDS_EXTENSION_CHROME` en `src/shared/chrome.ts` y poner su página en `URL_TIENDA_CHROME` (el panel muestra entonces «Instalar»). Cada versión nueva: subir el número en `extension/manifest.json`, `pnpm extension:zip` y subir el zip.
- Mientras no esté en la tienda, instalarla **a mano** en cada navegador (Chrome, Edge, Brave…): `chrome://extensions` → «Modo de desarrollador» → «Cargar descomprimida» → carpeta `extension/` del repositorio (en la app instalada, la que muestra **Proveedores de IA → Chrome → Carpeta**; dentro de los recursos de la app: `extension-chrome/`). Chrome de marca ya no admite `--load-extension`.
- **Emparejamiento**: automático con Odesk abierto (host nativo `com.odesk.chrome`, que Odesk registra al arrancar en los navegadores con perfil; ver `docs/chrome.md`). Si no funciona (navegador en Flatpak/Snap, `ODESK_CHROME_NATIVO=0`), Odesk → Proveedores de IA → Chrome → «Emparejar» y escribir el código de 6 cifras en el botón de la extensión (caduca a los 5 min, 5 intentos). Tras «Desemparejar» no se empareja sola: hace falta el código.
- Al actualizar Odesk, pulsar «Recargar» en la tarjeta de la extensión en `chrome://extensions` (la carpeta cambia de contenido, no de sitio; en AppImage cambia de sitio en cada arranque: volver a «Cargar descomprimida»).
- Chrome muestra la barra «Odesk Code · Chrome está depurando este navegador» mientras la IA controla una pestaña: es obligatoria y no se puede quitar. «Cancelar» en esa barra pausa el control.
- Puertos locales 47615–47619 (solo 127.0.0.1): si están todos ocupados, el panel lo avisa.
- Ver `docs/chrome.md`.

## 15. Proyectos locales (solo visibles en un equipo)

- **Migración del backend**: `pnpm migration:ejecutar` en `terminal-desk-api` (añade `device_id` a `projects` y `groups`; migración `0016_proyectos_locales`). **Ejecútala y reinicia el API antes de abrir la app nueva**: sin ella, crear un proyecto local o pasar un grupo a local falla con error 500.
- Un proyecto local ahora **está en tu cuenta** (agentes, skills, tablero y conversaciones funcionan y se sincronizan) pero el servidor solo lo devuelve al equipo que lo creó (el id de `~/.odesk-agent/equipo.json`). Si borras ese archivo o reinstalas el sistema, el equipo tendrá otro id y **dejará de ver sus proyectos locales**: haz copia de `equipo.json` si te importan.
- Los proyectos locales antiguos (`proyectos-locales.json`, ids `local-…`) se suben solos al iniciar sesión, con sus tareas, conversaciones y agentes; sin conexión se reintenta en el siguiente inicio.
- Una app antigua conectada al API nuevo no ve ningún proyecto local (ni siquiera los suyos): actualiza todos los equipos.

## 16. Control desde el celular (app móvil)

- Aplica la migración `0017_control_remoto` del API (`pnpm migration:ejecutar` en `terminal-desk-api`).
- El proxy debe dejar pasar WebSocket en `/remoto/ws` (el `location /` de `deploy/nginx-backend_odesk.conf` ya lo hace; latido cada 25 s).
- En cada PC: **Ajustes → Control desde el celular** → activar → «Mostrar código QR» y escanearlo con la app móvil (misma cuenta y mismo servidor).
- Las aprobaciones desde el celular piden la contraseña del usuario del PC (`sudo`): ese usuario debe poder usar `sudo` (en Windows, su contraseña de sesión).
- Sin llavero seguro del sistema (Linux sin gnome-keyring/kwallet) la vinculación solo dura mientras Odesk esté abierto.
- Avisos push en el celular: requieren un proyecto EAS (`extra.eas.projectId` en la app móvil) y build nativo; en web y Expo Go no hay push.

## 17. Compilaciones de apps móviles

- **Java**: un JDK 17 (de 17 a 21 para Expo SDK 50+ y React Native 0.73+) con `JAVA_HOME` definido en tu shell (o la ruta de `java` en
  Compilaciones → Ajustes → Rutas). Ubuntu: `sudo apt install openjdk-17-jdk`; macOS: `brew install --cask zulu@17`; Windows:
  `winget install Microsoft.OpenJDK.17`.
- **Android SDK y licencias**: Android Studio (o las command-line tools) con Platform-Tools, Build-Tools y la plataforma que pide el
  proyecto; `ANDROID_HOME` definido. Aceptar las licencias una vez: `"$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --licenses`
  (responde «y»). Sin ellas Gradle no puede descargar NDK/CMake.
- **EAS**: `npm install -g eas-cli` (la versión que pida `cli.version` del `eas.json`) y `eas login` una vez en este equipo. EAS nube
  gasta créditos de tu cuenta de Expo. En Windows, EAS local no funciona (solo dentro de WSL2): usa Gradle directo o EAS nube.
- **iOS local**: solo en macOS con Xcode instalado y seleccionado (`sudo xcode-select -s /Applications/Xcode.app/Contents/Developer`),
  CocoaPods (`brew install cocoapods`) y, para EAS local, fastlane. Para firmar un .ipa, la cuenta de Apple en Xcode (firma automática) o
  las credenciales gestionadas por EAS. No se ha probado en un Mac real.
- **Keystores**: Odesk guarda la ruta, el alias y las contraseñas (cifradas con el llavero del sistema; sin gnome-keyring/kwallet no se
  pueden guardar) y **nunca** sube ni borra el archivo `.jks`. **Haz copia de seguridad de tus keystores** fuera del equipo: si pierdes el
  de subida a Google Play no podrás actualizar la app. Si el proyecto firma con EAS, las credenciales viven en EAS (`eas credentials`).
- **Linux**: si Metro falla con «ENOSPC … file watchers», sube el límite de inotify (Diagnóstico da el comando; pide `sudo`). Con `/tmp` en
  tmpfs no hace falta nada: Odesk compila en `~/.cache/odesk-compilaciones`.
- **App móvil**: para la pantalla «Compilaciones» del celular hay que publicar una build nueva de `../terminal-desk-mobile` (commit
  `feat(compilaciones): seguir, lanzar y bajar compilaciones del PC desde el celular`). Bajar un APK al celular tiene un tope (100 MB por
  defecto, Compilaciones → Ajustes) porque el celular lo arma en memoria.

## 18. Notas de la cuenta

- **Servidor**: aplica la migración `0018_notas` en `../terminal-desk-api` (`pnpm migration:ejecutar`) y reinicia el API. Sin ella, el
  modal de notas del escritorio avisa «Este servidor aún no tiene notas: actualiza el backend» y el celular no puede cargarlas.
- **Escritorio**: reinicia `pnpm dev` por completo (hay un canal IPC nuevo, `notas:operar`).
- **App móvil**: la pantalla «Notas» (botón de nota arriba en «Tus equipos») llega con una build o actualización nueva de
  `../terminal-desk-mobile`. Habla directo con el API, no necesita el PC encendido.

## 19. Videos (tutoriales)

- **Escritorio**: reinicia `pnpm dev` por completo (canales IPC nuevos `videos:operar` y `videos:evento`) y ejecuta `pnpm install`
  si aún no tienes `ffmpeg-static` (descarga el binario de ffmpeg en su script de instalación).
- **Voz** (sin ninguna, el montaje falla con un aviso):
  - *Kokoro* (la de los videos nuevos: Alex y Dora; gratis, sin enviar nada fuera del equipo): **nada que hacer** en Linux, macOS
    con Apple Silicon y Windows x64. La app instalada la descarga e instala sola en segundo plano al abrirse (unos 2 GB, una vez;
    hace falta conexión y ~5 GB libres) y la pone al día al actualizar Odesk; en `pnpm dev`, al narrar con Kokoro por primera vez o
    con «Instalar» en Videos → Ajustes → Voz · Kokoro, donde se ve el avance. Solo escucha dentro del equipo (127.0.0.1, puerto y
    clave aleatorios), así que no hay nada que proteger. Si la instalación falla (sin red, sin espacio), el aviso dice por qué:
    «Reintentar». Mac con Intel o Windows ARM: no hay paquetes; usa un servicio aparte.
  - *Kokoro en un servicio aparte* (opcional: Docker u otra máquina): `KOKORO_URL` antes de abrir Odesk. Docker, **solo para este
    equipo** (el `127.0.0.1:` es lo que evita exponerlo a la red):
    `docker run -d --name kokoro --restart unless-stopped -p 127.0.0.1:8880:8880 ghcr.io/remsky/kokoro-fastapi-cpu:latest`
    y `KOKORO_URL=http://127.0.0.1:8880`. En otra máquina: **solo https** detrás de un proxy con TLS, con `API_KEYS` en el servicio
    y `KOKORO_API_KEY` en Odesk; nunca `-p 8880:8880` sin protección en un servidor público.
  - *Azure Speech* (en línea, gratis hasta 500 000 caracteres al mes): crea un recurso «Speech» con el plan **F0** en el portal de
    Azure, copia la clave y la región y pégalas en Videos → Ajustes → Voz (o `AZURE_SPEECH_KEY` + `AZURE_SPEECH_REGION`). La primera
    vez hay que aceptar que el texto de la narración se envía a Azure.
  - *piper* (sin conexión): elige una voz «sin conexión» en el guion; el programa y la voz se bajan solos al primer uso de GitHub y
    Hugging Face (con huella SHA-256) a `~/.cache/odesk-videos`. Para la referencia: `VOZ=piper pnpm e2e:videos-referencia`.
- **Android**: lo mismo que «Qué necesita la persona» de `docs/movil.md`. En Xiaomi/Redmi/POCO activa también **«Depuración USB (ajustes
  de seguridad)»**: sin eso no se pueden simular toques ni activar «Mostrar toques». Otro teléfono: calibra el momento de los toques
  con `SOLO_TOQUES=1 ODESK_VIDEO_REAL=<serie> pnpm e2e:videos-referencia` (ver `docs/videos.md`).
- **Escritorio en Linux X11**: instala `xinput` (`x11-xserver-utils` en Debian/Ubuntu, `xorg-xinput` en Arch) para que los clics se
  registren solos. En Wayland y macOS solo hay marcadores (`Ctrl+Alt+M` / `⌘⌥M`).
- **Distribuir la app**: ffmpeg va con licencia GPL v3. El instalador muestra el aviso y lleva los textos en `licencias/`; mantén
  `LICENCIAS-TERCEROS.md` al día si cambias la versión de `ffmpeg-static`.
- **App móvil**: la pantalla «Videos» (menú «Más» del equipo) llega con una build nueva de `../terminal-desk-mobile`.

## 20. Controlar el PC desde el navegador de otro PC (`/control`)

La app móvil compilada para web la sirve el API en `https://<tu-servidor>/control` (ver README del API, «Control desde el navegador»).

- **Publicarla**: en `../terminal-desk-api`, `pnpm web:control` (compila el móvil y lo copia a `web/control/`). Sube `web/control/`
  con el repo del API y reinicia la API en el servidor (`pm2 restart backend_odesk`). nginx no cambia: `/control` va por el
  `location /` que ya apunta a la API. Repite `pnpm web:control` cada vez que cambie la app móvil.
- **Usarla**: en el PC que quieres manejar, Odesk Code → «Control desde el celular» → activar → «Mostrar código QR» →
  «Copiar enlace». Ábrelo en el navegador del otro PC (te lo puedes mandar por el chat o por correo; caduca a los minutos que
  elijas antes de generarlo, 30 por defecto, y sirve una vez), entra con tu cuenta y queda vinculado. También vale abrir `https://<tu-servidor>/control` y pegar el código.
- **PC compartido**: «Cerrar sesión» en la web borra la sesión, la clave y los PCs vinculados de ese navegador. Si lo dejaste
  abierto en un equipo ajeno, desvincúlalo desde el panel del PC.
- Las acciones peligrosas piden la contraseña del PC igual que desde el celular. Sin avisos push en el navegador.

### Desde el Odesk del otro PC (sin navegador)

- **El PC desde el que controlas** necesita un Odesk Code con esta función («Controlar otro PC» en la barra lateral). El PC
  controlado puede ser cualquiera que ya tenga «Control desde el celular». No hay que publicar nada en el servidor.
- **Usarla**: en el PC a manejar, «Control desde el celular» → activar → «Mostrar código QR» → «Copiar código». En el otro,
  «Controlar otro PC» → «Vincular otro equipo» → pegar el código. Misma cuenta en los dos.
- **Una ventana por PC**: el icono ↗ junto a cada PC vinculado lo abre en su propia ventana, para manejar varios a la vez. Para esto sí
  hace falta el API actualizado en el servidor (sin él, Odesk lo avisa y no abre la segunda). Al cerrar la ventana principal se cierran todas.
- **Antes de compilar instaladores**, si cambió la app móvil: `pnpm control:web` (compila el móvil y lo copia a `control-web/`) y
  sube `control-web/` con este repositorio.

## 21. Acceso del Asistente al equipo (bubblewrap)

- **Linux**: los comandos aislados necesitan bubblewrap. Instálalo con `sudo apt install bubblewrap` (o con el paquete
  equivalente de tu distribución).
  - El panel «Acceso del Asistente» dice si funciona. Lo prueba de verdad: con AppArmor puede estar instalado y aun así no
    poder crear espacios de nombres.
  - Sin bubblewrap todo sigue funcionando, pero sin aislar.
  - **Landlock** (Linux 6.12 o posterior, y `python3`): impide que un comando aislado mande señales a tus programas o conecte a
    sus puertos de depuración. Sin él, el panel avisa: un comando aislado podría actuar fuera por esas vías (p. ej. abriendo el
    inspector de un Node tuyo con `kill -USR1`).
- **Copias de seguridad del sistema**: las copias de respaldo de Odesk cubren solo lo que el Asistente cambia con `Edit`/`Write`
  fuera del proyecto. Para deshacer lo que haga un comando, activa también Timeshift, Time Machine o la herramienta de tu
  sistema.
- **Carpetas permitidas**: elígelas a mano en el panel. No se puede permitir tu carpeta personal entera, la raíz, ni las
  carpetas del sistema o de credenciales.

