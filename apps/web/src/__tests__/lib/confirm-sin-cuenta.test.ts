import { describe, it, expect, vi, afterEach } from 'vitest'
import { confirmSinCuenta, mensajeSinCuenta } from '@/lib/confirm-sin-cuenta'

describe('confirmSinCuenta', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('con cuenta escogida sigue sin preguntar', () => {
    const spy = vi.spyOn(window, 'confirm')
    expect(confirmSinCuenta('11111111-1111-1111-1111-111111111111')).toBe(true)
    expect(spy).not.toHaveBeenCalled()
  })

  it('sin cuenta pregunta y sigue si el usuario acepta', () => {
    const spy = vi.spyOn(window, 'confirm').mockReturnValue(true)
    expect(confirmSinCuenta('')).toBe(true)
    expect(spy).toHaveBeenCalledWith(mensajeSinCuenta('sale'))
  })

  it('sin cuenta no sigue si el usuario cancela (para escoger la cuenta)', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    expect(confirmSinCuenta(null)).toBe(false)
    expect(confirmSinCuenta(undefined)).toBe(false)
  })

  it('el aviso dice si la plata sale o entra', () => {
    expect(mensajeSinCuenta('sale')).toContain('no se descuenta de ningún saldo')
    expect(mensajeSinCuenta('entra')).toContain('no se suma a ningún saldo')
    const spy = vi.spyOn(window, 'confirm').mockReturnValue(true)
    confirmSinCuenta('', 'entra')
    expect(spy).toHaveBeenCalledWith(mensajeSinCuenta('entra'))
  })
})
