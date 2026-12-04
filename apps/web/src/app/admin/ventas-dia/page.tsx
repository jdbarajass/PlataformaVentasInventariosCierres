'use client'

import { useState, useEffect, useCallback, useRef, Suspense } from 'react'
import { flushSync } from 'react-dom'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import {
  Calendar, Search, Plus, Trash2, Loader2, Receipt, Pencil, X, CheckCircle2, Download, ChevronLeft, ChevronRight,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { MoneyInput } from '@/components/ui/money-input'
import { Textarea } from '@/components/ui/textarea'
import { ExpenseGmfSummary, expenseBreakdown, gmfSourceNote, loanExpenseNote } from '@/components/finanzas/expense-gmf-summary'
import { Badge } from '@/components/ui/badge'
import { useAuth } from '@/lib/auth-context'
import { AdminAuthorizationDialog } from '@/components/admin/admin-authorization-dialog'
import { useToast } from '@/components/ui/use-toast'
import { EXPENSE_CATEGORIES } from '@/lib/expense-categories'
import { confirmSinCuenta } from '@/lib/confirm-sin-cuenta'
import { cajaPorMetodo } from '@/lib/finance/caja-por-metodo'
import { utilityExpenseCents, fixedMonthlyTotalCents, expenseCategoryNote, type FixedMonthlyExpenses } from '@/lib/finance/expense-classes'
import { bogotaDateStr, bogotaDayRange, formatBogotaTime, shiftDateStr, formatBogotaDateLong } from '@/lib/bogota-time'
import { useLatestRequest } from '@/lib/use-latest-request'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import { MOUNTED_WITHOUT_COST_ENABLED, isMountedWithoutCost } from '@/lib/montado-sin-costo'

interface SaleItem {
  id: string
  product_id: string
  variant_id: string | null
  product_title: string
  product_talla: string | null
  qty: number
  price_cents: number
  cost_cents: number
  discount_cents: number
  total_cents: number
  /** Producto montado (00075): no da comisión. Ausente antes de la migración. */
  is_mounted?: boolean
}
interface SalePayment {
  id: string
  method: string
  method_detail: string | null
  account_id: string | null
  amount_cents: number
  commission_cents: number
}
interface Sale {
  id: string
  order_number: string
  customer_name: string | null
  customer_phone: string | null
  notes: string | null
  status: string
  total_cents: number
  created_at: string
  order_items: SaleItem[]
  payments: SalePayment[]
}
interface CartLine {
  key: string
  // null = ítem fuera de catálogo (ver product_title/cost_cents en SaleItem)
  // — se edita libremente; si tiene product_id, el título y el costo reales
  // siempre los resuelve el servidor desde el catálogo (resolveSale en
  // lib/pos-sale.ts), así que editarlos aquí no tendría ningún efecto.
  product_id: string | null
  variant_id: string | null
  title: string
  talla: string | null
  qty: number
  price_cents: number
  cost_cents: number
  discount_cents: number
  /** Producto montado (00075). Se conserva al editar la factura. */
  is_mounted?: boolean
  /**
   * Montado vendido "Sin costo" (solo YBMOTOCOM, lib/montado-sin-costo.ts).
   * Se manda al servidor; si no, al editar volvería el costo del catálogo.
   */
  without_cost?: boolean
}
interface PaymentSplit {
  key: string
  method: 'cash' | 'card' | 'nequi' | 'nu' | 'qr' | 'daviplata' | 'addi' | 'sistecredito' | 'other'
  method_detail: string
  account_id: string
  amount: string
}
interface Account { id: string; name: string; payment_method?: string }
interface ProductResult {
  id: string
  title: string
  price_cents: number
  variants: { id: string; talla: string | null }[]
}
interface Expense {
  id: string; description: string; amount_cents: number; category: string; account_id: string | null
  notes?: string | null
  /** 4x1000 cobrado (informativo; el cobro real es el gasto hijo en "4X1000 impuestos (Gastos Bancarios)"). */
  gmf_cents?: number | null
  /** Si tiene valor, este gasto ES el 4x1000 de otro: se muestra dentro de su gasto. */
  parent_expense_id?: string | null
  /** 4x1000 automático de un abono, transferencia o préstamo (00063): no se edita. */
  gmf_source?: string | null
  /** Pago de una deuda de Préstamos (00077). */
  loan_id?: string | null
}
interface DailyNote { id: string; text: string; created_at: string }
const EMPTY_EXPENSE_FORM = { description: '', amount: '', category: '', account_id: '', notes: '', apply_gmf: true }
interface Loan { id: string; product_title: string; warehouse: string; status: string; direction: 'lent' | 'borrowed'; created_at: string; observations?: string | null }
interface ExchangeItem { title: string; talla: string | null; qty: number }
interface ExchangeMovement { id: string; created_at: string; delivered: ExchangeItem | null; returned: ExchangeItem | null }

const methodLabels: Record<PaymentSplit['method'], string> = {
  cash: 'Efectivo', card: 'Datáfono', nequi: 'Nequi', nu: 'NU', qr: 'QR/Bancolombia',
  daviplata: 'Daviplata', addi: 'Addi', sistecredito: 'SisteCrédito', other: 'Otro',
}

function PendingLoansCard({ title, description, warehouseLabel, emptyLabel, href, loans }: {
  title: string
  description: string
  warehouseLabel: string
  emptyLabel: string
  href: string
  loans: Loan[]
}) {
  return (
    <div className="rounded-xl border bg-card p-4 sm:p-6">
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold">{title} ({loans.length})</h2>
        <Link href={href} className="shrink-0 text-xs text-primary hover:underline">Ver en Préstamos</Link>
      </div>
      <p className="mb-3 text-xs text-muted-foreground">{description}</p>
      {loans.length === 0 ? (
        <p className="text-sm text-muted-foreground">{emptyLabel}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-muted-foreground">
                <th className="py-2 pr-2">Fecha</th>
                <th className="py-2 pr-2">Producto</th>
                <th className="py-2">{warehouseLabel}</th>
              </tr>
            </thead>
            <tbody>
              {loans.map((loan) => (
                <tr key={loan.id} className="border-b align-top last:border-0">
                  <td className="py-2 pr-2 text-muted-foreground">
                    {new Date(loan.created_at).toLocaleDateString('es-CO')}
                  </td>
                  <td className="py-2 pr-2">
                    {loan.product_title}
                    {loan.observations && (
                      <p className="whitespace-pre-wrap break-words text-xs text-muted-foreground">Obs.: {loan.observations}</p>
                    )}
                  </td>
                  <td className="py-2">{loan.warehouse}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function VentasDiaContent() {
  // ?date=YYYY-MM-DD para llegar directo a un día desde Historial Mensual
  // ("Ver Vista del Día" del software local, ver docs/UNIFICACION_YJBMOTOCOM.md
  // sección 21) — sin el parámetro, se abre en el día de hoy como siempre.
  const searchParams = useSearchParams()
  // "Hoy" en hora de Bogotá, no la fecha UTC de `toISOString()` — de 7pm a
  // medianoche en Colombia, la fecha UTC ya es el día siguiente, así que
  // esta página (usada a diario para el cuadre de caja) mostraría el día
  // equivocado (vacío) en la noche si se usara ese patrón.
  const [dateInput, setDateInput] = useState(() => searchParams.get('date') || bogotaDateStr(new Date()))
  // Fecha "asentada": se actualiza medio segundo después de dejar de digitar,
  // para no buscar (ni mostrar) las fechas intermedias mientras se escribe.
  // Todo lo demás (consultas, título, exportar, registrar gasto/nota) usa esta.
  const date = useDebouncedValue(dateInput)
  const [sales, setSales] = useState<Sale[]>([])
  const [expenses, setExpenses] = useState<Expense[]>([])
  const [accounts, setAccounts] = useState<Account[]>([])
  // Préstamos pendientes: TODOS los que siguen sin devolverse, sin importar
  // la fecha — igual que la Vista del Día del software local
  // (obtener_prestamos_pendientes no filtra por fecha; funciona como
  // recordatorio persistente de mercancía prestada, ver
  // docs/UNIFICACION_YJBMOTOCOM.md sección 21). Se separan por sentido en
  // dos tarjetas, con los mismos nombres de las pestañas de /admin/prestamos:
  // "Nos deben" (lo que prestamos) y "Debemos" (lo que nos prestaron).
  const [pendingLoans, setPendingLoans] = useState<Loan[]>([])
  const loansOwedToUs = pendingLoans.filter((l) => l.direction !== 'borrowed')
  const loansWeOwe = pendingLoans.filter((l) => l.direction === 'borrowed')
  // Cambios de producto (Inventario → Cambios) del día seleccionado — a
  // diferencia de los préstamos pendientes, esto SÍ se filtra por `date`
  // porque el usuario comparte esta pantalla como pantallazo diario y
  // quiere ver los cambios de ESE día, no un acumulado histórico.
  const [exchanges, setExchanges] = useState<ExchangeMovement[]>([])
  const [loading, setLoading] = useState(true)
  const [editingId, setEditingId] = useState<string | null>(null)

  // Edit form state
  const [editCart, setEditCart] = useState<CartLine[]>([])
  const [editPayments, setEditPayments] = useState<PaymentSplit[]>([])
  const [cancellingSaleId, setCancellingSaleId] = useState<string | null>(null)
  const [authorizingEditId, setAuthorizingEditId] = useState<string | null>(null)
  const [authorizingBulk, setAuthorizingBulk] = useState(false)
  const [editCustomerName, setEditCustomerName] = useState('')
  const [editCustomerPhone, setEditCustomerPhone] = useState('')
  const [editQuery, setEditQuery] = useState('')
  const [editResults, setEditResults] = useState<ProductResult[]>([])
  const [saving, setSaving] = useState(false)

  // Gasto form
  const [expenseForm, setExpenseForm] = useState(EMPTY_EXPENSE_FORM)
  const [savingExpense, setSavingExpense] = useState(false)
  // Edición en línea de un gasto ya registrado (corregir un error de
  // digitación o un gasto duplicado sin tener que ir a la base de datos).
  // Solo admin: el vendedor registra gastos pero no los corrige ni borra
  // (el API también lo exige, esto solo oculta los botones).
  const [editingExpenseId, setEditingExpenseId] = useState<string | null>(null)
  const [editExpenseForm, setEditExpenseForm] = useState({ description: '', amount: '', category: '', account_id: '', notes: '', apply_gmf: true })
  const [savingEditExpense, setSavingEditExpense] = useState(false)

  // Notas del día — junto a Gastos operativos, para dejar registrado algo
  // que haya pasado ese día (no es un gasto ni un pendiente con fecha de
  // vencimiento, ver lib de daily_notes).
  const [dailyNotes, setDailyNotes] = useState<DailyNote[]>([])
  const [noteText, setNoteText] = useState('')
  const [savingNote, setSavingNote] = useState(false)

  const [dailyFixedExpense, setDailyFixedExpense] = useState(0)
  // Gastos fijos de Configuración (solo se cargan para quien ve utilidad):
  // deciden qué gastos registrados ya están contados como fijos.
  const [fixedConfig, setFixedConfig] = useState<FixedMonthlyExpenses | null>(null)

  // Selección múltiple para cambio masivo de método de pago
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [bulkMethod, setBulkMethod] = useState<PaymentSplit['method']>('cash')
  const [applyingBulk, setApplyingBulk] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [exportFormat, setExportFormat] = useState<'excel' | 'excel-range' | 'pdf' | 'png' | 'jpg'>('excel')
  // "Excel (rango de fechas)": desde/hasta, ambos incluidos. Al elegir la
  // opción arrancan en el día 1 del mes de la fecha vista y en esa fecha.
  const [rangeFrom, setRangeFrom] = useState('')
  const [rangeTo, setRangeTo] = useState('')
  // Mientras es true, la franja de arriba (fecha/selector/botón) se oculta y
  // el resto de la pantalla se captura tal cual para PDF/PNG/JPG — así el
  // grupo de WhatsApp recibe UNA sola imagen con todo lo vendido en el día
  // sin importar cuántos productos se salgan del recuadro (antes tocaba
  // tomar varios pantallazos manuales, pedido explícito del usuario).
  const [exportMode, setExportMode] = useState(false)
  const captureRef = useRef<HTMLDivElement>(null)

  const { session, userProfile } = useAuth()
  const { toast } = useToast()
  // Igual que en el software local: solo Admin ve costo/ganancia/comisión/utilidad.
  const canViewProfit = userProfile?.role === 'admin' || userProfile?.role === 'admin_readonly'
  const canManageExpenses = userProfile?.role === 'admin'

  const authHeaders = useCallback(
    () => ({ Authorization: `Bearer ${session?.access_token}` }),
    [session?.access_token]
  )

  // Cada carga por fecha descarta su respuesta si mientras tanto se pidió
  // otra (fecha digitada a mano → búsquedas de fechas intermedias).
  const beginSales = useLatestRequest()
  const beginExpenses = useLatestRequest()
  const beginNotes = useLatestRequest()
  const beginExchanges = useLatestRequest()

  const fetchSales = useCallback(async () => {
    if (!session?.access_token) return
    const isStale = beginSales()
    setLoading(true)
    try {
      // Límites explícitos en hora de Bogotá (no naive `${date}T00:00:00`,
      // que Postgres interpreta en UTC y deja la ventana corrida 5 horas —
      // ver comentario de bogotaDayRange).
      const { from, to } = bogotaDayRange(date)
      const res = await fetch(`/api/pos/sales?from=${from}&to=${to}&limit=200`, { headers: authHeaders() })
      if (!res.ok) return
      const { data } = await res.json()
      if (isStale()) return
      setSales(data || [])
    } catch (error) {
      console.error('Error fetching sales:', error)
    } finally {
      if (!isStale()) setLoading(false)
    }
  }, [session?.access_token, authHeaders, date, beginSales])

  const fetchExpenses = useCallback(async () => {
    if (!session?.access_token) return
    const isStale = beginExpenses()
    try {
      // Solo los registrados aquí: lo que el admin anota en Finanzas → Gastos
      // no se ve en Ventas del Día (migración 00076), aunque sí cuenta en Finanzas.
      const res = await fetch(`/api/operating-expenses?from=${date}&to=${date}&daily_sales=1`, { headers: authHeaders() })
      if (!res.ok) return
      const { data } = await res.json()
      if (isStale()) return
      setExpenses(data || [])
    } catch (error) {
      console.error('Error fetching expenses:', error)
    }
  }, [session?.access_token, authHeaders, date, beginExpenses])

  const fetchDailyNotes = useCallback(async () => {
    if (!session?.access_token) return
    const isStale = beginNotes()
    try {
      const res = await fetch(`/api/daily-notes?from=${date}&to=${date}`, { headers: authHeaders() })
      if (!res.ok) return
      const { data } = await res.json()
      if (isStale()) return
      setDailyNotes(data || [])
    } catch (error) {
      console.error('Error fetching daily notes:', error)
    }
  }, [session?.access_token, authHeaders, date, beginNotes])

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

  const fetchLoans = useCallback(async () => {
    if (!session?.access_token) return
    try {
      const res = await fetch('/api/loans?status=pending', { headers: authHeaders() })
      if (!res.ok) return
      const { data } = await res.json()
      setPendingLoans(data || [])
    } catch (error) {
      console.error('Error fetching loans:', error)
    }
  }, [session?.access_token, authHeaders])

  const fetchExchanges = useCallback(async () => {
    if (!session?.access_token) return
    const isStale = beginExchanges()
    try {
      const { from, to } = bogotaDayRange(date)
      const res = await fetch(`/api/inventory/adjust?type=exchange&from=${from}&to=${to}&limit=200`, { headers: authHeaders() })
      if (!res.ok) return
      const { data } = await res.json()
      if (isStale()) return
      // El endpoint devuelve 2 filas por cambio (una negativa — lo que se
      // entregó al cliente — y una positiva — lo que devolvió), unidas por
      // `reference_id` (ver POST /api/inventory/exchange). Se agrupan aquí
      // en una sola fila "entregado → devuelto" por cambio.
      const grouped = new Map<string, ExchangeMovement>()
      for (const m of (data || [])) {
        const refId = m.reference_id || m.id
        const entry = grouped.get(refId) || { id: refId, created_at: m.created_at, delivered: null, returned: null }
        const line: ExchangeItem = {
          title: m.product?.title || 'Producto eliminado',
          talla: m.variant?.talla || null,
          qty: Math.abs(m.qty),
        }
        if (m.qty < 0) entry.delivered = line
        else entry.returned = line
        grouped.set(refId, entry)
      }
      setExchanges(
        Array.from(grouped.values()).sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
      )
    } catch (error) {
      console.error('Error fetching exchanges:', error)
    }
  }, [session?.access_token, authHeaders, date, beginExchanges])

  useEffect(() => { fetchSales() }, [fetchSales])
  useEffect(() => { fetchExpenses() }, [fetchExpenses])
  useEffect(() => { fetchAccounts() }, [fetchAccounts])
  useEffect(() => { fetchLoans() }, [fetchLoans])
  useEffect(() => { fetchExchanges() }, [fetchExchanges])
  useEffect(() => { fetchDailyNotes() }, [fetchDailyNotes])

  useEffect(() => {
    if (!canViewProfit || !session?.access_token) return
    // Con la sesión: sin ella /api/settings responde como a un visitante y
    // oculta fixed_monthly_expenses (antes llegaba vacío y la utilidad real
    // del día no restaba el gasto fijo diario).
    fetch('/api/settings', { headers: authHeaders() })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        const fixed = json?.data?.fixed_monthly_expenses
        if (fixed) {
          setFixedConfig(fixed)
          setDailyFixedExpense(fixedMonthlyTotalCents(fixed) / (fixed.dias_mes || 30))
        }
      })
      .catch(() => {})
  }, [canViewProfit, session?.access_token, authHeaders])

  useEffect(() => {
    if (!editQuery.trim() || !session?.access_token) {
      setEditResults([])
      return
    }
    const timer = setTimeout(async () => {
      const res = await fetch(`/api/pos/search?q=${encodeURIComponent(editQuery)}`, { headers: authHeaders() })
      if (!res.ok) return
      const { data } = await res.json()
      setEditResults(data || [])
    }, 250)
    return () => clearTimeout(timer)
  }, [editQuery, session?.access_token, authHeaders])

  const formatPrice = (cents: number) =>
    new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0 }).format(cents / 100)

  const activeSales = sales.filter((s) => s.status !== 'cancelled')
  const totalDia = activeSales.reduce((sum, s) => sum + s.total_cents, 0)
  const totalGastos = expenses.reduce((sum, e) => sum + e.amount_cents, 0)

  // Costo/ganancia/comisión/utilidad real del día — igual que el software
  // local (calcular_utilidad_real_dia): el gasto fijo mensual se prorratea
  // POR DÍA (total ÷ días del mes) porque esta es la vista de un solo día,
  // a diferencia de Reportes/Historial Mensual que usan el gasto fijo
  // completo sin prorratear (ver docs/UNIFICACION_YJBMOTOCOM.md sección 13.2).
  const totalCost = activeSales.reduce(
    (sum, s) => sum + (s.order_items || []).reduce((c, i) => c + i.qty * (i.cost_cents || 0), 0),
    0
  )
  const totalCommission = activeSales.reduce(
    (sum, s) => sum + (s.payments || []).reduce((c, p) => c + (p.commission_cents || 0), 0),
    0
  )
  const netProfit = totalDia - totalCost
  const netProfitPct = totalDia > 0 ? (netProfit / totalDia) * 100 : 0
  // Solo restan los gastos del negocio: sin retiros del dueño, inversiones
  // ni pagos ya contados en el gasto fijo diario (lib/finance/expense-classes.ts,
  // docs/PLAN_CONTROL_FINANCIERO.md Fase 1). totalGastos (arriba) sigue siendo
  // toda la plata que salió, para la tarjeta de gastos.
  const gastosQueRestan = utilityExpenseCents(expenses, fixedConfig)
  const utilidadReal = netProfit - gastosQueRestan - dailyFixedExpense

  // Ingresos por método de pago del día — igual que "Por método" de Vista
  // del Día en el local (_build_totales en vista_diaria_dialog.py): cada
  // pago se suma a su método real, incluidos los que vienen de una venta
  // con pago combinado (cada split ya es su propia fila en `payments`).
  const revenueByMethod = activeSales.reduce<Record<string, number>>((acc, s) => {
    ;(s.payments || []).forEach((p) => {
      acc[p.method] = (acc[p.method] || 0) + p.amount_cents
    })
    return acc
  }, {})
  // Mismo resumen con los gastos del día descontados de la cuenta de donde
  // salieron (lib/finance/caja-por-metodo.ts): "Deberías tener" debajo de cada
  // chip para no buscar el faltante al contar en el cierre. Hasta que carguen
  // las cuentas no se sabe a qué método va cada gasto, así que no se descuenta.
  const cajaDia = cajaPorMetodo(revenueByMethod, accounts.length > 0 ? expenses : [], accounts)
  const cajaLabel = (key: string) =>
    key.startsWith('cuenta:')
      ? accounts.find((a) => a.id === key.slice('cuenta:'.length))?.name || 'Otra cuenta'
      : methodLabels[key as PaymentSplit['method']] || accounts.find((a) => a.payment_method === key)?.name || key

  const methodSummary = (sale: Sale) => {
    if (!sale.payments || sale.payments.length === 0) return '—'
    return sale.payments.map((p) => methodLabels[p.method as PaymentSplit['method']] || p.method).join(' + ')
  }

  // Lista plana de cada producto vendido (no agrupado por factura colapsada)
  // para poder ver/evidenciar de un vistazo todo lo vendido en el día — cada
  // fila conserva la referencia a su factura (order_number) y "Editar" abre
  // la factura completa (todos los productos de esa venta), no solo esa línea.
  const saleLines = activeSales.flatMap((sale) => sale.order_items.map((item) => ({ item, sale })))
  const cancelledSales = sales.filter((s) => s.status === 'cancelled')
  const editingSale = sales.find((s) => s.id === editingId) || null

  const startEdit = (sale: Sale) => {
    setEditingId(sale.id)
    setEditCustomerName(sale.customer_name || '')
    setEditCustomerPhone(sale.customer_phone || '')
    setEditCart(
      sale.order_items.map((item) => ({
        key: item.id,
        product_id: item.product_id,
        variant_id: item.variant_id,
        title: item.product_title,
        talla: item.product_talla,
        qty: item.qty,
        price_cents: item.price_cents,
        cost_cents: item.cost_cents,
        discount_cents: item.discount_cents,
        is_mounted: !!item.is_mounted,
        without_cost: isMountedWithoutCost(item),
      }))
    )
    setEditPayments(
      sale.payments.map((p) => ({
        key: p.id,
        method: p.method as PaymentSplit['method'],
        method_detail: p.method_detail || '',
        account_id: p.account_id || '',
        amount: (p.amount_cents / 100).toString(),
      }))
    )
  }

  const cancelEdit = () => {
    setEditingId(null)
    setEditCart([])
    setEditPayments([])
    setEditQuery('')
    setEditResults([])
  }

  const addToEditCart = (product: ProductResult, variant: { id: string; talla: string | null } | null) => {
    const key = variant ? `${product.id}:${variant.id}` : product.id
    setEditCart((prev) => {
      if (prev.find((l) => l.key === key)) {
        return prev.map((l) => (l.key === key ? { ...l, qty: l.qty + 1 } : l))
      }
      return [...prev, {
        key, product_id: product.id, variant_id: variant?.id || null,
        title: product.title, talla: variant?.talla || null,
        qty: 1, price_cents: product.price_cents, cost_cents: 0, discount_cents: 0,
      }]
    })
    setEditQuery('')
    setEditResults([])
  }

  // Misma regla de Registrar Venta: cada método va a la cuenta de su tipo y
  // el datáfono se liquida en la de NU. Antes el pago nuevo arrancaba "Sin
  // cuenta" y cambiar el método no cambiaba la cuenta (auditoría B9).
  const accountForMethod = (method: string) => {
    const lookup = method === 'card' ? 'nu' : method
    return accounts.find((a) => a.payment_method === lookup)?.id || ''
  }

  const addEditPayment = () => {
    setEditPayments((prev) => [...prev, { key: crypto.randomUUID(), method: 'cash', method_detail: '', account_id: accountForMethod('cash'), amount: '' }])
  }

  // Montado "Sin costo" de la factura que se edita (solo YBMOTOCOM).
  const sinCostoEdit = (l: CartLine) => MOUNTED_WITHOUT_COST_ENABLED && !!l.is_mounted && !!l.without_cost
  const setSinCostoEdit = (key: string, sin: boolean) =>
    setEditCart((prev) => prev.map((l) => (l.key === key ? { ...l, without_cost: sin } : l)))
  const sinCostoEditCheckbox = (line: CartLine) =>
    MOUNTED_WITHOUT_COST_ENABLED && line.is_mounted ? (
      <label className="ml-3 mt-1 inline-flex cursor-pointer items-center gap-1 text-xs text-muted-foreground touch:min-h-9" title="Solo la ganancia que quedó en la tienda, con costo $0">
        <input type="checkbox" checked={!!line.without_cost} onChange={(e) => setSinCostoEdit(line.key, e.target.checked)} className="h-3 w-3 accent-violet-600" />
        Solo ganancia
      </label>
    ) : null

  const editSubtotal = editCart.reduce((sum, l) => sum + l.qty * l.price_cents, 0)
  const editDiscount = editCart.reduce((sum, l) => sum + l.discount_cents, 0)
  const editTotal = editSubtotal - editDiscount
  const editPaymentsTotal = editPayments.reduce((sum, p) => sum + (parseFloat(p.amount) || 0) * 100, 0)
  const validEditPayments = editPayments.filter((p) => parseFloat(p.amount) > 0)

  const saveEdit = async (saleId: string) => {
    if (editCart.length === 0) {
      toast({ title: 'Error', description: 'La venta debe tener al menos un producto', variant: 'destructive' })
      return
    }
    if (editCart.some((l) => !l.product_id && !l.title.trim())) {
      toast({ title: 'Error', description: 'Los ítems fuera de catálogo necesitan un nombre', variant: 'destructive' })
      return
    }
    if (validEditPayments.length === 0) {
      toast({ title: 'Error', description: 'Ingresa al menos un método de pago', variant: 'destructive' })
      return
    }
    // Todo pago debe entrar a una cuenta (el servidor también lo exige, 00068).
    if (validEditPayments.some((p) => !p.account_id)) {
      toast({ title: 'Error', description: 'Cada pago debe tener una cuenta: elígela en la lista de cada pago', variant: 'destructive' })
      return
    }
    // Los pagos deben sumar EXACTO al total, igual que al registrar la venta.
    if (Math.round(editPaymentsTotal) !== editTotal) {
      const diff = Math.round(editPaymentsTotal) - editTotal
      toast({
        title: 'Error',
        description: diff < 0 ? `Faltan ${formatPrice(-diff)} para cubrir el total` : `Sobran ${formatPrice(diff)} — ajusta el monto pagado`,
        variant: 'destructive',
      })
      return
    }
    // Un vendedor necesita la autorización de un admin (el servidor la exige
    // igual, esto es solo el flujo en pantalla).
    if (userProfile?.role !== 'admin') {
      setAuthorizingEditId(saleId)
      return
    }
    try {
      setSaving(true)
      await submitEdit(saleId)
    } catch (error: any) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' })
    } finally {
      setSaving(false)
    }
  }

  const submitEdit = async (saleId: string, credentials?: { adminEmail: string; adminPassword: string }, force = false) => {
    const res = await fetch(`/api/pos/sales/${saleId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({
        ...credentials,
        customer_name: editCustomerName || null,
        customer_phone: editCustomerPhone || null,
        // Ítem fuera de catálogo (product_id null): manda manual_title/
        // manual_cost_cents, que es lo que resolveSale exige en ese caso
        // (antes esto no se mandaba nunca y guardar una factura con un
        // ítem manual fallaba con "Los ítems fuera de catálogo requieren
        // un nombre", sin importar qué se hubiera editado).
        items: editCart.map((l) =>
          l.product_id
            ? { product_id: l.product_id, variant_id: l.variant_id, qty: l.qty, price_cents: l.price_cents, discount_cents: l.discount_cents, is_mounted: !!l.is_mounted, without_cost: sinCostoEdit(l) }
            : { product_id: null, variant_id: null, manual_title: l.title.trim(), manual_cost_cents: l.cost_cents, qty: l.qty, price_cents: l.price_cents, discount_cents: l.discount_cents, is_mounted: !!l.is_mounted, without_cost: sinCostoEdit(l) }
        ),
        payments: validEditPayments.map((p) => ({
          method: p.method, method_detail: p.method_detail || null,
          account_id: p.account_id || null, amount_cents: Math.round(parseFloat(p.amount) * 100),
        })),
        force,
      }),
    })
    if (!res.ok) {
      const error = await res.json()
      if (!force && typeof error.error === 'string' && error.error.includes('Stock insuficiente')) {
        if (confirm(`${error.error}\n\n¿Continuar de todas formas?`)) {
          await submitEdit(saleId, credentials, true)
        } else {
          setAuthorizingEditId(null)
        }
        return
      }
      throw new Error(error.error || 'Error al editar la venta')
    }
    setAuthorizingEditId(null)
    toast({ title: 'Venta actualizada' })
    cancelEdit()
    await fetchSales()
  }

  // Admin confirma y cancela; un vendedor necesita la autorización de un admin
  // (el servidor la exige igual, esto es solo el flujo en pantalla).
  const handleCancelSale = async (id: string) => {
    if (userProfile?.role !== 'admin') {
      setCancellingSaleId(id)
      return
    }
    if (!confirm('¿Cancelar esta venta? Se restaura el stock y el saldo de las cuentas.')) return
    try {
      await cancelSale(id)
    } catch (error: any) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' })
    }
  }

  const cancelSale = async (id: string, credentials?: { adminEmail: string; adminPassword: string }) => {
    const res = await fetch(`/api/pos/sales/${id}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: credentials ? JSON.stringify(credentials) : undefined,
    })
    if (!res.ok) {
      const error = await res.json()
      throw new Error(error.error || 'Error al cancelar la venta')
    }
    setCancellingSaleId(null)
    toast({ title: 'Venta cancelada' })
    await fetchSales()
  }

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const handleBulkMethod = async () => {
    if (selectedIds.size < 2 || !session?.access_token) return
    if (userProfile?.role !== 'admin') {
      setAuthorizingBulk(true)
      return
    }
    try {
      setApplyingBulk(true)
      await applyBulkMethod()
    } catch (error: any) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' })
    } finally {
      setApplyingBulk(false)
    }
  }

  const applyBulkMethod = async (credentials?: { adminEmail: string; adminPassword: string }) => {
    const res = await fetch('/api/pos/sales/bulk-method', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ ...credentials, orderIds: Array.from(selectedIds), method: bulkMethod }),
    })
    if (!res.ok) {
      const error = await res.json()
      throw new Error(error.error || 'Error al cambiar el método de pago')
    }
    const { data } = await res.json()
    setAuthorizingBulk(false)
    toast({
      title: 'Método de pago actualizado',
      description: `${data.updated} venta(s) actualizada(s)${data.excluded ? ` · ${data.excluded} con pago combinado se excluyeron` : ''}`,
    })
    setSelectedIds(new Set())
    await fetchSales()
  }

  const handleExportExcel = async (range?: { from: string; to: string }) => {
    if (!session?.access_token) return
    if (range && (!range.from || !range.to || range.from > range.to)) {
      toast({ title: 'Error', description: 'Revisa el rango: la fecha "desde" debe ser anterior o igual a "hasta"', variant: 'destructive' })
      return
    }
    try {
      setExporting(true)
      const query = range ? `from=${range.from}&to=${range.to}` : `date=${date}`
      const res = await fetch(`/api/pos/sales/export?${query}`, { headers: authHeaders() })
      if (!res.ok) {
        const body = await res.json().catch(() => null)
        throw new Error(body?.error || 'Error al exportar')
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = range
        ? (range.from === range.to ? `ventas-${range.from}.xlsx` : `ventas-${range.from}_a_${range.to}.xlsx`)
        : `ventas-${date}.xlsx`
      a.click()
      URL.revokeObjectURL(url)
    } catch (error: any) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' })
    } finally {
      setExporting(false)
    }
  }

  // Captura la pantalla completa (no solo lo visible en el viewport) como
  // canvas — se usa tanto para PNG/JPG como para el PDF, que arma sus
  // páginas a partir del mismo canvas.
  const captureScreenAsCanvas = async () => {
    const node = captureRef.current
    if (!node) return null
    const { default: html2canvas } = await import('html2canvas')
    const bg = getComputedStyle(document.body).backgroundColor || '#ffffff'
    return html2canvas(node, { scale: 2, backgroundColor: bg, useCORS: true })
  }

  const handleExportImage = async (format: 'png' | 'jpg') => {
    if (editingId) {
      toast({ title: 'Error', description: 'Termina de editar la venta antes de exportar', variant: 'destructive' })
      return
    }
    try {
      setExporting(true)
      flushSync(() => setExportMode(true))
      const canvas = await captureScreenAsCanvas()
      flushSync(() => setExportMode(false))
      if (!canvas) return
      const mime = format === 'jpg' ? 'image/jpeg' : 'image/png'
      const a = document.createElement('a')
      a.href = canvas.toDataURL(mime, 0.92)
      a.download = `ventas-${date}.${format}`
      a.click()
    } catch (error: any) {
      setExportMode(false)
      toast({ title: 'Error', description: 'No se pudo generar la imagen', variant: 'destructive' })
    } finally {
      setExporting(false)
    }
  }

  const handleExportPdf = async () => {
    if (editingId) {
      toast({ title: 'Error', description: 'Termina de editar la venta antes de exportar', variant: 'destructive' })
      return
    }
    try {
      setExporting(true)
      flushSync(() => setExportMode(true))
      const canvas = await captureScreenAsCanvas()
      flushSync(() => setExportMode(false))
      if (!canvas) return
      const { default: JsPDF } = await import('jspdf')
      const pdf = new JsPDF('p', 'mm', 'a4')
      const pageWidthMm = pdf.internal.pageSize.getWidth()
      const pageHeightMm = pdf.internal.pageSize.getHeight()
      // Alto (en px del canvas) equivalente a una página completa de PDF,
      // para partir el canvas en tajadas y no depender de que jsPDF recorte
      // sola una imagen más alta que la página.
      const pageHeightPx = Math.floor((canvas.width * pageHeightMm) / pageWidthMm)
      let renderedPx = 0
      let firstPage = true
      while (renderedPx < canvas.height) {
        const sliceHeightPx = Math.min(pageHeightPx, canvas.height - renderedPx)
        const pageCanvas = document.createElement('canvas')
        pageCanvas.width = canvas.width
        pageCanvas.height = sliceHeightPx
        const ctx = pageCanvas.getContext('2d')
        ctx?.drawImage(canvas, 0, renderedPx, canvas.width, sliceHeightPx, 0, 0, canvas.width, sliceHeightPx)
        const sliceHeightMm = (sliceHeightPx * pageWidthMm) / canvas.width
        if (!firstPage) pdf.addPage()
        pdf.addImage(pageCanvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, pageWidthMm, sliceHeightMm)
        renderedPx += sliceHeightPx
        firstPage = false
      }
      pdf.save(`ventas-${date}.pdf`)
    } catch (error: any) {
      setExportMode(false)
      toast({ title: 'Error', description: 'No se pudo generar el PDF', variant: 'destructive' })
    } finally {
      setExporting(false)
    }
  }

  const handleExport = () => {
    if (exportFormat === 'excel') return handleExportExcel()
    if (exportFormat === 'excel-range') return handleExportExcel({ from: rangeFrom, to: rangeTo })
    if (exportFormat === 'pdf') return handleExportPdf()
    return handleExportImage(exportFormat)
  }

  const accountName = (id: string | null) => (id ? accounts.find((a) => a.id === id)?.name : undefined)

  const handleAddExpense = async () => {
    const amount = Math.round((parseFloat(expenseForm.amount) || 0) * 100)
    if (!expenseForm.description.trim() || !expenseForm.category.trim() || amount <= 0) {
      toast({ title: 'Error', description: 'Descripción, categoría y monto son obligatorios', variant: 'destructive' })
      return
    }
    if (!confirmSinCuenta(expenseForm.account_id)) return
    try {
      setSavingExpense(true)
      const res = await fetch('/api/operating-expenses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          date, description: expenseForm.description, amount_cents: amount,
          category: expenseForm.category, account_id: expenseForm.account_id || null,
          created_by: userProfile?.id,
          notes: expenseForm.notes.trim() || null, apply_gmf: expenseForm.apply_gmf,
          from_daily_sales: true,
        }),
      })
      if (!res.ok) {
        const error = await res.json()
        throw new Error(error.error || 'Error al registrar el gasto')
      }
      toast({ title: 'Gasto registrado' })
      setExpenseForm(EMPTY_EXPENSE_FORM)
      await fetchExpenses()
    } catch (error: any) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' })
    } finally {
      setSavingExpense(false)
    }
  }

  const startEditExpense = (e: Expense) => {
    setEditingExpenseId(e.id)
    setEditExpenseForm({
      description: e.description,
      amount: String(Math.round(e.amount_cents / 100)),
      category: e.category,
      account_id: e.account_id || '',
      notes: e.notes || '',
      // Se conserva lo que tenía: un gasto viejo (sin 4x1000) no lo cobra de golpe al editarlo.
      apply_gmf: Number(e.gmf_cents || 0) > 0,
    })
  }

  const handleUpdateExpense = async () => {
    if (!editingExpenseId) return
    const amount = Math.round((parseFloat(editExpenseForm.amount) || 0) * 100)
    if (!editExpenseForm.description.trim() || !editExpenseForm.category.trim() || amount <= 0) {
      toast({ title: 'Error', description: 'Descripción, categoría y monto son obligatorios', variant: 'destructive' })
      return
    }
    if (!confirmSinCuenta(editExpenseForm.account_id)) return
    try {
      setSavingEditExpense(true)
      const res = await fetch(`/api/operating-expenses/${editingExpenseId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          description: editExpenseForm.description.trim(), amount_cents: amount,
          category: editExpenseForm.category, account_id: editExpenseForm.account_id || null,
          notes: editExpenseForm.notes.trim() || null, apply_gmf: editExpenseForm.apply_gmf,
        }),
      })
      if (!res.ok) {
        const error = await res.json()
        throw new Error(error.error || 'Error al editar el gasto')
      }
      toast({ title: 'Gasto actualizado' })
      setEditingExpenseId(null)
      await fetchExpenses()
    } catch (error: any) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' })
      // Si el API revirtió el gasto pero falló al re-registrarlo, la lista
      // debe reflejarlo; recargar no hace daño en los demás casos.
      await fetchExpenses()
    } finally {
      setSavingEditExpense(false)
    }
  }

  const handleDeleteExpense = async (e: Expense) => {
    const gmf = Number(e.gmf_cents || 0)
    const refund = e.account_id ? (gmf > 0 ? ` El dinero (con su 4x1000 de ${formatPrice(gmf)}) se devuelve a su cuenta.` : ' El dinero se devuelve a su cuenta.') : ''
    if (!confirm(`¿Eliminar el gasto "${e.description}" por ${formatPrice(e.amount_cents + gmf)}?${refund}`)) return
    try {
      const res = await fetch(`/api/operating-expenses/${e.id}`, { method: 'DELETE', headers: authHeaders() })
      if (!res.ok) {
        const error = await res.json()
        throw new Error(error.error || 'Error al eliminar el gasto')
      }
      toast({ title: 'Gasto eliminado' })
      if (editingExpenseId === e.id) setEditingExpenseId(null)
      await fetchExpenses()
    } catch (error: any) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' })
    }
  }

  const handleAddNote = async () => {
    if (!noteText.trim()) return
    try {
      setSavingNote(true)
      const res = await fetch('/api/daily-notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ date, text: noteText.trim(), created_by: userProfile?.id }),
      })
      if (!res.ok) {
        const error = await res.json()
        throw new Error(error.error || 'Error al registrar la nota')
      }
      setNoteText('')
      await fetchDailyNotes()
    } catch (error: any) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' })
    } finally {
      setSavingNote(false)
    }
  }

  const handleDeleteNote = async (id: string) => {
    try {
      const res = await fetch(`/api/daily-notes/${id}`, { method: 'DELETE', headers: authHeaders() })
      if (!res.ok) {
        const error = await res.json()
        throw new Error(error.error || 'Error al eliminar la nota')
      }
      await fetchDailyNotes()
    } catch (error: any) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' })
    }
  }

  // Fecha en texto plano para que quede visible en la captura exportada —
  // el <input type="date"> se oculta durante la exportación (su valor lo
  // dibuja el navegador con su propio widget nativo, que html2canvas no
  // puede rasterizar).
  // Con el día de la semana y siempre en hora de Bogotá (lib/bogota-time.ts).
  const formattedDateLong = formatBogotaDateLong(date)

  // Flechas de día anterior / siguiente: corren la fecha del calendario sin
  // pasar por la hora del equipo (shiftDateStr), así no se saltan ni repiten
  // días de noche. Si el campo quedó a medio escribir, parten de la fecha que
  // se está mostrando. Varios clics seguidos solo consultan el día final
  // (la fecha se asienta medio segundo después, useDebouncedValue).
  const todayStr = bogotaDateStr(new Date())
  const baseDate = shiftDateStr(dateInput, 0) ? dateInput : date
  const prevDate = shiftDateStr(baseDate, -1)
  const nextDate = shiftDateStr(baseDate, 1)
  // Mañana todavía no tiene ventas: no se deja pasar de hoy.
  const canGoNext = !!nextDate && nextDate <= todayStr
  // Mientras se asienta la fecha, el título dice el día que se va a ver.
  const dateSettling = dateInput !== date

  return (
    <div className="space-y-6 sm:space-y-8" ref={captureRef}>
      {cancellingSaleId && (
        <AdminAuthorizationDialog
          title="Autorización de admin"
          description="Cancelar una venta requiere que un admin la autorice. Se restaura el stock y el saldo de las cuentas."
          confirmLabel="Cancelar venta"
          onAuthorize={(credentials) => cancelSale(cancellingSaleId, credentials)}
          onClose={() => setCancellingSaleId(null)}
        />
      )}
      {authorizingBulk && (
        <AdminAuthorizationDialog
          title="Autorización de admin"
          description="Cambiar el método de pago de varias ventas requiere que un admin lo autorice."
          confirmLabel="Cambiar método de pago"
          onAuthorize={(credentials) => applyBulkMethod(credentials)}
          onClose={() => setAuthorizingBulk(false)}
        />
      )}

      {/* < lg: título arriba y controles debajo (antes todo en una fila y el
          subtítulo quedaba en una columna angosta). lg+: igual que antes. */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between lg:gap-0">
        <div>
          <h1 className="text-2xl font-bold sm:text-3xl">Ventas del Día</h1>
          <p className="text-sm text-muted-foreground sm:text-base">
            Ver, editar y cancelar ventas de mostrador por fecha ·{' '}
            {dateSettling && shiftDateStr(dateInput, 0) ? (
              <span className="text-muted-foreground">cargando {formatBogotaDateLong(dateInput)}…</span>
            ) : (
              <span className="font-medium text-foreground">{formattedDateLong}</span>
            )}
          </p>
        </div>
        {!exportMode && (
          <div className={`flex flex-wrap items-center gap-2 ${exportFormat === 'excel-range' ? 'lg:justify-end' : 'lg:flex-nowrap'}`}>
            <Calendar className="h-4 w-4 text-muted-foreground" />
            <Button
              variant="outline"
              size="icon"
              className="shrink-0 rounded-lg touch:h-11 touch:w-11"
              onClick={() => prevDate && setDateInput(prevDate)}
              disabled={!prevDate}
              aria-label={prevDate ? `Día anterior: ${formatBogotaDateLong(prevDate)}` : 'Día anterior'}
              title={prevDate ? `Día anterior: ${formatBogotaDateLong(prevDate)}` : 'Día anterior'}
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Input type="date" value={dateInput} max={todayStr} onChange={(e) => setDateInput(e.target.value)} aria-label="Fecha" className="w-auto rounded-lg touch:h-11 max-lg:min-w-[9rem] max-lg:flex-1" />
            <Button
              variant="outline"
              size="icon"
              className="shrink-0 rounded-lg touch:h-11 touch:w-11"
              onClick={() => canGoNext && nextDate && setDateInput(nextDate)}
              disabled={!canGoNext}
              aria-label={canGoNext && nextDate ? `Día siguiente: ${formatBogotaDateLong(nextDate)}` : 'Día siguiente (ya estás en hoy)'}
              title={canGoNext && nextDate ? `Día siguiente: ${formatBogotaDateLong(nextDate)}` : 'Ya estás en hoy'}
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
            <select
              value={exportFormat}
              onChange={(e) => {
                const value = e.target.value as typeof exportFormat
                if (value === 'excel-range' && !rangeFrom) {
                  setRangeFrom(`${date.slice(0, 8)}01`)
                  setRangeTo(date)
                }
                setExportFormat(value)
              }}
              className="rounded-lg border bg-background px-2 py-2 text-sm touch:h-11"
              title="Formato de exportación"
              aria-label="Formato de exportación"
            >
              <option value="excel">Excel</option>
              <option value="excel-range">Excel (rango de fechas)</option>
              <option value="pdf">PDF</option>
              <option value="png">Imagen PNG</option>
              <option value="jpg">Imagen JPG</option>
            </select>
            {exportFormat === 'excel-range' && (
              <div className="flex items-center gap-1.5 max-lg:w-full">
                <Input type="date" value={rangeFrom} max={rangeTo || todayStr} onChange={(e) => setRangeFrom(e.target.value)} aria-label="Exportar desde" title="Desde" className="w-auto rounded-lg touch:h-11 max-lg:flex-1" />
                <span className="text-sm text-muted-foreground">a</span>
                <Input type="date" value={rangeTo} min={rangeFrom} max={todayStr} onChange={(e) => setRangeTo(e.target.value)} aria-label="Exportar hasta" title="Hasta" className="w-auto rounded-lg touch:h-11 max-lg:flex-1" />
              </div>
            )}
            <Button variant="outline" className="rounded-lg touch:h-11" onClick={handleExport} disabled={exporting}>
              {exporting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}
              Exportar
            </Button>
          </div>
        )}
      </div>

      {!exportMode && selectedIds.size >= 2 && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-4">
          <span className="text-sm font-medium">{selectedIds.size} ventas seleccionadas</span>
          <select
            value={bulkMethod}
            onChange={(e) => setBulkMethod(e.target.value as PaymentSplit['method'])}
            aria-label="Nuevo método de pago"
            className="rounded-lg border bg-background px-2 py-1 text-sm touch:h-11"
          >
            {Object.entries(methodLabels).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
          <Button size="sm" className="rounded-lg touch:h-11" onClick={handleBulkMethod} disabled={applyingBulk}>
            {applyingBulk ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Cambiar método de pago
          </Button>
          <Button variant="ghost" size="sm" className="rounded-lg touch:h-11" onClick={() => setSelectedIds(new Set())}>
            Cancelar selección
          </Button>
        </div>
      )}

      {/* Celular: 2 columnas compactas en vez de 4 tarjetas grandes apiladas. */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <div className="rounded-xl border bg-card p-3 sm:p-4">
          <p className="text-sm text-muted-foreground">Total del día ({activeSales.length} ventas)</p>
          <p className="text-lg font-bold sm:text-2xl">{formatPrice(totalDia)}</p>
        </div>
        <div className="rounded-xl border bg-card p-3 sm:p-4">
          <p className="text-sm text-muted-foreground">Gastos operativos del día</p>
          <p className="text-lg font-bold text-red-500 sm:text-2xl">{formatPrice(totalGastos)}</p>
        </div>
        {canViewProfit && (
          <>
            <div className="rounded-xl border bg-card p-3 sm:p-4">
              <p className="text-sm text-muted-foreground">Ganancia neta ({netProfitPct.toFixed(1)}%)</p>
              <p className={`text-lg font-bold sm:text-2xl ${netProfit >= 0 ? 'text-green-500' : 'text-red-500'}`}>{formatPrice(netProfit)}</p>
              <p className="text-xs text-muted-foreground">Costo {formatPrice(totalCost)} · Comisión {formatPrice(totalCommission)}</p>
            </div>
            <div className="rounded-xl border bg-card p-3 sm:p-4">
              <p className="text-sm text-muted-foreground">Utilidad real del día</p>
              <p className={`text-lg font-bold sm:text-2xl ${utilidadReal >= 0 ? 'text-green-500' : 'text-red-500'}`}>{formatPrice(utilidadReal)}</p>
              <p className="text-xs text-muted-foreground">Ganancia neta − gastos del día que restan ({formatPrice(gastosQueRestan)}) − gasto fijo diario ({formatPrice(dailyFixedExpense)})</p>
            </div>
          </>
        )}
      </div>

      {/* Tira compacta de chips en vez de una tarjeta de dos columnas — con
          2-3 métodos de pago la tarjeta anterior desperdiciaba la mitad del
          ancho de la fila; esta franja delgada queda pegada a las tarjetas
          de resumen, igual de "arriba" que pidió el usuario. */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-3">
        <span className="text-sm font-medium text-muted-foreground">Por método de pago:</span>
        {cajaDia.rows.length === 0 ? (
          <span className="text-sm text-muted-foreground">Sin pagos registrados este día.</span>
        ) : (
          // Si salió un gasto de esa cuenta, debajo va en rojo el gasto y lo que
          // debería quedar (ingresos − gastos, con su 4x1000). Sin gastos, igual que antes.
          cajaDia.rows.map((r) => (
            <div key={r.key} className="flex flex-col rounded-lg border px-3 py-1 text-sm">
              <span>
                {cajaLabel(r.key)}: <span className="font-medium tabular-nums">{formatPrice(r.ingresosCents)}</span>
              </span>
              {r.gastosCents > 0 && (
                <span className="mt-1 rounded-md bg-red-500/10 px-2 py-0.5 text-xs text-red-700 dark:text-red-400">
                  <span className="block">Gastos −{formatPrice(r.gastosCents)}</span>
                  {/* Sin ventas por ese método el gasto salió del saldo que ya
                      tenía la cuenta: no hay un "deberías tener" del día. */}
                  {r.ingresosCents > 0 && (
                    <span className="block font-semibold">
                      {r.quedaCents >= 0
                        ? <>{r.key === 'cash' ? 'Deberías tener en caja' : 'Deberías tener'}: <span className="tabular-nums">{formatPrice(r.quedaCents)}</span></>
                        : <>Salió más de lo que entró: <span className="tabular-nums">−{formatPrice(-r.quedaCents)}</span></>}
                    </span>
                  )}
                </span>
              )}
            </div>
          ))
        )}
        {cajaDia.gastosSinCuentaCents > 0 && (
          <span className="text-xs text-muted-foreground">
            Gastos sin cuenta: {formatPrice(cajaDia.gastosSinCuentaCents)} (no se descuentan de ninguna cuenta)
          </span>
        )}
      </div>

      {/* Ventas a la izquierda (2/3) y préstamos pendientes a la derecha
          (1/3) en paralelo — igual que Vista del Día del software local —
          para que ambos quepan en una sola captura de pantalla en vez de
          apilados uno debajo del otro. */}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          {loading ? (
            <div className="flex items-center justify-center p-12">
              <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
          ) : sales.length === 0 ? (
            <div className="rounded-xl border bg-card p-8 text-center text-muted-foreground">
              <Receipt className="mx-auto mb-2 h-8 w-8" />
              No hay ventas de mostrador en esta fecha
            </div>
          ) : (
            <div className="rounded-xl border bg-card">
              {/* Celular (< md): cada línea de venta como tarjeta — mismos
                  datos y mismas acciones que la tabla, sin scroll horizontal
                  (la tabla necesita ~700px). Al exportar desde el celular sale
                  esta versión completa en vez de la tabla recortada. */}
              <ul className="divide-y md:hidden">
                {saleLines.map(({ item, sale }) => {
                  const gananciaNeta = item.total_cents - item.qty * (item.cost_cents || 0)
                  return (
                    <li key={item.id} className="flex gap-3 p-3">
                      {!exportMode && (
                        <input
                          type="checkbox"
                          checked={selectedIds.has(sale.id)}
                          onChange={() => toggleSelect(sale.id)}
                          aria-label={`Seleccionar venta ${sale.order_number}`}
                          className="mt-0.5 h-5 w-5 shrink-0 rounded"
                        />
                      )}
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-start justify-between gap-2">
                          <p className="min-w-0 font-medium">
                            {item.product_title}
                            {item.product_talla && <Badge variant="outline" className="ml-1">{item.product_talla}</Badge>}
                            {item.is_mounted && <Badge variant="outline" className="ml-1 border-violet-500/40 bg-violet-500/10 text-violet-700 dark:text-violet-300">Montado</Badge>}
                            {item.qty > 1 && <span className="ml-1 text-xs text-muted-foreground">×{item.qty}</span>}
                          </p>
                          <p className="shrink-0 font-semibold">{formatPrice(item.total_cents)}</p>
                        </div>
                        <p className="text-sm">{methodSummary(sale)}</p>
                        <p className="text-xs text-muted-foreground">
                          {sale.order_number} · {formatBogotaTime(sale.created_at)}
                        </p>
                        {canViewProfit && (
                          <p className="text-xs text-muted-foreground">
                            Costo {formatPrice(item.qty * (item.cost_cents || 0))} · G. Neta{' '}
                            <span className={gananciaNeta >= 0 ? 'text-green-600' : 'text-red-600'}>{formatPrice(gananciaNeta)}</span>
                          </p>
                        )}
                        {!exportMode && (
                          <div className="-ml-2 flex items-center gap-1 pt-1">
                            <Button variant="ghost" size="icon" className="h-9 w-9" title="Editar factura completa" onClick={() => startEdit(sale)}>
                              <Pencil className="h-4 w-4" />
                            </Button>
                            <a
                              href={`/api/orders/${sale.id}/invoice`} target="_blank" rel="noopener noreferrer"
                              title="Ver recibo (térmico 80mm)" aria-label="Ver recibo (térmico 80mm)"
                              className="flex h-9 w-9 items-center justify-center rounded-lg text-cyan-500 hover:bg-muted touch:h-11 touch:w-11"
                            >
                              <Receipt className="h-4 w-4" />
                            </a>
                            <a
                              href={`/api/orders/${sale.id}/invoice?formato=clasico`} target="_blank" rel="noopener noreferrer"
                              title="Ver recibo clásico (tamaño carta)" aria-label="Ver recibo clásico (tamaño carta)"
                              className="flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted touch:h-11 touch:w-11"
                            >
                              <Receipt className="h-3.5 w-3.5" />
                            </a>
                            <Button variant="ghost" size="icon" className="ml-auto h-9 w-9 text-red-500" title="Cancelar venta" onClick={() => handleCancelSale(sale.id)}>
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        )}
                      </div>
                    </li>
                  )
                })}
              </ul>
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b">
                      {/* Checkbox y Acciones se ocultan durante la exportación: no
                          aportan nada en una imagen/PDF que se comparte, y esa
                          columna ya se ve cortada por el scroll horizontal de la
                          tabla (overflow-x-auto) al capturar el ancho fijo del
                          contenedor — ocultarla evita el recorte/superposición
                          visual en el archivo exportado. */}
                      <th className={exportMode ? 'hidden' : 'w-8 px-3 py-2'}></th>
                      <th className="px-3 py-2 text-left text-muted-foreground">Producto</th>
                      {canViewProfit && <th className="px-3 py-2 text-right text-muted-foreground">Costo</th>}
                      <th className="px-3 py-2 text-right text-muted-foreground">Precio Venta</th>
                      <th className="px-3 py-2 text-left text-muted-foreground">Método de Pago</th>
                      {canViewProfit && <th className="px-3 py-2 text-right text-muted-foreground">G. Neta</th>}
                      <th className="px-3 py-2 text-left text-muted-foreground">Factura</th>
                      <th className={exportMode ? 'hidden' : 'px-3 py-2 text-center text-muted-foreground'}>Acciones</th>
                    </tr>
                  </thead>
                  <tbody>
                    {saleLines.map(({ item, sale }) => {
                      const gananciaNeta = item.total_cents - item.qty * (item.cost_cents || 0)
                      return (
                        <tr key={item.id} className="border-b last:border-0">
                          <td className={exportMode ? 'hidden' : 'px-3 py-2'}>
                            <input
                              type="checkbox"
                              checked={selectedIds.has(sale.id)}
                              onChange={() => toggleSelect(sale.id)}
                              className="h-4 w-4 rounded"
                            />
                          </td>
                          <td className="px-3 py-2">
                            {item.product_title}
                            {item.product_talla && <Badge variant="outline" className="ml-1">{item.product_talla}</Badge>}
                            {item.is_mounted && <Badge variant="outline" className="ml-1 border-violet-500/40 bg-violet-500/10 text-violet-700 dark:text-violet-300">Montado</Badge>}
                            {item.qty > 1 && <span className="ml-1 text-xs text-muted-foreground">×{item.qty}</span>}
                          </td>
                          {canViewProfit && (
                            <td className="px-3 py-2 text-right text-muted-foreground">{formatPrice(item.qty * (item.cost_cents || 0))}</td>
                          )}
                          <td className="px-3 py-2 text-right font-medium">{formatPrice(item.total_cents)}</td>
                          <td className="px-3 py-2">{methodSummary(sale)}</td>
                          {canViewProfit && (
                            <td className={`px-3 py-2 text-right ${gananciaNeta >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                              {formatPrice(gananciaNeta)}
                            </td>
                          )}
                          <td className="px-3 py-2">
                            <p className="text-xs text-muted-foreground">{sale.order_number}</p>
                            <p className="text-xs text-muted-foreground">
                              {formatBogotaTime(sale.created_at)}
                            </p>
                          </td>
                          <td className={exportMode ? 'hidden' : 'px-3 py-2'}>
                            <div className="flex items-center justify-center gap-1">
                              <Button
                                variant="ghost" size="icon" className="h-7 w-7"
                                title="Editar factura completa"
                                onClick={() => startEdit(sale)}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </Button>
                              <a
                                href={`/api/orders/${sale.id}/invoice`} target="_blank" rel="noopener noreferrer"
                                title="Ver recibo (térmico 80mm)"
                                className="flex h-7 w-7 items-center justify-center rounded-lg text-cyan-500 hover:bg-muted"
                              >
                                <Receipt className="h-3.5 w-3.5" />
                              </a>
                              <a
                                href={`/api/orders/${sale.id}/invoice?formato=clasico`} target="_blank" rel="noopener noreferrer"
                                title="Ver recibo clásico (tamaño carta)"
                                className="flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"
                              >
                                <Receipt className="h-3 w-3" />
                              </a>
                              <Button
                                variant="ghost" size="icon" className="h-7 w-7 text-red-500"
                                title="Cancelar venta"
                                onClick={() => handleCancelSale(sale.id)}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              {cancelledSales.length > 0 && (
                <div className="space-y-1 border-t p-3">
                  <p className="text-xs font-medium text-muted-foreground">Ventas canceladas</p>
                  {cancelledSales.map((s) => (
                    <div key={s.id} className="flex items-center justify-between text-xs text-muted-foreground">
                      <span>{s.order_number} — {s.customer_name || 'Cliente de mostrador'}</span>
                      <Badge variant="outline" className="bg-red-500/10 text-red-500 border-red-500/20">Cancelada</Badge>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="space-y-6">
          <PendingLoansCard
            title="Nos deben"
            description="Mercancía que prestamos a otros locales y aún no la devuelven ni la pagan, sin importar la fecha."
            warehouseLabel="Almacén"
            emptyLabel="No hay préstamos pendientes."
            href="/admin/prestamos"
            loans={loansOwedToUs}
          />

          <PendingLoansCard
            title="Debemos"
            description="Mercancía que otros locales nos prestaron y aún no hemos devuelto ni pagado, sin importar la fecha."
            warehouseLabel="Local que nos prestó"
            emptyLabel="No hay deudas pendientes."
            href="/admin/prestamos?tab=debemos"
            loans={loansWeOwe}
          />

          <div className="rounded-xl border bg-card p-4 sm:p-6">
            <h2 className="mb-3 text-lg font-semibold">Cambios de producto ({exchanges.length})</h2>
            <p className="mb-3 text-xs text-muted-foreground">
              Cambios físicos registrados este día en Inventario → Cambios (el cliente devuelve un artículo y se lleva otro).
            </p>
            {exchanges.length === 0 ? (
              <p className="text-sm text-muted-foreground">No hubo cambios de producto en esta fecha.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="py-2 pr-2">Hora</th>
                      <th className="py-2 pr-2">Entregado</th>
                      <th className="py-2">Devuelto</th>
                    </tr>
                  </thead>
                  <tbody>
                    {exchanges.map((ex) => (
                      <tr key={ex.id} className="border-b last:border-0">
                        <td className="py-2 pr-2 text-muted-foreground">{formatBogotaTime(ex.created_at)}</td>
                        <td className="py-2 pr-2">
                          {ex.delivered ? (
                            <>
                              {ex.delivered.title}
                              {ex.delivered.talla && <Badge variant="outline" className="ml-1">{ex.delivered.talla}</Badge>}
                              {ex.delivered.qty > 1 && <span className="ml-1 text-xs text-muted-foreground">×{ex.delivered.qty}</span>}
                            </>
                          ) : '—'}
                        </td>
                        <td className="py-2">
                          {ex.returned ? (
                            <>
                              {ex.returned.title}
                              {ex.returned.talla && <Badge variant="outline" className="ml-1">{ex.returned.talla}</Badge>}
                              {ex.returned.qty > 1 && <span className="ml-1 text-xs text-muted-foreground">×{ex.returned.qty}</span>}
                            </>
                          ) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Editar factura completa: abre TODOS los productos de esa venta (no
          solo el que se clickeó) para poder cambiar cantidades/método/
          cliente de la factura como tal — pedido explícito del usuario. */}
      {editingSale && (
        // < sm: hoja inferior con scroll propio; sm+: el diálogo de siempre. Fase 5.
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4">
          <div role="dialog" aria-modal="true" aria-labelledby="editar-factura-titulo" className="max-h-[92dvh] w-full max-w-2xl overflow-y-auto overscroll-contain rounded-t-2xl border bg-card p-4 pb-6 animate-in slide-in-from-bottom duration-300 motion-reduce:animate-none sm:max-h-[90vh] sm:rounded-xl sm:p-6 sm:animate-none">
            <div className="mb-4 flex items-center justify-between gap-2">
              <h2 id="editar-factura-titulo" className="text-lg font-semibold">Editar factura {editingSale.order_number}</h2>
              <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0" aria-label="Cerrar edición" onClick={cancelEdit}>
                <X className="h-4 w-4" />
              </Button>
            </div>

            <div className="space-y-4">
              <div className="grid gap-2 sm:grid-cols-2">
                <Input placeholder="Nombre del cliente" value={editCustomerName} onChange={(e) => setEditCustomerName(e.target.value)} className="rounded-lg touch:h-11" />
                <Input placeholder="Teléfono" value={editCustomerPhone} onChange={(e) => setEditCustomerPhone(e.target.value)} className="rounded-lg touch:h-11" />
              </div>

              <div className="relative">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input placeholder="Agregar producto…" value={editQuery} onChange={(e) => setEditQuery(e.target.value)} className="rounded-lg pl-10 touch:h-11" />
                {editResults.length > 0 && (
                  <div className="absolute z-10 mt-1 max-h-56 w-full space-y-1 overflow-y-auto rounded-lg border bg-card p-2 shadow-lg">
                    {editResults.map((p) =>
                      p.variants.length === 0 ? (
                        <button key={p.id} className="block w-full rounded-lg p-2 text-left text-sm hover:bg-muted touch:py-3" onClick={() => addToEditCart(p, null)}>
                          {p.title}
                        </button>
                      ) : (
                        p.variants.map((v) => (
                          <button key={v.id} className="block w-full rounded-lg p-2 text-left text-sm hover:bg-muted touch:py-3" onClick={() => addToEditCart(p, v)}>
                            {p.title} {v.talla ? `(${v.talla})` : ''}
                          </button>
                        ))
                      )
                    )}
                  </div>
                )}
              </div>

              {/* < sm: cada producto de la factura como tarjeta (la tabla necesita
                  ~500px con inputs); mismos campos y mismos setEditCart. */}
              <ul className="divide-y rounded-lg border sm:hidden">
                {editCart.map((line) => (
                  <li key={line.key} className="space-y-2 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 text-sm font-medium">
                        {line.product_id ? (
                          <>{line.title} {line.talla ? `(${line.talla})` : ''}</>
                        ) : (
                          <Input
                            placeholder="Nombre del producto"
                            value={line.title}
                            onChange={(e) => setEditCart((prev) => prev.map((l) => l.key === line.key ? { ...l, title: e.target.value } : l))}
                            className="h-11 rounded-lg"
                            title="Fuera de catálogo — nombre editable"
                            aria-label="Nombre del producto fuera de catálogo"
                          />
                        )}
                        <div>
                          <label className="mt-1 inline-flex cursor-pointer items-center gap-1 text-xs touch:min-h-9" title="Producto montado: no da comisión">
                            <input type="checkbox" checked={!!line.is_mounted} onChange={(e) => setEditCart((prev) => prev.map((l) => l.key === line.key ? { ...l, is_mounted: e.target.checked, without_cost: false } : l))} className="h-3 w-3 accent-violet-600" />
                            Montado
                          </label>
                          {sinCostoEditCheckbox(line)}
                        </div>
                      </div>
                      <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0" aria-label={`Quitar ${line.title || 'producto'} de la factura`} onClick={() => setEditCart((prev) => prev.filter((l) => l.key !== line.key))}>
                        <Trash2 className="h-4 w-4 text-red-500" />
                      </Button>
                    </div>
                    <div className={`grid gap-2 ${canViewProfit ? 'grid-cols-[4.5rem_1fr_1fr]' : 'grid-cols-[4.5rem_1fr]'}`}>
                      <label className="space-y-1 text-xs text-muted-foreground">
                        <span>Cant.</span>
                        <Input
                          type="number" min="1" value={line.qty} inputMode="numeric"
                          onChange={(e) => setEditCart((prev) => prev.map((l) => l.key === line.key ? { ...l, qty: parseInt(e.target.value) || 1 } : l))}
                          className="h-11 rounded-lg text-center"
                        />
                      </label>
                      <label className="space-y-1 text-xs text-muted-foreground">
                        <span>Precio</span>
                        <MoneyInput
                          value={String(line.price_cents / 100)}
                          onChange={(v) => setEditCart((prev) => prev.map((l) => l.key === line.key ? { ...l, price_cents: (parseInt(v) || 0) * 100 } : l))}
                          className="h-11 rounded-lg text-right"
                        />
                      </label>
                      {canViewProfit && (
                        <div className="space-y-1 text-xs text-muted-foreground">
                          <span>Costo</span>
                          {line.product_id || sinCostoEdit(line) ? (
                            <p className="flex h-11 items-center justify-end">{formatPrice(sinCostoEdit(line) ? 0 : line.cost_cents)}</p>
                          ) : (
                            <MoneyInput
                              value={String(line.cost_cents / 100)}
                              onChange={(v) => setEditCart((prev) => prev.map((l) => l.key === line.key ? { ...l, cost_cents: (parseInt(v) || 0) * 100 } : l))}
                              className="h-11 rounded-lg text-right"
                              aria-label="Costo"
                            />
                          )}
                        </div>
                      )}
                    </div>
                  </li>
                ))}
              </ul>

              <div className="hidden overflow-x-auto rounded-lg border sm:block">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b">
                      <th className="px-3 py-2 text-left text-muted-foreground">Producto</th>
                      <th className="px-3 py-2 text-center text-muted-foreground">Cant.</th>
                      <th className="px-3 py-2 text-right text-muted-foreground">Precio</th>
                      {canViewProfit && <th className="px-3 py-2 text-right text-muted-foreground">Costo</th>}
                      <th className="px-3 py-2"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {editCart.map((line) => (
                      <tr key={line.key} className="border-b last:border-0">
                        <td className="px-3 py-2">
                          {line.product_id ? (
                            <>{line.title} {line.talla ? `(${line.talla})` : ''}</>
                          ) : (
                            <Input
                              placeholder="Nombre del producto"
                              value={line.title}
                              onChange={(e) => setEditCart((prev) => prev.map((l) => l.key === line.key ? { ...l, title: e.target.value } : l))}
                              className="h-7 min-w-[10rem] rounded-lg text-xs"
                              title="Fuera de catálogo — nombre editable"
                            />
                          )}
                          <div>
                            <label className="mt-1 inline-flex cursor-pointer items-center gap-1 text-xs text-muted-foreground" title="Producto montado: no da comisión">
                            <input type="checkbox" checked={!!line.is_mounted} onChange={(e) => setEditCart((prev) => prev.map((l) => l.key === line.key ? { ...l, is_mounted: e.target.checked, without_cost: false } : l))} className="h-3 w-3 accent-violet-600" />
                            Montado
                          </label>
                          {sinCostoEditCheckbox(line)}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-center">
                          <Input
                            type="number" min="1" value={line.qty}
                            onChange={(e) => setEditCart((prev) => prev.map((l) => l.key === line.key ? { ...l, qty: parseInt(e.target.value) || 1 } : l))}
                            className="h-7 w-16 rounded-lg text-center"
                          />
                        </td>
                        <td className="px-3 py-2 text-right">
                          <MoneyInput
                            value={String(line.price_cents / 100)}
                            onChange={(v) => setEditCart((prev) => prev.map((l) => l.key === line.key ? { ...l, price_cents: (parseInt(v) || 0) * 100 } : l))}
                            className="h-7 w-24 rounded-lg text-right"
                          />
                        </td>
                        {canViewProfit && (
                          <td className="px-3 py-2 text-right">
                            {line.product_id || sinCostoEdit(line) ? (
                              <span className="text-xs text-muted-foreground">{formatPrice(sinCostoEdit(line) ? 0 : line.cost_cents)}</span>
                            ) : (
                              <MoneyInput
                                value={String(line.cost_cents / 100)}
                                onChange={(v) => setEditCart((prev) => prev.map((l) => l.key === line.key ? { ...l, cost_cents: (parseInt(v) || 0) * 100 } : l))}
                                className="h-7 w-24 rounded-lg text-right"
                              />
                            )}
                          </td>
                        )}
                        <td className="px-3 py-2">
                          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setEditCart((prev) => prev.filter((l) => l.key !== line.key))}>
                            <Trash2 className="h-3.5 w-3.5 text-red-500" />
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="space-y-2">
                <p className="text-sm font-medium">Pagos</p>
                {editPayments.map((p) => (
                  <div key={p.key} className="flex flex-wrap items-center gap-2 rounded-lg border p-2">
                    <select
                      value={p.method}
                      onChange={(e) => {
                        const method = e.target.value as PaymentSplit['method']
                        // Cambiar el método cambia la cuenta (si existe una de ese tipo).
                        setEditPayments((prev) => prev.map((x) => x.key === p.key ? { ...x, method, account_id: accountForMethod(method) || x.account_id } : x))
                      }}
                      aria-label="Método de pago" className="rounded-lg border bg-background px-2 py-1 text-xs touch:h-11 max-sm:flex-1"
                    >
                      {Object.entries(methodLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                    <select
                      value={p.account_id}
                      onChange={(e) => setEditPayments((prev) => prev.map((x) => x.key === p.key ? { ...x, account_id: e.target.value } : x))}
                      aria-label="Cuenta" className="rounded-lg border bg-background px-2 py-1 text-xs touch:h-11 max-sm:flex-1"
                    >
                      {/* Sin opción "Sin cuenta": toda venta entra a una cuenta (00068). */}
                      {!p.account_id && <option value="" disabled>Elige la cuenta</option>}
                      {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                    </select>
                    <MoneyInput
                      placeholder="Monto" value={p.amount}
                      onChange={(v) => setEditPayments((prev) => prev.map((x) => x.key === p.key ? { ...x, amount: v } : x))}
                      className="h-8 w-28 rounded-lg text-xs touch:h-11 max-sm:flex-1"
                    />
                    {editPayments.length > 1 && (
                      <Button variant="ghost" size="icon" className="h-7 w-7" aria-label="Quitar este pago" onClick={() => setEditPayments((prev) => prev.filter((x) => x.key !== p.key))}>
                        <X className="h-3 w-3 text-red-500" />
                      </Button>
                    )}
                  </div>
                ))}
                <Button variant="outline" size="sm" className="rounded-lg touch:h-11" onClick={addEditPayment}>
                  <Plus className="mr-1 h-3 w-3" /> Agregar método de pago
                </Button>
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>Total / Pagado</span>
                  <span>{formatPrice(editTotal)} / {formatPrice(Math.round(editPaymentsTotal))}</span>
                </div>
                {Math.round(editPaymentsTotal) !== editTotal && (
                  <div className={`flex justify-between text-xs font-medium ${Math.round(editPaymentsTotal) < editTotal ? 'text-red-500' : 'text-amber-500'}`}>
                    <span>{Math.round(editPaymentsTotal) < editTotal ? 'Falta' : 'Sobra'}</span>
                    <span>{formatPrice(Math.abs(Math.round(editPaymentsTotal) - editTotal))}</span>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                <Button className="rounded-lg touch:h-11 max-sm:flex-1" onClick={() => saveEdit(editingSale.id)} disabled={saving}>
                  {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-2 h-4 w-4" />}
                  Guardar cambios
                </Button>
                <Button variant="outline" className="rounded-lg touch:h-11 max-sm:flex-1" onClick={cancelEdit}>Cancelar edición</Button>
                <a
                  href={`/api/orders/${editingSale.id}/invoice`} target="_blank" rel="noopener noreferrer"
                  className="ml-auto text-sm text-cyan-500 hover:underline touch:inline-flex touch:min-h-11 touch:items-center"
                >
                  Ver recibo
                </a>
                <a
                  href={`/api/orders/${editingSale.id}/invoice?formato=clasico`} target="_blank" rel="noopener noreferrer"
                  className="text-xs text-muted-foreground hover:underline"
                  title="Recibo clásico tamaño carta"
                >
                  (clásico)
                </a>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Va después del formulario de edición para quedar por encima de él. */}
      {authorizingEditId && (
        <AdminAuthorizationDialog
          title="Autorización de admin"
          description="Editar una venta requiere que un admin lo autorice. Se ajustan el stock y el saldo de las cuentas."
          confirmLabel="Guardar cambios"
          onAuthorize={(credentials) => submitEdit(authorizingEditId, credentials)}
          onClose={() => setAuthorizingEditId(null)}
        />
      )}

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
        <div className="rounded-xl border bg-card p-4 sm:p-6">
          <h2 className={canManageExpenses && !exportMode ? 'text-lg font-semibold' : 'mb-4 text-lg font-semibold'}>Gastos operativos del día</h2>
          {canManageExpenses && !exportMode && (
            <p className="mb-4 text-xs text-muted-foreground">
              Aquí solo salen los gastos registrados en esta sección. Los que anotas en Finanzas → Gastos no se ven aquí (los vendedores tampoco los ven), pero sí cuentan en Finanzas.
            </p>
          )}
          {/* Formulario oculto durante la exportación: html2canvas no rasteriza
              bien el texto de <input>/<select> nativos (el placeholder queda
              cortado/desplazado en la imagen resultante) y de todas formas es
              un control para AGREGAR datos, no un dato en sí, así que no hace
              falta que aparezca en el PDF/imagen que se comparte. */}
          <div className={exportMode ? 'hidden' : 'mb-4 flex flex-wrap gap-2'}>
            <Input placeholder="Descripción" value={expenseForm.description} onChange={(e) => setExpenseForm({ ...expenseForm, description: e.target.value })} className="rounded-lg" />
            <select value={expenseForm.category} onChange={(e) => setExpenseForm({ ...expenseForm, category: e.target.value })} aria-label="Categoría del gasto" className="rounded-lg border bg-background px-3 py-2 text-sm touch:h-11 max-sm:w-full">
              <option value="">Categoría…</option>
              {EXPENSE_CATEGORIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            <MoneyInput placeholder="Monto" value={expenseForm.amount} onChange={(v) => setExpenseForm({ ...expenseForm, amount: v })} className="rounded-lg" />
            <select value={expenseForm.account_id} onChange={(e) => setExpenseForm({ ...expenseForm, account_id: e.target.value })} aria-label="Cuenta del gasto" className="rounded-lg border bg-background px-3 py-2 text-sm touch:h-11 max-sm:w-full">
              <option value="">Sin cuenta</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
            <Button className="rounded-lg touch:h-11 max-sm:w-full" onClick={handleAddExpense} disabled={savingExpense}>
              {savingExpense ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}
              Registrar
            </Button>
            {expenseCategoryNote(expenseForm.category, canViewProfit ? fixedConfig : undefined) && (
              <p className="w-full text-xs text-muted-foreground">{expenseCategoryNote(expenseForm.category, canViewProfit ? fixedConfig : undefined)}</p>
            )}
            <ExpenseGmfSummary
              amountCents={Math.round((parseFloat(expenseForm.amount) || 0) * 100)}
              paymentMethod={accounts.find((a) => a.id === expenseForm.account_id)?.payment_method}
              hasAccount={!!expenseForm.account_id}
              applyGmf={expenseForm.apply_gmf}
              onApplyGmfChange={(v) => setExpenseForm({ ...expenseForm, apply_gmf: v })}
            />
            <Textarea
              placeholder="Observaciones (opcional)…"
              aria-label="Observaciones del gasto"
              value={expenseForm.notes}
              onChange={(e) => setExpenseForm({ ...expenseForm, notes: e.target.value })}
              rows={2}
              maxLength={2000}
              className="min-h-0 w-full rounded-lg"
            />
          </div>
          {expenses.length === 0 ? (
            <p className="text-sm text-muted-foreground">No hay gastos registrados en esta fecha.</p>
          ) : (
            <div className="space-y-1">
              {/* El 4x1000 (gasto hijo) no va como línea aparte: se muestra dentro de su gasto. */}
              {expenses.filter((e) => !e.parent_expense_id).map((e) => editingExpenseId === e.id && !exportMode && canManageExpenses ? (
                <div key={e.id} className="flex flex-wrap gap-2 rounded-lg border border-primary/50 p-2">
                  <Input placeholder="Descripción" value={editExpenseForm.description} onChange={(ev) => setEditExpenseForm({ ...editExpenseForm, description: ev.target.value })} className="rounded-lg" />
                  <select value={editExpenseForm.category} onChange={(ev) => setEditExpenseForm({ ...editExpenseForm, category: ev.target.value })} aria-label="Categoría del gasto" className="rounded-lg border bg-background px-3 py-2 text-sm touch:h-11 max-sm:w-full">
                    {/* Un gasto viejo puede tener una categoría fuera de la lista cerrada: se conserva como opción. */}
                    {!(EXPENSE_CATEGORIES as readonly string[]).includes(editExpenseForm.category) && (
                      <option value={editExpenseForm.category}>{editExpenseForm.category}</option>
                    )}
                    {EXPENSE_CATEGORIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                  <MoneyInput placeholder="Monto" value={editExpenseForm.amount} onChange={(v) => setEditExpenseForm({ ...editExpenseForm, amount: v })} className="rounded-lg" />
                  <select value={editExpenseForm.account_id} onChange={(ev) => setEditExpenseForm({ ...editExpenseForm, account_id: ev.target.value })} aria-label="Cuenta del gasto" className="rounded-lg border bg-background px-3 py-2 text-sm touch:h-11 max-sm:w-full">
                    <option value="">Sin cuenta</option>
                    {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                  <Button className="rounded-lg touch:h-11 max-sm:w-full" onClick={handleUpdateExpense} disabled={savingEditExpense}>
                    {savingEditExpense ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-2 h-4 w-4" />}
                    Guardar
                  </Button>
                  <Button variant="ghost" className="rounded-lg touch:h-11 max-sm:w-full" onClick={() => setEditingExpenseId(null)} disabled={savingEditExpense}>
                    <X className="mr-2 h-4 w-4" />
                    Cancelar
                  </Button>
                  {expenseCategoryNote(editExpenseForm.category, canViewProfit ? fixedConfig : undefined) && (
                    <p className="w-full text-xs text-muted-foreground">{expenseCategoryNote(editExpenseForm.category, canViewProfit ? fixedConfig : undefined)}</p>
                  )}
                  <ExpenseGmfSummary
                    amountCents={Math.round((parseFloat(editExpenseForm.amount) || 0) * 100)}
                    paymentMethod={accounts.find((a) => a.id === editExpenseForm.account_id)?.payment_method}
                    hasAccount={!!editExpenseForm.account_id}
                    applyGmf={editExpenseForm.apply_gmf}
                    onApplyGmfChange={(v) => setEditExpenseForm({ ...editExpenseForm, apply_gmf: v })}
                  />
                  <Textarea
                    placeholder="Observaciones (opcional)…"
                    aria-label="Observaciones del gasto"
                    value={editExpenseForm.notes}
                    onChange={(ev) => setEditExpenseForm({ ...editExpenseForm, notes: ev.target.value })}
                    rows={2}
                    maxLength={2000}
                    className="min-h-0 w-full rounded-lg"
                  />
                </div>
              ) : (
                <div key={e.id} className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
                  <div className="min-w-0">
                    <span>
                      {e.description} · {e.category}
                      {accountName(e.account_id) && (
                        <span className="text-xs text-muted-foreground"> · {accountName(e.account_id)}</span>
                      )}
                    </span>
                    {expenseBreakdown(e) && (
                      <p className="text-xs text-amber-700 dark:text-amber-400">{expenseBreakdown(e)}</p>
                    )}
                    {gmfSourceNote(e) && (
                      <p className="text-xs text-amber-700 dark:text-amber-400">{gmfSourceNote(e)}</p>
                    )}
                    {loanExpenseNote(e) && (
                      <p className="text-xs text-violet-700 dark:text-violet-300">{loanExpenseNote(e)}</p>
                    )}
                    {e.notes && (
                      <p className="whitespace-pre-wrap break-words text-xs text-muted-foreground">Obs.: {e.notes}</p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <span className="font-medium">{formatPrice(e.amount_cents + Number(e.gmf_cents || 0))}</span>
                    {!exportMode && canManageExpenses && !e.loan_id && (
                      <>
                        {!e.gmf_source && (
                          <Button variant="ghost" size="icon" className="h-8 w-8 touch:h-11 touch:w-11" title="Editar gasto" aria-label="Editar gasto" onClick={() => startEditExpense(e)}>
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        <Button variant="ghost" size="icon" className="h-8 w-8 text-red-500 touch:h-11 touch:w-11" title="Eliminar gasto" aria-label="Eliminar gasto" onClick={() => handleDeleteExpense(e)}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border bg-card p-4 sm:p-6">
          <h2 className="mb-1 text-lg font-semibold">Notas del día</h2>
          <p className="mb-4 text-xs text-muted-foreground">
            Cualquier cosa que haya pasado hoy y quieras dejar registrada (sin monto, sin categoría).
          </p>
          <div className={exportMode ? 'hidden' : 'mb-4 flex flex-wrap gap-2'}>
            <Input
              placeholder="Escribe una nota…"
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') handleAddNote() }}
              className="flex-1 rounded-lg"
            />
            <Button className="rounded-lg touch:h-11" onClick={handleAddNote} disabled={savingNote || !noteText.trim()}>
              {savingNote ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}
              Agregar
            </Button>
          </div>
          {dailyNotes.length === 0 ? (
            <p className="text-sm text-muted-foreground">No hay notas en esta fecha.</p>
          ) : (
            <div className="space-y-1">
              {dailyNotes.map((n) => (
                <div key={n.id} className="flex items-start justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
                  <div>
                    <p>{n.text}</p>
                    <p className="text-xs text-muted-foreground">{formatBogotaTime(n.created_at)}</p>
                  </div>
                  <button onClick={() => handleDeleteNote(n.id)} title="Eliminar nota" className="text-red-500 hover:text-red-600">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export default function VentasDiaPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-40 items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      }
    >
      <VentasDiaContent />
    </Suspense>
  )
}
