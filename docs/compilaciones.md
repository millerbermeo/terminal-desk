# Compilaciones (apps móviles Expo / React Native)

Módulo para compilar apps móviles (Expo y React Native) para Android e iOS sin escribir comandos: se elige proyecto, app, plataforma,
motor, entorno (backend) y formato, y Odesk prepara el entorno, compila en una pty, muestra el progreso, guarda el artefacto, lo
instala en un teléfono y limpia todo al terminar. También desde el Asistente (herramientas `compilaciones_*` del MCP `odesk`) y desde
el celular (módulo remoto `compilaciones`).

## Qué hace

- **Nueva**: tarjetas Proyecto → App (monorepo) → Plataforma → Motor → Entorno → Formato → Resumen → Compilar. Presets «Local APK»,
  «Producción AAB», «iOS simulador» y «Repetir la última» (se recuerda la última configuración de cada app). El resumen enseña el
  perfil final resuelto (con `extends` fusionado y las variables aplicadas, secretos enmascarados), versión/versionCode/buildNumber, el
  interruptor de `autoIncrement` (apagado por defecto en Local) y los avisos: `http://` en una release de Android sin
  `usesCleartextTraffic`, `localhost` en una build para dispositivo, `.env.appbuild.*` fuera de `.gitignore`, `{{LAN_IP}}` sin IP, release
  de Gradle sin keystore. «comprobar» junto a cada URL mira si el backend responde. Ctrl+Intro compila.
- **Entornos y variables**: Local y Producción de serie (`.env.appbuild.local` / `.env.appbuild.prod`, los del script `appbuild`) y los
  que cree la persona (staging, QA…), cada uno con su perfil base. Tabla clave/valor (los secretos se ocultan). `{{LAN_IP}}` = IP de la red
  local sin docker/VPN/virtuales; con varias, se elige. Si Local no tiene archivo, se crea la plantilla con las URL del perfil base.
- **En curso**: cola (una a la vez por defecto; nunca dos sobre el mismo `eas.json`) y la terminal en vivo de cada compilación (se
  puede escribir: las preguntas de EAS se responden ahí), con búsqueda, copiar y descargar el log; progreso por fases, tiempo transcurrido
  y estimado (mediana de compilaciones parecidas). Cancelar mata el árbol de procesos. Si falla: causa y solución en claro, comando para
  copiar o escribir en una terminal, botón de arreglo cuando es seguro y «Pedir ayuda al Asistente» (resumen + final del log).
- **Historial**: proyecto, app, plataforma, motor, entorno, formato, perfil, rama/commit (y si había cambios), versión, duración, estado,
  tamaño, artefacto y log. Abrir carpeta, copiar ruta, instalar, recompilar, fijar (a salvo de la limpieza) y borrar.
- **Dispositivos**: Android por adb (USB, Wi-Fi, emuladores, con estado y ayuda), APK directo, AAB con bundletool, abrir la app al
  terminar, conflicto de firma → desinstalar la anterior solo con confirmación. En macOS, simuladores (`simctl`) y dispositivos
  (`devicectl`).
- **Almacenamiento**: tamaño por categoría con barras y «Limpiar…» con vista previa (qué y cuánto), a la papelera o definitivo.
  «Limpieza segura» junta restos, logs viejos y cachés sin uso.
- **Diagnóstico**: Node, gestor de paquetes, eas-cli frente a `cli.version`, sesión de EAS, Java (la que pide el SDK de Expo/RN), Android
  SDK, build-tools, NDK, CMake, adb, licencias; en macOS Xcode, xcode-select, CocoaPods, fastlane y simuladores; RAM, swap, disco por
  volumen, `/tmp` en tmpfs e inotify. Cada fallo con la instrucción para este sistema, «Copiar comando» y «Abrir en terminal» (se escribe
  en una terminal de Odesk sin pulsar Intro: nunca se ejecuta `sudo` solo).
- **Ajustes**: carpetas de artefactos y trabajo, retención, umbrales de disco y RAM, compilaciones a la vez, memoria de Gradle
  (sugerida según la RAM), bloque opcional en `~/.gradle/gradle.properties`, rutas manuales (node, eas, java, Android SDK), keystores,
  limpieza programada y tope de descarga al celular.
- La barra lateral enseña un anillo de progreso con el porcentaje mientras hay algo compilando (`compilaciones/Indicador.tsx`, con su
  propio reloj de 1 s); al terminar, aviso del sistema y push al celular.

### Barra de progreso con porcentaje

`progreso()` (`shared/compilaciones.ts`, la misma en el celular) mide 0–1 así:

- **Fases con peso** (`PESO_FASE`, suman 100 por motor): «Compilar» pesa 64 en los motores locales, así la barra no se queda a medias
  durante los minutos de Gradle. EAS nube: preparar 4 · subir 10 · nube 76 · descargar 10.
- **Avance dentro de la fase** (`avanceEnFase`): en «Compilar», los pasos del compilador vistos en el log (`esPasoCompilador`: cada
  `> Task :` de Gradle —con `--console=plain` sale una por tarea, también las `UP-TO-DATE`— y los pasos de xcodebuild) contra la mediana
  de las compilaciones parecidas con éxito (`tareasEstimadas`, `estimarTareas`); sin historial, una curva sobre ~450 pasos. En
  «Descargar», la descarga real. En las demás, el tiempo desde `inicioFase` con una curva que se acerca al final sin llegar.
- **Tiempo estimado**: si hay historial (`estimadoMs`), empuja la barra sin pasar del final de la fase actual y da «quedan ~X»
  (`restanteMs`).
- Nunca pasa del 99 % hasta terminar con éxito; lo fallido o cancelado se mide a su hora de fin.

`servicio.ts#alDatos` cuenta los pasos (`Compilacion.tareas`) y avisa como mucho una vez por segundo (`emitirPronto(c, 1000)`: el aviso
también viaja al celular por el relevo). El detalle muestra el % junto a la barra, el tiempo que queda y «N de ~M pasos del compilador».

### Notas de la versión (cambios desde la compilación anterior)

Al terminar bien una compilación, Odesk redacta solo un texto corto con lo que cambió desde la anterior y lo deja en la ficha, listo
para pegar en «Notas de la versión» de Play Console:

```text
<es-419>
• Chat rediseñado: la conversación y la lista de chats son más claras.
• Tu contraseña se conserva si el inicio de sesión falla por red o servidor.
</es-419>
```

- **Con qué se compara** (`compilacionBase`, puro): la última compilación con éxito de la misma app y plataforma, en otro commit y con
  **otra versión**, antes la del mismo entorno (la 2.3.3 de `prod` contra la 2.3.2 de `prod`); si todas son de la misma versión, la
  última en otro commit. Sin ninguna, no hay notas y se dice por qué.
- **De dónde sale**: `detectar.ts#commitsEntre` (`git log --no-merges <anterior>..<esta> -- .`, desde la carpeta de la app: en un
  monorepo no cuentan los commits del backend). Los cambios sin commit con los que se compiló no salen (la ficha lo avisa).
- **Quién lo redacta** (`notas.ts`): el modelo barato del CLI (`Nucleo.redactarBreve` → `consultarCli`, sin herramientas, ~2 s) con
  `PROMPT_NOTAS`: para quien usa la app, como mucho 4 líneas con «• », sin tecnicismos ni marcas ajenas. Recibe solo los títulos de los
  commits (máx. `MAX_COMMITS_NOTAS`, pasados por `redactarSecretos`). Sin CLI o si falla, van los títulos en limpio (`notasDeCommits`:
  sin `feat(x):` ni `(#12)`, sin los `chore`/`test`/`ci`). `limpiarNotas` quita la etiqueta o las vallas que añada el modelo y recorta
  por líneas enteras al tope de Play Console (`MAX_NOTAS`, 500 caracteres).
- **Dónde queda**: en `Compilacion.notas` (historial). Recompilar el mismo commit contra la misma anterior reutiliza el texto sin
  gastar el modelo. La cola no las espera; el aviso de «Compilación lista» sí, y las lleva en el cuerpo.
- **En la ficha** (`renderer/compilaciones/Notas.tsx`): «Copiar» (con `<es-419>`; en iOS, solo el texto), «Solo texto», «Regenerar»
  (si el modelo falla se conservan las anteriores), contador `n / 500` y la lista de commits. En una compilación anterior a esta
  función, el botón «Notas de la versión» las pide. Operación `notas { id, regenerar? }`; en el celular, «Copiar las notas de la
  versión» del menú de la compilación.
- Pruebas: `tests/compilaciones-notas.test.ts` (git real en un temporal, modelo falso), `tests/compilaciones-ui.test.tsx` y
  `pnpm e2e:compilaciones` (un `claude` falso; comprueba el portapapeles).

## Cómo está hecho

| Pieza | Archivos |
| --- | --- |
| Lógica pura (probada sin Electron) | `src/shared/compilaciones.ts` (tipos, contrato IPC, matriz de motores, nombres, progreso), `compilaciones-perfiles.ts` (eas.json, `.env.appbuild.*`, `{{LAN_IP}}`, avisos, semver), `compilaciones-proyecto.ts` (detección, gestor), `compilaciones-log.ts` (fases y analizador de errores), `compilaciones-almacen.ts` (lista blanca y retención), `compilaciones-herramientas.ts` (MCP) |
| Servicio (main) | `src/main/compilaciones/servicio.ts` (cola, bloqueo por app, ciclo de vida, retención, recuperación), `terminal.ts` (pty por paso, historial de 512 KB, log en disco con secretos tapados), `procesos.ts` (PIDs registrados y marca `ODESK_COMPILACION`), `eas-json.ts` (respaldo, restauración con hash, diario), `entorno.ts` (carpetas por SO, tmpfs, disco/RAM, variables), `detectar.ts`, `almacen.ts` (`~/.odesk-agent/compilaciones/` con cola), `almacenamiento.ts`, `dispositivos.ts`, `diagnostico.ts`, `ia.ts`, `operaciones.ts` (validación del canal), `modulo.ts` (lo arma todo) |
| Motores (`MotorCompilacion`: disponibilidad, preparar, ejecutar, cancelar, limpiar) | `motores/eas-local.ts`, `motores/gradle.ts`, `motores/eas-nube.ts`, `motores/xcode.ts`, `motores/copia.ts` (copia respetando .gitignore, dependencias, prebuild) |
| Interfaz | `src/renderer/compilaciones/` (`Compilaciones.tsx` con pestañas, `Nueva`, `Entornos`, `Listas` (En curso / Historial), `Detalle`, `TerminalCompilacion`, `Dispositivos`, `Almacenamiento`, `Diagnostico`, `Ajustes`, `almacen.ts` vivo fuera de la pantalla), `diseno/compilaciones.css` |
| Canales | `compilaciones:operar` (`OperacionesCompilaciones`), eventos `compilaciones:evento` (estado, quitada, ajustes) y `compilaciones:datos` (salida de la pty con `fin`) |

**Flujo de una compilación**: `iniciar` valida la configuración contra el proyecto (el renderer manda ids, main resuelve la carpeta),
crea la plantilla de Local si falta, para en los avisos (salvo `ignorarAvisos`), comprueba disco y RAM y encola. Al tocarle: carpeta de
trabajo `<trabajo>/<id>/{tmp,eas,salida}` en disco + diario en `<trabajo>/en-curso/<id>.json` → git y versión → `motor.preparar`
(EAS: respaldo `eas.json.appbuild-bak`, perfil `__appbuild`, hash en el diario) → `motor.ejecutar` en una pty abierta por main (los
programas se lanzan directos, sin shell, con el entorno del shell de login: `plataforma.ts#entornoDeLogin`) → el artefacto se mueve a
`<artefactos>/<app>/<plataforma>/<app>-<entorno>-<version>(<build>)-<fecha>.<ext>`. Pase lo que pase: `motor.limpiar` (eas.json idéntico,
verificado con SHA-256), se matan los procesos registrados (PID + hora de inicio y, en Linux, la marca en su entorno: nunca ajenos), se
borra la carpeta de trabajo, se quita el diario, se guarda el historial, se aplica la retención y se avisa.

**Editar `eas.json` mientras compila** está permitido: al terminar se conserva la edición y solo se quita `__appbuild` (si quedó ilegible,
se guarda al lado como `eas.json.editado-<fecha>` y vuelve el original). **Dos Odesk abiertos** (el instalado y `pnpm dev`) comparten datos
y carpeta de trabajo: cada entrada del diario lleva el proceso que la lleva (`dueno`), así el segundo no recupera ni limpia lo que sigue
compilando el primero, y si se le pide la misma app dice que espere.

**Memoria y disco**: todo lo temporal va a la carpeta de trabajo (`EAS_LOCAL_BUILD_WORKINGDIR`, `TMPDIR`/`TMP`/`TEMP`,
`JAVA_TOOL_OPTIONS=-Djava.io.tmpdir=… -XX:-UsePerfData` para que ninguna JVM escriba en `/tmp`); nunca se usa una carpeta en tmpfs.
Memoria de Gradle por `GRADLE_OPTS` (`-Dorg.gradle.jvmargs`, `-Dorg.gradle.daemon=false`, workers). Recargar o cerrar la ventana no mata
una compilación (la pty no pertenece a ninguna ventana); cerrar Odesk cancela, restaura y limpia (máx. 15 s) y, si se cerró de golpe, el
diario lo recupera al arrancar. Mantenimiento cada hora: limpieza programada (retención, logs viejos, restos, Metro) y aviso de disco bajo.

**Seguridad del borrado**: solo dentro de la lista blanca (`listaBlanca()`): artefactos, trabajo, `~/eas-tmp`, `~/eas-build`, cachés de
Gradle/npm/Yarn/Bun/Metro, `.expo` y `node_modules/.cache` de las apps, `android/app/build` y `android/.gradle`, `~/.android/build-cache`,
DerivedData/Archives/CocoaPods. Protegidas: SDK, AVD, `debug.keystore`, keystores guardados, `~/.ssh`, `~/.gnupg`, `~/.odesk-agent`,
`gradle.properties`. Nunca `/`, el home, la raíz de un proyecto ni su `android/`/`ios/`. Se resuelven los enlaces del padre y de las
permitidas (pero no el último tramo: si una permitida es un enlace, se borra el enlace, no su destino). Lo borrado queda en
`~/.odesk-agent/compilaciones/borrados.log`. Pruebas en `tests/compilaciones-almacenamiento.test.ts` y `tests/compilaciones.test.ts`.

## Herramientas MCP (`odesk`)

El Asistente maneja el módulo entero: lo configura, compila, sigue el progreso, instala y limpia. Con «configura la app para compilar»
empieza por `compilaciones_revisar_app`, que devuelve `listo` y los pendientes con su arreglo (la herramienta que lo hace, el archivo
a editar —p. ej. `eas.json`, con una plantilla— o el comando que debe ejecutar la persona).

| Herramienta | Riesgo | Confirmación en Odesk |
| --- | --- | --- |
| `compilaciones_opciones`, `compilaciones_estado`, `compilaciones_esperar`, `compilaciones_historial`, `compilaciones_log`, `compilaciones_diagnostico` | lectura | — |
| `compilaciones_revisar_app` (lista de comprobación), `compilaciones_resumen` (vista previa sin compilar) | lectura | — |
| `compilaciones_variables` (entornos y variables; los secretos salen tapados), `compilaciones_ajustes`, `compilaciones_dispositivos`, `compilaciones_almacenamiento` | lectura | — |
| `compilaciones_abrir` (abre la pantalla en una pestaña o compilación: canal `ia:accion`, tipo `compilaciones`) | lectura | — |
| `compilaciones_cancelar`, `compilaciones_fijar` | escritura | — |
| `compilaciones_variables_guardar` (añade, cambia o quita; un valor tapado `••••••` conserva el que había), `compilaciones_entorno_guardar` | escritura | — |
| `compilaciones_entorno_eliminar` | escritura | Sí |
| `compilaciones_ajustes_guardar` (memoria de Gradle, paralelas, retención…) | escritura | Solo si cambia carpetas o rutas de programas |
| `compilaciones_iniciar`, `compilaciones_recompilar` (motores locales) | ejecución | — |
| `compilaciones_iniciar`, `compilaciones_recompilar` en EAS nube | ejecución | Sí: gasta créditos de EAS |
| `compilaciones_instalar` | ejecución | Solo con `desinstalar_antes` (borra los datos de la app en el teléfono) |
| `compilaciones_limpiar` | ejecución | Sí, con la lista y el tamaño real |
| `compilaciones_borrar` | ejecución | Sí, con nombres y tamaños (avisa de los fijados) |

Las contraseñas de los keystores nunca pasan por el modelo: si falta uno para un release con Gradle, el Asistente abre
Compilaciones → Ajustes (`compilaciones_abrir`) para que la persona lo añada allí. Pruebas: `tests/compilaciones-integracion.test.ts`.

## Control desde el celular (módulo remoto `compilaciones`)

- **Libre**: `estado`, `historial`, `opciones`, `resumen`, `log`, `entornos`, `dispositivos`, `diagnostico`, `almacenamiento`,
  `previaLimpieza`, `ajustes`, `keystores`, `fijar`, `notas` (notas de la versión).
- **Desbloqueo (15 min)**: `iniciar`, `recompilar`, `cancelar`, `instalar`, `descargar` (el artefacto al celular, con el tope de
  Ajustes → «Descarga al celular», 100 MB por defecto) y `variables` (pueden llevar claves).
- **Contraseña cada vez**: `limpiar`, `borrar`, `quitarDelHistorial`.
- App móvil: pantalla «Compilaciones» (`../terminal-desk-mobile/src/features/remoto/pantallas/compilaciones-screen.tsx`) para seguir la
  cola, lanzar, cancelar, ver el log, recompilar, bajar el APK y compartirlo al instalador.

## Prueba real (3 de diciembre de 2026, Linux, `/tmp` en tmpfs de 16 GB)

`ODESK_COMPILACION_REAL=/home/dev/dev/chatbot-saas/mobile pnpm exec vitest run tests/compilaciones-real.test.ts` — Android, APK, entorno
Local, EAS local, HOME real (sesión de EAS y caché de Gradle del usuario), ajustes e historial en una carpeta aparte (sin tocar
`~/.odesk-agent`):

- **Éxito en 536 s**, fases preparar → dependencias → prebuild → firma → compilar → empaquetar; perfil base `preview`, sin avisos.
- **Artefacto**: `~/Compilaciones/appdomi/android/appdomi-local-2.1.0-20261203-021304.apk` (120 MB).
- **eas.json idéntico**: SHA-256 `edd642c4…f6e0` antes y después; sin `eas.json.appbuild-bak`; `git status` de la app limpio.
- **Carpeta de trabajo borrada** (`~/.cache/odesk-compilaciones` solo con `en-curso/` vacío).
- **Sin daemons**: durante la compilación el daemon de Gradle corría con `-Xmx4g -XX:MaxMetaspaceSize=1g -XX:-UsePerfData
  -Djava.io.tmpdir=~/.cache/odesk-compilaciones/<id>/tmp` y la marca `ODESK_COMPILACION=<id>` (más 3 daemons de Kotlin con la marca
  heredada); al terminar no quedó ninguno.
- **/tmp sin usar**: ninguna entrada nueva de Gradle, Metro, EAS, Kotlin ni hsperfdata (`metro-*` y `hsperfdata_dev` sin cambios desde
  antes de empezar); lo nuevo en `/tmp` era de la suite de tests que corría a la vez.
- No había ningún teléfono conectado: la instalación por adb solo está probada con un `adb` falso.

## No probado en hardware real

Implementado según la documentación y cubierto con tests (binarios falsos), pero sin probar en el sistema real:

- **macOS**: EAS local iOS, xcodebuild (simulador, ad hoc, App Store), `simctl install/launch`, `devicectl`, limpieza de DerivedData,
  Archives, CocoaPods y simuladores, diagnóstico de Xcode/CocoaPods/fastlane.
- **Windows**: Gradle directo (`gradlew.bat`), `taskkill /T /F`, rutas de `%LOCALAPPDATA%`; EAS local no está soportado (WSL2).
- **EAS nube** de verdad (gasta créditos): probado con un `eas` falso que imprime la URL real de expo.dev y `build:view --json`.
- **Gradle directo** con un proyecto real (probados con Gradle real la memoria por `GRADLE_OPTS` y la firma por `JAVA_TOOL_OPTIONS`).
- **bundletool** real (probado con un `java` falso; la URL del jar está verificada) e **instalación en un teléfono físico** (no había ninguno
  conectado durante la prueba real).

## Plan

Rama `feat/compilaciones`, un commit por fase (`feat(compilaciones): …`). Cada fase cierra con `pnpm typecheck`, `pnpm lint` y
`pnpm test` en verde.

- [x] **Fase 1 — lógica pura y plan.** `src/shared/compilaciones*.ts`: tipos y contrato IPC (`OperacionesCompilaciones`), perfiles de
  `eas.json` con `extends` (portado de `~/.local/bin/appbuild`: perfil temporal `__appbuild`, fusión de `env`/`android`/`ios`/`cache`,
  `autoIncrement` apagado en local), `.env.appbuild.<entorno>` y `{{LAN_IP}}` (IP de red sin docker/VPN/virtuales), matriz de motores
  por sistema, detección de proyecto (Expo administrado, Expo con nativas, RN bare, monorepo, gestor de paquetes por lockfile), fases del
  log, analizador de errores, retención y lista blanca de borrado. Tests `tests/compilaciones*.test.ts`.
- [x] **Fase 2 — servicio en main + EAS local Android.** `src/main/compilaciones/`: pty abierta por main (no muere al recargar la
  ventana), cola (una a la vez por defecto) y bloqueo por proyecto, fases y progreso, cancelación del árbol de procesos, respaldo y
  restauración de `eas.json` verificada por hash (también tras un cierre de golpe: diario en la carpeta de trabajo), historial en
  `~/.odesk-agent/compilaciones/` con `enCola`, canal `compilaciones:operar` + eventos `compilaciones:evento`/`compilaciones:datos`.
  Ayudante `entornoDeLogin()` en `plataforma.ts` (PATH, nvm, JAVA_HOME, ANDROID_HOME del shell de login).
- [x] **Fase 3 — pantalla.** Vista `compilaciones` (Sidebar/App): pestañas Nueva, En curso (cola + terminal con búsqueda, copiar y
  descargar log), Historial; entornos y editor de variables; presets, «Repetir la última», resumen del perfil resuelto con secretos
  enmascarados; indicador en la barra lateral.
- [x] **Fase 4 — memoria y almacenamiento.** Trabajo en disco (`EAS_LOCAL_BUILD_WORKINGDIR`, `TMPDIR`/`TMP`/`TEMP`,
  `-Djava.io.tmpdir`; nunca tmpfs), chequeo previo de disco y RAM con limpieza sugerida, limpieza tras cada compilación (carpeta de
  trabajo, procesos huérfanos registrados por PID), limpieza al arrancar, retención (N por proyecto/plataforma/entorno y tope total),
  pestaña Almacenamiento con vista previa por categoría, memoria de Gradle por variables (`GRADLE_OPTS`) o bloque reversible en
  `~/.gradle/gradle.properties` con consentimiento, aviso de disco bajo y limpieza programada.
- [x] **Fase 5 — más motores y iOS.** Gradle directo (copia respetando `.gitignore`, dependencias, `expo prebuild`, firma con
  `ORG_GRADLE_PROJECT_android.injected.signing.*`, debug sin keystore), EAS nube (log en vivo, `eas build:view --json`, descarga con
  progreso), iOS (EAS local y `xcodebuild` en macOS, EAS nube en todos) y formatos de iOS.
- [x] **Fase 6 — dispositivos y diagnóstico.** `adb` (de `shared/movil.ts`), instalar APK, AAB con bundletool (jar cacheado),
  abrir tras instalar, conflicto de firma con desinstalación confirmada, `simctl`/`devicectl` en macOS. Diagnóstico de herramientas y
  recursos con instrucciones por sistema, «Copiar comando» y «Abrir en terminal».
- [x] **Fase 7 — integración.** Herramientas `compilaciones_*` (lectura/escritura/ejecución/confirmación), «Pedir ayuda al
  Asistente», `MODULOS_REMOTOS`, notificaciones (sistema + push al celular) y pantalla en `../terminal-desk-mobile`.
- [x] **Fase 8 — cierre.** Analizador de errores completo, pulido visual, atajos, E2E (`pnpm e2e:compilaciones`), documentación
  (`CLAUDE.md`, `OBLIGATORIO.md`) y prueba real con `/home/dev/dev/chatbot-saas/mobile`.

### Verificado en la documentación oficial (diciembre de 2026)

- EAS local: `EAS_LOCAL_BUILD_WORKINGDIR`, `EAS_LOCAL_BUILD_SKIP_CLEANUP`, `EAS_LOCAL_BUILD_ARTIFACTS_DIR`
  (docs.expo.dev/build-reference/local-builds; también en `eas-cli/build/build/local.js`). Windows no está soportado para
  `--local` («On Windows, you can use WSL for local builds», sin soporte oficial).
- `eas build`: `-p/--platform`, `-e/--profile`, `--local`, `--output`, `--[no-]wait`, `--clear-cache`, `--json` (implica
  `--non-interactive`), `--non-interactive`; `eas build:view [BUILD_ID] --json`; `eas whoami`. El JSON de una build trae
  `artifacts.buildUrl` / `artifacts.applicationArchiveUrl` (fragmento GraphQL de eas-cli).
- `eas.json`: `extends`, `env`, `autoIncrement`, `android.buildType` (`apk` | `app-bundle`), `android.gradleCommand` (manda sobre
  `buildType`), `developmentClient`, `distribution` (`store` | `internal`), `ios.simulator`, `ios.buildConfiguration`, `cache`.
- Gradle: `ORG_GRADLE_PROJECT_<nombre>` fija propiedades de proyecto; `GRADLE_OPTS="-Dorg.gradle.jvmargs=…"` es la vía documentada para
  los argumentos del daemon por entorno; `org.gradle.workers.max`, `org.gradle.daemon`.
- AGP: `android.injected.signing.store.file|store.password|key.alias|key.password` (en `StringOption` de AGP 7, 8 y 9).
- **Probado en esta máquina** (Gradle 9.4.1): `GRADLE_OPTS="\"-Dorg.gradle.jvmargs=-Xmx… -XX:MaxMetaspaceSize=…\" -Dorg.gradle.daemon=false"` llega al
  daemon (se ve en sus `inputArguments`; con daemon apagado Gradle crea uno de un solo uso y lo para al terminar).
  `ORG_GRADLE_PROJECT_android.injected.signing.*` **no llega**: `gradlew` es un guion `#!/bin/sh` y dash descarta las variables con
  puntos. Sí funciona `-Dorg.gradle.project.android.injected.signing.*` dentro de `JAVA_TOOL_OPTIONS` (entorno, no argv: no se ve en la
  lista de procesos); la JVM imprime «Picked up JAVA_TOOL_OPTIONS…» y esa línea se tapa en el log.
- Expo CLI actual: `expo prebuild` ya limpia y regenera por defecto (solo existe `--no-clean`); `--clean` ya no es una opción.
- bundletool: `build-apks --connected-device --device-id=… --bundle=… --output=…` y `install-apks --apks=… --device-id=…`;
  jar en `https://github.com/google/bundletool/releases/download/<versión>/bundletool-all-<versión>.jar`.
