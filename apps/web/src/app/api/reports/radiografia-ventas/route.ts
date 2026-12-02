import { NextRequest, NextResponse } from 'next/server'
import { getServiceSupabase } from '@/lib/supabase'
import { requireAuth } from '@/lib/auth-helpers'
import { bogotaDateStr, bogotaDayRange, bogotaHour } from '@/lib/bogota-time'
import { fetchAll } from '@/lib/finance/queries'
import { isDateStr } from '@/lib/sales-lines'
import {
  buildRadiografiaVentas, daysInclusive, radiografiaVentasRanges, type DatedOrder,
} from '@/lib/reports/radiografia-ventas'

const MAX_RANGE_DAYS = 366

type Row = { created_at: string; total_cents: number; order_items: Array<{ qty: number; cost_cents: number | null }> | null }

// GET /api/reports/radiografia-ventas?from=YYYY-MM-DD&to=YYYY-MM-DD
// Radiografía del negocio, Fase 2 "Vender a la hora correcta"
// (docs/RADIOGRAFIA_NEGOCIO.md): mapa de calor día × hora, ritmo por tipo de día
// (inicio de mes, quincena, festivos) y comparación con el periodo anterior y con
// el año pasado. Ventas pagadas de mostrador y online (igual que Reportes).
// Solo admin (incluye ganancia); el admin de solo lectura puede verla. No escribe.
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
    if (daysInclusive(fromDate, toDate) > MAX_RANGE_DAYS) {
      return NextResponse.json({ error: `El rango máximo es de ${MAX_RANGE_DAYS} días` }, { status: 400 })
    }

    const today = bogotaDateStr(new Date())
    const ranges = radiografiaVentasRanges(fromDate, toDate, today)
    const supabase = getServiceSupabase()

    const fetchRange = (r: { from: string; to: string }) => {
      const { from } = bogotaDayRange(r.from)
      const { to } = bogotaDayRange(r.to)
      return fetchAll<Row>((a, b) =>
        supabase
          .from('orders')
          .select('created_at, total_cents, order_items(qty, cost_cents)')
          .eq('payment_status', 'paid')
          .gte('created_at', from)
          .lt('created_at', to)
          .order('created_at', { ascending: true })
          .order('id', { ascending: true })
          .range(a, b)
      )
    }

    const [cur, prev, ly, holidaysRes] = await Promise.all([
      fetchRange(ranges.current),
      fetchRange(ranges.previous),
      fetchRange(ranges.lastYear),
      supabase.from('colombian_holidays').select('holiday_date').gte('holiday_date', ranges.current.from).lte('holiday_date', ranges.current.to),
    ])
    // Sin la tabla de festivos (00055) la sección sigue funcionando, sin la fila de festivos.
    const holidays = new Set(((holidaysRes as { data: { holiday_date: string }[] | null }).data || []).map((h) => h.holiday_date))

    const toDated = (o: Row): DatedOrder => ({
      created_at: o.created_at,
      total_cents: o.total_cents,
      cost_cents: (o.order_items || []).reduce((s, i) => s + i.qty * (i.cost_cents || 0), 0),
      date: bogotaDateStr(new Date(o.created_at)),
      hour: bogotaHour(o.created_at),
    })
    // Cada periodo con su propia lista: con un rango largo el anterior y el del
    // año pasado se cruzan, y mezclarlos contaría ventas dos veces.
    const data = buildRadiografiaVentas({
      orders: cur.map(toDated),
      previousOrders: prev.map(toDated),
      lastYearOrders: ly.map(toDated),
      from: fromDate,
      to: toDate,
      today,
      holidays,
    })
    return NextResponse.json({ data: { from: fromDate, to: toDate, today, holidaysInRange: holidays.size, ...data } })
  } catch (error) {
    console.error('Error building radiografia ventas:', error)
    return NextResponse.json({ error: 'Error al calcular cuándo se vende' }, { status: 500 })
  }
}
