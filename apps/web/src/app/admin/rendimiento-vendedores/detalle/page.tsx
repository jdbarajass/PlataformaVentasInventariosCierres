'use client'

// Detalle de Rendimiento Vendedores: las ventas de mostrador de un vendedor
// (o de todos) en un rango, un renglón por ítem, con filtro por tipo
// (tienda / fuera de catálogo) y búsqueda, sus totales y exportación a Excel
// con el mismo filtro. Datos: /api/reports/seller-sales (solo admin).

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { ArrowLeft, Download, Loader2, Lock, Search, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/lib/auth-context'
import { useToast } from '@/components/ui/use-toast'
import { bogotaDateStr } from '@/lib/bogota-time'
import { useLatestRequest } from '@/lib/use-latest-request'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import {
  EMPTY_FILTERS, filterLines, groupByProduct, hasActiveFilters, mountedFilterLabels, paymentMethodLabels, saleLineKindLabels, sumLines,
  type MountedFilter, type SaleLine, type SaleLineFilter, type SaleLineFilters, type SaleLineTotals,
} from '@/lib/sales-lines'

const formatPrice = (cents: number) =>
  new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0 }).format(cents / 100)

const FILTERS: { value: SaleLineFilter; label: string }[] = [
  { value: 'all', label: 'Todas' },
  { value: 'catalog', label: 'Tienda' },
  { value: 'off_catalog', label: 'Fuera de catálogo' },
]

function TotalCard({ title, totals, active, onClick, accent }: {
  title: string
  totals: SaleLineTotals
  active?: boolean
  onClick?: () => void
  accent?: string
}) {
  const content = (
    <>
      <p className="text-sm text-muted-foreground">{title}</p>
      <p className={`mt-1 text-2xl font-bold ${accent || ''}`}>{formatPrice(totals.total_cents)}</p>
      <p className="mt-1 text-xs text-muted-foreground">
        {totals.orders} {totals.orders === 1 ? 'venta' : 'ventas'} · {totals.units} {totals.units === 1 ? 'unidad' : 'unidades'}
        {' · '}Ganancia {formatPrice(totals.total_cents - totals.cost_cents)}
      </p>
    </>
  )
  if (!onClick) return <div className="rounded-xl border bg-card p-4">{content}</div>
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`rounded-xl border bg-card p-4 text-left transition-colors hover:bg-muted/40 ${active ? 'border-primary ring-1 ring-primary' : ''}`}
    >
      {content}
    </button>
  )
}

function DetalleVendedor() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { session, userProfile } = useAuth()
  const { toast } = useToast()
  const canView = userProfile?.role === 'admin' || userProfile?.role === 'admin_readonly'

  const today = bogotaDateStr(new Date())
  const seller = searchParams.get('seller') || 'all'
  const [fromInput, setFromInput] = useState(() => searchParams.get('from') || `${today.slice(0, 8)}01`)
  const [toInput, setToInput] = useState(() => searchParams.get('to') || today)
  const from = useDebouncedValue(fromInput)
  const to = useDebouncedValue(toInput)
  const [kind, setKind] = useState<SaleLineFilter>('all')
  const [q, setQ] = useState('')
  const [method, setMethod] = useState('')
  const [category, setCategory] = useState('')
  const [discountOnly, setDiscountOnly] = useState(false)
  // Productos montados (00075): no dan comisión a los vendedores.
  const [mounted, setMounted] = useState<MountedFilter>('all')
  // Detalle (un renglón por ítem) o agrupado por producto (qué se vendió más).
  const [view, setView] = useState<'lines' | 'products'>('lines')

  const [lines, setLines] = useState<SaleLine[]>([])
  const [sellerName, setSellerName] = useState('')
  const [sellers, setSellers] = useState<{ id: string; name: string }[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)

  // Mantiene la URL al día (volver atrás / compartir el enlace conserva todo).
  useEffect(() => {
    router.replace(`/admin/rendimiento-vendedores/detalle?seller=${encodeURIComponent(seller)}&from=${from}&to=${to}`, { scroll: false })
  }, [router, seller, from, to])

  const beginRequest = useLatestRequest()
  const fetchData = useCallback(async () => {
    if (!session?.access_token || !canView) return
    // Se marca antes de validar: así una consulta anterior que siga en
    // camino queda vieja y no pisa el aviso de rango inválido.
    const isStale = beginRequest()
    if (!from || !to || from > to) {
      setError('Revisa el rango: la fecha "desde" debe ser anterior o igual a "hasta".')
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(
        `/api/reports/seller-sales?seller=${encodeURIComponent(seller)}&from=${from}&to=${to}`,
        { headers: { Authorization: `Bearer ${session.access_token}` } }
      )
      const body = await res.json().catch(() => null)
      if (isStale()) return
      if (!res.ok) {
        setError(body?.error || 'No se pudieron cargar las ventas')
        setLines([])
        return
      }
      setLines(body.lines || [])
      setSellerName(body.seller_name || '')
      setSellers(body.sellers || [])
    } catch (e) {
      console.error('Error fetching seller sales:', e)
      if (!isStale()) setError('No se pudieron cargar las ventas')
    } finally {
      if (!isStale()) setLoading(false)
    }
  }, [session?.access_token, canView, seller, from, to, beginRequest])

  useEffect(() => {
    fetchData()
  }, [fetchData])

  const totals = useMemo(() => ({
    all: sumLines(lines),
    catalog: sumLines(lines.filter((l) => l.kind === 'catalog')),
    off: sumLines(lines.filter((l) => l.kind === 'off_catalog')),
    mounted: sumLines(lines.filter((l) => l.is_mounted)),
  }), [lines])
  const filters: SaleLineFilters = useMemo(
    () => ({ kind, q, method, category, discountOnly, mounted }),
    [kind, q, method, category, discountOnly, mounted]
  )
  const filtered = useMemo(() => filterLines(lines, filters), [lines, filters])
  const filteredTotals = useMemo(() => sumLines(filtered), [filtered])
  const productGroups = useMemo(() => (view === 'products' ? groupByProduct(filtered) : []), [view, filtered])
  const isFiltered = hasActiveFilters(filters)
  // Opciones de los selectores: solo lo que aparece en el rango cargado.
  // El valor elegido se incluye siempre: al cambiar de vendedor o de rango el
  // filtro sigue activo, y sin su opción el selector mostraría "Todos" con
  // la tabla vacía.
  const methodOptions = useMemo(
    () => Array.from(new Set([...lines.flatMap((l) => l.method_keys), ...(method ? [method] : [])])).sort((a, b) => (paymentMethodLabels[a] || a).localeCompare(paymentMethodLabels[b] || b, 'es')),
    [lines, method]
  )
  const categoryOptions = useMemo(
    () => Array.from(new Set([...lines.map((l) => l.category), ...(category ? [category] : [])])).sort((a, b) => a.localeCompare(b, 'es')),
    [lines, category]
  )
  const clearFilters = () => {
    setKind(EMPTY_FILTERS.kind)
    setQ('')
    setMethod('')
    setCategory('')
    setDiscountOnly(false)
    setMounted(EMPTY_FILTERS.mounted)
  }

  const handleExport = async () => {
    if (!session?.access_token) return
    try {
      setExporting(true)
      const params = new URLSearchParams({ seller, from, to, type: kind, q: q.trim(), format: 'xlsx' })
      if (method) params.set('method', method)
      if (category) params.set('category', category)
      if (discountOnly) params.set('discount', '1')
      if (mounted !== 'all') params.set('mounted', mounted)
      const res = await fetch(`/api/reports/seller-sales?${params}`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      })
      if (!res.ok) {
        const body = await res.json().catch(() => null)
        throw new Error(body?.error || 'Error al exportar')
      }
      const disposition = res.headers.get('Content-Disposition') || ''
      const filename = /filename="([^"]+)"/.exec(disposition)?.[1] || `ventas-${from}_a_${to}.xlsx`
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      a.click()
      URL.revokeObjectURL(url)
    } catch (e: any) {
      toast({ title: 'Error', description: e.message, variant: 'destructive' })
    } finally {
      setExporting(false)
    }
  }

  if (!canView) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 p-12 text-center text-muted-foreground">
        <Lock className="h-10 w-10" />
        <p>Esta sección solo está disponible para administradores.</p>
      </div>
    )
  }

  const showSellerCol = seller === 'all'

  return (
    <div className="space-y-6">
      <div>
        <Link href="/admin/rendimiento-vendedores" className="mb-2 inline-flex items-center text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="mr-1 h-4 w-4" /> Rendimiento Vendedores
        </Link>
        <h1 className="text-2xl font-bold sm:text-3xl">Ventas de {sellerName || '…'}</h1>
        <p className="text-sm text-muted-foreground">
          Un renglón por producto vendido. &quot;Fuera de catálogo&quot; son los ítems escritos a mano en Registrar
          Venta. &quot;Montado&quot; = vendido a otro local o mayorista, o producto que otra tienda nos montó (no da
          comisión). No incluye ventas canceladas.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-4">
        <select
          value={seller}
          onChange={(e) => router.push(`/admin/rendimiento-vendedores/detalle?seller=${encodeURIComponent(e.target.value)}&from=${from}&to=${to}`)}
          className="h-10 rounded-lg border bg-background px-2 text-sm touch:h-11 max-sm:w-full"
          aria-label="Vendedor"
        >
          <option value="all">Todos los vendedores</option>
          {sellers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          <option value="sin_vendedor">Sin vendedor asignado</option>
        </select>
        <div className="flex items-center gap-2 max-sm:w-full">
          <Input type="date" value={fromInput} max={toInput || today} onChange={(e) => setFromInput(e.target.value)} aria-label="Desde" className="w-auto rounded-lg touch:h-11 max-sm:min-w-0 max-sm:flex-1" />
          <span className="text-muted-foreground">a</span>
          <Input type="date" value={toInput} min={fromInput} onChange={(e) => setToInput(e.target.value)} aria-label="Hasta" className="w-auto rounded-lg touch:h-11 max-sm:min-w-0 max-sm:flex-1" />
        </div>
        <Button variant="outline" className="rounded-lg touch:h-11 sm:ml-auto" onClick={handleExport} disabled={exporting || loading || !!error}>
          {exporting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}
          Exportar Excel{isFiltered ? ' (filtrado)' : ''}
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <TotalCard title="Total ventas" totals={totals.all} active={kind === 'all'} onClick={() => setKind('all')} />
        <TotalCard title="Ventas de la tienda" totals={totals.catalog} active={kind === 'catalog'} onClick={() => setKind('catalog')} />
        <TotalCard title="Fuera de catálogo" totals={totals.off} active={kind === 'off_catalog'} onClick={() => setKind('off_catalog')} />
        <TotalCard
          title="Montados (sin comisión)"
          totals={totals.mounted}
          active={mounted === 'mounted'}
          onClick={() => setMounted(mounted === 'mounted' ? 'all' : 'mounted')}
          accent="text-violet-700 dark:text-violet-300"
        />
        <TotalCard title="Total filtrado" totals={filteredTotals} accent="text-primary" />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="inline-flex rounded-lg border bg-card p-1" role="group" aria-label="Tipo de venta">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              onClick={() => setKind(f.value)}
              aria-pressed={kind === f.value}
              className={`rounded-md px-3 py-1.5 text-sm transition-colors touch:min-h-11 ${kind === f.value ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'}`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="relative min-w-[14rem] flex-1 max-sm:basis-full sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar producto o factura" aria-label="Buscar producto o factura" className="rounded-lg pl-9 touch:h-11" />
        </div>
        <div className="flex gap-3 max-sm:w-full">
          <select value={method} onChange={(e) => setMethod(e.target.value)} aria-label="Método de pago" className={`h-10 rounded-lg border bg-background px-2 text-sm touch:h-11 max-sm:min-w-0 max-sm:flex-1 ${method ? 'border-primary' : ''}`}>
            <option value="">Todos los pagos</option>
            {methodOptions.map((m) => <option key={m} value={m}>{paymentMethodLabels[m] || m}</option>)}
          </select>
          <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Categoría" className={`h-10 rounded-lg border bg-background px-2 text-sm touch:h-11 max-sm:min-w-0 max-sm:flex-1 ${category ? 'border-primary' : ''}`}>
            <option value="">Todas las categorías</option>
            {categoryOptions.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <select
          value={mounted}
          onChange={(e) => setMounted(e.target.value as MountedFilter)}
          aria-label="Montados"
          className={`h-10 rounded-lg border bg-background px-2 text-sm touch:h-11 max-sm:min-w-0 max-sm:flex-1 ${mounted !== 'all' ? 'border-primary' : ''}`}
        >
          {(Object.keys(mountedFilterLabels) as MountedFilter[]).map((m) => <option key={m} value={m}>{mountedFilterLabels[m]}</option>)}
        </select>
        <label className="flex cursor-pointer items-center gap-2 text-sm touch:min-h-11">
          <input type="checkbox" checked={discountOnly} onChange={(e) => setDiscountOnly(e.target.checked)} className="h-4 w-4 accent-primary" />
          Solo con descuento
        </label>
        {isFiltered && (
          <Button variant="ghost" size="sm" onClick={clearFilters} className="rounded-lg touch:h-11">
            <X className="mr-1 h-4 w-4" /> Limpiar filtros
          </Button>
        )}
        <div className="inline-flex rounded-lg border bg-card p-1 lg:ml-auto" role="group" aria-label="Vista">
          {([['lines', 'Detalle'], ['products', 'Por producto']] as const).map(([v, label]) => (
            <button
              key={v}
              type="button"
              onClick={() => setView(v)}
              aria-pressed={view === v}
              className={`rounded-md px-3 py-1.5 text-sm transition-colors touch:min-h-11 ${view === v ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {method && (
        <p className="-mt-3 text-xs text-muted-foreground">
          Una venta con pago combinado (ej. Datáfono + Efectivo) aparece completa en cada uno de sus métodos.
        </p>
      )}

      {loading ? (
        <div className="flex items-center justify-center p-12">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      ) : error ? (
        <div className="rounded-xl border bg-card p-8 text-center text-destructive">{error}</div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border bg-card p-8 text-center text-muted-foreground">
          {lines.length === 0 ? 'No hay ventas en este rango.' : 'Ninguna venta coincide con el filtro.'}
        </div>
      ) : view === 'products' ? (
        <div className="rounded-xl border bg-card">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-sm">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <th className="px-4 py-3 font-medium">Producto</th>
                  <th className="px-4 py-3 font-medium">Categoría</th>
                  <th className="px-4 py-3 text-center font-medium">Unidades</th>
                  <th className="px-4 py-3 text-center font-medium">Ventas</th>
                  <th className="px-4 py-3 text-right font-medium">Total</th>
                  <th className="px-4 py-3 text-right font-medium">Ganancia</th>
                </tr>
              </thead>
              <tbody>
                {productGroups.map((g) => (
                  <tr key={g.key} className="border-b align-top last:border-0">
                    <td className="px-4 py-2.5">
                      {g.product_title}
                      {g.talla && <span className="ml-1 text-xs text-muted-foreground">(T: {g.talla})</span>}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs ${g.kind === 'catalog' ? 'bg-muted text-foreground' : 'bg-amber-100 text-amber-900 dark:bg-amber-900/30 dark:text-amber-200'}`}>
                        {g.category}
                      </span>
                      {g.is_mounted && <span className={`ml-1 whitespace-nowrap rounded-full bg-violet-100 px-2 py-0.5 text-xs text-violet-800 dark:bg-violet-900/30 dark:text-violet-200`}>Montado</span>}
                    </td>
                    <td className="px-4 py-2.5 text-center">{g.qty}</td>
                    <td className="px-4 py-2.5 text-center text-muted-foreground">{g.orders}</td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right font-medium">{formatPrice(g.total_cents)}</td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right text-muted-foreground">{formatPrice(g.total_cents - g.cost_cents)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 bg-muted/30 font-bold">
                  <td className="px-4 py-3" colSpan={2}>
                    Total {isFiltered ? 'filtrado' : ''} ({productGroups.length} {productGroups.length === 1 ? 'producto' : 'productos'})
                  </td>
                  <td className="px-4 py-3 text-center">{filteredTotals.units}</td>
                  <td className="px-4 py-3 text-center">{filteredTotals.orders}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right">{formatPrice(filteredTotals.total_cents)}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right">{formatPrice(filteredTotals.total_cents - filteredTotals.cost_cents)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border bg-card">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <th className="px-4 py-3 font-medium">Fecha</th>
                  <th className="px-4 py-3 font-medium">Factura</th>
                  {showSellerCol && <th className="px-4 py-3 font-medium">Vendedor</th>}
                  <th className="px-4 py-3 font-medium">Producto</th>
                  <th className="px-4 py-3 font-medium">Tipo</th>
                  <th className="px-4 py-3 text-center font-medium">Cant.</th>
                  <th className="px-4 py-3 text-right font-medium">Total</th>
                  <th className="px-4 py-3 text-right font-medium">Ganancia</th>
                  <th className="px-4 py-3 font-medium">Pago</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((l) => (
                  <tr key={l.id} className="border-b align-top last:border-0">
                    <td className="whitespace-nowrap px-4 py-2.5">
                      <Link href={`/admin/ventas-dia?date=${l.date}`} className="hover:underline" title="Abrir en Ventas del Día">
                        {l.date}
                      </Link>
                      <div className="text-xs text-muted-foreground">{l.time}</div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-xs text-muted-foreground">{l.order_number}</td>
                    {showSellerCol && <td className="px-4 py-2.5">{l.seller_name}</td>}
                    <td className="px-4 py-2.5">
                      {l.product_title}
                      {l.talla && <span className="ml-1 text-xs text-muted-foreground">(T: {l.talla})</span>}
                      {l.discount_cents > 0 && (
                        <div className="text-xs text-muted-foreground">Descuento {formatPrice(l.discount_cents)}</div>
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs ${l.kind === 'catalog' ? 'bg-muted text-foreground' : 'bg-amber-100 text-amber-900 dark:bg-amber-900/30 dark:text-amber-200'}`}>
                        {saleLineKindLabels[l.kind]}
                      </span>
                      {l.is_mounted && <span className={`ml-1 whitespace-nowrap rounded-full bg-violet-100 px-2 py-0.5 text-xs text-violet-800 dark:bg-violet-900/30 dark:text-violet-200`}>Montado</span>}
                      {l.kind === 'catalog' && <div className="mt-1 text-xs text-muted-foreground">{l.category}</div>}
                    </td>
                    <td className="px-4 py-2.5 text-center">{l.qty}</td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right font-medium">{formatPrice(l.total_cents)}</td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right text-muted-foreground">{formatPrice(l.total_cents - l.cost_cents)}</td>
                    <td className="px-4 py-2.5 text-muted-foreground">{l.methods}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 bg-muted/30 font-bold">
                  <td className="px-4 py-3" colSpan={showSellerCol ? 5 : 4}>
                    Total {isFiltered ? 'filtrado' : ''} ({filteredTotals.lines} {filteredTotals.lines === 1 ? 'ítem' : 'ítems'})
                  </td>
                  <td className="px-4 py-3 text-center">{filteredTotals.units}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right">{formatPrice(filteredTotals.total_cents)}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right">{formatPrice(filteredTotals.total_cents - filteredTotals.cost_cents)}</td>
                  <td></td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}

export default function DetalleVendedorPage() {
  return (
    <Suspense fallback={<div className="flex items-center justify-center p-12"><Loader2 className="h-8 w-8 animate-spin text-muted-foreground" /></div>}>
      <DetalleVendedor />
    </Suspense>
  )
}
