// Radiografía del negocio — Fase 2 "Vender a la hora correcta" (docs/RADIOGRAFIA_NEGOCIO.md).
// Funciones puras: el API (/api/reports/radiografia-ventas) trae las ventas y aquí
// se calcula todo, para poder probarlo sin base de datos.
//
// Definiciones (ventas PAGADAS, mostrador y online, igual que Reportes):
//   Rango efectivo   = desde → min(hasta, hoy): los días que no han pasado no cuentan.
//   Mapa de calor    = por día de la semana y hora (Bogotá): PROMEDIO por cada vez que
//                      ese día de la semana aparece en el rango (un rango puede traer
//                      5 martes y 4 lunes; sumar sin promediar los haría ver distintos).
//   Ritmo por tipo de día = promedio de venta por día (los días sin venta cuentan con $0):
//                      inicio de mes (último día del mes y del 1 al 5), quincena (15–20) y
//                      el resto; y entre semana, sábado, domingo y festivo (el festivo
//                      manda sobre el día de la semana).
//   Comparación      = el rango efectivo contra los mismos N días inmediatamente antes, y
//                      contra las mismas fechas del año pasado (29 de febrero → 28).

export interface RvOrder {
  created_at: string
  total_cents: number
  /** Costo de lo vendido de la orden (suma de cantidad × costo unitario). */
  cost_cents: number
}

export interface RvPeriodTotals {
  from: string
  to: string
  days: number
  sales: number
  orders: number
  avgTicket: number | null
  profit: number
}

export interface RvChange {
  sales: number | null
  orders: number | null
  avgTicket: number | null
  profit: number | null
}

export interface RvWeekday {
  /** 0 = lunes … 6 = domingo. */
  weekday: number
  occurrences: number
  sales: number
  orders: number
  avgSales: number
  avgOrders: number
}

export interface RvHour {
  hour: number
  sales: number
  orders: number
  share: number | null
}

export interface RvBucket {
  key: string
  label: string
  days: number
  sales: number
  orders: number
  avgSales: number | null
  /** Contra el promedio de su grupo de referencia (resto del mes / entre semana). */
  vsBase: number | null
}

export interface RadiografiaVentas {
  current: RvPeriodTotals
  previous: RvPeriodTotals
  lastYear: RvPeriodTotals
  vsPrevious: RvChange
  vsLastYear: RvChange
  /** Horas que se muestran en el mapa (de la primera a la última con ventas). */
  hours: number[]
  /** heat[weekday][i] corresponde a hours[i]. */
  heat: Array<Array<{ sales: number; orders: number; avgSales: number; avgOrders: number }>>
  weekdays: RvWeekday[]
  hourTotals: RvHour[]
  best: {
    weekday: number | null
    hour: number | null
    weakHour: number | null
  }
  monthBuckets: RvBucket[]
  dayTypeBuckets: RvBucket[]
}

export const WEEKDAY_LABELS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']
export const WEEKDAY_SHORT = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom']

const DAY = 86_400_000

export function addDaysStr(date: string, delta: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + delta * DAY).toISOString().slice(0, 10)
}

export function daysInclusive(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY) + 1
}

/** 0 = lunes … 6 = domingo, de una fecha 'YYYY-MM-DD'. */
export function weekdayOf(date: string): number {
  return (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7
}

/** Misma fecha un año antes; el 29 de febrero pasa a 28. */
export function minusOneYear(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  const lastDay = new Date(Date.UTC(y - 1, m, 0)).getUTCDate()
  return `${y - 1}-${String(m).padStart(2, '0')}-${String(Math.min(d, lastDay)).padStart(2, '0')}`
}

function lastDayOfMonth(date: string): number {
  const [y, m] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

/** Inicio de mes (último día y 1–5), quincena (15–20) o resto. */
export function monthBucketOf(date: string): 'inicio' | 'quincena' | 'resto' {
  const d = Number(date.slice(8, 10))
  if (d <= 5 || d === lastDayOfMonth(date)) return 'inicio'
  if (d >= 15 && d <= 20) return 'quincena'
  return 'resto'
}

export function dayTypeOf(date: string, holidays: Set<string>): 'festivo' | 'domingo' | 'sabado' | 'semana' {
  if (holidays.has(date)) return 'festivo'
  const w = weekdayOf(date)
  return w === 6 ? 'domingo' : w === 5 ? 'sabado' : 'semana'
}

const ratio = (a: number, b: number): number | null => (b ? a / b : null)
const change = (now: number, before: number): number | null => (before ? (now - before) / before : null)

export interface DatedOrder extends RvOrder {
  /** Fecha y hora en Bogotá. */
  date: string
  hour: number
}

function totals(orders: DatedOrder[], from: string, to: string): RvPeriodTotals {
  const inRange = orders.filter((o) => o.date >= from && o.date <= to)
  const sales = inRange.reduce((s, o) => s + o.total_cents, 0)
  const cost = inRange.reduce((s, o) => s + o.cost_cents, 0)
  return {
    from,
    to,
    days: daysInclusive(from, to),
    sales,
    orders: inRange.length,
    avgTicket: inRange.length ? sales / inRange.length : null,
    profit: sales - cost,
  }
}

function compare(now: RvPeriodTotals, before: RvPeriodTotals): RvChange {
  return {
    sales: change(now.sales, before.sales),
    orders: change(now.orders, before.orders),
    avgTicket: now.avgTicket !== null && before.avgTicket ? (now.avgTicket - before.avgTicket) / before.avgTicket : null,
    profit: before.profit > 0 ? (now.profit - before.profit) / before.profit : null,
  }
}

/** Rangos que hay que pedir a la base para un rango elegido. */
export function radiografiaVentasRanges(from: string, to: string, today: string) {
  const effectiveTo = to > today ? today : to
  const n = from > effectiveTo ? 1 : daysInclusive(from, effectiveTo)
  const current = { from, to: from > effectiveTo ? from : effectiveTo }
  const previous = { from: addDaysStr(from, -n), to: addDaysStr(from, -1) }
  const lastYear = { from: minusOneYear(current.from), to: minusOneYear(current.to) }
  return { current, previous, lastYear }
}

export function buildRadiografiaVentas(input: {
  /** Órdenes del rango elegido, con su fecha/hora de Bogotá. */
  orders: DatedOrder[]
  /** Órdenes de cada periodo de comparación, por separado: con un rango largo el
   * periodo anterior y el del año pasado se cruzan, y mezclarlos contaría doble. */
  previousOrders: DatedOrder[]
  lastYearOrders: DatedOrder[]
  from: string
  to: string
  today: string
  holidays: Set<string>
}): RadiografiaVentas {
  const { orders, holidays } = input
  const ranges = radiografiaVentasRanges(input.from, input.to, input.today)
  const cur = ranges.current

  const current = totals(orders, cur.from, cur.to)
  const previous = totals(input.previousOrders, ranges.previous.from, ranges.previous.to)
  const lastYear = totals(input.lastYearOrders, ranges.lastYear.from, ranges.lastYear.to)

  const curOrders = orders.filter((o) => o.date >= cur.from && o.date <= cur.to)

  // Días del rango (todos, con o sin venta).
  const dates: string[] = []
  for (let d = cur.from; d <= cur.to; d = addDaysStr(d, 1)) dates.push(d)
  const occurrences = Array(7).fill(0) as number[]
  for (const d of dates) occurrences[weekdayOf(d)]++

  // Mapa de calor 7 × 24.
  const grid = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => ({ sales: 0, orders: 0 })))
  const byDate = new Map<string, { sales: number; orders: number }>()
  for (const o of curOrders) {
    const cell = grid[weekdayOf(o.date)][o.hour]
    cell.sales += o.total_cents
    cell.orders += 1
    const day = byDate.get(o.date) || { sales: 0, orders: 0 }
    day.sales += o.total_cents
    day.orders += 1
    byDate.set(o.date, day)
  }

  const hourTotals: RvHour[] = Array.from({ length: 24 }, (_, h) => {
    let sales = 0
    let ordersN = 0
    for (let w = 0; w < 7; w++) { sales += grid[w][h].sales; ordersN += grid[w][h].orders }
    return { hour: h, sales, orders: ordersN, share: ratio(sales, current.sales) }
  })
  const withSales = hourTotals.filter((h) => h.orders > 0).map((h) => h.hour)
  const firstHour = withSales.length ? Math.min(...withSales) : 9
  const lastHour = withSales.length ? Math.max(...withSales) : 19
  const hours: number[] = []
  for (let h = firstHour; h <= lastHour; h++) hours.push(h)

  const heat = grid.map((row, w) =>
    hours.map((h) => ({
      sales: row[h].sales,
      orders: row[h].orders,
      avgSales: occurrences[w] ? row[h].sales / occurrences[w] : 0,
      avgOrders: occurrences[w] ? row[h].orders / occurrences[w] : 0,
    }))
  )

  const weekdays: RvWeekday[] = grid.map((row, w) => {
    const sales = row.reduce((s, c) => s + c.sales, 0)
    const ordersN = row.reduce((s, c) => s + c.orders, 0)
    return {
      weekday: w,
      occurrences: occurrences[w],
      sales,
      orders: ordersN,
      avgSales: occurrences[w] ? sales / occurrences[w] : 0,
      avgOrders: occurrences[w] ? ordersN / occurrences[w] : 0,
    }
  })

  const withDays = weekdays.filter((w) => w.occurrences > 0 && w.sales > 0)
  const bestWeekday = withDays.length ? withDays.reduce((a, b) => (b.avgSales > a.avgSales ? b : a)).weekday : null
  const sold = hourTotals.filter((h) => h.orders > 0)
  const bestHour = sold.length ? sold.reduce((a, b) => (b.sales > a.sales ? b : a)).hour : null
  // Hora más floja DENTRO del horario con ventas (sin contar la primera y la última,
  // que suelen ser apertura y cierre a medias), solo si hay al menos 4 horas.
  let weakHour: number | null = null
  // Sin ventas el horario es uno por defecto: ahí no hay hora floja que decir.
  if (withSales.length > 0 && hours.length >= 4) {
    const inner = hours.slice(1, -1).map((h) => hourTotals[h])
    weakHour = inner.reduce((a, b) => (b.sales < a.sales ? b : a)).hour
  }

  const bucketize = (
    defs: Array<{ key: string; label: string }>,
    keyOf: (d: string) => string,
    baseKey: string
  ): RvBucket[] => {
    const acc = new Map(defs.map((d) => [d.key, { days: 0, sales: 0, orders: 0 }]))
    for (const d of dates) {
      const a = acc.get(keyOf(d))!
      a.days += 1
      const s = byDate.get(d)
      if (s) { a.sales += s.sales; a.orders += s.orders }
    }
    const base = acc.get(baseKey)!
    const baseAvg = base.days ? base.sales / base.days : null
    return defs.map((d) => {
      const a = acc.get(d.key)!
      const avgSales = a.days ? a.sales / a.days : null
      return {
        key: d.key,
        label: d.label,
        days: a.days,
        sales: a.sales,
        orders: a.orders,
        avgSales,
        vsBase: d.key === baseKey || avgSales === null || !baseAvg ? null : (avgSales - baseAvg) / baseAvg,
      }
    })
  }

  const monthBuckets = bucketize(
    [
      { key: 'inicio', label: 'Inicio de mes (último día y 1 al 5)' },
      { key: 'quincena', label: 'Quincena (15 al 20)' },
      { key: 'resto', label: 'Resto del mes' },
    ],
    monthBucketOf,
    'resto'
  )
  const dayTypeBuckets = bucketize(
    [
      { key: 'semana', label: 'Lunes a viernes' },
      { key: 'sabado', label: 'Sábado' },
      { key: 'domingo', label: 'Domingo' },
      { key: 'festivo', label: 'Festivo' },
    ],
    (d) => dayTypeOf(d, holidays),
    'semana'
  )

  return {
    current,
    previous,
    lastYear,
    vsPrevious: compare(current, previous),
    vsLastYear: compare(current, lastYear),
    hours,
    heat,
    weekdays,
    hourTotals: hourTotals.filter((h) => hours.includes(h.hour)),
    best: { weekday: bestWeekday, hour: bestHour, weakHour },
    monthBuckets,
    dayTypeBuckets,
  }
}
