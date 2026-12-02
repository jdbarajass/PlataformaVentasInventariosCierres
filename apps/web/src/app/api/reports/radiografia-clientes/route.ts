import { NextRequest, NextResponse } from 'next/server'
import { getServiceSupabase } from '@/lib/supabase'
import { requireAuth } from '@/lib/auth-helpers'
import { bogotaDateStr, bogotaDayRange } from '@/lib/bogota-time'
import { fetchAll } from '@/lib/finance/queries'
import { isDateStr } from '@/lib/sales-lines'
import { daysBetween } from '@/lib/finance/inventory-insights'
import { buildRadiografiaClientes, type RcItem, type RcOrder } from '@/lib/reports/radiografia-clientes'

const MAX_RANGE_DAYS = 366

type OrderRow = {
  id: string
  order_number: string
  created_at: string
  channel: string
  total_cents: number
  customer_name: string | null
  customer_phone: string | null
  customer_email: string | null
  user_id: string | null
  metadata: { customer_id_number?: string | null } | null
  seller_id: string | null
  seller: { name: string | null; email: string } | null
}
type ItemRow = {
  order_id: string
  product_id: string | null
  product_title: string
  qty: number
  product: { category: { name: string } | null } | null
}

// GET /api/reports/radiografia-clientes?from=YYYY-MM-DD&to=YYYY-MM-DD
// Radiografía del negocio, Fase 3 "Clientes y combos" (docs/RADIOGRAFIA_NEGOCIO.md):
// captura de clientes (total y por vendedor), nuevos y que vuelven, mejores y
// dormidos, y productos/categorías que se compran juntos. Ventas pagadas de
// mostrador y online. Para nuevos/que vuelven/dormidos se mira TODA la historia.
// Solo admin (incluye datos de contacto de clientes); el de solo lectura puede verla.
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request, ['admin'])
    if (!auth.success) return auth.response

    const params = new URL(request.url).searchParams
    const fromDate = params.get('from')
    const toDate = params.get('to')
    if (!isDateStr(fromDate) || !isDateStr(toDate)) {
      return NextResponse.json({ error: 'Fechas inválidas (usa AAAA-MM-DD)' }, { status: 400 })
    }
    if (fromDate > toDate) {
      return NextResponse.json({ error: 'La fecha inicial es posterior a la final' }, { status: 400 })
    }
    if (daysBetween(fromDate, toDate) + 1 > MAX_RANGE_DAYS) {
      return NextResponse.json({ error: `El rango máximo es de ${MAX_RANGE_DAYS} días` }, { status: 400 })
    }

    const today = bogotaDateStr(new Date())
    const effectiveTo = toDate > today ? today : toDate
    const { from } = bogotaDayRange(fromDate)
    const { to } = bogotaDayRange(toDate)
    const supabase = getServiceSupabase()

    const [orders, items] = await Promise.all([
      fetchAll<OrderRow>((a, b) =>
        supabase
          .from('orders')
          .select('id, order_number, created_at, channel, total_cents, customer_name, customer_phone, customer_email, user_id, metadata, seller_id, seller:users!orders_seller_id_fkey(name, email)')
          .eq('payment_status', 'paid')
          .order('created_at', { ascending: true })
          .order('id', { ascending: true })
          .range(a, b)
      ),
      fetchAll<ItemRow>((a, b) =>
        supabase
          .from('order_items')
          .select('order_id, product_id, product_title, qty, product:products(category:categories(name)), orders!inner(created_at, payment_status)')
          .eq('orders.payment_status', 'paid')
          .gte('orders.created_at', from)
          .lt('orders.created_at', to)
          .order('id')
          .range(a, b)
      ),
    ])

    const history: RcOrder[] = orders.map((o) => ({
      id: o.id,
      created_at: o.created_at,
      date: bogotaDateStr(new Date(o.created_at)),
      channel: o.channel,
      imported: (o.order_number || '').startsWith('HIST-'),
      total_cents: o.total_cents,
      customer_name: o.customer_name,
      customer_phone: o.customer_phone,
      customer_email: o.customer_email,
      user_id: o.user_id,
      customer_id_number: o.metadata?.customer_id_number || null,
      seller_id: o.seller_id,
      seller_name: o.seller?.name || o.seller?.email || null,
    }))
    const rangeItems: RcItem[] = items.map((i) => ({
      order_id: i.order_id,
      product_id: i.product_id,
      title: i.product_title,
      category: i.product?.category?.name || null,
      qty: i.qty,
    }))

    const data = buildRadiografiaClientes({ history, rangeItems, from: fromDate, to: effectiveTo, today })
    return NextResponse.json({ data: { from: fromDate, to: effectiveTo, today, ...data } })
  } catch (error) {
    console.error('Error building radiografia clientes:', error)
    return NextResponse.json({ error: 'Error al calcular clientes y combos' }, { status: 500 })
  }
}
