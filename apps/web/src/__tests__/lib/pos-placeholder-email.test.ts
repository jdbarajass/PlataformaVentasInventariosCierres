import { describe, it, expect } from 'vitest'
import { POS_PLACEHOLDER_EMAIL, isPosPlaceholderEmail } from '@/lib/pos-placeholder-email'
import { BRAND } from '@/config/brand'

describe('correo de relleno de mostrador', () => {
  it('es el de la tienda (config/brand.ts)', () => {
    expect(POS_PLACEHOLDER_EMAIL).toBe(BRAND.posPlaceholderEmail)
    expect(POS_PLACEHOLDER_EMAIL.startsWith('mostrador@')).toBe(true)
  })
  it('reconoce el relleno de cualquier tienda (también las ventas viejas)', () => {
    expect(isPosPlaceholderEmail('mostrador@yjbmotocom.com')).toBe(true)
    expect(isPosPlaceholderEmail('mostrador@ybmotocom.com')).toBe(true)
    expect(isPosPlaceholderEmail(' Mostrador@YBMOTOCOM.com ')).toBe(true)
    expect(isPosPlaceholderEmail('cliente@gmail.com')).toBe(false)
    expect(isPosPlaceholderEmail(null)).toBe(false)
    expect(isPosPlaceholderEmail('')).toBe(false)
  })
})

import { customerLabel } from '@/lib/pos-placeholder-email'

describe('customerLabel', () => {
  it('nombre, correo real o "Cliente de mostrador"', () => {
    expect(customerLabel(' Ana ', 'mostrador@yjbmotocom.com')).toBe('Ana')
    expect(customerLabel(null, 'mostrador@ybmotocom.com')).toBe('Cliente de mostrador')
    expect(customerLabel('', 'mostrador@yjbmotocom.com')).toBe('Cliente de mostrador')
    expect(customerLabel(null, 'cliente@gmail.com')).toBe('cliente@gmail.com')
    expect(customerLabel(null, null)).toBe('Cliente de mostrador')
  })
})
