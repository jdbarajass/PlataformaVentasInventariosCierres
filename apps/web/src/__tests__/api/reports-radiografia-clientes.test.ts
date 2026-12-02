import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import { createSupabaseMock } from '../helpers/supabase-mock'

// GET /api/reports/radiografia-clientes (Radiografía del negocio, Fase 3).

const getServiceSupabaseMock = vi.fn()
const requireAuthMock = vi.fn()

vi.mock('@/lib/supabase', () => ({
  getServiceSupabase: () => getServiceSupabaseMock(),
}))
vi.mock('@/lib/auth-helpers', () => ({
  requireAuth: (...args: any[]) => requireAuthMock(...args),
}))

const ADMIN_AUTH = { success: true, user: { id: 'u1', email: 'admin@test.com', role: 'admin' }, token: 't' }

async function call(query: string, tables: Record<string, any> = {}) {
  const { client, calls } = createSupabaseMock(tables)
  getServiceSupabaseMock.mockReturnValue(client)
  const { GET } = await import('@/app/api/reports/radiografia-clientes/route')
  const res = await GET(new NextRequest(`http://localhost/api/reports/radiografia-clientes${query}`))
  return { res, json: await res.json(), calls }
}

describe('GET /api/reports/radiografia-clientes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    requireAuthMock.mockResolvedValue(ADMIN_AUTH)
  })

  it('exige rol admin (muestra datos de contacto)', async () => {
    requireAuthMock.mockResolvedValue({ success: false, response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) })
    const { res } = await call('?from=2026-11-01&to=2026-11-30')
    expect(res.status).toBe(403)
    expect(requireAuthMock.mock.calls[0][1]).toEqual(['admin'])
  })

  it.each([
    ['', 'sin fechas'],
    ['?from=2026-04-31&to=2026-05-01', 'día que no existe'],
    ['?from=2026-12-01&to=2026-11-01', 'desde > hasta'],
    ['?from=2025-01-01&to=2026-11-30', 'más de 366 días'],
  ])('400 con %s (%s)', async (q) => {
    const { res } = await call(q)
    expect(res.status).toBe(400)
    expect(getServiceSupabaseMock).not.toHaveBeenCalled()
  })

  it('arma clientes con la cédula de metadata y el nombre del vendedor', async () => {
    const { res, json, calls } = await call('?from=2026-11-01&to=2026-11-30', {
      orders: {
        data: [{
          id: 'o1', order_number: 'YJB-20261110-001', created_at: '2026-11-10T20:00:00Z', channel: 'pos', total_cents: 100_000, customer_name: 'Ana', customer_phone: null,
          customer_email: 'mostrador@yjbmotocom.com', user_id: null, metadata: { customer_id_number: '1098765432' }, seller_id: 's1', seller: { name: 'José', email: 'j@x.com' },
        }],
        error: null,
      },
      order_items: { data: [{ order_id: 'o1', product_id: 'p1', product_title: 'CASCO', qty: 1, product: { category: { name: 'Cascos' } } }], error: null },
    })
    expect(res.status).toBe(200)
    expect(json.data.capture).toMatchObject({ posOrders: 1, posIdentified: 1 })
    expect(json.data.capture.bySeller[0]).toMatchObject({ seller_name: 'José', identified: 1 })
    expect(json.data.topCustomers[0]).toMatchObject({ name: 'Ana', cedula: '1098765432', email: null })
    expect(calls['orders.eq']).toContainEqual(['payment_status', 'paid'])
    expect(calls['order_items.eq']).toContainEqual(['orders.payment_status', 'paid'])
    expect(calls['order_items.gte'][0][1]).toMatch(/^2026-11-01T05:00:00/)
  })

  it('500 si la base falla', async () => {
    const { res } = await call('?from=2026-11-01&to=2026-11-30', { orders: { data: null, error: { message: 'boom' } } })
    expect(res.status).toBe(500)
  })
})
