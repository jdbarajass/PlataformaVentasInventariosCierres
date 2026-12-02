'use client'

import { useState, useEffect, useCallback } from 'react'
import {
  FileText,
  Plus,
  Loader2,
  ChevronDown,
  ChevronRight,
  Trash2,
  AlertTriangle,
  CheckCircle2,
  Pencil,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { MoneyInput } from '@/components/ui/money-input'
import { Badge } from '@/components/ui/badge'
import { useAuth } from '@/lib/auth-context'
import { useToast } from '@/components/ui/use-toast'
import { cn } from '@/lib/utils'
import { bogotaDateStr } from '@/lib/bogota-time'
import { expenseGmfCents } from '@/lib/finance/gmf'
import { confirmSinCuenta } from '@/lib/confirm-sin-cuenta'
import { ExpenseGmfSummary } from '@/components/finanzas/expense-gmf-summary'

interface SupplierInvoicePayment {
  id: string
  amount_cents: number
  account_id: string | null
  notes: string | null
  paid_at: string
  /** 4x1000 cobrado en este abono (migración 00063); va aparte como gasto bancario. */
  gmf_cents?: number | null
}

interface SupplierInvoiceItem {
  id: string
  description: string
  qty: number
  unit_price_cents: number
  subtotal_cents: number
}

interface SupplierInvoice {
  id: string
  description: string
  supplier: string
  amount_cents: number
  arrival_date: string | null
  due_date: string | null
  status: 'pending' | 'paid'
  notes: string | null
  paid_at: string | null
  payments: SupplierInvoicePayment[]
  items: SupplierInvoiceItem[]
}

interface Account {
  id: string
  name: string
  balance_cents: number
  payment_method: string
}

export default function FacturasPage() {
  const [invoices, setInvoices] = useState<SupplierInvoice[]>([])
  const [accounts, setAccounts] = useState<Account[]>([])
  const [loading, setLoading] = useState(true)
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'paid'>('pending')

  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({ description: '', supplier: '', amount: '', arrival_date: '', due_date: '', notes: '' })
  const [saving, setSaving] = useState(false)

  const [expanded, setExpanded] = useState<string | null>(null)
  const [payAmount, setPayAmount] = useState('')
  const [payAccount, setPayAccount] = useState('')
  const [payNotes, setPayNotes] = useState('')
  // Fecha del abono: hoy (hora Colombia) por defecto; se puede poner un día
  // anterior si el abono se anota después. No se permiten fechas futuras.
  const [payDate, setPayDate] = useState(() => bogotaDateStr(new Date()))
  // Casilla "cobrar 4x1000" (solo cuentas que no son efectivo), como en los gastos.
  const [payApplyGmf, setPayApplyGmf] = useState(true)
  const [payingId, setPayingId] = useState<string | null>(null)

  const [newItem, setNewItem] = useState({ description: '', qty: '1', unit_price: '' })
  const [savingItem, setSavingItem] = useState(false)
  const [editingItemId, setEditingItemId] = useState<string | null>(null)
  const [editItem, setEditItem] = useState({ description: '', qty: '', unit_price: '' })

  const { session, userProfile } = useAuth()
  const { toast } = useToast()
  // Editar la factura (total con descuento, fechas, proveedor…): solo admin.
  const isAdmin = userProfile?.role === 'admin'
  const [editingInvoiceId, setEditingInvoiceId] = useState<string | null>(null)
  const [editInvoice, setEditInvoice] = useState({ description: '', supplier: '', amount: '', arrival_date: '', due_date: '', notes: '' })
  const [savingInvoice, setSavingInvoice] = useState(false)

  const authHeaders = useCallback(
    () => ({ Authorization: `Bearer ${session?.access_token}` }),
    [session?.access_token]
  )

  const fetchInvoices = useCallback(async () => {
    if (!session?.access_token) return
    setLoading(true)
    try {
      const params = statusFilter !== 'all' ? `?status=${statusFilter}` : ''
      const res = await fetch(`/api/supplier-invoices${params}`, { headers: authHeaders() })
      if (!res.ok) return
      const { data } = await res.json()
      setInvoices(data || [])
    } catch (error) {
      console.error('Error fetching invoices:', error)
    } finally {
      setLoading(false)
    }
  }, [session?.access_token, authHeaders, statusFilter])

  const fetchAccounts = useCallback(async () => {
    if (!session?.access_token) return
    try {
      const res = await fetch('/api/accounts', { headers: authHeaders() })
      if (!res.ok) return
      const { data } = await res.json()
      setAccounts(data || [])
    } catch (error) {
      console.error('Error fetching accounts:', error)
    }
  }, [session?.access_token, authHeaders])

  useEffect(() => {
    fetchInvoices()
  }, [fetchInvoices])

  useEffect(() => {
    fetchAccounts()
  }, [fetchAccounts])

  const formatPrice = (cents: number) =>
    new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0 }).format(cents / 100)

  const formatDate = (dateString: string | null) =>
    dateString ? new Date(dateString + 'T00:00:00').toLocaleDateString('es-CO', { year: 'numeric', month: 'short', day: 'numeric' }) : '-'

  const paidSoFar = (invoice: SupplierInvoice) =>
    (invoice.payments || []).reduce((sum, p) => sum + p.amount_cents, 0)

  const isDueSoon = (dueDate: string | null) => {
    if (!dueDate) return false
    const days = (new Date(dueDate).getTime() - Date.now()) / (1000 * 60 * 60 * 24)
    return days >= 0 && days <= 7
  }

  const isOverdue = (dueDate: string | null, status: string) =>
    !!dueDate && status === 'pending' && new Date(dueDate).getTime() < Date.now()

  const dueSoonCount = invoices.filter((i) => i.status === 'pending' && isDueSoon(i.due_date)).length
  const totalPending = invoices
    .filter((i) => i.status === 'pending')
    .reduce((sum, i) => sum + (i.amount_cents - paidSoFar(i)), 0)

  // Barra de vencimiento en $ por franja — igual que el local (barra resumen
  // de ui/facturas_panel.py: Vencidas / 7 días / 30 días, en valor de dinero,
  // no solo conteo). Cada franja es el saldo pendiente (ya descontados los
  // abonos) de las facturas cuyo vencimiento cae en esa ventana.
  const daysUntilDue = (dueDate: string) => (new Date(dueDate).getTime() - Date.now()) / (1000 * 60 * 60 * 24)
  const pendingWithDueDate = invoices.filter((i) => i.status === 'pending' && i.due_date)
  const overdueAmount = pendingWithDueDate
    .filter((i) => daysUntilDue(i.due_date as string) < 0)
    .reduce((sum, i) => sum + (i.amount_cents - paidSoFar(i)), 0)
  const dueSoon7Amount = pendingWithDueDate
    .filter((i) => { const d = daysUntilDue(i.due_date as string); return d >= 0 && d <= 7 })
    .reduce((sum, i) => sum + (i.amount_cents - paidSoFar(i)), 0)
  const dueSoon30Amount = pendingWithDueDate
    .filter((i) => { const d = daysUntilDue(i.due_date as string); return d >= 0 && d <= 30 })
    .reduce((sum, i) => sum + (i.amount_cents - paidSoFar(i)), 0)

  const handleCreate = async () => {
    if (!form.description.trim() || !form.supplier.trim() || !form.amount) {
      toast({ title: 'Error', description: 'Descripción, proveedor y monto son obligatorios', variant: 'destructive' })
      return
    }
    try {
      setSaving(true)
      const res = await fetch('/api/supplier-invoices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          description: form.description,
          supplier: form.supplier,
          amount_cents: Math.round(parseFloat(form.amount) * 100),
          arrival_date: form.arrival_date || null,
          due_date: form.due_date || null,
          notes: form.notes || null,
        }),
      })
      if (!res.ok) {
        const error = await res.json()
        throw new Error(error.error || 'Error al crear la factura')
      }
      toast({ title: 'Factura creada' })
      setForm({ description: '', supplier: '', amount: '', arrival_date: '', due_date: '', notes: '' })
      setShowForm(false)
      await fetchInvoices()
    } catch (error: any) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' })
    } finally {
      setSaving(false)
    }
  }

  const handlePay = async (invoice: SupplierInvoice) => {
    const amount = Math.round((parseFloat(payAmount) || 0) * 100)
    if (amount <= 0) {
      toast({ title: 'Error', description: 'El monto debe ser mayor a 0', variant: 'destructive' })
      return
    }
    const today = bogotaDateStr(new Date())
    if (!payDate || payDate > today) {
      toast({ title: 'Error', description: 'La fecha del abono no puede ser futura', variant: 'destructive' })
      return
    }
    if (!confirmSinCuenta(payAccount)) return
    // Aviso inmediato con el saldo ya cargado; el API vuelve a validar con
    // el saldo real del momento (puede haber cambiado desde que se cargó).
    // El saldo tiene que cubrir el abono + su 4x1000.
    const account = accounts.find((a) => a.id === payAccount)
    const gmf = account ? expenseGmfCents(amount, account.payment_method, payApplyGmf) : 0
    if (account && account.balance_cents < amount + gmf) {
      toast({
        title: 'Saldo insuficiente',
        description: `${account.name} tiene ${formatPrice(account.balance_cents)} y el abono${gmf > 0 ? ' con su 4x1000' : ''} es de ${formatPrice(amount + gmf)}`,
        variant: 'destructive',
      })
      return
    }
    try {
      setPayingId(invoice.id)
      const res = await fetch(`/api/supplier-invoices/${invoice.id}/payments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          amount_cents: amount,
          account_id: payAccount || null,
          notes: payNotes || null,
          created_by: userProfile?.id,
          paid_at: payDate,
          apply_gmf: payApplyGmf,
        }),
      })
      if (!res.ok) {
        const error = await res.json()
        throw new Error(error.error || 'Error al registrar el abono')
      }
      toast({ title: 'Abono registrado', description: gmf > 0 ? `Se cobró además el 4x1000 (${formatPrice(gmf)}) de ${account?.name}.` : undefined })
      setPayAmount('')
      setPayAccount('')
      setPayNotes('')
      setPayDate(bogotaDateStr(new Date()))
      setPayApplyGmf(true)
      await Promise.all([fetchInvoices(), fetchAccounts()])
    } catch (error: any) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' })
    } finally {
      setPayingId(null)
    }
  }

  const startEditInvoice = (invoice: SupplierInvoice) => {
    setEditingInvoiceId(invoice.id)
    setEditInvoice({
      description: invoice.description,
      supplier: invoice.supplier,
      amount: String(Math.round(invoice.amount_cents / 100)),
      arrival_date: invoice.arrival_date || '',
      due_date: invoice.due_date || '',
      notes: invoice.notes || '',
    })
  }

  const handleSaveInvoice = async (invoice: SupplierInvoice) => {
    const amount_cents = Math.round((parseFloat(editInvoice.amount) || 0) * 100)
    if (!editInvoice.description.trim() || !editInvoice.supplier.trim() || amount_cents <= 0) {
      toast({ title: 'Error', description: 'Descripción, proveedor y total son obligatorios', variant: 'destructive' })
      return
    }
    const paid = paidSoFar(invoice)
    if (amount_cents < paid) {
      toast({ title: 'Error', description: `El total no puede ser menor a lo ya abonado (${formatPrice(paid)})`, variant: 'destructive' })
      return
    }
    setSavingInvoice(true)
    try {
      const res = await fetch(`/api/supplier-invoices/${invoice.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          description: editInvoice.description.trim(),
          supplier: editInvoice.supplier.trim(),
          amount_cents,
          arrival_date: editInvoice.arrival_date || null,
          due_date: editInvoice.due_date || null,
          notes: editInvoice.notes.trim() || null,
        }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) throw new Error(json?.error || 'No se pudo guardar la factura')
      toast({ title: 'Factura actualizada', description: json?.status === 'paid' && invoice.status !== 'paid' ? 'Con los abonos ya quedó pagada.' : undefined })
      setEditingInvoiceId(null)
      fetchInvoices()
    } catch (error: any) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' })
    } finally {
      setSavingInvoice(false)
    }
  }

  const handleDelete = async (invoice: SupplierInvoice) => {
    if (!confirm(`¿Eliminar la factura "${invoice.description}"? Se revertirán los abonos que hayan afectado alguna cuenta.`)) return
    try {
      const res = await fetch(`/api/supplier-invoices/${invoice.id}`, { method: 'DELETE', headers: authHeaders() })
      if (!res.ok) {
        const error = await res.json()
        throw new Error(error.error || 'Error al eliminar la factura')
      }
      toast({ title: 'Factura eliminada' })
      await fetchInvoices()
    } catch (error: any) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' })
    }
  }

  const handleAddItem = async (invoiceId: string) => {
    const qty = parseInt(newItem.qty) || 1
    const unitPrice = Math.round((parseFloat(newItem.unit_price) || 0) * 100)
    if (!newItem.description.trim()) {
      toast({ title: 'Error', description: 'La descripción del ítem es obligatoria', variant: 'destructive' })
      return
    }
    try {
      setSavingItem(true)
      const res = await fetch(`/api/supplier-invoices/${invoiceId}/items`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ description: newItem.description, qty, unit_price_cents: unitPrice }),
      })
      if (!res.ok) {
        const error = await res.json()
        throw new Error(error.error || 'Error al agregar el ítem')
      }
      setNewItem({ description: '', qty: '1', unit_price: '' })
      await fetchInvoices()
    } catch (error: any) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' })
    } finally {
      setSavingItem(false)
    }
  }

  const startEditItem = (item: SupplierInvoiceItem) => {
    setEditingItemId(item.id)
    setEditItem({
      description: item.description,
      qty: String(item.qty),
      unit_price: String(item.unit_price_cents / 100),
    })
  }

  const handleSaveEditItem = async (itemId: string) => {
    try {
      setSavingItem(true)
      const res = await fetch(`/api/supplier-invoice-items/${itemId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          description: editItem.description,
          qty: parseInt(editItem.qty) || 1,
          unit_price_cents: Math.round((parseFloat(editItem.unit_price) || 0) * 100),
        }),
      })
      if (!res.ok) {
        const error = await res.json()
        throw new Error(error.error || 'Error al actualizar el ítem')
      }
      setEditingItemId(null)
      await fetchInvoices()
    } catch (error: any) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' })
    } finally {
      setSavingItem(false)
    }
  }

  const handleDeleteItem = async (itemId: string) => {
    if (!confirm('¿Quitar este ítem de la factura?')) return
    try {
      const res = await fetch(`/api/supplier-invoice-items/${itemId}`, { method: 'DELETE', headers: authHeaders() })
      if (!res.ok) throw new Error('Error al eliminar el ítem')
      await fetchInvoices()
    } catch (error: any) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' })
    }
  }

  return (
    <div className="space-y-6 sm:space-y-8">
      {/* < sm: título arriba y botón debajo; resumen en 2 columnas. Fase 6a. */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-0">
        <div>
          <h1 className="text-2xl font-bold sm:text-3xl">Facturas</h1>
          <p className="text-sm text-muted-foreground sm:text-base">Facturas a proveedores, con abonos parciales</p>
        </div>
        <Button className="rounded-xl touch:h-11" onClick={() => setShowForm((v) => !v)}>
          <Plus className="mr-2 h-4 w-4" /> Nueva factura
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <div className="rounded-xl border bg-card p-3 sm:p-4">
          <p className="text-sm text-muted-foreground">Total pendiente</p>
          <p className="text-lg font-bold sm:text-2xl">{formatPrice(totalPending)}</p>
        </div>
        <div className="rounded-xl border border-red-500/30 bg-red-500/5 p-3 sm:p-4">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-red-500" />
            <p className="text-sm text-muted-foreground">Vencidas</p>
          </div>
          <p className="text-lg font-bold text-red-500 sm:text-2xl">{formatPrice(overdueAmount)}</p>
        </div>
        <div className="rounded-xl border border-orange-500/30 bg-orange-500/5 p-3 sm:p-4">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-orange-500" />
            <p className="text-sm text-muted-foreground">Vencen en ≤7 días ({dueSoonCount})</p>
          </div>
          <p className="text-lg font-bold text-orange-500 sm:text-2xl">{formatPrice(dueSoon7Amount)}</p>
        </div>
        <div className="rounded-xl border bg-card p-3 sm:p-4">
          <p className="text-sm text-muted-foreground">Vencen en ≤30 días</p>
          <p className="text-lg font-bold sm:text-2xl">{formatPrice(dueSoon30Amount)}</p>
        </div>
      </div>

      {showForm && (
        <div className="rounded-xl border bg-card p-4 sm:p-6">
          <h2 className="mb-4 text-lg font-semibold">Nueva factura</h2>
          {/* Cada campo con su etiqueta y para qué sirve: en los de fecha el
              navegador oculta el placeholder y solo se veía "dd/mm/aaaa". */}
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm">
              <span className="font-medium">Descripción <span className="text-red-500">*</span></span>
              <Input placeholder="Ej: cascos y chaquetas" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="mt-1 rounded-lg" />
              <span className="mt-1 block text-xs text-muted-foreground">Qué se compró, para reconocer la factura en la lista.</span>
            </label>
            <label className="block text-sm">
              <span className="font-medium">Proveedor <span className="text-red-500">*</span></span>
              <Input placeholder="Ej: FREDMOTOS" value={form.supplier} onChange={(e) => setForm({ ...form, supplier: e.target.value })} className="mt-1 rounded-lg" />
              <span className="mt-1 block text-xs text-muted-foreground">A quién se le debe esta factura.</span>
            </label>
            <label className="block text-sm">
              <span className="font-medium">Total de la factura <span className="text-red-500">*</span></span>
              <MoneyInput placeholder="Ej: 3.684.600" value={form.amount} onChange={(v) => setForm({ ...form, amount: v })} aria-label="Total de la factura" className="mt-1 rounded-lg" />
              <span className="mt-1 block text-xs text-muted-foreground">Lo que se le debe al proveedor en total. Los pagos se registran después como abonos.</span>
            </label>
            <label className="block text-sm">
              <span className="font-medium">Fecha de llegada</span>
              <Input type="date" value={form.arrival_date} onChange={(e) => setForm({ ...form, arrival_date: e.target.value })} className="mt-1 rounded-lg" />
              <span className="mt-1 block text-xs text-muted-foreground">El día que llegó la mercancía o la factura. Define en qué mes cuenta la compra en Finanzas. Si la deja vacía, se usa la fecha de hoy.</span>
            </label>
            <label className="block text-sm">
              <span className="font-medium">Fecha de vencimiento</span>
              <Input type="date" value={form.due_date} onChange={(e) => setForm({ ...form, due_date: e.target.value })} className="mt-1 rounded-lg" />
              <span className="mt-1 block text-xs text-muted-foreground">El último día para pagarla. Con esta fecha se avisa si está vencida o vence pronto (los recuadros de arriba).</span>
            </label>
            <label className="block text-sm">
              <span className="font-medium">Notas</span>
              <Input placeholder="Ej: descuento de 5% si se paga antes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className="mt-1 rounded-lg" />
              <span className="mt-1 block text-xs text-muted-foreground">Opcional. Cualquier detalle que quiera recordar.</span>
            </label>
          </div>
          <p className="mt-3 text-xs text-muted-foreground"><span className="text-red-500">*</span> Obligatorio</p>
          <Button className="mt-4 rounded-lg touch:h-11 max-sm:w-full" onClick={handleCreate} disabled={saving}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Guardar factura
          </Button>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {(['pending', 'paid', 'all'] as const).map((s) => (
          <Button
            key={s}
            variant={statusFilter === s ? 'default' : 'outline'}
            size="sm"
            className="rounded-lg touch:h-11"
            onClick={() => setStatusFilter(s)}
          >
            {s === 'pending' ? 'Pendientes' : s === 'paid' ? 'Pagadas' : 'Todas'}
          </Button>
        ))}
      </div>

      {loading ? (
        <div className="flex items-center justify-center p-12">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      ) : invoices.length === 0 ? (
        <div className="rounded-xl border bg-card p-8 text-center text-muted-foreground">
          <FileText className="mx-auto mb-2 h-8 w-8" />
          No hay facturas registradas
        </div>
      ) : (
        <div className="space-y-3">
          {invoices.map((invoice) => {
            const paid = paidSoFar(invoice)
            const remaining = invoice.amount_cents - paid
            const isExpanded = expanded === invoice.id
            return (
              <div key={invoice.id} className="rounded-xl border bg-card">
                {/* < sm: descripción arriba; insignias y montos abajo (antes se
                    salían a la derecha). sm+: una fila como siempre. Fase 6a. */}
                <div
                  className="flex cursor-pointer flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-0"
                  onClick={() => setExpanded(isExpanded ? null : invoice.id)}
                >
                  <div className="flex items-center gap-2 max-sm:min-w-0">
                    {isExpanded ? <ChevronDown className="h-4 w-4 max-sm:shrink-0" /> : <ChevronRight className="h-4 w-4 max-sm:shrink-0" />}
                    <div className="max-sm:min-w-0">
                      <p className="font-medium">{invoice.description}</p>
                      <p className="text-sm text-muted-foreground">{invoice.supplier}</p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 max-sm:pl-6 sm:flex-nowrap sm:gap-3">
                    {isOverdue(invoice.due_date, invoice.status) && (
                      <Badge variant="outline" className="bg-red-500/10 text-red-500 border-red-500/20">Vencida</Badge>
                    )}
                    {invoice.status === 'pending' && isDueSoon(invoice.due_date) && !isOverdue(invoice.due_date, invoice.status) && (
                      <Badge variant="outline" className="bg-orange-500/10 text-orange-500 border-orange-500/20">Vence pronto</Badge>
                    )}
                    <Badge variant="outline" className={invoice.status === 'paid' ? 'bg-green-500/10 text-green-500 border-green-500/20' : ''}>
                      {invoice.status === 'paid' ? 'Pagada' : 'Pendiente'}
                    </Badge>
                    {/* Lo que se debe va primero y resaltado (rojo si está
                        vencida, ámbar si no); el total de la factura queda
                        abajo como referencia, solo cuando ya hubo abonos. */}
                    <div className="max-sm:basis-full sm:text-right">
                      {invoice.status === 'paid' ? (
                        <p className="text-sm font-medium text-muted-foreground">{formatPrice(invoice.amount_cents)}</p>
                      ) : (
                        <>
                          <div
                            className={cn(
                              'inline-flex flex-col rounded-lg border px-3 py-1 sm:items-end',
                              isOverdue(invoice.due_date, invoice.status)
                                ? 'border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400'
                                : 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400'
                            )}
                          >
                            <span className="text-[11px] font-medium uppercase tracking-wide">
                              {paid > 0 ? 'Saldo pendiente' : 'Por pagar'}
                            </span>
                            <span className="text-lg font-bold leading-tight tabular-nums">{formatPrice(remaining)}</span>
                          </div>
                          {paid > 0 && (
                            <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                              Total factura {formatPrice(invoice.amount_cents)} · Abonado {formatPrice(paid)}
                            </p>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {isExpanded && (
                  <div className="space-y-4 border-t p-4">
                    {editingInvoiceId === invoice.id ? (
                      <div className="space-y-3 rounded-lg border border-primary/40 p-3">
                        <p className="text-sm font-medium">Editar factura</p>
                        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                          <label className="block text-xs">
                            <span className="text-muted-foreground">Descripción</span>
                            <Input value={editInvoice.description} onChange={(e) => setEditInvoice({ ...editInvoice, description: e.target.value })} className="mt-1 h-9 rounded-lg text-sm touch:h-11" />
                          </label>
                          <label className="block text-xs">
                            <span className="text-muted-foreground">Proveedor</span>
                            <Input value={editInvoice.supplier} onChange={(e) => setEditInvoice({ ...editInvoice, supplier: e.target.value })} className="mt-1 h-9 rounded-lg text-sm touch:h-11" />
                          </label>
                          <label className="block text-xs">
                            <span className="text-muted-foreground">Total de la factura</span>
                            <MoneyInput value={editInvoice.amount} onChange={(v) => setEditInvoice({ ...editInvoice, amount: v })} aria-label="Total de la factura" className="mt-1 h-9 rounded-lg text-sm touch:h-11" />
                          </label>
                          <label className="block text-xs">
                            <span className="text-muted-foreground">Fecha de llegada (mes de la compra)</span>
                            <Input type="date" value={editInvoice.arrival_date} onChange={(e) => setEditInvoice({ ...editInvoice, arrival_date: e.target.value })} className="mt-1 h-9 rounded-lg text-sm touch:h-11" />
                          </label>
                          <label className="block text-xs">
                            <span className="text-muted-foreground">Fecha de vencimiento (último día para pagar)</span>
                            <Input type="date" value={editInvoice.due_date} onChange={(e) => setEditInvoice({ ...editInvoice, due_date: e.target.value })} className="mt-1 h-9 rounded-lg text-sm touch:h-11" />
                          </label>
                          <label className="block text-xs">
                            <span className="text-muted-foreground">Notas</span>
                            <Input value={editInvoice.notes} onChange={(e) => setEditInvoice({ ...editInvoice, notes: e.target.value })} placeholder="Ej: descuento adicional del proveedor" className="mt-1 h-9 rounded-lg text-sm touch:h-11" />
                          </label>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {paid > 0 ? `Ya abonado: ${formatPrice(paid)}. El total no puede quedar por debajo de eso; si los abonos ya lo cubren, la factura queda pagada.` : 'Todavía no tiene abonos.'}
                          {' '}Nuevo saldo: {formatPrice(Math.max(Math.round((parseFloat(editInvoice.amount) || 0) * 100) - paid, 0))}.
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <Button size="sm" className="rounded-lg touch:h-11 max-sm:flex-1" onClick={() => handleSaveInvoice(invoice)} disabled={savingInvoice}>
                            {savingInvoice ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <CheckCircle2 className="mr-1 h-3 w-3" />}
                            Guardar cambios
                          </Button>
                          <Button size="sm" variant="ghost" className="rounded-lg touch:h-11" onClick={() => setEditingInvoiceId(null)} disabled={savingInvoice}>
                            Cancelar
                          </Button>
                        </div>
                      </div>
                    ) : isAdmin && (
                      <Button variant="outline" size="sm" className="rounded-lg touch:h-11" onClick={() => startEditInvoice(invoice)}>
                        <Pencil className="mr-1 h-3 w-3" /> Editar factura
                      </Button>
                    )}
                    <div className="grid gap-2 text-sm sm:grid-cols-3">
                      <p><span className="text-muted-foreground">Llegada:</span> {formatDate(invoice.arrival_date)}</p>
                      <p><span className="text-muted-foreground">Vencimiento:</span> {formatDate(invoice.due_date)}</p>
                      <p><span className="text-muted-foreground">Saldo:</span> {formatPrice(remaining)}</p>
                    </div>
                    {invoice.notes && <p className="text-sm text-muted-foreground">{invoice.notes}</p>}

                    <div>
                      <p className="mb-1 text-sm font-medium">Ítems</p>
                      <p className="mb-2 text-xs text-muted-foreground">
                        Acá van los productos, las cantidades y los precios de lo que llegó en esta factura — es solo un detalle informativo, no afecta el total ni el saldo (para registrar un pago usa &quot;Abonos&quot; más abajo).
                      </p>
                      {invoice.items.length > 0 && (
                        <div className="space-y-1">
                          {invoice.items.map((item) => (
                            <div key={item.id} className="rounded-lg border px-3 py-2 text-sm">
                              {editingItemId === item.id ? (
                                <div className="flex flex-wrap items-center gap-2">
                                  <Input
                                    value={editItem.description}
                                    onChange={(e) => setEditItem({ ...editItem, description: e.target.value })}
                                    aria-label="Descripción del ítem"
                                    className="h-7 flex-1 rounded-lg text-xs touch:h-11 max-sm:basis-full"
                                  />
                                  <Input
                                    type="number" min="1" value={editItem.qty}
                                    onChange={(e) => setEditItem({ ...editItem, qty: e.target.value })}
                                    aria-label="Cantidad"
                                    className="h-7 w-14 rounded-lg text-xs touch:h-11 max-sm:w-16"
                                  />
                                  <MoneyInput
                                    value={editItem.unit_price}
                                    onChange={(v) => setEditItem({ ...editItem, unit_price: v })}
                                    aria-label="Precio unitario"
                                    className="h-7 w-24 rounded-lg text-xs touch:h-11 max-sm:flex-1"
                                  />
                                  <Button size="sm" className="h-7 rounded-lg" aria-label="Guardar ítem" onClick={() => handleSaveEditItem(item.id)} disabled={savingItem}>
                                    <CheckCircle2 className="h-3 w-3" />
                                  </Button>
                                  <Button size="sm" variant="ghost" className="h-7 rounded-lg touch:h-11" onClick={() => setEditingItemId(null)}>
                                    Cancelar
                                  </Button>
                                </div>
                              ) : (
                                <div className="flex flex-wrap items-center justify-between gap-x-2">
                                  <span className="min-w-0">{item.description} — {item.qty} x {formatPrice(item.unit_price_cents)}</span>
                                  <div className="flex items-center gap-2 max-sm:ml-auto">
                                    <span className="font-medium">{formatPrice(item.subtotal_cents)}</span>
                                    <button onClick={() => startEditItem(item)} className="text-muted-foreground hover:text-foreground touch:min-h-11 touch:px-2">
                                      Editar
                                    </button>
                                    <button onClick={() => handleDeleteItem(item.id)} className="text-red-500 hover:underline touch:min-h-11 touch:px-2">
                                      Quitar
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <Input
                          placeholder="Descripción del ítem"
                          value={newItem.description}
                          onChange={(e) => setNewItem({ ...newItem, description: e.target.value })}
                          className="h-8 flex-1 rounded-lg text-xs touch:h-11 max-sm:basis-full"
                        />
                        <Input
                          type="number" min="1" placeholder="Cant." value={newItem.qty}
                          onChange={(e) => setNewItem({ ...newItem, qty: e.target.value })}
                          className="h-8 w-16 rounded-lg text-xs touch:h-11"
                        />
                        <MoneyInput
                          placeholder="Precio unit." value={newItem.unit_price}
                          onChange={(v) => setNewItem({ ...newItem, unit_price: v })}
                          className="h-8 w-28 rounded-lg text-xs touch:h-11 max-sm:flex-1"
                        />
                        <Button size="sm" className="h-8 rounded-lg touch:h-11" onClick={() => handleAddItem(invoice.id)} disabled={savingItem}>
                          <Plus className="mr-1 h-3 w-3" /> Agregar
                        </Button>
                      </div>
                    </div>

                    {invoice.payments.length > 0 && (
                      <div>
                        <p className="mb-2 text-sm font-medium">Abonos</p>
                        <div className="space-y-1">
                          {invoice.payments.map((p) => (
                            <div key={p.id} className="flex justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
                              <span className="min-w-0">
                                {formatDate(p.paid_at)}
                                {p.account_id && accounts.find((a) => a.id === p.account_id) ? ` · ${accounts.find((a) => a.id === p.account_id)!.name}` : ''}
                                {p.notes ? ` · ${p.notes}` : ''}
                                {Number(p.gmf_cents || 0) > 0 && (
                                  <span className="block text-xs text-amber-700 dark:text-amber-400">+ 4x1000 {formatPrice(Number(p.gmf_cents))} (va como gasto bancario, no cuenta como abono)</span>
                                )}
                              </span>
                              <span className="shrink-0 font-medium">{formatPrice(p.amount_cents)}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* < sm: los cuatro campos del abono en 2 columnas (Monto | Cuenta, Fecha | Notas); en una sola fila no cabían. */}
                    {invoice.status === 'pending' && (
                      <div className="flex flex-wrap items-end gap-2 rounded-lg border p-3">
                        <label className="block max-sm:min-w-0 max-sm:basis-[calc(50%-0.25rem)]">
                          <span className="text-xs text-muted-foreground">Monto del abono</span>
                          <MoneyInput
                            value={payAmount}
                            onChange={setPayAmount}
                            className="h-8 w-28 rounded-lg text-xs touch:h-11 max-sm:w-full"
                          />
                        </label>
                        <label className="block max-sm:min-w-0 max-sm:basis-[calc(50%-0.25rem)]">
                          <span className="block text-xs text-muted-foreground">Sale de la cuenta</span>
                          <select
                            value={payAccount}
                            onChange={(e) => setPayAccount(e.target.value)}
                            className="h-8 rounded-lg border bg-background px-2 text-xs touch:h-11 max-sm:block max-sm:w-full"
                          >
                            <option value="">Sin cuenta</option>
                            {accounts.map((a) => (
                              <option key={a.id} value={a.id}>{a.name} ({formatPrice(a.balance_cents)})</option>
                            ))}
                          </select>
                        </label>
                        <label className="block max-sm:min-w-0 max-sm:basis-[calc(50%-0.25rem)]">
                          <span className="block text-xs text-muted-foreground">Fecha del abono</span>
                          <Input
                            type="date"
                            value={payDate}
                            max={bogotaDateStr(new Date())}
                            onChange={(e) => setPayDate(e.target.value)}
                            aria-label="Fecha del abono"
                            className="h-8 w-36 rounded-lg text-xs touch:h-11 max-sm:w-full max-sm:min-w-0"
                          />
                        </label>
                        <label className="block max-sm:min-w-0 max-sm:basis-[calc(50%-0.25rem)]">
                          <span className="text-xs text-muted-foreground">Notas (opcional)</span>
                          <Input
                            placeholder="Ej: transferencia #123"
                            value={payNotes}
                            onChange={(e) => setPayNotes(e.target.value)}
                            className="h-8 w-40 rounded-lg text-xs touch:h-11 max-sm:w-full"
                          />
                        </label>
                        <Button size="sm" className="h-8 rounded-lg touch:h-11 max-sm:flex-1" onClick={() => handlePay(invoice)} disabled={payingId === invoice.id}>
                          {payingId === invoice.id ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <CheckCircle2 className="mr-1 h-3 w-3" />}
                          Abonar
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 rounded-lg touch:h-11 max-sm:flex-1"
                          onClick={() => setPayAmount((remaining / 100).toString())}
                        >
                          Usar saldo restante
                        </Button>
                        {Math.round((parseFloat(payAmount) || 0) * 100) > 0 && (
                          <ExpenseGmfSummary
                            amountCents={Math.round((parseFloat(payAmount) || 0) * 100)}
                            paymentMethod={accounts.find((a) => a.id === payAccount)?.payment_method}
                            hasAccount={!!payAccount}
                            applyGmf={payApplyGmf}
                            onApplyGmfChange={setPayApplyGmf}
                          />
                        )}
                      </div>
                    )}

                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-red-500 touch:h-11"
                      onClick={() => handleDelete(invoice)}
                    >
                      <Trash2 className="mr-1 h-3 w-3" /> Eliminar factura
                    </Button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
