'use client'

import { useState, useEffect } from 'react'
import { Calendar, Plus, Download, Check, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { formatPrice, formatDate } from '@/lib/utils'
import { supabaseBrowser as supabase, withTimeout } from '@/lib/supabase-browser'
import { bogotaDateStr, bogotaDayRange } from '@/lib/bogota-time'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import { useAuth } from '@/lib/auth-context'
import { DailyClosure, Inserts } from '@/types/database'
import { cajaPorMetodo } from '@/lib/finance/caja-por-metodo'

const methodLabels: Record<string, string> = {
  cash: 'Efectivo', transfer: 'Transferencia', wallet: 'Billetera',
  nequi: 'Nequi', nu: 'NU', qr: 'QR/Bancolombia', daviplata: 'Daviplata',
  addi: 'Addi', card: 'Datáfono', sistecredito: 'SisteCrédito', other: 'Otro',
}

// Comparación en vivo, mientras se escribe, entre el efectivo contado y lo
// que el sistema esperaba — el corazón del arqueo físico (Fase 4 del plan
// de mejoras, docs/UNIFICACION_YJBMOTOCOM.md sección 80.7). El signo real
// se calcula y se guarda en el servidor recién al enviar el formulario;
// esto es solo una vista previa para que quien cuenta la caja vea el
// desfase antes de guardar.
function CashDifferenceHint({ counted, expected }: { counted: number; expected: number }) {
  const diff = counted - expected
  if (diff === 0) {
    return <p className="mt-1.5 text-xs font-medium text-green-600">Cuadra exacto con lo esperado.</p>
  }
  const faltante = diff < 0
  return (
    <p className={`mt-1.5 text-xs font-medium ${faltante ? 'text-red-600' : 'text-amber-600'}`}>
      {faltante ? 'Faltante' : 'Sobrante'}: {formatPrice(Math.abs(diff))}
    </p>
  )
}

export default function DailyClosuresPage() {
  const [closures, setClosures] = useState<DailyClosure[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [formData, setFormData] = useState({
    // "Hoy" en hora de Bogotá, no la fecha UTC de `toISOString()` — de 7pm
    // a medianoche en Colombia, la fecha UTC ya es el día siguiente.
    date: bogotaDateStr(new Date()),
    cash_amount: '',
    card_amount: '',
    transfer_amount: '',
    wallet_amount: '',
    other_amount: '',
    notes: '',
  })

  // Total esperado según Ventas de mostrador de ese día (Mi Cuadre) — para
  // reconciliar el conteo manual contra lo que el sistema ya calculó, en
  // vez de que Cierres y Mi Cuadre queden como dos números sin relación
  // (mejora de la Fase 5, propuesta A.5).
  const { session } = useAuth()
  const [expectedTotal, setExpectedTotal] = useState<number | null>(null)
  const [expectedByMethod, setExpectedByMethod] = useState<Record<string, number>>({})
  // Gastos del día que salieron de la cuenta de efectivo (con la misma regla
  // de Ventas del Día, lib/finance/caja-por-metodo.ts): se restan del
  // efectivo esperado, porque esa plata ya no está en la caja al contar.
  const [cashExpenses, setCashExpenses] = useState(0)
  const [loadingExpected, setLoadingExpected] = useState(false)
  // Fecha con la que se calcula el esperado: se asienta medio segundo después
  // de dejar de digitar. Mientras no coincida con la del formulario (o se
  // esté calculando), el esperado en pantalla no es el de esa fecha: se
  // muestra "Calculando…" y no se deja guardar, porque el cierre guarda una
  // foto del efectivo esperado (cash_expected_cents).
  const expectedDate = useDebouncedValue(formData.date)
  // false si la última consulta falló: no se deja guardar con un esperado viejo.
  const [expectedLoaded, setExpectedLoaded] = useState(false)
  const expectedPending = loadingExpected || !expectedLoaded || expectedDate !== formData.date
  // Efectivo que debería haber en la caja: ventas en efectivo − gastos pagados en efectivo.
  const cashSales = expectedByMethod.cash ?? 0
  const cashExpected = cashSales - cashExpenses

  useEffect(() => {
    fetchClosures()
  }, [])

  useEffect(() => {
    // Si la fecha cambia antes de que responda (fecha digitada a mano pasa
    // por fechas intermedias), se descarta esta respuesta para no precargar
    // el total esperado de otro día.
    let cancelled = false
    const fetchExpected = async () => {
      if (!showForm || !session?.access_token) return
      setLoadingExpected(true)
      setExpectedLoaded(false)
      try {
        const { from, to } = bogotaDayRange(expectedDate)
        const headers = { Authorization: `Bearer ${session.access_token}` }
        const [res, resExp, resAcc] = await Promise.all([
          fetch(`/api/pos/sales?from=${from}&to=${to}`, { headers }),
          // Los mismos gastos de Ventas del Día (sin los anotados en Finanzas, migración 00076).
          fetch(`/api/operating-expenses?from=${expectedDate}&to=${expectedDate}&daily_sales=1`, { headers }),
          fetch('/api/accounts', { headers }),
        ])
        // Sin gastos o cuentas no se puede saber cuánto efectivo salió: mejor
        // no dejar guardar que guardar un esperado sin descontarlos.
        if (!res.ok || !resExp.ok || !resAcc.ok) return
        const [{ data }, { data: expenses }, { data: accounts }] = await Promise.all([res.json(), resExp.json(), resAcc.json()])
        if (cancelled) return
        const sales = (data || []).filter((s: any) => s.status !== 'cancelled')
        const total = sales.reduce((sum: number, s: any) => sum + s.total_cents, 0)
        const byMethod: Record<string, number> = {}
        sales.forEach((s: any) => {
          ;(s.payments || []).forEach((p: any) => {
            byMethod[p.method] = (byMethod[p.method] || 0) + p.amount_cents
          })
        })
        const caja = cajaPorMetodo(byMethod, expenses || [], accounts || [])
        setExpectedTotal(total)
        setExpectedByMethod(byMethod)
        setCashExpenses(caja.rows.find((r) => r.key === 'cash')?.gastosCents ?? 0)
        setExpectedLoaded(true)
      } catch (error) {
        console.error('Error fetching expected total:', error)
      } finally {
        if (!cancelled) setLoadingExpected(false)
      }
    }
    fetchExpected()
    return () => { cancelled = true }
  }, [showForm, expectedDate, session?.access_token])

  // Envuelto en un límite de tiempo: supabaseBrowser puede colgarse
  // indefinidamente al refrescar la sesión tras un rato de inactividad de
  // la pestaña (ver comentario en lib/supabase-browser.ts).
  const fetchClosures = async () => {
    setIsLoading(true)
    setLoadError(null)
    try {
      const { data } = await withTimeout(
        supabase.from('daily_closures').select('*').order('date', { ascending: false }).limit(30),
        12000,
        'Cierres'
      )
      setClosures(data || [])
    } catch (error) {
      console.error('Error loading cierres:', error)
      setLoadError('No se pudo cargar los cierres. Puede ser un problema temporal de la sesión — intenta de nuevo.')
    } finally {
      setIsLoading(false)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    // El esperado aún no corresponde a la fecha elegida (ver expectedPending).
    if (expectedPending) return

    const cash = parseInt(formData.cash_amount || '0') * 100
    const card = parseInt(formData.card_amount || '0') * 100
    const transfer = parseInt(formData.transfer_amount || '0') * 100
    const wallet = parseInt(formData.wallet_amount || '0') * 100
    const other = parseInt(formData.other_amount || '0') * 100
    const total = cash + card + transfer + wallet + other

    // Foto de lo esperado en el momento de registrar el cierre, para poder
    // comparar el conteo físico contra lo que el sistema calculó ese día.
    // (cashExpected ya descuenta los gastos pagados en efectivo ese día.)
    const cashDifference = cash - cashExpected

    const insertData: Inserts<'daily_closures'> = {
      date: formData.date,
      cash_amount_cents: cash,
      cash_expected_cents: cashExpected,
      cash_difference_cents: cashDifference,
      card_amount_cents: card,
      transfer_amount_cents: transfer,
      wallet_amount_cents: wallet,
      other_amount_cents: other,
      total_amount_cents: total,
      notes: formData.notes,
    }
    const { error } = await (supabase.from('daily_closures') as any).insert(insertData)

    if (!error) {
      setShowForm(false)
      setFormData({
        date: bogotaDateStr(new Date()),
        cash_amount: '',
        card_amount: '',
        transfer_amount: '',
        wallet_amount: '',
        other_amount: '',
        notes: '',
      })
      fetchClosures()
    }
  }

  const exportCSV = () => {
    const headers = ['Fecha', 'Efectivo contado', 'Efectivo esperado', 'Diferencia', 'Tarjeta', 'Transferencia', 'Wallet', 'Otros', 'Total', 'Verificado', 'Notas']
    const rows = closures.map((c) => [
      c.date,
      c.cash_amount_cents / 100,
      c.cash_expected_cents !== null ? c.cash_expected_cents / 100 : '',
      c.cash_difference_cents !== null ? c.cash_difference_cents / 100 : '',
      c.card_amount_cents / 100,
      c.transfer_amount_cents / 100,
      c.wallet_amount_cents / 100,
      c.other_amount_cents / 100,
      c.total_amount_cents / 100,
      c.verified ? 'Si' : 'No',
      c.notes || '',
    ])

    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n')
    const blob = new Blob([csv], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `cierres-${bogotaDateStr(new Date())}.csv`
    a.click()
  }

  return (
    <div className="space-y-6">
      {/* Header — < lg: título arriba y botones debajo (móvil, Fase 6a) */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between lg:gap-0">
        <div>
          <h1 className="text-2xl font-bold sm:text-3xl">Cierres Diarios</h1>
          <p className="text-sm text-muted-foreground sm:text-base">
            Arqueo físico de caja: cuenta el efectivo real y compáralo con lo que el sistema esperaba
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={exportCSV} className="touch:h-11 max-sm:flex-1">
            <Download className="mr-2 h-4 w-4" />
            Exportar CSV
          </Button>
          <Button onClick={() => setShowForm(!showForm)} className="touch:h-11 max-sm:flex-1">
            <Plus className="mr-2 h-4 w-4" />
            Nuevo Arqueo
          </Button>
        </div>
      </div>

      {loadError && (
        <div className="flex flex-col items-center gap-3 rounded-xl border bg-card p-6 text-center">
          <p className="text-sm text-muted-foreground">{loadError}</p>
          <Button variant="outline" className="rounded-lg" onClick={fetchClosures}>
            Reintentar
          </Button>
        </div>
      )}

      {/* Form */}
      {showForm && (
        <Card>
          <CardHeader>
            <CardTitle>Registrar Arqueo del Día</CardTitle>
          </CardHeader>
          <CardContent>
            {/* Total esperado según Ventas de mostrador (Mi Cuadre) de ese
                día — para reconciliar el conteo manual, no reemplazarlo. */}
            <div className="mb-4 rounded-xl border border-dashed bg-muted/30 p-4">
              <p className="text-sm font-medium">Total esperado según Ventas de mostrador</p>
              {!loadingExpected && !expectedLoaded && expectedDate === formData.date ? (
                <p className="mt-1 text-sm text-red-600">
                  No se pudo calcular lo esperado (ventas, gastos o cuentas). Cierra el formulario y ábrelo de nuevo.
                </p>
              ) : expectedPending ? (
                <p className="mt-1 text-sm text-muted-foreground">Calculando…</p>
              ) : expectedTotal !== null ? (
                <>
                  <p className="mt-1 text-xl font-bold text-primary">{formatPrice(expectedTotal)}</p>
                  {Object.keys(expectedByMethod).length > 0 && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {Object.entries(expectedByMethod)
                        .map(([m, cents]) => `${methodLabels[m] || m}: ${formatPrice(cents)}`)
                        .join(' · ')}
                    </p>
                  )}
                  {cashExpenses > 0 && (
                    <div className="mt-2 rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-400">
                      <p className="text-xs">
                        Ventas en efectivo {formatPrice(cashSales)} − gastos pagados en efectivo {formatPrice(cashExpenses)}
                      </p>
                      <p className="font-semibold">Efectivo esperado en caja: {cashExpected < 0 ? '−' : ''}{formatPrice(Math.abs(cashExpected))}</p>
                    </div>
                  )}
                </>
              ) : (
                <p className="mt-1 text-sm text-muted-foreground">Sin ventas de mostrador registradas ese día.</p>
              )}
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <div>
                  <label className="mb-2 block text-sm font-medium">Fecha</label>
                  <Input
                    type="date"
                    value={formData.date}
                    onChange={(e) =>
                      setFormData({ ...formData, date: e.target.value })
                    }
                    required
                  />
                </div>
                <div>
                  <label className="mb-2 block text-sm font-medium">
                    Efectivo contado en caja (COP)
                  </label>
                  <Input
                    type="number"
                    placeholder="0"
                    value={formData.cash_amount}
                    onChange={(e) =>
                      setFormData({ ...formData, cash_amount: e.target.value })
                    }
                  />
                  {formData.cash_amount && (
                    <CashDifferenceHint
                      counted={parseInt(formData.cash_amount || '0') * 100}
                      expected={cashExpected}
                    />
                  )}
                </div>
                <div>
                  <label className="mb-2 block text-sm font-medium">
                    Tarjeta (COP)
                  </label>
                  <Input
                    type="number"
                    placeholder="0"
                    value={formData.card_amount}
                    onChange={(e) =>
                      setFormData({ ...formData, card_amount: e.target.value })
                    }
                  />
                </div>
                <div>
                  <label className="mb-2 block text-sm font-medium">
                    Transferencia (COP)
                  </label>
                  <Input
                    type="number"
                    placeholder="0"
                    value={formData.transfer_amount}
                    onChange={(e) =>
                      setFormData({ ...formData, transfer_amount: e.target.value })
                    }
                  />
                </div>
                <div>
                  <label className="mb-2 block text-sm font-medium">
                    Nequi/Daviplata (COP)
                  </label>
                  <Input
                    type="number"
                    placeholder="0"
                    value={formData.wallet_amount}
                    onChange={(e) =>
                      setFormData({ ...formData, wallet_amount: e.target.value })
                    }
                  />
                </div>
                <div>
                  <label className="mb-2 block text-sm font-medium">
                    Otros (COP)
                  </label>
                  <Input
                    type="number"
                    placeholder="0"
                    value={formData.other_amount}
                    onChange={(e) =>
                      setFormData({ ...formData, other_amount: e.target.value })
                    }
                  />
                </div>
              </div>
              <div>
                <label className="mb-2 block text-sm font-medium">Notas</label>
                <textarea
                  className="flex min-h-[80px] w-full rounded-xl border border-input bg-background px-4 py-2 text-sm"
                  placeholder="Observaciones del dia…"
                  value={formData.notes}
                  onChange={(e) =>
                    setFormData({ ...formData, notes: e.target.value })
                  }
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setShowForm(false)}
                  className="touch:h-11"
                >
                  Cancelar
                </Button>
                <Button type="submit" className="touch:h-11" disabled={expectedPending}>Guardar Arqueo</Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {/* Closures Table */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Calendar className="h-5 w-5" />
            Historial de Cierres
          </CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="flex justify-center py-8">
              <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
            </div>
          ) : closures.length > 0 ? (
            <>
            {/* < md: cada cierre como tarjeta (la tabla tiene 8 columnas);
                mismos datos. Fase 6a. */}
            <ul className="divide-y md:hidden">
              {closures.map((closure) => (
                <li key={closure.id} className="space-y-2 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-medium">{formatDate(closure.date)}</p>
                    <Badge variant={closure.verified ? 'success' : 'warning'}>
                      {closure.verified ? (
                        <>
                          <Check className="mr-1 h-3 w-3" /> Verificado
                        </>
                      ) : (
                        'Pendiente'
                      )}
                    </Badge>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-lg font-semibold">{formatPrice(closure.total_amount_cents)}</p>
                    {closure.cash_difference_cents === null || closure.cash_difference_cents === undefined ? (
                      <span className="text-sm text-muted-foreground">Diferencia —</span>
                    ) : closure.cash_difference_cents === 0 ? (
                      <Badge variant="success">Cuadra</Badge>
                    ) : (
                      <Badge variant={closure.cash_difference_cents < 0 ? 'error' : 'warning'}>
                        {closure.cash_difference_cents < 0 ? 'Faltante' : 'Sobrante'}{' '}
                        {formatPrice(Math.abs(closure.cash_difference_cents))}
                      </Badge>
                    )}
                  </div>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                    <div className="flex justify-between gap-2"><dt className="text-muted-foreground">Efectivo</dt><dd>{formatPrice(closure.cash_amount_cents)}</dd></div>
                    <div className="flex justify-between gap-2"><dt className="text-muted-foreground">Tarjeta</dt><dd>{formatPrice(closure.card_amount_cents)}</dd></div>
                    <div className="flex justify-between gap-2"><dt className="text-muted-foreground">Transf.</dt><dd>{formatPrice(closure.transfer_amount_cents)}</dd></div>
                    <div className="flex justify-between gap-2"><dt className="text-muted-foreground">Wallet</dt><dd>{formatPrice(closure.wallet_amount_cents)}</dd></div>
                  </dl>
                </li>
              ))}
            </ul>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full">
                <thead>
                  <tr className="border-b text-left text-sm text-muted-foreground">
                    <th className="pb-4 font-medium">Fecha</th>
                    <th className="pb-4 font-medium">Efectivo contado</th>
                    <th className="pb-4 font-medium">Diferencia</th>
                    <th className="pb-4 font-medium">Tarjeta</th>
                    <th className="pb-4 font-medium">Transferencia</th>
                    <th className="pb-4 font-medium">Wallet</th>
                    <th className="pb-4 font-medium">Total</th>
                    <th className="pb-4 font-medium">Estado</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {closures.map((closure) => (
                    <tr key={closure.id}>
                      <td className="py-4 font-medium">
                        {formatDate(closure.date)}
                      </td>
                      <td className="py-4">
                        {formatPrice(closure.cash_amount_cents)}
                      </td>
                      <td className="py-4">
                        {closure.cash_difference_cents === null || closure.cash_difference_cents === undefined ? (
                          <span className="text-muted-foreground">—</span>
                        ) : closure.cash_difference_cents === 0 ? (
                          <Badge variant="success">Cuadra</Badge>
                        ) : (
                          <Badge variant={closure.cash_difference_cents < 0 ? 'error' : 'warning'}>
                            {closure.cash_difference_cents < 0 ? 'Faltante' : 'Sobrante'}{' '}
                            {formatPrice(Math.abs(closure.cash_difference_cents))}
                          </Badge>
                        )}
                      </td>
                      <td className="py-4">
                        {formatPrice(closure.card_amount_cents)}
                      </td>
                      <td className="py-4">
                        {formatPrice(closure.transfer_amount_cents)}
                      </td>
                      <td className="py-4">
                        {formatPrice(closure.wallet_amount_cents)}
                      </td>
                      <td className="py-4 font-semibold">
                        {formatPrice(closure.total_amount_cents)}
                      </td>
                      <td className="py-4">
                        <Badge variant={closure.verified ? 'success' : 'warning'}>
                          {closure.verified ? (
                            <>
                              <Check className="mr-1 h-3 w-3" /> Verificado
                            </>
                          ) : (
                            'Pendiente'
                          )}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
          ) : (
            <p className="py-8 text-center text-muted-foreground">
              No hay cierres registrados
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
