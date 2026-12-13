import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'

/**
 * Integración con el shell de las terminales (bash y zsh), como la de VS Code: el shell avisa con secuencias OSC dónde empieza el
 * prompt (`133;A`), dónde termina (`133;B`), cuándo arranca un comando (`133;C`), cómo terminó (`133;D;<código>`) y en qué carpeta
 * está (`7;file://<equipo><ruta>`). La interfaz (`renderer/terminal/comandos.ts`) lo usa para marcar cada comando con su resultado y
 * su duración, saltar entre comandos, copiar la salida del último, ofrecer «Explicar con IA» si falla y avisar al terminar uno largo.
 *
 * No toca la configuración del usuario: bash arranca con `--init-file` (un guion propio que carga los mismos archivos que `bash -l`
 * y luego añade los ganchos) y zsh con `ZDOTDIR` apuntando a una carpeta propia cuyos archivos cargan los del usuario y al final
 * devuelven `ZDOTDIR` a su valor (así `.zlogin` es el suyo). Otros shells, Windows o `ODESK_SIN_INTEGRACION_SHELL=1`: sin cambios.
 */

export const GUION_BASH = `# Odesk Code: integración con el shell (OSC 133 y OSC 7). Lo genera la app: no lo edites.
# Se carga con --init-file en lugar de ~/.bashrc: primero lo mismo que cargaría el shell sin Odesk.
if [ -n "$ODESK_SHELL_LOGIN" ]; then
  unset ODESK_SHELL_LOGIN
  [ -r /etc/profile ] && . /etc/profile
  if [ -r ~/.bash_profile ]; then . ~/.bash_profile
  elif [ -r ~/.bash_login ]; then . ~/.bash_login
  elif [ -r ~/.profile ]; then . ~/.profile
  fi
else
  [ -r ~/.bashrc ] && . ~/.bashrc
fi

if [ -z "$__odesk_integrado" ] && [[ $- == *i* ]]; then
  __odesk_integrado=1
  __odesk_estado=0
  # Primero de PROMPT_COMMAND: guarda el código del último comando y lo deja intacto para lo que venga detrás.
  __odesk_antes() { __odesk_estado=$?; return $__odesk_estado; }
  # Último: fin del comando, carpeta actual y marcas del prompt (se vuelven a poner si otro programa reescribió PS1).
  __odesk_despues() {
    # La carpeta va con «%», saltos de línea, BEL y ESC codificados: Odesk la decodifica como URL y BEL/ESC cortarían la secuencia.
    local __odesk_dir=\${PWD//[%]/%25}; __odesk_dir=\${__odesk_dir//$'\\n'/%0A}; __odesk_dir=\${__odesk_dir//$'\\a'/%07}; __odesk_dir=\${__odesk_dir//$'\\e'/%1B}
    builtin printf '\\e]133;D;%s\\a\\e]7;file://%s%s\\a' "$__odesk_estado" "\${HOSTNAME:-localhost}" "$__odesk_dir"
    if [[ $PS1 != *'133;A'* ]]; then PS1='\\[\\e]133;A\\a\\]'"$PS1"'\\[\\e]133;B\\a\\]'; fi
    return $__odesk_estado
  }
  PS0='\\e]133;C\\a'"\${PS0:-}"
  if [[ "$(declare -p PROMPT_COMMAND 2>/dev/null)" == "declare -a"* ]]; then
    PROMPT_COMMAND=(__odesk_antes "\${PROMPT_COMMAND[@]}" __odesk_despues)
  else
    __odesk_pc="\${PROMPT_COMMAND:-}"
    while [[ $__odesk_pc == *';' || $__odesk_pc == *' ' || $__odesk_pc == *$'\\n' ]]; do __odesk_pc="\${__odesk_pc%?}"; done
    PROMPT_COMMAND="__odesk_antes\${__odesk_pc:+; $__odesk_pc}; __odesk_despues"
    unset __odesk_pc
  fi
fi
`

/** Carga un archivo de arranque del usuario con `ZDOTDIR` = la suya y vuelve a la de Odesk para que zsh siga leyendo las nuestras. */
const cargarZsh = (archivo: string): string => `__odesk_propio="$ZDOTDIR"
if [[ -n "$ODESK_ZDOTDIR_USUARIO" ]]; then ZDOTDIR="$ODESK_ZDOTDIR_USUARIO"; else ZDOTDIR="$HOME"; fi
[[ -r "$ZDOTDIR/${archivo}" ]] && . "$ZDOTDIR/${archivo}"
# Si el archivo del usuario cambió ZDOTDIR, se respeta al terminar.
[[ "$ZDOTDIR" != "$HOME" || -n "$ODESK_ZDOTDIR_USUARIO" ]] && ODESK_ZDOTDIR_USUARIO="$ZDOTDIR"
ZDOTDIR="$__odesk_propio"
unset __odesk_propio
`

export const GUIONES_ZSH: Readonly<Record<string, string>> = {
  '.zshenv': `# Odesk Code: integración con el shell. Lo genera la app: no lo edites.\n${cargarZsh('.zshenv')}`,
  '.zprofile': `# Odesk Code\n${cargarZsh('.zprofile')}`,
  '.zshrc': `# Odesk Code\n${cargarZsh('.zshrc')}
if [[ -o interactive && -z "$__odesk_integrado" ]]; then
  __odesk_integrado=1
  __odesk_antes() { __odesk_estado=$? }
  __odesk_despues() {
    local __odesk_dir=\${PWD//[%]/%25}; __odesk_dir=\${__odesk_dir//$'\\n'/%0A}; __odesk_dir=\${__odesk_dir//$'\\a'/%07}; __odesk_dir=\${__odesk_dir//$'\\e'/%1B}
    print -rn -- $'\\e]133;D;'"$__odesk_estado"$'\\a\\e]7;file://'"\${HOST:-localhost}$__odesk_dir"$'\\a'
    [[ $PS1 == *'133;A'* ]] || PS1=$'%{\\e]133;A\\a%}'"$PS1"$'%{\\e]133;B\\a%}'
  }
  __odesk_preexec() { print -rn -- $'\\e]133;C\\a' }
  precmd_functions=(__odesk_antes $precmd_functions __odesk_despues)
  preexec_functions=($preexec_functions __odesk_preexec)
fi
# Desde aquí, lo del usuario: zsh leerá su .zlogin.
if [[ -n "$ODESK_ZDOTDIR_USUARIO" ]]; then export ZDOTDIR="$ODESK_ZDOTDIR_USUARIO"; else unset ZDOTDIR; fi
unset ODESK_ZDOTDIR_USUARIO
`
}

/** Escribe los archivos en una carpeta con el hash de su contenido (inmutable: un shell que arranca nunca lee uno a medias). */
function asegurar(base: string, archivos: Record<string, string>): string {
  const hash = createHash('sha1').update(JSON.stringify(archivos)).digest('hex').slice(0, 10)
  const dir = join(base, hash)
  if (Object.keys(archivos).every((n) => existsSync(join(dir, n)))) return dir
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  chmodSync(dir, 0o700)
  for (const [nombre, texto] of Object.entries(archivos)) {
    const tmp = join(dir, `${nombre}.${process.pid}.tmp`)
    writeFileSync(tmp, texto, { mode: 0o600 })
    renameSync(tmp, join(dir, nombre))
  }
  return dir
}

export interface Integracion {
  /** Argumentos con los que arrancar el shell (sustituyen a los de siempre). */
  args: string[]
  env: Record<string, string>
}

/**
 * Cómo arrancar `shell` con la integración, o `null` si no se aplica (otro shell, Windows, desactivada o sin poder escribir los
 * guiones: entonces se arranca como siempre).
 */
export function integracionShell(shell: string, carpeta: string, env: NodeJS.ProcessEnv = process.env, plataforma: NodeJS.Platform = process.platform): Integracion | null {
  if (plataforma === 'win32' || env.ODESK_SIN_INTEGRACION_SHELL === '1') return null
  const nombre = basename(shell).toLowerCase()
  try {
    if (nombre === 'bash') {
      const dir = asegurar(join(carpeta, 'bash'), { 'odesk.bash': GUION_BASH })
      return { args: ['--init-file', join(dir, 'odesk.bash')], env: { ODESK_SHELL_LOGIN: '1' } }
    }
    if (nombre === 'zsh') {
      const dir = asegurar(join(carpeta, 'zsh'), GUIONES_ZSH)
      return { args: ['-l'], env: { ZDOTDIR: dir, ODESK_ZDOTDIR_USUARIO: env.ZDOTDIR ?? '' } }
    }
  } catch {
    return null
  }
  return null
}
