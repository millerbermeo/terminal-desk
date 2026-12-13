# Acceso del Asistente al equipo

Panel **Ajustes → «Acceso del Asistente»** (`components/AccesoEquipo.tsx`). Define hasta dónde llega el Asistente (modo
suscripción) fuera de la carpeta del proyecto, sin darle todo el equipo.

| Qué | Cómo |
| --- | --- |
| Leer | En cualquier carpeta. Lo sensible (`.env`, claves, `printenv`…) sigue pidiendo la contraseña del equipo (`acceso-sensible.ts`). |
| Escribir en el proyecto (y su grupo) | Como siempre, salvo `.git/` y los ajustes y ganchos de Claude Code (`.claude/settings*.json`, `.claude/hooks/`): contraseña del equipo cada vez; en «Autónomo», se deniega. |
| Escribir en una **carpeta permitida** | Se copia el archivo antes y se cambia. En «Preguntar», tras confirmar. |
| Escribir **fuera** | Se pregunta cada vez (sin «recordar» ni reglas) y se copia antes. En «Autónomo», se deniega. |
| Escribir en carpetas **del sistema o de credenciales** | Contraseña del equipo cada vez. En «Autónomo», se deniega. |
| Comandos `Bash` | Aislados con bubblewrap (Linux) en «Autónomo» (por defecto), siempre o nunca. |

## Piezas

- `src/shared/acceso-equipo.ts`: lógica pura y probada.
  - Tipos y `OperacionesAcceso`.
  - `validarConfigAcceso`: rechaza la raíz, HOME o lo que lo contiene, el sistema y `CARPETAS_SENSIBLES`.
  - `clasificarEscritura` (`proyecto` · `permitida` · `temporal` · `protegida` · `fuera`).
  - `comandoAislado` y `guiaAcceso` (texto del prompt de sistema).
- `src/main/acceso-equipo.ts` → `ServicioAcceso`:
  - configuración en `~/.odesk-agent/acceso-equipo.json` (0600, personal de la cuenta);
  - copias en `respaldos/archivos/` con su `respaldos/indice.jsonl`;
  - disponibilidad de bubblewrap, que se prueba de verdad una vez (si la prueba se corta por tiempo, se repite en la siguiente
    ejecución: antes «Autónomo» se quedaba sin aislamiento hasta reiniciar);
  - `paraEjecucion`.
- **Gancho** del plugin `odesk-acceso` (`SCRIPT_ACCESO`, en `sesiones/acceso-<hash>/`):
  - `PreToolUse` de `Edit|Write|MultiEdit|NotebookEdit` contesta «ask» si la ruta real (con enlaces resueltos) cae fuera de la
    carpeta de trabajo, o dentro en `.git/`, `.claude/settings*.json` o `.claude/hooks/` (la misma regla que
    `motivoProtegidaEnProyecto`; si cambias una, cambia la otra). Así la escritura llega a `permiso-cli.ts` aunque `Edit` esté en
    `--allowedTools` o el CLI esté en `acceptEdits` («Ediciones»), y `clasificarEscritura` la marca `protegida`.
  - Con aislamiento, también `Bash` (siempre «ask»). Así ningún comando se salta el envoltorio, ni los que permita el
    `.claude/settings.json` del proyecto.
  - Falla cerrado: sin `node` o ante un error, «ask».
  - Probado con el CLI real.
- `permiso-cli.ts`:
  - `decidirEdicion` aplica la tabla de arriba y llama a `respaldar` antes de permitir. Si la copia falla, no se cambia.
  - Todo `Bash` aprobado pasa por `acceso.aislar` y se reescribe con `entrada.command`, igual que `sudo`. Los de `sudo` no se aíslan.
- `Nucleo.conectarAcceso` (solo desde `main/index.ts`: los tests del núcleo no lo tienen):
  - añade el plugin a `--plugin-dir`;
  - pone la guía en el prompt de sistema (estable mientras no cambie la configuración);
  - pasa `acceso` a `crearPermisoCli`.
  - `ODESK_SIN_ACCESO=1` lo apaga.
- Canal `acceso:operar` (`estado`, `guardar`, `elegirCarpeta`, `respaldos`, `restaurar`).
- Módulo remoto `acceso`: ver es libre; `guardar` y `restaurar` piden la contraseña; `elegirCarpeta` solo funciona en el PC.

## Aislamiento (bubblewrap)

```
bwrap --ro-bind / / --dev-bind /dev /dev --tmpfs /dev/shm --proc /proc
      --bind <escribibles> …              # proyecto, grupo, adjuntos, carpetas permitidas, /tmp, /var/tmp, cachés
      --tmpfs <carpetas sensibles> …       # ~/.ssh, ~/.aws, ~/.gnupg, ~/.kube, llaveros, perfiles de navegador, ~/.odesk-agent, ~/.claude…
                                           # y XDG_RUNTIME_DIR (/run/user/<uid>)
      --ro-bind-data 3 <archivo> …         # ~/.netrc, ~/.git-credentials, ~/.pypirc, ~/.docker/config.json, ~/.claude.json: vacíos
      --bind <escribibles dentro de una tapada>   # p. ej. el worktree o la carpeta general en ~/.odesk-agent
      --bind <conservados>                 # agente SSH, Wayland y bloqueos de pnpm, si viven en XDG_RUNTIME_DIR
      --bind-try <repo>/.git …             # sobre sí misma: no se puede renombrar y poner otra en su lugar
      --ro-bind-try <repo>/.git/config …   # y .git/hooks, config.worktree, submódulos, el archivo .git de un worktree
      --setenv pnpm_config_store_dir ~/.local/share/pnpm/store --setenv ODESK_AISLADO 1
      --chdir "$PWD" -- python3 -I -c <SCRIPT_LANDLOCK> 9222,9229,20000-29999 /bin/bash -c '<comando>' 3</dev/null …
```

- **Archivos tapados**: se rellenan con un descriptor vacío (`--ro-bind-data N` + `N</dev/null`, del 3 al 9). Con `--ro-bind /dev/null`
  bwrap monta con `nodev` y leerlos daba «Permiso denegado» en vez de un archivo vacío.
- **`XDG_RUNTIME_DIR` tapada** (`carpetaDeSesion` en main): tiene el bus de D-Bus y el socket de systemd. Sin taparla,
  `systemd-run --user …` ejecutaba cualquier cosa fuera del aislamiento, y el llavero y el agente de GPG quedaban a mano. Además
  pnpm 12 guarda ahí sus bloqueos (`pnpm-store-operation-locks-<uid>`): de solo lectura, `pnpm install` fallaba con
  `ERR_PNPM_STORE_DIR_OPEN_OPERATION_LOCK … Read-only file system`. Ahora es un tmpfs propio de cada comando; se vuelven a montar
  el agente SSH, Wayland y las carpetas de bloqueos de pnpm (`pnpm-*lock*`), que así se comparten con los pnpm de fuera.
- **Landlock** (`SCRIPT_LANDLOCK`, python3 dentro de bwrap, luego `exec` del comando). Sin él, un `kill -USR1` a cualquier proceso
  Node de fuera (el CLI, los servidores MCP, VS Code…) le abría el inspector en `127.0.0.1:9229` y por ahí se ejecutaba código fuera
  del aislamiento (probado). Con ABI ≥ 6 (Linux 6.12): señales solo a los procesos del propio comando y sus hijos, y sin sockets
  abstractos de fuera. Con ABI ≥ 4 (Linux 6.7): sin conectar por TCP a `PUERTOS_DEPURACION` (9222, 9229 y el Chromium de
  Playwright, 20000–29999; Landlock solo permite puertos, así que se permiten los otros ~55.000: ~100 ms por comando). Se
  comprueba una vez (`ServicioAcceso.aislamiento`); el panel dice si está activo. Si el núcleo no lo admite, el comando corre igual
  con un aviso en stderr.
- **Almacén de pnpm**: el proyecto es un montaje aparte y no admite enlaces duros con `~/.local/share/pnpm/store`. Sin más, pnpm
  creaba otro en `node_modules/.pnpm-store` y lo descargaba todo de nuevo; `entornoAislado` fija `pnpm_config_store_dir` (copia en
  vez de enlazar) salvo que ya esté elegido en el entorno, en `~/.config/pnpm/rc` o en `~/.npmrc`.
- **`/dev/shm`** propio de cada comando (vacío): el resto de `/dev` es el del equipo (USB para adb, `/dev/kvm`, GPU).
- **X11**: la cookie de Xwayland vive en `XDG_RUNTIME_DIR`, que está tapada: los programas X11 no conectan (Wayland sí).

- **Cachés escribibles** (`CACHES_ESCRIBIBLES`): `~/.cache`, `~/.npm`, pnpm, yarn, bun, cargo, gradle, maven, go y `~/.expo`.
- **Red y procesos compartidos**: los servidores lanzados con `nohup … &` siguen vivos al acabar el comando. Con Landlock, un
  comando posterior no puede pararlos con `kill`/`pkill` (es otro dominio): lo hace la persona, o se lanzan y paran en el mismo
  comando.
- **No usamos el sandbox propio del CLI** (`sandbox.enabled`): en Ubuntu, con
  `kernel.apparmor_restrict_unprivileged_userns=1`, falla con `apply-seccomp: … nested userns is capability-restricted`, incluso
  con `enableWeakerNestedSandbox`. bubblewrap a secas sí funciona.
- Si bubblewrap falta o no funciona, el panel lo dice y los comandos corren como antes.

## Límites conocidos

- **Solo el Asistente en suscripción.** No cubre el modo API (núcleo propio, con sus guardrails), las terminales ✦ ni el CLI
  escrito a mano.
- **Aislamiento solo en Linux.** En macOS y Windows, las escrituras con `Edit`/`Write` sí están limitadas; los comandos no.
- **Sin copia de lo que cambian los comandos.** Lo que un comando escribe en una carpeta permitida no se copia antes. Para eso,
  usa copias del sistema (Timeshift, Time Machine…).
- **Dentro del aislamiento:**
  - no se ven las variables ni las funciones que el CLI carga de tu shell;
  - un `cd` no se conserva para el siguiente comando;
  - `/proc` de otros procesos de tu usuario sigue legible (con `--unshare-pid` los servidores en segundo plano morirían al acabar
    el comando). Sin Landlock (Linux < 6.12 o sin python3), el comando además puede mandarles señales, y por ahí actuar fuera;
  - la red es la del equipo: fuera de `PUERTOS_DEPURACION`, un comando llega a cualquier servicio local sin contraseña (p. ej. un
    `node --inspect` en otro puerto o un depurador de Java). Aislar la red rompería los servidores en segundo plano;
  - `/tmp` es el del equipo: los sockets que otros programas dejen ahí son alcanzables;
  - el almacén de pnpm se usa copiando (no enlaza): las instalaciones dentro del aislamiento ocupan más que fuera;
  - sin `~/.ssh`, git por SSH solo funciona con un `ssh-agent` en marcha. Publicar con las herramientas `git_*`/GitHub de Odesk
    no pasa por aquí.
- **Las copias de respaldo** se conservan 30 días y como mucho 500 MB. No se copian los archivos de más de 10 MB: quedan
  anotados como «sin copia». «Restaurar» devuelve el contenido y los permisos, y antes guarda lo que hay ahora, también con las
  copias apagadas.

Pruebas: `tests/acceso-equipo.test.ts`. Incluye bubblewrap y Landlock reales si el equipo lo permite; si no, esos casos se omiten.

## `.git/config` y ganchos de git

`core.fsmonitor`, `core.sshCommand` o un gancho de `.git/hooks` ejecutan programas en cada `git status`, `fetch` o `commit`, también en
los que hace la propia app **fuera** del aislamiento (Versiones, «Mis equipos» cada 30 s). Por eso `Edit`/`Write` sobre `.git/` piden
contraseña y, en los comandos aislados, la configuración y los ganchos son de solo lectura (`main/acceso-equipo.ts#gitProtegido`: el
repositorio de cada carpeta escribible, los que haya hasta dos niveles por debajo y sus submódulos).

- El trabajo normal sigue: `commit`, `checkout`, `switch`, `merge`, `stash`, `push` (también `-u`) y `pull` terminan con código 0. Al
  crear una rama con seguimiento git avisa de que no pudo escribir `.git/config`: la rama se crea, sin el seguimiento.
- `git config`, `git remote add` y los instaladores de ganchos (`husky`, `lefthook`) fallan dentro del aislamiento: se hacen a mano en
  una terminal. Un repositorio recién creado (`git init`) queda protegido a partir del siguiente comando.
- No es una barrera absoluta: un comando aislado sigue pudiendo escribir otras cosas dentro de `.git/` (hace falta para `commit`) y
  crear un repositorio nuevo donde no lo había.

**Tokens en la dirección del remoto**: `git remote -v`, `git config --list`, `cat .git/config`… son de solo lectura y pasaban sin
preguntar. Antes de ejecutarlos se mira esa configuración (`core/guardrails/git-token.ts`) y, si lleva dentro un token o una contraseña,
se pide la contraseña del equipo. Sin nada que enseñar, pasan como siempre.
