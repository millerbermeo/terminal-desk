import type { Tema } from './videos'
import { ANILLO_MS, type Disposicion, type Rect } from './videos-tiempos'

/**
 * HTML/CSS de las capas visuales. Se pintan en una ventana oculta de Electron (offscreen) y se capturan como PNG con transparencia:
 * - `fondo`: fondo del tema, panel «PASO X DE N» con el título del paso, marco (bisel del celular o ventana con su barra) y logo.
 * - `arriba`: el subtítulo (va encima del clip).
 * - `mascara`: esquinas redondeadas de la pantalla (blanco = se ve el clip).
 * - `anillo`: animación de un toque (secuencia de sprites; `tiempo(ms)` fija el instante).
 * - `tarjeta`: portada y cierre.
 * Medido en la fase 1: capturar capas fijas + sprites tarda ~2 s por video; pintar fotograma a fotograma a 2560×1440 va a 14 fps.
 */

export interface TextosCapa {
  paso: number
  total: number
  tituloPaso: string
  subtitulo: string
  /** URL de la página o título de la ventana (barra del marco). */
  rotulo?: string
}

export interface RecursosCapa {
  /** URL (file://) de la tipografía variable; sin ella, la del sistema. */
  fuente?: string
  /** data: URL del logo del tema. */
  logo?: string
}

export const escaparHtml = (t: string): string => t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
const px = (n: number): string => `${Math.round(n)}px`
const caja = (r: Rect): string => `left:${px(r.x)};top:${px(r.y)};width:${px(r.w)};height:${px(r.h)}`
/** Solo colores CSS sencillos (los temas los edita la persona; nada de `url()` ni `;`). */
export const colorSeguro = (c: string, porDefecto = '#000'): string => (/^(#[0-9a-fA-F]{3,8}|rgba?\([\d\s.,%]+\)|hsla?\([\d\s.,%deg]+\)|[a-zA-Z]{3,20})$/.test(c.trim()) ? c.trim() : porDefecto)
const familiaSegura = (f: string): string => f.replace(/[^\w\s-]/g, '').slice(0, 40) || 'Inter'

function cabecera(ancho: number, alto: number, tema: Tema, r: RecursosCapa, fondo: string, extra = ''): string {
  const fam = familiaSegura(tema.tipografia.familia)
  const fuente = r.fuente ? `@font-face{font-family:'${fam}';src:url('${r.fuente.replace(/'/g, '%27')}') format('woff2');font-weight:100 900;font-display:block}` : ''
  return `<!doctype html><html><head><meta charset="utf-8"><style>${fuente}
html,body{margin:0;padding:0;width:${px(ancho)};height:${px(alto)};overflow:hidden;background:${fondo};-webkit-font-smoothing:antialiased;text-rendering:geometricPrecision}
*{box-sizing:border-box}
body{font-family:'${fam}','Inter','Noto Sans','Segoe UI','Helvetica Neue',Arial,sans-serif;color:${colorSeguro(tema.colores.texto, '#fff')}}
${extra}</style></head><body>`
}
const pie = (js = ''): string => `<script>window.listo=document.fonts?document.fonts.ready.then(()=>true):Promise.resolve(true);${js}</script></body></html>`

function fondoTema(t: Tema): string {
  return `radial-gradient(ellipse at 85% 10%, ${colorSeguro(t.colores.fondo2)} 0%, transparent 55%), linear-gradient(135deg, ${colorSeguro(t.colores.fondo1)} 0%, ${colorSeguro(t.colores.fondo2)} 100%)`
}

function puntos(paso: number, total: number, d: Disposicion, t: Tema): string {
  if (total < 2 || total > 20) return ''
  const s = 12 * d.u
  return `<div class="puntos">${Array.from({ length: total }, (_, i) => `<i style="width:${px(i + 1 === paso ? s * 3 : s)};height:${px(s)};background:${i + 1 <= paso ? colorSeguro(t.colores.acento) : 'rgba(127,127,127,.35)'}"></i>`).join('')}</div>`
}

function marcoHtml(d: Disposicion, t: Tema, rotulo?: string): string {
  const c = d.marcoCaja
  const sombra = `0 ${px(40 * d.u)} ${px(120 * d.u)} rgba(0,0,0,.45), 0 ${px(8 * d.u)} ${px(24 * d.u)} rgba(0,0,0,.25)`
  const pantalla = `<div style="position:absolute;${caja(d.pantalla)};background:#000;border-radius:${d.radios.map(px).join(' ')}"></div>`
  if (d.marco === 'celular')
    return `<div style="position:absolute;${caja(c)};border-radius:${px(d.marcoRadio)};background:${colorSeguro(t.colores.marco, '#0a0a0a')};box-shadow:${sombra}, inset 0 0 0 ${px(2 * d.u)} rgba(255,255,255,.08)"></div>${pantalla}`
  if (d.marco === 'navegador' || d.marco === 'ventana') {
    const r = Math.round(16 * d.u)
    const b = d.barra
    const dot = (col: string): string => `<i style="display:inline-block;width:${px(b * 0.24)};height:${px(b * 0.24)};border-radius:50%;background:${col};margin-right:${px(b * 0.14)}"></i>`
    const centro =
      d.marco === 'navegador'
        ? `<div style="flex:1;margin:0 ${px(b * 0.6)};height:${px(b * 0.56)};border-radius:${px(b * 0.28)};background:rgba(255,255,255,.09);color:rgba(255,255,255,.75);font-size:${px(b * 0.3)};display:flex;align-items:center;padding:0 ${px(b * 0.35)};white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escaparHtml(rotulo ?? '')}</div>`
        : `<div style="flex:1;text-align:center;color:rgba(255,255,255,.8);font-size:${px(b * 0.34)};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding-right:${px(b * 1.4)}">${escaparHtml(rotulo ?? '')}</div>`
    return `<div style="position:absolute;${caja(c)};border-radius:${px(r)} ${px(r)} ${px(d.radios[2] + 2 * d.u)} ${px(d.radios[3] + 2 * d.u)};background:#1c1f26;box-shadow:${sombra};overflow:hidden">
<div style="height:${px(b)};display:flex;align-items:center;padding:0 ${px(b * 0.4)};background:#262a33;border-bottom:1px solid rgba(255,255,255,.06)">${dot('#ff5f57')}${dot('#febc2e')}${dot('#28c840')}${centro}</div></div>${pantalla}`
  }
  return `<div style="position:absolute;${caja(d.pantalla)};border-radius:${d.radios.map(px).join(' ')};box-shadow:${sombra};background:#000"></div>`
}

function logoHtml(d: Disposicion, r: RecursosCapa): string {
  if (!r.logo) return ''
  const h = Math.round(64 * d.u)
  return `<img src="${r.logo}" style="position:absolute;right:${px(48 * d.u)};${d.formato === 'vertical' ? `bottom:${px(30 * d.u)}` : `top:${px(44 * d.u)}`};height:${px(h)};max-width:${px(h * 4)};object-fit:contain;opacity:.92">`
}

export function capaFondo(d: Disposicion, t: Tema, x: TextosCapa, r: RecursosCapa = {}): string {
  const u = d.u
  const acento = colorSeguro(t.colores.acento)
  const lateral = d.modo === 'lateral'
  const tamTitulo = lateral ? 96 * u : d.formato === 'vertical' ? 66 * u : 64 * u
  const estilos = `
.panel{position:absolute;${caja(d.panel)};display:flex;flex-direction:${lateral || d.formato === 'vertical' ? 'column' : 'row'};${lateral ? '' : 'align-items:' + (d.formato === 'vertical' ? 'flex-start' : 'center') + ';'}gap:${px(lateral ? 28 * u : 22 * u)}}
.chip{display:inline-flex;align-items:center;gap:${px(14 * u)};font-size:${px(30 * u)};font-weight:700;letter-spacing:${px(5 * u)};color:${acento};white-space:nowrap}
.chip b{display:inline-block;width:${px(12 * u)};height:${px(12 * u)};border-radius:50%;background:${acento};box-shadow:0 0 ${px(18 * u)} ${acento}}
.titulo{font-size:${px(tamTitulo)};line-height:1.06;font-weight:${t.tipografia.pesoTitulo};letter-spacing:-0.02em;display:-webkit-box;-webkit-line-clamp:${lateral ? 4 : 2};-webkit-box-orient:vertical;overflow:hidden}
.puntos{display:flex;gap:${px(10 * u)};align-items:center${lateral ? '' : ';display:none'}}
.puntos i{display:block;border-radius:${px(8 * u)}}`
  return (
    cabecera(d.ancho, d.alto, t, r, fondoTema(t), estilos) +
    `<div class="panel"><div class="chip"><b></b>PASO ${x.paso} DE ${x.total}</div><div class="titulo">${escaparHtml(x.tituloPaso)}</div>${puntos(x.paso, x.total, d, t)}</div>` +
    marcoHtml(d, t, x.rotulo) +
    logoHtml(d, r) +
    pie()
  )
}

/** Tamaño de letra del subtítulo (px del video). */
const letraSubtitulo = (d: Disposicion): number => (d.formato === 'vertical' ? 46 : 44) * d.u

/**
 * Caracteres que caben en un subtítulo de 2 líneas en esta disposición (estimado por lo alto: ~0,47 em por carácter, con margen por
 * los cortes de línea entre palabras). Con eso `frasesSubtitulo` trocea la narración y el recuadro nunca corta texto.
 */
export function maxCaracteresSubtitulo(d: Disposicion): number {
  const util = d.subtitulo.w - 2 * 34 * d.u
  return Math.max(24, Math.floor((2 * util * 0.9) / (letraSubtitulo(d) * 0.47)))
}

export function capaArriba(d: Disposicion, t: Tema, subtitulo: string, r: RecursosCapa = {}): string {
  const u = d.u
  const s = d.subtitulo
  const lateral = d.modo === 'lateral'
  // El recorte a 2 líneas va en el texto, no en la caja con relleno: si no, la 3.ª línea asomaba por el relleno de abajo.
  const estilos = `.sub{position:absolute;${caja(s)};display:flex;align-items:${lateral ? 'flex-start' : 'flex-end'};justify-content:${lateral ? 'flex-start' : 'center'}}
.sub span{display:inline-block;max-width:100%;box-sizing:border-box;padding:${px(22 * u)} ${px(34 * u)};border-radius:${px(22 * u)};background:${colorSeguro(t.colores.subtituloFondo, 'rgba(0,0,0,.75)')};color:#fff;font-size:${px(letraSubtitulo(d))};line-height:1.3;font-weight:500;text-align:${lateral ? 'left' : 'center'};box-shadow:0 ${px(10 * u)} ${px(40 * u)} rgba(0,0,0,.3)}
.sub b{font-weight:inherit;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}`
  return cabecera(d.ancho, d.alto, t, r, 'transparent', estilos) + (subtitulo.trim() ? `<div class="sub"><span><b>${escaparHtml(subtitulo.trim())}</b></span></div>` : '') + pie()
}

export function capaMascara(d: Disposicion): string {
  const { w, h } = d.pantalla
  return `<!doctype html><html><head><style>html,body{margin:0;width:${px(w)};height:${px(h)};background:#000;overflow:hidden}div{width:100%;height:100%;background:#fff;border-radius:${d.radios.map(px).join(' ')}}</style></head><body><div></div><script>window.listo=Promise.resolve(true)</script></body></html>`
}

/** Sprite del anillo de `lado`×`lado`: onda que crece y se desvanece + punto central. `tiempo(ms)` fija el instante. */
export function capaAnillo(t: Tema, lado: number): string {
  const a = colorSeguro(t.colores.acento)
  const borde = Math.max(4, Math.round(lado * 0.045))
  const p = Math.round(lado * 0.16)
  return `<!doctype html><html><head><style>html,body{margin:0;width:${px(lado)};height:${px(lado)};background:transparent;overflow:hidden}
.o{position:absolute;left:50%;top:50%;width:${px(lado * 0.5)};height:${px(lado * 0.5)};margin:${px(-lado * 0.25)};border-radius:50%;border:${px(borde)} solid ${a};box-shadow:0 0 ${px(lado * 0.06)} ${a}}
.p{position:absolute;left:50%;top:50%;width:${px(p)};height:${px(p)};margin:${px(-p / 2)};border-radius:50%;background:${a};box-shadow:0 0 0 ${px(borde * 0.8)} rgba(255,255,255,.85)}</style></head><body>
<div class="o" id="o"></div><div class="o" id="o2"></div><div class="p" id="p"></div><script>
const D=${ANILLO_MS}
document.getElementById('o').animate([{transform:'scale(.35)',opacity:1},{transform:'scale(1.85)',opacity:0}],{duration:D,easing:'cubic-bezier(.2,.7,.3,1)',fill:'both'}).pause()
document.getElementById('o2').animate([{transform:'scale(.2)',opacity:0},{transform:'scale(.2)',opacity:.9,offset:.18},{transform:'scale(1.35)',opacity:0}],{duration:D,easing:'ease-out',fill:'both'}).pause()
document.getElementById('p').animate([{transform:'scale(.6)',opacity:0},{transform:'scale(1)',opacity:.95,offset:.12},{transform:'scale(.9)',opacity:.9,offset:.6},{transform:'scale(.5)',opacity:0}],{duration:D,fill:'both'}).pause()
window.tiempo=(ms)=>{for(const x of document.getAnimations())x.currentTime=Math.min(ms,D)}
window.listo=Promise.resolve(true)
</script></body></html>`
}

export function capaTarjeta(o: { ancho: number; alto: number; tema: Tema; tipo: 'portada' | 'cierre'; titulo: string; subtitulo?: string; pasos?: string[]; recursos?: RecursosCapa }): string {
  const { ancho, alto, tema: t } = o
  const u = Math.min(ancho, alto) / 1440
  const vertical = alto > ancho
  const acento = colorSeguro(t.colores.acento)
  const listaPasos = o.tipo === 'portada' && o.pasos?.length && o.pasos.length <= 8 && !vertical
  const estilos = `.c{position:absolute;inset:0;display:flex;flex-direction:${listaPasos ? 'row' : 'column'};align-items:center;justify-content:center;gap:${px(120 * u)};padding:${px(110 * u)}}
.t{max-width:${listaPasos ? '55%' : '86%'};text-align:${listaPasos ? 'left' : 'center'}}
.k{font-size:${px(30 * u)};letter-spacing:${px(6 * u)};font-weight:700;color:${acento};margin-bottom:${px(26 * u)}}
h1{margin:0;font-size:${px((vertical ? 110 : 124) * u)};line-height:1.02;font-weight:${t.tipografia.pesoTitulo};letter-spacing:-0.03em}
p{margin:${px(30 * u)} 0 0;font-size:${px(44 * u)};line-height:1.35;color:${colorSeguro(t.colores.textoSuave, '#ccc')}}
.barra{width:${px(140 * u)};height:${px(10 * u)};border-radius:${px(6 * u)};background:${acento};margin:${px(40 * u)} ${listaPasos ? '0' : 'auto'} 0}
ol{list-style:none;margin:0;padding:0;counter-reset:n;min-width:30%}
li{counter-increment:n;display:flex;align-items:center;gap:${px(24 * u)};font-size:${px(38 * u)};padding:${px(16 * u)} 0;color:${colorSeguro(t.colores.textoSuave, '#ccc')}}
li::before{content:counter(n);display:inline-flex;align-items:center;justify-content:center;width:${px(58 * u)};height:${px(58 * u)};border-radius:50%;border:${px(3 * u)} solid ${acento};color:${acento};font-weight:700;font-size:${px(28 * u)};flex:none}`
  const kicker = o.tipo === 'portada' ? 'TUTORIAL' : 'FIN'
  return (
    cabecera(ancho, alto, t, o.recursos ?? {}, fondoTema(t), estilos) +
    `<div class="c"><div class="t"><div class="k">${kicker}</div><h1>${escaparHtml(o.titulo)}</h1>${o.subtitulo ? `<p>${escaparHtml(o.subtitulo)}</p>` : ''}<div class="barra"></div></div>` +
    (listaPasos ? `<ol>${o.pasos!.map((p) => `<li>${escaparHtml(p)}</li>`).join('')}</ol>` : '') +
    `</div>` +
    (o.recursos?.logo ? `<img src="${o.recursos.logo}" style="position:absolute;left:50%;bottom:${px(70 * u)};transform:translateX(-50%);height:${px(80 * u)};max-width:${px(320 * u)};object-fit:contain">` : '') +
    pie()
  )
}
