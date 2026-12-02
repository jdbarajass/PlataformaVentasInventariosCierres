'use client'

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { ChevronDown, ChevronRight, Loader2, ScanSearch } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useLatestRequest } from '@/lib/use-latest-request'
import { formatPrice, formatPct } from '@/lib/finance/format'
import {
  COVERAGE_ALERT_DAYS, LOW_MARGIN_GAP,
  type AbcClass, type RadiografiaCompras, type RxProductRow,
} from '@/lib/reports/radiografia-compras'

// Reportes → Radiografía del negocio, Fase 1 "Comprar mejor"
// (docs/RADIOGRAFIA_NEGOCIO.md). El cálculo vive en
// lib/reports/radiografia-compras.ts y lo hace /api/reports/radiografia.
// Solo admin (lo decide la página de Reportes; el API también lo exige).

interface Response extends RadiografiaCompras {
  from: string
  to: string
  today: string
}

const ABC_STYLE: Record<AbcClass, string> = {
  A: 'border-green-500/30 bg-green-500/10 text-green-600 dark:text-green-500',
  B: 'border-cyan-500/30 bg-cyan-500/10 text-cyan-600 dark:text-cyan-400',
  C: 'border-border bg-muted text-muted-foreground',
}
const ABC_HINT: Record<AbcClass, string> = {
  A: 'Hacen el 80 % de la venta: nunca deben faltar',
  B: 'El siguiente 15 % de la venta',
  C: 'El último 5 %: comprar con cuidado',
}

const units = (n: number) => n.toLocaleString('es-CO')
const perWeek = (n: number) => (n >= 10 ? Math.round(n).toLocaleString('es-CO') : n.toLocaleString('es-CO', { maximumFractionDigits: 1 }))
const coverage = (n: number | null) => (n === null ? '—' : n > 999 ? '+999 días' : `${Math.max(1, Math.round(n))} días`)

function AbcBadge({ abc }: { abc: AbcClass }) {
  return <span className={`inline-flex h-5 min-w-5 items-center justify-center rounded border px-1 text-xs font-semibold ${ABC_STYLE[abc]}`}>{abc}</span>
}

function AlertList({
  title, hint, items, empty, right, sub,
}: {
  title: string
  hint: string
  items: RxProductRow[]
  empty: string
  right: (p: RxProductRow) => React.ReactNode
  sub: (p: RxProductRow) => string
}) {
  const [all, setAll] = useState(false)
  const shown = all ? items : items.slice(0, 8)
  return (
    <div className="rounded-xl border bg-card p-4 sm:p-6">
      <h3 className="font-semibold">
        {title}
        {items.length > 0 && <span className="ml-2 text-sm font-normal text-muted-foreground">({items.length})</span>}
      </h3>
      <p className="mb-3 text-xs text-muted-foreground">{hint}</p>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <>
          <ul className="divide-y text-sm">
            {shown.map((p) => (
              <li key={p.id} className="flex items-start justify-between gap-3 py-2">
                <div className="flex min-w-0 gap-2">
                  <AbcBadge abc={p.abc} />
                  <div className="min-w-0">
                    <p className="line-clamp-1 font-medium" title={p.title}>{p.title}</p>
                    <p className="text-xs text-muted-foreground">{sub(p)}</p>
                  </div>
                </div>
                <div className="shrink-0 text-right tabular-nums">{right(p)}</div>
              </li>
            ))}
          </ul>
          {items.length > 8 && (
            <button type="button" onClick={() => setAll((v) => !v)} className="mt-2 text-sm text-cyan-600 hover:underline dark:text-cyan-400">
              {all ? 'Ver menos' : `Ver los ${items.length}`}
            </button>
          )}
        </>
      )}
    </div>
  )
}

export function RadiografiaComprasSection({
  accessToken, dateFrom, dateTo,
}: {
  accessToken: string | undefined
  dateFrom: string
  dateTo: string
}) {
  const [data, setData] = useState<Response | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [abcFilter, setAbcFilter] = useState<'all' | AbcClass>('all')
  const [search, setSearch] = useState('')
  const [showAll, setShowAll] = useState(false)
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const beginRequest = useLatestRequest()

  const fetchData = useCallback(async () => {
    if (!accessToken) return
    const isStale = beginRequest()
    setLoading(true)
    setLoadError(null)
    try {
      const res = await fetch(`/api/reports/radiografia?from=${dateFrom}&to=${dateTo}`, { headers: { Authorization: `Bearer ${accessToken}` } })
      const json = await res.json().catch(() => null)
      if (isStale()) return
      if (!res.ok) {
        setData(null)
        setLoadError(json?.error || 'No se pudo calcular la radiografía.')
        return
      }
      setData(json.data)
    } catch (error) {
      console.error('Error loading radiografia:', error)
      if (!isStale()) setLoadError('No se pudo calcular la radiografía. Intenta de nuevo.')
    } finally {
      if (!isStale()) setLoading(false)
    }
  }, [accessToken, dateFrom, dateTo, beginRequest])

  useEffect(() => { fetchData() }, [fetchData])

  const filtered = useMemo(() => {
    if (!data) return []
    const q = search.trim().toLowerCase()
    return data.products.filter((p) => (abcFilter === 'all' || p.abc === abcFilter) && (!q || p.title.toLowerCase().includes(q) || p.category.toLowerCase().includes(q)))
  }, [data, abcFilter, search])

  const header = (
    <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h2 className="flex items-center gap-2 text-xl font-bold sm:text-2xl">
          <ScanSearch className="h-5 w-5 text-cyan-500" aria-hidden />
          Radiografía: ¿qué conviene comprar?
        </h2>
        <p className="text-sm text-muted-foreground">
          Ventas del rango elegido arriba · el stock es el de hoy · solo lo ve el administrador
        </p>
      </div>
      <Link href="/admin/finanzas?tab=inventario" className="text-sm text-cyan-600 hover:underline dark:text-cyan-400">
        Plata quieta, rotación y categorías → Finanzas · Inventario
      </Link>
    </div>
  )

  if (loading && !data) {
    return (
      <section className="space-y-4" aria-busy>
        {header}
        <div className="flex h-40 items-center justify-center rounded-xl border bg-card"><Loader2 className="h-8 w-8 animate-spin text-muted-foreground" /></div>
      </section>
    )
  }
  if (loadError) {
    return (
      <section className="space-y-4">
        {header}
        <div className="flex flex-col items-center gap-3 rounded-xl border bg-card p-8 text-center">
          <p className="text-sm text-muted-foreground">{loadError}</p>
          <Button variant="outline" className="rounded-lg" onClick={fetchData}>Reintentar</Button>
        </div>
      </section>
    )
  }
  if (!data) return null

  const t = data.totals
  const rows = showAll ? filtered : filtered.slice(0, 30)
  const stockText = (p: RxProductRow) => (p.deleted ? 'borrado' : `stock ${units(p.stock || 0)}`)

  return (
    <section className={`space-y-4 sm:space-y-6 ${loading ? 'opacity-60 transition-opacity' : ''}`} aria-busy={loading}>
      {header}

      {t.productsSold === 0 ? (
        <div className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
          No hay ventas de productos del catálogo en el rango elegido.
        </div>
      ) : (
        <>
          {/* ABC */}
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            {data.abc.map((c) => (
              <button
                key={c.abc}
                type="button"
                onClick={() => { setAbcFilter(abcFilter === c.abc ? 'all' : c.abc); setShowAll(false) }}
                aria-pressed={abcFilter === c.abc}
                className={`rounded-xl border bg-card p-3 text-left transition-colors hover:bg-accent sm:p-4 ${abcFilter === c.abc ? 'ring-2 ring-cyan-500' : ''}`}
              >
                <p className="flex items-center gap-2 text-sm text-muted-foreground"><AbcBadge abc={c.abc} /> Clase {c.abc}</p>
                <p className="text-lg font-bold sm:text-2xl">{c.products} {c.products === 1 ? 'producto' : 'productos'}</p>
                <p className="text-xs text-muted-foreground">{formatPct(c.share)} de la venta · {formatPrice(c.sales)}</p>
                <p className="mt-1 text-xs text-muted-foreground">{ABC_HINT[c.abc]}</p>
              </button>
            ))}
            <div className="rounded-xl border bg-card p-3 sm:p-4">
              <p className="text-sm text-muted-foreground">Margen de la tienda</p>
              <p className="text-lg font-bold sm:text-2xl">{formatPct(t.catalogMargin)}</p>
              <p className="text-xs text-muted-foreground">Ganancia {formatPrice(t.catalogProfit)} sobre {formatPrice(t.catalogSales)} de catálogo</p>
              {t.offCatalogUnits > 0 && (
                <p className="mt-1 text-xs text-muted-foreground">Fuera de catálogo (no entra al ABC): {formatPrice(t.offCatalogSales)} · {units(t.offCatalogUnits)} und.</p>
              )}
            </div>
          </div>

          {/* Alertas */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <AlertList
              title="Agotados importantes"
              hint="Productos A o B que hoy están en 0: cada día así es venta perdida. Reponer primero."
              items={data.soldOut}
              empty="Ningún producto A o B está agotado. 👍"
              sub={(p) => `${p.category} · vendía ~${perWeek(p.perWeek)} por semana`}
              right={(p) => <><p className="font-medium">{formatPrice(p.sales)}</p><p className="text-xs text-muted-foreground">{units(p.units)} und.</p></>}
            />
            <AlertList
              title={`Por agotarse (≤ ${COVERAGE_ALERT_DAYS} días)`}
              hint="Productos A o B que, al ritmo de venta del rango, se acaban pronto. Pedir ya."
              items={data.runningOut}
              empty={`Ningún producto A o B se acaba en los próximos ${COVERAGE_ALERT_DAYS} días.`}
              sub={(p) => `${stockText(p)} · ~${perWeek(p.perWeek)} por semana`}
              right={(p) => <p className="font-medium text-amber-600 dark:text-amber-500">{coverage(p.coverageDays)}</p>}
            />
            <AlertList
              title="Tallas agotadas que se venden"
              hint="Productos A o B con stock, pero una talla que sí se vendió en el rango hoy está en 0."
              items={data.tallaSoldOut}
              empty="No hay tallas agotadas en productos A o B."
              sub={(p) => `Faltan: ${p.soldOutTallas.join(', ')} · ${stockText(p)}`}
              right={(p) => <p className="font-medium">{formatPrice(p.sales)}</p>}
            />
            <AlertList
              title="Venden mucho, dejan poco"
              hint={`Productos A o B con un margen ${Math.round(LOW_MARGIN_GAP * 100)} puntos o más por debajo del de la tienda (${formatPct(t.catalogMargin)}). Revisar precio o proveedor.`}
              items={data.lowMargin}
              empty="Ningún producto A o B tiene un margen muy por debajo del de la tienda."
              sub={(p) => `${units(p.units)} und. · ganancia ${formatPrice(p.profit)}`}
              right={(p) => <><p className="font-medium text-red-500">{formatPct(p.margin)}</p><p className="text-xs text-muted-foreground">{formatPrice(p.sales)}</p></>}
            />
          </div>

          {data.withoutCost.length > 0 && (
            <AlertList
              title="Vendidos sin costo registrado"
              hint="Tienen ventas con costo $0: su ganancia y su margen salen inflados (y la ganancia de la tienda también). Registrar el costo en Catálogo → Productos."
              items={data.withoutCost}
              empty=""
              sub={(p) => `${units(p.unitsWithoutCost)} de ${units(p.units)} und. sin costo`}
              right={(p) => <p className="font-medium">{formatPrice(p.sales)}</p>}
            />
          )}

          {/* Curva de tallas */}
          {data.tallaCurve.length > 0 && (
            <div className="rounded-xl border bg-card p-4 sm:p-6">
              <h3 className="font-semibold">Curva de tallas</h3>
              <p className="mb-3 text-xs text-muted-foreground">
                Qué parte de lo vendido (productos con tallas) es de cada talla, frente a qué parte del stock de hoy es de esa talla.
                Si una talla se vende más de lo que hay, comprar más de ella; si hay mucho más de lo que se vende, comprar menos.
              </p>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="py-2 pr-2 sm:pr-4">Talla</th>
                      <th className="py-2 pr-2 text-right sm:pr-4"><span className="sm:hidden">Vend.</span><span className="hidden sm:inline">Vendidas</span></th>
                      <th className="py-2 pr-2 text-right sm:pr-4"><span className="sm:hidden">% vend.</span><span className="hidden sm:inline">% de lo vendido</span></th>
                      <th className="py-2 pr-2 text-right sm:pr-4"><span className="sm:hidden">Stock</span><span className="hidden sm:inline">Stock hoy</span></th>
                      <th className="py-2 pr-2 text-right sm:pr-4"><span className="sm:hidden">% stock</span><span className="hidden sm:inline">% del stock</span></th>
                      <th className="py-2 text-right">Señal</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.tallaCurve.map((c) => {
                      const diff = (c.soldShare ?? 0) - (c.stockShare ?? 0)
                      const signal = c.sold === 0 ? 'Sin ventas' : diff >= 0.05 ? 'Falta' : diff <= -0.05 ? 'Sobra' : 'Bien'
                      const style = signal === 'Falta'
                        ? 'border-red-500/20 bg-red-500/10 text-red-500'
                        : signal === 'Sobra' || signal === 'Sin ventas'
                        ? 'border-amber-500/20 bg-amber-500/10 text-amber-600 dark:text-amber-500'
                        : 'border-green-500/20 bg-green-500/10 text-green-600 dark:text-green-500'
                      return (
                        <tr key={c.talla} className="border-b last:border-0">
                          <td className="py-2 pr-2 sm:pr-4 font-medium">{c.talla}</td>
                          <td className="py-2 pr-2 text-right tabular-nums sm:pr-4">{units(c.sold)}</td>
                          <td className="py-2 pr-2 text-right tabular-nums sm:pr-4">{formatPct(c.soldShare, 0)}</td>
                          <td className="py-2 pr-2 text-right tabular-nums sm:pr-4">{units(c.stock)}</td>
                          <td className="py-2 pr-2 text-right tabular-nums sm:pr-4">{formatPct(c.stockShare, 0)}</td>
                          <td className="py-2 text-right"><span className={`rounded-full border px-2 py-0.5 text-xs ${style}`}>{signal}</span></td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Tabla completa */}
          <div className="rounded-xl border bg-card p-4 sm:p-6">
            <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h3 className="font-semibold">Productos por venta (ABC y margen)</h3>
                <p className="text-xs text-muted-foreground">Toca un producto con tallas para ver qué se vendió y qué queda de cada una.</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={abcFilter}
                  onChange={(e) => { setAbcFilter(e.target.value as 'all' | AbcClass); setShowAll(false) }}
                  aria-label="Clase"
                  className="rounded-lg border bg-background px-3 py-2 text-sm touch:h-11"
                >
                  <option value="all">Todas las clases</option>
                  <option value="A">Clase A</option>
                  <option value="B">Clase B</option>
                  <option value="C">Clase C</option>
                </select>
                <Input
                  value={search}
                  onChange={(e) => { setSearch(e.target.value); setShowAll(false) }}
                  placeholder="Buscar producto o categoría"
                  aria-label="Buscar producto o categoría"
                  className="w-full touch:h-11 sm:w-56"
                />
              </div>
            </div>
            {filtered.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">Ningún producto coincide con el filtro.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="table-stack w-full text-sm md:min-w-[720px]">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="py-2 pr-2">Clase</th>
                      <th className="py-2 pr-4">Producto</th>
                      <th className="py-2 pr-4 text-right">Und.</th>
                      <th className="py-2 pr-4 text-right">Venta</th>
                      <th className="py-2 pr-4 text-right">% acum.</th>
                      <th className="py-2 pr-4 text-right">Ganancia</th>
                      <th className="py-2 pr-4 text-right">Margen</th>
                      <th className="py-2 pr-4 text-right">Stock hoy</th>
                      <th className="py-2 text-right">Dura</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((p) => {
                      const expandable = p.tallas.length > 0
                      const isOpen = !!open[p.id]
                      return (
                        <Fragment key={p.id}>
                          <tr className="border-b last:border-0">
                            <td className="py-2 pr-2" data-label="Clase"><AbcBadge abc={p.abc} /></td>
                            <td className="py-2 pr-4">
                              {expandable ? (
                                <button
                                  type="button"
                                  onClick={() => setOpen((o) => ({ ...o, [p.id]: !o[p.id] }))}
                                  aria-expanded={isOpen}
                                  className="flex items-start gap-1 text-left hover:text-cyan-600 dark:hover:text-cyan-400"
                                >
                                  {isOpen ? <ChevronDown className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> : <ChevronRight className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />}
                                  <span>
                                    <span className="line-clamp-1 font-medium" title={p.title}>{p.title}</span>
                                    <span className="block text-xs text-muted-foreground">{p.category}</span>
                                  </span>
                                </button>
                              ) : (
                                <>
                                  <span className="line-clamp-1 font-medium" title={p.title}>{p.title}</span>
                                  <span className="block text-xs text-muted-foreground">{p.category}</span>
                                </>
                              )}
                            </td>
                            <td className="py-2 pr-4 text-right tabular-nums" data-label="Unidades">{units(p.units)}</td>
                            <td className="py-2 pr-4 text-right tabular-nums" data-label="Venta">{formatPrice(p.sales)}</td>
                            <td className="py-2 pr-4 text-right tabular-nums text-muted-foreground" data-label="% acumulado">{formatPct(p.cumShare, 0)}</td>
                            <td className={`py-2 pr-4 text-right tabular-nums ${p.profit < 0 ? 'text-red-500' : ''}`} data-label="Ganancia">{formatPrice(p.profit)}</td>
                            <td className="py-2 pr-4 text-right tabular-nums" data-label="Margen">
                              {formatPct(p.margin)}
                              {p.unitsWithoutCost > 0 && <span className="block text-xs text-amber-600 dark:text-amber-500">sin costo</span>}
                            </td>
                            <td className={`py-2 pr-4 text-right tabular-nums ${p.stock === 0 ? 'font-medium text-red-500' : ''}`} data-label="Stock hoy">{p.deleted ? <span className="text-xs text-muted-foreground">borrado</span> : units(p.stock || 0)}</td>
                            <td className="py-2 text-right tabular-nums" data-label="Dura">{coverage(p.coverageDays)}</td>
                          </tr>
                          {expandable && isOpen && (
                            <tr className="border-b bg-muted/40">
                              <td className="max-md:hidden" />
                              <td colSpan={8} className="py-2 pr-4">
                                <div className="flex flex-wrap gap-2">
                                  {p.tallas.map((tl) => (
                                    <span
                                      key={tl.talla}
                                      className={`rounded-lg border px-2 py-1 text-xs tabular-nums ${tl.sold > 0 && tl.stock === 0 ? 'border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400' : 'bg-background'}`}
                                    >
                                      <span className="font-semibold">{tl.talla}</span> · vendidas {units(tl.sold)} · quedan {units(tl.stock)}
                                    </span>
                                  ))}
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {filtered.length > 30 && (
              <button type="button" onClick={() => setShowAll((v) => !v)} className="mt-3 text-sm text-cyan-600 hover:underline dark:text-cyan-400">
                {showAll ? 'Ver menos' : `Ver los ${filtered.length} productos`}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  )
}
