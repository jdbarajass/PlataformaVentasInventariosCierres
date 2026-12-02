import { describe, it, expect } from 'vitest'
import {
  buildRadiografiaVentas, radiografiaVentasRanges, weekdayOf, minusOneYear, monthBucketOf, dayTypeOf,
  daysInclusive, addDaysStr, type DatedOrder,
} from '@/lib/reports/radiografia-ventas'

// Radiografía del negocio, Fase 2 (docs/RADIOGRAFIA_NEGOCIO.md).

const o = (date: string, hour: number, total: number, cost = 0): DatedOrder => ({
  created_at: `${date}T${String(hour).padStart(2, '0')}:00:00-05:00`, date, hour, total_cents: total, cost_cents: cost,
})

describe('fechas', () => {
  it('día de la semana (0 = lunes)', () => {
    expect(weekdayOf('2026-11-30')).toBe(0) // lunes
    expect(weekdayOf('2026-12-05')).toBe(5) // sábado
    expect(weekdayOf('2026-12-06')).toBe(6) // domingo
  })
  it('un año antes; 29 de febrero → 28', () => {
    expect(minusOneYear('2026-11-15')).toBe('2025-11-15')
    expect(minusOneYear('2028-02-29')).toBe('2027-02-28')
  })
  it('partes del mes', () => {
    expect(monthBucketOf('2026-11-01')).toBe('inicio')
    expect(monthBucketOf('2026-11-05')).toBe('inicio')
    expect(monthBucketOf('2026-11-30')).toBe('inicio') // último día de noviembre
    expect(monthBucketOf('2026-12-30')).toBe('resto') // diciembre tiene 31
    expect(monthBucketOf('2026-12-31')).toBe('inicio')
    expect(monthBucketOf('2026-11-15')).toBe('quincena')
    expect(monthBucketOf('2026-11-20')).toBe('quincena')
    expect(monthBucketOf('2026-11-21')).toBe('resto')
    expect(monthBucketOf('2026-02-28')).toBe('inicio')
  })
  it('tipo de día: el festivo manda', () => {
    const h = new Set(['2026-12-08'])
    expect(dayTypeOf('2026-12-08', h)).toBe('festivo') // martes festivo
    expect(dayTypeOf('2026-12-09', h)).toBe('semana')
    expect(dayTypeOf('2026-12-05', h)).toBe('sabado')
    expect(dayTypeOf('2026-12-06', h)).toBe('domingo')
  })
  it('rangos de comparación', () => {
    const r = radiografiaVentasRanges('2026-11-01', '2026-11-30', '2026-12-02')
    expect(r.current).toEqual({ from: '2026-11-01', to: '2026-11-30' })
    expect(r.previous).toEqual({ from: '2026-10-02', to: '2026-10-31' })
    expect(r.lastYear).toEqual({ from: '2025-11-01', to: '2025-11-30' })
    // Rango que llega al futuro: se corta en hoy y el anterior tiene el mismo largo.
    const f = radiografiaVentasRanges('2026-12-01', '2026-12-31', '2026-12-02')
    expect(f.current).toEqual({ from: '2026-12-01', to: '2026-12-02' })
    expect(f.previous).toEqual({ from: '2026-11-29', to: '2026-11-30' })
    expect(daysInclusive(f.previous.from, f.previous.to)).toBe(2)
    // Rango entero en el futuro: un día, sin ventas posibles.
    const z = radiografiaVentasRanges('2027-01-10', '2027-01-20', '2026-12-02')
    expect(z.current).toEqual({ from: '2027-01-10', to: '2027-01-10' })
    expect(addDaysStr('2026-12-31', 1)).toBe('2027-01-01')
  })
})

// Semana del lunes 30-nov al domingo 13-dic de 2026 (2 de cada día), hoy 13-dic.
// Festivo: martes 8-dic.
const holidays = new Set(['2026-12-08'])
const orders: DatedOrder[] = [
  o('2026-11-30', 10, 100_000, 60_000), // lunes, inicio de mes (último día de nov)
  o('2026-11-30', 10, 50_000, 30_000),
  o('2026-12-07', 16, 30_000, 10_000), // lunes
  o('2026-12-05', 11, 400_000, 200_000), // sábado, inicio
  o('2026-12-12', 11, 200_000, 100_000), // sábado
  o('2026-12-08', 15, 90_000, 40_000), // martes festivo
  o('2026-12-02', 13, 20_000, 10_000), // miércoles, inicio
]
const previous: DatedOrder[] = [o('2026-11-20', 11, 500_000, 250_000)]
const lastYear: DatedOrder[] = [o('2025-12-01', 11, 222_500, 100_000), o('2025-12-10', 12, 222_500, 100_000)]

const r = buildRadiografiaVentas({
  orders, previousOrders: previous, lastYearOrders: lastYear, from: '2026-11-30', to: '2026-12-13', today: '2026-12-13', holidays,
})

describe('buildRadiografiaVentas', () => {
  it('totales y comparación', () => {
    expect(r.current).toMatchObject({ from: '2026-11-30', to: '2026-12-13', days: 14, sales: 890_000, orders: 7, profit: 890_000 - 450_000 })
    expect(r.current.avgTicket).toBeCloseTo(890_000 / 7)
    expect(r.previous).toMatchObject({ from: '2026-11-16', to: '2026-11-29', sales: 500_000, orders: 1 })
    expect(r.vsPrevious.sales).toBeCloseTo(0.78)
    expect(r.vsPrevious.orders).toBeCloseTo(6)
    expect(r.lastYear).toMatchObject({ from: '2025-11-30', to: '2025-12-13', sales: 445_000, orders: 2, profit: 245_000 })
    expect(r.vsLastYear.sales).toBeCloseTo(1)
    expect(r.vsLastYear.profit).toBeCloseTo(440_000 / 245_000 - 1)
  })

  it('las listas de comparación se filtran por su rango (lo de fuera no cuenta)', () => {
    const x = buildRadiografiaVentas({
      orders, previousOrders: [...previous, o('2026-12-01', 10, 999_999)], lastYearOrders: [], from: '2026-11-30', to: '2026-12-13', today: '2026-12-13', holidays,
    })
    expect(x.previous.sales).toBe(500_000)
    expect(x.vsLastYear.sales).toBeNull()
    expect(x.vsLastYear.profit).toBeNull()
  })

  it('mapa de calor: horas de la primera a la última con ventas y promedio por día de la semana', () => {
    expect(r.hours).toEqual([10, 11, 12, 13, 14, 15, 16])
    const lunes10 = r.heat[0][0]
    expect(lunes10).toMatchObject({ sales: 150_000, orders: 2, avgSales: 75_000, avgOrders: 1 })
    const sabado11 = r.heat[5][1]
    expect(sabado11).toMatchObject({ sales: 600_000, orders: 2, avgSales: 300_000 })
    // Suma del mapa = total del rango
    expect(r.heat.flat().reduce((s, c) => s + c.sales, 0)).toBe(890_000)
  })

  it('días de la semana, mejor día y horas', () => {
    expect(r.weekdays.map((w) => w.occurrences)).toEqual([2, 2, 2, 2, 2, 2, 2])
    expect(r.weekdays[0]).toMatchObject({ sales: 180_000, orders: 3, avgSales: 90_000 })
    expect(r.best.weekday).toBe(5) // sábado
    expect(r.best.hour).toBe(11)
    // Hora floja: entre 11 y 15 (sin la primera ni la última), la de menos venta: 12 o 14 en $0
    expect([12, 14]).toContain(r.best.weakHour)
    expect(r.hourTotals.find((h) => h.hour === 11)!.share).toBeCloseTo(600_000 / 890_000)
  })

  it('efecto quincena: promedio por día contando los días sin venta', () => {
    const b = Object.fromEntries(r.monthBuckets.map((x) => [x.key, x]))
    // inicio: 30-nov, 1..5-dic = 6 días; venta 150.000 + 400.000 + 20.000
    expect(b.inicio).toMatchObject({ days: 6, sales: 570_000, orders: 4 })
    expect(b.inicio.avgSales).toBeCloseTo(95_000)
    expect(b.quincena.days).toBe(0)
    expect(b.quincena.avgSales).toBeNull()
    // resto: 6..13-dic = 8 días; 30.000 + 200.000 + 90.000
    expect(b.resto).toMatchObject({ days: 8, sales: 320_000 })
    expect(b.resto.vsBase).toBeNull()
    expect(b.inicio.vsBase).toBeCloseTo(95_000 / 40_000 - 1)
  })

  it('tipos de día: festivo aparte', () => {
    const b = Object.fromEntries(r.dayTypeBuckets.map((x) => [x.key, x]))
    // lun-vie = 10 días, menos el martes festivo = 9; venta 150.000 + 30.000 + 20.000
    expect(b.semana).toMatchObject({ days: 9, sales: 200_000 })
    expect(b.festivo).toMatchObject({ days: 1, sales: 90_000, avgSales: 90_000 })
    expect(b.sabado).toMatchObject({ days: 2, sales: 600_000, avgSales: 300_000 })
    expect(b.domingo).toMatchObject({ days: 2, sales: 0, avgSales: 0 })
    expect(b.festivo.vsBase).toBeCloseTo(90_000 / (200_000 / 9) - 1)
  })

  it('sin ventas', () => {
    const e = buildRadiografiaVentas({ orders: [], previousOrders: [], lastYearOrders: [], from: '2026-12-01', to: '2026-12-07', today: '2026-12-13', holidays })
    expect(e.current.sales).toBe(0)
    expect(e.current.avgTicket).toBeNull()
    expect(e.best).toEqual({ weekday: null, hour: null, weakHour: null })
    expect(e.hours.length).toBeGreaterThan(0)
    expect(e.vsPrevious.sales).toBeNull()
    expect(e.monthBuckets.find((b) => b.key === 'inicio')!.vsBase).toBeNull()
  })
})
