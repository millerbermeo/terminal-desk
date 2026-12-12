# Acceso del Asistente al equipo

Panel **Ajustes → «Acceso del Asistente»** (`components/AccesoEquipo.tsx`). Define hasta dónde llega el Asistente (modo
suscripción) fuera de la carpeta del proyecto, sin darle todo el equipo.

| Qué | Cómo |
| --- | --- |
| Leer | En cualquier carpeta. Lo sensible (`.env`, claves, `printenv`…) sigue pidiendo la contraseña del equipo (`acceso-sensible.ts`). |
| Escribir en el proyecto (y su grupo) | Como siempre. |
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
  - disponibilidad de bubblewrap, que se prueba de verdad una vez;
  - `paraEjecucion`.
- **Gancho** del plugin `odesk-acceso` (`SCRIPT_ACCESO`, en `sesiones/acceso-<hash>/`):
  - `PreToolUse` de `Edit|Write|MultiEdit|NotebookEdit` contesta «ask» si la ruta real (con enlaces resueltos) cae fuera de la
    carpeta de trabajo. Así la escritura llega a `permiso-cli.ts` aunque `Edit` esté en `--allowedTools`.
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
bwrap --ro-bind / / --dev-bind /dev /dev --proc /proc
      --bind <escribibles> …              # proyecto, grupo, adjuntos, carpetas permitidas, /tmp, /var/tmp, cachés
      --tmpfs <carpetas sensibles> …       # ~/.ssh, ~/.aws, ~/.gnupg, ~/.kube, llaveros, perfiles de navegador, ~/.odesk-agent, ~/.claude…
      --ro-bind /dev/null <archivos> …     # ~/.netrc, ~/.git-credentials, ~/.pypirc, ~/.docker/config.json, ~/.claude.json
      --bind <escribibles dentro de una tapada>   # p. ej. el worktree o la carpeta general en ~/.odesk-agent
      --setenv ODESK_AISLADO 1 --chdir "$PWD" -- /bin/bash -c '<comando>'
```

- **Cachés escribibles** (`CACHES_ESCRIBIBLES`): `~/.cache`, `~/.npm`, pnpm, yarn, bun, cargo, gradle, maven, go y `~/.expo`.
- **Red y procesos compartidos**: los servidores lanzados con `nohup … &` siguen vivos al acabar el comando.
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
    el comando);
  - sin `~/.ssh`, git por SSH solo funciona con un `ssh-agent` en marcha. Publicar con las herramientas `git_*`/GitHub de Odesk
    no pasa por aquí.
- **Las copias de respaldo** se conservan 30 días y como mucho 500 MB. No se copian los archivos de más de 10 MB: quedan
  anotados como «sin copia».

Pruebas: `tests/acceso-equipo.test.ts`. Incluye bubblewrap real si el equipo lo permite; si no, ese caso se omite.
