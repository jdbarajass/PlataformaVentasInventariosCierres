import { describe, it, expect } from 'vitest'
import {
  buildRadiografiaClientes, normalizePhone, normalizeCedula, realEmail, whatsappOf, orderKeys,
  type RcOrder, type RcItem,
} from '@/lib/reports/radiografia-clientes'

// Radiografía del negocio, Fase 3 (docs/RADIOGRAFIA_NEGOCIO.md).

let n = 0
const o = (date: string, total: number, extra: Partial<RcOrder> = {}): RcOrder => ({
  id: `o${++n}`, created_at: `${date}T15:00:00Z`, date, channel: 'pos', imported: false, total_cents: total,
  customer_name: null, customer_phone: null, customer_email: 'mostrador@yjbmotocom.com', user_id: null,
  customer_id_number: null, seller_id: 's1', seller_name: 'Ana', ...extra,
})
const item = (order_id: string, title: string, category: string | null, qty = 1, product_id: string | null = title): RcItem => ({
  order_id, product_id, title, category, qty,
})

describe('identidad', () => {
  it('normaliza teléfono, cédula y correo', () => {
    expect(normalizePhone('+57 300 123 4567')).toBe('3001234567')
    expect(normalizePhone('300-123-4567')).toBe('3001234567')
    expect(normalizePhone('6071234')).toBe('6071234')
    expect(normalizePhone('123')).toBeNull()
    expect(normalizePhone(null)).toBeNull()
    expect(normalizeCedula('1.098.765.432')).toBe('1098765432')
    expect(normalizeCedula('12')).toBeNull()
    expect(realEmail({ channel: 'online', customer_email: 'Juan@Mail.com ' })).toBe('juan@mail.com')
    expect(realEmail({ channel: 'online', customer_email: 'mostrador@ybmotocom.com' })).toBeNull()
    expect(realEmail({ channel: 'pos', customer_email: 'juan@mail.com' })).toBeNull()
    expect(whatsappOf('3001234567')).toBe('573001234567')
    expect(whatsappOf('6071234')).toBeNull()
  })
  it('la venta de mostrador sin datos no tiene claves', () => {
    expect(orderKeys(o('2026-11-01', 1))).toEqual([])
    expect(orderKeys(o('2026-11-01', 1, { customer_name: 'Solo nombre' }))).toEqual([])
  })
})

describe('buildRadiografiaClientes', () => {
  n = 0
  const history: RcOrder[] = [
    // Juan: compró en agosto con teléfono; en noviembre con cédula y teléfono (+57) → misma persona.
    o('2026-08-01', 100_000, { customer_name: 'Juan', customer_phone: '3001234567' }), // o1
    o('2026-11-10', 300_000, { customer_name: 'Juan P', customer_phone: '+57 300 123 4567', customer_id_number: '1098' + '765432' }), // o2
    // Luego otra venta solo con la cédula → sigue siendo Juan.
    o('2026-11-20', 50_000, { customer_id_number: '1098765432', seller_id: 's2', seller_name: 'Beto' }), // o3
    // Marta: nueva en el rango, online con correo.
    o('2026-11-15', 200_000, { channel: 'online', customer_email: 'marta@mail.com', customer_name: 'Marta', seller_id: null, seller_name: null }), // o4
    // Pedro: solo compró en mayo → dormido.
    o('2026-05-01', 500_000, { customer_name: 'Pedro', customer_phone: '3109998888' }), // o5
    // Ventas sin cliente.
    o('2026-11-12', 80_000), // o6
    o('2026-11-13', 40_000, { seller_id: 's2', seller_name: 'Beto' }), // o7
    // Fuera del rango y sin cliente.
    o('2026-10-01', 10_000), // o8
    // Importada del software local, en el rango, sin cliente: no cuenta en la captura.
    o('2026-11-05', 70_000, { imported: true, seller_id: null, seller_name: null }), // o9
  ]
  const items: RcItem[] = [
    item('o2', 'CASCO X', 'Cascos'), item('o2', 'GUANTE Y', 'Guantes'), item('o2', 'INTERCOM Z', 'Audio'),
    item('o6', 'CASCO X', 'Cascos'), item('o6', 'INTERCOM Z', 'Audio', 2),
    item('o7', 'CASCO W', 'Cascos'), item('o7', 'INTERCOM Z', 'Audio'),
    item('o3', 'GUANTE Y', 'Guantes'), item('o3', 'Servicio', null, 1, null),
    item('o4', 'CASCO X', 'Cascos'),
    item('o8', 'CASCO X', 'Cascos'), item('o8', 'INTERCOM Z', 'Audio'), // fuera del rango: no cuenta
  ]
  const r = buildRadiografiaClientes({ history, rangeItems: items, from: '2026-11-01', to: '2026-11-30', today: '2026-12-02' })

  it('captura: total, mostrador y por vendedor', () => {
    expect(r.capture).toMatchObject({ orders: 5, identified: 3, posOrders: 4, posIdentified: 2, onlineOrders: 1, importedOrders: 1 })
    expect(r.capture.posShare).toBeCloseTo(0.5)
    expect(r.capture.bySeller).toEqual([
      { seller_id: 's1', seller_name: 'Ana', orders: 2, identified: 1, share: 0.5 },
      { seller_id: 's2', seller_name: 'Beto', orders: 2, identified: 1, share: 0.5 },
    ])
  })

  it('une a la misma persona por teléfono y cédula', () => {
    expect(r.customers.totalKnown).toBe(3) // Juan, Marta, Pedro
    const juan = r.topCustomers.find((c) => c.phone === '3001234567')!
    expect(juan).toMatchObject({ name: 'Juan P', cedula: '1098765432', purchases: 3, rangePurchases: 2, rangeSpent: 350_000, totalSpent: 450_000, firstDate: '2026-08-01', lastDate: '2026-11-20', whatsapp: '573001234567' })
  })

  it('nuevos, que vuelven y días entre compras', () => {
    expect(r.customers).toMatchObject({ inRange: 2, newInRange: 1, returningInRange: 1, identifiedSales: 550_000, returningSales: 350_000, repeatCustomers: 1 })
    expect(r.customers.returningShare).toBeCloseTo(350_000 / 550_000)
    // Juan: 1-ago → 10-nov (101 días) → 20-nov (10 días) = 55,5
    expect(r.customers.avgDaysBetween).toBeCloseTo(55.5)
    expect(r.topCustomers.map((c) => c.name)).toEqual(['Juan P', 'Marta'])
  })

  it('dormidos: más de 90 días sin comprar', () => {
    expect(r.dormant.map((c) => c.name)).toEqual(['Pedro'])
    expect(r.dormant[0].daysSinceLast).toBe(215)
  })

  it('combos del rango', () => {
    // La importada sí cuenta en los combos (es una venta real), sin ítems aquí.
    expect(r.baskets).toMatchObject({ orders: 6, multiProduct: 3 })
    expect(r.baskets.multiShare).toBeCloseTo(0.5)
    // unidades: o2 3, o6 3, o7 2, o3 2, o4 1, o9 0 = 11 / 6
    expect(r.baskets.avgUnits).toBeCloseTo(11 / 6)
    const cat = r.baskets.categoryPairs[0]
    expect(cat).toMatchObject({ a: 'Audio', b: 'Cascos', together: 3, ordersA: 3, ordersB: 4 })
    expect(cat.confAB).toBeCloseTo(1)
    expect(cat.confBA).toBeCloseTo(0.75)
    // Guantes + Cascos solo 1 vez → no sale (mínimo 2)
    expect(r.baskets.categoryPairs.find((p) => p.a === 'Cascos' && p.b === 'Guantes')).toBeUndefined()
    expect(r.baskets.productPairs).toEqual([
      expect.objectContaining({ a: 'CASCO X', b: 'INTERCOM Z', together: 2, ordersA: 3, ordersB: 3 }),
    ])
  })

  it('sin clientes ni ventas', () => {
    const e = buildRadiografiaClientes({ history: [], rangeItems: [], from: '2026-11-01', to: '2026-11-30', today: '2026-12-02' })
    expect(e.capture.share).toBeNull()
    expect(e.customers.totalKnown).toBe(0)
    expect(e.customers.avgDaysBetween).toBeNull()
    expect(e.baskets.multiShare).toBeNull()
    expect(e.baskets.avgUnits).toBeNull()
    expect(e.dormant).toEqual([])
  })

  it('los datos más recientes del cliente ganan, aunque las ventas lleguen desordenadas', () => {
    const rev = buildRadiografiaClientes({ history: [...history].reverse(), rangeItems: [], from: '2026-11-01', to: '2026-11-30', today: '2026-12-02' })
    expect(rev.topCustomers[0].name).toBe('Juan P')
  })
})
