import { describe, it, expect, vi, afterEach } from 'vitest'
import { shiftDateStr, formatBogotaDateLong, bogotaDateStr } from '@/lib/bogota-time'

// Flechas de día anterior / siguiente de Ventas del Día.
describe('shiftDateStr', () => {
  it('va al día anterior y al siguiente', () => {
    expect(shiftDateStr('2026-11-29', -1)).toBe('2026-11-28')
    expect(shiftDateStr('2026-11-29', 1)).toBe('2026-11-30')
    expect(shiftDateStr('2026-11-29', -2)).toBe('2026-11-27')
  })

  it('cruza meses, años y años bisiestos', () => {
    expect(shiftDateStr('2026-12-01', -1)).toBe('2026-11-30')
    expect(shiftDateStr('2026-12-31', 1)).toBe('2027-01-01')
    expect(shiftDateStr('2027-01-01', -1)).toBe('2026-12-31')
    expect(shiftDateStr('2028-03-01', -1)).toBe('2028-02-29')
    expect(shiftDateStr('2027-03-01', -1)).toBe('2027-02-28')
  })

  it('30 clics seguidos hacia atrás dan exactamente 30 días', () => {
    let d = '2026-11-29'
    for (let i = 0; i < 30; i++) d = shiftDateStr(d, -1)!
    expect(d).toBe('2026-10-30')
  })

  it('rechaza textos que no son una fecha', () => {
    expect(shiftDateStr('', -1)).toBeNull()
    expect(shiftDateStr('2026-11', -1)).toBeNull()
    expect(shiftDateStr('2026-02-31', 1)).toBeNull()
  })
})

describe('fechas en hora de Bogotá, a cualquier hora', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('a las 11:30 p. m. de Bogotá "hoy" sigue siendo ese día (en UTC ya es el siguiente)', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-30T04:30:00Z')) // 29-nov 11:30 p. m. en Bogotá
    const hoy = bogotaDateStr(new Date())
    expect(hoy).toBe('2026-11-29')
    expect(shiftDateStr(hoy, -1)).toBe('2026-11-28')
  })

  it('muestra el día de la semana correcto', () => {
    expect(formatBogotaDateLong('2026-11-29')).toBe('domingo, 29 de noviembre de 2026')
    expect(formatBogotaDateLong('2026-11-28')).toBe('sábado, 28 de noviembre de 2026')
  })
})
