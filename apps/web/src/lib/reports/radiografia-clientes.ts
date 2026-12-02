// Radiografía del negocio — Fase 3 "Clientes y combos" (docs/RADIOGRAFIA_NEGOCIO.md).
// Funciones puras: el API (/api/reports/radiografia-clientes) trae las ventas y aquí
// se calcula todo, para poder probarlo sin base de datos.
//
// Definiciones (ventas PAGADAS, mostrador y online, igual que Reportes):
//   Captura          = solo ventas hechas en la app: las importadas del software local
//     (HIST-…) no tenían dónde registrar al cliente y no dicen nada de cómo se trabaja
//     hoy. Sí cuentan para la historia de cada cliente.
//   Cliente identificado = la venta trae al menos uno de: cliente registrado (user_id),
//     cédula (metadata.customer_id_number, ≥ 5 dígitos), teléfono (≥ 7 dígitos; si
//     tiene 10 o más se usan los últimos 10, así +57 300… y 300… son el mismo) o, solo
//     en ventas online, un correo real (no el de relleno "mostrador@…" que la base
//     pone a las ventas de mostrador sin correo).
//   Un mismo cliente: si en una venta aparecen juntos dos datos (p. ej. teléfono y
//     cédula), todas las ventas con cualquiera de los dos son de la misma persona.
//   Cliente nuevo     = su primera compra (de toda la historia) cae en el rango.
//   Cliente que vuelve = compró en el rango y ya había comprado antes del rango.
//   Días entre compras = promedio de los días entre compras de días distintos, de los
//     clientes con 2 o más días de compra (toda la historia).
//   Dormido           = su última compra fue hace más de DORMANT_DAYS días (a hoy).
//   Combos            = ventas del rango con 2 o más productos de catálogo distintos;
//     un par cuenta una vez por venta. Se listan los pares que se repiten ≥ MIN_PAIR.

import { isPosPlaceholderEmail } from '@/lib/pos-placeholder-email'

export const DORMANT_DAYS = 90
export const MIN_PAIR = 2

export interface RcOrder {
  id: string
  created_at: string
  /** Fecha en Bogotá, 'YYYY-MM-DD'. */
  date: string
  channel: 'pos' | 'online' | string
  /** Venta importada del software local (HIST-…). */
  imported: boolean
  total_cents: number
  customer_name: string | null
  customer_phone: string | null
  customer_email: string | null
  user_id: string | null
  customer_id_number: string | null
  seller_id: string | null
  seller_name: string | null
}

export interface RcItem {
  order_id: string
  product_id: string | null
  title: string
  category: string | null
  qty: number
}

export interface RcCustomer {
  key: string
  name: string | null
  phone: string | null
  email: string | null
  cedula: string | null
  registered: boolean
  firstDate: string
  lastDate: string
  purchases: number
  purchaseDays: number
  totalSpent: number
  /** En el rango elegido. */
  rangePurchases: number
  rangeSpent: number
  daysSinceLast: number
  /** Teléfono celular colombiano (10 dígitos que empiezan por 3) para WhatsApp. */
  whatsapp: string | null
}

export interface RcSellerCapture {
  seller_id: string | null
  seller_name: string
  orders: number
  identified: number
  share: number | null
}

export interface RcPair {
  a: string
  b: string
  together: number
  ordersA: number
  ordersB: number
  /** De las ventas con A, cuántas llevaron B (0–1). */
  confAB: number
  confBA: number
}

export interface RadiografiaClientes {
  capture: {
    orders: number
    identified: number
    share: number | null
    posOrders: number
    posIdentified: number
    posShare: number | null
    onlineOrders: number
    /** Ventas importadas del rango que no entran a la captura. */
    importedOrders: number
    bySeller: RcSellerCapture[]
  }
  customers: {
    inRange: number
    newInRange: number
    returningInRange: number
    identifiedSales: number
    returningSales: number
    returningShare: number | null
    repeatCustomers: number
    avgDaysBetween: number | null
    totalKnown: number
  }
  topCustomers: RcCustomer[]
  dormant: RcCustomer[]
  baskets: {
    orders: number
    multiProduct: number
    multiShare: number | null
    avgUnits: number | null
    categoryPairs: RcPair[]
    productPairs: RcPair[]
  }
}

const DAY = 86_400_000
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY)
const ratio = (a: number, b: number): number | null => (b ? a / b : null)
const digits = (s: string | null | undefined) => (s || '').replace(/\D/g, '')

export function normalizePhone(raw: string | null | undefined): string | null {
  const d = digits(raw)
  if (d.length < 7) return null
  return d.length >= 10 ? d.slice(-10) : d
}

export function normalizeCedula(raw: string | null | undefined): string | null {
  const d = digits(raw)
  return d.length >= 5 ? d : null
}

export function realEmail(order: Pick<RcOrder, 'channel' | 'customer_email'>): string | null {
  const e = (order.customer_email || '').trim().toLowerCase()
  if (order.channel !== 'online' || !e.includes('@') || isPosPlaceholderEmail(e)) return null
  return e
}

export function whatsappOf(phone: string | null): string | null {
  return phone && /^3\d{9}$/.test(phone) ? `57${phone}` : null
}

/** Claves de identidad de una venta (vacío = venta sin cliente identificado). */
export function orderKeys(o: RcOrder): string[] {
  const keys: string[] = []
  if (o.user_id) keys.push(`u:${o.user_id}`)
  const ced = normalizeCedula(o.customer_id_number)
  if (ced) keys.push(`c:${ced}`)
  const phone = normalizePhone(o.customer_phone)
  if (phone) keys.push(`p:${phone}`)
  const email = realEmail(o)
  if (email) keys.push(`e:${email}`)
  return keys
}

class UnionFind {
  private parent = new Map<string, string>()
  find(x: string): string {
    if (!this.parent.has(x)) this.parent.set(x, x)
    let r = x
    while (this.parent.get(r) !== r) r = this.parent.get(r)!
    let c = x
    while (this.parent.get(c) !== r) { const n = this.parent.get(c)!; this.parent.set(c, r); c = n }
    return r
  }
  union(a: string, b: string) {
    const ra = this.find(a)
    const rb = this.find(b)
    if (ra !== rb) this.parent.set(rb < ra ? ra : rb, rb < ra ? rb : ra)
  }
}

function pairsOf(sets: string[][], min: number): RcPair[] {
  const single = new Map<string, number>()
  const pair = new Map<string, number>()
  for (const s of sets) {
    const uniq = Array.from(new Set(s)).sort((x, y) => x.localeCompare(y, 'es'))
    for (const x of uniq) single.set(x, (single.get(x) || 0) + 1)
    for (let i = 0; i < uniq.length; i++) {
      for (let j = i + 1; j < uniq.length; j++) {
        const k = `${uniq[i]}\u0000${uniq[j]}`
        pair.set(k, (pair.get(k) || 0) + 1)
      }
    }
  }
  return Array.from(pair.entries())
    .filter(([, n]) => n >= min)
    .map(([k, n]) => {
      const [a, b] = k.split('\u0000')
      const ordersA = single.get(a)!
      const ordersB = single.get(b)!
      return { a, b, together: n, ordersA, ordersB, confAB: n / ordersA, confBA: n / ordersB }
    })
    .sort((x, y) => y.together - x.together || Math.max(y.confAB, y.confBA) - Math.max(x.confAB, x.confBA) || `${x.a}${x.b}`.localeCompare(`${y.a}${y.b}`, 'es'))
}

export function buildRadiografiaClientes(input: {
  /** TODAS las ventas pagadas de la historia (para nuevos, que vuelven y dormidos). */
  history: RcOrder[]
  /** Ítems de las ventas del rango (para los combos). */
  rangeItems: RcItem[]
  from: string
  /** Fin del rango ya cortado en hoy. */
  to: string
  today: string
  listLimit?: number
}): RadiografiaClientes {
  const { history, from, to, today } = input
  const limit = input.listLimit ?? 30
  const inRange = (o: RcOrder) => o.date >= from && o.date <= to
  const rangeOrders = history.filter(inRange)

  // --- Captura ---
  const keysByOrder = new Map(history.map((o) => [o.id, orderKeys(o)]))
  const isIdentified = (o: RcOrder) => keysByOrder.get(o.id)!.length > 0
  const appOrders = rangeOrders.filter((o) => !o.imported)
  const pos = appOrders.filter((o) => o.channel === 'pos')
  const sellerMap = new Map<string, RcSellerCapture>()
  for (const o of pos) {
    const k = o.seller_id || 'sin_vendedor'
    const s = sellerMap.get(k) || { seller_id: o.seller_id, seller_name: o.seller_name || 'Sin vendedor asignado', orders: 0, identified: 0, share: null }
    s.orders += 1
    if (isIdentified(o)) s.identified += 1
    sellerMap.set(k, s)
  }
  const bySeller = Array.from(sellerMap.values())
    .map((s) => ({ ...s, share: ratio(s.identified, s.orders) }))
    .sort((a, b) => b.orders - a.orders || a.seller_name.localeCompare(b.seller_name, 'es'))
  const identifiedInRange = rangeOrders.filter(isIdentified)
  const appIdentified = appOrders.filter(isIdentified).length
  const posIdentified = pos.filter(isIdentified).length

  // --- Clientes (toda la historia) ---
  const uf = new UnionFind()
  for (const o of history) {
    const ks = keysByOrder.get(o.id)!
    for (let i = 1; i < ks.length; i++) uf.union(ks[0], ks[i])
  }
  type Acc = RcCustomer & { days: Set<string> }
  const acc = new Map<string, Acc>()
  const sorted = [...history].sort((a, b) => a.created_at.localeCompare(b.created_at))
  for (const o of sorted) {
    const ks = keysByOrder.get(o.id)!
    if (!ks.length) continue
    const root = uf.find(ks[0])
    let c = acc.get(root)
    if (!c) {
      c = {
        key: root, name: null, phone: null, email: null, cedula: null, registered: false,
        firstDate: o.date, lastDate: o.date, purchases: 0, purchaseDays: 0, totalSpent: 0,
        rangePurchases: 0, rangeSpent: 0, daysSinceLast: 0, whatsapp: null, days: new Set(),
      }
      acc.set(root, c)
    }
    c.purchases += 1
    c.totalSpent += o.total_cents
    c.days.add(o.date)
    if (o.date < c.firstDate) c.firstDate = o.date
    if (o.date > c.lastDate) c.lastDate = o.date
    if (inRange(o)) { c.rangePurchases += 1; c.rangeSpent += o.total_cents }
    // El dato más reciente gana (la historia va en orden de fecha).
    if (o.customer_name?.trim()) c.name = o.customer_name.trim()
    const phone = normalizePhone(o.customer_phone)
    if (phone) c.phone = phone
    const email = realEmail(o)
    if (email) c.email = email
    const ced = normalizeCedula(o.customer_id_number)
    if (ced) c.cedula = ced
    if (o.user_id) c.registered = true
  }
  const customers: RcCustomer[] = Array.from(acc.values()).map(({ days, ...c }) => (
    { ...c, purchaseDays: days.size, daysSinceLast: daysBetween(c.lastDate, today), whatsapp: whatsappOf(c.phone) }
  ))

  const inRangeCustomers = customers.filter((c) => c.rangePurchases > 0)
  const returning = inRangeCustomers.filter((c) => c.firstDate < from)
  const identifiedSales = identifiedInRange.reduce((s, o) => s + o.total_cents, 0)
  const returningSales = returning.reduce((s, c) => s + c.rangeSpent, 0)

  // Días entre compras: todos los saltos entre días de compra distintos.
  let gapSum = 0
  let gapCount = 0
  for (const c of Array.from(acc.values())) {
    const ds = Array.from(c.days).sort()
    for (let i = 1; i < ds.length; i++) { gapSum += daysBetween(ds[i - 1], ds[i]); gapCount += 1 }
  }

  const topCustomers = [...inRangeCustomers]
    .sort((a, b) => b.rangeSpent - a.rangeSpent || b.rangePurchases - a.rangePurchases || a.key.localeCompare(b.key))
    .slice(0, limit)
  const dormant = customers
    .filter((c) => c.daysSinceLast > DORMANT_DAYS)
    .sort((a, b) => b.totalSpent - a.totalSpent || b.purchases - a.purchases || a.key.localeCompare(b.key))

  // --- Combos (ventas del rango) ---
  const rangeIds = new Set(rangeOrders.map((o) => o.id))
  const itemsByOrder = new Map<string, RcItem[]>()
  for (const it of input.rangeItems) {
    if (!rangeIds.has(it.order_id)) continue
    const list = itemsByOrder.get(it.order_id) || []
    list.push(it)
    itemsByOrder.set(it.order_id, list)
  }
  const productSets: string[][] = []
  const categorySets: string[][] = []
  let multi = 0
  let units = 0
  for (const id of Array.from(rangeIds)) {
    const its = itemsByOrder.get(id) || []
    units += its.reduce((s, i) => s + i.qty, 0)
    const catalog = its.filter((i) => i.product_id)
    // Por nombre del producto (no por id): un producto borrado y recreado con el
    // mismo nombre es el mismo para quien compra.
    const prods = Array.from(new Set(catalog.map((i) => i.title.trim().toUpperCase())))
    if (prods.length >= 2) multi += 1
    productSets.push(prods)
    categorySets.push(Array.from(new Set(catalog.map((i) => (i.category?.trim() || 'Sin categoría')))))
  }

  return {
    capture: {
      orders: appOrders.length,
      identified: appIdentified,
      share: ratio(appIdentified, appOrders.length),
      posOrders: pos.length,
      posIdentified,
      posShare: ratio(posIdentified, pos.length),
      onlineOrders: appOrders.filter((o) => o.channel === 'online').length,
      importedOrders: rangeOrders.length - appOrders.length,
      bySeller,
    },
    customers: {
      inRange: inRangeCustomers.length,
      newInRange: inRangeCustomers.length - returning.length,
      returningInRange: returning.length,
      identifiedSales,
      returningSales,
      returningShare: ratio(returningSales, identifiedSales),
      repeatCustomers: customers.filter((c) => c.purchaseDays >= 2).length,
      avgDaysBetween: gapCount ? gapSum / gapCount : null,
      totalKnown: customers.length,
    },
    topCustomers,
    dormant,
    baskets: {
      orders: rangeIds.size,
      multiProduct: multi,
      multiShare: ratio(multi, rangeIds.size),
      avgUnits: rangeIds.size ? units / rangeIds.size : null,
      categoryPairs: pairsOf(categorySets, MIN_PAIR).slice(0, 15),
      productPairs: pairsOf(productSets, MIN_PAIR).slice(0, 20),
    },
  }
}
