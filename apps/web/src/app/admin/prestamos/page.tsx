'use client'

import { useState, useEffect, useCallback, useRef, Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import { PackageOpen, PackageMinus, Plus, Loader2, Search, Trash2, Pencil, Check, X, AlertTriangle, HandCoins, Undo2, RotateCcw, ShoppingBag, CheckCircle2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { LoanPartnerInput } from '@/components/loans/loan-partner-input'
import { LoanSaleDialog, LoanCloseDialog, LoanDeleteDialog, type AccountOption } from '@/components/loans/loan-dialogs'
import { Badge } from '@/components/ui/badge'
import { useAuth } from '@/lib/auth-context'
import { useToast } from '@/components/ui/use-toast'
import { BOGOTA_TZ, bogotaDateStr, bogotaTimeStr, bogotaToISO } from '@/lib/bogota-time'
import { formatPrice } from '@/lib/utils'

type Direction = 'lent' | 'borrowed'

// Desde la migración 00062 prestar y devolver NO mueven inventario. "Cobrar"
// (Nos deben) y "Lo vendí" (Debemos) crean una venta de mostrador, y una
// deuda se cierra devolviendo la misma unidad, una igual de surtido o
// pagando en plata.
interface Loan {
  id: string
  product_id: string | null
  variant_id: string | null
  product_title: string
  warehouse: string
  observations: string | null
  status: 'pending' | 'returned' | 'charged'
  direction: Direction
  created_at: string
  sale_order_id: string | null
  sale_order: { order_number: string } | null
  close_method: 'same_unit' | 'restock_unit' | 'money' | 'paid_outside' | null
  paid_cents: number | null
  /** Unidades descontadas del inventario al cerrar la deuda (00077). */
  close_stock_qty?: number | null
}

const closeMethodLabels: Record<NonNullable<Loan['close_method']>, string> = {
  same_unit: 'Se devolvió la misma unidad',
  restock_unit: 'Se devolvió una igual de surtido',
  money: 'Pagado en plata (gasto «Montado» en Ventas del Día)',
  paid_outside: 'Vendido «Solo ganancia»: al otro local se le pagó al momento',
}

interface ProductResult {
  id: string
  title: string
  variants: { id: string; talla: string | null }[]
}

const statusColors: Record<Loan['status'], string> = {
  pending: 'bg-orange-500/10 text-orange-500 border-orange-500/20',
  returned: 'bg-green-500/10 text-green-500 border-green-500/20',
  charged: 'bg-cyan-500/10 text-cyan-500 border-cyan-500/20',
}

// Mismo ciclo de vida (pendiente → devuelto/cobrado) en los dos sentidos —
// solo cambian las etiquetas y quién tiene el producto físico ahora mismo.
// 'lent' = lo prestamos nosotros a otro almacén (lo que nos deben).
// 'borrowed' = otro almacén nos lo prestó a nosotros (lo que debemos).
const directionConfig: Record<Direction, {
  tabLabel: string
  pageDescription: string
  formTitle: string
  warehouseLabel: string
  warehousePlaceholder: string
  submitLabel: string
  emptyLabel: string
  bannerNoun: string
  statusLabels: Record<Loan['status'], string>
  manualConfirm: string
  manualButtonLabel: string
  manualPlaceholder: string
}> = {
  lent: {
    tabLabel: 'Nos deben',
    pageDescription: 'Productos prestados a otros almacenes',
    formTitle: 'Nuevo préstamo',
    warehouseLabel: 'Almacén / destino',
    warehousePlaceholder: 'Almacén / destino',
    submitLabel: 'Registrar préstamo',
    emptyLabel: 'No hay préstamos registrados',
    bannerNoun: 'préstamo',
    statusLabels: { pending: 'Pendiente', returned: 'Devuelto', charged: 'Cobrado' },
    manualConfirm: '¿Seguro que quieres prestar algo que no tienes en el local (no está en el catálogo/inventario)?',
    manualButtonLabel: 'Prestar producto fuera de catálogo',
    manualPlaceholder: 'Nombre del producto (fuera de catálogo)',
  },
  borrowed: {
    tabLabel: 'Debemos',
    pageDescription: 'Productos que otros almacenes nos prestaron a nosotros',
    formTitle: 'Nueva deuda',
    warehouseLabel: 'Almacén que nos prestó',
    warehousePlaceholder: 'Almacén que nos prestó',
    submitLabel: 'Registrar deuda',
    emptyLabel: 'No hay deudas registradas',
    bannerNoun: 'deuda',
    statusLabels: { pending: 'Pendiente', returned: 'Devuelto', charged: 'Pagado' },
    manualConfirm: '¿Seguro que quieres registrar algo que no tienes en el catálogo/inventario?',
    manualButtonLabel: 'Registrar producto fuera de catálogo',
    manualPlaceholder: 'Nombre del producto (fuera de catálogo)',
  },
}

function diasPendientes(iso: string): number {
  const loanDate = new Date(`${bogotaDateStr(new Date(iso))}T00:00:00Z`)
  const today = new Date(`${bogotaDateStr(new Date())}T00:00:00Z`)
  return Math.max(0, Math.round((today.getTime() - loanDate.getTime()) / 86400000))
}

function diasBadgeColor(dias: number, status: Loan['status']): string {
  if (status !== 'pending') return 'bg-slate-500/10 text-slate-500 border-slate-500/20'
  if (dias < 30) return 'bg-green-500/10 text-green-600 border-green-500/20'
  if (dias < 60) return 'bg-amber-500/10 text-amber-600 border-amber-500/20'
  return 'bg-red-500/10 text-red-600 border-red-500/20'
}

function PrestamosContent() {
  // ?tab=debemos abre directo la pestaña "Debemos" (enlace desde la tarjeta
  // del mismo nombre en Ventas del Día); sin el parámetro, "Nos deben".
  const searchParams = useSearchParams()
  const [loans, setLoans] = useState<Loan[]>([])
  const [loading, setLoading] = useState(true)
  const [statusFilter, setStatusFilter] = useState<'all' | Loan['status']>('pending')
  const [direction, setDirection] = useState<Direction>(() => (searchParams.get('tab') === 'debemos' ? 'borrowed' : 'lent'))
  const cfg = directionConfig[direction]

  const [query, setQuery] = useState('')
  const [results, setResults] = useState<ProductResult[]>([])
  const [selectedProduct, setSelectedProduct] = useState<{ id: string; title: string; variantId: string | null; talla: string | null } | null>(null)
  // El local no exige que el producto prestado exista en inventario (es
  // simplemente un texto libre en models/prestamo.py) — se permite el mismo
  // caso para algo que no está en el catálogo (ej. una exhibición, una
  // herramienta prestada, no solo mercancía).
  const [manualMode, setManualMode] = useState(false)
  const [manualTitle, setManualTitle] = useState('')
  const [warehouse, setWarehouse] = useState('')
  const [observations, setObservations] = useState('')
  // Fecha editable al crear (por defecto hoy en Bogotá); la hora siempre se
  // toma real al momento del clic — igual que el local (comentario explícito
  // en ui/prestamos_panel.py: "Captura la hora real en el momento exacto del
  // clic, no la hora de apertura"), para evitar que quede una hora vieja si
  // el formulario se deja abierto un rato antes de registrar.
  const [createDate, setCreateDate] = useState(() => bogotaDateStr(new Date()))
  const [saving, setSaving] = useState(false)
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const [editingId, setEditingId] = useState<string | null>(null)
  const [editForm, setEditForm] = useState({ product_title: '', warehouse: '', observations: '', date: '', time: '' })
  const [savingEdit, setSavingEdit] = useState(false)

  const { session, userProfile } = useAuth()
  const { toast } = useToast()
  const canViewCost = userProfile?.role === 'admin' || userProfile?.role === 'admin_readonly'

  // Diálogos: Cobrar / Lo vendí, Cerrar deuda, Eliminar.
  const [accounts, setAccounts] = useState<AccountOption[]>([])
  const [saleLoan, setSaleLoan] = useState<Loan | null>(null)
  const [closeLoan, setCloseLoan] = useState<Loan | null>(null)
  const [deleteLoan, setDeleteLoan] = useState<Loan | null>(null)

  const authHeaders = useCallback(
    () => ({ Authorization: `Bearer ${session?.access_token}` }),
    [session?.access_token]
  )

  useEffect(() => {
    if (!session?.access_token) return
    fetch('/api/accounts', { headers: authHeaders() })
      .then((r) => (r.ok ? r.json() : { data: [] }))
      .then(({ data }) => setAccounts(data || []))
      .catch(() => setAccounts([]))
  }, [session?.access_token, authHeaders])

  // Se trae siempre todo (sin filtrar por status en el servidor) para poder
  // calcular el banner de alerta sobre el total real de pendientes, igual
  // que el local (_actualizar_alerta usa todos los pendientes en memoria,
  // sin importar el filtro visual activo) — el filtro de estado se aplica
  // solo al mostrar la lista.
  const fetchLoans = useCallback(async () => {
    if (!session?.access_token) return
    setLoading(true)
    try {
      const res = await fetch('/api/loans', { headers: authHeaders() })
      if (!res.ok) return
      const { data } = await res.json()
      setLoans(data || [])
    } catch (error) {
      console.error('Error fetching loans:', error)
    } finally {
      setLoading(false)
    }
  }, [session?.access_token, authHeaders])

  useEffect(() => {
    fetchLoans()
  }, [fetchLoans])

  useEffect(() => {
    if (searchTimer.current) clearTimeout(searchTimer.current)
    if (!query.trim()) {
      setResults([])
      return
    }
    searchTimer.current = setTimeout(async () => {
      if (!session?.access_token) return
      try {
        const res = await fetch(`/api/pos/search?q=${encodeURIComponent(query)}`, { headers: authHeaders() })
        if (!res.ok) return
        const { data } = await res.json()
        setResults(data || [])
      } catch (error) {
        console.error('Error searching products:', error)
      }
    }, 250)
  }, [query, session?.access_token, authHeaders])

  const formatDateTime = (iso: string) =>
    new Date(iso).toLocaleString('es-CO', {
      timeZone: BOGOTA_TZ,
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })

  const loansInTab = loans.filter((l) => l.direction === direction)
  const visibleLoans = statusFilter === 'all' ? loansInTab : loansInTab.filter((l) => l.status === statusFilter)
  const pendingLoans = loansInTab.filter((l) => l.status === 'pending')
  const urgentCount = pendingLoans.filter((l) => diasPendientes(l.created_at) >= 30).length

  const handleCreate = async () => {
    if ((!selectedProduct && !manualTitle.trim()) || !warehouse.trim()) {
      toast({ title: 'Error', description: 'Selecciona un producto (o escribe su nombre) e ingresa el almacén', variant: 'destructive' })
      return
    }
    try {
      setSaving(true)
      const res = await fetch('/api/loans', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          product_id: selectedProduct?.id || null,
          variant_id: selectedProduct?.variantId || null,
          product_title: selectedProduct
            ? (selectedProduct.talla ? `${selectedProduct.title} (${selectedProduct.talla})` : selectedProduct.title)
            : manualTitle.trim(),
          warehouse,
          observations: observations || null,
          direction,
          created_at: bogotaToISO(createDate, bogotaTimeStr(new Date())),
        }),
      })
      if (!res.ok) {
        const error = await res.json()
        throw new Error(error.error || `Error al registrar la ${cfg.bannerNoun}`)
      }
      const loan = await res.json()
      if (direction === 'lent') {
        toast({
          title: 'Préstamo registrado',
          description: `Se prestó "${loan.product_title}" a ${loan.warehouse}. El inventario no cambia: baja solo si el local lo paga (botón Cobrar).`,
          duration: 6000,
        })
      } else {
        toast({ title: 'Deuda registrada' })
      }
      setSelectedProduct(null)
      setManualMode(false)
      setManualTitle('')
      setWarehouse('')
      setObservations('')
      setQuery('')
      setCreateDate(bogotaDateStr(new Date()))
      await fetchLoans()
    } catch (error: any) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' })
    } finally {
      setSaving(false)
    }
  }

  const handleStatusChange = async (loan: Loan, status: Loan['status']) => {
    try {
      const res = await fetch(`/api/loans/${loan.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ status }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.error || `Error al actualizar la ${directionConfig[loan.direction].bannerNoun}`)
      }
      toast({ title: loan.direction === 'lent' ? 'Préstamo actualizado' : 'Deuda actualizada' })
      await fetchLoans()
    } catch (error: any) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' })
    }
  }

  const handleDialogDone = async (message: string) => {
    setSaleLoan(null)
    setCloseLoan(null)
    toast({ title: 'Listo', description: message, duration: 6000 })
    await fetchLoans()
  }

  const startEdit = (loan: Loan) => {
    setEditingId(loan.id)
    const d = new Date(loan.created_at)
    setEditForm({
      product_title: loan.product_title,
      warehouse: loan.warehouse,
      observations: loan.observations || '',
      date: bogotaDateStr(d),
      time: bogotaTimeStr(d),
    })
  }

  const handleSaveEdit = async (loanId: string) => {
    if (!editForm.product_title.trim() || !editForm.warehouse.trim()) {
      toast({ title: 'Error', description: 'Producto y almacén son obligatorios', variant: 'destructive' })
      return
    }
    try {
      setSavingEdit(true)
      const res = await fetch(`/api/loans/${loanId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          product_title: editForm.product_title,
          warehouse: editForm.warehouse,
          observations: editForm.observations || null,
          created_at: bogotaToISO(editForm.date, editForm.time),
        }),
      })
      if (!res.ok) throw new Error(`Error al actualizar la ${cfg.bannerNoun}`)
      toast({ title: direction === 'lent' ? 'Préstamo actualizado' : 'Deuda actualizada' })
      setEditingId(null)
      await fetchLoans()
    } catch (error: any) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' })
    } finally {
      setSavingEdit(false)
    }
  }

  // La confirmación ("¿te devolvieron el producto?") la hace LoanDeleteDialog.
  const handleDelete = async (loan: Loan) => {
    const noun = directionConfig[loan.direction].bannerNoun
    try {
      const res = await fetch(`/api/loans/${loan.id}`, { method: 'DELETE', headers: authHeaders() })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.error || `Error al eliminar la ${noun}`)
      }
      toast({ title: loan.direction === 'lent' ? 'Préstamo eliminado' : 'Deuda eliminada' })
      setDeleteLoan(null)
      await fetchLoans()
    } catch (error: any) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' })
    }
  }

  return (
    <div className="space-y-6 sm:space-y-8">
      <div>
        <h1 className="text-2xl font-bold sm:text-3xl">Préstamos</h1>
        <p className="text-sm text-muted-foreground sm:text-base">Control de productos prestados entre locales — lo que nos deben y lo que debemos</p>
      </div>

      <div className="flex flex-wrap gap-2">
        {(['lent', 'borrowed'] as const).map((d) => (
          <Button
            key={d}
            variant={direction === d ? 'default' : 'outline'}
            className="rounded-lg touch:h-11 max-sm:flex-1"
            onClick={() => {
              setDirection(d)
              setStatusFilter('pending')
              setSelectedProduct(null)
              setManualMode(false)
              setManualTitle('')
              setQuery('')
            }}
          >
            {d === 'lent' ? <PackageOpen className="mr-2 h-4 w-4" /> : <PackageMinus className="mr-2 h-4 w-4" />}
            {directionConfig[d].tabLabel}
          </Button>
        ))}
      </div>
      <p className="text-sm text-muted-foreground">{cfg.pageDescription}</p>

      <div className="rounded-xl border bg-card p-4 sm:p-6">
        <h2 className="mb-4 text-lg font-semibold">{cfg.formTitle}</h2>
        <div className="space-y-3">
          {!selectedProduct && manualMode ? (
            <div className="flex items-center gap-2">
              <Input
                placeholder={cfg.manualPlaceholder}
                value={manualTitle}
                onChange={(e) => setManualTitle(e.target.value)}
                className="rounded-lg"
                autoFocus
              />
              <Button variant="ghost" size="sm" className="touch:h-11" onClick={() => { setManualMode(false); setManualTitle('') }}>Cancelar</Button>
            </div>
          ) : !selectedProduct ? (
            <>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  placeholder="Buscar producto…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className="rounded-lg pl-10"
                />
                {results.length > 0 && (
                  <div className="absolute z-10 mt-1 max-h-56 w-full space-y-1 overflow-y-auto rounded-lg border bg-card p-2 shadow-lg">
                    {results.map((product) =>
                      product.variants.length === 0 ? (
                        <button
                          key={product.id}
                          className="block w-full rounded-lg p-2 text-left text-sm hover:bg-muted touch:py-3"
                          onClick={() => {
                            setSelectedProduct({ id: product.id, title: product.title, variantId: null, talla: null })
                            setResults([])
                          }}
                        >
                          {product.title}
                        </button>
                      ) : (
                        product.variants.map((v) => (
                          <button
                            key={v.id}
                            className="block w-full rounded-lg p-2 text-left text-sm hover:bg-muted touch:py-3"
                            onClick={() => {
                              setSelectedProduct({ id: product.id, title: product.title, variantId: v.id, talla: v.talla })
                              setResults([])
                            }}
                          >
                            {product.title} {v.talla ? `(${v.talla})` : ''}
                          </button>
                        ))
                      )
                    )}
                  </div>
                )}
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="rounded-lg touch:h-11"
                onClick={() => {
                  if (confirm(cfg.manualConfirm)) {
                    setManualMode(true)
                  }
                }}
              >
                {cfg.manualButtonLabel}
              </Button>
            </>
          ) : (
            <div className="flex items-center justify-between rounded-lg border p-3">
              <p className="text-sm font-medium">
                {selectedProduct.talla ? `${selectedProduct.title} (${selectedProduct.talla})` : selectedProduct.title}
              </p>
              <Button variant="ghost" size="sm" className="touch:h-11" onClick={() => setSelectedProduct(null)}>Cambiar</Button>
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs text-muted-foreground">Fecha (la hora se toma real al registrar)</label>
              <Input
                type="date"
                value={createDate}
                onChange={(e) => setCreateDate(e.target.value)}
                className="rounded-lg"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-muted-foreground">{cfg.warehouseLabel}</label>
              <LoanPartnerInput placeholder={cfg.warehousePlaceholder} value={warehouse} onChange={setWarehouse} />
            </div>
          </div>
          <Input placeholder="Observaciones (opcional)" value={observations} onChange={(e) => setObservations(e.target.value)} className="rounded-lg" />
          <Button className="rounded-lg touch:h-11 max-sm:w-full" onClick={handleCreate} disabled={saving}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}
            {cfg.submitLabel}
          </Button>
        </div>
      </div>

      {pendingLoans.length > 0 && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-700">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>
            {pendingLoans.length} {cfg.bannerNoun}{pendingLoans.length !== 1 ? 's' : ''} pendiente{pendingLoans.length !== 1 ? 's' : ''}
            {urgentCount > 0 && ` — ${urgentCount} con más de 30 días sin resolver`}
          </span>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {(['pending', 'returned', 'charged', 'all'] as const).map((s) => (
          <Button
            key={s}
            variant={statusFilter === s ? 'default' : 'outline'}
            size="sm"
            className="rounded-lg touch:h-11"
            onClick={() => setStatusFilter(s)}
          >
            {s === 'all' ? 'Todos' : cfg.statusLabels[s]}
          </Button>
        ))}
      </div>

      {loading ? (
        <div className="flex items-center justify-center p-12">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      ) : visibleLoans.length === 0 ? (
        <div className="rounded-xl border bg-card p-8 text-center text-muted-foreground">
          <PackageOpen className="mx-auto mb-2 h-8 w-8" />
          {cfg.emptyLabel}
        </div>
      ) : (
        <div className="space-y-2">
          {visibleLoans.map((loan) =>
            editingId === loan.id ? (
              <div key={loan.id} className="space-y-2 rounded-xl border bg-card p-4">
                <Input
                  value={editForm.product_title}
                  onChange={(e) => setEditForm({ ...editForm, product_title: e.target.value })}
                  className="rounded-lg"
                  placeholder="Producto"
                />
                <LoanPartnerInput
                  value={editForm.warehouse}
                  onChange={(v) => setEditForm({ ...editForm, warehouse: v })}
                  placeholder="Almacén"
                />
                <Input
                  value={editForm.observations}
                  onChange={(e) => setEditForm({ ...editForm, observations: e.target.value })}
                  className="rounded-lg"
                  placeholder="Observaciones"
                />
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-xs text-muted-foreground">Fecha</label>
                    <Input
                      type="date"
                      value={editForm.date}
                      onChange={(e) => setEditForm({ ...editForm, date: e.target.value })}
                      className="rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-muted-foreground">Hora</label>
                    <Input
                      type="time"
                      value={editForm.time}
                      onChange={(e) => setEditForm({ ...editForm, time: e.target.value })}
                      className="rounded-lg"
                    />
                  </div>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" className="rounded-lg touch:h-11" onClick={() => handleSaveEdit(loan.id)} disabled={savingEdit}>
                    {savingEdit ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Check className="mr-1 h-3 w-3" />}
                    Guardar
                  </Button>
                  <Button size="sm" variant="ghost" className="rounded-lg touch:h-11" onClick={() => setEditingId(null)}>
                    <X className="mr-1 h-3 w-3" /> Cancelar
                  </Button>
                </div>
              </div>
            ) : (
              // < sm: datos arriba y estado/acciones abajo (antes se salían a la derecha). Fase 6a.
              <div key={loan.id} className="flex flex-col gap-3 rounded-xl border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="max-sm:min-w-0">
                  <p className="font-medium">{loan.product_title}</p>
                  <p className="text-sm text-muted-foreground">
                    {loan.warehouse} · {formatDateTime(loan.created_at)}
                    {loan.observations ? ` · ${loan.observations}` : ''}
                  </p>
                  {(loan.sale_order || loan.close_method) && (
                    <p className="text-xs text-muted-foreground">
                      {loan.sale_order && `Venta ${loan.sale_order.order_number}`}
                      {loan.sale_order && loan.close_method && ' · '}
                      {loan.close_method && closeMethodLabels[loan.close_method]}
                      {loan.close_method === 'money' && loan.paid_cents ? ` (${formatPrice(loan.paid_cents)})` : ''}
                      {loan.close_stock_qty ? ` · Se descontaron ${loan.close_stock_qty} del inventario` : ''}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                  <Badge variant="outline" className={diasBadgeColor(diasPendientes(loan.created_at), loan.status)}>
                    {diasPendientes(loan.created_at)}d
                  </Badge>
                  <Badge variant="outline" className={statusColors[loan.status]}>{cfg.statusLabels[loan.status]}</Badge>
                  {loan.direction === 'borrowed' && loan.status === 'pending' && loan.sale_order_id && (
                    <Badge variant="outline" className="bg-violet-500/10 text-violet-600 border-violet-500/20">Vendido</Badge>
                  )}
                  {/* Acciones según el estado (00062). */}
                  {loan.status === 'pending' && loan.direction === 'lent' && (
                    <>
                      <Button size="sm" variant="outline" className="rounded-lg touch:h-11" onClick={() => handleStatusChange(loan, 'returned')}>
                        <Undo2 className="mr-1 h-3.5 w-3.5" /> Devuelto
                      </Button>
                      <Button size="sm" className="rounded-lg touch:h-11" onClick={() => setSaleLoan(loan)}>
                        <HandCoins className="mr-1 h-3.5 w-3.5" /> Cobrar
                      </Button>
                    </>
                  )}
                  {loan.status === 'pending' && loan.direction === 'borrowed' && (
                    <>
                      {!loan.sale_order_id && (
                        <Button size="sm" variant="outline" className="rounded-lg touch:h-11" onClick={() => setSaleLoan(loan)}>
                          <ShoppingBag className="mr-1 h-3.5 w-3.5" /> Lo vendí
                        </Button>
                      )}
                      <Button size="sm" className="rounded-lg touch:h-11" onClick={() => setCloseLoan(loan)}>
                        <CheckCircle2 className="mr-1 h-3.5 w-3.5" /> Cerrar deuda
                      </Button>
                    </>
                  )}
                  {loan.status === 'returned' && (!loan.close_method || loan.close_method === 'same_unit') && !loan.close_stock_qty && (
                    <Button size="sm" variant="outline" className="rounded-lg touch:h-11" onClick={() => handleStatusChange(loan, 'pending')}>
                      <RotateCcw className="mr-1 h-3.5 w-3.5" /> Reabrir
                    </Button>
                  )}
                  {/* Editar y eliminar juntos: en celular bajan como grupo a la derecha. */}
                  <div className="flex items-center gap-2 max-sm:ml-auto">
                    <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Editar préstamo" onClick={() => startEdit(loan)}>
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    {/* Con venta o pago registrado no se borra (se perdería el rastro de esa plata). */}
                    {!loan.sale_order_id && loan.close_method !== 'money' && loan.close_method !== 'restock_unit' && !loan.close_stock_qty && (
                      <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Eliminar préstamo" onClick={() => setDeleteLoan(loan)}>
                        <Trash2 className="h-3.5 w-3.5 text-red-500" />
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            )
          )}
        </div>
      )}

      {saleLoan && (
        <LoanSaleDialog
          loan={saleLoan}
          accounts={accounts}
          canViewCost={canViewCost}
          authHeaders={authHeaders}
          onClose={() => setSaleLoan(null)}
          onDone={handleDialogDone}
        />
      )}
      {closeLoan && (
        <LoanCloseDialog
          loan={closeLoan}
          accounts={accounts}
          authHeaders={authHeaders}
          onClose={() => setCloseLoan(null)}
          onDone={handleDialogDone}
        />
      )}
      {deleteLoan && (
        <LoanDeleteDialog loan={deleteLoan} onClose={() => setDeleteLoan(null)} onConfirm={() => handleDelete(deleteLoan)} />
      )}
    </div>
  )
}

export default function PrestamosPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-40 items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      }
    >
      <PrestamosContent />
    </Suspense>
  )
}
