import { describe, it, expect } from 'vitest'
import { buildGeneralExpenses, filterGeneralRows, groupGeneralRows, NO_GENERAL_FILTERS, type GeneralExpenseInput, type GeneralInvoice } from '@/lib/finance/general-expenses'
import { generalExpensesReport } from '@/lib/finance/report-builders'
import { GMF_CATEGORY } from '@/lib/expense-categories'

const exp = (id: string, amount_cents: number, extra: Partial<GeneralExpenseInput> = {}): GeneralExpenseInput => ({
  id, date: '2026-12-05', description: id, amount_cents, category: 'Otro', account_id: 'nequi', visible_in_daily_sales: true, ...extra,
})
const inv = (id: string, amount_cents: number, extra: Partial<GeneralInvoice> = {}): GeneralInvoice => ({
  id, supplier: 'Proveedor X', description: id, amount_cents, status: 'pending', paid_at: null, arrived_on: '2026-12-01', account_id: null, ...extra,
})
const pay = (id: string, invoice_id: string, amount_cents: number, paid_at = '2026-12-06') => ({ id, invoice_id, amount_cents, account_id: 'nequi', notes: null, paid_at })

const expenses = [
  exp('aseo', 100_000, { gmf_cents: 400 }),
  exp('aseo-gmf', 400, { category: GMF_CATEGORY, parent_expense_id: 'aseo' }),
  exp('abono-gmf', 2_000, { category: GMF_CATEGORY, gmf_source: 'supplier_payment', gmf_source_id: 'p1' }),
  exp('transfer-gmf', 700, { category: GMF_CATEGORY, gmf_source: 'transfer', gmf_source_id: 't1' }),
  exp('arriendo', 300_000, { category: 'Arriendo', visible_in_daily_sales: false }),
  exp('retiro', 50_000, { category: 'Retiro del dueño', account_id: null, visible_in_daily_sales: false }),
  exp('prestamo', 80_000, { category: 'Montado', loan_id: 'l1' }),
]
const invoices = [
  inv('f1', 900_000),
  inv('f2', 40_000, { status: 'paid', paid_at: '2026-12-10' }), // pagada por fuera, sin abonos
  inv('f3', 60_000, { status: 'paid', arrived_on: '2026-11-30' }), // sin fecha de pago: cuenta en noviembre
  inv('f4', 70_000, { status: 'paid', paid_at: '2026-12-02' }), // tiene abono en noviembre
  inv('f5', 10_000), // pendiente, sin pagar
]
const payments = [pay('p1', 'f1', 500_000), pay('p2', 'f1', 100_000, '2027-01-01'), pay('p3', 'f4', 70_000, '2026-11-30')]
const g = buildGeneralExpenses({
  expenses, invoices, payments,
  accounts: [{ id: 'nequi', name: 'Nequi' }],
  fixed: { arriendo_cents: 300_000, sueldo_cents: 0, servicios_cents: 0, otros_gastos_cents: 0 },
  fromDate: '2026-12-01', toDate: '2027-01-01',
})
const row = (key: string) => g.rows.find((r) => r.key === key)!

describe('buildGeneralExpenses', () => {
  it('el total es la suma de los gastos más lo pagado en facturas, sin repetir el 4x1000', () => {
    const raw = expenses.reduce((s, e) => s + e.amount_cents, 0)
    expect(g.totals.total).toBe(raw + 500_000 + 40_000)
    expect(g.totals.gmf).toBe(400 + 2_000 + 700)
    expect(g.totals.expenses + g.totals.invoices).toBe(g.totals.total)
    expect(g.rows.reduce((s, r) => s + r.total_cents, 0)).toBe(g.totals.total)
  })

  it('el 4x1000 va en la fila de su gasto o abono; el de una transferencia, en la suya', () => {
    expect(row('g:aseo')).toMatchObject({ base_cents: 100_000, gmf_cents: 400, total_cents: 100_400 })
    expect(row('a:p1')).toMatchObject({ base_cents: 500_000, gmf_cents: 2_000, source: 'facturas', cls: 'proveedor' })
    expect(row('g:aseo-gmf')).toBeUndefined()
    expect(row('g:abono-gmf')).toBeUndefined()
    expect(row('g:transfer-gmf')).toMatchObject({ source: 'transferencias', total_cents: 700 })
  })

  it('facturas: abonos del periodo y pagadas sin abonos (misma regla de Finanzas → Año)', () => {
    expect(g.rows.filter((r) => r.source === 'facturas').map((r) => r.key).sort()).toEqual(['a:p1', 'f:f2'])
  })

  it('un 4x1000 cuyo gasto no está en la lista no se pierde', () => {
    const r = buildGeneralExpenses({ expenses: [expenses[1]], invoices: [], payments: [], accounts: [], fixed: null, fromDate: '2026-12-01', toDate: '2027-01-01' })
    expect(r.totals.total).toBe(400)
  })

  it('de dónde salió y cuánto resta utilidad', () => {
    expect(row('g:aseo').source).toBe('ventas_dia')
    expect(row('g:arriendo')).toMatchObject({ source: 'finanzas', coveredByFixed: true, counted_cents: 0 })
    expect(row('g:prestamo')).toMatchObject({ source: 'prestamos', counted_cents: 0 })
    // aseo + todos los 4x1000; no arriendo fijo, retiro, montado ni facturas.
    expect(g.totals.counted).toBe(100_000 + 400 + 2_000 + 700)
  })

  it('filtros, grupos y reporte suman lo mismo', () => {
    expect(filterGeneralRows(g.rows, { ...NO_GENERAL_FILTERS, search: 'proveedor x' })).toHaveLength(2)
    expect(filterGeneralRows(g.rows, { ...NO_GENERAL_FILTERS, source: 'prestamos' }).map((r) => r.key)).toEqual(['g:prestamo'])
    expect(filterGeneralRows(g.rows, { ...NO_GENERAL_FILTERS, account: '__none__' }).map((r) => r.key).sort()).toEqual(['f:f2', 'g:retiro'])
    expect(filterGeneralRows(g.rows, { ...NO_GENERAL_FILTERS, from: '2026-12-06', to: '2026-12-09' }).map((r) => r.key)).toEqual(['a:p1'])
    expect(groupGeneralRows(g.rows, (r) => r.category).reduce((s, x) => s + x.cents, 0)).toBe(g.totals.total)
    const doc = generalExpensesReport({ year: 2026, month: 12, rows: g.rows, filtered: false, manualAdjustments: [] }, 'X')
    expect(doc.sections[0].totals!.at(-1)).toBe(g.totals.total)
    expect(doc.sections).toHaveLength(3)
  })
})
