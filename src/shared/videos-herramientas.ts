import type { DefHerramientaTareas } from './tareas-herramientas'

/**
 * Herramientas `video_*` del MCP `odesk`: lo mismo que la sección Videos de la interfaz. Con ellas la IA hace un tutorial completo a
 * partir de una frase: crea el video, graba mientras maneja el teléfono (`movil_*`) o el navegador (`navegador_*`), marca cada paso,
 * escribe el guion con los eventos registrados y lo monta. Ver `docs/videos.md`.
 */
const t = (description: string): { type: string; description: string } => ({ type: 'string', description })
const n = (description: string): { type: string; description: string } => ({ type: 'number', description })
const b = (description: string): { type: string; description: string } => ({ type: 'boolean', description })
const VIDEO = t('Id del video (video_proyectos o video_crear)')

export const HERRAMIENTAS_VIDEOS: readonly DefHerramientaTareas[] = [
  {
    nombre: 'video_proyectos',
    descripcion: 'Lista los videos tutoriales (de un proyecto o de todos) con su estado (vacío, con clips, listo, generando, exportado, error), pasos, clips y duración de la última exportación.',
    esquema: { type: 'object', properties: { proyecto_id: t('Proyecto de Odesk (por defecto, el de esta conversación; "todos" para todos)') } },
    riesgo: 'lectura'
  },
  {
    nombre: 'video_crear',
    descripcion: 'Crea un video tutorial vacío en un proyecto (guion por defecto: 2560×1440 a 30 fps, voz del narrador Alex —hombre, Kokoro—, portada y cierre). Devuelve su id.',
    esquema: {
      type: 'object',
      properties: {
        proyecto_id: t('Proyecto (por defecto, el de esta conversación)'),
        titulo: t('Título del tutorial'),
        tema: t('Tema visual: oscuro, claro, violeta o uno propio'),
        voz: t('Voz del narrador: em_alex (hombre, por defecto) o ef_dora (mujer); también las de Azure o piper. Otra se rechaza.')
      },
      required: ['titulo']
    },
    riesgo: 'escritura'
  },
  {
    nombre: 'video_guion_leer',
    descripcion:
      'Lee el guion (JSON) y los clips del video: duración, tamaño, origen y los EVENTOS registrados de cada clip (toques, clics, deslizamientos y marcadores con su ms). Úsalo para escribir los tramos: cada marcador suele separar pasos; los toques se resaltan solos con toques:"auto".',
    esquema: { type: 'object', properties: { video_id: VIDEO }, required: ['video_id'] },
    riesgo: 'lectura'
  },
  {
    nombre: 'video_guion_guardar',
    descripcion:
      'Guarda el guion completo (JSON validado; es la única fuente de verdad del video). Forma: {version:1, titulo, resolucion:{ancho,alto,fps}, voz:{proveedor:"kokoro"|"azure"|"piper", voz, velocidad} (Kokoro: em_alex o ef_dora), tema, marco:"auto", portada?:{titulo,subtitulo?,narracion?,duracionMs}, cierre?:{…}, transicionMs, pasos:[{id, titulo, tramos:[{id, clip, inicioMs, finMs, velocidad, narracion, subtitulo?, toques:"auto"}]}]}. Ids: letras, números, - y _. NUNCA pongas contraseñas ni valores de credenciales en textos: se rechaza. Narración: frases cortas y naturales, en segunda persona; el tramo se alarga solo si la narración dura más que el recorte.',
    esquema: { type: 'object', properties: { video_id: VIDEO, guion: { type: 'object', description: 'El guion completo' } }, required: ['video_id', 'guion'] },
    riesgo: 'escritura'
  },
  {
    nombre: 'video_grabar_iniciar',
    descripcion:
      'Empieza a grabar un clip. Orígenes: "android" (pantalla completa del teléfono por USB, cualquier app; activa «Mostrar toques» y registra cada toque, también los que hagas con movil_tocar), "web" (una URL en el navegador integrado; tamano escritorio/tablet/celular; registra los clics, también los de navegador_*), "escritorio" (pantalla o ventana; fuente_id de video_estado) o "archivo" (importar un MP4/MKV/MOV con ruta). Mientras graba, maneja la app con movil_* o navegador_* con calma (deja ~1 s entre acciones) y llama a video_marcar al empezar cada paso. Solo una grabación a la vez.',
    esquema: {
      type: 'object',
      properties: {
        video_id: VIDEO,
        origen: { type: 'string', enum: ['android', 'web', 'escritorio', 'archivo'], description: 'De dónde grabar' },
        dispositivo: t('Android: número de serie (si hay varios)'),
        url: t('Web: dirección http(s)'),
        tamano: { type: 'string', enum: ['escritorio', 'tablet', 'celular'], description: 'Web: tamaño de la ventana' },
        ancho: n('Web: ancho propio en px'),
        alto: n('Web: alto propio en px'),
        fuente_id: t('Escritorio: id de la pantalla o ventana (o "portal" en Wayland)'),
        ruta: t('Archivo: ruta del video a importar')
      },
      required: ['video_id', 'origen']
    },
    riesgo: 'escritura'
  },
  {
    nombre: 'video_grabar_detener',
    descripcion: 'Detiene la grabación y guarda el clip (lo convierte a fotogramas constantes y comprueba si salió en negro). Devuelve el clip con su duración, eventos y avisos. Con descartar: true, lo tira.',
    esquema: { type: 'object', properties: { video_id: VIDEO, descartar: b('Tirar lo grabado') }, required: ['video_id'] },
    riesgo: 'escritura'
  },
  {
    nombre: 'video_marcar',
    descripcion: 'Pone un marcador en la grabación en curso (p. ej. al empezar cada paso: «Paso 2: buscar un producto»). Luego sirve para recortar los tramos.',
    esquema: { type: 'object', properties: { etiqueta: t('Texto del marcador') } },
    riesgo: 'escritura'
  },
  {
    nombre: 'video_voz_probar',
    descripcion: 'Sintetiza un texto con la voz indicada (o la de por defecto, Alex de Kokoro) y dice cuánto dura, para ajustar la narración a un recorte. Con Azure, o con Kokoro en otra máquina, el texto sale de este equipo: la primera vez Odesk pide permiso a la persona.',
    esquema: {
      type: 'object',
      properties: { texto: t('Texto a decir (máx. 600 caracteres)'), proveedor: { type: 'string', enum: ['kokoro', 'azure', 'piper'], description: 'Proveedor' }, voz: t('Voz (p. ej. em_alex, ef_dora, es-MX-JorgeNeural o es_MX-ald-medium)'), velocidad: n('0,5–2') },
      required: ['texto']
    },
    riesgo: 'escritura'
  },
  {
    nombre: 'video_montar',
    descripcion: 'Genera el MP4 a partir del guion (en cola, con progreso por etapa: voz, tramos, unión, audio, final). Mira el avance con video_estado. formato: horizontal (16:9) o vertical (9:16).',
    esquema: { type: 'object', properties: { video_id: VIDEO, formato: { type: 'string', enum: ['horizontal', 'vertical'], description: 'Formato' }, ancho: n('Resolución: lado largo (p. ej. 2560)'), alto: n('Resolución: lado corto (p. ej. 1440)') }, required: ['video_id'] },
    riesgo: 'escritura'
  },
  {
    nombre: 'video_estado',
    descripcion: 'Estado de las generaciones (en cola, en curso con etapa y %, terminadas con avisos o errores), de la grabación en curso y de los orígenes disponibles (teléfonos, ventanas del navegador, pantallas y ventanas del escritorio). Con esperar_s espera a que termine la generación (máx. 300 s).',
    esquema: { type: 'object', properties: { esperar_s: n('Esperar hasta que no haya generaciones en marcha (máx. 300)') } },
    riesgo: 'lectura'
  },
  {
    nombre: 'video_exportaciones',
    descripcion: 'Exportaciones (MP4 generados) de un video o de todos: ruta, formato, resolución, duración, tamaño y comprobaciones (duración de audio y video, sonoridad en LUFS).',
    esquema: { type: 'object', properties: { video_id: t('Id del video (opcional)') } },
    riesgo: 'lectura'
  }
]

/** Pueden tardar (consentimiento en Odesk, conversión del clip, espera de la generación): el cliente MCP les da 10 min. */
export const VIDEOS_PUEDEN_CONFIRMAR: readonly string[] = ['video_voz_probar', 'video_montar', 'video_grabar_detener', 'video_estado', 'video_grabar_iniciar']
