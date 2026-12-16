import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

// Revisión de inventario 2026-12-16 (migración 00078):
// - Cambios va por la función atómica exchange_inventory (antes leía y
//   escribía el stock desde el servidor y podía pisar una venta).
// - PUT de una talla no cambia la cantidad (solo adjust_inventory lo hace).
// - Una venta no acepta la talla de otro producto.

const requireAuthMock = vi.fn()
const rpcMock = vi.fn()
const updateMock = vi.fn()

vi.mock('@/lib/supabase', () => ({
  getServiceSupabase: () => ({ rpc: (...args: any[]) => rpcMock(...args) }),
  createAuthenticatedClient: () => ({
    from: () => ({
      update: (payload: any) => {
        updateMock(payload)
        return { eq: () => ({ select: () => ({ single: async () => ({ data: { id: 'v1', ...payload }, error: null }) }) }) }
      },
    }),
  }),
}))
vi.mock('@/lib/auth-helpers', () => ({
  requireAuth: (...args: any[]) => requireAuthMock(...args),
}))

const P1 = '11111111-1111-1111-1111-111111111111'
const P2 = '22222222-2222-2222-2222-222222222222'
const V1 = '33333333-3333-3333-3333-333333333333'

function req(url: string, method: string, body: any) {
  return new NextRequest(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
}

describe('POST /api/inventory/exchange — atómico (exchange_inventory)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    requireAuthMock.mockResolvedValue({ success: true, user: { id: 'u1', email: 'v@test.com', role: 'seller' }, token: 't' })
  })

  it('manda los dos lados en una sola llamada a la base', async () => {
    rpcMock.mockResolvedValue({ data: [{ sale_new_stock: 2, entra_new_stock: 5, exchange_id: 'ref' }], error: null })
    const { POST } = await import('@/app/api/inventory/exchange/route')
    const res = await POST(req('http://localhost/api/inventory/exchange', 'POST', {
      sale: { productId: P1, variantId: V1, qty: 1 },
      entra: { productId: P2, variantId: null, talla: 'XS', qty: 2 },
    }))
    expect(res.status).toBe(200)
    expect(rpcMock).toHaveBeenCalledTimes(1)
    expect(rpcMock).toHaveBeenCalledWith('exchange_inventory', {
      p_sale_product_id: P1, p_sale_variant_id: V1, p_sale_qty: 1,
      p_in_product_id: P2, p_in_variant_id: null, p_in_talla: 'XS', p_in_qty: 2,
      p_created_by: 'u1',
    })
    expect((await res.json()).data).toEqual({ saleNewStock: 2, entraNewStock: 5, referenceId: 'ref' })
  })

  it('con talla ya escogida en "entra" no manda el nombre de talla', async () => {
    rpcMock.mockResolvedValue({ data: [{ sale_new_stock: 0, entra_new_stock: 1, exchange_id: 'r' }], error: null })
    const { POST } = await import('@/app/api/inventory/exchange/route')
    await POST(req('http://localhost/api/inventory/exchange', 'POST', {
      sale: { productId: P1, qty: 1 },
      entra: { productId: P2, variantId: V1, talla: 'M', qty: 1 },
    }))
    expect(rpcMock.mock.calls[0][1].p_in_talla).toBeNull()
  })

  it.each([
    'El producto que sale solo tiene 0 unidad(es) disponible(s) — no alcanza para entregar 1.',
    'El producto que sale tiene tallas: elige la talla',
    'La talla que entra no es de ese producto',
  ])('las reglas de la base se muestran tal cual (400): %s', async (msg) => {
    rpcMock.mockResolvedValue({ data: null, error: { message: msg } })
    const { POST } = await import('@/app/api/inventory/exchange/route')
    const res = await POST(req('http://localhost/api/inventory/exchange', 'POST', {
      sale: { productId: P1, qty: 1 }, entra: { productId: P2, qty: 1 },
    }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe(msg)
  })

  it('un error inesperado es 500 sin detalles internos', async () => {
    rpcMock.mockResolvedValue({ data: null, error: { message: 'connection reset' } })
    const { POST } = await import('@/app/api/inventory/exchange/route')
    const res = await POST(req('http://localhost/api/inventory/exchange', 'POST', {
      sale: { productId: P1, qty: 1 }, entra: { productId: P2, qty: 1 },
    }))
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('Error al procesar el cambio')
  })
})

describe('PUT /api/product-variants/[id] — no cambia la cantidad', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    requireAuthMock.mockResolvedValue({ success: true, user: { id: 'a1', email: 'a@test.com', role: 'admin' }, token: 't' })
  })

  it('ignora stock_qty y guarda lo demás', async () => {
    const { PUT } = await import('@/app/api/product-variants/[id]/route')
    const res = await PUT(req(`http://localhost/api/product-variants/${V1}`, 'PUT', { stock_qty: 99, cost_cents: 5000 }), {
      params: Promise.resolve({ id: V1 }),
    })
    expect(res.status).toBe(200)
    const payload = updateMock.mock.calls[0][0]
    expect(payload).not.toHaveProperty('stock_qty')
    expect(payload.cost_cents).toBe(5000)
  })
})
