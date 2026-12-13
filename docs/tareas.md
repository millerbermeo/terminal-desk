# Tareas de proyectos

Pantalla **Tareas** (barra lateral): gestión de tareas por grupos y proyectos que el usuario y la IA comparten, con las mismas reglas.

## Qué hay

- **Tarea**: título, descripción, estado, prioridad, vencimiento, etiquetas, criterios de aceptación, subtareas, dependencias («espera a #N»), referencias (enlaces, archivos del proyecto, notas), comentarios, información técnica e historial. Se nombra por su número (`#12`).
- **Ámbitos**: todas, sin proyecto, un grupo o un proyecto. Una tarea puede nacer suelta y vincularse después sin perder nada; si se elimina su proyecto o grupo, queda suelta.
- **Vistas**: Tablero (arrastrar entre columnas), Lista (búsqueda y filtros), Resumen (progreso, bloqueadas, vencidas, sin criterios, siguiente recomendada) y Actividad (quién hizo qué, usuario o ✦ IA). El detalle de cada tarea se abre en un panel lateral.
- **Estados**: ocho por defecto (Pendiente, Planificada, Lista para implementar, En progreso, En revisión, Bloqueada, Completada, Cancelada), editables en **Estados**. Cada estado tiene una *categoría* (sin empezar, en curso, bloqueada, terminada, descartada) y las reglas dependen de la categoría, no del nombre.

## Reglas (`src/shared/tareas.ts`, iguales para usuario e IA)

- **Terminar** exige todos los criterios y subtareas cumplidos y las dependencias terminadas (las descartadas no bloquean).
- **Bloquear, descartar y reabrir** exigen un motivo; queda en el historial junto con quién lo hizo y cuándo.
- Las dependencias no admiten ciclos. Una tarea nueva no puede nacer terminada, bloqueada ni descartada.
- Quitar un estado con tareas obliga a indicar a qué estado pasan.

## Arquitectura

- `src/main/core/tareas/servicio.ts`: único punto de escritura (`tareas/tareas.json`, escritura atómica y serializada). Todo cambio se registra en la actividad y avisa a las ventanas (`tareas:cambio`), así la pantalla se refresca aunque lo haya hecho la IA. Si una operación no cambia nada (la hidratación de cada proyecto al arrancar y cada 30 s, casi siempre), `AlmacenJson.actualizar` no reescribe el archivo: antes se reescribía entero (1,7 MB) 34 veces al arrancar y, con dos Odesk abiertos (instalado + `pnpm dev`), esa copia sin cambios podía pisar lo que acababa de guardar el otro.
- **Fechas**: `vence` se guarda como las 23:59:59 locales del día elegido e `inicio` como las 00:00 locales. Todo lo que las muestra como día (tarjetas, lista, menú, resumen, contexto del Asistente y salida de las herramientas de la IA: `inicio`/`vence` en `herramientas.ts#DIAS`) usa `fechaCorta`, que formatea la fecha **local**. Antes usaba `toISOString` (UTC) y al oeste de Greenwich un vencimiento del 20 salía como el 21. Las marcas de tiempo (`creada`, `actualizada`, `completada`) siguen en ISO.
- **Interfaz**: un solo canal IPC tipado, `tareas:operar` (`OperacionesTareas` en `src/shared/tareas.ts`), con autor «usuario».
- **IA** (autor «ia», las mismas validaciones): herramientas definidas una vez en `src/shared/tareas-herramientas.ts` y expuestas de tres maneras:
  - *Modo API*: registro de herramientas del núcleo (`herramientas.ts`); las lecturas no piden confirmación y las escrituras siguen la autonomía.
  - *Suscripción*: `claude -p --mcp-config` con el servidor MCP de tareas; sus herramientas se permiten según la autonomía (consultar siempre; cambiar desde «Aceptar ediciones»).
  - *Terminales ✦ con Claude Code*: el plugin generado lleva un `.mcp.json` con el mismo servidor.
- **Servidor MCP** (`src/main/mcp-tareas.ts`, compilado a `out/main/mcp-tareas.js`): proceso aparte, sin datos propios y sin dependencias; lo lanza el CLI con el propio Electron (`ELECTRON_RUN_AS_NODE=1`). Cada llamada la envía por un **socket local** (`~/.odesk-agent/tareas.sock`, 0600; ruta corta en `/tmp` si la carpeta es muy larga; tubería con nombre en Windows) al proceso principal, que es el único que escribe. Un token en `tareas.token` (0600) identifica al servidor. El cliente lee el socket con `setEncoding('utf8')`: un acento partido entre dos trozos salía como «�». El `--mcp-config` (`mcp/tareas-<hash>.json`) lleva la marca de «Autónomo» y el `env` de los servidores de `mcp.json`, así que va en 0600 dentro de `mcp/` 0700; los que dejaron versiones anteriores (0664 en 0775) se corrigen al volver a usarlos. **Abierta o cerrada se decide por el latido, no por el socket**: cada instancia renueva `latidos/<pid>-<id>.json` cada 5 s (`LATIDO_MS`) y lo borra al cerrarse. Si el cliente no conecta: sin latido vivo → «Odesk Code no está abierto» al momento; con latido → reintenta hasta 12 s (`REINTENTO_MS`; el gancho del historial no reintenta) y, si aun así no conecta, dice que Odesk **sí** está abierto y que lo reinicien si persiste; proceso vivo sin latido reciente (>30 s) → «no da señales». Solo se reintenta lo que no llegó a enviarse. **El socket se repara solo** (`servidor.ts`): un vigilante (cada 5 s) vuelve a escuchar si el archivo desapareció o es un resto sin nadie detrás, y respeta a otra instancia viva que atienda en la ruta. Al cerrar, Node borra el archivo de la ruta aunque ya sea de otra instancia (así, con dos Odesk abiertos, el que se cerraba dejaba al otro sin socket durante horas): `soltar` hace antes un enlace duro y lo devuelve a su sitio, en síncrono porque `before-quit` no espera. Además la app es de **instancia única** (`requestSingleInstanceLock` en `index.ts`: abrirla otra vez enfoca la ventana; `pnpm dev` queda fuera). Pruebas: `tests/tareas-socket.test.ts`.
- **La IA no puede borrar tareas**: puede descartarlas con un motivo. Eliminar es solo de la interfaz.
- **Contexto**: al lanzar el Asistente en un proyecto se añade al prompt un resumen acotado de sus tareas abiertas y las reglas de trabajo (consultar antes de implementar, marcar en curso, completar solo con criterios cumplidos, documentar decisiones).
- **Comandos**: `/plan <funcionalidad>` (descompone en tareas con criterios y dependencias, sin implementar) y `/tareas` (revisión: bloqueos, mal definidas, siguiente paso).

## Vista de Tareas (diseño interactivo)

Componentes en `src/renderer/components/tareas/` (orquesta `components/Tareas.tsx`; el panel de detalle es `components/TareaDetalle.tsx`); la lógica pura está en `src/shared/tareas-vista.ts` (con tests en `tests/tareas-vista.test.ts`).

- **Vistas**: Tablero, Lista, Calendario, Cronograma, Mis tareas, Resumen y Actividad. La pestaña, filtros, agrupación, densidad y columnas se recuerdan por equipo (`localStorage`, `renderer/tareas/vista.ts`).
- **Tablero**: crear en cada columna, columnas plegables, límite de trabajo por columna (aviso en rojo), carriles con «Agrupar por» (arrastrar entre carriles cambia prioridad, responsable, hito o proyecto), indicador de posición al arrastrar y auto-scroll. Tarjetas con progreso, responsable, estimación y chips clicables (prioridad, fecha).
- **Lista**: celdas editables en línea, orden por columna, grupos plegables, columnas a elegir, selección múltiple (casillas, Ctrl/Mayús+clic, Espacio) y barra de acciones masivas.
- **Calendario**: por vencimiento; arrastrar reprograma. **Cronograma**: barras de inicio a vencimiento (mover y redimensionar arrastrando) con flechas de dependencia.
- **Menú contextual** (clic derecho o «⋯»), **atajos** (`?` los muestra) y avisos con **Deshacer** (Ctrl+Z) para cambios de estado, prioridad, fecha, responsable… (`Tareas.tsx#inversoDe`).
- **Detalle**: panel lateral con propiedades editables, subtareas con reordenar/editar/convertir en tarea, comentarios, actividad y «Guardado ✓».
- **Modelo**: `Tarea.responsable` (`usuario`/`ia`), `estimacion` (puntos) y `hito` son opcionales (las tareas antiguas siguen valiendo); la IA los lee y fija con las herramientas de tareas. Las subtareas y criterios se reordenan con `item` → `mover`.

## Fuera de alcance (a propósito)

Varios usuarios (el responsable es solo «yo» o «la IA»), permisos por usuario, plantillas de proyecto y tareas recurrentes.
