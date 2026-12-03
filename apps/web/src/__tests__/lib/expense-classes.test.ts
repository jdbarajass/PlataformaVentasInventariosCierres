import { describe, it, expect } from 'vitest'
import {
  expenseClass,
  isCoveredByFixed,
  countsInUtility,
  utilityExpenseCents,
  fixedMonthlyTotalCents,
  expenseCategoryNote,
} from '@/lib/finance/expense-classes'
import { EXPENSE_CATEGORIES, PAYROLL_TAX_CATEGORY } from '@/lib/expense-categories'
import { BRAND } from '@/config/brand'

const FIXED = { arriendo_cents: 100_000_00, sueldo_cents: 150_000_00, servicios_cents: 0, otros_gastos_cents: 5_000_00, dias_mes: 30 }

describe('expenseClass', () => {
  it('las categorías originales y desconocidas son operativo', () => {
    for (const c of ['Relleno Cascos', 'Devueltas de dinero', 'Sueldo', 'Arriendo', 'Luz', 'Otro', 'texto viejo', '', null]) {
      expect(expenseClass(c as any)).toBe('operativo')
    }
  })
  it('clasifica las nuevas', () => {
    expect(expenseClass('Gastos bancarios')).toBe('financiero')
    expect(expenseClass('Inversión')).toBe('inversion')
    expect(expenseClass('Retiro del dueño')).toBe('retiro')
  })
  it('"Montado" es pago de montado y no resta utilidad: el costo ya va en la venta (2026-12-03)', () => {
    expect(expenseClass('Montado')).toBe('montado')
    expect(expenseClass(' Montado ')).toBe('montado')
    expect(countsInUtility('Montado', FIXED)).toBe(false)
    expect(countsInUtility('Montado', null)).toBe(false)
  })
  it('"4X1000 impuestos (Gastos Bancarios)" es financiero y el nombre viejo también (00064)', () => {
    expect(expenseClass('4X1000 impuestos (Gastos Bancarios)')).toBe('financiero')
    expect(expenseClass('Gastos bancarios')).toBe('financiero')
    expect(EXPENSE_CATEGORIES).toContain('4X1000 impuestos (Gastos Bancarios)')
    expect(EXPENSE_CATEGORIES).not.toContain('Gastos bancarios')
  })
  it('"Gasto operativo" está en la lista y es operativo', () => {
    expect(EXPENSE_CATEGORIES).toContain('Gasto operativo')
    expect(expenseClass('Gasto operativo')).toBe('operativo')
  })
  it('las categorías originales siguen en la lista con el mismo nombre', () => {
    for (const c of ['Montado', 'Relleno Cascos', 'Devueltas de dinero', 'Sueldo', 'Arriendo', 'Luz', 'Otro']) {
      expect(EXPENSE_CATEGORIES).toContain(c)
    }
  })
})

describe('gastos fijos (sin doble conteo)', () => {
  it('Arriendo y Sueldo configurados no se restan otra vez', () => {
    expect(isCoveredByFixed('Arriendo', FIXED)).toBe(true)
    expect(isCoveredByFixed('Sueldo', FIXED)).toBe(true)
    expect(countsInUtility('Arriendo', FIXED)).toBe(false)
  })
  it('Luz/Servicios en 0 en Configuración sí cuentan', () => {
    expect(isCoveredByFixed('Luz', FIXED)).toBe(false)
    expect(countsInUtility('Luz', FIXED)).toBe(true)
    expect(countsInUtility('Servicios', FIXED)).toBe(true)
  })
  it('sin configuración, todo lo operativo cuenta', () => {
    expect(countsInUtility('Arriendo', null)).toBe(true)
  })
  it('total de gastos fijos', () => {
    expect(fixedMonthlyTotalCents(FIXED)).toBe(255_000_00)
    expect(fixedMonthlyTotalCents(null)).toBe(0)
  })
})

describe('utilityExpenseCents', () => {
  it('excluye retiros, inversiones y lo cubierto por gastos fijos', () => {
    const expenses = [
      { amount_cents: 1_000_00, category: 'Otro' },
      { amount_cents: 2_000_00, category: 'Gastos bancarios' },
      { amount_cents: 100_000_00, category: 'Arriendo' },
      { amount_cents: 50_000_00, category: 'Retiro del dueño' },
      { amount_cents: 30_000_00, category: 'Inversión' },
      { amount_cents: 4_000_00, category: 'Luz' },
      { amount_cents: 70_000_00, category: 'Montado' },
    ]
    expect(utilityExpenseCents(expenses, FIXED)).toBe(1_000_00 + 2_000_00 + 4_000_00)
    expect(utilityExpenseCents([], FIXED)).toBe(0)
  })
})

describe('expenseCategoryNote', () => {
  it('avisa en retiro, inversión y gasto fijo cubierto', () => {
    expect(expenseCategoryNote('Retiro del dueño')).toMatch(/no baja la utilidad/)
    expect(expenseCategoryNote('Inversión')).toMatch(/no baja la utilidad/)
    expect(expenseCategoryNote('Montado')).toMatch(/costo ya va en la venta/)
    expect(expenseCategoryNote('Arriendo', FIXED)).toMatch(/Gastos Fijos/)
    expect(expenseCategoryNote('Arriendo')).toBeNull()
    expect(expenseCategoryNote('Otro', FIXED)).toBeNull()
  })
})

describe('Planilla (seguridad social) — 2026-12-03', () => {
  it('va dentro del sueldo fijo: si el sueldo está configurado no resta otra vez', () => {
    expect(expenseClass(PAYROLL_TAX_CATEGORY)).toBe('operativo')
    expect(isCoveredByFixed(PAYROLL_TAX_CATEGORY, FIXED)).toBe(true)
    expect(countsInUtility(PAYROLL_TAX_CATEGORY, FIXED)).toBe(false)
    expect(countsInUtility(PAYROLL_TAX_CATEGORY, { ...FIXED, sueldo_cents: 0 })).toBe(true)
  })
  it('sale en la lista, justo después de "Sueldo", solo si la tienda la usa', () => {
    const i = EXPENSE_CATEGORIES.indexOf('Sueldo')
    if (BRAND.showPayrollTaxCategory) expect(EXPENSE_CATEGORIES[i + 1]).toBe(PAYROLL_TAX_CATEGORY)
    else expect(EXPENSE_CATEGORIES).not.toContain(PAYROLL_TAX_CATEGORY)
  })
})
