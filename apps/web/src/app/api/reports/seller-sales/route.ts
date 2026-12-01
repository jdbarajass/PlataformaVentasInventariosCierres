import { NextRequest, NextResponse } from 'next/server'
import ExcelJS from 'exceljs'
import { createAuthenticatedClient } from '@/lib/supabase'
import { requireAuth } from '@/lib/auth-helpers'
import { bogotaDayRange } from '@/lib/bogota-time'
import { fetchAll } from '@/lib/finance/queries'
import {
  SALE_LINE_ORDER_SELECT, describeFilters, filterLines, groupByProduct, hasActiveFilters, isDateStr,
  paymentMethodLabels, saleLineKindLabels, sumLines, toOrderLines,
  type MountedFilter, type SaleLine, type SaleLineFilter, type SaleLineFilters, type SaleLineOrder,
} from '@/lib/sales-lines'

const MAX_RANGE_DAYS = 366

// GET - Detalle de ventas de mostrador (un renglón por ítem) de un vendedor
// en un rango de fechas, para Rendimiento Vendedores → detalle. Solo Admin
// (igual que /api/reports/seller-performance: incluye costo y ganancia).
//
// Parámetros:
//   from, to   YYYY-MM-DD (hora de Bogotá, ambos incluidos)
//   seller     id del usuario, 'sin_vendedor' (ventas sin vendedor) o 'all'
//   Filtros (solo para el Excel; en pantalla se filtra en el navegador):
//   type       all | catalog | off_catalog
//   q          texto a buscar en producto/factura
//   method     clave del método de pago (cash, card, nequi…)
//   category   nombre de la categoría
//   discount   '1' = solo ítems con descuento
//   mounted    all | mounted | not_mounted   (productos montados, 00075)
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
    const filters: SaleLineFilters = {
      kind: type,
      q: searchParams.get('q') || '',
      method: searchParams.get('method') || '',
      category: searchParams.get('category') || '',
      discountOnly: searchParams.get('discount') === '1',
      mounted: (searchParams.get('mounted') || 'all') as MountedFilter,
    }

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
    if (!['all', 'mounted', 'not_mounted'].includes(filters.mounted)) {
      return NextResponse.json({ error: 'Filtro de montados inválido' }, { status: 400 })
    }
    if (filters.method && !(filters.method in paymentMethodLabels)) {
      return NextResponse.json({ error: 'Método de pago inválido' }, { status: 400 })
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

    const buffer = await buildWorkbook({ lines, sellerName, seller, fromDate, toDate, filters })
    const slug = sellerName.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'vendedor'
    const suffix = (type === 'all' ? '' : type === 'catalog' ? '-tienda' : '-fuera-catalogo') +
      (hasActiveFilters({ ...filters, kind: 'all' }) ? '-filtrado' : '')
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
  lines: SaleLine[]; sellerName: string; seller: string; fromDate: string; toDate: string; filters: SaleLineFilters
}) {
  const { lines, sellerName, seller, fromDate, toDate, filters } = opts
  const filtered = filterLines(lines, filters)
  const isFiltered = hasActiveFilters(filters)
  const all = sumLines(lines)
  const catalog = sumLines(lines.filter((l) => l.kind === 'catalog'))
  const off = sumLines(lines.filter((l) => l.kind === 'off_catalog'))
  const mounted = sumLines(lines.filter((l) => l.is_mounted))
  const commissionable = sumLines(lines.filter((l) => !l.is_mounted))
  const filt = sumLines(filtered)

  const workbook = new ExcelJS.Workbook()

  // ---- Hoja 1: Resumen ----
  const resumen = workbook.addWorksheet('Resumen')
  resumen.columns = [
    { key: 'a', width: 34 }, { key: 'b', width: 12 }, { key: 'c', width: 12 },
    { key: 'd', width: 16 }, { key: 'e', width: 16 }, { key: 'f', width: 16 },
  ]
  resumen.addRow(['Vendedor', sellerName]).font = { bold: true }
  resumen.addRow(['Rango', `${fromDate} a ${toDate}`])
  resumen.addRow(['Filtro aplicado', describeFilters(filters)])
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
  addTotals('  Montados (sin comisión)', mounted)
  addTotals('  Comisionable (sin montados)', commissionable)
  resumen.addRow([])
  addTotals(isFiltered ? 'Total filtrado' : 'Total filtrado (sin filtro)', filt, true)
  resumen.addRow([])
  const note = (text: string) => { resumen.addRow([text]).font = { italic: true, color: { argb: 'FF6B7280' } } }
  note('Una venta con ítems de la tienda y fuera de catálogo cuenta en las dos filas; por eso "Ventas" puede no sumar exacto. Los totales en plata sí suman.')
  note('Montados: productos vendidos a otro local o mayorista, o que otra tienda nos monta. No dan comisión. Tienda + fuera de catálogo = total; montados + comisionable = total.')
  if (filters.method) note('Filtro por método de pago: una venta con pago combinado (ej. Datáfono + Efectivo) aparece completa en cada uno de sus métodos.')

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
    { header: 'Categoría', key: 'categoria', width: 18 },
    { header: 'Montado', key: 'montado', width: 10 },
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
      producto: l.product_title, talla: l.talla || '', tipo: saleLineKindLabels[l.kind], categoria: l.category, montado: l.is_mounted ? 'Sí' : '', cantidad: l.qty,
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

  // ---- Hoja 3: Por producto (mismas líneas filtradas, agrupadas) ----
  const porProducto = workbook.addWorksheet('Por producto')
  porProducto.columns = [
    { header: 'Producto', key: 'producto', width: 40 },
    { header: 'Talla', key: 'talla', width: 8 },
    { header: 'Tipo', key: 'tipo', width: 18 },
    { header: 'Categoría', key: 'categoria', width: 18 },
    { header: 'Montado', key: 'montado', width: 10 },
    { header: 'Unidades', key: 'unidades', width: 10 },
    { header: 'Ventas', key: 'ventas', width: 10 },
    { header: 'Total', key: 'total', width: 14 },
    { header: 'Costo', key: 'costo', width: 14 },
    { header: 'Ganancia', key: 'ganancia', width: 14 },
  ]
  for (const g of groupByProduct(filtered)) {
    porProducto.addRow({
      producto: g.product_title, talla: g.talla || '', tipo: saleLineKindLabels[g.kind], categoria: g.category,
      montado: g.is_mounted ? 'Sí' : '', unidades: g.qty, ventas: g.orders, total: g.total_cents / 100, costo: g.cost_cents / 100,
      ganancia: (g.total_cents - g.cost_cents) / 100,
    })
  }
  porProducto.addRow({ producto: 'TOTAL', unidades: filt.units, total: filt.total_cents / 100, costo: filt.cost_cents / 100, ganancia: (filt.total_cents - filt.cost_cents) / 100 }).font = { bold: true }
  for (const key of ['total', 'costo', 'ganancia']) porProducto.getColumn(key).numFmt = MONEY_FMT
  porProducto.getRow(1).font = { bold: true }
  porProducto.views = [{ state: 'frozen', ySplit: 1 }]

  return workbook.xlsx.writeBuffer()
}
