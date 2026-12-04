// Producto montado vendido "Sin costo" (pedido del usuario, 2026-12-04; solo
// donde BRAND.allowMountedWithoutCost está encendido, hoy YBMOTOCOM).
//
// Cómo trabajan en la tienda: llega un cliente pidiendo algo que no hay; se
// trae de otro local (que "nos lo monta"), el cliente paga, por ejemplo,
// $100.000 y a ese local se le devuelven sus $70.000 al momento. En la tienda
// solo quedan $30.000. Las vendedoras no quieren anotar el costo: anotan la
// venta por lo que queda ($30.000) y "Sin costo", así la caja y la utilidad
// suben exactamente esos $30.000 y no hay que anotar ningún gasto "Montado".
//
// Al vender, cada línea marcada "Montado" pregunta "Costo y venta" o "Solo
// ganancia" (en el código, "Sin costo" = Solo ganancia).
// "Sin costo" guarda cost_cents = 0 (el servidor lo fuerza, resolveSale). No
// hay columna nueva: una línea montada con costo 0 es una venta "Sin costo",
// y así se reconoce al editarla y en los avisos de "ventas sin costo".

import { BRAND } from '@/config/brand'

export const MOUNTED_WITHOUT_COST_ENABLED: boolean = BRAND.allowMountedWithoutCost

export const SIN_COSTO_AYUDA =
  'Solo ganancia: escribe como precio solo lo que queda en la tienda (ej. el cliente paga $100.000 y al otro local se le devuelven $70.000 → precio $30.000). No anotes gasto «Montado» por esa venta.'

/** Línea del carrito: `without_cost` undefined = todavía no se ha escogido. */
export interface MountedCostChoice {
  is_mounted?: boolean
  without_cost?: boolean
  cost_cents: number
}

/** Costo que de verdad se va a guardar para la línea. */
export function effectiveCostCents(line: MountedCostChoice, enabled = MOUNTED_WITHOUT_COST_ENABLED): number {
  return enabled && line.is_mounted && line.without_cost ? 0 : line.cost_cents
}

/** Índice de la primera línea montada sin "Costo y venta / Solo ganancia" escogido, o -1. */
export function pendingMountedCostChoice<T extends MountedCostChoice>(
  lines: T[],
  enabled = MOUNTED_WITHOUT_COST_ENABLED
): number {
  if (!enabled) return -1
  return lines.findIndex((l) => !!l.is_mounted && typeof l.without_cost !== 'boolean')
}

/**
 * Ítem fuera de catálogo del carrito que se quedó sin costo. Un montado
 * "Solo ganancia" va con costo 0 a propósito, así que no cuenta.
 */
export function manualLineMissingCost(
  line: MountedCostChoice & { product_id: string | null },
  enabled = MOUNTED_WITHOUT_COST_ENABLED
): boolean {
  if (line.product_id) return false
  if (enabled && line.is_mounted && line.without_cost === true) return false
  return line.cost_cents <= 0
}

/** Ítem ya guardado que se vendió "Sin costo" (montado con costo 0). */
export function isMountedWithoutCost(
  item: { is_mounted?: boolean | null; cost_cents?: number | null },
  enabled = MOUNTED_WITHOUT_COST_ENABLED
): boolean {
  return enabled && !!item.is_mounted && !item.cost_cents
}
