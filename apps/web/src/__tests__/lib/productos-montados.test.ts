// Productos montados (migración 00075): la marca viaja de la venta a la base
// (resolveSale) y los reportes la filtran y la agrupan (lib/sales-lines.ts).
import { describe, it, expect, vi } from 'vitest'

// pos-sale importa la verificación de admin, que crea el cliente de Supabase.
vi.mock('@/lib/admin-authorization', () => ({ verifyAdminAuthorization: vi.fn() }))
import { resolveSale } from '@/lib/pos-sale'
import {
  EMPTY_FILTERS, describeFilters, filterLines, groupByProduct, hasActiveFilters, sumLines, toOrderLines,
  type SaleLineOrder,
} from '@/lib/sales-lines'

// Supabase mínimo: un producto del catálogo y sin comisiones configuradas.
function fakeSupabase() {
  const product = { id: 'p1', title: 'CASCO X', sku: 'CX', images: [], cost_cents: 100_00 }
  const chain: any = {
    select: () => chain,
    in: () => Promise.resolve({ data: [product], error: null }),
    eq: () => chain,
    single: () => Promise.resolve({ data: { pos_commission_rates: {} }, error: null }),
  }
  return { from: () => chain } as any
}

describe('resolveSale — productos montados', () => {
  it('guarda is_mounted en ítems del catálogo y fuera de catálogo; sin marca queda en false', async () => {
    const { resolvedItems } = await resolveSale(
      fakeSupabase(),
      [
        { product_id: 'p1', qty: 1, price_cents: 200_00, is_mounted: true },
        { product_id: null, manual_title: 'CASCO DE OTRA TIENDA', manual_cost_cents: 150_00, qty: 1, price_cents: 180_00, is_mounted: true },
        { product_id: 'p1', qty: 1, price_cents: 200_00 },
      ],
      [{ method: 'cash', amount_cents: 580_00 }]
    )
    expect(resolvedItems.map((i) => i.is_mounted)).toEqual([true, true, false])
  })
})

const order = (over: Partial<SaleLineOrder> = {}): SaleLineOrder => ({
  id: 'o1', order_number: 'YJBM-1', created_at: '2026-12-01T15:00:00Z', customer_name: null,
  seller_id: 's1', seller: { id: 's1', name: 'Ana', email: 'a@x.com' },
  payments: [{ method: 'cash' }],
  order_items: [
    { id: 'i1', product_id: 'p1', product_title: 'CASCO X', product_talla: 'M', qty: 1, price_cents: 300_00, discount_cents: 0, total_cents: 300_00, cost_cents: 200_00, is_mounted: true, product: { category: { name: 'Cascos' } } },
    { id: 'i2', product_id: 'p1', product_title: 'CASCO X', product_talla: 'M', qty: 2, price_cents: 350_00, discount_cents: 0, total_cents: 700_00, cost_cents: 200_00, is_mounted: false, product: { category: { name: 'Cascos' } } },
    // Sin la columna (antes de correr la 00075): se toma como no montado.
    { id: 'i3', product_id: null, product_title: 'LAVADO', product_talla: null, qty: 1, price_cents: 20_00, discount_cents: 0, total_cents: 20_00, cost_cents: 5_00, product: null },
  ],
  ...over,
})

describe('sales-lines — filtro y agrupación de montados', () => {
  const lines = toOrderLines(order())

  it('marca cada línea; sin la columna queda como no montado', () => {
    expect(lines.map((l) => l.is_mounted)).toEqual([true, false, false])
  })

  it('montados + sin montados = total', () => {
    const m = filterLines(lines, { ...EMPTY_FILTERS, mounted: 'mounted' })
    const n = filterLines(lines, { ...EMPTY_FILTERS, mounted: 'not_mounted' })
    expect(m.map((l) => l.id)).toEqual(['i1'])
    expect(n.map((l) => l.id)).toEqual(['i2', 'i3'])
    expect(sumLines(m).total_cents + sumLines(n).total_cents).toBe(sumLines(lines).total_cents)
  })

  it('se combina con los demás filtros', () => {
    expect(filterLines(lines, { ...EMPTY_FILTERS, mounted: 'not_mounted', kind: 'catalog' }).map((l) => l.id)).toEqual(['i2'])
  })

  it('cuenta como filtro activo y se describe para el Excel', () => {
    expect(hasActiveFilters(EMPTY_FILTERS)).toBe(false)
    expect(hasActiveFilters({ ...EMPTY_FILTERS, mounted: 'mounted' })).toBe(true)
    expect(describeFilters({ ...EMPTY_FILTERS, mounted: 'mounted' })).toBe('solo montados')
  })

  it('"Por producto" separa el mismo producto montado y sin montar', () => {
    const groups = groupByProduct(lines.filter((l) => l.product_title === 'CASCO X'))
    expect(groups).toHaveLength(2)
    expect(groups.find((g) => g.is_mounted)?.qty).toBe(1)
    expect(groups.find((g) => !g.is_mounted)?.qty).toBe(2)
  })
})
