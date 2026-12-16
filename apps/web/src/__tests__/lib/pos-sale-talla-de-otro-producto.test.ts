import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/admin-authorization', () => ({ verifyAdminAuthorization: vi.fn() }))

import { resolveSale } from '@/lib/pos-sale'

const P1 = '11111111-1111-1111-1111-111111111111'
const P2 = '22222222-2222-2222-2222-222222222222'
const V_DE_P2 = '33333333-3333-3333-3333-333333333333'

// Supabase de mentira: products y product_variants con .select().in().
function fakeSupabase() {
  const tablas: Record<string, any[]> = {
    products: [{ id: P1, title: 'CASCO ICH', sku: null, images: [], cost_cents: 100 }],
    product_variants: [{ id: V_DE_P2, product_id: P2, talla: 'M', cost_cents: 100, stock_qty: 3 }],
    store_settings: [{ pos_commission_rates: {} }],
  }
  return {
    from: (t: string) => ({
      select: () => ({
        in: async () => ({ data: tablas[t], error: null }),
        eq: () => ({ single: async () => ({ data: tablas[t][0], error: null }) }),
      }),
    }),
  } as any
}

describe('resolveSale — la talla debe ser del producto', () => {
  it('rechaza la talla de otro producto (el descuento iría al producto equivocado)', async () => {
    await expect(
      resolveSale(fakeSupabase(), [{ product_id: P1, variant_id: V_DE_P2, qty: 1, price_cents: 1000 }], [
        { method: 'cash', amount_cents: 1000 },
      ])
    ).rejects.toThrow(/no encontrada/)
  })
})
