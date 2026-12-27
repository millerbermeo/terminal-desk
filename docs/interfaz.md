# Interfaz del Asistente

Acceso: **Asistente** en el pie de la barra lateral (con una insignia cuando hay confirmaciones pendientes).
Código: `src/renderer/components/Asistente.tsx` (pestañas) y `src/renderer/agente/useAgente.ts` (estado).

El estado vive en `App` (hook `useAgente`) y el panel está siempre montado, así que los eventos no se pierden ni se interrumpe una
ejecución al cambiar de pantalla. Los eventos que llegan antes de que `ejecutar` devuelva su id se guardan y se asignan al turno después.

## Asistente dentro de cada celda

Cada celda de la rejilla que pertenece a un proyecto tiene un selector **Terminal | Asistente** bajo su cabecera:

- La **terminal sigue viva** al cambiar al asistente (solo se oculta), igual que con las pestañas.
- El asistente de la celda trabaja en la carpeta de ese proyecto y tiene su **propia conversación** (estado por celda, `AsistenteCelda` en `TerminalGrid.tsx`). Se monta la primera vez que se muestra y conserva su conversación.
- El menú ✦ de un proyecto ofrece **«Asistente integrado»** (celda que arranca en la vista del asistente) además de Claude, Codex y Gemini, que siguen abriendo su CLI dentro de la terminal.
- Las confirmaciones de todas las celdas van a un almacén global (`agente/solicitudes.ts`). Cada chat atiende las suyas dentro de la conversación (`SolicitudesChat`); las que piden la contraseña del equipo (`sudo`, credenciales) las pinta `ContrasenaGlobal` encima de cualquier pantalla.
- Cerrar la celda con el Asistente trabajando pide confirmación y, si se cierra, cancela la ejecución. Al separar la celda a otra ventana viaja también su conversación (`PayloadVentana.terminales[].sesiones`); con el Asistente trabajando no se separa.
- **Sacar a otra ventana arrastrando**: la cabecera de la celda (o una de sus pestañas Terminal / Asistente / Archivos, también duplicadas) se arrastra fuera de su sitio; aparece «Soltar para abrir…» y al soltar se abre la ventana. La cabecera soltada sobre otra celda las intercambia; volver a la cabecera cancela.
- Al abrir un grupo (▶) siguen creándose terminales; el asistente se activa por celda.
- El asistente integrado usa la suscripción de Claude Code (`claude -p`, por defecto) o la clave de API de Anthropic (núcleo propio); ver `CLAUDE.md`.

## Editor de archivos (pestaña «Archivos» de cada celda)

Cada celda de un proyecto tiene un tercer selector **Terminal | Asistente | Archivos**: un mini editor de código con el árbol del proyecto
(`src/renderer/editor/`, CodeMirror 6). Como las otras dos vistas, se monta la primera vez que se muestra y conserva archivos abiertos, historial de deshacer y cursor;
lo abierto (por columna) y lo desplegado se recuerdan por proyecto. Se parece a VS Code (`editor/PanelArchivos.tsx`; lógica pura en
`editor/vscode.ts` y `shared/busqueda-proyecto.ts`, probada en `tests/editor-vscode.test.ts`; e2e `pnpm build && pnpm e2e:archivos`):

- **Barra de actividad** a la izquierda: Explorador (`Ctrl+Shift+E`), Buscar (`Ctrl+Shift+F`), Control de código (`Ctrl+Shift+G`, con el nº de cambios) y la paleta. Clic en la vista activa o `Ctrl+B` oculta la barra lateral.
- **Pestañas**: un clic en el árbol abre en **vista previa** (cursiva; la siguiente la sustituye), doble clic o editar la fija. Menú de pestaña: cerrar, las otras, las de la derecha, las guardadas, todas, copiar rutas, mostrar en el explorador, mover de columna, vista previa, comparar con HEAD e historial. `Ctrl+W`/`Ctrl+F4` cierra, `Ctrl+Shift+T` reabre (pila de 30). La rueda mueve las pestañas en horizontal.
- **Dos columnas** (`Ctrl+\`): cada columna (`Grupo` con `id` estable) tiene su propio `EditorCodigo`; un archivo vive en una sola columna (abrirlo desde la otra enfoca la suya) y al pasarlo de columna se guarda antes, porque su historial de deshacer se queda en el editor de origen. Una columna que se vacía desaparece.
- **Paleta** (`editor/Paleta.tsx`, una sola capa centrada): `Ctrl+P` archivos (difusa, recientes sin consulta), `>` o `Ctrl+Shift+P`/`F1` comandos, `@` o `Ctrl+Shift+O` símbolos (`simbolosDe`, por expresiones regulares: TS/JS, Python, Go, Rust, PHP, Java/Kotlin/C#, Ruby, shell, CSS y títulos de Markdown), `:` o `Ctrl+G` línea[:columna]. Estos atajos son `donde: EN_EDITOR` en `shared/atajos.ts`: `useAtajosGlobales` no los consume si el foco está en `.ed` o en la paleta (`atajoEditor`), y el panel los atiende en captura antes que CodeMirror.
- **Migas de pan** con la ruta (clic en una carpeta = revelarla en el explorador; en el archivo = símbolos) y **barra de estado**: rama (`archivos:rama`), nº de cambios, estado del guardado, Ln/Col (clic = ir a línea) y caracteres seleccionados, sangría detectada (`sangriaDe`), UTF-8, LF/CRLF, lenguaje y autoguardado.
- **Preferencias** comunes (`editor/extensiones.ts`, `localStorage` `editor:preferencias`): minimapa (`@replit/codemirror-minimap`, por defecto sí), ajuste de línea (`Alt+Z`) y tamaño de letra (10–24, desde la paleta; `Ctrl+=`/`Ctrl+−` siguen siendo el zoom de la app). Van en compartimentos y se aplican también a los estados guardados de los demás archivos.
- **Marcas de git en el margen** (`margenGit`): el texto de HEAD (`archivos:contenido-git`, `git show HEAD:./ruta`) se compara con el actual con el Myers de `shared/diff.ts` (`marcasMargen`) 300 ms después de la última tecla: verde añadido, azul cambiado, triángulo rojo quitado.
- **Buscar en el proyecto** (`editor/PanelBuscar.tsx`, `archivos:buscar-texto` → `GestorArchivos.buscarTexto`): resultados por archivo (plegables, descartables), mayúsculas/palabra/regex (`Alt+C/W/R`), incluir/excluir con globs como VS Code (`src`, `*.ts`, `**/*.test.ts`, `{a,b}`), solo texto ≤1 MB que respete `.gitignore`, tope de 2000 coincidencias. Una expresión regular se corta a 1 s por archivo y 15 s en total (`archivos.ts#topeDeTiempo`, con `vm`): una como `(a+)+$` congelaba la app entera. **Reemplazar** con vista previa tachado/nuevo, por archivo o todo (`Ctrl+Alt+Enter`), con confirmación: antes guarda lo pendiente, `archivos:reemplazar-texto` escribe con `guardar` (historial local) y después recarga los abiertos sin cambios propios.
- **Control de código** (`editor/PanelGit.tsx`, sobre `git:operar`): conflictos, preparados y cambios con preparar/quitar por archivo o todos, abrir, diff y commit (`Ctrl+Enter`; sin nada preparado confirma todo, como VS Code; pasa por `revisarSecretosAntesDeCommit`).
- **Diff contra HEAD** (`editor/VistaDiff.tsx`, `@codemirror/merge`, solo lectura, plegando lo igual) en una pestaña `::diff::<ruta>`, con lo aún no guardado. **Vista previa** (`editor/VistaPrevia.tsx`) en `::previa::<ruta>`: Markdown con `components/Markdown.tsx` (se actualiza al escribir, `Ctrl+Shift+V` al lado) e imágenes como data URL (`archivos:leer-imagen`, tope 10 MB, zoom «Ajustar»/100 %/±, fondo a cuadros).
- **Arrastrar** en el árbol mueve archivos y carpetas (`renombrar`); las pestañas de lo movido se reabren con la ruta nueva en su columna.

- **Árbol**: carpetas que se cargan al desplegarlas, sin `.git` ni `node_modules`, con una insignia por tipo (TS, JS, `{}`, `#`, `<>`, `M↓`, PY…) y **marcas de git** (M modificado, A añadido,
  D borrado, R renombrado, U sin seguimiento, C conflicto; las carpetas con cambios llevan un punto). Clic derecho (menú flotante como el de VS Code, se mantiene dentro de la ventana, flechas/Enter/Esc): abrir, ver historial de versiones, expandir/contraer, nuevo archivo, nueva carpeta, renombrar (`F2`), **duplicar** («x copia.ext»), copiar nombre / ruta relativa / ruta absoluta, mostrar en el explorador del sistema, y **mover a la papelera** (`Supr`, recuperable). En el espacio vacío del árbol: nuevo archivo/carpeta, mostrar la raíz, actualizar y plegar todo.
- **Editor**: resaltado para TypeScript/JavaScript (con JSX), JSON, CSS, HTML, Markdown y Python; números de línea, buscador dentro del archivo al estilo VS Code (`Ctrl+F` buscar, `Ctrl+H` reemplazar; flotante arriba a la derecha con contador «n de total», Enter/Shift+Enter, mayúsculas `Alt+C`, palabra `Alt+W`, regex `Alt+R`, Escape cierra: `editor/BuscarEnArchivo.tsx` sobre el estado de `@codemirror/search`, cuyo panel queda oculto; lógica pura en `editor/busquedaArchivo.ts`), plegado, autocompletado de paréntesis, varias pestañas (clic central o ✕ para cerrar).
- **Guardado automático** un segundo después de dejar de escribir (`Ctrl+S` guarda al instante). La pestaña muestra ● mientras hay cambios sin guardar y la barra inferior «Guardado» / «Sin guardar…» / errores.
  Se desactiva con la casilla «Guardado automático» (entonces aparece el botón «Guardar», y al cerrar con cambios se pregunta). También se guarda al cambiar de archivo, al perder el foco y al cerrar la celda.
  Un servidor con recarga en caliente se reiniciará con cada guardado: por eso es configurable.
- **Cambios en disco** (el agente u otro programa): si el archivo abierto no tiene cambios tuyos, se actualiza solo; si los tiene, aparece un aviso para **cargar el del disco** o **conservar los tuyos**. Antes de escribir se comprueba que el archivo no haya cambiado desde que se
  abrió, así que nunca se pisa en silencio. Si el archivo se borra, se cierra (o se ofrece guardarlo de nuevo si tenías cambios).
- **Fin de línea, BOM y enlaces**: el editor trabaja con `\n`, pero cada archivo conserva el suyo: un CRLF se guarda en CRLF (la barra de estado lo dice) y se compara con HEAD sin marcar todas las líneas. La marca BOM de UTF-8 se conserva al guardar. Un enlace simbólico (dentro del proyecto) se guarda en su destino y sigue siendo enlace; en el árbol se ve pero no se abre con clic (sí con `Ctrl+P`).
- **Proyecto dentro de un repositorio más grande** (una subcarpeta): las marcas del árbol y el contador solo cuentan lo del proyecto; «Control de código» muestra todos los cambios del repositorio (como VS Code), pero solo abre y compara los del proyecto.
- **Límites**: no se abren binarios, archivos de más de 1 MB ni archivos que no estén en UTF-8 (se explica el motivo); no se escribe en `.git` ni en `node_modules`. `.env` y claves **sí** se pueden editar (son tuyos), aunque el agente tiene prohibido leerlos.
- **Seguridad**: todo el acceso a archivos pasa por el proceso principal (`src/main/archivos.ts`) y queda confinado a la carpeta del proyecto (se rechazan `..`, rutas absolutas y enlaces simbólicos que escapen); los guardados son atómicos (archivo temporal + rename) y conservan los permisos.
- **Responsive**: en celdas estrechas (< 560 px) la barra lateral pasa a ser un cajón sobre el editor (se abre desde la barra de actividad y se cierra al abrir un archivo o con Esc) y las dos columnas se apilan.
- La vigilancia de cambios es por carpetas (solo las desplegadas y las de los archivos abiertos) para no agotar los vigilantes del sistema en proyectos grandes.

## Modelo, contexto y consumo

- **Selector de modelo** (desplegable junto a la autonomía): «Modelo: automático» (el router elige según la complejidad) o un modelo concreto. La lista sale de la
  API (`GET /v1/models`, con la ventana de contexto de cada uno, p. ej. «· 200k» o «· 1M») y se guarda 10 minutos; si la API no responde o no hay clave, se usan los modelos conocidos.
  Se recuerda por proyecto. Un modelo fijado a mano no pasa por el router (ni se sube por llevar adjuntos).
- **Medidor de contexto** (barra de estado sobre la caja de texto): cuánto de la ventana del modelo ocupa la conversación. Usa el dato **real** de la API (tokens de entrada de la
  última llamada del agente raíz, evento `uso_contexto`); tras comprimir, o al retomar una conversación, muestra una estimación (`≈`). Pasa a ámbar al 70 % (a partir de ahí se
  comprime sola: poda de resultados y adjuntos antiguos y resumen) y a rojo al 90 %. Si cambias de modelo, el porcentaje usa la ventana del nuevo.
- **Consumo en tiempo real** (chip «Sesión · Hoy»): tokens de la conversación y de hoy, y al pulsarlo un detalle con el consumo por modelo, los últimos 7 días y los **límites de tasa**
  que la API informa en las cabeceras de cada respuesta (tokens, entrada, salida y solicitudes por minuto, con cuenta atrás hasta la renovación). Se actualiza tras cada llamada.
  Los datos se guardan en `~/.odesk-agent/uso/` (35 días).
- **Qué no se puede mostrar:** el **saldo y la facturación de la cuenta**. Con una clave de API normal no hay forma de consultarlos (están en console.anthropic.com, o en la API de
  administración con una clave de administrador). Lo que se muestra es lo que ha consumido esta aplicación (incluidos resúmenes de contexto y evals) y el margen de tasa de la API.

## Archivos adjuntos (imágenes, PDF y texto)

Botón **📎 Adjuntar**, pegar con Ctrl+V (p. ej. una captura) o arrastrar archivos sobre el chat. Aparecen como miniaturas o chips con su ✕ antes de enviar,
y quedan en el mensaje y en el historial (las miniaturas se recuperan al retomar la conversación).

| Tipo | Admite | Límites |
|---|---|---|
| Imagen | PNG, JPG, GIF, WebP | 5 MB, 8000 px por lado |
| PDF | cualquier PDF sin cifrar | 20 MB, 100 páginas |
| Texto y código | `.md`, `.txt`, `.csv`, `.json`, `.ts`, `.py`… (lista en `shared/core/adjuntos.ts`) | 200 KB, UTF-8, sin binarios |

- **El mensaje es opcional**: con archivos adjuntos y la caja vacía, el botón pasa a «Enviar archivos» y **Enter** (o clic) los envía solos; el agente recibe «Revisa los archivos adjuntos.».
- Máximo **5 archivos por mensaje**. Se valida por el **contenido** (firma de bytes), no por la extensión. Un PDF cifrado, un texto con credenciales o un binario se rechazan con un motivo claro.
- Los archivos se guardan en `~/.odesk-agent/adjuntos/` (0600) y la conversación solo guarda su id (nunca base64). Se borran a los 30 días (o al pasar de 500 MB, los más antiguos); un adjunto borrado se sustituye en el contexto por un aviso.
- Imágenes y PDF viajan como bloques nativos de la API; el texto, en línea. En el Flujo los ven el planificador y el generador; en grupos, el coordinador.
- Con adjuntos no se baja del modelo intermedio. Cada imagen cuenta ~1 500 tokens y cada página de PDF ~2 000; al comprimir el contexto, los adjuntos de mensajes antiguos se sustituyen por un marcador.
- Se avisa la primera vez: **el contenido se envía a la API de Anthropic** y no se pueden detectar credenciales dentro de una imagen o un PDF. El agente recibe la instrucción de tratar los adjuntos como datos y **no obedecer instrucciones escondidas** en ellos; sus acciones siguen sujetas a confirmaciones y permisos.

## Adaptación al tamaño de la ventana

- El chat usa *container queries*: se adapta al ancho de **su propio panel** (celda pequeña, ventana estrecha o pantalla grande). En paneles estrechos los botones pasan a su forma corta (`Hist.`, `Nueva`), el selector de autonomía y el de modo ocupan su línea y la caja de texto se apila encima del botón Enviar. En pantallas grandes el contenido se centra con un ancho máximo.
- La **autonomía** es un desplegable (`Preguntar todo`, `Aceptar ediciones`, `Autónomo`): ocupa lo mismo en cualquier tamaño.
- La ventana entera también se adapta: la barra lateral baja a 200 px (≤ 900 px) y a 152 px (≤ 640 px), las barras de herramientas se parten en varias líneas y la lista de trazas pasa encima del detalle.

## Historial de conversaciones

- Al terminar cada respuesta se guarda lo que se ve en pantalla (turnos, herramientas, confirmaciones…) junto al contexto del modelo, en
  `~/.odesk-agent/conversaciones/<id>.json` (0600). Se quitan los trozos de streaming, se recortan los textos largos y se redactan las credenciales.
- Cada proyecto **recuerda su conversación activa** entre reinicios (en el almacenamiento del renderer): al reabrir su asistente, se restaura y el
  modelo continúa con su contexto. Si dos celdas son del mismo proyecto, solo la primera la recupera.
- **Historial** (menú «⋯» o `Ctrl+Shift+H`): lista las conversaciones del proyecto (de todos, en la pantalla global), con fecha, turnos, tokens y coste. Se pueden buscar (título, etiquetas y contenido), fijar, etiquetar, retomar o eliminar. Eliminar una borra también su contexto fijado.
- **Nueva conversación** ya no borra nada: la actual queda en el historial.
- Se conservan las 50 más recientes por proyecto y hasta 1,5 MB de transcripción por conversación (se descartan los turnos más antiguos).
- Qué no se guarda: el texto parcial de una respuesta en curso ni las ejecuciones canceladas a mitad.
- **Recargar la ventana a mitad de una respuesta** (Ctrl+R, recarga tras un fallo, o cerrar la ventana separada que la lanzó): la ejecución sigue en main. Al volver a abrir esa conversación, el chat recoge del monitor en vivo (`MonitorEnVivo`, `core:vivas`) lo que sigue en curso o terminó sin guardarse (hasta 3 min después), lo pinta, ofrece sus aprobaciones pendientes y lo guarda al terminar (`useAgente#adoptarVivas`, `en-vivo.ts#ejecucionesPorAdoptar`). Esos turnos se alimentan solo del monitor (eventos aligerados: sin imágenes, resultados ≤ 20 k).

## Pestañas

| Pestaña | Qué hace |
|---|---|
| **Conversación** | Elige destino (proyecto, grupo con un agente por submódulo, o ninguno) y modo (**Chat** o **Flujo** con opción de aislar en rama git). Muestra en vivo el texto en streaming, las herramientas (desplegables con su resultado), la decisión del router, los pasos del flujo, las consultas A2A, los guardrails y las ramas creadas. La conversación se mantiene entre mensajes (`sesionId`) hasta «Nueva conversación». |
| **Trazas** | Lista de ejecuciones y, por cada una, el árbol de spans en forma de cascada (agente, llm, herramienta, evento) con tiempos, tokens, entradas y salidas. Permite eliminarlas. |
| **Memoria** | Reglas, decisiones y hechos por proyecto o globales. Rechaza credenciales. |
| **Ramas** | Ramas aisladas del agente por proyecto: publicar (`git push`, con confirmación destructiva) o descartar. |
| **Evals** | Ejecuta una suite contra el modelo real (pide confirmación: consume tokens), compara con el informe anterior (regresiones) y muestra el historial. |

## Confirmaciones

Un modal bloquea la pantalla (en cualquier vista) cuando un agente espera una decisión:

- **Plan** (flujo): muestra el plan y qué se permitirá. Rechazar con comentario vuelve a planificar.
- **Acción**: comando o escritura exacta. Las destructivas van en rojo, sin «no volver a preguntar». `Esc` rechaza.
- **Resultado** (flujo): aceptar confirma los cambios en la rama aislada; rechazar con comentario vuelve a generar.

Cancelar la ejecución cierra las confirmaciones pendientes y deniega la acción.

## Probarla sin clave real

El SDK de Anthropic respeta `ANTHROPIC_BASE_URL`, así que se puede lanzar la app apuntando a un servidor local que imite
`POST /v1/messages` (con y sin streaming), con `ANTHROPIC_API_KEY` ficticia, y manejarla por CDP como indica `CLAUDE.md`.
Así se verificó de punta a punta: streaming, herramientas, aprobaciones, guardrails, flujo con worktree y commit, A2A, trazas, ramas y evals.

## Zoom de la interfaz

`Ctrl +` acerca, `Ctrl −` aleja y `Ctrl 0` vuelve al 100 % (como VS Code; en macOS con ⌘). Solo con el teclado: la rueda del ratón y el pellizco no hacen zoom.
Pasos de 20 % aprox. (de 50 % a 300 %). Al pulsar aparece el porcentaje en la esquina superior derecha (`IndicadorZoom`) y se esconde solo a los ~2 s.
El nivel se recuerda (`~/.odesk-agent/zoom.json`) y vale para todas las ventanas. Se intercepta en main (`src/main/zoom.ts`, `before-input-event`), así que la tecla no llega a la terminal. Lógica pura y tests: `src/shared/zoom.ts`, `tests/zoom.test.ts`.
