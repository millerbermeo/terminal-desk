import type { DefHerramientaTareas } from './tareas-herramientas'

/**
 * Herramientas de la IA para compilar apps móviles (Expo / React Native) con el módulo Compilaciones de Odesk: las mismas operaciones
 * que la pantalla, también su configuración. Niveles: lectura (opciones, revisar la app, resumen, estado, historial, log, diagnóstico,
 * variables con los secretos tapados, ajustes, dispositivos, almacenamiento, esperar, abrir la pantalla), escritura (cancelar, fijar,
 * entornos, variables, ajustes), ejecución (iniciar, recompilar, instalar). Lo que gasta créditos (EAS nube), borra (limpiar, borrar
 * artefactos, quitar un entorno, desinstalar antes de instalar) o cambia qué programas o carpetas usa (rutas y carpetas de Ajustes) se
 * confirma además en Odesk con los datos reales (`confirmarEnOdesk`); sin respuesta, se deniega. Las contraseñas de los keystores nunca
 * pasan por aquí: la persona las escribe en Compilaciones → Ajustes.
 */
const t = (description: string): { type: string; description: string } => ({ type: 'string', description })
const n = (description: string): { type: string; description: string } => ({ type: 'number', description })
const b = (description: string): { type: string; description: string } => ({ type: 'boolean', description })
const PROYECTO = t('Id del proyecto (odesk_proyectos). Si se omite, el de esta conversación')
const APP = t('Carpeta de la app dentro del proyecto (compilaciones_opciones → apps[].ruta; "" = la raíz). Si se omite, la recordada o la única')
const ID = t('Id de la compilación (compilaciones_estado o compilaciones_historial)')
const ENTORNO = t('Id del entorno: local, prod u otro (compilaciones_opciones → entornos). Por defecto local')
const PLATAFORMA = { type: 'string', description: 'android o ios (por defecto android)', enum: ['android', 'ios'] }
const MOTOR = { type: 'string', description: 'Por defecto, el mejor disponible (eas-local si se puede)', enum: ['eas-local', 'gradle', 'eas-nube', 'xcode'] }
const FORMATO = { type: 'string', description: 'Por defecto apk (Android) o ios-simulador (iOS)', enum: ['apk', 'aab', 'ios-simulador', 'ios-interna', 'ios-tienda'] }
const VARIANTE = { type: 'string', description: 'Solo gradle/xcode: release (firmada) o debug', enum: ['release', 'debug'] }
/** Pestañas de la pantalla Compilaciones que se pueden abrir desde la IA. */
export const PESTANAS_COMPILACIONES = ['nueva', 'curso', 'historial', 'dispositivos', 'almacenamiento', 'diagnostico', 'ajustes'] as const

export const CATEGORIAS_LIMPIEZA = ['logs', 'trabajo', 'gradle-caches', 'gradle-daemon', 'gradle-wrapper', 'npm', 'yarn', 'pnpm', 'bun', 'metro', 'proyectos-js', 'android-build-cache', 'proyectos-android', 'xcode-derived', 'xcode-archives', 'cocoapods', 'simuladores', 'artefactos'] as const

export const HERRAMIENTAS_COMPILACIONES: readonly DefHerramientaTareas[] = [
  {
    nombre: 'compilaciones_opciones',
    descripcion:
      'Qué se puede compilar en un proyecto: apps detectadas (monorepo), motores por plataforma con su disponibilidad en este sistema (y el motivo y la alternativa si no), entornos (local, prod y los propios), perfiles de eas.json, keystores, versión actual y la última configuración usada. Úsala antes de compilaciones_iniciar.',
    esquema: { type: 'object', properties: { proyecto_id: PROYECTO, app: APP } },
    riesgo: 'lectura'
  },
  {
    nombre: 'compilaciones_estado',
    descripcion: 'Compilaciones en cola y en marcha (fase, progreso, motivo de espera). Con id, el estado de esa compilación (también si ya terminó: artefacto, error y su diagnóstico).',
    esquema: { type: 'object', properties: { id: ID } },
    riesgo: 'lectura'
  },
  {
    nombre: 'compilaciones_esperar',
    descripcion: 'Espera a que una compilación termine (o a que pasen los segundos indicados, máx. 300) y devuelve su estado. Úsala en vez de sondear con compilaciones_estado.',
    esquema: { type: 'object', properties: { id: ID, segundos: n('Máximo a esperar (por defecto 240, máx. 300)') }, required: ['id'] },
    riesgo: 'lectura'
  },
  {
    nombre: 'compilaciones_historial',
    descripcion: 'Historial de compilaciones (más recientes primero): app, plataforma, motor, entorno, formato, versión, rama y commit, duración, estado y artefacto.',
    esquema: { type: 'object', properties: { proyecto_id: t('Solo las de este proyecto (opcional)'), limite: n('Cuántas (por defecto 20, máx. 100)') } },
    riesgo: 'lectura'
  },
  {
    nombre: 'compilaciones_log',
    descripcion: 'Final del log de una compilación (sin colores; los secretos van tapados). Para entender un fallo.',
    esquema: { type: 'object', properties: { id: ID, lineas: n('Líneas del final (por defecto 200, máx. 2000)') }, required: ['id'] },
    riesgo: 'lectura'
  },
  {
    nombre: 'compilaciones_diagnostico',
    descripcion: 'Diagnóstico del entorno de compilación: Node, gestor de paquetes, eas-cli y su sesión, Java, Android SDK, licencias, adb, Xcode (macOS), RAM, disco, /tmp e inotify. Cada fallo trae la solución y el comando exacto (que debe ejecutar la persona).',
    esquema: { type: 'object', properties: { proyecto_id: PROYECTO, app: APP } },
    riesgo: 'lectura'
  },
  {
    nombre: 'compilaciones_iniciar',
    descripcion:
      'Encola una compilación. Motores: eas-local (EAS en este equipo), gradle (Gradle directo; release necesita keystore_id o variante debug), xcode (macOS) y eas-nube (servidores de Expo: GASTA CRÉDITOS, la persona lo confirma en Odesk). Formatos: apk, aab (Android); ios-simulador, ios-interna, ios-tienda (iOS). Entorno: local (backend en este PC con {{LAN_IP}}), prod u otro. Si hay avisos (http en release, localhost), no compila y los devuelve: corrígelos o repite con ignorar_avisos si la persona lo acepta. Devuelve el id; espera con compilaciones_esperar.',
    esquema: {
      type: 'object',
      properties: {
        proyecto_id: PROYECTO,
        app: APP,
        plataforma: { type: 'string', description: 'android o ios', enum: ['android', 'ios'] },
        motor: MOTOR,
        entorno: ENTORNO,
        formato: FORMATO,
        perfil_base: t('Perfil base de eas.json (por defecto el del entorno)'),
        variante: VARIANTE,
        auto_incremento: b('Subir versionCode/buildNumber (autoIncrement). Por defecto: lo que diga el perfil; apagado en local'),
        keystore_id: t('Keystore guardado en Odesk (compilaciones_opciones → keystores) para firmar con gradle'),
        ignorar_avisos: b('Compilar aunque haya avisos (http en release, localhost): solo si la persona lo aceptó')
      },
      required: ['plataforma']
    },
    riesgo: 'ejecucion'
  },
  {
    nombre: 'compilaciones_cancelar',
    descripcion: 'Cancela una compilación (en cola o en marcha): mata su árbol de procesos, restaura eas.json y limpia. Si es de EAS nube, también la cancela allí.',
    esquema: { type: 'object', properties: { id: ID }, required: ['id'] },
    riesgo: 'escritura'
  },
  {
    nombre: 'compilaciones_limpiar',
    descripcion:
      'Libera espacio borrando cachés y restos (lista blanca: nunca emuladores, SDK, keystores, credenciales ni código). Categorías: logs, trabajo, gradle-caches, gradle-daemon, gradle-wrapper, npm, yarn, pnpm, bun, metro, proyectos-js, android-build-cache, proyectos-android, artefactos (no fijados) y en macOS xcode-derived, xcode-archives, cocoapods, simuladores. Siempre lo confirma la persona en Odesk viendo cuánto se borra.',
    esquema: { type: 'object', properties: { categorias: { type: 'array', description: 'Categorías a limpiar', items: { type: 'string', enum: [...CATEGORIAS_LIMPIEZA] } }, papelera: b('A la papelera en vez de borrar (por defecto borra)') }, required: ['categorias'] },
    riesgo: 'ejecucion'
  },
  {
    nombre: 'compilaciones_borrar',
    descripcion: 'Borra los artefactos (APK/AAB/IPA) de esas compilaciones; el registro queda en el historial. Siempre lo confirma la persona en Odesk.',
    esquema: { type: 'object', properties: { ids: { type: 'array', description: 'Ids de las compilaciones', items: { type: 'string' } }, papelera: b('A la papelera en vez de borrar (por defecto papelera)') }, required: ['ids'] },
    riesgo: 'ejecucion'
  },
  {
    nombre: 'compilaciones_revisar_app',
    descripcion:
      'Revisa qué le falta a una app para poder compilar (úsala cuando pidan «configura la app para compilar» o antes de la primera compilación): app detectada, motor disponible, eas.json y perfiles, variables del entorno y .gitignore, keystore para release, avisos de la configuración (http, localhost, IP) y el diagnóstico del equipo (Node, Java, Android SDK, eas-cli…). Devuelve `listo` y una lista de pendientes, cada uno con cómo arreglarlo: la herramienta compilaciones_* que lo hace, el archivo a editar o el comando que debe ejecutar la persona.',
    esquema: { type: 'object', properties: { proyecto_id: PROYECTO, app: APP, plataforma: PLATAFORMA, motor: MOTOR, entorno: ENTORNO, formato: FORMATO, variante: VARIANTE } },
    riesgo: 'lectura'
  },
  {
    nombre: 'compilaciones_resumen',
    descripcion: 'Vista previa de una compilación sin lanzarla: perfil base y perfil final de eas.json (secretos tapados), variables que se aplicarán y su origen, avisos, nombre del artefacto y versión. Mismos parámetros que compilaciones_iniciar.',
    esquema: { type: 'object', properties: { proyecto_id: PROYECTO, app: APP, plataforma: PLATAFORMA, motor: MOTOR, entorno: ENTORNO, formato: FORMATO, perfil_base: t('Perfil base de eas.json (por defecto el del entorno)'), variante: VARIANTE, keystore_id: t('Keystore guardado (para gradle release)') } },
    riesgo: 'lectura'
  },
  {
    nombre: 'compilaciones_variables',
    descripcion: 'Entornos de la app y variables de uno (archivo .env.appbuild.<entorno> de la app, que sobrescribe el env del perfil base de eas.json). Los valores de claves secretas (KEY, SECRET, TOKEN, PASSWORD…) salen tapados. Dice también si el archivo está en .gitignore.',
    esquema: { type: 'object', properties: { proyecto_id: PROYECTO, app: APP, entorno: ENTORNO } },
    riesgo: 'lectura'
  },
  {
    nombre: 'compilaciones_variables_guardar',
    descripcion: 'Crea o cambia variables del entorno de la app (.env.appbuild.<entorno>, permisos 0600): las indicadas se añaden o sustituyen y las de `quitar` se borran; el resto se conserva. Usa {{LAN_IP}} para que la app apunte a un backend en este PC (p. ej. http://{{LAN_IP}}:3000/api). Un valor tapado (••••••) deja el que había.',
    esquema: {
      type: 'object',
      properties: {
        proyecto_id: PROYECTO,
        app: APP,
        entorno: ENTORNO,
        variables: { type: 'array', description: 'Variables a añadir o cambiar', items: { type: 'object', properties: { clave: t('Nombre (EXPO_PUBLIC_API_URL…)'), valor: t('Valor') }, required: ['clave', 'valor'] } },
        quitar: { type: 'array', description: 'Claves a borrar', items: { type: 'string' } }
      }
    },
    riesgo: 'escritura'
  },
  {
    nombre: 'compilaciones_entorno_guardar',
    descripcion: 'Crea o cambia un entorno de la app (p. ej. staging) y su perfil base de eas.json. En local y prod solo se cambia el perfil base. Después, sus variables con compilaciones_variables_guardar.',
    esquema: { type: 'object', properties: { proyecto_id: PROYECTO, app: APP, id: t('Id: minúsculas, números, - y _ (máx. 32)'), nombre: t('Nombre visible (por defecto el id)'), perfil_base: t('Perfil de eas.json en que se basa (compilaciones_opciones → apps[].perfiles)') }, required: ['id'] },
    riesgo: 'escritura'
  },
  {
    nombre: 'compilaciones_entorno_eliminar',
    descripcion: 'Quita un entorno propio de la app (local y prod no se quitan: vuelven a su perfil base por defecto). Su archivo de variables no se borra. Lo confirma la persona en Odesk.',
    esquema: { type: 'object', properties: { proyecto_id: PROYECTO, app: APP, id: t('Id del entorno') }, required: ['id'] },
    riesgo: 'escritura'
  },
  {
    nombre: 'compilaciones_ajustes',
    descripcion: 'Ajustes del módulo: carpetas de artefactos y de trabajo, compilaciones a la vez, memoria de Gradle (y la sugerida para este equipo), mínimos de disco y RAM, retención de artefactos, limpieza programada, rutas de programas y keystores guardados (sin contraseñas).',
    esquema: { type: 'object', properties: {} },
    riesgo: 'lectura'
  },
  {
    nombre: 'compilaciones_ajustes_guardar',
    descripcion:
      'Cambia ajustes del módulo (solo los indicados). Cambiar carpetas o rutas de programas lo confirma la persona en Odesk. Para un fallo de memoria de Gradle sube gradle_xmx (p. ej. "6g"). Las contraseñas de keystores no se ponen aquí: la persona las escribe en Compilaciones → Ajustes (compilaciones_abrir con pestana ajustes).',
    esquema: {
      type: 'object',
      properties: {
        paralelas: n('Compilaciones a la vez (1–4; más agota la RAM)'),
        gradle_xmx: t('Memoria (heap) de Gradle, p. ej. "4g"'),
        gradle_metaspace: t('Metaspace de Gradle, p. ej. "1g"'),
        gradle_workers: { type: ['number', 'null'], description: 'Workers de Gradle (null = los que decida Gradle)' },
        gradle_daemon: b('Daemon de Gradle'),
        disco_minimo_gb: n('Disco libre mínimo para empezar (GB)'),
        ram_minima_gb: n('RAM disponible mínima para empezar (GB)'),
        aviso_disco_gb: n('Avisar cuando el disco de trabajo baje de esto (GB)'),
        retencion_por_grupo: n('Artefactos que se guardan por proyecto, plataforma y entorno'),
        retencion_total_gb: n('Tope total de artefactos (GB)'),
        retencion_modo: { type: 'string', enum: ['papelera', 'borrar'], description: 'Qué hacer con lo que sobra' },
        limpieza_programada: { type: 'string', enum: ['nunca', 'diaria', 'semanal'], description: 'Limpieza automática de restos' },
        descarga_movil_max_mb: n('Tamaño máximo de artefacto que baja el celular (MB)'),
        carpeta_artefactos: t('Ruta absoluta donde se guardan los APK/AAB/IPA'),
        carpeta_trabajo: t('Ruta absoluta en disco (no tmpfs) para lo temporal'),
        ruta_node: t('Programa node a usar ("" = el del sistema)'),
        ruta_eas: t('Programa eas a usar ("" = el del sistema)'),
        ruta_java: t('JAVA_HOME a usar ("" = el del sistema)'),
        ruta_android_sdk: t('ANDROID_HOME a usar ("" = el del sistema)')
      }
    },
    riesgo: 'escritura'
  },
  {
    nombre: 'compilaciones_recompilar',
    descripcion: 'Vuelve a compilar con la misma configuración de una compilación anterior (EAS nube: GASTA CRÉDITOS, la persona lo confirma en Odesk). Devuelve el id nuevo; espera con compilaciones_esperar.',
    esquema: { type: 'object', properties: { id: ID }, required: ['id'] },
    riesgo: 'ejecucion'
  },
  {
    nombre: 'compilaciones_fijar',
    descripcion: 'Fija (o suelta) el artefacto de una compilación: los fijados no los borran la retención ni la limpieza.',
    esquema: { type: 'object', properties: { id: ID, fijada: b('true = fijar, false = soltar (por defecto true)') }, required: ['id'] },
    riesgo: 'escritura'
  },
  {
    nombre: 'compilaciones_dispositivos',
    descripcion: 'Teléfonos y emuladores (Android por adb; simuladores iOS en macOS) donde se puede instalar un artefacto, y si están listos.',
    esquema: { type: 'object', properties: { plataforma: PLATAFORMA } },
    riesgo: 'lectura'
  },
  {
    nombre: 'compilaciones_instalar',
    descripcion: 'Instala el artefacto de una compilación con éxito en un dispositivo (compilaciones_dispositivos → serie) y opcionalmente abre la app. Si falla por firma distinta, desinstalar_antes borra la app y SUS DATOS del teléfono: la persona lo confirma en Odesk.',
    esquema: { type: 'object', properties: { id: ID, dispositivo: t('Serie del dispositivo'), abrir: b('Abrir la app al terminar'), desinstalar_antes: b('Desinstalar antes (borra los datos de la app en el teléfono)') }, required: ['id', 'dispositivo'] },
    riesgo: 'ejecucion'
  },
  {
    nombre: 'compilaciones_almacenamiento',
    descripcion: 'Espacio que ocupan los artefactos, cachés y restos de compilar (por categoría, las mismas de compilaciones_limpiar) y disco libre en las carpetas de trabajo y artefactos.',
    esquema: { type: 'object', properties: {} },
    riesgo: 'lectura'
  },
  {
    nombre: 'compilaciones_abrir',
    descripcion: 'Abre la pantalla Compilaciones de Odesk en una pestaña (y una compilación concreta) para que la persona vea el progreso, la terminal o lo que tiene que hacer a mano (p. ej. las contraseñas de un keystore en ajustes).',
    esquema: { type: 'object', properties: { pestana: { type: 'string', enum: [...PESTANAS_COMPILACIONES], description: 'Pestaña (por defecto curso si hay id, si no nueva)' }, id: ID } },
    riesgo: 'lectura'
  }
]

export const NOMBRES_COMPILACIONES = new Set(HERRAMIENTAS_COMPILACIONES.map((h) => h.nombre))

/** Las que pueden quedarse esperando (a la persona o a que termine una compilación): el cliente MCP les da más tiempo. */
export const COMPILACIONES_PUEDEN_CONFIRMAR: readonly string[] = [
  'compilaciones_iniciar',
  'compilaciones_recompilar',
  'compilaciones_limpiar',
  'compilaciones_borrar',
  'compilaciones_esperar',
  'compilaciones_diagnostico',
  'compilaciones_revisar_app',
  'compilaciones_entorno_eliminar',
  'compilaciones_ajustes_guardar',
  'compilaciones_instalar'
]
