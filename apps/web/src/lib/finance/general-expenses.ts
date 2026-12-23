// Gastos generales (Cuentas → Gastos generales): TODO lo que se pagó en un
// periodo, en una sola lista: los gastos (Ventas del Día, Finanzas, préstamos,
// 4x1000) y los pagos de facturas a proveedores. Función pura, no escribe nada.
//
// Reglas:
//  - El 4x1000 automático es un gasto aparte en la base; aquí va en la misma
//    fila del gasto o abono que lo cobró. Si su origen no está en la lista (una
//    transferencia, por ejemplo) sale como una fila propia. Así:
//      total = Σ operating_expenses + Σ pagos de facturas (nada dos veces).
//  - Facturas: abonos por su fecha + facturas marcadas pagadas sin abonos, por
//    su fecha de pago o de llegada. Es la MISMA regla de "pagado a proveedores"
//    de Finanzas → Año (api/finance/year), para que los números coincidan.
//  - Las salidas por ajuste manual van aparte y NO suman: mezclan gastos con
//    correcciones de saldo y no hay forma segura de separarlas.

import { countsInUtility, expenseClass, isCoveredByFixed, EXPENSE_CLASS_LABEL, type ExpenseClass, type FixedMonthlyExpenses } from './expense-classes'
import type { MonthExpense } from './expenses-month'

export type GeneralSource = 'ventas_dia' | 'finanzas' | 'facturas' | 'prestamos' | 'transferencias'

export const GENERAL_SOURCE_LABEL: Record<GeneralSource, string> = {
  ventas_dia: 'Ventas del Día',
  finanzas: 'Finanzas',
  facturas: 'Facturas',
  prestamos: 'Préstamos',
  transferencias: 'Transferencia',
}

export const INVOICE_CATEGORY = 'Factura de proveedor'

export type GeneralClass = ExpenseClass | 'proveedor'
export const GENERAL_CLASS_LABEL: Record<GeneralClass, string> = { ...EXPENSE_CLASS_LABEL, proveedor: 'Pago a proveedor' }

export interface GeneralExpenseInput extends MonthExpense {
  gmf_source_id?: string | null
}
export interface GeneralInvoice {
  id: string
  supplier: string
  description: string
  amount_cents: number
  status: string
  paid_at: string | null
  /** Fecha de llegada, o de registro si no tiene (YYYY-MM-DD, hora Colombia). */
  arrived_on: string
  account_id: string | null
}
export interface GeneralInvoicePayment {
  id: string
  invoice_id: string
  amount_cents: number
  account_id: string | null
  notes: string | null
  paid_at: string
}
export interface ManualAdjustment { id: string; date: string; description: string | null; account_name: string; amount_cents: number }

export interface GeneralRow {
  key: string
  source: GeneralSource
  date: string
  concept: string
  /** Segunda línea: proveedor, "4x1000 automático…", etc. */
  detail: string | null
  notes: string | null
  category: string
  cls: GeneralClass
  account_id: string | null
  account_name: string | null
  base_cents: number
  gmf_cents: number
  total_cents: number
  /** Parte del total que resta en el estado de resultados. */
  counted_cents: number
  coveredByFixed: boolean
  /** El gasto original, para editarlo o eliminarlo (null en facturas). */
  expense: GeneralExpenseInput | null
}

export interface GeneralExpenses {
  rows: GeneralRow[]
  totals: { total: number; expenses: number; invoices: number; gmf: number; counted: number; count: number; invoiceCount: number }
}

function expenseSource(e: GeneralExpenseInput): GeneralSource {
  if (e.gmf_source === 'transfer') return 'transferencias'
  if (e.gmf_source === 'supplier_payment') return 'facturas'
  if (e.loan_id || e.gmf_source === 'loan') return 'prestamos'
  return e.visible_in_daily_sales === false ? 'finanzas' : 'ventas_dia'
}

export function buildGeneralExpenses(input: {
  /** Gastos del periodo. */
  expenses: GeneralExpenseInput[]
  /** Todas las facturas y todos los abonos (para saber cuáles se pagaron sin abonos). */
  invoices: GeneralInvoice[]
  payments: GeneralInvoicePayment[]
  accounts: { id: string; name: string }[]
  fixed: FixedMonthlyExpenses | null
  /** Periodo [fromDate, toDate), YYYY-MM-DD. */
  fromDate: string
  toDate: string
}): GeneralExpenses {
  const { expenses, invoices, payments, fixed, fromDate, toDate } = input
  const inPeriod = (d: string) => d >= fromDate && d < toDate
  const names = new Map(input.accounts.map((a) => [a.id, a.name]))
  const accountName = (id: string | null) => (id ? names.get(id) ?? 'Cuenta borrada' : null)
  const invoiceById = new Map(invoices.map((i) => [i.id, i]))
  const periodPayments = payments.filter((p) => inPeriod(p.paid_at))

  // 4x1000 que se pega a la fila de su gasto o de su abono.
  const expenseIds = new Set(expenses.map((e) => e.id))
  const paymentIds = new Set(periodPayments.map((p) => p.id))
  const gmfByOwner = new Map<string, number>()
  const ownRows: GeneralExpenseInput[] = []
  for (const e of expenses) {
    const owner =
      e.parent_expense_id && expenseIds.has(e.parent_expense_id) ? `g:${e.parent_expense_id}`
      : e.gmf_source === 'supplier_payment' && e.gmf_source_id && paymentIds.has(e.gmf_source_id) ? `a:${e.gmf_source_id}`
      : null
    if (owner) gmfByOwner.set(owner, (gmfByOwner.get(owner) || 0) + e.amount_cents)
    else ownRows.push(e)
  }

  const rows: GeneralRow[] = ownRows.map((e) => {
    const key = `g:${e.id}`
    const gmf = gmfByOwner.get(key) || 0
    const cls = expenseClass(e.category)
    return {
      key,
      source: expenseSource(e),
      date: e.date,
      concept: e.description,
      detail: null,
      notes: e.notes || null,
      category: e.category,
      cls,
      account_id: e.account_id,
      account_name: accountName(e.account_id),
      base_cents: e.amount_cents,
      gmf_cents: gmf,
      total_cents: e.amount_cents + gmf,
      counted_cents: (countsInUtility(e.category, fixed) ? e.amount_cents : 0) + gmf,
      coveredByFixed: cls === 'operativo' && isCoveredByFixed(e.category, fixed),
      expense: e,
    }
  })

  const invoiceRow = (
    key: string, date: string, invoice: GeneralInvoice | undefined, amount: number, accountId: string | null, notes: string | null, withoutPayments: boolean
  ): GeneralRow => {
    const gmf = gmfByOwner.get(key) || 0
    return {
      key,
      source: 'facturas',
      date,
      concept: `${invoice?.supplier || 'Proveedor'} — ${invoice?.description || 'Factura'}`,
      detail: withoutPayments ? 'Factura marcada como pagada, sin abonos registrados' : invoice && amount < invoice.amount_cents ? 'Abono a factura' : 'Pago de factura',
      notes,
      category: INVOICE_CATEGORY,
      cls: 'proveedor',
      account_id: accountId,
      account_name: accountName(accountId),
      base_cents: amount,
      gmf_cents: gmf,
      total_cents: amount + gmf,
      counted_cents: gmf, // el 4x1000 sí es gasto financiero
      coveredByFixed: false,
      expense: null,
    }
  }
  for (const p of periodPayments) {
    rows.push(invoiceRow(`a:${p.id}`, p.paid_at, invoiceById.get(p.invoice_id), p.amount_cents, p.account_id, p.notes, false))
  }
  const withPayments = new Set(payments.map((p) => p.invoice_id))
  for (const i of invoices) {
    if (i.status !== 'paid' || withPayments.has(i.id) || i.amount_cents <= 0) continue
    const date = i.paid_at || i.arrived_on
    if (inPeriod(date)) rows.push(invoiceRow(`f:${i.id}`, date, i, i.amount_cents, i.account_id, null, true))
  }

  rows.sort((a, b) => a.date.localeCompare(b.date))
  const sum = (list: GeneralRow[], pick: (r: GeneralRow) => number) => list.reduce((s, r) => s + pick(r), 0)
  const invoiceRows = rows.filter((r) => r.cls === 'proveedor')
  const otherRows = rows.filter((r) => r.cls !== 'proveedor')
  return {
    rows,
    totals: {
      total: sum(rows, (r) => r.total_cents),
      expenses: sum(otherRows, (r) => r.total_cents),
      invoices: sum(invoiceRows, (r) => r.total_cents),
      gmf: sum(rows, (r) => r.gmf_cents + (r.expense?.parent_expense_id || r.expense?.gmf_source ? r.base_cents : 0)),
      counted: sum(rows, (r) => r.counted_cents),
      count: rows.length,
      invoiceCount: invoiceRows.length,
    },
  }
}

export interface GeneralFilters { search: string; source: '' | GeneralSource; category: string; account: string; from: string; to: string }
export const NO_GENERAL_FILTERS: GeneralFilters = { search: '', source: '', category: '', account: '', from: '', to: '' }

/** `account`: '' = todas, '__none__' = sin cuenta, o el id. */
export function filterGeneralRows(rows: GeneralRow[], f: GeneralFilters): GeneralRow[] {
  const q = f.search.trim().toLowerCase()
  return rows.filter((r) => {
    if (q && !`${r.concept} ${r.category} ${r.account_name || ''} ${r.notes || ''}`.toLowerCase().includes(q)) return false
    if (f.source && r.source !== f.source) return false
    if (f.category && r.category !== f.category) return false
    if (f.account === '__none__' ? r.account_id !== null : f.account && r.account_id !== f.account) return false
    if (f.from && r.date < f.from) return false
    if (f.to && r.date > f.to) return false
    return true
  })
}

/** Agrupa por categoría o cuenta, de mayor a menor (el 4x1000 va con su gasto). */
export function groupGeneralRows(rows: GeneralRow[], label: (r: GeneralRow) => string): { label: string; cents: number; count: number }[] {
  const groups = new Map<string, { label: string; cents: number; count: number }>()
  for (const r of rows) {
    const g = groups.get(label(r)) || { label: label(r), cents: 0, count: 0 }
    g.cents += r.total_cents
    g.count += 1
    groups.set(g.label, g)
  }
  return Array.from(groups.values()).sort((a, b) => b.cents - a.cents)
}
