# Control del consumo de tokens (Asistente por suscripción y terminales ✦)

## Qué pasaba
El CLI `claude` reenvía **todo el contexto en cada llamada** (a precio de caché, pero se acumula). Una conversación larga de pruebas en el
teléfono llegó a 350 k tokens por llamada, 378 llamadas y 87 M de tokens en 48 min, porque:

1. Los modelos de 1 M de ventana solo compactan solos al 95 % de 1 M (casi nunca).
2. Cada captura de pantalla leída con `Read` (147 en esa sesión, 79 MB en base64) se queda en el contexto y se reenvía siempre.
3. La app reanudaba la misma sesión del CLI sin límite.
4. El medidor sumaba mal: `modelUsage` del CLI **es acumulado de la sesión reanudada**, así que cada turno volvía a contar todo lo anterior
   (`uso.json` marcó 101 M y 29 USD cuando lo real era ~15 M). Las trazas de suscripción quedaban siempre en `error` y con 0 tokens
   (sin spans de agente/llm la traza no sabía cómo terminó ni cuánto gastó).

## Qué hace ahora
| Técnica | Dónde | Efecto |
|---|---|---|
| Autocompactación temprana del CLI (`CLAUDE_CODE_AUTO_COMPACT_WINDOW=200000`, `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE=70`) | `AJUSTES_CONSUMO` en `suscripcion.ts` (Asistente y terminales ✦ en Linux/macOS) | El CLI compacta solo a ~126 k (70 % de ~180 k: la ventana menos la reserva de salida). No bajarlo: con el 50 % (~90 k) el CLI se saturaba (ver «Autocompact is thrashing»). Verificado: dispara en `-p`. |
| Resumen de compactación acotado (gancho `PreCompact` de `odesk-guardia`) | `guardia.ts#INSTRUCCIONES_COMPACTAR` | Pide un resumen de 12.000 caracteres como máximo, reescrito y no acumulado. |
| Continuar sola si el contexto se satura | `Nucleo.ejecutarPorSuscripcion`, `esErrorDeSaturacion` | Retoma la misma sesión pidiendo leer menos por paso (hasta `ODESK_MAX_REANUDAR_SATURACION` veces). No rota: el resumen de la app aún no incluye el turno en curso. |
| CLAUDE.md grandes por partes (cualquier proyecto) | `core/claude-md.ts#planClaudeMd` → `--settings {"claudeMdExcludes":[…]}` + guía en `--append-system-prompt` | Los CLAUDE.md del proyecto y de sus carpetas padre de más de `ODESK_CLAUDE_MD_MAX` caracteres (12000) no se cargan enteros; va su comienzo (~3 KB) + índice de secciones con líneas y el modelo lee con `Read` lo que necesita. Ej.: 56 KB (~16 k tokens por paso) → ~1 k. Probado con el CLI real: `claudeMdExcludes` por `--settings` funciona con `--setting-sources project,local`. También en preguntas laterales y en las terminales ✦ con proyecto (`agentes.ts#argsClaudeMd`: `--settings <archivo>` + `--append-system-prompt-file`, archivos en `sesiones/claude-md-<hash>/`). |
| Agrupar herramientas | `avisos.ts#GUIA_TRABAJO` | Cada herramienta es una llamada que reenvía todo el contexto: se pide juntar comandos en un `Bash` y paralelizar lecturas. |
| Contador honesto | `Uso.tokensCache`, pie del turno en `ChatAgente.tsx` | «N tokens (X nuevos · Y de caché)»: casi todo es caché leída (~10 % del precio). |
| Salidas acotadas (`BASH_MAX_OUTPUT_LENGTH=20000`, `MAX_MCP_OUTPUT_TOKENS=12000`) | idem | Un comando/MCP gigante no inunda el contexto. |
| Rotación de sesión con resumen | `consumo.ts#decidirRotacion`, `rotacion.ts`, `Nucleo.ejecutarPorSuscripcion` | Respaldo si el CLI no compacta: contexto ≥ 160 k, ≥ 10 imágenes o > 55 min inactiva con ≥ 90 k (la caché de 1 h caducó y reanudar cuesta el contexto entero) → resumen con Haiku (~0,001 USD) a partir de la transcripción guardada y sesión nueva. El usuario ve una nota; su mensaje no cambia. Si el resumen falla se usa la cola del digest; sin transcripción no se rota. El digest (`digestDeConversacion`) salta lo descartado (Regenerar/Editar: se volvió a pedir después) y marca los turnos cuyos cambios se deshicieron con «Deshacer todo». |
| Guardia de imágenes (plugin `odesk-guardia`) | `main/guardia.ts` | Gancho `PreToolUse` sobre `Read`: reduce capturas grandes a 1280 px (ImageMagick, ffmpeg, sips o Python+Pillow) y limita a 25 por sesión explicando cómo seguir con texto. |
| Medición exacta | `consumo.ts#diferenciaUso`, `sesiones-cli-meta.json` | Se anota solo la diferencia con el acumulado anterior del CLI. |
| Trazas y conversaciones con tokens | `Trazador.anotarUso`, `MemoriaCortoPlazo.anotarUso`, `finalizar(id, estado)` | Ya no quedan en `error` con 0. |
| Tope por ejecución | `--max-budget-usd` (5 USD; Haiku lateral y resúmenes 1) | Corta bucles descontrolados. |
| Consultas de una vuelta en carpeta neutra | `suscripcion.ts#consultarCli` (`carpetaNeutra`) | Títulos, resúmenes de rotación, «Nueva con contexto» y el clasificador de «Preguntar ahora» solo reciben texto: corren en `<temporal>/odesk-consultas-<uid>` (vacía, 0700; fuera de HOME salvo en Windows, donde se excluye `~/.claude/CLAUDE.md`), no en la carpeta del proyecto, que cargaba su CLAUDE.md, ajustes y ganchos. Medido con el CLI real y los mismos argumentos: 58.874 → 5.119 tokens de entrada por consulta (0,011 → 0,0005 USD). |
| Prefijo de caché estable | `--exclude-dynamic-system-prompt-sections` | Mejor reutilización de la caché. |
| Avisos | eventos `aviso_consumo` (contexto ≥ 140 k o ejecución ≥ 1,5 USD) y `contexto_compactado` | Se ve en el chat. |

## Ajustes por entorno
`ODESK_CLAUDE_MD_MAX` (12000 caracteres, 0 = cargar siempre entero), `ODESK_MAX_REANUDAR_SATURACION` (2, 0 = no continuar sola), `ODESK_ROTAR_CONTEXTO` (160000), `ODESK_ROTAR_IMAGENES` (10), `ODESK_ROTAR_INACTIVIDAD_MIN` (55), `ODESK_ROTAR_INACTIVO_CONTEXTO` (90000)
— un 0 desactiva ese criterio —, `ODESK_PRESUPUESTO_TURNO_USD` (5, 0 = sin tope), `ODESK_MAX_IMAGENES` (25), `ODESK_IMAGEN_LADO` (1280),
`ODESK_SIN_GUARDIA=1` (apaga el plugin), `ODESK_MODELO_AGENTES` (`sonnet`: modelo de los agentes de la biblioteca sin modelo propio; `inherit` para que hereden el de la sesión), `ODESK_PLUGINS_CLI_APAGADOS` (`cc-plugin-plugin-authoring,cc-plugin-easel`; `ninguno` = no apagar plugins de serie del CLI). El chat general trabaja en `~/.odesk-agent/general/` y no en HOME (8.264 → 5.136 tokens por llamada, medido). Las variables del CLI de `AJUSTES_CONSUMO` solo se fijan si el usuario no las definió.

## «Autocompact is thrashing»
El CLI corta el turno si el contexto se vuelve a llenar en 3 llamadas o menos tras compactar, 3 veces seguidas. Medido en dos
conversaciones reales (35 compactaciones):

- **El resumen crecía en cada compactación**: 21 k → 103 k caracteres en 21 compactaciones (80 min solo resumiendo), porque copiaba el anterior.
- **El umbral era bajo**: con el 50 % (~90 k), el contexto ya ocupaba entre 39 k y 85 k después de compactar.
- **Tandas de lecturas grandes**: hasta 108.000 caracteres en un solo paso. `GUIA_TRABAJO` pide ahora 30.000 como máximo.
- `post_tokens` (la nota «A → B tokens» del chat) **no es el contexto real**: la primera llamada siguiente ocupó ≈ 11 k + 2,05 × `post_tokens`.
- El aviso llega como mensaje `<synthetic>` con uso 0. No cuenta como llamada: antes dejaba `contexto: 0` en `sesiones-cli-meta.json`.

## Cómo auditar
`~/.odesk-agent/uso/uso.json` (por día y modelo, ya con diferencias), `sesiones-cli-meta.json` (contexto, imágenes y rotaciones por
conversación) y las trazas. El gasto real por sesión del CLI está en `~/.claude/projects/*/<sesión>.jsonl` (`message.usage`).

## Segunda fase: lo que hace la extensión de Claude Code para VS Code

Se revisó la extensión (v2.1.304) y se probó contra el CLI real. Usa el SDK de agentes: **un proceso `claude` largo por conversación**
(entrada y salida stream-json) y peticiones de control sobre él. Odesk ahora hace lo mismo (`core/proceso-cli.ts`).

| Mejora | Dónde | Medido con el CLI real |
|---|---|---|
| **Proceso persistente por conversación** (`ProcesosCli`: máx. 4 vivos, se cierra a los 20 min sin uso, se relanza solo y reanuda si murió) | `proceso-cli.ts`, `Nucleo.correrCli` | Sin re-arranque por mensaje; un turno corto tarda ~4 s. `ODESK_PROCESO_POR_TURNO=1` vuelve a un proceso por mensaje. |
| **Cancelar = `interrupt`**, no matar | `ProcesoCli.ejecutar` | El proceso sigue vivo y atiende el siguiente mensaje; si no obedece en 4 s se mata. |
| **Herramientas recortadas** (`--tools`) | `herramientasCli` | Contexto base **24,7 k → 11,4 k** tokens (7,5 k sin `Agent`/`Skill`/web; `Agent` y `Skill` solo con agentes/skills activos). `ODESK_HERRAMIENTAS=todas` o una lista. Incluye `ToolSearch`: así las herramientas MCP (las 67 de «odesk», Playwright…) van diferidas; sin ella pesaban +17 k tokens en cada llamada (27,6 k → 10,5 k medido con el CLI real). |
| **Contexto estable en el prompt de sistema, lo variable delante del mensaje y solo si cambió** | `Nucleo.contextoPartes`, `MetaSesionCli.hashDinamico` | Un cambio en el prompt de sistema invalida la caché de TODA la conversación; antes cambiaba con el estado de git y la memoria. |
| **«Preguntar ahora» con `side_question`** | `Nucleo.preguntarLateral` | Responde en ~1,6 s con el contexto real y sin tocar la tarea. Si el contexto pasa de 80 k tokens (`ODESK_LATERAL_MAX_CONTEXTO`) se usa Haiku con la bitácora, que sale más barato. |
| **Uso real del contexto** (`get_context_usage`) | `Nucleo.contextoUso`, `BarraUso` | Desglose por categoría (sistema, herramientas, mensajes, margen de compactación) y la ventana efectiva (200 k con la compactación temprana). |
| **Deshacer cambios de archivos** (`rewind_files` + puntos de control) | `rebobinarArchivos`, botón «↩ Deshacer cambios» | Restaura lo editado con Edit/Write y borra lo creado después; con proceso vivo o reanudando la sesión. No cubre `Bash`. Al siguiente mensaje se avisa al modelo. |
| **Título de la conversación con el modelo barato** | `Nucleo.titular`, `fijarTituloAuto` | ~0,0005 USD; respeta un título puesto a mano. La petición y la respuesta van entre etiquetas como datos, y un «título» que solo repite la respuesta («ok», «¡Hola! ¿En qué puedo ayudarte?») se descarta (`titulo.ts#tituloDeRespuesta`): queda el principio de la petición. `ODESK_SIN_TITULO=1` lo apaga. |
| **Esfuerzo de razonamiento** (`--effort`) | selector «Esfuerzo» del chat, `AjustesAsistente.esfuerzo` | Menos esfuerzo = menos tokens de pensamiento. Viaja con la cuenta. |
| **Tope de pasos por respuesta** (`ODESK_MAX_PASOS`, 200) | `LectorTurno` | Corta bucles descontrolados (en el proceso persistente el tope de gasto del CLI no tiene alcance claro, por eso no se usa). |

Notas de implementación:
- Un cambio en lo que fija el proceso (modelo, autonomía, plugins, MCP, carpetas, cuenta) lanza otro y reanuda la sesión (`firmaProceso`).
- `--max-budget-usd` es **por invocación** (verificado): solo se usa en el modo un-proceso-por-mensaje.
- `CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING=true` se activa en todas las ejecuciones del Asistente para poder rebobinar.
- Las pruebas con un `claude` falso de un solo mensaje fijan `ODESK_PROCESO_POR_TURNO=1`; el modo persistente se prueba en `tests/proceso-persistente.test.ts` con uno multi-turno.
