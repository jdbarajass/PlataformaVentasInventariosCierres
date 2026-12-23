'use client'

import { useState } from 'react'
import { Loader2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { MoneyInput } from '@/components/ui/money-input'
import { Textarea } from '@/components/ui/textarea'
import { ExpenseGmfSummary } from '@/components/finanzas/expense-gmf-summary'
import { useToast } from '@/components/ui/use-toast'
import { confirmSinCuenta } from '@/lib/confirm-sin-cuenta'
import { expenseCategoryNote, type FixedMonthlyExpenses } from '@/lib/finance/expense-classes'
import type { MonthExpense } from '@/lib/finance/expenses-month'
import { formatPrice } from '@/lib/finance/format'

// Registrar / editar / eliminar un gasto desde Finanzas → Gastos y desde
// Cuentas → Gastos generales. Usa /api/operating-expenses (mismas reglas de
// saldo, 4x1000 y auditoría que Ventas del Día).

export interface ExpenseAccount { id: string; name: string; active: boolean; balance_cents: number; payment_method?: string }
export interface ExpenseFormValues { id: string | null; date: string; description: string; category: string; amount: string; account_id: string; notes: string; apply_gmf: boolean }

export const newExpenseForm = (date: string): ExpenseFormValues =>
  ({ id: null, date, description: '', category: '', amount: '', account_id: '', notes: '', apply_gmf: true })

export const editExpenseForm = (r: MonthExpense): ExpenseFormValues =>
  // apply_gmf conserva lo que tenía: un gasto viejo (sin 4x1000) no lo cobra de golpe al editarlo.
  ({ id: r.id, date: r.date, description: r.description, category: r.category, amount: String(Math.round(r.amount_cents / 100)), account_id: r.account_id || '', notes: r.notes || '', apply_gmf: Number(r.gmf_cents || 0) > 0 })

/** Pide confirmación y elimina el gasto (la plata vuelve a su cuenta). true si se eliminó. */
export async function confirmAndDeleteExpense(r: MonthExpense, accessToken: string | undefined, toast: ReturnType<typeof useToast>['toast']): Promise<boolean> {
  if (!accessToken) return false
  const gmf = Number(r.gmf_cents || 0)
  const back = r.account_id ? (gmf > 0 ? ` La plata (con su 4x1000 de ${formatPrice(gmf)}) vuelve a su cuenta.` : ' La plata vuelve a su cuenta.') : ''
  if (!confirm(`¿Eliminar el gasto "${r.description}" por ${formatPrice(r.amount_cents + gmf)}?${back}`)) return false
  try {
    const res = await fetch(`/api/operating-expenses/${r.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${accessToken}` } })
    const json = await res.json().catch(() => null)
    if (!res.ok) throw new Error(json?.error || 'No se pudo eliminar el gasto')
    toast({ title: 'Gasto eliminado' })
    return true
  } catch (error: any) {
    toast({ title: 'Error', description: error.message, variant: 'destructive' })
    return false
  }
}

export function ExpenseForm({ initial, accounts, categories, fixedConfig, accessToken, onClose, onDone }: {
  initial: ExpenseFormValues
  accounts: ExpenseAccount[]
  categories: string[]
  fixedConfig: FixedMonthlyExpenses | null
  accessToken: string | undefined
  onClose: () => void
  /** Después de intentar guardar, salga bien o mal: volver a cargar los datos. */
  onDone: () => void
}) {
  const [form, setForm] = useState(initial)
  const [saving, setSaving] = useState(false)
  const { toast } = useToast()

  const save = async () => {
    if (!accessToken) return
    const amount_cents = Math.round((parseFloat(form.amount) || 0) * 100)
    if (!form.description.trim() || !form.category || amount_cents <= 0 || !form.date) {
      toast({ title: 'Faltan datos', description: 'Fecha, descripción, categoría y monto son obligatorios.', variant: 'destructive' })
      return
    }
    if (!confirmSinCuenta(form.account_id)) return
    setSaving(true)
    try {
      const body = { description: form.description.trim(), amount_cents, category: form.category, account_id: form.account_id || null, notes: form.notes.trim() || null, apply_gmf: form.apply_gmf }
      const res = await fetch(form.id ? `/api/operating-expenses/${form.id}` : '/api/operating-expenses', {
        method: form.id ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify(form.id ? body : { ...body, date: form.date }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) throw new Error(json?.error || 'No se pudo guardar el gasto')
      toast({ title: form.id ? 'Gasto actualizado' : 'Gasto registrado' })
      onClose()
    } catch (error: any) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' })
    } finally {
      setSaving(false)
      onDone()
    }
  }

  const activeAccounts = accounts.filter((a) => a.active)
  const note = expenseCategoryNote(form.category, fixedConfig)
  const selectCls = 'rounded-lg border bg-background px-3 py-2 text-sm touch:h-11'

  return (
    <div className="rounded-xl border border-primary/40 bg-card p-4 sm:p-6">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-lg font-semibold">{form.id ? 'Editar gasto' : 'Registrar gasto'}</h2>
        <Button variant="ghost" size="sm" className="rounded-lg touch:h-11" onClick={() => onClose()} aria-label="Cerrar"><X className="h-4 w-4" /></Button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">Fecha</span>
          <Input type="date" value={form.date} disabled={!!form.id} onChange={(e) => setForm({ ...form, date: e.target.value })} className="rounded-lg touch:h-11" />
        </label>
        <label className="space-y-1 text-sm lg:col-span-2">
          <span className="text-muted-foreground">Descripción</span>
          <Input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Ej: arriendo de noviembre" className="rounded-lg touch:h-11" />
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">Categoría</span>
          <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className={`${selectCls} w-full`}>
            <option value="">Categoría…</option>
            {categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">Monto</span>
          <MoneyInput value={form.amount} onChange={(v) => setForm({ ...form, amount: v })} placeholder="$ 0" className="rounded-lg touch:h-11" />
        </label>
        <label className="space-y-1 text-sm sm:col-span-2 lg:col-span-2">
          <span className="text-muted-foreground">Sale de la cuenta</span>
          <select value={form.account_id} onChange={(e) => setForm({ ...form, account_id: e.target.value })} className={`${selectCls} w-full`}>
            <option value="">Sin cuenta (no mueve saldos)</option>
            {activeAccounts.map((a) => <option key={a.id} value={a.id}>{a.name} — saldo {formatPrice(a.balance_cents)}</option>)}
          </select>
        </label>
        <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-3">
          <Button className="rounded-lg touch:h-11 max-sm:flex-1" onClick={save} disabled={saving}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} {form.id ? 'Guardar cambios' : 'Registrar'}
          </Button>
          <Button variant="ghost" className="rounded-lg touch:h-11" onClick={() => onClose()} disabled={saving}>Cancelar</Button>
        </div>
      </div>
      <div className="mt-3 space-y-3">
        <ExpenseGmfSummary
          amountCents={Math.round((parseFloat(form.amount) || 0) * 100)}
          paymentMethod={accounts.find((a) => a.id === form.account_id)?.payment_method}
          hasAccount={!!form.account_id}
          applyGmf={form.apply_gmf}
          onApplyGmfChange={(v) => setForm({ ...form, apply_gmf: v })}
        />
        <label className="block space-y-1 text-sm">
          <span className="text-muted-foreground">Observaciones (opcional)</span>
          <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={2} maxLength={2000} placeholder="Algo más que quieras anotar de este gasto…" className="min-h-0 rounded-lg" />
        </label>
      </div>
      {note && <p className="mt-2 text-xs text-muted-foreground">{note}</p>}
      {form.id && <p className="mt-2 text-xs text-muted-foreground">La fecha de un gasto ya registrado no se cambia: si quedó en otro día, elimínalo y regístralo de nuevo.</p>}
    </div>
  )
}
