// "Por método de pago" de Ventas del Día con los gastos del día descontados
// (pedido del usuario 2026-11-30): al cerrar, uno cuenta el efectivo y no le
// da lo que dice el chip porque olvidó que pagó un gasto de ahí. Cada chip
// muestra lo que entró por ventas y, si salió algún gasto de esa misma cuenta,
// cuánto debería quedar.
//
// El gasto se asigna al método por la cuenta de donde salió
// (accounts.payment_method: cash, nequi, qr, nu…). Su 4x1000 es otro gasto
// (hijo, migración 00061) con la misma cuenta, así que ya va incluido. Un gasto
// sin cuenta no descuenta plata de ninguna cuenta: se informa aparte.

export interface CajaCuenta { id: string; payment_method?: string | null }
export interface CajaGasto { amount_cents: number; account_id: string | null }

export interface CajaMetodo {
  /** Método de pago (cash, nequi…) o `cuenta:<id>` si la cuenta no tiene método. */
  key: string
  ingresosCents: number
  gastosCents: number
  /** Ingresos del día − gastos del día que salieron de esa cuenta. */
  quedaCents: number
}

export function cajaPorMetodo(
  revenueByMethod: Record<string, number>,
  expenses: CajaGasto[],
  accounts: CajaCuenta[]
): { rows: CajaMetodo[]; gastosSinCuentaCents: number } {
  const gastos: Record<string, number> = {}
  let gastosSinCuentaCents = 0
  for (const e of expenses) {
    const amount = Number(e.amount_cents) || 0
    if (!e.account_id) {
      gastosSinCuentaCents += amount
      continue
    }
    const account = accounts.find((a) => a.id === e.account_id)
    const key = account?.payment_method || `cuenta:${e.account_id}`
    gastos[key] = (gastos[key] || 0) + amount
  }

  const keys = new Set([...Object.keys(revenueByMethod), ...Object.keys(gastos)])
  const rows = Array.from(keys).map((key) => {
    const ingresosCents = revenueByMethod[key] || 0
    const gastosCents = gastos[key] || 0
    return { key, ingresosCents, gastosCents, quedaCents: ingresosCents - gastosCents }
  })
  // Como antes: de mayor a menor ingreso; las cuentas que solo tuvieron gastos, al final.
  rows.sort((a, b) => b.ingresosCents - a.ingresosCents || b.gastosCents - a.gastosCents)
  return { rows, gastosSinCuentaCents }
}
