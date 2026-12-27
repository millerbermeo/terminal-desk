# Rendimiento y modo ahorro

Qué gasta procesador, tarjeta gráfica y memoria en Odesk Code, cómo se midió y qué hace el modo ahorro.

## Resumen

- El mayor gasto no son los temporizadores, el desenfoque ni las terminales: son las **animaciones y transiciones de CSS**. Mientras
  una corre en pantalla, Chromium pinta un fotograma por cada refresco del monitor (60 a 240 por segundo), aunque lo animado sea un
  punto de 7 px.
- Con el Asistente trabajando, la interfaz ocupaba cerca de un núcleo entero en el renderer y otro en el proceso de la tarjeta gráfica.
- El **modo ahorro** (Ajustes → Rendimiento) lo baja a cerca de una décima parte y reduce la memoria de las terminales.

## Cómo se midió

`pnpm build && pnpm e2e:consumo` (`scripts/e2e/consumo.mjs`): instancia de prueba con `HOME` temporal, API falsa y un `claude` falso
que emite un turno por fases (pensar, escribir, herramienta, subagentes), manejada por CDP; mide el modo normal y el modo ahorro y
los compara. La ventana tiene que quedar a la vista mientras dura (unos 3 minutos). Equipo: 16 núcleos, 32 GB, tarjeta gráfica real, monitor de **200 Hz**, ventana de 1280×763.

- Procesador: tiempo de CPU de cada proceso de Electron (`/proc/<pid>/stat`) en ventanas de 4 a 8 s. Los porcentajes son de **un
  núcleo**.
- Memoria: `Pss` de `/proc/<pid>/smaps_rollup`.
- Qué pinta: `Performance.getMetrics` (recálculos de estilo y de distribución por segundo) y `document.getAnimations()`.
- Cada medida comprueba antes y después que la ventana pinta de verdad (`requestAnimationFrame` por segundo). En Wayland una ventana
  tapada deja de pintar y todo da cerca de 0 %: esas medidas no valen.

En un monitor de 60 Hz el coste por animación es unas tres veces menor, pero un equipo justo también es varias veces más lento.

## Qué cuesta cada cosa

Una sola animación infinita en pantalla, con todo lo demás quieto:

| Animación | Renderer | GPU |
|---|---|---|
| Ninguna | 0,3–1 % | 0,3–1 % |
| Latido de opacidad o `transform` (la hace el compositor) | 4–7 % | 18–29 % |
| Sombra, degradado o propiedad registrada (pinta el hilo principal) | 13–29 % | 28–44 % |
| 8 indicadores de carga girando | 9–11 % | 27–33 % |
| Los mismos 8 con `steps(8)` en 1,6 s | 4 % | 5 % |

Lo que **no** cuesta: los temporizadores de 1 s de la interfaz (menos de 1 ms de script por segundo), el desenfoque (`backdrop-filter`,
sin diferencia medible con tarjeta gráfica real) y las terminales en reposo (0,6 %).

Terminales (6 abiertas, cada una con un programa que redibuja 12 líneas 12 veces por segundo):

| | Renderer | GPU |
|---|---|---|
| WebGL | 11 % | 10 % |
| Sin WebGL (DOM) | 25 % | 11 % |
| Sin WebGL, en reposo con el cursor parpadeando | 4–6 % | 2 % |

Memoria: una terminal con el historial lleno (10.000 líneas) ocupa entre 10 y 20 MB en el renderer según su ancho; con 3.000 líneas,
unos 5 MB.

## Antes y después

Una pasada de `pnpm e2e:consumo`. «Normal» incluye el arreglo del borde del campo (abajo). De una pasada a otra las cifras del modo
normal se mueven hasta un 30 %; las del modo ahorro, uno o dos puntos.

| Escenario | Normal: renderer / GPU | Ahorro: renderer / GPU |
|---|---|---|
| Asistente abierto, conversación vacía | 29 % / 48 % | 0 % / 0,3 % |
| Pensando | 41 % / 75 % | 0,7 % / 0,7 % |
| Escribiendo la respuesta (30 trozos/s) | 52 % / 78 % | 12 % / 6 % |
| Una herramienta en curso | 57 % / 77 % | 5 % / 3 % |
| 3 subagentes (un paso nuevo cada 0,4 s) | 77 % / 103 % | 9 % / 8 % |
| «Ver trabajo» abierto | 80 % / 120 % | 14 % / 16 % |
| 6 terminales con el historial lleno (memoria del renderer) | 171 MB | 133 MB |

Con «Ver trabajo» abierto el modo normal no llega a pintar los 200 fotogramas por segundo del monitor (se queda en unos 80).

## Qué hace el modo ahorro

`renderer/ahorro.ts` pone `<html class="ahorro">`; el resto son reglas bajo `:root.ahorro`.

- **Animaciones infinitas**: se quitan. Los indicadores de carga (`@keyframes` acabado en `-girar`) se conservan, con `steps(8)` en
  1,6 s.
- **Animaciones de entrada**: duran 1 ms. Con el Asistente trabajando llega un paso nuevo varias veces por segundo y cada uno entraba
  animado; solo eso eran 25 % + 45 % con 3 subagentes.
- **Transiciones**: 1 ms. La telemetría de «Ver trabajo» cambia de tamaño cada segundo: 7 % + 26 % solo por su transición.
- **Terminales**: 3.000 líneas de historial y cursor sin parpadeo. Vale también para las ya abiertas al cambiar el modo.

Las reglas de las animaciones las genera `scripts/postcss-ahorro.mjs` al compilar, a partir de las propias hojas de estilo: una
animación nueva queda cubierta sola. Van regla a regla y no con un `*` general para no tocar las animaciones de xterm, CodeMirror o
Mermaid (a una infinita de fuera, 1 ms de duración la haría parpadear en cada fotograma).

Automático: se activa con 4 núcleos o menos, 4 GB de memoria o menos (lo que informa el navegador), o sin aceleración gráfica
(`gpu.ts#sinGpu`). La preferencia (`localStorage` `interfaz:ahorro`) es de cada equipo y se aplica al momento en todas las ventanas.

## Arreglo que vale también sin modo ahorro

El borde de luz del campo del Asistente (`.cmp .ag-entrada::before`) giraba siempre, también con opacidad 0. Ahora está en pausa salvo
con el foco en el campo o con el Asistente trabajando. Invisible y girando costaba 7 % de renderer; no cambia nada de lo que se ve.

## Lo que sigue costando en modo normal

Son animaciones visibles, parte del diseño, y se dejaron como están:

- el punto ámbar de «Autónomo» del campo (`cmp-latir`, anima una sombra): 14–22 % + 26–44 % mientras se ve el Asistente;
- el icono flotante y su halo en una conversación vacía (`cmp-flotar`, `cmp-girar`);
- todo lo que se mueve mientras el Asistente trabaja y el fondo de «Ver trabajo».

## Al añadir una animación

- Si es infinita, que solo corra mientras se ve: `animation-play-state: paused` cuando su opacidad es 0 o su contenedor está oculto.
- Mejor `transform` y `opacity` (compositor) que sombras, degradados o propiedades registradas (hilo principal).
- Si es un indicador de carga, que su `@keyframes` acabe en `-girar`: el modo ahorro lo conserva a saltos; cualquier otra infinita
  se quita.
