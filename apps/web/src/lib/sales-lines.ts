// Líneas de venta de mostrador (un renglón por ítem vendido), compartidas por
// Rendimiento Vendedores (resumen + detalle por vendedor) y los Excel de
// ventas. Un ítem es "fuera de catálogo" cuando no tiene product_id: así lo
// guarda resolveSale (lib/pos-sale.ts) para los ítems manuales de Registrar
// Venta. Ojo: un producto borrado del catálogo también deja product_id en
// NULL (ON DELETE SET NULL); como los productos se desactivan en vez de
// borrarse, en la práctica no pasa.

import { formatBogotaTime } from '@/lib/bogota-time'

export const paymentMethodLabels: Record<string, string> = {
  cash: 'Efectivo', transfer: 'Transferencia', wallet: 'Billetera',
  nequi: 'Nequi', nu: 'NU', qr: 'QR/Bancolombia', daviplata: 'Daviplata',
  addi: 'Addi', card: 'Datáfono', sistecredito: 'SisteCrédito', other: 'Otro',
}

export type SaleLineKind = 'catalog' | 'off_catalog'
export type SaleLineFilter = 'all' | SaleLineKind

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
}

/** Columnas que necesita toOrderLines (para el select de Supabase). */
export const SALE_LINE_ORDER_SELECT =
  'id, order_number, created_at, customer_name, seller_id, ' +
  'seller:users!orders_seller_id_fkey(id, name, email), ' +
  'order_items(id, product_id, product_title, product_talla, qty, price_cents, discount_cents, total_cents, cost_cents), ' +
  'payments(method)'

export function toOrderLines(order: SaleLineOrder): SaleLine[] {
  const methods = Array.from(new Set((order.payments || []).map((p) => paymentMethodLabels[p.method] || p.method))).join(' + ')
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

/** Filtro por tipo (tienda / fuera de catálogo) y por texto en el producto. */
export function filterLines(lines: SaleLine[], kind: SaleLineFilter, q: string): SaleLine[] {
  const needle = q.trim().toLowerCase()
  return lines.filter(
    (l) =>
      (kind === 'all' || l.kind === kind) &&
      (!needle || l.product_title.toLowerCase().includes(needle) || l.order_number.toLowerCase().includes(needle))
  )
}
