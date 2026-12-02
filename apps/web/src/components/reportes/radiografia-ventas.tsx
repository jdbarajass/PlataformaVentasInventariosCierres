'use client'

import { useCallback, useEffect, useState } from 'react'
import { ArrowDownRight, ArrowUpRight, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useLatestRequest } from '@/lib/use-latest-request'
import { formatPrice, formatPct } from '@/lib/finance/format'
import {
  WEEKDAY_LABELS, WEEKDAY_SHORT,
  type RadiografiaVentas, type RvBucket, type RvChange, type RvPeriodTotals,
} from '@/lib/reports/radiografia-ventas'

// Reportes → Radiografía del negocio → "¿Cuándo se vende?" (Fase 2 "Vender a la
// hora correcta", docs/RADIOGRAFIA_NEGOCIO.md). El cálculo vive en
// lib/reports/radiografia-ventas.ts y lo hace /api/reports/radiografia-ventas.

interface Response extends RadiografiaVentas {
  from: string
  to: string
  today: string
  holidaysInRange: number
}

type Metric = 'sales' | 'orders'

const shortDate = (d: string) =>
  new Date(`${d}T12:00:00-05:00`).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'America/Bogota' })
const rangeText = (p: RvPeriodTotals) => (p.from === p.to ? shortDate(p.from) : `${shortDate(p.from)} – ${shortDate(p.to)}`)
const hourLabel = (h: number) => `${h}:00`
const hourRange = (h: number) => `${h}:00 – ${h + 1}:00`

/** $1,2 M · $85 mil · $900 — para las celdas del mapa. */
function compactMoney(cents: number): string {
  const pesos = cents / 100
  if (pesos >= 1_000_000) return `$${(pesos / 1_000_000).toLocaleString('es-CO', { maximumFractionDigits: 1 })} M`
  if (pesos >= 1_000) return `$${Math.round(pesos / 1_000).toLocaleString('es-CO')} mil`
  return `$${Math.round(pesos).toLocaleString('es-CO')}`
}
/** Miles de pesos sin decimales, para que las 7 columnas quepan en celular (234 = $234.000). */
const thousands = (cents: number) => Math.round(cents / 100 / 1000).toLocaleString('es-CO')
const avgOrdersText = (n: number) => n.toLocaleString('es-CO', { maximumFractionDigits: 1 })

function Delta({ value, label }: { value: number | null; label?: string }) {
  if (value === null) return <span className="text-xs text-muted-foreground">sin base para comparar</span>
  const up = value >= 0
  return (
    <span className={`inline-flex items-center gap-0.5 text-xs font-medium ${up ? 'text-green-600 dark:text-green-500' : 'text-red-500'}`}>
      {up ? <ArrowUpRight className="h-3 w-3" aria-hidden /> : <ArrowDownRight className="h-3 w-3" aria-hidden />}
      {up ? '+' : '−'}{Math.abs(value * 100).toLocaleString('es-CO', { maximumFractionDigits: 1 })}%
      {label && <span className="font-normal text-muted-foreground"> {label}</span>}
    </span>
  )
}

function CompareCard({ title, now, before, delta, emptyText }: { title: string; now: RvPeriodTotals; before: RvPeriodTotals; delta: RvChange; emptyText: string }) {
  const rows: Array<{ label: string; now: string; before: string; d: number | null }> = [
    { label: 'Ventas', now: formatPrice(now.sales), before: formatPrice(before.sales), d: delta.sales },
    { label: 'Número de ventas', now: now.orders.toLocaleString('es-CO'), before: before.orders.toLocaleString('es-CO'), d: delta.orders },
    { label: 'Ticket promedio', now: now.avgTicket === null ? '—' : formatPrice(now.avgTicket), before: before.avgTicket === null ? '—' : formatPrice(before.avgTicket), d: delta.avgTicket },
    { label: 'Ganancia', now: formatPrice(now.profit), before: formatPrice(before.profit), d: delta.profit },
  ]
  return (
    <div className="rounded-xl border bg-card p-4 sm:p-6">
      <h3 className="font-semibold">{title}</h3>
      <p className="mb-3 text-xs text-muted-foreground">{rangeText(now)} frente a {rangeText(before)}</p>
      {before.orders === 0 ? (
        <p className="rounded-lg bg-muted/50 p-3 text-sm text-muted-foreground">{emptyText}</p>
      ) : (
      <dl className="divide-y text-sm">
        {rows.map((r) => (
          <div key={r.label} className="flex items-start justify-between gap-3 py-2">
            <dt className="text-muted-foreground">{r.label}</dt>
            <dd className="text-right tabular-nums">
              <p className="font-medium">{r.now}</p>
              <p className="text-xs text-muted-foreground">antes {r.before}</p>
              <Delta value={r.d} />
            </dd>
          </div>
        ))}
      </dl>
      )}
    </div>
  )
}

function BucketTable({ title, hint, rows, baseKey }: { title: string; hint: string; rows: RvBucket[]; baseKey: string }) {
  const max = Math.max(...rows.map((r) => r.avgSales || 0), 1)
  return (
    <div className="rounded-xl border bg-card p-4 sm:p-6">
      <h3 className="font-semibold">{title}</h3>
      <p className="mb-3 text-xs text-muted-foreground">{hint}</p>
      <ul className="space-y-3 text-sm">
        {rows.map((r) => (
          <li key={r.key}>
            <div className="flex items-baseline justify-between gap-3">
              <span>{r.label} <span className="text-xs text-muted-foreground">· {r.days} {r.days === 1 ? 'día' : 'días'}</span></span>
              <span className="shrink-0 text-right tabular-nums">
                <span className="font-medium">{r.avgSales === null ? '—' : formatPrice(r.avgSales)}</span>
                <span className="text-xs text-muted-foreground"> /día</span>
              </span>
            </div>
            <div className="mt-1 flex items-center gap-3">
              <div className="h-2 flex-1 rounded-full bg-muted">
                <div className="h-2 rounded-full bg-gradient-to-r from-cyan-500 to-blue-600" style={{ width: `${((r.avgSales || 0) / max) * 100}%` }} />
              </div>
              <span className="w-28 shrink-0 text-right">
                {r.days === 0 ? (
                  <span className="text-xs text-muted-foreground">no hubo en el rango</span>
                ) : r.key === baseKey ? (
                  <span className="text-xs text-muted-foreground">referencia</span>
                ) : (
                  <Delta value={r.vsBase} />
                )}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function RadiografiaVentasSection({
  accessToken, dateFrom, dateTo,
}: {
  accessToken: string | undefined
  dateFrom: string
  dateTo: string
}) {
  const [data, setData] = useState<Response | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [metric, setMetric] = useState<Metric>('sales')
  const beginRequest = useLatestRequest()

  const fetchData = useCallback(async () => {
    if (!accessToken) return
    const isStale = beginRequest()
    setLoading(true)
    setLoadError(null)
    try {
      const res = await fetch(`/api/reports/radiografia-ventas?from=${dateFrom}&to=${dateTo}`, { headers: { Authorization: `Bearer ${accessToken}` } })
      const json = await res.json().catch(() => null)
      if (isStale()) return
      if (!res.ok) {
        setData(null)
        setLoadError(json?.error || 'No se pudo calcular cuándo se vende.')
        return
      }
      setData(json.data)
    } catch (error) {
      console.error('Error loading radiografia ventas:', error)
      if (!isStale()) setLoadError('No se pudo calcular cuándo se vende. Intenta de nuevo.')
    } finally {
      if (!isStale()) setLoading(false)
    }
  }, [accessToken, dateFrom, dateTo, beginRequest])

  useEffect(() => { fetchData() }, [fetchData])

  if (loading && !data) {
    return <div className="flex h-40 items-center justify-center rounded-xl border bg-card" aria-busy><Loader2 className="h-8 w-8 animate-spin text-muted-foreground" /></div>
  }
  if (loadError) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-xl border bg-card p-8 text-center">
        <p className="text-sm text-muted-foreground">{loadError}</p>
        <Button variant="outline" className="rounded-lg" onClick={fetchData}>Reintentar</Button>
      </div>
    )
  }
  if (!data) return null

  const cellValue = (c: { avgSales: number; avgOrders: number }) => (metric === 'sales' ? c.avgSales : c.avgOrders)
  const maxCell = Math.max(...data.heat.flat().map(cellValue), 0)
  const hasSales = data.current.orders > 0
  const bestDay = data.best.weekday === null ? null : data.weekdays[data.best.weekday]
  const bestHour = data.best.hour === null ? null : data.hourTotals.find((h) => h.hour === data.best.hour) || null
  const weakHour = data.best.weakHour === null ? null : data.hourTotals.find((h) => h.hour === data.best.weakHour) || null
  const futureCut = data.to > data.today

  return (
    <div className={`space-y-4 sm:space-y-6 ${loading ? 'opacity-60 transition-opacity' : ''}`} aria-busy={loading}>
      <p className="text-sm text-muted-foreground">
        Ventas de {rangeText(data.current)} ({data.current.days} {data.current.days === 1 ? 'día' : 'días'})
        {futureCut && ' · los días que no han pasado no cuentan'}
      </p>

      {/* Comparación */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <CompareCard title={`Contra los ${data.current.days} días anteriores`} now={data.current} before={data.previous} delta={data.vsPrevious} emptyText="No hay ventas registradas en esos días anteriores para comparar." />
        <CompareCard title="Contra las mismas fechas del año pasado" now={data.current} before={data.lastYear} delta={data.vsLastYear} emptyText="Todavía no hay ventas registradas en esas fechas del año pasado: la comparación aparece sola cuando las haya." />
      </div>

      {!hasSales ? (
        <div className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">No hay ventas en el rango elegido.</div>
      ) : (
        <>
          {/* Lo más importante en una línea */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
            <div className="rounded-xl border bg-card p-3 sm:p-4">
              <p className="text-sm text-muted-foreground">Mejor día de la semana</p>
              <p className="text-lg font-bold sm:text-2xl">{bestDay ? WEEKDAY_LABELS[bestDay.weekday] : '—'}</p>
              {bestDay && <p className="text-xs text-muted-foreground">{formatPrice(bestDay.avgSales)} por {WEEKDAY_LABELS[bestDay.weekday].toLowerCase()} en promedio</p>}
            </div>
            <div className="rounded-xl border bg-card p-3 sm:p-4">
              <p className="text-sm text-muted-foreground">Hora que más vende</p>
              <p className="text-lg font-bold sm:text-2xl">{bestHour ? hourRange(bestHour.hour) : '—'}</p>
              {bestHour && <p className="text-xs text-muted-foreground">{formatPct(bestHour.share)} de la venta · {bestHour.orders} ventas</p>}
            </div>
            <div className="rounded-xl border bg-card p-3 sm:p-4">
              <p className="text-sm text-muted-foreground">Hora más floja (con la tienda abierta)</p>
              <p className="text-lg font-bold sm:text-2xl">{weakHour ? hourRange(weakHour.hour) : '—'}</p>
              <p className="text-xs text-muted-foreground">
                {weakHour ? `${formatPct(weakHour.share)} de la venta · buena hora para promociones o tareas internas` : 'Hacen falta más horas con ventas para saberlo'}
              </p>
            </div>
          </div>

          {/* Mapa de calor */}
          <div className="rounded-xl border bg-card p-4 sm:p-6">
            <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <h3 className="font-semibold">Mapa de calor: día y hora</h3>
                <p className="text-xs text-muted-foreground">
                  Promedio por cada día de la semana del rango (así un rango con 5 martes y 4 lunes se compara parejo).
                  Más oscuro = se vende más. Hora de Bogotá.{metric === 'sales' && ' Cifras en miles de pesos (234 = $234.000).'}
                </p>
              </div>
              <div className="inline-flex shrink-0 rounded-lg border p-0.5 text-sm" role="group" aria-label="Qué mostrar">
                {(['sales', 'orders'] as Metric[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={metric === m}
                    onClick={() => setMetric(m)}
                    className={`rounded-md px-3 py-1.5 touch:h-10 ${metric === m ? 'bg-cyan-500 text-white' : 'text-muted-foreground hover:text-foreground'}`}
                  >
                    {m === 'sales' ? 'Plata' : 'Número de ventas'}
                  </button>
                ))}
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-separate border-spacing-0.5 text-xs">
                <thead>
                  <tr>
                    <th className="w-10 py-1 text-left font-normal text-muted-foreground sm:w-12">Hora</th>
                    {WEEKDAY_SHORT.map((d, w) => (
                      <th key={d} className="py-1 text-center font-medium" title={`${WEEKDAY_LABELS[w]}: ${data.weekdays[w].occurrences} en el rango`}>{d}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.hours.map((h, i) => (
                    <tr key={h}>
                      <td className="py-1 pr-1 tabular-nums text-muted-foreground">{hourLabel(h)}</td>
                      {data.heat.map((row, w) => {
                        const c = row[i]
                        const v = cellValue(c)
                        const intensity = maxCell > 0 ? v / maxCell : 0
                        const label = `${WEEKDAY_LABELS[w]} ${hourRange(h)}: ${compactMoney(c.avgSales)} y ${avgOrdersText(c.avgOrders)} ventas en promedio (${c.orders} ventas en total)`
                        return (
                          <td
                            key={w}
                            title={label}
                            aria-label={label}
                            className={`h-9 min-w-[2.1rem] rounded text-center tabular-nums sm:min-w-[2.75rem] ${intensity > 0.55 ? 'font-semibold text-white' : 'text-foreground'}`}
                            style={{ backgroundColor: v > 0 ? `rgba(6, 182, 212, ${0.12 + intensity * 0.88})` : undefined }}
                          >
                            {v > 0 ? (metric === 'sales' ? thousands(c.avgSales) : avgOrdersText(c.avgOrders)) : <span className="text-muted-foreground/40">·</span>}
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td className="pt-2 pr-1 text-muted-foreground">Día</td>
                    {data.weekdays.map((wd) => (
                      <td key={wd.weekday} className="pt-2 text-center font-medium tabular-nums" title={`${WEEKDAY_LABELS[wd.weekday]}: promedio por día (${wd.occurrences} en el rango)`}>
                        {metric === 'sales' ? thousands(wd.avgSales) : avgOrdersText(wd.avgOrders)}
                      </td>
                    ))}
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {/* Tipos de día */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <BucketTable
              title="Efecto quincena"
              hint="Venta promedio por día según la parte del mes (los días sin venta cuentan con $0). Sirve para saber cuándo surtir y cuándo anunciar."
              rows={data.monthBuckets}
              baseKey="resto"
            />
            <BucketTable
              title="Entre semana, fines de semana y festivos"
              hint={`Venta promedio por día. Un festivo cuenta como festivo aunque caiga entre semana${data.holidaysInRange ? '' : ' (no hubo festivos en el rango)'}.`}
              rows={data.dayTypeBuckets}
              baseKey="semana"
            />
          </div>
        </>
      )}
    </div>
  )
}
