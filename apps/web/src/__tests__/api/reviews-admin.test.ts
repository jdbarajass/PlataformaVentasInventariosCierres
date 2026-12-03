// GET /api/reviews (pantalla Reseñas del panel). product_reviews.user_id
// apunta a auth.users, así que el autor se busca aparte en public.users
// (antes la consulta usaba `users:user_id(...)` y respondía 500).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const requireAuthMock = vi.fn()
const selects: Record<string, string[]> = {}

const reviews = [
  { id: 'r1', user_id: 'u1', product_id: 'p1', rating: 5, approved: false, products: { title: 'CASCO X', slug: 'casco-x' } },
  { id: 'r2', user_id: 'u2', product_id: 'p1', rating: 4, approved: true, products: { title: 'CASCO X', slug: 'casco-x' } },
]

function table(name: string) {
  const chain: any = {
    select: (cols: string) => { (selects[name] ||= []).push(cols); return chain },
    order: () => chain,
    eq: () => chain,
    in: (_col: string, ids: string[]) => Promise.resolve({ data: [{ id: 'u1', name: 'Ana', email: 'ana@x.com' }].filter((u) => ids.includes(u.id)), error: null }),
    then: (resolve: any) => resolve({ data: reviews, error: null }),
  }
  return chain
}

vi.mock('@/lib/supabase', () => ({ getServiceSupabase: () => ({ from: (t: string) => table(t) }) }))
vi.mock('@/lib/auth-helpers', () => ({ requireAuth: (...a: any[]) => requireAuthMock(...a) }))

describe('GET /api/reviews', () => {
  beforeEach(() => {
    for (const k of Object.keys(selects)) delete selects[k]
    requireAuthMock.mockResolvedValue({ success: true, user: { id: 'a', role: 'admin' }, token: 't' })
  })

  it('no une product_reviews con users en la consulta y agrega el autor desde public.users', async () => {
    const { GET } = await import('@/app/api/reviews/route')
    const res = await GET(new NextRequest('http://localhost/api/reviews'))
    expect(res.status).toBe(200)
    expect(selects.product_reviews[0]).not.toMatch(/user_id\(/)
    const body = await res.json()
    expect(body.map((r: any) => r.users)).toEqual([{ name: 'Ana', email: 'ana@x.com' }, null])
    expect(body[0].products.title).toBe('CASCO X')
  })
})
