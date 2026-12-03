import type { DefHerramientaTareas } from './tareas-herramientas'

/**
 * Herramientas de la IA para compilar apps móviles (Expo / React Native) con el módulo Compilaciones de Odesk: las mismas operaciones
 * que la pantalla. Niveles: lectura (opciones, estado, historial, log, diagnóstico, esperar), escritura (cancelar), ejecución (iniciar
 * una compilación local). Lo que gasta créditos (EAS nube) o borra (limpiar cachés, borrar artefactos) se confirma además en Odesk
 * con los tamaños reales (`confirmarEnOdesk`); sin respuesta, se deniega.
 */
const t = (description: string): { type: string; description: string } => ({ type: 'string', description })
const n = (description: string): { type: string; description: string } => ({ type: 'number', description })
const b = (description: string): { type: string; description: string } => ({ type: 'boolean', description })
const PROYECTO = t('Id del proyecto (odesk_proyectos). Si se omite, el de esta conversación')
const APP = t('Carpeta de la app dentro del proyecto (compilaciones_opciones → apps[].ruta; "" = la raíz). Si se omite, la recordada o la única')
const ID = t('Id de la compilación (compilaciones_estado o compilaciones_historial)')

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
        motor: { type: 'string', description: 'Por defecto, el mejor disponible (eas-local si se puede)', enum: ['eas-local', 'gradle', 'eas-nube', 'xcode'] },
        entorno: t('Id del entorno: local, prod u otro (por defecto local)'),
        formato: { type: 'string', description: 'Por defecto apk (Android) o ios-simulador (iOS)', enum: ['apk', 'aab', 'ios-simulador', 'ios-interna', 'ios-tienda'] },
        perfil_base: t('Perfil base de eas.json (por defecto el del entorno)'),
        variante: { type: 'string', description: 'Solo gradle/xcode: release (firmada) o debug', enum: ['release', 'debug'] },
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
  }
]

export const NOMBRES_COMPILACIONES = new Set(HERRAMIENTAS_COMPILACIONES.map((h) => h.nombre))

/** Las que pueden quedarse esperando (a la persona o a que termine una compilación): el cliente MCP les da más tiempo. */
export const COMPILACIONES_PUEDEN_CONFIRMAR: readonly string[] = ['compilaciones_iniciar', 'compilaciones_limpiar', 'compilaciones_borrar', 'compilaciones_esperar', 'compilaciones_diagnostico']
