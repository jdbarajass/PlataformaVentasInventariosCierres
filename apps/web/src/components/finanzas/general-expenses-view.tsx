'use client'

import { useState, useEffect, useCallback, useMemo } from 'react'
import Link from 'next/link'
import { ChevronLeft, ChevronRight, ExternalLink, Loader2, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useToast } from '@/components/ui/use-toast'
import { ExpenseForm, confirmAndDeleteExpense, editExpenseForm, newExpenseForm, type ExpenseAccount, type ExpenseFormValues } from '@/components/finanzas/expense-form'
import { gmfSourceNote, loanExpenseNote } from '@/components/finanzas/expense-gmf-summary'
import { ExportButtons } from '@/components/finanzas/export-buttons'
import { useLatestRequest } from '@/lib/use-latest-request'
import { bogotaDateStr } from '@/lib/bogota-time'
import { EXPENSE_CATEGORIES } from '@/lib/expense-categories'
import type { FixedMonthlyExpenses } from '@/lib/finance/expense-classes'
import {
  filterGeneralRows, groupGeneralRows, GENERAL_CLASS_LABEL, GENERAL_SOURCE_LABEL, NO_GENERAL_FILTERS,
  type GeneralClass, type GeneralExpenses, type GeneralFilters, type GeneralRow, type GeneralSource, type ManualAdjustment,
} from '@/lib/finance/general-expenses'
import { formatPrice, MONTH_NAMES } from '@/lib/finance/format'
import { shiftMonth } from '@/lib/finance/periods'
import { generalExpensesReport } from '@/lib/finance/report-builders'
import { BRAND } from '@/config/brand'

// Cuentas → Gastos generales: todo lo que se pagó en el mes o en el año, gastos
// y facturas de proveedores juntos (formato de Cuentas → Gastos de KOAJ).
// Cálculo en lib/finance/general-expenses.ts.

interface GeneralResponse extends GeneralExpenses {
  year: number
  month: number | null
  fromDate: string
  toDate: string
  fixedConfig: FixedMonthlyExpenses | null
  accounts: ExpenseAccount[]
  manualAdjustments: ManualAdjustment[]
}

const BADGE: Record<GeneralClass, string> = {
  operativo: 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
  financiero: 'bg-orange-500/15 text-orange-800 dark:text-orange-300',
  inversion: 'bg-violet-500/15 text-violet-800 dark:text-violet-300',
  retiro: 'bg-pink-500/15 text-pink-800 dark:text-pink-300',
  montado: 'bg-teal-500/15 text-teal-800 dark:text-teal-300',
  proveedor: 'bg-blue-500/15 text-blue-800 dark:text-blue-300',
}
const selectCls = 'min-w-0 rounded-lg border bg-background px-3 py-2 text-sm touch:h-11'

const canChange = (r: GeneralRow) => !!r.expense && !r.expense.parent_expense_id && !r.expense.loan_id
/** Líneas de aclaración debajo del concepto. */
const rowNotes = (r: GeneralRow): string[] =>
  [r.detail, r.expense && gmfSourceNote(r.expense), r.expense && loanExpenseNote(r.expense), r.notes && `Obs.: ${r.notes}`].filter((x): x is string => !!x)

function CategoryBadge({ row }: { row: GeneralRow }) {
  return <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${BADGE[row.cls]}`}>{row.category}</span>
}

function Breakdown({ title, items }: { title: string; items: { label: string; cents: number; count: number }[] }) {
  return (
    <div className="rounded-xl border bg-card p-4 text-sm sm:p-6">
      <h2 className="mb-2 text-lg font-semibold">{title}</h2>
      <div className="divide-y">
        {items.map((g) => (
          <div key={g.label} className="flex items-center justify-between gap-3 py-2">
            <div className="min-w-0"><p className="font-medium">{g.label}</p><p className="text-xs text-muted-foreground">{g.count} {g.count === 1 ? 'pago' : 'pagos'}</p></div>
            <p className="shrink-0 tabular-nums">{formatPrice(g.cents)}</p>
          </div>
        ))}
      </div>
    </div>
  )
}

export function GeneralExpensesView({ accessToken, canEdit, onChanged }: {
  accessToken: string | undefined
  canEdit: boolean
  /** Un gasto se registró, editó o eliminó: cambian los saldos de las cuentas. */
  onChanged: () => void
}) {
  const today = bogotaDateStr(new Date())
  const currentYear = Number(today.slice(0, 4))
  const [year, setYear] = useState(currentYear)
  const [month, setMonth] = useState(Number(today.slice(5, 7))) // 0 = todo el año
  const [data, setData] = useState<GeneralResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [filters, setFilters] = useState<GeneralFilters>(NO_GENERAL_FILTERS)
  const [form, setForm] = useState<ExpenseFormValues | null>(null)
  const { toast } = useToast()
  const beginRequest = useLatestRequest()

  const fetchData = useCallback(async () => {
    if (!accessToken) return
    const isStale = beginRequest()
    setLoading(true)
    setLoadError(null)
    try {
      const res = await fetch(`/api/finance/general-expenses?year=${year}${month ? `&month=${month}` : ''}`, { headers: { Authorization: `Bearer ${accessToken}` } })
      const json = await res.json().catch(() => null)
      if (isStale()) return
      if (!res.ok) {
        setLoadError(json?.error || 'No se pudieron cargar los gastos generales.')
        return
      }
      setData(json.data)
    } catch (error) {
      console.error('Error loading general expenses:', error)
      if (!isStale()) setLoadError('No se pudieron cargar los gastos generales. Intenta de nuevo.')
    } finally {
      if (!isStale()) setLoading(false)
    }
  }, [accessToken, year, month, beginRequest])

  useEffect(() => { fetchData() }, [fetchData])
  useEffect(() => { setFilters(NO_GENERAL_FILTERS); setForm(null) }, [year, month])

  const rows = useMemo(() => (data ? filterGeneralRows(data.rows, filters) : []), [data, filters])

  const afterChange = () => { fetchData(); onChanged() }
  const openForm = (values: ExpenseFormValues) => {
    setForm(values)
    window.scrollTo({ top: 0, behavior: 'smooth' }) // el formulario está arriba de la lista
  }
  const openNew = () => {
    if (!data) return
    openForm(newExpenseForm(today >= data.fromDate && today < data.toDate ? today : data.fromDate))
  }
  const remove = async (r: GeneralRow) => {
    if (r.expense && (await confirmAndDeleteExpense(r.expense, accessToken, toast))) afterChange()
  }

  // Flechas: mes a mes, o año a año si se está viendo el año completo.
  const minYear = currentYear - 2
  const step = (delta: number) => (month ? shiftMonth(year, month, delta) : { year: year + delta, month: 0 })
  const canStep = (delta: number) => { const t = step(delta); return t.year >= minYear && t.year <= currentYear }
  const go = (delta: number) => { const t = step(delta); setYear(t.year); setMonth(t.month) }
  const periodUnit = month ? 'Mes' : 'Año'

  const periodPicker = (
    <div className="flex gap-2 max-sm:w-full">
      <Button variant="outline" size="sm" className="h-auto rounded-lg px-2 touch:h-11 touch:w-11" onClick={() => go(-1)} disabled={!canStep(-1)} aria-label={`${periodUnit} anterior`}><ChevronLeft className="h-4 w-4" /></Button>
      <select value={month} onChange={(e) => setMonth(Number(e.target.value))} aria-label="Mes" className={`${selectCls} max-sm:flex-1`}>
        <option value={0}>Todo el año</option>
        {MONTH_NAMES.map((name, i) => <option key={name} value={i + 1}>{name}</option>)}
      </select>
      <select value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label="Año" className={`${selectCls} w-24`}>
        {[currentYear - 2, currentYear - 1, currentYear].map((y) => <option key={y} value={y}>{y}</option>)}
      </select>
      <Button variant="outline" size="sm" className="h-auto rounded-lg px-2 touch:h-11 touch:w-11" onClick={() => go(1)} disabled={!canStep(1)} aria-label={`${periodUnit} siguiente`}><ChevronRight className="h-4 w-4" /></Button>
    </div>
  )

  if (loadError || !data) {
    return (
      <div className="space-y-6">
        {periodPicker}
        {loadError ? (
          <div className="flex flex-col items-center gap-3 rounded-xl border bg-card p-8 text-center">
            <p className="text-sm text-muted-foreground">{loadError}</p>
            <Button variant="outline" className="rounded-lg" onClick={fetchData}>Reintentar</Button>
          </div>
        ) : (
          <div className="flex h-40 items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-muted-foreground" /></div>
        )}
      </div>
    )
  }

  const { totals, manualAdjustments } = data
  const periodName = data.month ? `${MONTH_NAMES[data.month - 1].toLowerCase()} de ${data.year}` : `${data.year}`
  const filtered = rows.length !== data.rows.length
  const shownTotal = rows.reduce((s, r) => s + r.total_cents, 0)
  const shownGmf = rows.reduce((s, r) => s + r.gmf_cents, 0)
  const rowCategories = Array.from(new Set(data.rows.map((r) => r.category))).sort((a, b) => a.localeCompare(b))
  const rowSources = Array.from(new Set(data.rows.map((r) => r.source)))
  const formCategories = Array.from(new Set([...EXPENSE_CATEGORIES, ...data.rows.filter((r) => r.expense).map((r) => r.category)]))

  const actions = (r: GeneralRow) => (
    <>
      {canEdit && canChange(r) && (
        <>
          {!r.expense!.gmf_source && (
            <Button variant="ghost" size="sm" className="h-8 w-8 p-0 touch:h-11 touch:w-11" onClick={() => openForm(editExpenseForm(r.expense!))} aria-label={`Editar ${r.concept}`}><Pencil className="h-4 w-4" /></Button>
          )}
          <Button variant="ghost" size="sm" className="h-8 w-8 p-0 text-red-500 touch:h-11 touch:w-11" onClick={() => remove(r)} aria-label={`Eliminar ${r.concept}`}><Trash2 className="h-4 w-4" /></Button>
        </>
      )}
      {r.cls === 'proveedor' && (
        <Link href="/admin/facturas" className="inline-flex h-8 items-center gap-1 text-xs text-primary hover:underline touch:h-11" aria-label={`Ver en Facturas: ${r.concept}`}>
          Facturas <ExternalLink className="h-3 w-3" aria-hidden />
        </Link>
      )}
    </>
  )

  return (
    <div className={`space-y-6 ${loading ? 'opacity-60 transition-opacity' : ''}`} aria-busy={loading}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {periodPicker}
        <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
          <ExportButtons getDoc={() => generalExpensesReport({ year: data.year, month: data.month, rows, filtered, manualAdjustments }, BRAND.name)} disabled={loading} />
          {canEdit && (
            <Button size="sm" className="rounded-lg touch:h-11 max-sm:w-full" onClick={openNew}>
              <Plus className="mr-2 h-4 w-4" /> Registrar gasto
            </Button>
          )}
        </div>
      </div>

      {form && (
        <ExpenseForm
          key={form.id || 'nuevo'}
          initial={form}
          accounts={data.accounts}
          categories={formCategories}
          fixedConfig={data.fixedConfig}
          accessToken={accessToken}
          onClose={() => setForm(null)}
          onDone={afterChange}
        />
      )}

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <div className="col-span-2 rounded-xl border bg-card p-3 sm:p-4 lg:col-span-1">
          <p className="text-sm text-muted-foreground">Total pagado en {periodName}</p>
          <p className="text-lg font-bold text-red-600 sm:text-2xl dark:text-red-400">{formatPrice(totals.total)}</p>
          <p className="text-xs text-muted-foreground">{totals.count} {totals.count === 1 ? 'pago' : 'pagos'}, incluye {formatPrice(totals.gmf)} de 4x1000</p>
        </div>
        <div className="rounded-xl border bg-card p-3 sm:p-4">
          <p className="text-sm text-muted-foreground">Gastos</p>
          <p className="text-lg font-bold sm:text-2xl">{formatPrice(totals.expenses)}</p>
          <p className="text-xs text-muted-foreground">Los de Ventas del Día y Finanzas</p>
        </div>
        <div className="rounded-xl border bg-card p-3 sm:p-4">
          <p className="text-sm text-muted-foreground">Facturas de proveedores</p>
          <p className="text-lg font-bold sm:text-2xl">{formatPrice(totals.invoices)}</p>
          <p className="text-xs text-muted-foreground">{totals.invoiceCount} {totals.invoiceCount === 1 ? 'pago' : 'pagos'}, con su 4x1000</p>
        </div>
        <div className="col-span-2 rounded-xl border bg-card p-3 sm:p-4 lg:col-span-1">
          <p className="text-sm text-muted-foreground">Restan utilidad</p>
          <p className="text-lg font-bold sm:text-2xl">{formatPrice(totals.counted)}</p>
          <p className="text-xs text-muted-foreground">Las facturas no restan aquí: la mercancía se descuenta como costo al venderla</p>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border bg-card">
        <div className="grid gap-2 p-4 sm:grid-cols-2 lg:grid-cols-5">
          <label className="relative sm:col-span-2">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} placeholder="Buscar concepto o proveedor…" aria-label="Buscar" className="rounded-lg pl-9 touch:h-11" />
          </label>
          <select value={filters.source} onChange={(e) => setFilters({ ...filters, source: e.target.value as GeneralFilters['source'] })} aria-label="De dónde" className={selectCls}>
            <option value="">De dónde: todos</option>
            {rowSources.map((s: GeneralSource) => <option key={s} value={s}>{GENERAL_SOURCE_LABEL[s]}</option>)}
          </select>
          <select value={filters.category} onChange={(e) => setFilters({ ...filters, category: e.target.value })} aria-label="Categoría" className={selectCls}>
            <option value="">Todas las categorías</option>
            {rowCategories.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <select value={filters.account} onChange={(e) => setFilters({ ...filters, account: e.target.value })} aria-label="Cuenta" className={selectCls}>
            <option value="">Todas las cuentas</option>
            <option value="__none__">Sin cuenta</option>
            {data.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
          <div className="grid min-w-0 grid-cols-2 gap-2 sm:col-span-2">
            <Input type="date" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} aria-label="Desde" title="Desde" className="min-w-0 rounded-lg touch:h-11" />
            <Input type="date" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} aria-label="Hasta" title="Hasta" className="min-w-0 rounded-lg touch:h-11" />
          </div>
        </div>
        {filtered && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-muted/30 px-4 py-2 text-sm">
            <span>{rows.length} de {data.rows.length} pagos · <strong className="tabular-nums">{formatPrice(shownTotal)}</strong></span>
            <Button variant="ghost" size="sm" className="rounded-lg touch:h-11" onClick={() => setFilters(NO_GENERAL_FILTERS)}>Quitar filtros</Button>
          </div>
        )}

        {rows.length === 0 ? (
          <p className="border-t px-4 py-6 text-sm text-muted-foreground">{data.rows.length ? 'Ningún pago coincide con los filtros.' : `No hay gastos ni pagos de facturas en ${periodName}.`}</p>
        ) : (
          <>
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-zinc-800 text-left text-xs uppercase tracking-wide text-white dark:bg-zinc-900">
                    <th className="px-4 py-3 font-semibold">Fecha</th>
                    <th className="px-3 py-3 font-semibold">Concepto</th>
                    <th className="px-3 py-3 font-semibold">Categoría</th>
                    <th className="px-3 py-3 font-semibold">Medio</th>
                    <th className="px-3 py-3 font-semibold">De dónde</th>
                    <th className="px-3 py-3 text-right font-semibold">4x1000</th>
                    <th className="px-3 py-3 text-right font-semibold">Total</th>
                    <th className="px-4 py-3"><span className="sr-only">Acciones</span></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.key} className="border-b align-top">
                      <td className="whitespace-nowrap px-4 py-3 tabular-nums">{r.date}</td>
                      <td className="min-w-[14rem] px-3 py-3">
                        <p className="break-words">{r.concept}</p>
                        {rowNotes(r).map((n) => <p key={n} className="whitespace-pre-wrap break-words text-xs text-muted-foreground">{n}</p>)}
                      </td>
                      <td className="min-w-[11rem] px-3 py-3">
                        <CategoryBadge row={r} />
                        <p className="mt-1 text-xs text-muted-foreground">{GENERAL_CLASS_LABEL[r.cls]}{r.coveredByFixed ? ' · ya está en gastos fijos' : ''}</p>
                      </td>
                      <td className="px-3 py-3 text-xs text-muted-foreground">{r.account_name || 'Sin cuenta'}: <span className="whitespace-nowrap tabular-nums">{formatPrice(r.base_cents)}</span></td>
                      <td className="whitespace-nowrap px-3 py-3 text-xs text-muted-foreground">{GENERAL_SOURCE_LABEL[r.source]}</td>
                      <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums text-orange-700 dark:text-orange-300">{r.gmf_cents ? formatPrice(r.gmf_cents) : '—'}</td>
                      <td className="whitespace-nowrap px-3 py-3 text-right font-semibold tabular-nums text-red-600 dark:text-red-400">−{formatPrice(r.total_cents)}</td>
                      <td className="whitespace-nowrap px-4 py-2 text-right">{actions(r)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-muted/40 font-semibold">
                    <td className="px-4 py-3" colSpan={5}>Total ({rows.length} {rows.length === 1 ? 'pago' : 'pagos'})</td>
                    <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">{formatPrice(shownGmf)}</td>
                    <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums text-red-600 dark:text-red-400">−{formatPrice(shownTotal)}</td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>

            <div className="divide-y border-t lg:hidden">
              {rows.map((r) => (
                <div key={r.key} className="px-4 py-3 text-sm">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <p className="break-words font-medium">{r.concept}</p>
                      <CategoryBadge row={r} />
                      <p className="text-xs text-muted-foreground">{r.date} · {r.account_name || 'Sin cuenta'} · {GENERAL_SOURCE_LABEL[r.source]}</p>
                      {rowNotes(r).map((n) => <p key={n} className="whitespace-pre-wrap break-words text-xs text-muted-foreground">{n}</p>)}
                    </div>
                    <div className="shrink-0 text-right tabular-nums">
                      <p className="font-semibold text-red-600 dark:text-red-400">−{formatPrice(r.total_cents)}</p>
                      {r.gmf_cents > 0 && <p className="text-xs text-orange-700 dark:text-orange-300">4x1000: {formatPrice(r.gmf_cents)}</p>}
                    </div>
                  </div>
                  <div className="flex justify-end">{actions(r)}</div>
                </div>
              ))}
              <div className="flex justify-between bg-muted/40 px-4 py-3 text-sm font-semibold">
                <span>Total</span><span className="tabular-nums text-red-600 dark:text-red-400">−{formatPrice(shownTotal)}</span>
              </div>
            </div>
          </>
        )}
      </div>

      {rows.length > 0 && (
        <div className="grid gap-4 lg:grid-cols-2">
          {!data.month && (
            <div className="lg:col-span-2">
              <Breakdown title="Por mes" items={groupGeneralRows(rows, (r) => r.date.slice(0, 7)).sort((a, b) => a.label.localeCompare(b.label)).map((g) => ({ ...g, label: MONTH_NAMES[Number(g.label.slice(5, 7)) - 1] }))} />
            </div>
          )}
          <Breakdown title="Por categoría" items={groupGeneralRows(rows, (r) => r.category)} />
          <Breakdown title="Por cuenta" items={groupGeneralRows(rows, (r) => r.account_name || 'Sin cuenta')} />
        </div>
      )}

      {manualAdjustments.length > 0 && (
        <details className="rounded-xl border bg-card p-4 text-sm sm:p-6">
          <summary className="cursor-pointer font-semibold">
            Salidas por ajuste manual: {formatPrice(manualAdjustments.reduce((s, m) => s + m.amount_cents, 0))} ({manualAdjustments.length}), no suman arriba
          </summary>
          <p className="mt-2 text-xs text-muted-foreground">
            Son los ajustes que restaron saldo en Cuentas. Van aparte porque mezclan gastos con correcciones de saldo, y algunos pueden repetir una factura o un gasto ya registrado.
          </p>
          <div className="mt-3 divide-y">
            {manualAdjustments.map((m) => (
              <div key={m.id} className="flex items-start justify-between gap-3 py-2">
                <div className="min-w-0"><p className="break-words">{m.description || 'Ajuste manual'}</p><p className="text-xs text-muted-foreground">{m.date} · {m.account_name}</p></div>
                <p className="shrink-0 tabular-nums">−{formatPrice(m.amount_cents)}</p>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  )
}
