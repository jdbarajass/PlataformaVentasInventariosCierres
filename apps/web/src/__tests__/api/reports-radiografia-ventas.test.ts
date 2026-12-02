import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import { createSupabaseMock } from '../helpers/supabase-mock'

// GET /api/reports/radiografia-ventas (Radiografía del negocio, Fase 2).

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
  const { GET } = await import('@/app/api/reports/radiografia-ventas/route')
  const res = await GET(new NextRequest(`http://localhost/api/reports/radiografia-ventas${query}`))
  return { res, json: await res.json(), calls }
}

describe('GET /api/reports/radiografia-ventas', () => {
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
    ['?from=2026-02-30&to=2026-03-01', 'día que no existe'],
    ['?from=2026-12-01&to=2026-11-01', 'desde > hasta'],
    ['?from=2025-01-01&to=2026-11-30', 'más de 366 días'],
  ])('400 con %s (%s)', async (q) => {
    const { res } = await call(q)
    expect(res.status).toBe(400)
    expect(getServiceSupabaseMock).not.toHaveBeenCalled()
  })

  it('pide los tres periodos, solo pagadas, y calcula hora de Bogotá', async () => {
    // El mock devuelve la misma orden para los tres periodos; cada uno la filtra por su rango.
    const { res, json, calls } = await call('?from=2026-11-01&to=2026-11-30', {
      orders: { data: [{ created_at: '2026-11-10T20:30:00Z', total_cents: 100_000, order_items: [{ qty: 2, cost_cents: 20_000 }] }], error: null },
      colombian_holidays: { data: [{ holiday_date: '2026-11-02' }, { holiday_date: '2026-11-16' }], error: null },
    })
    expect(res.status).toBe(200)
    expect(json.data.current).toMatchObject({ from: '2026-11-01', to: '2026-11-30', sales: 100_000, orders: 1, profit: 60_000 })
    // 20:30 UTC = 15:30 en Bogotá, un martes
    expect(json.data.best).toMatchObject({ hour: 15, weekday: 1 })
    expect(json.data.previous.sales).toBe(0)
    expect(json.data.holidaysInRange).toBe(2)
    expect(calls['orders.eq'].every((c: any[]) => c[0] === 'payment_status' && c[1] === 'paid')).toBe(true)
    const gte = calls['orders.gte'].map((c: any[]) => c[1])
    expect(gte).toEqual(expect.arrayContaining([
      expect.stringMatching(/^2026-11-01T05:00:00/), // actual
      expect.stringMatching(/^2026-10-02T05:00:00/), // 30 días antes
      expect.stringMatching(/^2025-11-01T05:00:00/), // año pasado
    ]))
  })

  it('500 si la base falla', async () => {
    const { res } = await call('?from=2026-11-01&to=2026-11-30', { orders: { data: null, error: { message: 'boom' } } })
    expect(res.status).toBe(500)
  })
})
