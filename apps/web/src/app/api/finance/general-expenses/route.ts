import { NextRequest, NextResponse } from 'next/server'
import { getServiceSupabase } from '@/lib/supabase'
import { requireAuth } from '@/lib/auth-helpers'
import { bogotaDateStr } from '@/lib/bogota-time'
import { monthPeriod } from '@/lib/finance/periods'
import { fetchAll } from '@/lib/finance/queries'
import { buildGeneralExpenses, type GeneralExpenseInput, type GeneralInvoice, type GeneralInvoicePayment, type ManualAdjustment } from '@/lib/finance/general-expenses'
import type { FixedMonthlyExpenses } from '@/lib/finance/expense-classes'

// GET /api/finance/general-expenses?year=YYYY[&month=M]
// Todo lo que se pagó en el mes (o en el año, sin month): gastos + facturas de
// proveedores (Cuentas → Gastos generales). Solo admin (el de solo lectura
// puede ver). No escribe: los gastos se editan por /api/operating-expenses y
// los abonos se manejan en Facturas.
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request, ['admin'])
    if (!auth.success) return auth.response

    const params = new URL(request.url).searchParams
    const year = Number(params.get('year'))
    const month = params.get('month') ? Number(params.get('month')) : null
    if (!Number.isInteger(year) || year < 2000 || year > 2100 || (month !== null && (!Number.isInteger(month) || month < 1 || month > 12))) {
      return NextResponse.json({ error: 'Parámetros year y month inválidos' }, { status: 400 })
    }

    const supabase = getServiceSupabase()
    const { fromDate, fromISO } = monthPeriod(year, month ?? 1)
    const { toDate, toISO } = monthPeriod(year, month ?? 12)

    const [{ data: settings, error: settingsError }, expenses, invoices, payments, accounts, adjustments] = await Promise.all([
      supabase.from('store_settings').select('fixed_monthly_expenses').eq('id', 1).single(),
      fetchAll<GeneralExpenseInput>((a, b) =>
        supabase.from('operating_expenses').select('*').gte('date', fromDate).lt('date', toDate).order('date').order('created_at').order('id').range(a, b)
      ),
      fetchAll<Omit<GeneralInvoice, 'arrived_on'> & { arrival_date: string | null; created_at: string }>((a, b) =>
        supabase.from('supplier_invoices').select('id, supplier, description, amount_cents, status, paid_at, arrival_date, created_at, account_id').order('id').range(a, b)
      ),
      fetchAll<GeneralInvoicePayment>((a, b) =>
        supabase.from('supplier_invoice_payments').select('id, invoice_id, amount_cents, account_id, notes, paid_at').order('id').range(a, b)
      ),
      fetchAll<{ id: string; name: string; active: boolean; balance_cents: number; payment_method: string }>((a, b) =>
        supabase.from('accounts').select('id, name, active, balance_cents, payment_method').order('sort_order').order('id').range(a, b)
      ),
      // El admin de solo lectura no ve los movimientos de las cuentas (igual
      // que en Cuentas → Movimientos).
      auth.user.role === 'admin'
        ? fetchAll<{ id: string; account_id: string; amount_cents: number; description: string | null; created_at: string }>((a, b) =>
            supabase
              .from('account_movements')
              .select('id, account_id, amount_cents, description, created_at')
              .eq('type', 'manual_adjustment')
              .lt('amount_cents', 0)
              .gte('created_at', fromISO)
              .lt('created_at', toISO)
              .order('created_at')
              .order('id')
              .range(a, b)
          )
        : Promise.resolve([]),
    ])
    if (settingsError) throw settingsError
    const fixed = ((settings as any)?.fixed_monthly_expenses || null) as FixedMonthlyExpenses | null

    const summary = buildGeneralExpenses({
      expenses: expenses.map((e) => ({ ...e, amount_cents: Number(e.amount_cents), gmf_cents: Number(e.gmf_cents || 0) })),
      invoices: invoices.map(({ arrival_date, created_at, ...i }) => ({ ...i, amount_cents: Number(i.amount_cents), arrived_on: arrival_date || bogotaDateStr(new Date(created_at)) })),
      payments: payments.map((p) => ({ ...p, amount_cents: Number(p.amount_cents) })),
      accounts,
      fixed,
      fromDate,
      toDate,
    })
    const accountName = new Map(accounts.map((a) => [a.id, a.name]))
    const manualAdjustments: ManualAdjustment[] = adjustments.map((m) => ({
      id: m.id,
      date: bogotaDateStr(new Date(m.created_at)),
      description: m.description,
      account_name: accountName.get(m.account_id) ?? 'Cuenta borrada',
      amount_cents: -Number(m.amount_cents),
    }))

    return NextResponse.json({
      data: {
        year,
        month,
        fromDate,
        toDate,
        fixedConfig: fixed,
        accounts: accounts.map((a) => ({ ...a, balance_cents: Number(a.balance_cents) })),
        manualAdjustments,
        ...summary,
      },
    })
  } catch (error) {
    console.error('Error building general expenses:', error)
    return NextResponse.json({ error: 'Error al cargar los gastos generales' }, { status: 500 })
  }
}
