// Montado vendido "Sin costo" (solo YBMOTOCOM, lib/montado-sin-costo.ts).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/admin-authorization', () => ({ verifyAdminAuthorization: vi.fn() }))
import { BRAND } from '@/config/brand'
import {
  MOUNTED_WITHOUT_COST_ENABLED, effectiveCostCents, isMountedWithoutCost, manualLineMissingCost, pendingMountedCostChoice,
} from '@/lib/montado-sin-costo'
import { resolveSale } from '@/lib/pos-sale'
import { buildIncomeStatement } from '@/lib/finance/income-statement'
import { expenseCategoryNote } from '@/lib/finance/expense-classes'

function fakeSupabase() {
  const product = { id: 'p1', title: 'CHAQUETA X', sku: 'CH', images: [], cost_cents: 70_000_00 }
  const chain: any = {
    select: () => chain,
    in: () => Promise.resolve({ data: [product], error: null }),
    eq: () => chain,
    single: () => Promise.resolve({ data: { pos_commission_rates: {} }, error: null }),
  }
  return { from: () => chain } as any
}

describe('montado sin costo — reglas', () => {
  it('sale de la marca de la tienda (YBMOTOCOM true, YJBMOTOCOM false)', () => {
    expect(MOUNTED_WITHOUT_COST_ENABLED).toBe(BRAND.allowMountedWithoutCost)
  })

  it('costo efectivo: solo un montado "Sin costo" queda en 0', () => {
    expect(effectiveCostCents({ is_mounted: true, without_cost: true, cost_cents: 500 }, true)).toBe(0)
    expect(effectiveCostCents({ is_mounted: true, without_cost: false, cost_cents: 500 }, true)).toBe(500)
    expect(effectiveCostCents({ is_mounted: false, without_cost: true, cost_cents: 500 }, true)).toBe(500)
    expect(effectiveCostCents({ is_mounted: true, without_cost: true, cost_cents: 500 }, false)).toBe(500)
  })

  it('pregunta en cada montado hasta que se escoja Con costo o Sin costo', () => {
    const lines = [
      { is_mounted: false, cost_cents: 1 },
      { is_mounted: true, without_cost: false, cost_cents: 1 },
      { is_mounted: true, cost_cents: 1 },
    ]
    expect(pendingMountedCostChoice(lines, true)).toBe(2)
    expect(pendingMountedCostChoice(lines.slice(0, 2), true)).toBe(-1)
    expect(pendingMountedCostChoice(lines, false)).toBe(-1) // YJBMOTOCOM no pregunta
  })

  it('fuera de catálogo: "Solo ganancia" no cuenta como costo olvidado; sin costo y sin escoger, sí', () => {
    const manual = { product_id: null, cost_cents: 0 }
    expect(manualLineMissingCost({ ...manual, is_mounted: true, without_cost: true }, true)).toBe(false)
    expect(manualLineMissingCost({ ...manual, is_mounted: true, without_cost: false }, true)).toBe(true)
    expect(manualLineMissingCost({ ...manual, is_mounted: false }, true)).toBe(true)
    expect(manualLineMissingCost({ ...manual, is_mounted: true, without_cost: true }, false)).toBe(true)
    expect(manualLineMissingCost({ product_id: null, cost_cents: 5_000_00 }, true)).toBe(false)
    expect(manualLineMissingCost({ product_id: 'p1', cost_cents: 0 }, true)).toBe(false)
  })

  it('reconoce una venta guardada "Sin costo" (montado con costo 0)', () => {
    expect(isMountedWithoutCost({ is_mounted: true, cost_cents: 0 }, true)).toBe(true)
    expect(isMountedWithoutCost({ is_mounted: true, cost_cents: 70_000_00 }, true)).toBe(false)
    expect(isMountedWithoutCost({ is_mounted: false, cost_cents: 0 }, true)).toBe(false)
    expect(isMountedWithoutCost({ is_mounted: true, cost_cents: 0 }, false)).toBe(false)
  })

  it.runIf(MOUNTED_WITHOUT_COST_ENABLED)('el aviso del gasto "Montado" dice que no se anote si se vendió sin costo', () => {
    expect(expenseCategoryNote('Montado')).toMatch(/Solo ganancia.*no anotes este gasto/)
  })
})

describe.skipIf(MOUNTED_WITHOUT_COST_ENABLED)('tienda sin "Sin costo" (YJBMOTOCOM)', () => {
  it('resolveSale rechaza "sin costo" aunque sea montado', async () => {
    await expect(
      resolveSale(fakeSupabase(), [{ product_id: 'p1', qty: 1, price_cents: 100_000_00, is_mounted: true, without_cost: true }], [
        { method: 'cash', amount_cents: 100_000_00 },
      ])
    ).rejects.toThrow(/Esta tienda no permite vender sin costo/)
  })
})

describe.runIf(MOUNTED_WITHOUT_COST_ENABLED)('resolveSale — montado sin costo', () => {
  it('guarda costo 0 en el montado "Sin costo" del catálogo y fuera de catálogo; el resto con su costo', async () => {
    const { resolvedItems, total_cents } = await resolveSale(
      fakeSupabase(),
      [
        { product_id: 'p1', qty: 1, price_cents: 30_000_00, is_mounted: true, without_cost: true },
        { product_id: null, manual_title: 'CHAQUETA DE OTRO LOCAL', qty: 1, price_cents: 30_000_00, is_mounted: true, without_cost: true },
        { product_id: 'p1', qty: 1, price_cents: 100_000_00, is_mounted: true, without_cost: false },
        { product_id: 'p1', qty: 1, price_cents: 100_000_00 },
      ],
      [{ method: 'cash', amount_cents: 260_000_00 }]
    )
    expect(resolvedItems.map((i) => i.cost_cents)).toEqual([0, 0, 70_000_00, 70_000_00])
    expect(total_cents).toBe(260_000_00)
  })

  it('rechaza "sin costo" en un producto que no es montado', async () => {
    await expect(
      resolveSale(fakeSupabase(), [{ product_id: 'p1', qty: 1, price_cents: 100_000_00, without_cost: true }], [
        { method: 'cash', amount_cents: 100_000_00 },
      ])
    ).rejects.toThrow(/Solo un producto montado se puede vender sin costo/)
  })
})

describe.runIf(MOUNTED_WITHOUT_COST_ENABLED)('Finanzas — el montado "Sin costo" suma toda su venta a la utilidad y no sale como costo olvidado', () => {
  it('ejemplo de la tienda: cliente paga $100.000, al otro local $70.000, se anota $30.000 sin costo', () => {
    const s = buildIncomeStatement({
      orders: [
        {
          total_cents: 30_000_00,
          discount_cents: 0,
          order_items: [{ qty: 1, price_cents: 30_000_00, total_cents: 30_000_00, cost_cents: 0, discount_cents: 0, is_mounted: true }],
          payments: [],
        },
      ],
      expenses: [],
      fixed: null,
      daysInMonth: 30,
      daysElapsed: 30,
    } as any)
    expect(s.grossProfit).toBe(30_000_00)
    expect(s.itemsWithoutCost.lines).toBe(0)
  })
})

describe.runIf(MOUNTED_WITHOUT_COST_ENABLED)('POST /api/pos/sales — ítem fuera de catálogo montado "Sin costo"', () => {
  beforeEach(() => {
    vi.resetModules()
  })

  function request(body: any) {
    return new NextRequest('http://localhost/api/pos/sales', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  }

  it('no exige costo si es montado y "Sin costo"; sí si no es montado', async () => {
    const resolveSaleMock = vi.fn().mockRejectedValue(new Error('detener aquí'))
    vi.doMock('@/lib/supabase', () => ({ getServiceSupabase: () => ({}), createAuthenticatedClient: () => ({}) }))
    vi.doMock('@/lib/auth-helpers', () => ({
      requireAuth: () => Promise.resolve({ success: true, user: { id: 'u1', email: 'v@test.com', role: 'seller' }, token: 't' }),
    }))
    vi.doMock('@/lib/pos-sale', () => ({ resolveSale: resolveSaleMock, isPosRuleError: () => false }))
    vi.doMock('@/lib/audit', () => ({ logAudit: vi.fn(() => Promise.resolve()) }))
    const { POST } = await import('@/app/api/pos/sales/route')
    const item = { product_id: null, manual_title: 'CHAQUETA', qty: 1, price_cents: 30_000_00 }
    const payments = [{ method: 'cash', amount_cents: 30_000_00 }]

    const ok = await POST(request({ items: [{ ...item, is_mounted: true, without_cost: true }], payments }))
    expect(ok.status).not.toBe(400)
    expect(resolveSaleMock).toHaveBeenCalledTimes(1)
    expect(resolveSaleMock.mock.calls[0][1][0]).toMatchObject({ is_mounted: true, without_cost: true })

    const bad = await POST(request({ items: [{ ...item, without_cost: true }], payments }))
    expect(bad.status).toBe(400)
    expect((await bad.json()).error).toMatch(/necesitan su costo/)
  })
})
