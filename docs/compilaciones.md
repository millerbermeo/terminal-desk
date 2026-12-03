# Compilaciones (apps móviles Expo / React Native)

Módulo para compilar apps móviles (Expo y React Native) para Android e iOS sin escribir comandos: se elige proyecto, app, plataforma,
motor, entorno (backend) y formato, y Odesk prepara el entorno, compila en una pty, muestra el progreso, guarda el artefacto, lo
instala en un teléfono y limpia todo al terminar. También desde el Asistente (herramientas `compilaciones_*` del MCP `odesk`) y desde
el celular (módulo remoto `compilaciones`).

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
- [ ] **Fase 6 — dispositivos y diagnóstico.** `adb` (de `shared/movil.ts`), instalar APK, AAB con bundletool (jar cacheado),
  abrir tras instalar, conflicto de firma con desinstalación confirmada, `simctl`/`devicectl` en macOS. Diagnóstico de herramientas y
  recursos con instrucciones por sistema, «Copiar comando» y «Abrir en terminal».
- [ ] **Fase 7 — integración.** Herramientas `compilaciones_*` (lectura/escritura/ejecución/confirmación), «Pedir ayuda al
  Asistente», `MODULOS_REMOTOS`, notificaciones (sistema + push al celular) y pantalla en `../terminal-desk-mobile`.
- [ ] **Fase 8 — cierre.** Analizador de errores completo, pulido visual, atajos, E2E (`pnpm e2e:compilaciones`), documentación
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
