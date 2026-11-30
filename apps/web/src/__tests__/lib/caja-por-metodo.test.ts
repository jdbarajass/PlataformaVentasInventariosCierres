import { describe, it, expect } from 'vitest'
import { cajaPorMetodo } from '@/lib/finance/caja-por-metodo'

const accounts = [
  { id: 'a-cash', payment_method: 'cash' },
  { id: 'a-nequi', payment_method: 'nequi' },
  { id: 'a-qr', payment_method: 'qr' },
  { id: 'a-x', payment_method: null },
]

describe('Por método de pago con gastos descontados (Ventas del Día)', () => {
  it('sin gastos, cada método queda igual a lo que entró', () => {
    const { rows, gastosSinCuentaCents } = cajaPorMetodo({ cash: 50_000_00, qr: 20_000_00 }, [], accounts)
    expect(rows).toEqual([
      { key: 'cash', ingresosCents: 50_000_00, gastosCents: 0, quedaCents: 50_000_00 },
      { key: 'qr', ingresosCents: 20_000_00, gastosCents: 0, quedaCents: 20_000_00 },
    ])
    expect(gastosSinCuentaCents).toBe(0)
  })

  it('descuenta cada gasto del método de su cuenta, con su 4x1000 hijo', () => {
    const { rows } = cajaPorMetodo(
      { cash: 500_000_00, nequi: 100_000_00 },
      [
        { amount_cents: 30_000_00, account_id: 'a-cash' },
        { amount_cents: 20_000_00, account_id: 'a-cash' },
        { amount_cents: 10_000_00, account_id: 'a-nequi' },
        { amount_cents: 40_00, account_id: 'a-nequi' }, // 4x1000 del de Nequi
      ],
      accounts
    )
    expect(rows.find((r) => r.key === 'cash')).toEqual({ key: 'cash', ingresosCents: 500_000_00, gastosCents: 50_000_00, quedaCents: 450_000_00 })
    expect(rows.find((r) => r.key === 'nequi')?.quedaCents).toBe(100_000_00 - 10_040_00)
  })

  it('un gasto de una cuenta sin ventas ese día sale al final, en negativo', () => {
    const { rows } = cajaPorMetodo({ cash: 100_000_00 }, [{ amount_cents: 15_000_00, account_id: 'a-qr' }], accounts)
    expect(rows.map((r) => r.key)).toEqual(['cash', 'qr'])
    expect(rows[1]).toEqual({ key: 'qr', ingresosCents: 0, gastosCents: 15_000_00, quedaCents: -15_000_00 })
  })

  it('los gastos sin cuenta no se descuentan de ningún método', () => {
    const { rows, gastosSinCuentaCents } = cajaPorMetodo({ cash: 100_000_00 }, [{ amount_cents: 5_000_00, account_id: null }], accounts)
    expect(rows).toEqual([{ key: 'cash', ingresosCents: 100_000_00, gastosCents: 0, quedaCents: 100_000_00 }])
    expect(gastosSinCuentaCents).toBe(5_000_00)
  })

  it('una cuenta sin método (o aún no cargada) se agrupa por su id', () => {
    const { rows } = cajaPorMetodo({}, [
      { amount_cents: 1_000_00, account_id: 'a-x' },
      { amount_cents: 2_000_00, account_id: 'desconocida' },
    ], accounts)
    expect(rows.map((r) => r.key).sort()).toEqual(['cuenta:a-x', 'cuenta:desconocida'])
  })
})
