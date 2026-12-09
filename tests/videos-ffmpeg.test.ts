import { describe, expect, it } from 'vitest'
import {
  argsAudioLinea,
  argsFinal,
  argsNormalizar,
  argsTramo,
  argsUnion,
  esSilencio,
  fraccionNegra,
  leerInfo,
  leerIntegrado,
  leerSonoridad,
  listaConcat,
  nombreExportacion,
  progresoFfmpeg
} from '../src/shared/videos-ffmpeg'
import { disposicion, type SegmentoLinea } from '../src/shared/videos-tiempos'

const filtro = (args: string[]): string => args[args.indexOf('-filter_complex') + 1]!

describe('comandos de ffmpeg', () => {
  it('normaliza a fotogramas constantes sin audio', () => {
    const a = argsNormalizar({ entrada: 'in.mp4', salida: 'out.mp4', fps: 30 })
    expect(a).toContain('-an')
    expect(a[a.indexOf('-vf') + 1]).toMatch(/^fps=30,/)
    expect(a.join(' ')).toMatch(/-fps_mode cfr/)
    expect(a.at(-1)).toBe('out.mp4')
  })

  it('lista concat con comillas escapadas y último archivo repetido para imágenes', () => {
    expect(listaConcat([{ ruta: "/tmp/it's.mp4" }])).toBe("file '/tmp/it'\\''s.mp4'\n")
    const l = listaConcat([
      { ruta: '/a.jpg', duracionS: 0.5 },
      { ruta: '/b.jpg', duracionS: 1 }
    ])
    expect(l.trim().split('\n')).toEqual(["file '/a.jpg'", 'duration 0.5', "file '/b.jpg'", 'duration 1', "file '/b.jpg'"])
  })

  it('tramo: recorte, velocidad, congelado, máscara, subtítulo, un anillo por toque y difuminado', () => {
    const d = disposicion(2560, 1440, 'celular', 888 / 1920)
    const seg: SegmentoLinea = {
      tipo: 'tramo',
      id: 't',
      inicioF: 0,
      duracionF: 120,
      clipF: 90,
      congelarF: 30,
      vozInicioF: 8,
      vozF: 60,
      toques: [
        { f: 10, x: 0.5, y: 0.5 },
        { f: 40, x: 0.2, y: 0.8 }
      ],
      sensibles: [{ desdeF: 20, hastaF: 50 }],
      avisos: []
    }
    const a = argsTramo({ clip: 'c.mp4', inicioMs: 1000, finMs: 7000, velocidad: 2, seg, d, capas: { fondo: 'f.png', mascara: 'm.png', arriba: [{ imagen: 'a1.png', desdeF: 0, hastaF: 40 }, { imagen: 'a2.png', desdeF: 40, hastaF: 120 }], anillo: 'r_%03d.png', ladoAnillo: 200 }, fps: 30, salida: 't.mp4' })
    expect(a.slice(a.indexOf('-ss'), a.indexOf('-ss') + 4)).toEqual(['-ss', '1', '-t', '6'])
    const f = filtro(a)
    expect(f).toMatch(/setpts=\(PTS-STARTPTS\)\/2/)
    expect(f).toMatch(/tpad=stop_mode=clone:stop=32/)
    expect(f).toMatch(/alphamerge/)
    expect(f).toMatch(/between\(n,20,49\)/)
    expect(f.match(/eof_action=pass/g)).toHaveLength(4)
    expect(f).toMatch(/setpts=PTS-STARTPTS\+0\.333\/TB/)
    expect(a[a.indexOf('-frames:v') + 1]).toBe('120')
    expect(a.filter((x) => x === 'r_%03d.png')).toHaveLength(2)
    // Una entrada por frase del subtítulo, cada una solo en su intervalo; los anillos van después (índices 5 y 6).
    expect(a.indexOf('a1.png')).toBeLessThan(a.indexOf('a2.png'))
    expect(a.slice(a.indexOf('a1.png') - 3, a.indexOf('a1.png'))).toEqual(['-t', '1.333', '-i'])
    expect(a.slice(a.indexOf('a2.png') - 3, a.indexOf('a2.png'))).toEqual(['-t', '2.667', '-i'])
    expect(f).toMatch(/\[3:v\]setpts=PTS-STARTPTS\+0\/TB\[a0\]/)
    expect(f).toMatch(/\[4:v\]setpts=PTS-STARTPTS\+1\.333\/TB\[a1\]/)
    expect(f).toMatch(/\[s0\]\[a1\]overlay=0:0:eof_action=pass\[s1\]/)
    expect(f).toMatch(/\[5:v\]setpts/)
    expect(f).toMatch(/\[6:v\]setpts/)
  })

  it('unión con xfade en los desfases exactos y concat sin transición', () => {
    const segs = [
      { archivo: 'a.mp4', inicioF: 0, duracionF: 90 },
      { archivo: 'b.mp4', inicioF: 78, duracionF: 60 },
      { archivo: 'c.mp4', inicioF: 126, duracionF: 60 }
    ]
    const x = filtro(argsUnion({ segmentos: segs, transicionF: 12, fps: 30, totalF: 186, salida: 'u.mp4' }))
    expect(x).toMatch(/xfade=transition=fade:duration=0\.4:offset=2\.6\[x1\]/)
    expect(x).toMatch(/offset=4\.2\[x2\]/)
    const c = filtro(argsUnion({ segmentos: segs, transicionF: 0, fps: 30, totalF: 210, salida: 'u.mp4' }))
    expect(c).toMatch(/concat=n=3:v=1:a=0/)
  })

  it('audio: cada voz en su muestra exacta, longitud exacta y PCM sin comprimir', () => {
    const a = argsAudioLinea({ voces: [{ archivo: 'v1.wav', inicioMuestra: 12_800 }], totalMuestras: 240_000, salida: 'a.wav' })
    const f = filtro(a)
    expect(f).toMatch(/adelay=delays=12800S:all=1/)
    expect(f).toMatch(/apad=whole_len=240000,atrim=end_sample=240000/)
    expect(a[a.indexOf('-c:a') + 1]).toBe('pcm_s16le')
    const m = filtro(argsAudioLinea({ voces: [], totalMuestras: 100, musica: { archivo: 'm.mp3', volumen: 0.2 }, salida: 'a.wav' }))
    expect(m).toMatch(/sidechaincompress/)
  })

  it('final: video copiado, AAC una sola vez con loudnorm lineal a −16 LUFS', () => {
    const a = argsFinal({ video: 'v.mp4', audio: 'a.wav', medidas: { input_i: '-30.1', input_tp: '-10', input_lra: '3', input_thresh: '-40', target_offset: '0.2' }, salida: 'f.mp4' })
    expect(a[a.indexOf('-c:v') + 1]).toBe('copy')
    expect(a[a.indexOf('-c:a') + 1]).toBe('aac')
    const af = a[a.indexOf('-af') + 1]!
    expect(af).toMatch(/^highpass=f=80,acompressor=/)
    expect(af).toMatch(/loudnorm=I=-16:TP=-1.5:LRA=11:measured_I=-30.1/)
    expect(af).toMatch(/linear=true/)
  })
})

describe('lectura de la salida de ffmpeg', () => {
  it('medidas de loudnorm (y silencio total)', () => {
    const s = 'basura\n[Parsed_loudnorm_2 @ 0x1]\n{\n\t"input_i" : "-36.53",\n\t"input_tp" : "-28.29",\n\t"input_lra" : "2.40",\n\t"input_thresh" : "-46.69",\n\t"output_i" : "-15.81",\n\t"target_offset" : "-0.19"\n}\n'
    expect(leerSonoridad(s)).toEqual({ input_i: '-36.53', input_tp: '-28.29', input_lra: '2.40', input_thresh: '-46.69', target_offset: '-0.19' })
    const sil = '{\n"input_i" : "-inf",\n"input_tp" : "-inf",\n"input_lra" : "0.00",\n"input_thresh" : "-inf",\n"target_offset" : "inf"\n}'
    expect(leerSonoridad(sil).input_i).toBe('-70')
    // Silencio total: ningún «inf» puede llegar a la segunda pasada (loudnorm rechaza offset=inf y el montaje fallaba).
    expect(leerSonoridad(sil)).toEqual({ input_i: '-70', input_tp: '-70', input_lra: '0.00', input_thresh: '-70', target_offset: '0' })
    expect(argsFinal({ video: 'v.mp4', audio: 'a.wav', medidas: leerSonoridad(sil), salida: 's.mp4' }).join(' ')).not.toMatch(/inf/)
    expect(esSilencio(leerSonoridad(sil))).toBe(true)
    expect(esSilencio(leerSonoridad(s))).toBe(false)
    expect(() => leerSonoridad('nada')).toThrow(/sonoridad/)
  })

  it('sonoridad integrada de ebur128 (resumen final)', () => {
    expect(leerIntegrado('[Parsed_ebur128_0] t: 1 M: -20 S: -20 I: -30.0 LUFS\nSummary:\n\n  Integrated loudness:\n    I:         -15.8 LUFS\n')).toBe(-15.8)
    expect(leerIntegrado('Summary:\n\n  Integrated loudness:\n    I:         -inf LUFS\n')).toBe(-70)
  })

  it('nombre del MP4 exportado: sin acentos ni signos y con la hora al segundo', () => {
    const d = new Date(2026, 11, 8, 23, 5, 7)
    expect(nombreExportacion('Cómo añadir un «cliente» nuevo: señor Ñuñez & Cía', 'horizontal', 2560, 1440, d)).toBe('Como-anadir-un-cliente-nuevo-senor-Nunez-Cia - horizontal 2560x1440 - 2026-12-08 23.05.07.mp4')
    // Dos exportaciones en el mismo minuto ya no comparten nombre.
    expect(nombreExportacion('a', 'vertical', 720, 1280, new Date(2026, 0, 1, 9, 0, 1))).not.toBe(nombreExportacion('a', 'vertical', 720, 1280, new Date(2026, 0, 1, 9, 0, 2)))
    expect(nombreExportacion('¿¡!?', 'vertical', 720, 1280, d)).toMatch(/^video - vertical 720x1280 - /)
  })

  it('info de un medio', () => {
    const s = `Input #0, mov,mp4: \n  Duration: 00:00:05.38, start: 0.000000, bitrate: 3018 kb/s\n  Stream #0:0[0x1](eng): Video: h264 (High) (avc1 / 0x31637661), yuv420p(tv, bt470bg/bt470bg/smpte170m, progressive), 888x1920, 3010 kb/s, 23.61 fps, 90k tbr\n`
    expect(leerInfo(s)).toEqual({ duracionMs: 5380, ancho: 888, alto: 1920, fps: 23.61, audio: false })
    expect(() => leerInfo('no')).toThrow()
  })

  it('fracción en negro y progreso', () => {
    expect(fraccionNegra('[blackdetect] black_start:0 black_end:4.5 black_duration:4.5', 5000)).toBeCloseTo(0.9)
    expect(progresoFfmpeg('frame=10\nfps=1\nframe=60\n', 120)).toBe(0.5)
  })
})
