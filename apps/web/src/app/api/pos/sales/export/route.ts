import { NextRequest, NextResponse } from 'next/server'
import ExcelJS from 'exceljs'
import { createAuthenticatedClient } from '@/lib/supabase'
import { requireAuth } from '@/lib/auth-helpers'
import { bogotaDayRange, formatBogotaTime } from '@/lib/bogota-time'
import { fetchAll } from '@/lib/finance/queries'
import { bogotaDateOf, isDateStr, paymentMethodLabels as methodLabels } from '@/lib/sales-lines'

const MAX_RANGE_DAYS = 366

// GET - Exporta a Excel las ventas de mostrador de una fecha (Ventas del
// Día), igual que el botón "Exportar Excel" del software local
// (controllers/ventas_dia_controller.py: exportar_excel). Costo/comisión/
// ganancia solo se incluyen si quien exporta es admin.
//
// Un día: ?date=YYYY-MM-DD. Rango (2026-12-01): ?from=YYYY-MM-DD&to=YYYY-MM-DD
// (ambos incluidos, hora de Bogotá); en ese caso se agrega la columna Fecha
// y una fila de totales al final.
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request, ['admin', 'seller'])
    if (!auth.success) {
      return auth.response
    }

    const { searchParams } = new URL(request.url)
    const date = searchParams.get('date')
    const fromDate = searchParams.get('from') || date
    const toDate = searchParams.get('to') || date
    if (!isDateStr(fromDate) || !isDateStr(toDate)) {
      return NextResponse.json({ error: 'Falta la fecha o no es válida' }, { status: 400 })
    }
    if (fromDate > toDate) {
      return NextResponse.json({ error: 'La fecha inicial es posterior a la final' }, { status: 400 })
    }
    if ((Date.parse(toDate) - Date.parse(fromDate)) / 86_400_000 + 1 > MAX_RANGE_DAYS) {
      return NextResponse.json({ error: `El rango máximo es de ${MAX_RANGE_DAYS} días` }, { status: 400 })
    }
    const isRange = fromDate !== toDate
    // admin_readonly ve todo lo que vería un admin real (ver auth-helpers.ts)
    // — sin esto, este rol exportaba el Excel sin Costo/Comisión/Ganancia
    // neta, igual que 'seller' (para quien sí es intencional, ver comentario
    // arriba), mismo tipo de bug ya encontrado y corregido en /api/accounts.
    const isAdmin = auth.user.role === 'admin' || auth.user.role === 'admin_readonly'

    // Límites explícitos en hora de Bogotá (no naive `${date}T00:00:00`,
    // que Postgres interpreta en UTC y deja la ventana corrida 5 horas —
    // ver comentario de bogotaDayRange en lib/bogota-time.ts).
    const { from } = bogotaDayRange(fromDate)
    const { to } = bogotaDayRange(toDate)
    const supabase = createAuthenticatedClient(auth.token)
    // Paginado: con un rango largo puede haber más de 1000 ventas (límite
    // de Supabase por consulta).
    const data = await fetchAll<any>((a, b) =>
      supabase
        .from('orders')
        .select('*, order_items(*), payments(*)')
        .eq('channel', 'pos')
        .gte('created_at', from)
        .lt('created_at', to)
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
        .range(a, b)
    )

    const sales = (data || []) as any[]

    const workbook = new ExcelJS.Workbook()
    const sheet = workbook.addWorksheet(isRange ? 'Ventas' : 'Ventas del Día')

    const columns: { header: string; key: string; width: number }[] = [
      { header: 'Orden', key: 'orden', width: 16 },
      { header: 'Hora', key: 'hora', width: 10 },
      { header: 'Cliente', key: 'cliente', width: 22 },
      { header: 'Producto(s)', key: 'productos', width: 40 },
      { header: 'Cantidad', key: 'cantidad', width: 10 },
      { header: 'Total', key: 'total', width: 14 },
      { header: 'Método(s) de pago', key: 'metodos', width: 22 },
      { header: 'Estado', key: 'estado', width: 12 },
    ]
    if (isAdmin) {
      columns.splice(6, 0, { header: 'Costo', key: 'costo', width: 14 })
      columns.splice(7, 0, { header: 'Comisión', key: 'comision', width: 14 })
      columns.splice(8, 0, { header: 'Ganancia neta', key: 'ganancia', width: 14 })
    }
    if (isRange) columns.unshift({ header: 'Fecha', key: 'fecha', width: 12 })
    sheet.columns = columns

    let sumTotal = 0, sumCost = 0, sumCommission = 0, sumQty = 0

    for (const sale of sales) {
      const items = sale.order_items || []
      const payments = sale.payments || []
      const cost = items.reduce((s: number, i: any) => s + i.qty * (i.cost_cents || 0), 0)
      const commission = payments.reduce((s: number, p: any) => s + (p.commission_cents || 0), 0)
      const row: Record<string, any> = {
        fecha: bogotaDateOf(sale.created_at),
        orden: sale.order_number,
        hora: formatBogotaTime(sale.created_at),
        cliente: sale.customer_name || 'Cliente de mostrador',
        // "[montado]" (00075): producto montado, no da comisión.
        productos: items.map((i: any) => `${i.product_title}${i.product_talla ? ` (T:${i.product_talla})` : ''} x${i.qty}${i.is_mounted ? ' [montado]' : ''}`).join(', '),
        cantidad: items.reduce((s: number, i: any) => s + i.qty, 0),
        total: (sale.total_cents || 0) / 100,
        metodos: payments.map((p: any) => methodLabels[p.method] || p.method).join(' + '),
        estado: sale.status === 'cancelled' ? 'Cancelada' : 'Completada',
      }
      if (isAdmin) {
        row.costo = cost / 100
        row.comision = commission / 100
        row.ganancia = (sale.total_cents - cost) / 100
      }
      sheet.addRow(row)
      // Los totales no cuentan las canceladas (igual que la pantalla).
      if (sale.status !== 'cancelled') {
        sumTotal += sale.total_cents || 0
        sumCost += cost
        sumCommission += commission
        sumQty += row.cantidad
      }
    }

    if (isRange) {
      const totals: Record<string, any> = {
        productos: 'TOTAL (sin canceladas)',
        cantidad: sumQty,
        total: sumTotal / 100,
      }
      if (isAdmin) {
        totals.costo = sumCost / 100
        totals.comision = sumCommission / 100
        totals.ganancia = (sumTotal - sumCost) / 100
      }
      sheet.addRow(totals).font = { bold: true }
    }

    sheet.getRow(1).font = { bold: true }

    const buffer = await workbook.xlsx.writeBuffer()

    return new NextResponse(buffer as any, {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="ventas-${isRange ? `${fromDate}_a_${toDate}` : fromDate}.xlsx"`,
      },
    })
  } catch (error) {
    console.error('Error exporting daily sales:', error)
    return NextResponse.json({ error: 'Error al exportar las ventas' }, { status: 500 })
  }
}
