# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

> **Cosas que el usuario debe hacer a mano (subir `.odesk/project.json` a git, API en marcha, migraciones, copias, secretos): ver `OBLIGATORIO.md`. Menciónalo si tocas el enlace local o el servidor.**

**Odesk Code** (antes «ODESK AI» y «Centro de Proyectos»; el icono está en `resources/`): app de escritorio (Electron + Vite + React + TypeScript) que gestiona proyectos con varias terminales reales (xterm.js + node-pty) y lanza CLIs de IA (hoy, Claude Code) dentro de ellas. Todo el código, los identificadores y la UI están en español; mantenlo así.

## Comandos

Usa **pnpm** (el repo tiene `pnpm-lock.yaml`; `pnpm-workspace.yaml` autoriza con `allowBuilds` los scripts de `electron` y `node-pty`).

```bash
pnpm install        # el postinstall recompila node-pty para Electron; si falla: pnpm exec electron-rebuild -f -w node-pty
pnpm dev            # electron-vite dev (HMR solo en el renderer)
pnpm build          # electron-vite build -> out/
pnpm typecheck      # tsc --noEmit
pnpm lint           # eslint (typescript-eslint corre sobre la API de TS 6 vía .pnpmfile.cjs; TS 7 aún no está soportado)
pnpm test           # vitest run (tests/ — LLM falso, git real en temporales, servidor MCP de prueba por stdio)
pnpm evals          # evals contra el modelo real (evals/; necesita ANTHROPIC_API_KEY, consume tokens; sin clave se omite)
pnpm package        # build + electron-builder (node-pty va en asarUnpack)
```

- **Cambios en `src/main` o `src/preload` requieren reiniciar `pnpm dev` por completo**; el renderer se recarga solo (Ctrl+R).
- Si el entorno tiene `ELECTRON_RUN_AS_NODE=1` (p. ej. dentro de VSCode), Electron arranca como Node y falla con `Cannot read properties of undefined (reading 'commandLine')`: lanza con `env -u ELECTRON_RUN_AS_NODE pnpm dev`.
- Para probar la app real sin ver la ventana: lanzar `electron . --remote-debugging-port=9222` (con `HOME` apuntando a una carpeta temporal para no tocar `~/.odesk-agent`) y manejarla por CDP. Hay que enviar `Page.bringToFront` y `Emulation.setFocusEmulationEnabled` o los eventos de ratón tardan ~5 s cada uno. Los ptys se miden con `ps` (hijos del proceso principal).
- La lógica pura (`src/renderer/arbol.ts`, `src/shared/*`, y `src/main/*.ts` con un loader de alias para `@shared/*`) se puede probar con `node --experimental-strip-types`.

## Arquitectura

Tres procesos con un contrato IPC tipado. **Añadir una operación IPC toca siempre tres sitios**: `src/shared/ipc.ts` (canal en `Canales` + método en `ApiCentro`), `src/preload/index.ts` (implementa `ApiCentro` con `ipcRenderer`) y `registrarIpc()` en `src/main/index.ts`. El renderer solo ve `window.api`; `contextIsolation`, `sandbox` y CSP están activos, así que el preload solo puede importar `electron` y `@shared/*`. Alias `@shared` -> `src/shared` (configurado en `electron.vite.config.ts` y `tsconfig.json`).

### Terminales y ventanas (lo menos obvio)
- `GestorTerminales` (`src/main/terminales.ts`) es dueño de los ptys y guarda un historial por terminal (512 KB) con un contador acumulado `fin`. Cada trozo de salida viaja con su `fin`.
- `duenos` (`src/main/index.ts`) mapea `ptyId -> webContents.id`: la salida va solo a la ventana dueña. Al recargar o cerrar una ventana (`cerrarDe`) se matan sus ptys; cerrar la ventana principal cierra toda la app.
- **Separar/devolver pestañas** reutiliza los mismos procesos: `ventana:separar` abre una `BrowserWindow` con `?ventana=<token>` (renderer `VentanaSeparada`, que recoge el payload con `ventana:tomar`); `ventana:devolver` reasigna los ptys a la principal y cierra la separada. El panel receptor usa `terminal:adjuntar`, repinta el historial y descarta los trozos en cola con `fin <= histórico` (evita duplicados). En el emisor, `transferidas` (`TerminalPanel.tsx`) evita que desmontar el panel mate el pty.
- Un proveedor de IA no se lanza con `spawn` directo: su comando se **escribe en el shell interactivo** (hereda PATH/nvm; al salir del CLI la terminal sigue viva). El renderer solo manda `proveedorId`; el comando se resuelve en main.
- Las terminales de la UI tienen dos ids: `TerminalInfo.id` (renderer) y `ptyId` (proceso real, lo informa `TerminalPanel` con `onPty`).

### Renderer
- `App.tsx` mantiene `ventanas` (pestañas, normalmente una por grupo; id = id del grupo, `__sin-grupo__` o `__libre__`). **Todas las pestañas y la vista principal permanecen montadas** (`display: none`) para no matar los ptys: nunca desmontes condicionalmente `TerminalPanel`/`TerminalGrid`. Un clic en un proyecto enfoca su terminal si ya existe (`proyectoId`); duplicar solo es posible a propósito (✦ con proveedor, «+ Terminal»).
- `TerminalGrid` pinta un **árbol de divisiones** (`arbol.ts`, funciones puras): siempre cubre el área sin huecos; cada divisor mueve una línea completa; mover una terminal = intercambiar hojas. El árbol guardado conserva las proporciones y `normalizar()` aplica los mínimos (260×150 px) solo al dibujar. `reconciliar()` ajusta el árbol al abrir/cerrar terminales. Los ajustes de tamaño de xterm se limitan a uno cada 50 ms.

### Servidor (proyectos y agentes)
Proyectos, grupos y la biblioteca de agentes/skills **ya no están en JSON local**: viven en el backend `../terminal-desk-api` (NestJS + Drizzle + Postgres, repo aparte; ver su README). `src/main/servidor/cliente.ts` (`servidor`) es el único cliente HTTP: guarda el JWT cifrado con `safeStorage` (`sesion.json`; sin llavero seguro solo en memoria), lo envía en cada petición y lanza `ErrorSesion` si falta o venció. `ODESK_API_URL` (por defecto `http://localhost:3000`) elige el servidor. `proyectos.ts#leerProyectos` y `agentes.ts#leerBiblioteca` mantienen su firma pero leen del servidor (caché de 2 s, `olvidarProyectos()` tras cada cambio). Los ids de proyecto/grupo/recurso son ahora UUID del servidor. La ventana principal muestra `components/Acceso.tsx` hasta que hay sesión (`Raiz` en `renderer/main.tsx`); al iniciar sesión, `servidor/importar.ts` sube los proyectos del antiguo `proyectos.json` si la cuenta está vacía. Los tests que usan `Nucleo` levantan `tests/servidor-falso.ts` (`ServidorFalso`: `apuntar()` antes de importar, `entrar()` después).

**Enlace local y contexto compartido entre equipos**: el servidor no guarda rutas (tabla `projects`: nombre, `repo`, grupo). `servidor/vinculo.ts` escribe `<carpeta>/.odesk/project.json` (solo `{projectId}`, pensado para subirse a git) y `servidor/rutas.ts` (`rutas.json`, local) guarda dónde está cada proyecto **en este equipo**; `leerProyectos` solo devuelve los de la cuenta que tienen carpeta aquí. `agregarProyectos` → `resolverProyecto`: si la carpeta trae `.odesk/project.json` de un proyecto de la cuenta lo **reanuda** (mismo id, `reanudados` en el resultado → `Nucleo.hidratar` baja tablero, conversaciones y trazas; si no, registra uno nuevo y escribe el archivo. «Quitar» un proyecto solo lo suelta de este equipo. `servidor/sincronizador.ts` sube en segundo plano (agrupa 1,5 s, reintenta, nunca bloquea) lo que cambia: `AlmacenJson` acepta un 3.º argumento `alGuardar(id, nuevo, previo)` que usan tareas, sesiones y trazas; `Nucleo.registrarArchivoTocado` anota como eventos los archivos que toca la IA. Resolución de conflictos: gana el `updatedAt`/`actualizada` más reciente (`ServicioTareas.fusionar`, `MemoriaCortoPlazo.fusionar`, `AlmacenTrazas.fusionar`). Los borrados de conversaciones/trazas no se propagan. Solo se sincronizan ids de proyecto que son UUID del servidor.

**Cuentas y seguridad (escritorio)**: el acceso (`components/Acceso.tsx`) tiene los pasos entrar · crear cuenta → código del correo · olvido → código + nueva contraseña; el panel `components/Cuenta.tsx` cambia la contraseña y cierra sesión (aquí o en todos los equipos). Las operaciones van por un canal tipado `sesion:cuenta` (`OperacionesCuenta` en `shared/sesion.ts`). `ClienteServidor` revoca la sesión en el servidor al cerrar (`/auth/logout`), y **se niega a mandar nada por http a otra máquina** (`servidorSeguro`; `ODESK_PERMITIR_HTTP=1` solo para pruebas). **Datos locales por cuenta**: `src/main/perfiles.ts#cambiarPerfil` se llama tras cada login (`conSesion` en `index.ts`); si la cuenta es otra, aparta lo personal de `~/.odesk-agent` a `perfiles/<id>/`, recupera lo de la nueva, limpia el almacenamiento del navegador integrado y de la interfaz, y **reinicia la app** (`app.relaunch`). Lo compartido está en `COMPARTIDOS` (token, servidor, worktrees, plugins generados, socket); todo lo nuevo que se guarde en la carpeta de datos es personal por defecto. Prueba real: `API_LOG=/tmp/api.log pnpm e2e:equipos` (API sin SMTP con su salida en ese archivo; lee de ahí los códigos).

**Datos de cuenta en la nube**: `servidor/sync-cuenta.ts` (`SincronizadorCuenta` con fuentes `FuenteArchivos` —memoria, permisos, preferencias, proveedores y `mcp.json`, estos dos sin `env`— y `FuenteTareas` —tareas sin proyecto y columnas—) compara cada documento con lo último sincronizado (`sync-cuenta.json`: hash + updatedAt + cursor) contra `/me/docs`; la primera vez de un equipo manda el servidor. `servidor/boveda.ts` + `servidor/secretos.ts`: bóveda E2E (scrypt + AES-256-GCM, la clave local cifrada con `safeStorage` en `boveda-clave.json`) con las secciones `proveedores`, `mcp` (por nombre: se suman), `api` y `github`; concurrencia optimista con `base` (409 → reintenta). Bucle de 30 s en `index.ts` (`sincronizarCuenta`: cuenta → bóveda → `nucleo.sync.vaciar()` → `nucleo.hidratarTodos(true)` incremental con `?since=` cursor del servidor). Borrados hechos por el usuario (`Nucleo.borrarSesion`, `eliminarTraza`, tareas) dejan marca en el servidor (`deleted`); la poda automática no se propaga.

### Persistencia (`~/.odesk-agent/`)
Antes era `~/.centro-proyectos/`: `src/main/migracion.ts` la mueve sola al arrancar (se ejecuta al evaluar `proyectos.ts`, antes de que nada lea `DIR`; renombra, y si no puede copia y borra el origen solo si la copia terminó; si falla se sigue usando la antigua para no parecer «vacía»). Tras mover, `core/git/reparar.ts` rehace con `git worktree repair` los worktrees de agentes (guardan rutas absolutas). El perfil de Electron (`userData`) también se mueve (`resolverPerfil`).
`proveedores.json` (0600; `env` en texto plano) y `sesiones/`; tareas, memoria, etc. siguen locales. `proyectos.json` y `agentes.json` quedaron como legado: ya no se escriben. Los módulos de `src/main` serializan sus escrituras con una cola `enCola`.

### Skills de Claude Code (subagentes: los crea el modelo)
Biblioteca de **skills** (compartidas o individuales de un proyecto) con activación por grupo/proyecto (`src/shared/agentes.ts#activosDe`, usado por main y renderer). **Los agentes configurables se quitaron**: `TipoRecurso` es solo `'skill'`, `leerBiblioteca` descarta los `kind: 'agente'` del servidor y de `agentes-locales.json` (siguen guardados, no se borran) y `guardarRecurso` rechaza crear agentes. Al crear una terminal con un proveedor cuyo binario es `claude` y con `proyectoId`, `comandoConAgentes` (`src/main/agentes.ts`) genera un plugin de Claude Code en `sesiones/<proyecto>-<hash>/` (carpeta inmutable por contenido; solo `skills/`, nunca `agents/`) y añade `--plugin-dir`. Una terminal normal o un `claude` escrito a mano no las carga. Nada se escribe en el repo del proyecto. **Subagentes: los crea el propio modelo.** En el Asistente (suscripción) `Agent` va siempre en `--tools` (`HERRAMIENTAS_BASE`, +1,2 k tokens por llamada) y quedan libres los integrados `general-purpose` (el modelo escribe el encargo) y `Explore`; `SUBAGENTES_INTEGRADOS` bloquea el resto (`Plan`, `claude-code-guide`, `statusline-setup`, `claude`, `web-fetch`). `entornoSuscripcion` fija `CLAUDE_CODE_SUBAGENT_MODEL=sonnet` (`modeloSubagentes`; `ODESK_MODELO_AGENTES=haiku|opus|inherit`; sin esto general-purpose heredaba Opus). `avisos.ts#AVISO_SUBAGENTES` (estable) dice cuándo crear uno (búsqueda amplia o trabajo repartible, no lo pequeño), que no ve la conversación (encargo completo) y que es síncrono. En modo API, `asistente` tiene `subagentesLibres` y `delegar` (`agents/subagentes.ts#delegarLibre`) acepta `{tarea, acceso: lectura|escritura, nombre}` en vez de una lista fija (`AVISO_SUBAGENTES_API`). `Skill` (+0,8 k) solo si hay skills (`pluginAgentesAsistente`, contando las `.claude/skills` del repo con `recursosDeCarpeta`; los `.claude/agents` del repo los describe el propio CLI en `Agent`); `CLAUDE_CODE_DISABLE_BUNDLED_SKILLS=1` quita las skills del propio CLI (costaban +2,5 k en cada llamada). Con skills, `avisos.ts#guiaRecursos` añade al prompt de sistema la tabla «skill: cuándo» (cargarla antes de hacer, una vez por conversación, nada para lo trivial). La pantalla «Skills» (`ConfigAgentes.tsx`, `ModalRecurso.tsx` con «Usar plantilla» = `PLANTILLA_SKILL`) solo gestiona skills; las herramientas MCP conservan los nombres `agentes_listar`/`agente_activar`. Eval con el CLI real y los mismos argumentos: `ODESK_EVAL_CLI=1 pnpm exec vitest run --silent=false --config vitest.evals.config.mts evals/agentes-cli.eval.ts` (skill implícita/explícita, auditoría libre, trivial/casi sin subagentes ni skills; consume suscripción).

## Notas
- `src/main/core/` = núcleo de agentes propio, hablado directamente con la API de Anthropic (no envuelve un CLI). **No confundir** con `src/main/agentes.ts` (biblioteca de plugins para Claude Code). Dos proveedores (`preferencias.json`, por defecto **suscripción**): `suscripcion.ts` ejecuta `claude -p --output-format stream-json` y traduce su salida a `EventoAgente` (sesión con `claude auth login`, `ANTHROPIC_API_KEY` se elimina del entorno del hijo; flujos y grupos no disponibles); `api` usa el núcleo propio y necesita `ANTHROPIC_API_KEY` (entorno o `env` del proveedor `claude`). Los tests que usan `LlmFalso` deben fijar `await nucleo.preferencias.fijar('api')`. Documentado por fases en `docs/`:
  - `fase-1.md`: agente, bucle, harness, subagentes, registro de herramientas, cliente MCP.
  - `fase-2.md`: monitor de contexto (poda/resumen automático), memoria corta (`conversaciones/`) y larga (`memoria/`).
  - `fase-3.md`: grafo de estados (`modo: 'flujo'`), router de modelos, A2A por `grupoId`.
  - `fase-4.md`: flujos en git worktrees (`worktrees/`), guardrails (credenciales, rutas, destructivo) y confirmación humana (`solicitud_humana` + `core.responder`).
  - `interfaz.md`: editor de archivos de cada celda (`src/main/archivos.ts` confinado al proyecto, `src/renderer/editor/` con CodeMirror 6) y pestaña **Asistente** del renderer (`components/Asistente.tsx`, estado en `agente/useAgente.ts`, alojado en `App`): conversación con streaming, trazas, memoria, ramas, evals y el modal de confirmaciones.
  - `permisos-autonomia-comandos.md`: reglas de permisos persistentes (`permisos/`), modos de autonomía (Preguntar/Ediciones/Autónomo, presupuesto de tokens) y comandos propios con `/`, que viven en el servidor (tabla `commands`, `/comandos`; `core/comandos/store.ts` es su cliente, globales o por UUID de proyecto; los JSON antiguos de `comandos/` se suben una vez y quedan como `.migrado`).
  - `fase-5.md`: trazas (`trazas/`, spans con AsyncLocalStorage, credenciales redactadas) y evals (`evals/`, aserciones + juez LLM + comparación de informes).
- **Varias cuentas de suscripción** (`src/main/core/cuentas.ts`, `cuentas.json` + `cuentas/<id>/`): la principal es el `~/.claude` de siempre; las demás usan `CLAUDE_CONFIG_DIR` y guardan su propio login. La cuenta activa se elige a mano; con «cambiar sola», un `rate_limit_event` rechazado (o 429/texto de límite) en `ejecutarSuscripcion` hace que `ejecutarPorSuscripcion` (`core/index.ts`) reintente con otra cuenta con sesión, solo si aún no ejecutó herramientas (evita duplicar cambios). La conversación se lleva copiando su `projects/*/<sesión>.jsonl` (`llevarSesion`), sin reenviar historial. No se guarda el id de sesión de una ejecución rechazada.
- **Tareas** (`src/main/core/tareas/`, `src/shared/tareas.ts`, pantalla `components/Tareas.tsx`): `ServicioTareas` es el único que escribe `tareas/tareas.json`; las reglas (terminar exige criterios/subtareas/dependencias, motivo al bloquear/descartar/reabrir, sin ciclos) son funciones puras compartidas. La interfaz usa un solo canal IPC (`tareas:operar`, autor «usuario»); la IA usa las herramientas de `shared/tareas-herramientas.ts` (autor «ia»): por el registro del núcleo en modo API, y por un **servidor MCP** (`src/main/mcp-tareas.ts`, segundo entry de `electron.vite.config.ts`, lanzado con `ELECTRON_RUN_AS_NODE=1`) en suscripción (`--mcp-config`) y en las terminales ✦ (`.mcp.json` del plugin). El MCP no tiene datos: llama por un socket local (`tareas.sock` + `tareas.token`) al proceso principal. La IA no puede borrar tareas. Ver `docs/tareas.md`.
- **Control de versiones (git)** (`src/main/core/git/`, `src/shared/versiones.ts`, pantalla `components/Versiones.tsx`): un solo canal IPC `git:operar` (`OperacionesGit`) con el **id del proyecto** (main resuelve la carpeta; el renderer nunca manda rutas de repo). `repositorio.ts` ejecuta git con `execFile`, rutas tras `--` y `GIT_LITERAL_PATHSPECS=1` (opt-in en `git()`; `stash -u` necesita desactivarlo), desde la raíz del repo, con las escrituras en cola por repositorio. `analisis.ts` analiza `status --porcelain=v2`, `log`, `for-each-ref` y traduce errores. Sin push forzado ni reset duro. Ver `docs/versiones.md`.
- **Navegador integrado y cliente API**: `src/main/navegador.ts` (ventana con la barra de direcciones de la app, `?navegador=<id>`, más una `WebContentsView` aislada: sandbox, sin preload, sesión `persist:navegador`, solo http/https, permisos denegados; `session` se configura al abrir la primera ventana porque antes de `ready` no existe) y `src/main/puertos.ts` (detección de servidores locales). Cliente API: `src/main/api/` (ejecutor `http`/`https` con redirecciones, compresión, límite y cancelación; `servicio.ts` guarda colecciones/entornos/historial en `api/datos.json` 0600) y un canal `api:operar` tipado (`OperacionesApi`); la lógica pura (variables, cURL, `normalizarUrl`) está en `src/shared/api.ts` y `navegador.ts`. Ver `docs/navegador-api.md`.
- **GitHub y herramientas de git/GitHub para la IA**: `src/main/github/` (cliente REST con errores traducidos, `AlmacenToken` con `safeStorage`: nunca en claro, `servicio.ts`, `askpass.ts`) y un canal `github:operar` (`OperacionesGitHub`). Sin el CLI `gh` (no hace falta instalarlo): API REST + token; el repositorio se deduce del remoto, resolviendo alias SSH con `ssh -G` (`ssh.github.com` = GitHub). A git se le dan credenciales por `GIT_ASKPASS` solo para https del servidor de GitHub (`Repositorio` recibe un `ProveedorCredenciales`). **Un único servidor MCP `odesk`** (`shared/herramientas-odesk.ts`) con tareas + git + GitHub; `core/herramientas-odesk.ts` es el ejecutor común (registro del núcleo en modo API y socket/MCP). `permisosCli`: lectura siempre, escritura desde «ediciones», `ejecucion` (enviar/publicar) solo «autónomo»; `destructivo.ts` marca lo que publica para que siempre pida confirmación. Sin herramientas de borrar/descartar/forzar/fusionar PRs. Ver `docs/versiones.md`.
- **Inicio de sesión de GitHub con código (OAuth, flujo de dispositivo)**: `github/dispositivo.ts` (puro: `pedirCodigo`/`esperarToken`, maneja `authorization_pending`, `slow_down`, caducidad y cancelación) y `ServicioGitHub.dispositivoIniciar/Esperar/Cancelar`; el token acaba en el mismo `AlmacenToken` cifrado. Hace falta el **Client ID** de una OAuth App propia con «Device Flow» activado (`ODESK_GITHUB_CLIENT_ID` o `github-oauth.json`, que se guarda desde `components/GitHubOauth.tsx`); sin él solo está el token pegado. No hay secreto de cliente. Revocar: en GitHub → Settings → Applications. **Renovación**: si la OAuth App tiene «Expire user access tokens» (acceso de 8 h + `refresh_token` de 6 meses que rota en cada uso), `AlmacenToken` guarda el refresh cifrado y sus fechas; `ServicioGitHub.tokenVigente()` renueva 5 min antes de caducar o tras un 401 (`ClienteGitHub` repite la petición una vez), con una sola renovación en vuelo; un refresh inválido desconecta salvo que otro equipo ya haya dejado uno nuevo por la bóveda (que también lleva el refresh); sin red se sigue con el token actual. `ODESK_GITHUB_CLIENT_SECRET` solo si GitHub lo exigiera para renovar.
- **Mis equipos** (`shared/equipos.ts`, `servidor/equipos.ts`, pestaña «Equipos» de Versiones, canal `equipos:operar`): cada escritorio sube a la API (`PUT /projects/:id/devices/:deviceId`, tabla `project_devices`) su rama, commit, adelante/atrás de su remoto (consulta el remoto cada 5 min) y cambios sin guardar; el id del equipo vive en `equipo.json`. Se informa en el bucle de `sincronizarCuenta` (30 s, solo si cambió o por latido). Sin rutas. Ver `situacionDe`. Además de rama/commit informa **qué cambió** (hasta 50 archivos con estado M/A/D/R/N/U y líneas +/−, `git diff --numstat`; **nunca contenido**), la **última actividad** (mtime más reciente de esos archivos) y la fecha del commit; con eso la interfaz marca «trabajando ahora» (archivo tocado hace <3 min) y `resumen` avisa (banner en Versiones y punto en el sidebar) de otros equipos con cambios sin guardar o commits sin enviar. Consulta barata: `estado('agrupado')` (sin archivos sin seguimiento uno a uno) y, si tarda >1 s, solo `ligero` y con espera (`lentos`/`noAntesDe`).
- **Clonar automático**: `proyectosSinCarpeta()` (proyectos de la cuenta con `repo` y sin ruta en `rutas.json`) alimenta la sección «En tu cuenta» del sidebar y `ModalClonarPendientes`; `ServicioGitHub.clonarProyecto` clona (el remoto guardado puede ser un alias SSH de otro equipo: `repoParaClonar` lo pasa a `propietario/repo`) y `vincularCarpetaAProyecto` lo deja enlazado al MISMO proyecto (no crea uno nuevo), tras lo cual se hidrata su contexto.
- **Historial local de versiones** (`src/main/historial/`, `src/shared/historial.ts` + `diff.ts`, pestaña «Historial local» de Versiones, botón «🕘 Historial» del editor, canal `historial:operar`): independiente de git y 100 % local. `AlmacenHistorial` guarda por proyecto (`~/.odesk-agent/historial/<id>/`) los contenidos comprimidos y deduplicados por sha256 (`objetos/`) y un `indice/<sha1 ruta>.jsonl` por archivo; `limpiar` conserva todo 30 días, luego una por día (90 d) y una por semana (365 d), siempre la última, y recorta lo más viejo al pasar 500 MB. **Todo entra por `ServicioHistorial.registrarRuta`** (una cola por proyecto, dedup por hash, ids monótonos): editor (`GestorArchivos`, origen *usuario*, con `antes`/`después`), IA (`Nucleo.registrarArchivoTocado` → `alEscribirIA`, origen *ia*: eventos `herramienta_inicio`/`fin` de las herramientas propias y de `claude -p`), `claude` en terminales ✦ (gancho `PreToolUse`/`PostToolUse` del plugin, `agentes.ts#configGanchosHistorial` → `mcp-tareas.js hook-historial` → socket de tareas, petición `__historial`) y `VigilanteProyecto` (un `fs.watch` por carpeta, sin `node_modules`/ocultas/generadas/`.gitignore`, tope de carpetas → vigilancia «limitada»; origen *externo*, o *git* si cambió `HEAD` o hay ≥25 archivos en 1,5 s). La primera vez que se ve un archivo versionado se guarda su `HEAD` de git como *base* (así el primer cambio ya tiene diff). `shared/diff.ts` es un Myers propio (agregadas/quitadas/modificadas, bloques con contexto, `aplicarBloques` para restaurar solo algunos). Restaurar guarda antes el estado actual (red de seguridad), escribe atómico y registra una versión *restauración*. Reglas (`reglas.ts`): solo texto ≤1 MB, sin secretos (`esArchivoSensible`), binarios ni lockfiles. Cada versión lleva usuario de GitHub, cuenta y equipo (`identidad` en `main/index.ts`): el mismo usuario en varios PCs, o varias personas en uno, se distinguen. Un resumen (solo nombres, nº de versiones y fecha, nunca contenido) viaja a «Mis equipos» (`project_devices.history`). Apagable por proyecto (`historial/ajustes.json`).
- **Distribución de las terminales por pestaña**: `layoutGuardado.ts` guarda en `localStorage` el árbol de divisiones por clave de grupo (hojas = proyecto + orden, no ids de sesión); «Reorganizar» lo olvida.
- Eliminar un grupo exige la contraseña del usuario del sistema (`src/main/autenticacion.ts`: `sudo -S -k -v` en Linux/macOS, PowerShell en Windows); la contraseña solo viaja por stdin al proceso hijo.
- Wayland: `--ozone-platform-hint=auto` se añade en `src/main/index.ts`; ver el README para portapapeles y escalado.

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
- **Voz masculina real** (elige una; sin ninguna, el montaje falla con un aviso):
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
  «Copiar enlace». Ábrelo en el navegador del otro PC (te lo puedes mandar por el chat o por correo; caduca a los 5 min y
  sirve una vez), entra con tu cuenta y queda vinculado. También vale abrir `https://<tu-servidor>/control` y pegar el código.
- **PC compartido**: «Cerrar sesión» en la web borra la sesión, la clave y los PCs vinculados de ese navegador. Si lo dejaste
  abierto en un equipo ajeno, desvincúlalo desde el panel del PC.
- Las acciones peligrosas piden la contraseña del PC igual que desde el celular. Sin avisos push en el navegador.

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

