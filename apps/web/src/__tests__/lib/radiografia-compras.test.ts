import { describe, it, expect } from 'vitest'
import {
  buildRadiografiaCompras, normalizeTalla, compareTallas, SIN_TALLA,
  type RxProduct, type RxVariant, type RxSaleItem,
} from '@/lib/reports/radiografia-compras'

// Radiografía del negocio, Fase 1 (docs/RADIOGRAFIA_NEGOCIO.md).

const P = (id: string, title: string, stock: number | null, extra: Partial<RxProduct> = {}): RxProduct => ({
  id, title, category: 'Cat', stock_qty: stock, deleted: false, ...extra,
})
const item = (product_id: string | null, qty: number, total: number, unitCost: number | null, talla: string | null = null, variant_id: string | null = null): RxSaleItem => ({
  product_id, variant_id, talla, title: product_id || 'Manual', qty, total_cents: total, cost_cents: unitCost,
})

// Ventas de catálogo: 1.000.000 en total.
//   casco  500.000 (50 %) → A
//   guante 250.000 (75 %) → A
//   chaqueta 120.000 (87 %) → A (cruza el 80 %: queda en A)
//   botas 80.000 (95 %) → B
//   lamina 30.000 (98 %) → C
//   borrado 20.000 (100 %) → C
const products: RxProduct[] = [
  P('casco', 'CASCO X', 999),
  P('guante', 'GUANTE Y', 0),
  P('chaqueta', 'CHAQUETA Z', 0),
  P('botas', 'BOTAS W', 4),
  P('lamina', 'LAMINA V', 50),
  P('borrado', 'VIEJO', 3, { deleted: true }),
  P('quieto', 'SIN VENTAS', 7),
]
const variants: RxVariant[] = [
  { id: 'c-m', product_id: 'casco', talla: 'M', stock_qty: 3 },
  { id: 'c-l', product_id: 'casco', talla: 'L', stock_qty: 0 },
  { id: 'c-xl', product_id: 'casco', talla: 'xl', stock_qty: 7 },
  { id: 'ch-s', product_id: 'chaqueta', talla: 'S', stock_qty: 0 },
  { id: 'q-m', product_id: 'quieto', talla: 'M', stock_qty: 5 },
  { id: 'b-m', product_id: 'borrado', talla: 'M', stock_qty: 9 },
]
const items: RxSaleItem[] = [
  item('casco', 2, 200_000, 60_000, 'M', 'c-m'),
  item('casco', 3, 300_000, 60_000, 'L', 'c-l'),
  item('guante', 10, 250_000, 20_000),
  item('chaqueta', 1, 120_000, 50_000, null, 'ch-s'), // talla solo por la variante
  item('botas', 2, 80_000, 38_000),
  item('lamina', 3, 30_000, 0), // sin costo registrado
  item('borrado', 1, 20_000, 5_000, 'M'),
  item(null, 2, 40_000, 0), // fuera de catálogo
]

const r = buildRadiografiaCompras({ products, variants, items, rangeDays: 30 })
const byId = (id: string) => r.products.find((p) => p.id === id)!

describe('buildRadiografiaCompras — totales y ABC', () => {
  it('totales de catálogo y fuera de catálogo aparte', () => {
    expect(r.totals.catalogSales).toBe(1_000_000)
    // costo: 5×60.000 + 10×20.000 + 50.000 + 2×38.000 + 0 + 5.000
    expect(r.totals.catalogCost).toBe(300_000 + 200_000 + 50_000 + 76_000 + 5_000)
    expect(r.totals.catalogProfit).toBe(1_000_000 - 631_000)
    expect(r.totals.catalogMargin).toBeCloseTo(0.369)
    expect(r.totals.offCatalogSales).toBe(40_000)
    expect(r.totals.offCatalogUnits).toBe(2)
    expect(r.totals.productsSold).toBe(6)
  })

  it('orden por venta y clases (el que cruza el 80 % queda en A)', () => {
    expect(r.products.map((p) => p.id)).toEqual(['casco', 'guante', 'chaqueta', 'botas', 'lamina', 'borrado'])
    expect(r.products.map((p) => p.abc)).toEqual(['A', 'A', 'A', 'B', 'C', 'C'])
    expect(byId('chaqueta').cumShare).toBeCloseTo(0.87)
    expect(byId('borrado').cumShare).toBeCloseTo(1)
  })

  it('resumen ABC suma el 100 %', () => {
    const [a, b, c] = r.abc
    expect([a.products, b.products, c.products]).toEqual([3, 1, 2])
    expect(a.sales + b.sales + c.sales).toBe(1_000_000)
    expect(a.share + b.share + c.share).toBeCloseTo(1)
    expect(a.share).toBeCloseTo(0.87)
  })

  it('un producto sin ventas no entra a la tabla', () => {
    expect(r.products.find((p) => p.id === 'quieto')).toBeUndefined()
  })
})

describe('buildRadiografiaCompras — stock y alertas', () => {
  it('stock por tallas (no el del producto) y borrado sin stock', () => {
    expect(byId('casco').stock).toBe(10) // 3 + 0 + 7, no 999
    expect(byId('casco').hasVariants).toBe(true)
    expect(byId('guante').stock).toBe(0)
    expect(byId('borrado').stock).toBeNull()
    expect(byId('borrado').deleted).toBe(true)
  })

  it('agotados importantes: A/B en 0, ordenados por venta', () => {
    expect(r.soldOut.map((p) => p.id)).toEqual(['guante', 'chaqueta'])
  })

  it('talla agotada que se vendió (producto con stock)', () => {
    expect(r.tallaSoldOut.map((p) => p.id)).toEqual(['casco'])
    expect(byId('casco').soldOutTallas).toEqual(['L'])
    // chaqueta está agotada entera: va en soldOut, no aquí
    expect(byId('chaqueta').soldOutTallas).toEqual(['S'])
  })

  it('ritmo y días que dura el stock', () => {
    // casco: 5 und en 30 días → 10 de stock dura 60 días
    expect(byId('casco').perWeek).toBeCloseTo((5 / 30) * 7)
    expect(byId('casco').coverageDays).toBeCloseTo(60)
    // botas: 2 und en 30 días, stock 4 → 60 días; sin stock → null
    expect(byId('botas').coverageDays).toBeCloseTo(60)
    expect(byId('guante').coverageDays).toBeNull()
  })

  it('por agotarse: A/B con ≤ 15 días', () => {
    const fast = buildRadiografiaCompras({ products, variants, items, rangeDays: 5 })
    // con 5 días: casco 10 ÷ (5/5) = 10 días; botas 4 ÷ (2/5) = 10 días
    expect(fast.runningOut.map((p) => p.id).sort()).toEqual(['botas', 'casco'])
    expect(r.runningOut).toEqual([])
  })

  it('margen bajo: A/B 10 puntos por debajo de la tienda; los sin costo no entran', () => {
    // tienda 36,9 %; botas 5 %; guante 20 % (≤ 26,9 %); casco 40 %; chaqueta 58,3 %
    expect(r.lowMargin.map((p) => p.id)).toEqual(['botas', 'guante'])
    expect(r.withoutCost.map((p) => p.id)).toEqual(['lamina'])
    expect(byId('lamina').unitsWithoutCost).toBe(3)
  })
})

describe('buildRadiografiaCompras — curva de tallas', () => {
  it('vendido por talla de productos vivos y stock de todos los vivos con tallas', () => {
    const rows = Object.fromEntries(r.tallaCurve.map((c) => [c.talla, c]))
    // vendidas: M 2 (casco), L 3 (casco), S 1 (chaqueta); el borrado no cuenta
    expect(rows.M.sold).toBe(2)
    expect(rows.L.sold).toBe(3)
    expect(rows.S.sold).toBe(1)
    // stock: M 3 (casco) + 5 (quieto, sin ventas) — el borrado no; XL 7
    expect(rows.M.stock).toBe(8)
    expect(rows.XL.stock).toBe(7)
    expect(rows.L.stock).toBe(0)
    expect(r.tallaCurve.map((c) => c.talla)).toEqual(['S', 'M', 'L', 'XL'])
    expect(rows.L.soldShare).toBeCloseTo(0.5)
    expect(rows.M.stockShare).toBeCloseTo(8 / 15)
  })
})

describe('casos borde', () => {
  it('sin ventas', () => {
    const e = buildRadiografiaCompras({ products, variants, items: [], rangeDays: 30 })
    expect(e.totals.catalogSales).toBe(0)
    expect(e.totals.catalogMargin).toBeNull()
    expect(e.products).toEqual([])
    expect(e.lowMargin).toEqual([])
    expect(e.abc.every((c) => c.products === 0 && c.share === 0)).toBe(true)
    // la curva sigue mostrando el stock de hoy
    expect(e.tallaCurve.find((c) => c.talla === 'M')!.stock).toBe(8)
  })

  it('solo fuera de catálogo', () => {
    const e = buildRadiografiaCompras({ products: [], variants: [], items: [item(null, 1, 5_000, 0)], rangeDays: 0 })
    expect(e.rangeDays).toBe(1)
    expect(e.totals.productsSold).toBe(0)
    expect(e.totals.offCatalogSales).toBe(5_000)
  })

  it('producto de la venta que ya no existe en la tabla cuenta como borrado', () => {
    const e = buildRadiografiaCompras({ products: [], variants: [], items: [item('fantasma', 1, 5_000, 1_000)], rangeDays: 30 })
    expect(e.products[0].deleted).toBe(true)
    expect(e.products[0].stock).toBeNull()
    expect(e.soldOut).toEqual([])
  })
})

describe('tallas', () => {
  it('normaliza', () => {
    expect(normalizeTalla(' xl ')).toBe('XL')
    expect(normalizeTalla('XXL')).toBe('2XL')
    expect(normalizeTalla(null)).toBe(SIN_TALLA)
    expect(normalizeTalla('')).toBe(SIN_TALLA)
  })
  it('ordena como la app y deja lo raro al final', () => {
    const list = ['2XL', 'Sin talla', 'M', '40', 'XS', '38', 'N/A', 'L']
    expect(list.sort(compareTallas)).toEqual(['XS', 'M', 'L', '2XL', 'N/A', '38', '40', 'Sin talla'])
  })
})
