import { NextRequest, NextResponse } from 'next/server'
import ExcelJS from 'exceljs'
import { createAuthenticatedClient } from '@/lib/supabase'
import { requireAuth } from '@/lib/auth-helpers'
import { bogotaDayRange } from '@/lib/bogota-time'
import { fetchAll } from '@/lib/finance/queries'
import {
  SALE_LINE_ORDER_SELECT, filterLines, isDateStr, saleLineKindLabels, sumLines, toOrderLines,
  type SaleLine, type SaleLineFilter, type SaleLineOrder,
} from '@/lib/sales-lines'

const MAX_RANGE_DAYS = 366

// GET - Detalle de ventas de mostrador (un renglón por ítem) de un vendedor
// en un rango de fechas, para Rendimiento Vendedores → detalle. Solo Admin
// (igual que /api/reports/seller-performance: incluye costo y ganancia).
//
// Parámetros:
//   from, to   YYYY-MM-DD (hora de Bogotá, ambos incluidos)
//   seller     id del usuario, 'sin_vendedor' (ventas sin vendedor) o 'all'
//   type       all | catalog | off_catalog   (solo para el Excel)
//   q          texto a buscar en producto/factura (solo para el Excel)
//   format     'xlsx' para descargar Excel; si no, JSON con todas las líneas
//
// Solo ventas pagadas (payment_status 'paid'): las canceladas quedan
// 'refunded' (cancel_pos_sale, 00068) y no cuentan, igual que el resumen.
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request, ['admin'])
    if (!auth.success) return auth.response

    const { searchParams } = new URL(request.url)
    const fromDate = searchParams.get('from')
    const toDate = searchParams.get('to')
    const seller = searchParams.get('seller') || 'all'
    const type = (searchParams.get('type') || 'all') as SaleLineFilter
    const q = searchParams.get('q') || ''

    if (!isDateStr(fromDate) || !isDateStr(toDate)) {
      return NextResponse.json({ error: 'Fechas inválidas (usa AAAA-MM-DD)' }, { status: 400 })
    }
    if (fromDate > toDate) {
      return NextResponse.json({ error: 'La fecha inicial es posterior a la final' }, { status: 400 })
    }
    const days = (Date.parse(toDate) - Date.parse(fromDate)) / 86_400_000 + 1
    if (days > MAX_RANGE_DAYS) {
      return NextResponse.json({ error: `El rango máximo es de ${MAX_RANGE_DAYS} días` }, { status: 400 })
    }
    if (seller !== 'all' && seller !== 'sin_vendedor' && !/^[0-9a-f-]{36}$/i.test(seller)) {
      return NextResponse.json({ error: 'Vendedor inválido' }, { status: 400 })
    }
    if (!['all', 'catalog', 'off_catalog'].includes(type)) {
      return NextResponse.json({ error: 'Tipo inválido' }, { status: 400 })
    }

    const { from } = bogotaDayRange(fromDate)
    const { to } = bogotaDayRange(toDate)
    const supabase = createAuthenticatedClient(auth.token)

    const orders = await fetchAll<SaleLineOrder>((a, b) => {
      let query = supabase
        .from('orders')
        .select(SALE_LINE_ORDER_SELECT)
        .eq('channel', 'pos')
        .eq('payment_status', 'paid')
        .gte('created_at', from)
        .lt('created_at', to)
      if (seller === 'sin_vendedor') query = query.is('seller_id', null)
      else if (seller !== 'all') query = query.eq('seller_id', seller)
      return query.order('created_at', { ascending: true }).order('id', { ascending: true }).range(a, b)
    })

    const lines = orders.flatMap(toOrderLines)

    let sellerName = 'Todos los vendedores'
    if (seller === 'sin_vendedor') sellerName = 'Sin vendedor asignado'
    else if (seller !== 'all') {
      const { data: u } = await supabase.from('users').select('name, email').eq('id', seller).maybeSingle()
      sellerName = (u as { name: string | null; email: string } | null)?.name || (u as { email: string } | null)?.email || 'Vendedor'
    }

    if (searchParams.get('format') !== 'xlsx') {
      // Lista para el selector de vendedor del detalle.
      const { data: usersData } = await supabase
        .from('users')
        .select('id, name, email')
        .in('role', ['admin', 'seller'])
        .order('name', { ascending: true })
      const sellers = ((usersData || []) as { id: string; name: string | null; email: string }[])
        .map((u) => ({ id: u.id, name: u.name || u.email }))
      return NextResponse.json({ seller_name: sellerName, sellers, lines })
    }

    const buffer = await buildWorkbook({ lines, sellerName, seller, fromDate, toDate, type, q })
    const slug = sellerName.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'vendedor'
    const suffix = type === 'all' ? '' : type === 'catalog' ? '-tienda' : '-fuera-catalogo'
    return new NextResponse(buffer as any, {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="ventas-${slug}-${fromDate}_a_${toDate}${suffix}.xlsx"`,
      },
    })
  } catch (error) {
    console.error('Error fetching seller sales:', error)
    return NextResponse.json({ error: 'Error al obtener las ventas del vendedor' }, { status: 500 })
  }
}

const MONEY_FMT = '"$"#,##0'

async function buildWorkbook(opts: {
  lines: SaleLine[]; sellerName: string; seller: string; fromDate: string; toDate: string; type: SaleLineFilter; q: string
}) {
  const { lines, sellerName, seller, fromDate, toDate, type, q } = opts
  const filtered = filterLines(lines, type, q)
  const all = sumLines(lines)
  const catalog = sumLines(lines.filter((l) => l.kind === 'catalog'))
  const off = sumLines(lines.filter((l) => l.kind === 'off_catalog'))
  const filt = sumLines(filtered)

  const workbook = new ExcelJS.Workbook()

  // ---- Hoja 1: Resumen ----
  const resumen = workbook.addWorksheet('Resumen')
  resumen.columns = [
    { key: 'a', width: 34 }, { key: 'b', width: 12 }, { key: 'c', width: 12 },
    { key: 'd', width: 16 }, { key: 'e', width: 16 }, { key: 'f', width: 16 },
  ]
  const filterLabel = type === 'all' ? 'Todas' : saleLineKindLabels[type]
  resumen.addRow(['Vendedor', sellerName]).font = { bold: true }
  resumen.addRow(['Rango', `${fromDate} a ${toDate}`])
  resumen.addRow(['Filtro aplicado', `${filterLabel}${q.trim() ? ` · búsqueda "${q.trim()}"` : ''}`])
  resumen.addRow([])
  const head = resumen.addRow(['', 'Ventas', 'Unidades', 'Total', 'Costo', 'Ganancia'])
  head.font = { bold: true }
  const addTotals = (label: string, t: ReturnType<typeof sumLines>, bold = false) => {
    const r = resumen.addRow([label, t.orders, t.units, t.total_cents / 100, t.cost_cents / 100, (t.total_cents - t.cost_cents) / 100])
    for (const c of [4, 5, 6]) r.getCell(c).numFmt = MONEY_FMT
    if (bold) r.font = { bold: true }
  }
  addTotals('Total ventas (todas)', all, true)
  addTotals('  Ventas de la tienda (catálogo)', catalog)
  addTotals('  Ventas fuera de catálogo', off)
  resumen.addRow([])
  addTotals(`Total filtrado (${filterLabel}${q.trim() ? ' + búsqueda' : ''})`, filt, true)
  resumen.addRow([])
  resumen.addRow(['Nota: una venta con ítems de la tienda y fuera de catálogo cuenta en las dos filas; por eso "Ventas" puede no sumar exacto. Los totales en plata sí suman.'])
    .font = { italic: true, color: { argb: 'FF6B7280' } }

  // ---- Hoja 2: Detalle (con el filtro aplicado) ----
  const sheet = workbook.addWorksheet('Ventas')
  const columns: Partial<ExcelJS.Column>[] = [
    { header: 'Fecha', key: 'fecha', width: 12 },
    { header: 'Hora', key: 'hora', width: 10 },
    { header: 'Factura', key: 'factura', width: 20 },
  ]
  if (seller === 'all') columns.push({ header: 'Vendedor', key: 'vendedor', width: 20 })
  columns.push(
    { header: 'Cliente', key: 'cliente', width: 22 },
    { header: 'Producto', key: 'producto', width: 40 },
    { header: 'Talla', key: 'talla', width: 8 },
    { header: 'Tipo', key: 'tipo', width: 18 },
    { header: 'Cantidad', key: 'cantidad', width: 10 },
    { header: 'Precio unit.', key: 'precio', width: 14 },
    { header: 'Descuento', key: 'descuento', width: 12 },
    { header: 'Total', key: 'total', width: 14 },
    { header: 'Costo', key: 'costo', width: 14 },
    { header: 'Ganancia', key: 'ganancia', width: 14 },
    { header: 'Método(s) de pago', key: 'metodos', width: 22 },
  )
  sheet.columns = columns
  for (const l of filtered) {
    sheet.addRow({
      fecha: l.date, hora: l.time, factura: l.order_number, vendedor: l.seller_name, cliente: l.customer_name,
      producto: l.product_title, talla: l.talla || '', tipo: saleLineKindLabels[l.kind], cantidad: l.qty,
      precio: l.price_cents / 100, descuento: l.discount_cents / 100, total: l.total_cents / 100,
      costo: l.cost_cents / 100, ganancia: (l.total_cents - l.cost_cents) / 100, metodos: l.methods,
    })
  }
  const totalRow = sheet.addRow({
    producto: `TOTAL (${filt.lines} ítems)`, cantidad: filt.units, total: filt.total_cents / 100,
    costo: filt.cost_cents / 100, ganancia: (filt.total_cents - filt.cost_cents) / 100,
  })
  totalRow.font = { bold: true }
  for (const key of ['precio', 'descuento', 'total', 'costo', 'ganancia']) sheet.getColumn(key).numFmt = MONEY_FMT
  sheet.getRow(1).font = { bold: true }
  sheet.views = [{ state: 'frozen', ySplit: 1 }]

  return workbook.xlsx.writeBuffer()
}
