import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  analizarDispositivos,
  analizarPrimerPlano,
  analizarTamano,
  analizarVolcadoUi,
  ayudaEstado,
  buscarPorTexto,
  campoEnfocado,
  cayo,
  codigoTecla,
  explicarErrorAdb,
  falloAlAbrir,
  fallosDe,
  instantaneaMovil,
  motivoShellBloqueado,
  teclasParaVaciar,
  textoParaInput
} from '@shared/movil'
import { HERRAMIENTAS_ODESK } from '@shared/herramientas-odesk'
import { PUEDEN_CONFIRMAR } from '@shared/app-herramientas'
import { HERRAMIENTAS_MOVIL, MOVIL_LARGAS } from '@shared/movil-herramientas'
import { crearEjecutorOdesk, type ControlNavegador, type ServiciosOdesk } from '../src/main/core/herramientas-odesk'
import { permisosCli } from '../src/main/core/suscripcion'
import { localizarAdb, MovilIA } from '../src/main/movil'

const VOLCADO = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation="0">
<node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="com.tienda" content-desc="" checkable="false" checked="false" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" long-clickable="false" password="false" selected="false" bounds="[0,0][1080,2400]">
  <node index="0" text="Iniciar sesi&#243;n" resource-id="com.tienda:id/titulo" class="android.widget.TextView" package="com.tienda" content-desc="" checkable="false" checked="false" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" long-clickable="false" password="false" selected="false" bounds="[60,200][1020,300]" />
  <node index="1" text="ana@x.com" resource-id="com.tienda:id/correo" class="android.widget.EditText" package="com.tienda" content-desc="Correo" checkable="false" checked="false" clickable="true" enabled="true" focusable="true" focused="true" scrollable="false" long-clickable="true" password="false" selected="false" bounds="[60,400][1020,520]" />
  <node index="2" text="secreto" resource-id="com.tienda:id/clave" class="android.widget.EditText" package="com.tienda" content-desc="" checkable="false" checked="false" clickable="true" enabled="true" focusable="true" focused="false" scrollable="false" long-clickable="true" password="true" selected="false" bounds="[60,560][1020,680]" />
  <node index="3" text="Recordarme" resource-id="" class="android.widget.CheckBox" package="com.tienda" content-desc="" checkable="true" checked="false" clickable="true" enabled="true" focusable="true" focused="false" scrollable="false" long-clickable="false" password="false" selected="false" bounds="[60,720][500,800]" />
  <node index="4" text="" resource-id="com.tienda:id/entrar" class="android.view.ViewGroup" package="com.tienda" content-desc="" checkable="false" checked="false" clickable="true" enabled="false" focusable="true" focused="false" scrollable="false" long-clickable="false" password="false" selected="false" bounds="[60,860][1020,980]">
    <node index="0" text="Entrar &amp; seguir" resource-id="" class="android.widget.TextView" package="com.tienda" content-desc="" checkable="false" checked="false" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" long-clickable="false" password="false" selected="false" bounds="[400,890][680,950]" />
  </node>
  <node index="5" text="Oculto" resource-id="" class="android.widget.TextView" package="com.tienda" content-desc="" checkable="false" checked="false" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" long-clickable="false" password="false" selected="false" bounds="[0,0][0,0]" />
</node>
</hierarchy>`

describe('adb devices -l', () => {
  it('reconoce cada estado y sus datos', () => {
    const l = analizarDispositivos(`List of devices attached
R58M123ABC             device usb:1-2 product:a52qnsxx model:SM_A525F device:a52q transport_id:3
0123456789ABCDEF       unauthorized usb:1-3 transport_id:4
ZY22ABCDEF             no permissions (missing udev rules? user is in the plugdev group); see [http://developer.android.com/tools/device.html] usb:1-4
emulator-5554          offline transport_id:5
192.168.1.20:5555      device product:x model:Pixel_7 device:panther transport_id:6
`)
    expect(l.map((d) => [d.serie, d.estado])).toEqual([
      ['R58M123ABC', 'listo'],
      ['0123456789ABCDEF', 'sin_autorizar'],
      ['ZY22ABCDEF', 'sin_permiso_usb'],
      ['emulator-5554', 'desconectado'],
      ['192.168.1.20:5555', 'listo']
    ])
    expect(l[0]).toMatchObject({ modelo: 'SM A525F', usb: '1-2', red: false, emulador: false })
    expect(l[2]!.usb).toBe('1-4')
    expect(l[3]!.emulador).toBe(true)
    expect(l[4]).toMatchObject({ red: true, modelo: 'Pixel 7' })
    expect(analizarDispositivos('List of devices attached\n\n')).toEqual([])
  })
  it('explica qué hacer sin saltarse la autorización del teléfono', () => {
    expect(ayudaEstado({ estado: 'sin_autorizar', crudo: 'unauthorized' })).toMatch(/Permitir depuración USB/)
    expect(ayudaEstado({ estado: 'sin_permiso_usb', crudo: 'no permissions' }, 'linux')).toMatch(/udev.*plugdev/s)
    expect(ayudaEstado({ estado: 'listo', crudo: 'device' })).toBe('')
    expect(explicarErrorAdb("error: device 'X' not found")).toMatch(/desconectó/)
    expect(explicarErrorAdb('java.lang.SecurityException: Injecting to another application requires INJECT_EVENTS permission')).toMatch(/Xiaomi/)
    expect(explicarErrorAdb('Failure [INSTALL_FAILED_USER_RESTRICTED: Install canceled by user]')).toMatch(/Instalar vía USB/)
  })
})

describe('pantalla (uiautomator)', () => {
  const raiz = analizarVolcadoUi(VOLCADO)
  it('analiza el árbol con entidades y límites', () => {
    expect(raiz).toHaveLength(1)
    expect(raiz[0]!.hijos).toHaveLength(6)
    expect(raiz[0]!.hijos[0]!.texto).toBe('Iniciar sesión')
    expect(raiz[0]!.hijos[4]!.hijos[0]!.texto).toBe('Entrar & seguir')
    expect(raiz[0]!.hijos[1]!.limites).toEqual({ x1: 60, y1: 400, x2: 1020, y2: 520 })
  })
  it('la instantánea da refs a lo tocable, oculta contraseñas y omite lo invisible', () => {
    const { texto, elementos } = instantaneaMovil(raiz, ['Dispositivo: prueba'])
    expect(texto).toBe(
      [
        'Dispositivo: prueba',
        '- text "Iniciar sesión"',
        '- textbox "Correo" [ref=e1] valor="ana@x.com" (enfocado) #correo',
        '- textbox [ref=e2] valor="•••" #clave',
        '- checkbox "Recordarme" [ref=e3] (sin marcar)',
        '- clicable "Entrar & seguir" [ref=e4] (deshabilitado) #entrar'
      ].join('\n')
    )
    expect(elementos.get('e4')).toMatchObject({ x: 540, y: 920, desc: 'clicable «Entrar & seguir»' })
  })
  it('un texto con comillas dobles llega entre comillas simples y no se pierde', () => {
    const [n] = analizarVolcadoUi(`<hierarchy><node text='di &quot;a&quot; "b" y it&apos;s <c>' class="android.widget.TextView" content-desc="" bounds="[0,0][10,10]" /></hierarchy>`)
    expect(n).toMatchObject({ texto: `di "a" "b" y it's <c>`, clase: 'android.widget.TextView', limites: { x2: 10 } })
  })
  it('busca por texto prefiriendo lo tocable', () => {
    expect(buscarPorTexto(raiz, 'recordarme')?.clase).toBe('android.widget.CheckBox')
    expect(buscarPorTexto(raiz, 'Entrar')?.texto).toBe('Entrar & seguir')
    expect(buscarPorTexto(raiz, 'oculto')).toBeUndefined()
  })
  it('tamaño y app en primer plano', () => {
    expect(analizarTamano('Physical size: 1080x2400\nOverride size: 720x1600')).toEqual({ ancho: 720, alto: 1600 })
    expect(analizarTamano('Physical size: 1080x2400')).toEqual({ ancho: 1080, alto: 2400 })
    expect(analizarPrimerPlano('  topResumedActivity=ActivityRecord{a1b u0 com.tienda/.MainActivity t12}')).toBe('com.tienda/.MainActivity')
    expect(analizarPrimerPlano('  mCurrentFocus=Window{1 u0 com.android.launcher3/com.android.launcher3.Launcher}')).toBe('com.android.launcher3/com.android.launcher3.Launcher')
  })
})

describe('entrada', () => {
  it('texto para input con escapes del shell del teléfono', () => {
    expect(textoParaInput('hola mundo')).toBe("input text 'hola%smundo'")
    expect(textoParaInput("it's")).toBe(`input text 'it'\\''s'`)
    expect(textoParaInput('a;rm -rf /')).toBe("input text 'a;rm%s-rf%s/'")
    // «%s» es el único escape de `input text`: el % va tal cual y un «%s» de verdad, en dos órdenes.
    expect(textoParaInput('100% de')).toBe("input text '100%%sde'")
    expect(textoParaInput('50%s')).toBe("input text '50%' && input text 's'")
    expect(() => textoParaInput('canción')).toThrow(/ASCII/)
  })
  it('teclas por nombre, KEYCODE o número', () => {
    expect(codigoTecla('atrás')).toBe(4)
    expect(codigoTecla('KEYCODE_ENTER')).toBe(66)
    expect(codigoTecla('187')).toBe(187)
    expect(codigoTecla('KEYCODE_CAMERA')).toBe('KEYCODE_CAMERA')
    expect(() => codigoTecla('patata')).toThrow(/desconocida/)
  })
  it('el shell no eleva privilegios ni rompe el teléfono', () => {
    expect(motivoShellBloqueado('dumpsys battery')).toBeNull()
    expect(motivoShellBloqueado('getprop ro.build.version.release')).toBeNull()
    expect(motivoShellBloqueado('su -c id')).toMatch(/privilegios/)
    expect(motivoShellBloqueado('ls; su')).toMatch(/privilegios/)
    expect(motivoShellBloqueado('reboot bootloader')).toMatch(/inservible/)
    expect(motivoShellBloqueado('rm -rf /sdcard')).toMatch(/Borrar carpetas/)
    expect(motivoShellBloqueado('settings put global adb_enabled 0')).toMatch(/seguridad/)
    expect(motivoShellBloqueado('pm clear com.tienda')).toMatch(/borren/)
    expect(motivoShellBloqueado('cmd package uninstall com.tienda')).toMatch(/borren/)
    expect(motivoShellBloqueado('pm list packages')).toBeNull()
  })
  it('tampoco borra por lotes ni restablece, aunque vaya dentro de otro shell', () => {
    for (const c of [
      'rm -rf /sdcard/*',
      'rm -fr /sdcard/DCIM',
      'rm -r -f "/storage/emulated/0/Pictures"',
      'rm /sdcard/DCIM/Camera/*',
      'cd /sdcard && rm -rf DCIM',
      'rm -rf /data/local/tmp/../../media',
      'find /sdcard -name "*.jpg" -delete',
      'find /sdcard -type f -exec rm {} +',
      'ls /sdcard/DCIM | xargs rm',
      'sh -c "pm clear com.tienda"',
      'echo $(pm uninstall com.tienda)',
      '/system/bin/pm clear com.tienda',
      'cmd testharness enable',
      'locksettings clear --old 1234',
      'content delete --uri content://sms',
      'am broadcast -a android.intent.action.MASTER_CLEAR'
    ])
      expect(motivoShellBloqueado(c), c).toBeTruthy()
    for (const c of ['rm -rf /data/local/tmp/prueba', 'rm /data/local/tmp/*.xml', 'rm /sdcard/informe.txt', 'rm -rf /sdcard/Android/data/com.tienda/cache', 'find /sdcard -name "*.apk"', 'pm list packages | grep rm', 'content query --uri content://settings/system', 'ls -R /sdcard/Download'])
      expect(motivoShellBloqueado(c), c).toBeNull()
  })
})

describe('cierres inesperados y apertura', () => {
  const REGISTRO = `12-13 01:37:56.080 E/AndroidRuntime( 4505): FATAL EXCEPTION: main
12-13 01:37:56.080 E/AndroidRuntime( 4505): Process: com.tienda, PID: 4505
12-13 01:37:56.080 E/AndroidRuntime( 4505): \tat com.otra.Cosa.hacer(Cosa.java:1)
12-13 01:38:00.000 F/DEBUG   ( 5000): Cmdline: com.otra.app
12-13 01:38:00.000 F/DEBUG   ( 5000): pid: 4999, tid: 4999  >>> com.otra.app <<<`.split('\n')
  it('reconoce la app que se cayó, no las que salen en la traza ni las de nombre parecido', () => {
    const todo = REGISTRO.join('\n')
    expect(cayo(todo, 'com.tienda')).toBe(true)
    expect(cayo(todo, 'com.otra.app')).toBe(true)
    expect(cayo(todo, 'com.otra')).toBe(false)
    expect(cayo(todo, 'com.tiend')).toBe(false)
    expect(fallosDe(REGISTRO, 'com.tienda')).toEqual(REGISTRO.slice(0, 3))
  })
  it('un enlace que dice «error» no es un fallo', () => {
    expect(falloAlAbrir('Starting: Intent { act=android.intent.action.VIEW dat=miapp://error/1 }\nStatus: ok')).toBe(false)
    expect(falloAlAbrir('Starting: Intent { }\nError: Activity not started, unable to resolve Intent')).toBe(true)
    expect(falloAlAbrir('** No activities found to run, monkey aborted.')).toBe(true)
  })
  it('la pantalla girada manda sobre el tamaño natural', () => {
    expect(analizarTamano('cur=2400x1080\nPhysical size: 1080x2400')).toEqual({ ancho: 2400, alto: 1080 })
  })
  it('vaciar borra hacia los dos lados tantas veces como caracteres hay', () => {
    expect(teclasParaVaciar(200).match(/\b67\b/g)).toHaveLength(205)
    expect(teclasParaVaciar(200).match(/\b112\b/g)).toHaveLength(205)
    expect(campoEnfocado(analizarVolcadoUi(VOLCADO))?.texto).toBe('ana@x.com')
  })
})

describe.skipIf(process.platform === 'win32')('MovilIA con un adb falso', () => {
  let dir = ''
  const previo = process.env.ODESK_ADB
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
    if (previo === undefined) delete process.env.ODESK_ADB
    else process.env.ODESK_ADB = previo
  })
  /** `casos`: ramas de un `case` de sh sobre la línea de órdenes completa. */
  const conAdb = (casos: string): InstanceType<typeof MovilIA> => {
    dir = mkdtempSync(join(tmpdir(), 'movil-'))
    const adb = join(dir, 'adb')
    writeFileSync(adb, `#!/bin/sh\necho "$*" >> '${dir}/log'\ncase "$*" in\n*'devices -l') printf 'List of devices attached\\nX1 device model:Uno\\n';;\n${casos}\nesac\n`)
    chmodSync(adb, 0o755)
    process.env.ODESK_ADB = adb
    return new MovilIA(dir)
  }
  const FRENTE = `*topResumedActivity*) echo 'topResumedActivity=ActivityRecord{1 u0 com.tienda/.Main t1}';;
*' date '*|*'shell date'*) echo '12-13 01:00:00.000';;`

  it('un crash durante la acción se avisa aunque la app siga delante, y solo se mira desde esa acción', async () => {
    const m = conAdb(`${FRENTE}\n*'-b crash'*"-t '12-13 01:00:00.000'") echo '12-13 01:00:01.000 E/AndroidRuntime( 9): Process: com.tienda, PID: 9';;`)
    expect((await m.ejecutar('movil_tecla', { tecla: 'atras' })).texto).toContain('com.tienda se cerró de forma inesperada')
  })
  it('un comando sin resultados no es un fallo de adb; un teléfono desconectado sí', async () => {
    const m = conAdb(`*grep*) exit 1;;\n*uptime) echo "adb: device 'X1' not found" >&2; exit 1;;`)
    expect((await m.ejecutar('movil_shell', { comando: 'pm list packages | grep nada' })).texto).toBe('(sin salida)\n(código de salida 1)')
    await expect(m.ejecutar('movil_shell', { comando: 'uptime' })).rejects.toThrow('se desconectó')
  })
  it('escribir sin ref avisa a Videos si el campo es de contraseña', async () => {
    const xml = VOLCADO.replace('focused="true"', 'focused="false"').replace(/(text="secreto".*?)focused="false"/, '$1focused="true"')
    const m = conAdb(`*uiautomator*) cat '${'DIR'}/ui.xml';;\n${FRENTE}`.replace('DIR', '$(dirname "$0")').replace(/'(\$\(dirname "\$0"\))\/ui.xml'/, '"$1/ui.xml"'))
    writeFileSync(join(dir, 'ui.xml'), xml)
    const avisos: boolean[] = []
    m.observar((a) => void (a.tipo === 'texto-inicio' && avisos.push(a.contrasena === true)))
    await m.ejecutar('movil_escribir', { texto: 'abc' })
    expect(avisos).toEqual([true])
  })
})

describe('herramientas movil_*', () => {
  it('están en el servidor odesk con permisos según el riesgo', () => {
    for (const h of HERRAMIENTAS_MOVIL) expect(HERRAMIENTAS_ODESK).toContain(h)
    expect(permisosCli('preguntar', [], true)).toContain('mcp__odesk__movil_instantanea')
    expect(permisosCli('preguntar', [], true)).not.toContain('mcp__odesk__movil_tocar')
    expect(permisosCli('ediciones', [], true)).toContain('mcp__odesk__movil_instalar')
    expect(permisosCli('ediciones', [], true)).not.toContain('mcp__odesk__movil_shell')
    expect(permisosCli('autonomo', [], true)).toContain('mcp__odesk__movil_shell')
    // Instalar un APK grande pasa del minuto que espera el cliente MCP por defecto.
    expect(PUEDEN_CONFIRMAR.has('movil_instalar')).toBe(true)
    for (const n of MOVIL_LARGAS) expect(HERRAMIENTAS_MOVIL.some((h) => h.nombre === n)).toBe(true)
  })
  it('resuelve el APK relativo a la carpeta del proyecto', async () => {
    const llamadas: Record<string, unknown>[] = []
    const control: ControlNavegador = { ejecutar: async (_n, e) => (llamadas.push(e), { texto: 'ok' }) }
    const s: ServiciosOdesk = { tareas: {} as never, github: {} as never, carpetaDe: async (id) => `/proyectos/${id}`, movil: () => control }
    const ejecutar = crearEjecutorOdesk(s)
    await ejecutar('movil_instalar', { apk: 'app/build/app-debug.apk' }, { proyectoId: 'p1' })
    await ejecutar('movil_instalar', { apk: '/tmp/x.apk' }, { proyectoId: 'p1' })
    expect(llamadas.map((e) => e.apk)).toEqual(['/proyectos/p1/app/build/app-debug.apk', '/tmp/x.apk'])
    expect(await ejecutar('movil_instalar', { apk: 'rel.apk' })).toMatchObject({ error: true, texto: expect.stringMatching(/relativa/) })
    expect(await crearEjecutorOdesk({ ...s, movil: () => undefined })('movil_dispositivos', {})).toMatchObject({ error: true })
  })
  it('localiza adb por variable, PATH o el SDK', () => {
    expect(localizarAdb({ ODESK_ADB: '/no/existe', PATH: '' })).not.toBe('/no/existe')
    expect(localizarAdb({ ODESK_ADB: process.execPath })).toBe(process.execPath)
  })
})
