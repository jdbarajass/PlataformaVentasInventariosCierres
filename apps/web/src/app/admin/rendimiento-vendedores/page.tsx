'use client'

import { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Trophy, Loader2, Lock, ChevronRight, ListFilter } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/lib/auth-context'
import { bogotaDateStr, bogotaDayRange } from '@/lib/bogota-time'
import { useLatestRequest } from '@/lib/use-latest-request'
import { useDebouncedValue } from '@/lib/use-debounced-value'

interface SellerPerformance {
  seller_id: string | null
  name: string
  orders: number
  units: number
  revenue_cents: number
  catalog_cents: number
  off_catalog_cents: number
  /** Parte de los ingresos en productos montados (00075): no da comisión. */
  mounted_cents?: number
}

export default function RendimientoVendedoresPage() {
  // "Hoy"/"día 1 del mes" en hora de Bogotá, no vía `toISOString()` — de
  // 7pm a medianoche en Colombia, la fecha UTC ya es el día siguiente.
  const [dateFromInput, setDateFromInput] = useState(() => {
    const date = new Date()
    date.setDate(1)
    return bogotaDateStr(date)
  })
  const [dateToInput, setDateToInput] = useState(() => bogotaDateStr(new Date()))
  // Rango "asentado" medio segundo después de dejar de digitar (no se busca
  // con fechas intermedias mientras se escribe).
  const dateFrom = useDebouncedValue(dateFromInput)
  const dateTo = useDebouncedValue(dateToInput)
  const [data, setData] = useState<SellerPerformance[]>([])
  const [loading, setLoading] = useState(true)

  const router = useRouter()
  const { session, userProfile } = useAuth()
  const isAdmin = userProfile?.role === 'admin'
  const canView = isAdmin || userProfile?.role === 'admin_readonly'

  // Descarta respuestas de rangos viejos (fecha digitada a mano).
  const beginRequest = useLatestRequest()
  const fetchData = useCallback(async () => {
    if (!session?.access_token || !canView) return
    const isStale = beginRequest()
    setLoading(true)
    try {
      // Límites explícitos en hora de Bogotá (no naive `${date}T00:00:00`,
      // que Postgres interpreta en UTC y deja la ventana corrida 5 horas).
      const { from } = bogotaDayRange(dateFrom)
      const { to } = bogotaDayRange(dateTo)
      const res = await fetch(
        `/api/reports/seller-performance?from=${from}&to=${to}`,
        { headers: { Authorization: `Bearer ${session.access_token}` } }
      )
      if (!res.ok) return
      const { data } = await res.json()
      if (isStale()) return
      setData(data || [])
    } catch (error) {
      console.error('Error fetching seller performance:', error)
    } finally {
      if (!isStale()) setLoading(false)
    }
  }, [session?.access_token, canView, dateFrom, dateTo, beginRequest])

  useEffect(() => {
    fetchData()
  }, [fetchData])

  const formatPrice = (cents: number) =>
    new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0 }).format(cents / 100)

  if (!canView) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 p-12 text-center text-muted-foreground">
        <Lock className="h-10 w-10" />
        <p>Esta sección solo está disponible para administradores.</p>
      </div>
    )
  }

  const totalRevenue = data.reduce((sum, s) => sum + s.revenue_cents, 0)
  const totalCatalog = data.reduce((sum, s) => sum + (s.catalog_cents || 0), 0)
  const totalOffCatalog = data.reduce((sum, s) => sum + (s.off_catalog_cents || 0), 0)
  const totalMounted = data.reduce((sum, s) => sum + (s.mounted_cents || 0), 0)
  const totalOrders = data.reduce((sum, s) => sum + s.orders, 0)
  const totalUnits = data.reduce((sum, s) => sum + s.units, 0)
  // Detalle del vendedor (o de todos) con el mismo rango.
  const detailHref = (seller: string) =>
    `/admin/rendimiento-vendedores/detalle?seller=${encodeURIComponent(seller)}&from=${dateFrom}&to=${dateTo}`

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl font-bold">Rendimiento Vendedores</h1>
        <p className="text-muted-foreground">
          Ventas de mostrador agrupadas por vendedor. Haz clic en un vendedor para ver sus ventas, filtrarlas
          (tienda / fuera de catálogo / montados) y exportarlas a Excel. Los montados no dan comisión.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-4 rounded-xl border bg-card p-4">
        <span className="text-sm font-medium">Rango:</span>
        <Input type="date" value={dateFromInput} onChange={(e) => setDateFromInput(e.target.value)} className="w-auto rounded-lg" />
        <span className="text-muted-foreground">a</span>
        <Input type="date" value={dateToInput} onChange={(e) => setDateToInput(e.target.value)} className="w-auto rounded-lg" />
        <Button asChild variant="outline" className="rounded-lg sm:ml-auto">
          <Link href={detailHref('all')}>
            <ListFilter className="mr-2 h-4 w-4" />
            Ver todas las ventas
          </Link>
        </Button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center p-12">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      ) : data.length === 0 ? (
        <div className="rounded-xl border bg-card p-8 text-center text-muted-foreground">
          <Trophy className="mx-auto mb-2 h-8 w-8" />
          No hay vendedores registrados
        </div>
      ) : (
        <div className="rounded-xl border bg-card">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b">
                  <th className="px-6 py-4 text-left text-sm font-medium text-muted-foreground">Vendedor</th>
                  <th className="px-6 py-4 text-center text-sm font-medium text-muted-foreground">Ventas</th>
                  <th className="px-6 py-4 text-center text-sm font-medium text-muted-foreground">Unidades</th>
                  <th className="px-6 py-4 text-right text-sm font-medium text-muted-foreground">Tienda</th>
                  <th className="px-6 py-4 text-right text-sm font-medium text-muted-foreground">Fuera de catálogo</th>
                  <th className="px-6 py-4 text-right text-sm font-medium text-muted-foreground" title="Productos montados: no dan comisión (ya están incluidos en Tienda / Fuera de catálogo)">Montados</th>
                  <th className="px-6 py-4 text-right text-sm font-medium text-muted-foreground">Ingresos</th>
                  <th className="px-6 py-4 text-right text-sm font-medium text-muted-foreground">% del total</th>
                  <th className="relative w-10 px-2 py-4"><span className="sr-only">Ver detalle</span></th>
                </tr>
              </thead>
              <tbody>
                {data.map((seller) => {
                  // Vendedor sin ventas en el rango — igual que el local, que
                  // muestra en gris "—" a los usuarios registrados que no
                  // vendieron nada ese mes (obtener_todos_usuarios()).
                  const noSales = seller.orders === 0
                  const href = detailHref(seller.seller_id || 'sin_vendedor')
                  return (
                    <tr
                      key={seller.seller_id || 'sin_vendedor'}
                      onClick={() => router.push(href)}
                      className={`cursor-pointer border-b transition-colors hover:bg-muted/50 ${noSales ? 'text-muted-foreground' : ''}`}
                    >
                      <td className="px-6 py-4 font-medium">
                        <Link href={href} className="hover:underline" onClick={(e) => e.stopPropagation()}>
                          {seller.name}
                        </Link>
                      </td>
                      <td className="px-6 py-4 text-center">{noSales ? '—' : seller.orders}</td>
                      <td className="px-6 py-4 text-center">{noSales ? '—' : seller.units}</td>
                      <td className="px-6 py-4 text-right">{noSales ? '—' : formatPrice(seller.catalog_cents || 0)}</td>
                      <td className="px-6 py-4 text-right">{noSales ? '—' : formatPrice(seller.off_catalog_cents || 0)}</td>
                      <td className="px-6 py-4 text-right text-violet-700 dark:text-violet-300">{noSales ? '—' : formatPrice(seller.mounted_cents || 0)}</td>
                      <td className={`px-6 py-4 text-right ${noSales ? '' : 'font-bold'}`}>{noSales ? '—' : formatPrice(seller.revenue_cents)}</td>
                      <td className="px-6 py-4 text-right text-muted-foreground">
                        {noSales || totalRevenue === 0 ? '—' : `${((seller.revenue_cents / totalRevenue) * 100).toFixed(1)}%`}
                      </td>
                      <td className="px-2 py-4 text-muted-foreground"><ChevronRight className="h-4 w-4" /></td>
                    </tr>
                  )
                })}
              </tbody>
              <tfoot>
                <tr className="border-t-2 bg-muted/30 font-bold">
                  <td className="px-6 py-4">Total</td>
                  <td className="px-6 py-4 text-center">{totalOrders}</td>
                  <td className="px-6 py-4 text-center">{totalUnits}</td>
                  <td className="px-6 py-4 text-right">{formatPrice(totalCatalog)}</td>
                  <td className="px-6 py-4 text-right">{formatPrice(totalOffCatalog)}</td>
                  <td className="px-6 py-4 text-right text-violet-700 dark:text-violet-300">{formatPrice(totalMounted)}</td>
                  <td className="px-6 py-4 text-right">{formatPrice(totalRevenue)}</td>
                  <td className="px-6 py-4 text-right text-muted-foreground">{totalRevenue > 0 ? '100%' : '—'}</td>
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
