// Radiografía del negocio — Fase 1 "Comprar mejor" (docs/RADIOGRAFIA_NEGOCIO.md).
// Funciones puras: el API (/api/reports/radiografia) trae los datos y aquí se
// calcula todo, para poder probarlo sin base de datos.
//
// Definiciones (todas sobre las ventas PAGADAS del rango elegido en Reportes):
//   Venta del producto  = suma de total_cents de sus ítems (ya con descuento).
//   Costo               = cantidad × costo unitario guardado en el ítem.
//   ABC (Pareto)        = productos ordenados por venta; A hasta el 80 % acumulado
//                         (incluye el que cruza el 80 %), B hasta el 95 %, C el resto.
//   Agotado importante  = producto A o B, vivo (no borrado), con stock de hoy en 0.
//   Talla agotada       = producto A o B con stock, pero una talla que SÍ se vendió
//                         en el rango hoy está en 0.
//   Por agotarse        = producto A o B con stock que, al ritmo del rango, dura
//                         ≤ COVERAGE_ALERT_DAYS días.
//   Vende mucho, deja poco = producto A o B cuyo margen está al menos
//                         LOW_MARGIN_GAP puntos por debajo del margen de la tienda.
//   Sin costo           = producto vendido con costo 0 en algún ítem: su margen sale
//                         inflado (100 %), hay que registrar el costo. No cuenta un
//                         montado vendido "Sin costo" a propósito (lib/montado-sin-costo.ts).
// Los ítems fuera de catálogo (sin producto) no entran al ABC; se informan aparte.
// Lo que ya está en Finanzas → Inventario (quietos, rotación, categorías) no se repite.

import { isMountedWithoutCost } from '@/lib/montado-sin-costo'

export const COVERAGE_ALERT_DAYS = 15
export const LOW_MARGIN_GAP = 0.1
export const ABC_A = 0.8
export const ABC_B = 0.95

/** Orden de tallas de la app (lib/inventario-barcode.ts TALLAS_DISPONIBLES). */
const TALLA_ORDER = ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', 'N/A']
export const SIN_TALLA = 'Sin talla'

export type AbcClass = 'A' | 'B' | 'C'

export interface RxProduct {
  id: string
  title: string
  category: string | null
  stock_qty: number | null
  deleted: boolean
}

export interface RxVariant {
  id: string
  product_id: string
  talla: string | null
  stock_qty: number | null
}

export interface RxSaleItem {
  product_id: string | null
  variant_id: string | null
  talla: string | null
  title: string
  qty: number
  total_cents: number
  /** Costo UNITARIO guardado en el ítem. */
  cost_cents: number | null
  /** Montado (00075). Un montado vendido "Sin costo" no es un error de costo (lib/montado-sin-costo.ts). */
  is_mounted?: boolean | null
}

export interface RxTallaRow {
  talla: string
  sold: number
  stock: number
}

export interface RxProductRow {
  id: string
  title: string
  category: string
  abc: AbcClass
  units: number
  sales: number
  cost: number
  profit: number
  margin: number | null
  /** Participación en la venta de catálogo del rango (0–1). */
  share: number
  /** Participación acumulada al llegar a este producto (0–1). */
  cumShare: number
  /** Stock de hoy (null si el producto fue borrado). */
  stock: number | null
  deleted: boolean
  hasVariants: boolean
  /** Unidades vendidas por semana al ritmo del rango. */
  perWeek: number
  /** Días que dura el stock de hoy al ritmo del rango (null sin ventas o sin stock). */
  coverageDays: number | null
  /** Unidades vendidas con costo 0 (margen inflado). */
  unitsWithoutCost: number
  /** Tallas vendidas en el rango que hoy están en 0 (solo productos con tallas). */
  soldOutTallas: string[]
  tallas: RxTallaRow[]
}

export interface RxAbcSummary {
  abc: AbcClass
  products: number
  sales: number
  profit: number
  share: number
}

export interface RadiografiaCompras {
  rangeDays: number
  totals: {
    catalogSales: number
    catalogCost: number
    catalogProfit: number
    catalogMargin: number | null
    offCatalogSales: number
    offCatalogUnits: number
    productsSold: number
  }
  abc: RxAbcSummary[]
  products: RxProductRow[]
  soldOut: RxProductRow[]
  tallaSoldOut: RxProductRow[]
  runningOut: RxProductRow[]
  lowMargin: RxProductRow[]
  withoutCost: RxProductRow[]
  tallaCurve: Array<RxTallaRow & { soldShare: number | null; stockShare: number | null }>
}

export function normalizeTalla(t: string | null | undefined): string {
  const v = (t || '').trim().toUpperCase()
  if (!v) return SIN_TALLA
  if (v === 'XXL') return '2XL'
  if (v === 'XXXL') return '3XL'
  return v
}

export function compareTallas(a: string, b: string): number {
  const ia = TALLA_ORDER.indexOf(a)
  const ib = TALLA_ORDER.indexOf(b)
  if (ia !== -1 || ib !== -1) {
    if (ia === -1) return 1
    if (ib === -1) return -1
    return ia - ib
  }
  if (a === SIN_TALLA) return 1
  if (b === SIN_TALLA) return -1
  return a.localeCompare(b, 'es', { numeric: true })
}

const ratio = (a: number, b: number): number | null => (b ? a / b : null)

export function buildRadiografiaCompras(input: {
  products: RxProduct[]
  variants: RxVariant[]
  items: RxSaleItem[]
  /** Días del rango (desde y hasta incluidos; si el rango llega hasta hoy, solo hasta hoy). */
  rangeDays: number
}): RadiografiaCompras {
  const rangeDays = Math.max(1, Math.round(input.rangeDays))
  const productById = new Map(input.products.map((p) => [p.id, p]))
  const variantById = new Map(input.variants.map((v) => [v.id, v]))

  // Variantes de productos vivos, agrupadas.
  const variantsByProduct = new Map<string, RxVariant[]>()
  for (const v of input.variants) {
    const p = productById.get(v.product_id)
    if (!p || p.deleted) continue
    const list = variantsByProduct.get(v.product_id) || []
    list.push(v)
    variantsByProduct.set(v.product_id, list)
  }

  type Acc = { units: number; sales: number; cost: number; unitsWithoutCost: number; title: string; soldByTalla: Map<string, number> }
  const acc = new Map<string, Acc>()
  let offCatalogSales = 0
  let offCatalogUnits = 0

  for (const it of input.items) {
    if (!it.product_id) {
      offCatalogSales += it.total_cents
      offCatalogUnits += it.qty
      continue
    }
    let a = acc.get(it.product_id)
    if (!a) {
      a = { units: 0, sales: 0, cost: 0, unitsWithoutCost: 0, title: it.title, soldByTalla: new Map() }
      acc.set(it.product_id, a)
    }
    a.units += it.qty
    a.sales += it.total_cents
    a.cost += it.qty * (it.cost_cents || 0)
    if (!it.cost_cents && !isMountedWithoutCost(it)) a.unitsWithoutCost += it.qty
    const talla = normalizeTalla(it.talla ?? (it.variant_id ? variantById.get(it.variant_id)?.talla : null))
    a.soldByTalla.set(talla, (a.soldByTalla.get(talla) || 0) + it.qty)
  }

  const catalogSales = Array.from(acc.values()).reduce((s, a) => s + a.sales, 0)
  const catalogCost = Array.from(acc.values()).reduce((s, a) => s + a.cost, 0)
  const catalogProfit = catalogSales - catalogCost
  const catalogMargin = ratio(catalogProfit, catalogSales)

  // Orden por venta (desempate: unidades, luego nombre) para que el ABC sea estable.
  const sorted = Array.from(acc.entries()).sort(
    (x, y) => y[1].sales - x[1].sales || y[1].units - x[1].units || x[1].title.localeCompare(y[1].title, 'es')
  )

  let cum = 0
  const products: RxProductRow[] = sorted.map(([id, a]) => {
    const prevCum = cum
    cum += a.sales
    const share = catalogSales > 0 ? a.sales / catalogSales : 0
    // El que cruza el umbral queda en la clase de abajo del umbral (A incluye al que pasa el 80 %).
    const before = catalogSales > 0 ? prevCum / catalogSales : 0
    const abc: AbcClass = before < ABC_A ? 'A' : before < ABC_B ? 'B' : 'C'

    const p = productById.get(id)
    const deleted = !p || p.deleted
    const vs = variantsByProduct.get(id)
    const hasVariants = !deleted && !!vs && vs.length > 0
    let stock: number | null = null
    const stockByTalla = new Map<string, number>()
    if (!deleted) {
      if (hasVariants) {
        stock = 0
        for (const v of vs!) {
          const q = Math.max(v.stock_qty || 0, 0)
          stock += q
          const t = normalizeTalla(v.talla)
          stockByTalla.set(t, (stockByTalla.get(t) || 0) + q)
        }
      } else {
        stock = Math.max(p!.stock_qty || 0, 0)
      }
    }

    const perDay = a.units / rangeDays
    const tallas: RxTallaRow[] = hasVariants
      ? Array.from(new Set([...Array.from(stockByTalla.keys()), ...Array.from(a.soldByTalla.keys())]))
          .map((t) => ({ talla: t, sold: a.soldByTalla.get(t) || 0, stock: stockByTalla.get(t) || 0 }))
          .sort((x, y) => compareTallas(x.talla, y.talla))
      : []
    const soldOutTallas = tallas.filter((t) => t.sold > 0 && t.stock === 0 && t.talla !== SIN_TALLA).map((t) => t.talla)

    return {
      id,
      title: p?.title || a.title,
      category: p?.category?.trim() || 'Sin categoría',
      abc,
      units: a.units,
      sales: a.sales,
      cost: a.cost,
      profit: a.sales - a.cost,
      margin: ratio(a.sales - a.cost, a.sales),
      share,
      cumShare: catalogSales > 0 ? cum / catalogSales : 0,
      stock,
      deleted,
      hasVariants,
      perWeek: perDay * 7,
      coverageDays: stock !== null && stock > 0 && perDay > 0 ? stock / perDay : null,
      unitsWithoutCost: a.unitsWithoutCost,
      soldOutTallas,
      tallas,
    }
  })

  const abc: RxAbcSummary[] = (['A', 'B', 'C'] as AbcClass[]).map((k) => {
    const rows = products.filter((p) => p.abc === k)
    const sales = rows.reduce((s, p) => s + p.sales, 0)
    return { abc: k, products: rows.length, sales, profit: rows.reduce((s, p) => s + p.profit, 0), share: catalogSales > 0 ? sales / catalogSales : 0 }
  })

  const important = products.filter((p) => (p.abc === 'A' || p.abc === 'B') && !p.deleted)

  const soldOut = important.filter((p) => p.stock === 0).sort((x, y) => y.sales - x.sales)
  const tallaSoldOut = important
    .filter((p) => (p.stock || 0) > 0 && p.soldOutTallas.length > 0)
    .sort((x, y) => y.sales - x.sales)
  const runningOut = important
    .filter((p) => p.coverageDays !== null && p.coverageDays <= COVERAGE_ALERT_DAYS)
    .sort((x, y) => (x.coverageDays as number) - (y.coverageDays as number))
  const lowMargin =
    catalogMargin === null
      ? []
      : products
          .filter((p) => (p.abc === 'A' || p.abc === 'B') && p.margin !== null && p.unitsWithoutCost === 0 && p.margin <= catalogMargin - LOW_MARGIN_GAP)
          .sort((x, y) => (x.margin as number) - (y.margin as number))
  const withoutCost = products.filter((p) => p.unitsWithoutCost > 0).sort((x, y) => y.sales - x.sales)

  // Curva de tallas: solo productos vivos con tallas (lo vendido y lo que hay hoy).
  const curve = new Map<string, RxTallaRow>()
  for (const p of products) {
    for (const t of p.tallas) {
      const c = curve.get(t.talla) || { talla: t.talla, sold: 0, stock: 0 }
      c.sold += t.sold
      curve.set(t.talla, c)
    }
  }
  // El stock de la curva sale de TODOS los productos vivos con tallas, se hayan
  // vendido o no en el rango (lo que hay hoy en la estantería).
  for (const vs of Array.from(variantsByProduct.values())) {
    for (const v of vs) {
      const t = normalizeTalla(v.talla)
      const c = curve.get(t) || { talla: t, sold: 0, stock: 0 }
      c.stock += Math.max(v.stock_qty || 0, 0)
      curve.set(t, c)
    }
  }
  const curveRows = Array.from(curve.values()).filter((c) => c.sold > 0 || c.stock > 0)
  const soldTotal = curveRows.reduce((s, c) => s + c.sold, 0)
  const stockTotal = curveRows.reduce((s, c) => s + c.stock, 0)
  const tallaCurve = curveRows
    .sort((x, y) => compareTallas(x.talla, y.talla))
    .map((c) => ({ ...c, soldShare: ratio(c.sold, soldTotal), stockShare: ratio(c.stock, stockTotal) }))

  return {
    rangeDays,
    totals: {
      catalogSales,
      catalogCost,
      catalogProfit,
      catalogMargin,
      offCatalogSales,
      offCatalogUnits,
      productsSold: products.length,
    },
    abc,
    products,
    soldOut,
    tallaSoldOut,
    runningOut,
    lowMargin,
    withoutCost,
    tallaCurve,
  }
}
