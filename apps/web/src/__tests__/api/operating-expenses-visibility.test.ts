import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { createSupabaseMock } from '../helpers/supabase-mock'

// Migración 00076: lo que el admin anota en Finanzas → Gastos no se ve en
// Ventas del Día; solo lo registrado desde Ventas del Día (o por un vendedor).

const getServiceSupabaseMock = vi.fn()
const createAuthenticatedClientMock = vi.fn()
const requireAuthMock = vi.fn()

vi.mock('@/lib/supabase', () => ({
  getServiceSupabase: () => getServiceSupabaseMock(),
  createAuthenticatedClient: (...args: any[]) => createAuthenticatedClientMock(...args),
}))
vi.mock('@/lib/auth-helpers', () => ({
  requireAuth: (...args: any[]) => requireAuthMock(...args),
}))
vi.mock('@/lib/audit', () => ({
  logAudit: vi.fn(() => Promise.resolve()),
}))

const ADMIN_AUTH = { success: true, user: { id: 'u1', email: 'admin@test.com', role: 'admin' }, token: 't' }
const SELLER_AUTH = { success: true, user: { id: 'u2', email: 'vendedor@test.com', role: 'seller' }, token: 't' }
const ACCOUNT_ID = '11111111-1111-1111-1111-111111111111'

function post(body: any) {
  return new NextRequest('http://localhost/api/operating-expenses', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}
const BASE = { description: 'Sueldo', amount_cents: 100_000, category: 'Otro' }

async function postAs(auth: any, body: any) {
  requireAuthMock.mockResolvedValue(auth)
  const { client, calls } = createSupabaseMock({}, { record_operating_expense: { data: { id: 'exp-1' }, error: null } })
  getServiceSupabaseMock.mockReturnValue(client)
  const { POST } = await import('@/app/api/operating-expenses/route')
  const res = await POST(post(body))
  return { res, args: calls['rpc.record_operating_expense'][0][0] }
}

describe('Gastos visibles en Ventas del Día (00076)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('el admin desde Ventas del Día lo deja visible', async () => {
    const { res, args } = await postAs(ADMIN_AUTH, { ...BASE, from_daily_sales: true })
    expect(res.status).toBe(201)
    expect(args.p_visible_in_daily_sales).toBe(true)
  })

  it('el admin desde Finanzas/Presupuesto lo deja oculto', async () => {
    const { res, args } = await postAs(ADMIN_AUTH, BASE)
    expect(res.status).toBe(201)
    expect(args.p_visible_in_daily_sales).toBe(false)
  })

  it('lo que registra un vendedor siempre se ve (aunque no venga de Ventas del Día)', async () => {
    const { res, args } = await postAs(SELLER_AUTH, BASE)
    expect(res.status).toBe(201)
    expect(args.p_visible_in_daily_sales).toBe(true)
  })

  it('GET con daily_sales=1 filtra por visible_in_daily_sales', async () => {
    requireAuthMock.mockResolvedValue(ADMIN_AUTH)
    const { client, calls } = createSupabaseMock({ operating_expenses: { data: [], error: null } })
    createAuthenticatedClientMock.mockReturnValue(client)
    const { GET } = await import('@/app/api/operating-expenses/route')
    const res = await GET(new NextRequest('http://localhost/api/operating-expenses?from=2026-12-01&to=2026-12-01&daily_sales=1'))
    expect(res.status).toBe(200)
    expect(calls['operating_expenses.eq']).toContainEqual(['visible_in_daily_sales', true])
  })

  it('GET sin el filtro (Finanzas, Presupuesto) no filtra por visibilidad', async () => {
    requireAuthMock.mockResolvedValue(ADMIN_AUTH)
    const { client, calls } = createSupabaseMock({ operating_expenses: { data: [], error: null } })
    createAuthenticatedClientMock.mockReturnValue(client)
    const { GET } = await import('@/app/api/operating-expenses/route')
    await GET(new NextRequest('http://localhost/api/operating-expenses?from=2026-12-01&to=2026-12-31'))
    expect(calls['operating_expenses.eq'] ?? []).not.toContainEqual(['visible_in_daily_sales', true])
  })

  it('al corregir el monto se conserva dónde se ve el gasto', async () => {
    requireAuthMock.mockResolvedValue(ADMIN_AUTH)
    const current = {
      id: 'exp-1', date: '2026-12-01', description: 'Sueldo', amount_cents: 100_000, category: 'Otro',
      account_id: ACCOUNT_ID, created_by: null, visible_in_daily_sales: false,
    }
    const { client, calls } = createSupabaseMock(
      {
        operating_expenses: { data: current, error: null },
        accounts: { data: { name: 'Efectivo', balance_cents: 10_000_000, payment_method: 'cash' }, error: null },
      },
      { record_operating_expense: { data: { ...current, id: 'exp-2', amount_cents: 150_000 }, error: null } }
    )
    getServiceSupabaseMock.mockReturnValue(client)
    const { PATCH } = await import('@/app/api/operating-expenses/[id]/route')
    const res = await PATCH(
      new NextRequest('http://localhost/api/operating-expenses/exp-1', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description: 'Sueldo', amount_cents: 150_000, category: 'Otro', account_id: ACCOUNT_ID }),
      }),
      { params: Promise.resolve({ id: 'exp-1' }) }
    )
    expect(res.status).toBe(200)
    expect(calls['rpc.record_operating_expense'][0][0]).toMatchObject({ p_visible_in_daily_sales: false })
  })
})
