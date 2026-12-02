import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import { createSupabaseMock } from '../helpers/supabase-mock'

// GET /api/reports/radiografia (Radiografía del negocio, Fase 1).

const getServiceSupabaseMock = vi.fn()
const requireAuthMock = vi.fn()

vi.mock('@/lib/supabase', () => ({
  getServiceSupabase: () => getServiceSupabaseMock(),
}))
vi.mock('@/lib/auth-helpers', () => ({
  requireAuth: (...args: any[]) => requireAuthMock(...args),
}))

const ADMIN_AUTH = { success: true, user: { id: 'u1', email: 'admin@test.com', role: 'admin' }, token: 't' }

function get(query: string) {
  return new NextRequest(`http://localhost/api/reports/radiografia${query}`)
}

async function call(query: string, tables: Record<string, any> = {}) {
  const { client, calls } = createSupabaseMock(tables)
  getServiceSupabaseMock.mockReturnValue(client)
  const { GET } = await import('@/app/api/reports/radiografia/route')
  const res = await GET(get(query))
  return { res, json: await res.json(), calls }
}

describe('GET /api/reports/radiografia', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    requireAuthMock.mockResolvedValue(ADMIN_AUTH)
  })

  it('exige rol admin', async () => {
    requireAuthMock.mockResolvedValue({ success: false, response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) })
    const { res } = await call('?from=2026-11-01&to=2026-11-30')
    expect(res.status).toBe(403)
    expect(requireAuthMock.mock.calls[0][1]).toEqual(['admin'])
  })

  it.each([
    ['', 'sin fechas'],
    ['?from=2026-11-31&to=2026-12-01', 'día que no existe'],
    ['?from=2026-12-01&to=2026-11-01', 'desde > hasta'],
    ['?from=2025-01-01&to=2026-11-30', 'más de 366 días'],
  ])('400 con %s (%s)', async (q) => {
    const { res } = await call(q)
    expect(res.status).toBe(400)
    expect(getServiceSupabaseMock).not.toHaveBeenCalled()
  })

  it('calcula con los datos y solo ventas pagadas del rango', async () => {
    const { res, json, calls } = await call('?from=2026-11-01&to=2026-11-30', {
      products: { data: [{ id: 'p1', title: 'CASCO', stock_qty: 0, deleted_at: null, categories: { name: 'Cascos' } }], error: null },
      product_variants: { data: [{ id: 'v1', product_id: 'p1', talla: 'M', stock_qty: 2 }], error: null },
      order_items: {
        data: [{ product_id: 'p1', variant_id: 'v1', product_talla: 'M', product_title: 'CASCO', qty: 2, total_cents: 200_000, cost_cents: 60_000 }],
        error: null,
      },
    })
    expect(res.status).toBe(200)
    expect(json.data.from).toBe('2026-11-01')
    expect(json.data.rangeDays).toBe(30)
    expect(json.data.totals.catalogSales).toBe(200_000)
    expect(json.data.products[0]).toMatchObject({ id: 'p1', abc: 'A', stock: 2, category: 'Cascos', profit: 80_000 })
    expect(calls['order_items.eq']).toContainEqual(['orders.payment_status', 'paid'])
    // Límites en hora de Bogotá (05:00 UTC)
    expect(calls['order_items.gte'][0][1]).toMatch(/^2026-11-01T05:00:00/)
    expect(calls['order_items.lt'][0][1]).toMatch(/^2026-12-01T05:00:00/)
  })

  it('500 si la base falla', async () => {
    const { res } = await call('?from=2026-11-01&to=2026-11-30', { products: { data: null, error: { message: 'boom' } } })
    expect(res.status).toBe(500)
  })
})
