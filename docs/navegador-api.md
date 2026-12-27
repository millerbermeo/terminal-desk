# Navegador integrado y cliente API

Dos pantallas de la barra lateral para probar lo que se desarrolla sin salir de la aplicación.

## Navegador

- **Abrir en ventana**: escribe una dirección (`localhost:3000`, `5173`, `ejemplo.com`) y se abre en el navegador integrado: como pestaña nueva de la última ventana del usuario o, si no hay ninguna, en una ventana nueva (hasta 16 ventanas y 24 pestañas por ventana).
- **En el navegador del sistema**: la misma dirección en tu navegador de siempre.
- **Servidores locales**: se detectan los que están escuchando en los puertos habituales (3000, 4200, 5173, 8000, 8080…), con el título de su página, y se abren con un clic. Se actualiza solo. Marcadores (los mismos que los de la barra de marcadores de las ventanas) y recientes.

### Ventana del navegador

- **Pestañas**: nueva (Ctrl+T, botón «+», doble clic en la tira), cerrar (Ctrl+W, ×, clic central), reabrir la última cerrada (Ctrl+Mayús+T), cambiar (Ctrl+Tab, Ctrl+Re Pág/Av Pág, Ctrl+1…9), arrastrar para ordenar, icono del sitio, indicador de carga y de audio (clic = silenciar). `target=_blank`, `window.open` y «Abrir enlace en una pestaña nueva» abren pestañas (Ctrl+clic en segundo plano).
- **Barra de direcciones**: escribe una dirección o lo que quieras buscar (Google, DuckDuckGo o Bing; se elige en el menú). Sugerencias de marcadores e historial mientras escribes (↑/↓, Intro; Alt+Intro = pestaña nueva). Indica https (candado), servidor local o «No seguro». Estrella = marcador (Ctrl+D).
- **Pestaña nueva**: servidores locales en marcha, marcadores y lo visitado hace poco.
- **Historial** (Ctrl+H): agrupado por día, con búsqueda, quitar entradas o borrarlo todo. **Marcadores**: barra bajo la dirección (Ctrl+Mayús+B), panel para renombrar, ordenar y quitar. Ambos en el `localStorage` de la interfaz (este equipo; se limpia al cambiar de cuenta). Las ventanas que maneja la IA no se apuntan en el historial ni muestran la barra de marcadores.
- **Buscar en la página** (Ctrl+F, Intro/Mayús+Intro, F3, Esc), **zoom** por pestaña (Ctrl +/−/0, Ctrl+rueda; el % se ve en la barra), **imprimir** (Ctrl+P), recargar sin caché (Ctrl+Mayús+R, Mayús+F5).
- **Descargas** (Ctrl+J): van directas a la carpeta de descargas del sistema con un nombre libre («a (1).zip»), sin diálogo; progreso en el botón de la barra; pausar, reanudar, cancelar, abrir y mostrar en la carpeta.
- **Menú contextual** de la página: abrir/copiar enlaces, imágenes (abrir, copiar, guardar), cortar/copiar/pegar, atrás/adelante/recargar, imprimir, Inspeccionar.
- **Herramientas de desarrollo** (F12) acopladas a la derecha; siguen a la pestaña activa.
- **Borrar datos de navegación** (menú o historial): cookies, sesiones, almacenamiento y caché de la sesión `persist:navegador` (no toca el historial ni los marcadores).
- Los atajos funcionan con el foco en la página (los atiende main en `before-input-event` y manda a la cabecera los que necesitan su interfaz por `navegador:orden`) y con el foco en la cabecera.
- **Seguridad**: la página va en una vista web aislada (`sandbox`, sin `nodeIntegration`, sin preload: no ve `window.api`, `require` ni `process`) con su propia sesión (`persist:navegador`). Solo `http` y `https` (se rechazan `file:`, `javascript:`, `data:`…), también en redirecciones y navegación. Se deniegan todos los permisos (cámara, ubicación, notificaciones…) salvo copiar y pantalla completa. Los certificados autofirmados solo se aceptan en `localhost` y red local. Solo la barra de cada ventana puede mandarle órdenes.

## La IA prueba en el navegador

Dos formas, las dos con ventana visible (se ve en directo lo que hace la IA) y varias ventanas a la vez:

- **Navegador integrado de Odesk** (`navegador_*` del servidor MCP `odesk`; recomendado para probar los proyectos). La IA abre ventanas propias (`navegador_abrir`, sin quitar el foco y en cascada) o maneja las que abrió el usuario (`navegador_ventanas`). Lee la página con `navegador_instantanea` (árbol de accesibilidad con refs `e1`, `e2`… que sirven para `navegador_clic`, `navegador_escribir`, `navegador_seleccionar`, `navegador_pasar_raton`, `navegador_desplazar`) y además tiene `navegador_tecla`, `navegador_esperar`, `navegador_captura` (imagen: visible, completa o de un elemento), `navegador_consola`, `navegador_red` (fallos 4xx/5xx), `navegador_evaluar` (JS en la página; riesgo `ejecucion`), `navegador_tamano` (responsive) y `navegador_ir`/`navegador_cerrar`. Cada acción marca en la página dónde actúa (círculo rojo con «🤖 …») y la barra de direcciones muestra la última acción. Tras actuar se informa si navegó y de los errores nuevos de consola o red.
- **Playwright MCP** (de serie en `mcp.json`, `@playwright/mcp --isolated`): Chrome/Chromium propio con ventana; `--isolated` da a cada sesión un perfil temporal, así varias conversaciones lo usan a la vez. Para volver a ocultarlo: `"playwright": { "comando": "npx", "args": ["-y", "@playwright/mcp@latest", "--headless", "--isolated"] }` en `~/.odesk-agent/mcp.json`.
- **La página se adapta a la ventana** (`core/mcp/navegador-ajuste.ts`): `browser_resize` no cambia la ventana, emula un tamaño fijo que Playwright no suelta, y la página quedaba cortada o con un hueco en blanco. Un módulo `browser.initPage` (`navegador/<conversación>/ajuste.cjs`) lo respeta mientras la IA trabaja y lo suelta al acabar el turno (archivo `fin-turno`, `avisarFinTurno`) o al cambiar la persona el tamaño de la ventana. Usa piezas internas de Playwright: si una versión nueva las cambia no hace nada. Prueba real: `ODESK_PW_REAL=1 pnpm exec vitest run tests/navegador-ajuste-real.test.ts`.
- **Sesiones guardadas del Playwright de la IA** (`core/mcp/sesiones-navegador.ts` → `SesionesNavegador`, `Nucleo.sesionesNavegador`): cada conversación sigue con su Chromium aislado (concurrencia), pero arranca con las cookies guardadas en `~/.odesk-agent/navegador-ia/estado.json` (0600, personal de la cuenta; `contextOptions.storageState` en su `playwright.json`). Odesk las lee de vuelta por CDP (`Target.getBrowserContexts` + `Storage.getCookies` de cada contexto: Playwright no usa el contexto por defecto) del puerto de depuración de la conversación al acabar cada turno y cada 2 min mientras el navegador siga abierto; por eso el puerto CDP se abre siempre, aunque Chrome DevTools MCP esté apagado. Mezcla (`mezclarCookies`): lo del navegador manda; una cookie que ese navegador tenía en su lectura anterior y ya no tiene se borra (cerró sesión); sin lectura anterior no se borra nada (otra conversación pudo iniciar sesión después); se quitan las caducadas; tope 3000. Menú «⋯» del chat → «Sesiones del navegador»: ver los sitios, borrar (los navegadores ya abiertos dejan de guardar hasta cerrarse) o dejar de guardar (`core:navegador-sesiones`, módulo remoto `navegadorSesiones`). Nunca toca el Chrome del usuario. Prueba real opt-in: `ODESK_PW_REAL=1 pnpm exec vitest run tests/sesiones-navegador-real.test.ts`.

### Cómo está hecho (navegador integrado)

- `src/shared/navegador-herramientas.ts`: definiciones (nombre, esquema, riesgo). Van dentro de `HERRAMIENTAS_ODESK`, así que llegan por el mismo socket/MCP que tareas y git y se permiten según la autonomía (lectura siempre; acciones desde «Aceptar ediciones»; `navegador_evaluar` solo «Autónomo»).
- `src/main/navegador-ia.ts` (`NavegadorIA`, conectado con `nucleo.conectarNavegador` en `index.ts`): usa `webContents.debugger` (protocolo de DevTools **sin abrir puerto**) para ratón, teclado, capturas y `Runtime.evaluate`, con `Emulation.setFocusEmulationEnabled` para que varias ventanas respondan a la vez sin foco real. Los `alert/confirm/prompt` se aceptan solos y quedan en la consola. Una acción a la vez por ventana.
- `src/main/navegador-pagina.ts`: script que corre en un **mundo aislado** de la página (no lo ve su JavaScript ni lo bloquea su CSP): instantánea, refs (`WeakRef`, estables mientras el elemento exista), punto de clic (falla si otro elemento lo tapa) y la marca visual.
- `GestorNavegador` guarda por **pestaña** los últimos 300 mensajes de consola y peticiones (`webRequest` de la sesión `persist:navegador`). Solo se tocan las vistas web del navegador, nunca las ventanas de la aplicación.
- **Pestañas sin romper a la IA**: cada pestaña es una `WebContentsView`; `Entrada.vista/consola/red/error` son *getters* de la pestaña activa (clase `Ventana`), así `NavegadorIA` y `videos/origenes/web.ts` siguen viendo una página por ventana (la IA actúa sobre la pestaña activa). Solo la vista activa está montada en la ventana.
- **Lo que tapa la página** (sugerencias, menú, historial, descargas, marcadores): la vista nativa siempre queda encima del HTML, así que la cabecera pide primero una captura (`captura` → JPEG), la pinta de fondo y después oculta la página (`panel`). Sin parpadeo.
- **Alto de la cabecera**: lo mide la interfaz (`ResizeObserver` → acción `alto`, × zoom de la interfaz) porque cambia con la barra de buscar y la de marcadores; si la IA pidió un tamaño de página (`navegador_abrir` con tamaño, `navegador_tamano`), la ventana se reajusta para respetarlo. La cabecera sigue el zoom de la interfaz pero sus Ctrl ± son de la página (`instalarZoom(wc, { teclas: false })`).
- Lógica pura y probada en `shared/navegador.ts` (`direccionOBusqueda`, `sugerencias`, `anotarVisita`, `siguienteZoom`, `nombreDescarga`, `indiceTrasCerrar`, `moverEnLista`; `tests/navegador-pestanas.test.ts`).
- La captura solo llega como imagen por MCP (suscripción y terminales ✦); en modo API la IA recibe solo el texto.
- Límites: sin subir archivos (`<input type=file>`), sin iframes en la instantánea, y si las herramientas de desarrollo de esa página están abiertas el depurador puede no engancharse (se avisa).

## Cliente API

- **Peticiones**: método, URL, parámetros, cabeceras (con sugerencias), cuerpo (JSON con validación y «Formatear», texto o formulario) y autenticación (Bearer, Basic, clave de API). Opciones: seguir redirecciones, ignorar errores de certificado (https autofirmado en local) y tiempo máximo. Enviar con Enter o Ctrl+Enter; se puede cancelar. Varias peticiones en pestañas.
- **Respuesta**: estado coloreado, tiempo, tamaño y redirecciones; cuerpo como **árbol JSON** (se pliega, copia valor o ruta `$.datos[0].id`, pagina listas largas), formateado o crudo; imágenes en pantalla; cabeceras y detalles. Copiar el cuerpo o guardarlo en un archivo.
- **Entornos**: variables por entorno (`{{baseUrl}}`, `{{token}}`) usables en la URL, cabeceras, cuerpo y autenticación; se cambia de entorno desde la barra lateral. Avisa de las variables sin definir.
- **Colecciones e historial**: guardar peticiones en colecciones (crear, renombrar, eliminar) y reabrir las últimas 100. El historial guarda la petición con sus `{{variables}}`, nunca con los secretos ya sustituidos.
- **cURL**: copiar la petición como comando cURL e importar uno pegado (como el «Copiar como cURL» de las herramientas del navegador). Entiende opciones cortas juntas como las escribe la documentación (`-sSL`, `-XPOST`, `-H'…'`).
- **URL sin esquema** (`localhost:3000/api`): se envía como `http://`, como Postman (antes daba «Solo se admiten direcciones http y https»).

### Cómo está hecho

- `src/shared/api.ts` y `src/shared/navegador.ts`: tipos, un canal tipado por módulo y la lógica pura (variables, URL final, cURL, `normalizarUrl`).
- Las peticiones se ejecutan en el proceso principal (`src/main/api/cliente.ts`, con `http`/`https` de Node): sin CORS y con acceso a localhost. Redirecciones propias (303 pasa a GET; `Authorization` y `Cookie` no viajan a otro origen: otro servidor, puerto o esquema, `cabecerasAlRedirigir`; antes un salto de https a http en el mismo dominio las mandaba en claro), descompresión gzip/deflate/brotli, límite de 20 MB (se avisa si se corta), tiempo total y cancelación, y errores de red explicados (conexión rechazada, DNS, certificado…).
- `src/main/api/servicio.ts`: colecciones, entornos e historial en `~/.odesk-agent/api/datos.json` (0600). **Los tokens de los entornos se guardan sin cifrar** en tu equipo.
- `src/main/navegador.ts`: ventana con la barra de direcciones de la aplicación (`?navegador=<id>`) y una `WebContentsView` aislada; `src/main/puertos.ts` detecta los servidores locales (IPv4 e IPv6).
- Las dos operaciones llegan por un solo canal IPC cada una (`api:operar`, y `navegador:*`), con la entrada validada en main.

## Fuera de alcance (a propósito)

Multipart/subida de archivos, cookies compartidas entre peticiones, WebSocket/GraphQL con editor propio, scripts y tests por petición, importar colecciones de Postman y proxy.
