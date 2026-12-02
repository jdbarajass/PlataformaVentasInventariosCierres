'use client'

import { useCallback, useEffect, useState } from 'react'
import { Loader2, MessageCircle, Info } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useLatestRequest } from '@/lib/use-latest-request'
import { formatPrice, formatPct } from '@/lib/finance/format'
import { DORMANT_DAYS, type RadiografiaClientes, type RcCustomer, type RcPair } from '@/lib/reports/radiografia-clientes'

// Reportes → Radiografía del negocio → "Clientes y combos" (Fase 3,
// docs/RADIOGRAFIA_NEGOCIO.md). El cálculo vive en
// lib/reports/radiografia-clientes.ts y lo hace /api/reports/radiografia-clientes.
// Muestra datos de contacto de clientes: solo Admin (la página y el API lo exigen).

interface Response extends RadiografiaClientes {
  from: string
  to: string
  today: string
}

const shortDate = (d: string) =>
  new Date(`${d}T12:00:00-05:00`).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'America/Bogota' })
const phoneText = (p: string) => (p.length === 10 ? `${p.slice(0, 3)} ${p.slice(3, 6)} ${p.slice(6)}` : p)
const nameOf = (c: RcCustomer) => c.name || (c.registered ? 'Cliente registrado' : 'Cliente sin nombre')
function contactOf(c: RcCustomer): string {
  const parts: string[] = []
  if (c.phone) parts.push(phoneText(c.phone))
  if (c.cedula) parts.push(`C.C. ${c.cedula}`)
  if (c.email) parts.push(c.email)
  return parts.join(' · ') || (c.registered ? 'Cuenta en la tienda online' : '—')
}
const daysAgo = (n: number) => (n === 0 ? 'hoy' : n === 1 ? 'hace 1 día' : `hace ${n} días`)

function WhatsAppLink({ c }: { c: RcCustomer }) {
  if (!c.whatsapp) return null
  return (
    <a
      href={`https://wa.me/${c.whatsapp}`}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 rounded-lg border border-green-500/30 bg-green-500/10 px-2 py-1 text-xs font-medium text-green-600 hover:bg-green-500/20 dark:text-green-500 touch:h-10"
      aria-label={`Escribir por WhatsApp a ${nameOf(c)}`}
    >
      <MessageCircle className="h-3.5 w-3.5" aria-hidden /> WhatsApp
    </a>
  )
}

function PairList({ title, hint, pairs, empty }: { title: string; hint: string; pairs: RcPair[]; empty: string }) {
  const [all, setAll] = useState(false)
  const shown = all ? pairs : pairs.slice(0, 8)
  return (
    <div className="rounded-xl border bg-card p-4 sm:p-6">
      <h3 className="font-semibold">{title}</h3>
      <p className="mb-3 text-xs text-muted-foreground">{hint}</p>
      {pairs.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <>
          <ul className="divide-y text-sm">
            {shown.map((p) => {
              // Se cuenta desde el lado en que más pesa: "de las ventas con X, el N % llevó Y".
              const fromA = p.confAB >= p.confBA
              const base = fromA ? p.a : p.b
              const other = fromA ? p.b : p.a
              const conf = fromA ? p.confAB : p.confBA
              const baseOrders = fromA ? p.ordersA : p.ordersB
              return (
                <li key={`${p.a}|${p.b}`} className="flex items-start justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <p className="font-medium"><span className="break-words">{p.a}</span> <span className="text-muted-foreground">+</span> <span className="break-words">{p.b}</span></p>
                    <p className="text-xs text-muted-foreground">
                      De {baseOrders} {baseOrders === 1 ? 'venta' : 'ventas'} con {base}, {formatPct(conf, 0)} llevó también {other}
                    </p>
                  </div>
                  <span className="shrink-0 text-right tabular-nums">
                    <span className="font-medium">{p.together}</span>
                    <span className="block text-xs text-muted-foreground">juntas</span>
                  </span>
                </li>
              )
            })}
          </ul>
          {pairs.length > 8 && (
            <button type="button" onClick={() => setAll((v) => !v)} className="mt-2 text-sm text-cyan-600 hover:underline dark:text-cyan-400">
              {all ? 'Ver menos' : `Ver los ${pairs.length}`}
            </button>
          )}
        </>
      )}
    </div>
  )
}

export function RadiografiaClientesSection({
  accessToken, dateFrom, dateTo,
}: {
  accessToken: string | undefined
  dateFrom: string
  dateTo: string
}) {
  const [data, setData] = useState<Response | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [allDormant, setAllDormant] = useState(false)
  const beginRequest = useLatestRequest()

  const fetchData = useCallback(async () => {
    if (!accessToken) return
    const isStale = beginRequest()
    setLoading(true)
    setLoadError(null)
    try {
      const res = await fetch(`/api/reports/radiografia-clientes?from=${dateFrom}&to=${dateTo}`, { headers: { Authorization: `Bearer ${accessToken}` } })
      const json = await res.json().catch(() => null)
      if (isStale()) return
      if (!res.ok) {
        setData(null)
        setLoadError(json?.error || 'No se pudo calcular clientes y combos.')
        return
      }
      setData(json.data)
    } catch (error) {
      console.error('Error loading radiografia clientes:', error)
      if (!isStale()) setLoadError('No se pudo calcular clientes y combos. Intenta de nuevo.')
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

  const cap = data.capture
  const cu = data.customers
  const bk = data.baskets
  const lowCapture = cap.posOrders > 0 && (cap.posShare ?? 0) < 0.5
  const dormantShown = allDormant ? data.dormant : data.dormant.slice(0, 15)

  return (
    <div className={`space-y-4 sm:space-y-6 ${loading ? 'opacity-60 transition-opacity' : ''}`} aria-busy={loading}>
      <p className="text-sm text-muted-foreground">
        Ventas de {data.from > data.to ? shortDate(data.from) : `${shortDate(data.from)} – ${shortDate(data.to)}`} · para nuevos, que vuelven y dormidos se mira toda la historia
      </p>

      {/* Captura */}
      <div className="rounded-xl border bg-card p-4 sm:p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="lg:max-w-md">
            <h3 className="font-semibold">¿Se está registrando al cliente?</h3>
            <p className="mb-3 text-xs text-muted-foreground">
              Una venta de mostrador cuenta como identificada si en Registrar Venta se puso el celular, la cédula o se buscó al cliente registrado.
              Sin eso no se puede saber quién vuelve ni escribirle a quien dejó de venir.
            </p>
            <p className={`text-3xl font-bold tabular-nums ${lowCapture ? 'text-red-500' : ''}`}>{cap.posOrders ? formatPct(cap.posShare, 0) : '—'}</p>
            <p className="text-sm text-muted-foreground">
              {cap.posIdentified} de {cap.posOrders} ventas de mostrador con cliente
              {cap.onlineOrders > 0 && ` · las ${cap.onlineOrders} ventas online siempre traen el correo del cliente`}
            </p>
            {cap.importedOrders > 0 && (
              <p className="mt-1 text-xs text-muted-foreground">
                No cuenta {cap.importedOrders === 1 ? 'la venta importada' : `las ${cap.importedOrders} ventas importadas`} del software anterior (ahí no se podía registrar al cliente).
              </p>
            )}
            {lowCapture && (
              <p className="mt-3 flex gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-400">
                <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                Pidan el celular en cada venta (por ejemplo, &quot;¿a qué número le mandamos la garantía?&quot;). Con eso esta pestaña empieza a mostrar quién vuelve y a quién escribirle.
              </p>
            )}
          </div>
          {cap.bySeller.length > 0 && (
            <div className="min-w-0 lg:w-[28rem]">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="py-2 pr-3">Vendedor</th>
                    <th className="py-2 pr-3 text-right">Ventas</th>
                    <th className="py-2 pr-3 text-right">Con cliente</th>
                    <th className="py-2 text-right">%</th>
                  </tr>
                </thead>
                <tbody>
                  {cap.bySeller.map((s) => (
                    <tr key={s.seller_id || 'sin'} className="border-b last:border-0">
                      <td className="py-2 pr-3"><span className="line-clamp-1">{s.seller_name}</span></td>
                      <td className="py-2 pr-3 text-right tabular-nums">{s.orders}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{s.identified}</td>
                      <td className={`py-2 text-right tabular-nums ${(s.share ?? 0) < 0.5 ? 'text-red-500' : 'text-green-600 dark:text-green-500'}`}>{formatPct(s.share, 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Clientes */}
      {cu.totalKnown === 0 ? (
        <div className="rounded-xl border bg-card p-6 text-center text-sm text-muted-foreground">
          Todavía no hay ventas con el cliente identificado, así que no se puede saber quién vuelve ni quién dejó de venir.
          En cuanto se empiece a registrar el celular o la cédula, aquí aparecen los clientes nuevos, los que vuelven, los mejores y los dormidos.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            <div className="rounded-xl border bg-card p-3 sm:p-4">
              <p className="text-sm text-muted-foreground">Clientes en el rango</p>
              <p className="text-lg font-bold sm:text-2xl">{cu.inRange}</p>
              <p className="text-xs text-muted-foreground">{cu.totalKnown} conocidos en toda la historia</p>
            </div>
            <div className="rounded-xl border bg-card p-3 sm:p-4">
              <p className="text-sm text-muted-foreground">Nuevos</p>
              <p className="text-lg font-bold sm:text-2xl">{cu.newInRange}</p>
              <p className="text-xs text-muted-foreground">Su primera compra fue en el rango</p>
            </div>
            <div className="rounded-xl border bg-card p-3 sm:p-4">
              <p className="text-sm text-muted-foreground">Volvieron</p>
              <p className="text-lg font-bold sm:text-2xl">{cu.returningInRange}</p>
              <p className="text-xs text-muted-foreground">
                {cu.identifiedSales > 0 ? `${formatPct(cu.returningShare, 0)} de la venta con cliente identificado` : 'Ya habían comprado antes del rango'}
              </p>
            </div>
            <div className="rounded-xl border bg-card p-3 sm:p-4">
              <p className="text-sm text-muted-foreground">Cada cuánto vuelven</p>
              <p className="text-lg font-bold sm:text-2xl">{cu.avgDaysBetween === null ? '—' : `${Math.round(cu.avgDaysBetween)} días`}</p>
              <p className="text-xs text-muted-foreground">
                {cu.repeatCustomers > 0 ? `Promedio entre compras de ${cu.repeatCustomers} ${cu.repeatCustomers === 1 ? 'cliente que repite' : 'clientes que repiten'}` : 'Ningún cliente ha repetido todavía'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            {/* Mejores clientes del rango */}
            <div className="rounded-xl border bg-card p-4 sm:p-6">
              <h3 className="font-semibold">Mejores clientes del rango</h3>
              <p className="mb-3 text-xs text-muted-foreground">Por lo que compraron en el rango elegido.</p>
              {data.topCustomers.length === 0 ? (
                <p className="text-sm text-muted-foreground">Ninguna venta del rango tiene el cliente identificado.</p>
              ) : (
                <ul className="divide-y text-sm">
                  {data.topCustomers.slice(0, 10).map((c) => (
                    <li key={c.key} className="flex items-start justify-between gap-3 py-2">
                      <div className="min-w-0">
                        <p className="line-clamp-1 font-medium">{nameOf(c)}</p>
                        <p className="break-words text-xs text-muted-foreground">{contactOf(c)}</p>
                        <p className="text-xs text-muted-foreground">
                          {c.rangePurchases} {c.rangePurchases === 1 ? 'compra' : 'compras'} en el rango · {c.purchases} en total · cliente desde {shortDate(c.firstDate)}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1 text-right tabular-nums">
                        <span className="font-medium">{formatPrice(c.rangeSpent)}</span>
                        <WhatsAppLink c={c} />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Dormidos */}
            <div className="rounded-xl border bg-card p-4 sm:p-6">
              <h3 className="font-semibold">
                Clientes dormidos
                {data.dormant.length > 0 && <span className="ml-2 text-sm font-normal text-muted-foreground">({data.dormant.length})</span>}
              </h3>
              <p className="mb-3 text-xs text-muted-foreground">
                Compraron antes y llevan más de {DORMANT_DAYS} días sin volver (a hoy). Primero los que más han comprado: buenos para escribirles con una novedad o una promoción.
              </p>
              {data.dormant.length === 0 ? (
                <p className="text-sm text-muted-foreground">Ningún cliente identificado lleva más de {DORMANT_DAYS} días sin comprar.</p>
              ) : (
                <>
                  <ul className="divide-y text-sm">
                    {dormantShown.map((c) => (
                      <li key={c.key} className="flex items-start justify-between gap-3 py-2">
                        <div className="min-w-0">
                          <p className="line-clamp-1 font-medium">{nameOf(c)}</p>
                          <p className="break-words text-xs text-muted-foreground">{contactOf(c)}</p>
                          <p className="text-xs text-muted-foreground">
                            Última compra {daysAgo(c.daysSinceLast)} ({shortDate(c.lastDate)}) · {c.purchases} {c.purchases === 1 ? 'compra' : 'compras'}
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1 text-right tabular-nums">
                          <span className="font-medium">{formatPrice(c.totalSpent)}</span>
                          <WhatsAppLink c={c} />
                        </div>
                      </li>
                    ))}
                  </ul>
                  {data.dormant.length > 15 && (
                    <button type="button" onClick={() => setAllDormant((v) => !v)} className="mt-2 text-sm text-cyan-600 hover:underline dark:text-cyan-400">
                      {allDormant ? 'Ver menos' : `Ver los ${data.dormant.length}`}
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </>
      )}

      {/* Combos */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4">
        <div className="rounded-xl border bg-card p-3 sm:p-4">
          <p className="text-sm text-muted-foreground">Ventas con más de un producto</p>
          <p className="text-lg font-bold sm:text-2xl">{formatPct(bk.multiShare, 0)}</p>
          <p className="text-xs text-muted-foreground">{bk.multiProduct} de {bk.orders} ventas llevaron 2 o más productos distintos del catálogo</p>
        </div>
        <div className="rounded-xl border bg-card p-3 sm:p-4">
          <p className="text-sm text-muted-foreground">Unidades por venta</p>
          <p className="text-lg font-bold sm:text-2xl">{bk.avgUnits === null ? '—' : bk.avgUnits.toLocaleString('es-CO', { maximumFractionDigits: 1 })}</p>
          <p className="text-xs text-muted-foreground">Promedio, contando todo lo vendido (también fuera de catálogo)</p>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <PairList
          title="Categorías que se compran juntas"
          hint="En cuántas ventas del rango aparecen las dos. Sirve para ubicar los productos cerca y para que el vendedor ofrezca el complemento."
          pairs={bk.categoryPairs}
          empty="En el rango no hay dos categorías que se hayan comprado juntas al menos 2 veces."
        />
        <PairList
          title="Productos que se compran juntos"
          hint="Pares que se repiten al menos 2 veces en el rango. Buenos candidatos para armar combos."
          pairs={bk.productPairs}
          empty="En el rango no hay dos productos que se hayan comprado juntos al menos 2 veces. Prueba con un rango más largo."
        />
      </div>
    </div>
  )
}
