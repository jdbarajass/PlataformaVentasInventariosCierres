// Líneas de venta de mostrador (un renglón por ítem vendido), compartidas por
// Rendimiento Vendedores (resumen + detalle por vendedor) y los Excel de
// ventas. Un ítem es "fuera de catálogo" cuando no tiene product_id: así lo
// guarda resolveSale (lib/pos-sale.ts) para los ítems manuales de Registrar
// Venta. Ojo: un producto borrado del catálogo también deja product_id en
// NULL (ON DELETE SET NULL); como los productos se desactivan en vez de
// borrarse, en la práctica no pasa.
//
// "Montado" (order_items.is_mounted, migración 00075): producto vendido a otro
// local o mayorista a precio menor, o producto que otra tienda nos monta (lo
// revendemos y le pagamos). Puede ser de la tienda o fuera de catálogo. No da
// comisión a los vendedores: el bono del equipo (team-sales) no lo cuenta.

import { formatBogotaTime } from '@/lib/bogota-time'

export const paymentMethodLabels: Record<string, string> = {
  cash: 'Efectivo', transfer: 'Transferencia', wallet: 'Billetera',
  nequi: 'Nequi', nu: 'NU', qr: 'QR/Bancolombia', daviplata: 'Daviplata',
  addi: 'Addi', card: 'Datáfono', sistecredito: 'SisteCrédito', other: 'Otro',
}

export type SaleLineKind = 'catalog' | 'off_catalog'
export type SaleLineFilter = 'all' | SaleLineKind
export type MountedFilter = 'all' | 'mounted' | 'not_mounted'

export const mountedFilterLabels: Record<MountedFilter, string> = {
  all: 'Montados y no montados',
  mounted: 'Solo montados',
  not_mounted: 'Sin montados',
}

export const saleLineKindLabels: Record<SaleLineKind, string> = {
  catalog: 'Tienda',
  off_catalog: 'Fuera de catálogo',
}

export function saleLineKind(item: { product_id: string | null }): SaleLineKind {
  return item.product_id ? 'catalog' : 'off_catalog'
}

/** Fecha YYYY-MM-DD válida (formato y día real). */
export function isDateStr(s: string | null): s is string {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const d = new Date(`${s}T12:00:00Z`)
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

/** Fecha (YYYY-MM-DD) en hora de Bogotá de un timestamp ISO. */
export function bogotaDateOf(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date(iso))
}

export interface SaleLineOrder {
  id: string
  order_number: string
  created_at: string
  customer_name: string | null
  seller_id: string | null
  seller: { id: string; name: string | null; email: string } | null
  order_items: Array<{
    id: string
    product_id: string | null
    product_title: string
    product_talla: string | null
    qty: number
    price_cents: number
    discount_cents: number | null
    total_cents: number
    cost_cents: number | null
    /** Ausente antes de correr la 00075: se toma como no montado. */
    is_mounted?: boolean | null
    product: { category: { name: string } | null } | null
  }>
  payments: Array<{ method: string }>
}

export interface SaleLine {
  id: string
  order_id: string
  order_number: string
  created_at: string
  date: string
  time: string
  seller_name: string
  customer_name: string
  product_title: string
  talla: string | null
  kind: SaleLineKind
  qty: number
  price_cents: number
  discount_cents: number
  total_cents: number
  cost_cents: number
  methods: string
  /** Métodos de pago de la venta (claves: cash, card, nequi…). */
  method_keys: string[]
  /** Categoría del producto; los ítems fuera de catálogo van en OFF_CATALOG_CATEGORY. */
  category: string
  /** Producto montado: no da comisión a los vendedores. */
  is_mounted: boolean
}

export const OFF_CATALOG_CATEGORY = 'Fuera de catálogo'
export const NO_CATEGORY = 'Sin categoría'

/** Columnas que necesita toOrderLines (para el select de Supabase). Los
 * ítems van con '*' para no fallar si todavía no se corrió la 00075
 * (is_mounted): en ese caso todo sale como no montado. */
export const SALE_LINE_ORDER_SELECT =
  'id, order_number, created_at, customer_name, seller_id, ' +
  'seller:users!orders_seller_id_fkey(id, name, email), ' +
  'order_items(*, product:products(category:categories(name))), ' +
  'payments(method)'

export function toOrderLines(order: SaleLineOrder): SaleLine[] {
  const methodKeys = Array.from(new Set((order.payments || []).map((p) => p.method)))
  // Las ventas importadas del software local (HIST-…) no traen pagos.
  const methods = methodKeys.map((m) => paymentMethodLabels[m] || m).join(' + ') || 'Sin registro'
  const sellerName = order.seller?.name || order.seller?.email || 'Sin vendedor asignado'
  return (order.order_items || []).map((i) => ({
    id: i.id,
    order_id: order.id,
    order_number: order.order_number,
    created_at: order.created_at,
    date: bogotaDateOf(order.created_at),
    time: formatBogotaTime(order.created_at),
    seller_name: sellerName,
    customer_name: order.customer_name || 'Cliente de mostrador',
    product_title: i.product_title,
    talla: i.product_talla,
    kind: saleLineKind(i),
    qty: i.qty,
    price_cents: i.price_cents,
    discount_cents: i.discount_cents || 0,
    total_cents: i.total_cents,
    cost_cents: i.qty * (i.cost_cents || 0),
    methods,
    method_keys: methodKeys,
    category: i.product_id ? i.product?.category?.name || NO_CATEGORY : OFF_CATALOG_CATEGORY,
    is_mounted: !!i.is_mounted,
  }))
}

export interface SaleLineTotals {
  lines: number
  orders: number
  units: number
  total_cents: number
  cost_cents: number
}

export function sumLines(lines: SaleLine[]): SaleLineTotals {
  return {
    lines: lines.length,
    orders: new Set(lines.map((l) => l.order_id)).size,
    units: lines.reduce((s, l) => s + l.qty, 0),
    total_cents: lines.reduce((s, l) => s + l.total_cents, 0),
    cost_cents: lines.reduce((s, l) => s + l.cost_cents, 0),
  }
}

export interface SaleLineFilters {
  /** Tienda / fuera de catálogo. */
  kind: SaleLineFilter
  /** Texto en el producto o el número de factura. */
  q: string
  /** Clave del método de pago ('' = todos). Una venta con pago combinado entra en cada uno de sus métodos. */
  method: string
  /** Nombre de la categoría ('' = todas). */
  category: string
  /** Solo ítems con descuento. */
  discountOnly: boolean
  /** Montados / sin montados. */
  mounted: MountedFilter
}

export const EMPTY_FILTERS: SaleLineFilters = { kind: 'all', q: '', method: '', category: '', discountOnly: false, mounted: 'all' }

export function hasActiveFilters(f: SaleLineFilters): boolean {
  return f.kind !== 'all' || f.q.trim() !== '' || f.method !== '' || f.category !== '' || f.discountOnly || f.mounted !== 'all'
}

/** Descripción corta de los filtros activos (para el Excel). */
export function describeFilters(f: SaleLineFilters): string {
  const parts: string[] = []
  if (f.kind !== 'all') parts.push(saleLineKindLabels[f.kind])
  if (f.method) parts.push(`pago ${paymentMethodLabels[f.method] || f.method}`)
  if (f.category) parts.push(`categoría ${f.category}`)
  if (f.discountOnly) parts.push('solo con descuento')
  if (f.mounted !== 'all') parts.push(mountedFilterLabels[f.mounted].toLowerCase())
  if (f.q.trim()) parts.push(`búsqueda "${f.q.trim()}"`)
  return parts.length ? parts.join(' · ') : 'Sin filtro (todas)'
}

export function filterLines(lines: SaleLine[], f: SaleLineFilters): SaleLine[] {
  const needle = f.q.trim().toLowerCase()
  return lines.filter(
    (l) =>
      (f.kind === 'all' || l.kind === f.kind) &&
      (!f.method || l.method_keys.includes(f.method)) &&
      (!f.category || l.category === f.category) &&
      (!f.discountOnly || l.discount_cents > 0) &&
      (f.mounted === 'all' || l.is_mounted === (f.mounted === 'mounted')) &&
      (!needle || l.product_title.toLowerCase().includes(needle) || l.order_number.toLowerCase().includes(needle))
  )
}

export interface ProductGroup {
  key: string
  product_title: string
  talla: string | null
  kind: SaleLineKind
  category: string
  is_mounted: boolean
  qty: number
  orders: number
  total_cents: number
  cost_cents: number
}

/** Agrupa las líneas por producto + talla (vista "Por producto"), de más a menos vendido en plata. */
export function groupByProduct(lines: SaleLine[]): ProductGroup[] {
  const map = new Map<string, ProductGroup & { orderIds: Set<string> }>()
  for (const l of lines) {
    const key = `${l.kind}|${l.is_mounted ? 'm' : ''}|${l.product_title.trim().toLowerCase()}|${l.talla || ''}`
    let g = map.get(key)
    if (!g) {
      g = { key, product_title: l.product_title, talla: l.talla, kind: l.kind, category: l.category, is_mounted: l.is_mounted, qty: 0, orders: 0, total_cents: 0, cost_cents: 0, orderIds: new Set() }
      map.set(key, g)
    }
    g.qty += l.qty
    g.total_cents += l.total_cents
    g.cost_cents += l.cost_cents
    g.orderIds.add(l.order_id)
  }
  return Array.from(map.values())
    .map(({ orderIds, ...g }) => ({ ...g, orders: orderIds.size }))
    .sort((a, b) => b.total_cents - a.total_cents || b.qty - a.qty)
}
