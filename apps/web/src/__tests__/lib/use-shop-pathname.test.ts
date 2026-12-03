// Vercel regenera la portada con la ruta "/index"; el navegador ve "/".
// Si no se igualan, "Inicio" sale marcado solo en el navegador (error #418).
import { describe, it, expect } from 'vitest'
import { normalizeShopPathname } from '@/lib/use-shop-pathname'

describe('normalizeShopPathname', () => {
  it('trata "/index" y la ruta vacía como la portada', () => {
    expect(normalizeShopPathname('/index')).toBe('/')
    expect(normalizeShopPathname(null)).toBe('/')
    expect(normalizeShopPathname('')).toBe('/')
  })

  it('deja igual las demás rutas', () => {
    expect(normalizeShopPathname('/')).toBe('/')
    expect(normalizeShopPathname('/productos')).toBe('/productos')
    expect(normalizeShopPathname('/categoria/index')).toBe('/categoria/index')
  })
})
