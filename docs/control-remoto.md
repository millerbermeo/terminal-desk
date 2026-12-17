# Control desde el celular

La app móvil **Odesk** (`terminal-desk-mobile`, Expo) controla un PC con Odesk Code abierto: ver sus proyectos y conversaciones, hablar con su Asistente en vivo, detenerlo y responder sus aprobaciones. Una cuenta puede tener varios PCs; el celular elige cuál maneja, y varios celulares pueden manejar el mismo PC a la vez.

## Arquitectura

```
Celular ──WS saliente──►  API /remoto/ws  ◄──WS saliente── PC (Odesk Code)
          sobres cifrados   (relevo: auth, presencia,       main/remoto/servicio.ts
          extremo a extremo  vinculación, enrutado)
```

Los dos lados abren la conexión hacia el API: funciona detrás de cualquier NAT, sin abrir puertos ni estar en la misma red.

## Desde el navegador de otro PC (`/control`)

La misma app móvil, compilada para web (`terminal-desk-mobile`: `pnpm build:web`, base `/control`, `EXPO_PUBLIC_WEB_MISMO_SERVIDOR=1`), la sirve el API en `<servidor>/control` (`terminal-desk-api/src/control-web.ts`; `pnpm web:control` la copia a `web/control/`). Mismo protocolo, cifrado y permisos que el celular: para el PC es un controlador más.

- **Servidor fijo**: la web usa como servidor el origen de la página (`lib/web.ts#servidorDeLaWeb`): sin selector de servidor, sin CORS, y el `s=` del código coincide solo.
- **Vincular sin cámara**: el panel del PC tiene «Copiar enlace» (`shared/remoto.ts#enlaceControlWeb`: `<servidor>/control/vincular#codigo=<código del QR>`). El código va en el fragmento (el navegador no lo manda al servidor); la web lo guarda en `sessionStorage` al cargar, lo quita de la barra (`capturarCodigoDelEnlace`), y tras el login abre «Vincular» con el código puesto. También se puede pegar el código o el enlace entero.
- **Nombre**: «Odesk web · Chrome · Windows» (`nombreNavegador`), así se distingue en la lista de vinculados del PC.
- **Almacenamiento**: sesión e identidad X25519 en `localStorage` (no hay llavero en el navegador). La página va con una CSP propia sin scripts de terceros ni `eval`. «Cerrar sesión» en la web borra además la identidad y los vínculos (`useVinculos.olvidarTodo`).
- **Diseño**: en pantallas anchas la app va en una columna centrada de 1180 px (`app/_layout.tsx`).
- **Descargas**: en el navegador no hay sistema de archivos: `modulos.ts#bajar` junta los trozos en una URL `blob:` (en memoria mientras la pestaña siga abierta) y `lib/compartir.ts#abrirOGuardar` la descarga con su nombre (en el celular, la hoja «Compartir»). La CSP admite `blob:`/`data:` en `connect-src` porque la subida de adjuntos y del audio del dictado lee el archivo elegido con XHR.
- **Dictado**: MediaRecorder graba webm/opus (`dictado.webm`); el PC lo decodifica en su ventana como el m4a del celular.
- Sin push ni cámara. E2E real: `pnpm build && pnpm e2e:control-web` (API real sirviendo `/control`, Electron con HOME temporal, `claude` y `sudo` falsos, motor de voz falso `ODESK_VOZ_MOTOR_FALSO=1` y Chromium de Playwright con micrófono falso). Recorre desde la interfaz web: enlace → login → vincular, chat en vivo, aprobación con la contraseña del PC (mala y buena), adjuntar un archivo del disco, dictado, terminal (desbloqueo y salida), editar y guardar un archivo, preparar y hacer commit, descargar un MP4 exportado, abrir las 32 pantallas del equipo sin errores y cerrar sesión; falla con cualquier violación de la CSP o excepción. `CAPTURAS=<carpeta>` guarda capturas de los pasos delicados.

## Desde el Odesk de otro PC («Controlar otro PC»)

Un Odesk Code de escritorio maneja otro de la misma cuenta sin navegador: barra lateral → Herramientas → **Controlar otro PC**. Es la misma app de control, dentro de la ventana principal o en una ventana propia por PC (abajo). Para el PC controlado es un controlador más: mismo protocolo, cifrado, permisos y contraseña.

- **Vincular**: en el PC a controlar, panel «Control desde el celular» → «Mostrar código QR» → «Copiar código»; en el otro, «Controlar otro PC» → «Vincular otro equipo» → pegar. El código del propio PC se rechaza y el propio PC no sale en la lista.
- **Código de la pantalla**: `control-web/` (la compilación web del móvil, `pnpm control:web`) va dentro del instalador. `main/remoto/control-pc-vista.ts` la sirve en `<servidor>/control` **desde el disco** (`protocol.handle` en la partición `persist:control-pc`): mismo origen que el API (sin CORS), no depende de que el servidor tenga publicada esa versión, y el servidor no puede cambiar el código que maneja la clave privada. Las peticiones al API pasan a la red; a otros orígenes, 403.
- **Sesión**: la de Odesk. Se la da main por un preload mínimo (`preload/control-pc.ts` → `window.odeskEscritorio`, `inicial`, `guardarVinculos` y lo de las ventanas: `abrirVentana`, `cerrarVentana`, `alCambiar`), que en la app web lee `lib/puente-escritorio.ts`. No hay login ni «Cerrar sesión» ahí dentro, y se presenta con el id y el nombre de este equipo: en «Dispositivos conectados» no aparece otra entrada.
- **Claves**: identidad X25519 y PCs vinculados en `~/.odesk-agent/control-pc.json`, cifrados con `safeStorage` (personal de la cuenta). Sin llavero del sistema solo duran mientras Odesk esté abierto, y la barra lo avisa.
- **Aislamiento**: es un `<webview>` (no una `WebContentsView`: los modales de Odesk tienen que verse encima). `will-attach-webview` rechaza cualquier otro y fija preload, sandbox y aislamiento. Solo navega dentro de `/control`, los enlaces externos van al navegador del sistema, y main comprueba página, marco y origen antes de dar la sesión. Permisos: micrófono (dictado) y copiar.
- Sigue montada al cambiar de pantalla. Pruebas: `tests/control-pc.test.ts` y `pnpm build && pnpm e2e:control-pc` (API real y dos Odesk reales). `pnpm e2e:control-pc-herramientas` recorre además todas las herramientas, las pantallas, los cortes de red, el bloqueo por contraseña y el control en los dos sentidos (`SOLO=git,tareas` limita los bloques). `pnpm e2e:control-pc-ventanas` abre tres Odesk y maneja dos PCs a la vez. Todas usan una base Postgres temporal con todas las migraciones, que se borra al acabar.

### Una ventana por PC

Cada PC vinculado se puede abrir en su propia ventana (icono ↗ en la lista, o en la cabecera de Inicio del PC): la principal sigue normal y se manejan varios a la vez, sin un número fijo (tope del servidor: 32 conexiones por equipo).

- **Una por PC**: `VistaControlPc.ventanas` (PC → ventana). Pedir la de uno que ya la tiene la trae al frente, y en la lista sale «abierto en su ventana». Solo se abre la de un PC vinculado (`ServicioControlPc.vinculado`).
- **Qué es**: la interfaz de Odesk con `?control-pc=1` (`renderer/main.tsx`: solo `ControlarPc`). Qué PC le toca lo sabe main por la ventana que pregunta, no por la dirección. Dentro, la app de control recibe `ventana.equipoId` y no ofrece cambiar de PC (`features/remoto/ventanas.ts` del móvil).
- **Servidor**: todas usan el id de este equipo, así que cada página manda además una `instancia` en el `auth`. El relevo guarda una conexión por instancia y entrega cada sobre solo a las que han hablado con ese PC. Sin `instancia` (celulares, navegador y Odesk anteriores), una por dispositivo, como siempre. `listo` trae `multiventana: true`; con un servidor que no lo mande, la app avisa en vez de abrir la segunda (se quitarían la conexión una a otra).
- **Dejar de mirar un PC**: la ventana manda `{t:'soltar', equipo}` al relevo, no `suscribir: false` al PC: para el PC todas son el mismo controlador y esa baja dejaría a otra ventana sin eventos. Cuando ya ninguna lo mira, el relevo le dice al PC que el controlador salió y volvió a entrar, y deja de mandarle eventos (vale para PCs con cualquier versión).
- **Vínculos**: lo que guarda una ventana llega a las demás (`control-pc:cambio`), para que ninguna escriba después una lista vieja.
- **Cierre**: al desvincular el PC desde su ventana, al cerrar la sesión o cambiar de cuenta, y al cerrar la ventana principal (que cierra Odesk entero).

## Conexión estable y reconexión automática

Mientras haya un celular vinculado y el control esté activado, los dos lados se reconectan solos tras cualquier corte, sin límite de intentos:

- **Latido con respuesta** (PC `main/remoto/conexion.ts`, celular `src/features/remoto/cliente.ts`): cada 15 s un `ping`; si en 10 s no llega ningún mensaje, el socket se da por muerto y se abre otro **sin esperar al `close`** (en un cambio de wifi a datos o tras una suspensión puede no llegar nunca). Un corte se nota en ≤ 25 s.
- **Tope para conectar**: si en 15 s no llega `listo`, se descarta el intento y se reintenta (antes se quedaba en «conectando»).
- **Pausas**: PC 1-2-5-10-15 s, celular 1-2-5-10 s, con algo de azar; tras conectar vuelven a la primera.
- **Al momento**: el PC reconecta ya al volver de suspensión, al desbloquear la pantalla o al recuperar la red (`powerMonitor`, `net.isOnline()` cada 3 s → `ServicioRemoto.reconectarYa`); el celular, al volver la app al frente (`AppState` → `clienteRemoto.reconectarYa`).
- **Cuándo deja de intentarlo**: 4001 de sesión no válida (pero 4001 «sin autenticar», que solo es un `auth` tardío por red lenta, se reintenta) y 4009 (otra instancia de Odesk de este equipo tomó el relevo; el panel lo dice). En el PC, el bucle de la cuenta (30 s, `ServicioRemoto.mantener`) reanuda lo parado por la sesión.
- **Celular durante el corte**: una petición espera hasta 10 s a que vuelva la conexión antes de fallar. Al reconectar se releen las consultas de ese PC y las ejecuciones «en curso» cuyo `fin` se perdió se quitan (`sembrarEjecuciones(…, completa)`); las suscripciones a eventos se renuevan solas.
- Pruebas: `tests/remoto-conexion.test.ts`.

## Seguridad

| Amenaza | Defensa |
|---|---|
| Token de la cuenta robado | No basta: el PC solo obedece a celulares vinculados por QR (su clave pública, guardada aquí con el llavero). |
| Servidor comprometido o MITM | El QR lleva la clave pública del PC y un secreto que el servidor nunca ve; el celular prueba conocerlo con HMAC. Todo va en sobres X25519 + HKDF + AES-256-GCM. |
| Sobre alterado, redirigido o repetido | AAD `dirección|equipo|controlador` y filtro de `id` + `ts` (±5 min). |
| Acciones peligrosas desde el celular | Toda aprobación del Asistente y toda herramienta de `confirmacionApp` piden la **contraseña del usuario del PC**, verificada en el PC (`sudo -S -k -v`). 5 fallos → bloqueo de 5 min; las comprobaciones de un celular van de una en una (en paralelo ninguna llegaba a contar 5) y volver a vincular no levanta el bloqueo. Rechazar no la pide. |
| Celular desbloqueado en manos ajenas | Lo que ejecuta lo que se escriba o usa tokens del PC (`HERRAMIENTAS_CON_DESBLOQUEO`: `terminal_escribir`, `servicio_guardar`, `api_enviar`, `api_guardar_peticion`) pide la contraseña del PC y queda abierto `DESBLOQUEO_TERMINALES_MS` (15 min) para ese celular; después la vuelve a pedir. Tiene que ser el mismo nivel que su equivalente en `MODULOS_REMOTOS`: `servicio_guardar` estuvo libre aquí y pedía contraseña allí, y con él se podía ejecutar cualquier comando. En el shell sigue la barrera de `motivoBloqueoAutonomo`. |
| Celular perdido | «Desvincular» en el panel del PC (o desde otro celular): el PC deja de obedecerlo al momento, también sin red (el vínculo del servidor se borra al volver la conexión), y se olvida su desbloqueo. |

## Protocolo dentro de los sobres

El relevo atiende los mensajes de cada conexión de uno en uno (`Conexion.cola` en el API): cada sobre consulta el vínculo en la base de datos y, en paralelo, dos seguidos podían llegar cambiados.

`{ id, ts, k: 'req', metodo, params }` → `{ id, ts, k: 'res', ref, ok, datos | error, codigo }`; eventos `{ k: 'evt', canal: 'asistente' | 'ejecucion' | 'resuelta', datos }`; `{ k: 'suscribir', activo }`.

Métodos: `info`, `proyectos`, `conversaciones`, `transcripcion`, `ejecuciones`, `enviar`, `cancelar`, `responder`, `herramientas`, `herramienta`, `opciones`, `adjunto`, `lateral`, `deshacer`, `operar`, `descarga`. Canales de eventos: `asistente`, `ejecucion`, `resuelta`, `chat` (chat entre cuentas, sin la señalización de llamadas) y `modulo` (`{ modulo }`: algo cambió, releer).

Los eventos del Asistente viajan reducidos (`reducirEvento`): sin entradas enormes, resultados de herramientas recortados, trozos de texto agrupados cada 120 ms. Celular y PC arman los turnos con el mismo `aplicarEvento`.

### Conversaciones largas: `transcripcion` paginada

El relevo admite sobres de 512 KB, y el sobre va cifrado y en base64 (×4/3). Antes el tope de la respuesta se medía en caracteres (400 000). Con acentos y emojis el sobre pasaba de ese límite, y el celular solo mostraba «La respuesta es demasiado grande.». Ahora todo se mide en **bytes UTF-8** (`remoto-turnos.ts#bytesUtf8`, `servicio.ts#pesoJson`):

- `transcripcion {sesionId, antes?, desde?}` devuelve `{turnos, indices, antes?, total, viva?}`. `paginarTurnos` llena una página hacia atrás, desde el final (o desde `antes`), hasta `MAX_PAGINA_TRANSCRIPCION` (200 000 bytes) o `MAX_TURNOS_PAGINA` (30). `indices` son las posiciones estables en la transcripción guardada: los turnos descartados se saltan sin mover los índices. `antes` es el cursor para pedir la página anterior y falta si ya no hay más. `desde` pide desde un índice concreto, para que una relectura conserve lo que ya se ve. Con `antes` no se manda la ejecución en vivo.
- Un turno que no cabe solo se aligera (`aligerarTurno`): los resultados se acortan a 300 caracteres, se quitan los pasos de herramienta más antiguos con un aviso de cuántos se omiten y se acortan los textos. `ejecuciones` también sale aligerada (`vistaLigera`). La respuesta de `operar` se mide igual (`MAX_RESPUESTA` = 340 000 bytes).
- **Celular** (`chat-screen.tsx`): pide la última página. Al releer usa `desde` con el primer índice de la página actual; si la nueva empieza más tarde, los turnos que se veían pasan a «anteriores». Para cargar los anteriores hay que subir hasta arriba o pulsar «Ver mensajes anteriores» (`chat-anteriores`). Tras cargar una página no se pide otra hasta que la persona vuelva a desplazarse hacia arriba (si no, se encadenaban todas). La lista conserva lo que se estaba leyendo con `maintainVisibleContentPosition`. En web esa opción no existe, así que se ancla a mano con `scrollToIndex`. Exportar a Markdown solo incluye lo cargado.
- **Pantalla de carga** (celular y escritorio): la conversación no se enseña hasta que llegó, se pintó y está abajo del todo.
  - En el celular, el overlay `chat-cargando` sigue visible mientras `onContentSizeChange` siga creciendo. Se quita tras 180 ms sin cambios, con un respaldo a los 3 s.
  - En el escritorio, `useAgente.abriendo` vale `'cargando'`, luego `'pintando'`, y por último `terminarApertura`. `ChatAgente` baja al final en cada fotograma hasta que la altura no cambia en 200 ms (tope 3 s). El hilo solo pinta los últimos `TURNOS_VISIBLES` (40) turnos; «Mostrar mensajes anteriores» añade 40 más y conserva la posición. La búsqueda (Ctrl+F) amplía la ventana si la coincidencia está oculta.
- Probado con 400 turnos (6,5 MB con acentos): el celular abre en ~1 s y el escritorio en ~0,4 s, y en los dos se puede seguir escribiendo (`tests/remoto-paginacion.test.ts`).

## Gestión desde el celular

El método `herramienta` expone `HERRAMIENTAS_APP` (las mismas que usa la IA por el MCP `odesk`) y la app móvil construye encima sus pantallas (`terminal-desk-mobile/src/features/remoto/herramientas.ts`: interpreta el JSON del resultado y, ante `confirmar`, pide la contraseña con un modal común y reintenta):

- **Proyectos y grupos**: `odesk_proyectos` (con `grupo_id` por proyecto), `grupo_crear`, `grupo_renombrar` (`PUT /groups/:id/name` del API; no puede chocar con otro grupo), `grupo_eliminar` (contraseña), `proyecto_agregar` (carpeta que ya existe en el PC), `proyecto_renombrar`, `proyecto_mover_grupo`, `proyecto_quitar` (contraseña), `proyecto_clonar`, `proyecto_abrir`.
- **Servicios**: `servicios_listar` (se relee cada 2,5 s), `servicios_arrancar` (`esperar: false`), `servicios_detener`/`servicios_reiniciar`/`servicio_eliminar` (contraseña), `servicio_guardar`; «Salida» abre la terminal del servicio.
- **Terminales**: `terminal_listar`, `terminal_abrir`, `terminal_leer` (cada 1 s, 400 líneas, sin colores), `terminal_escribir` (texto o teclas; desbloqueo de 15 min) y `terminal_cerrar` (contraseña).

## Asistente desde el celular (igual que en el PC)

- **`enviar`** acepta `proyectoId` o `grupoId` (chat de grupo; solo modo API), `sesionId`, `modo: 'flujo'` y `adjuntos` (ids, máx. 5). Los comandos «/» se interpretan en el PC con `main/remoto/comandos.ts#interpretarComando` (lo mismo que `ChatAgente#comandoSlash`): `/flujo`, `/plan`, `/explicar`, `/tareas`, plantillas incluidas, comandos del usuario (prompt) y los de Claude Code que van al CLI; los ejecutables del proyecto van por `nucleo.ejecutarComando`; los que solo tienen sentido en la interfaz (`/modo`, `/nueva`…) responden con qué botón usar.
- **`opciones`**: modelos, ajustes del ámbito (`modelo: null` = por defecto) y la lista de comandos «/» para autocompletar. Los ajustes se cambian con la herramienta `ajustes_fijar` («autónomo» pide la contraseña).
- **`adjunto`**: subida por trozos (`inicio` → `trozo` con `n` en orden, base64 de ≤ 256 KB → `fin`), 20 MB máx., caduca a los 10 min; al final `nucleo.adjuntos.guardar` comprueba el tipo real y los límites.
- **`lateral`** («Preguntar ahora»): `nucleo.preguntarLateral` sobre una ejecución viva; su turno se guarda con `lateral: true` y, si la conversación aún no estaba guardada, espera al turno de la tarea (`lateralesPendientes`).
- **`deshacer`**: sin `confirmar` devuelve qué archivos cambiarían (`rebobinar` con `soloVer`); con `confirmar` y la contraseña los devuelve. No con la conversación trabajando.
- Turnos: `remoto-turnos.ts` lleva `mensajeId` (para deshacer), `lateral` y el último plan de `TodoWrite` (`plan`).

## Tareas, git, GitHub y memoria

`herramienta` admite además las del MCP `odesk` que no son de la app (`HERRAMIENTAS_EXTRA`: tablero de tareas, git, GitHub y memoria; nunca credenciales ni navegadores) por `nucleo.ejecutarHerramienta`. Lo que `esDestructiva` marca y lo de riesgo «ejecucion» (`git_enviar`, `git_traer`…) pide la contraseña. `herramientas` devuelve también su `esquema`: la app móvil genera con él un formulario para cualquier herramienta («Todo»).

## Todos los módulos del escritorio (`operar`)

La app móvil hace lo mismo que la ventana del PC: `operar { modulo, op, entrada }` llama a los MISMOS servicios que atienden a la
interfaz por IPC (`main/remoto/modulos.ts#crearModulosRemotos`, cableado en `index.ts`): `tareas`, `git`, `github`, `api`
(cliente API), `chat`, `equipos`, `historial` (local), `arranque` (servicios), `credenciales`, `agentes`, `proveedores` (las
variables de entorno llegan tapadas con `VALOR_TAPADO` y guardar con ese valor conserva el real), `ia` (modelos, consumo, cuentas de
suscripción, MCP, memoria, trazas, evals, permisos, comandos «/», programadas, ramas aisladas, conversaciones, ajustes), `archivos`
(explorador/editor, confinado al proyecto; leer un archivo de más de 300 KB llega cortado con `truncado`), `proyectos` (configurar),
`remoto` (este panel, sin el QR salvo `nuevoQr`), `cuenta` (dispositivos, bóveda, cuentas guardadas), `mcpExterno`, `chrome` y
`navegador` (servidores locales; el navegador integrado se maneja con las herramientas `navegador_*`).

- **Política** en `@shared/remoto-modulos.ts` (lista cerrada por módulo y operación; lo que no está, `metodo`): `libre`;
  `desbloqueo` (da acceso a secretos o ejecuta: archivos, cliente API, credenciales, comandos guardados, permisos, navegador) =
  contraseña una vez y 15 min libres, el MISMO desbloqueo que `terminal_escribir`; `contrasena` (borra, descarta, publica, cierra)
  = contraseña cada vez, con un aviso concreto. La política puede depender de la entrada (commit con `permitirSecretos`, leer un
  `.env` o ver su diff, poner «autónomo»).
- **Archivos binarios**: lo que un módulo devuelve con `datos: Uint8Array` (un adjunto del chat) se convierte en
  `{ descarga: { id, bytes, trozo } }` y el celular lo baja con `descarga { id, n }` (trozos de 255 KB, múltiplo de 3: el base64 se
  junta tal cual; caduca a los 10 min y solo lo baja quien lo pidió). Para subir a un módulo: `adjunto` con `para: 'modulo'` en el
  `fin` y luego `operar` con `subida: <id>` en la entrada (el PC pone ahí los bytes como `datos`).
- **Respuestas enormes** se recortan (textos de más de 60 000 caracteres, listas de más de 300) antes de fallar por el tope del sobre.
- `enviar` acepta `contextoPrevio` (resumen de `ia.traspasar`) para «Nueva conversación con contexto».
- Prueba real: `pnpm build && pnpm e2e:control-remoto` recorre módulo por módulo (tareas, archivos, git, historial, servicios,
  cliente API, agentes, proveedores, IA, proyectos, remoto, equipos, GitHub, cuenta, MCP externo, Chrome, navegador y chat).
- Sin llamadas ni grabaciones desde el celular: la señalización WebRTC no sale del PC (se avisa de la llamada entrante).

## Ejecuciones

- Lanzadas desde el celular: main llama a `nucleo.ejecutar` con los ajustes del proyecto (modelo, autonomía, esfuerzo) y guarda el turno en la transcripción al terminar.
- Lanzadas desde la interfaz del PC: `busAsistente` copia sus eventos; el celular las ve en «En curso» y puede aprobarlas.
- Avisos push (solo metadatos) cuando el Asistente pide aprobación o termina una tarea pedida desde el celular.

## Confirmaciones de Odesk (los diálogos del PC)

Lo que un asistente pide por el MCP `odesk` y se confirma en un diálogo nativo (cerrar una terminal, un commit con posibles credenciales, un sitio nuevo en Chrome, gastar créditos de EAS…) también se contesta desde el celular, estés en la pantalla que estés (`aprobaciones-globales.tsx`, tarjeta `pregunta-odesk.tsx`).

- `main/preguntas-odesk.ts` (`PreguntasOdesk`): cada pregunta va al diálogo del PC (de una en una) y a la vez queda pendiente para los celulares. La primera respuesta gana: contestar en el celular cierra el diálogo del PC (`showMessageBox` con `signal`), y una pregunta que esperaba turno ya no se muestra.
- Protocolo: método `preguntas` (pendientes), método `contestar {preguntaId, boton, password}` y canal `pregunta` (`{accion:'nueva', pregunta}` / `{accion:'resuelta', id}`), más el aviso push «Odesk pide tu confirmación».
- `botones[0]` siempre niega y no pide nada; cualquier otro botón exige la contraseña del usuario del PC (mismo bloqueo tras 5 fallos).
- Sin ventana en el PC: si hay celulares vinculados se espera su respuesta hasta 10 min; si no, se niega al momento.
- Un celular antiguo no ve estas preguntas (se siguen contestando en el PC); un escritorio antiguo no tiene los métodos y el celular no muestra ninguna.

## Pruebas

- `tests/remoto.test.ts`: cifrado, QR, repeticiones, turnos y el servicio con un relevo y un celular falsos.
- `pnpm build && pnpm e2e:control-remoto`: API real, Electron real, `claude` y `sudo` falsos y dos celulares emulados.
- API: `tests/remoto.test.ts` en `terminal-desk-api`.

## Límites conocidos

- Si la interfaz del PC tiene abierta la misma conversación y la sigue usando, al guardar su lista de turnos puede pisar un turno enviado desde el celular mientras tanto.
- Sin secreto hacia adelante (claves estáticas, igual que el chat).
