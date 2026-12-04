import { NextRequest, NextResponse } from 'next/server'
import { getServiceSupabase } from '@/lib/supabase'
import { requireAuth } from '@/lib/auth-helpers'
import { bogotaDateStr, bogotaDayRange } from '@/lib/bogota-time'
import { fetchAll } from '@/lib/finance/queries'
import { isDateStr } from '@/lib/sales-lines'
import { daysBetween } from '@/lib/finance/inventory-insights'
import { buildRadiografiaCompras, type RxProduct, type RxSaleItem, type RxVariant } from '@/lib/reports/radiografia-compras'

const MAX_RANGE_DAYS = 366

// GET /api/reports/radiografia?from=YYYY-MM-DD&to=YYYY-MM-DD
// Radiografía del negocio, Fase 1 "Comprar mejor" (docs/RADIOGRAFIA_NEGOCIO.md):
// ABC, margen, agotados importantes, por agotarse y curva de tallas, sobre las
// ventas pagadas del rango (mostrador y online, igual que Reportes; las
// canceladas quedan 'refunded' y no cuentan). El stock es el de HOY.
// Solo admin (incluye costo y ganancia); el admin de solo lectura puede verla.
// No escribe nada.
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

    // Días del rango para el ritmo de venta: si el rango llega al futuro, solo
    // hasta hoy (los días que no han pasado no pueden tener ventas).
    const today = bogotaDateStr(new Date())
    const effectiveTo = toDate > today ? today : toDate
    const rangeDays = fromDate > effectiveTo ? 1 : daysBetween(fromDate, effectiveTo) + 1

    const { from } = bogotaDayRange(fromDate)
    const { to } = bogotaDayRange(toDate)
    const supabase = getServiceSupabase()

    const [products, variants, items] = await Promise.all([
      // Incluye los borrados: sus ventas pasadas siguen contando en el ABC.
      fetchAll<{ id: string; title: string; stock_qty: number | null; deleted_at: string | null; categories: { name: string } | null }>((a, b) =>
        supabase.from('products').select('id, title, stock_qty, deleted_at, categories(name)').order('id').range(a, b)
      ),
      fetchAll<RxVariant>((a, b) =>
        supabase.from('product_variants').select('id, product_id, talla, stock_qty').order('id').range(a, b)
      ),
      fetchAll<{
        product_id: string | null
        variant_id: string | null
        product_talla: string | null
        product_title: string
        qty: number
        total_cents: number
        cost_cents: number | null
        is_mounted: boolean | null
      }>((a, b) =>
        supabase
          .from('order_items')
          .select('product_id, variant_id, product_talla, product_title, qty, total_cents, cost_cents, is_mounted, orders!inner(created_at, payment_status)')
          .eq('orders.payment_status', 'paid')
          .gte('orders.created_at', from)
          .lt('orders.created_at', to)
          .order('id')
          .range(a, b)
      ),
    ])

    const rxProducts: RxProduct[] = products.map((p) => ({
      id: p.id,
      title: p.title,
      category: p.categories?.name || null,
      stock_qty: p.stock_qty,
      deleted: !!p.deleted_at,
    }))
    const rxItems: RxSaleItem[] = items.map((i) => ({
      product_id: i.product_id,
      variant_id: i.variant_id,
      talla: i.product_talla,
      title: i.product_title,
      qty: i.qty,
      total_cents: i.total_cents,
      cost_cents: i.cost_cents,
      is_mounted: i.is_mounted,
    }))

    const data = buildRadiografiaCompras({ products: rxProducts, variants, items: rxItems, rangeDays })
    return NextResponse.json({ data: { from: fromDate, to: toDate, today, ...data } })
  } catch (error) {
    console.error('Error building radiografia:', error)
    return NextResponse.json({ error: 'Error al calcular la radiografía del negocio' }, { status: 500 })
  }
}
