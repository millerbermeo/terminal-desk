import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ResumenUso } from '@shared/core/uso'
import { DetalleUso } from '../src/renderer/components/BarraUso'

const base: ResumenUso = { dia: '2026-12-12', hoy: {}, total: { entrada: 0, salida: 0, llamadas: 0 }, ultimos7Dias: { entrada: 0, salida: 0, llamadas: 0 } }
const texto = (uso: ResumenUso, suscripcion: boolean): string => renderToString(<DetalleUso uso={uso} tokensSesion={0} suscripcion={suscripcion} />).replace(/<[^>]+>/g, ' ')

describe('detalle del consumo', () => {
  it('con suscripción no promete límites de la API que nunca llegan', () => {
    const t = texto({ ...base, plan: { cuenta: 'principal', semana: { porcentaje: 40 }, actualizado: Date.now() } }, true)
    expect(t).not.toContain('Límites de la API')
    expect(t).not.toContain('tras el primer mensaje')
    expect(t).toContain('no se factura')
  })

  it('con la API sí los explica', () => {
    expect(texto(base, false)).toContain('Límites de la API')
  })

  it('tras un fallo de la consulta del plan no dice que se consulta cada minuto', () => {
    const t = texto({ ...base, plan: { cuenta: 'principal', semana: { porcentaje: 40 }, actualizado: Date.now(), error: 'Demasiadas consultas: se reintenta en unos minutos.' } }, true)
    expect(t).toContain('Demasiadas consultas')
    expect(t).not.toContain('se consulta cada minuto')
  })
})
