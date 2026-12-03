import { NextRequest, NextResponse } from 'next/server'
import { getServiceSupabase } from '@/lib/supabase'
import { requireAuth } from '@/lib/auth-helpers'

// GET - Admin: list all reviews (with filter by approved status)
export async function GET(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (!auth.success) return auth.response

  const supabase = getServiceSupabase()
  const searchParams = request.nextUrl.searchParams
  const approved = searchParams.get('approved')

  // product_reviews.user_id apunta a auth.users, no a public.users: PostgREST
  // no puede unirlas (`users:user_id(...)` daba 500 "Could not find a
  // relationship" y la pantalla Reseñas nunca cargaba). El autor se busca
  // aparte en public.users (mismo id que auth.users).
  let query = supabase
    .from('product_reviews')
    .select('*, products:product_id(title, slug)')
    .order('created_at', { ascending: false })

  if (approved !== null) {
    query = query.eq('approved', approved === 'true')
  }

  const { data, error } = await query

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  const reviews = (data as any[]) || []
  const userIds = Array.from(new Set(reviews.map((r) => r.user_id).filter(Boolean)))
  const usersById = new Map<string, { name: string | null; email: string }>()
  if (userIds.length > 0) {
    const { data: users, error: usersError } = await supabase.from('users').select('id, name, email').in('id', userIds)
    if (usersError) {
      return NextResponse.json({ error: usersError.message }, { status: 500 })
    }
    for (const u of (users as any[]) || []) usersById.set(u.id, { name: u.name, email: u.email })
  }

  return NextResponse.json(reviews.map((r) => ({ ...r, users: usersById.get(r.user_id) || null })))
}

// PUT - Admin: approve/reject a review
export async function PUT(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (!auth.success) return auth.response

  const supabase = getServiceSupabase()
  const body = await request.json()
  const { id, approved } = body

  if (!id) {
    return NextResponse.json({ error: 'Review ID is required' }, { status: 400 })
  }

  const { error } = await (supabase.from('product_reviews') as any)
    .update({ approved })
    .eq('id', id)

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ success: true })
}

// DELETE - Admin: delete a review
export async function DELETE(request: NextRequest) {
  const auth = await requireAuth(request, ['admin'])
  if (!auth.success) return auth.response

  const supabase = getServiceSupabase()
  const searchParams = request.nextUrl.searchParams
  const id = searchParams.get('id')

  if (!id) {
    return NextResponse.json({ error: 'Review ID is required' }, { status: 400 })
  }

  const { error } = await (supabase.from('product_reviews') as any)
    .delete()
    .eq('id', id)

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ success: true })
}
