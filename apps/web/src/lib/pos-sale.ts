import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { verifyAdminAuthorization } from '@/lib/admin-authorization'
import { MOUNTED_WITHOUT_COST_ENABLED } from '@/lib/montado-sin-costo'

export interface SaleItemInput {
  // Ausente/null = ítem manual fuera de catálogo (igual que el software
  // local, que permite vender un producto que no está en inventario con
  // nombre/costo/precio libres) — en ese caso manual_title es obligatorio.
  product_id?: string | null
  variant_id?: string | null
  manual_title?: string
  manual_cost_cents?: number
  qty: number
  price_cents: number
  discount_cents?: number
  /** Producto montado (00075): no da comisión a los vendedores. */
  is_mounted?: boolean
  /** Montado vendido "Sin costo" (lib/montado-sin-costo.ts): se guarda con costo 0. */
  without_cost?: boolean
}

export interface SalePaymentInput {
  method: string
  method_detail?: string | null
  account_id?: string | null
  amount_cents: number
}

const defaultCommissionRates: Record<string, number> = {
  cash: 0, transfer: 0, wallet: 0, nequi: 0, daviplata: 0, addi: 0, card: 0, other: 0, nu: 0, qr: 0, sistecredito: 0,
}

const saleChangeAuthorizationSchema = z.object({
  adminEmail: z.string().email(),
  adminPassword: z.string().min(1),
})

/**
 * Cancelar o editar una venta: un admin pasa directo; un vendedor necesita las
 * credenciales de un admin en el cuerpo de la petición, verificadas en el
 * servidor. Devuelve quién autorizó, o el mensaje de error para responder 403.
 */
export async function authorizeSaleChange(
  user: { email: string; role: string },
  body: unknown,
  action: string
): Promise<{ authorizedBy: string; error?: undefined } | { error: string; authorizedBy?: undefined }> {
  if (user.role === 'admin') return { authorizedBy: user.email }

  const authorization = saleChangeAuthorizationSchema.safeParse(body)
  if (!authorization.success) {
    return { error: `${action} requiere autorización de un admin` }
  }
  const adminEmail = await verifyAdminAuthorization(authorization.data.adminEmail, authorization.data.adminPassword)
  if (!adminEmail) return { error: 'Credenciales de admin incorrectas' }
  return { authorizedBy: adminEmail }
}

/**
 * Resuelve título/SKU/imagen/costo reales de cada producto/variante desde la
 * BD (nunca se confía en eso si vino del cliente), calcula subtotal/descuento
 * /total y la comisión informativa por pago. Usado tanto por POST /api/pos/sales
 * (crear) como por PUT /api/pos/sales/[id] (editar) para no duplicar la lógica.
 */
export async function resolveSale(
  supabase: SupabaseClient,
  items: SaleItemInput[],
  payments: SalePaymentInput[]
) {
  const productIds = Array.from(new Set(items.map((i) => i.product_id).filter(Boolean))) as string[]
  const { data: products, error: productsError } =
    productIds.length > 0
      ? await supabase.from('products').select('id, title, sku, images, cost_cents').in('id', productIds)
      : { data: [], error: null }

  if (productsError) throw productsError

  const productsById = new Map((products || []).map((p: any) => [p.id, p]))

  const variantIds = items.map((i) => i.variant_id).filter(Boolean) as string[]
  let variantsById = new Map<string, any>()
  if (variantIds.length > 0) {
    const { data: variants, error: variantsError } = await supabase
      .from('product_variants')
      .select('id, product_id, talla, cost_cents, stock_qty')
      .in('id', variantIds)

    if (variantsError) throw variantsError
    variantsById = new Map((variants || []).map((v: any) => [v.id, v]))
  }

  for (const item of items) {
    if (!item.product_id) {
      if (!item.manual_title?.trim()) {
        throw new Error('Los ítems fuera de catálogo requieren un nombre')
      }
      continue
    }
    const product = productsById.get(item.product_id)
    if (!product) {
      // `active` solo controla si el producto se muestra en la tienda
      // online, no si se puede vender por mostrador — el POS ya es una
      // operación interna protegida por requireAuth (igual que se corrigió
      // en /api/pos/search, ver docs/UNIFICACION_YJBMOTOCOM.md sección 21).
      // Antes esta función sí bloqueaba productos inactivos, así que un
      // producto podía aparecer en el buscador de Registrar Venta pero
      // fallar al confirmar la venta.
      throw new Error(`Producto no encontrado: ${item.product_id}`)
    }
    if (item.variant_id && !variantsById.has(item.variant_id)) {
      throw new Error(`Variante no encontrada: ${item.variant_id}`)
    }
    // La talla debe ser de ese producto: si no, el descuento iría a la talla
    // de otro producto y este quedaría sin descontar.
    if (item.variant_id && variantsById.get(item.variant_id).product_id !== item.product_id) {
      throw new Error(`Variante no encontrada para "${product.title}": vuelve a escoger la talla`)
    }
  }

  for (const item of items) {
    if (item.without_cost && !MOUNTED_WITHOUT_COST_ENABLED) {
      throw new Error('Esta tienda no permite vender sin costo')
    }
    if (item.without_cost && !item.is_mounted) {
      throw new Error('Solo un producto montado se puede vender sin costo')
    }
  }

  const resolvedItems = items.map((item) => {
    const discount_cents = item.discount_cents || 0
    // Montado "Sin costo": la venta es solo lo que queda en la tienda.
    const sinCosto = MOUNTED_WITHOUT_COST_ENABLED && !!item.is_mounted && !!item.without_cost
    const total_cents = item.qty * item.price_cents - discount_cents

    // Ítem manual fuera de catálogo: sin product_id, se usa lo que el
    // usuario escribió (nombre/costo) tal cual, igual que el software local.
    if (!item.product_id) {
      return {
        product_id: null,
        variant_id: null,
        product_title: item.manual_title!.trim(),
        product_sku: null,
        product_image: null,
        product_talla: null,
        qty: item.qty,
        price_cents: item.price_cents,
        cost_cents: sinCosto ? 0 : item.manual_cost_cents || 0,
        discount_cents,
        total_cents,
        is_mounted: !!item.is_mounted,
      }
    }

    const product = productsById.get(item.product_id)
    const variant = item.variant_id ? variantsById.get(item.variant_id) : null
    return {
      product_id: item.product_id,
      variant_id: item.variant_id || null,
      product_title: product.title,
      product_sku: product.sku,
      product_image: (product.images && product.images[0]) || null,
      product_talla: variant?.talla || null,
      qty: item.qty,
      price_cents: item.price_cents,
      cost_cents: sinCosto ? 0 : variant ? variant.cost_cents : product.cost_cents,
      discount_cents,
      total_cents,
      is_mounted: !!item.is_mounted,
    }
  })

  const subtotal_cents = items.reduce((sum, i) => sum + i.qty * i.price_cents, 0)
  const discount_cents = items.reduce((sum, i) => sum + (i.discount_cents || 0), 0)
  // El descuento no puede superar el total del carrito, igual que el
  // software local ("El descuento no puede ser mayor al total del carrito").
  if (discount_cents > subtotal_cents) {
    throw new Error('El descuento no puede ser mayor al total del carrito')
  }
  const total_cents = subtotal_cents - discount_cents

  // La suma de pagos combinados debe ser EXACTA al total, igual que el
  // software local (no se calcula vuelto dentro del sistema: si el cliente
  // paga de más en efectivo, el vendedor entrega el vuelto por fuera y
  // registra solo el monto que aplica a la venta).
  const paymentsSum = payments.reduce((sum, p) => sum + p.amount_cents, 0)
  if (paymentsSum !== total_cents) {
    throw new Error(
      paymentsSum < total_cents
        ? `La suma de los pagos es menor al total de la venta (faltan ${total_cents - paymentsSum} centavos)`
        : `La suma de los pagos supera el total de la venta (sobran ${paymentsSum - total_cents} centavos) — ajusta el monto o registra el vuelto por fuera`
    )
  }

  // Comisión informativa por método (se traslada al cliente como sobreprecio:
  // no afecta el total de la venta ni la ganancia registrada).
  const { data: settings } = await supabase
    .from('store_settings')
    .select('pos_commission_rates')
    .eq('id', 1)
    .single()
  const rates: Record<string, number> = {
    ...defaultCommissionRates,
    ...((settings as any)?.pos_commission_rates || {}),
  }

  const resolvedPayments = payments.map((p) => ({
    method: p.method,
    method_detail: p.method_detail || null,
    account_id: p.account_id || null,
    amount_cents: p.amount_cents,
    commission_cents: Math.round((p.amount_cents * (rates[p.method] || 0)) / 100),
  }))

  return { resolvedItems, resolvedPayments, subtotal_cents, discount_cents, total_cents }
}

/**
 * Errores de regla de negocio que lanzan las funciones de venta de la base
 * (00068) y que se muestran tal cual al usuario (400), en vez del genérico
 * "Error al registrar/editar/cancelar la venta".
 */
export function isPosRuleError(message: string | undefined): boolean {
  if (!message) return false
  return [
    'ya está cancelada',
    'debe tener una cuenta',
    'solo para ventas con un pago',
    'Stock insuficiente',
    'no encontrada',
    'no encontrado',
    'tiene tallas', // 00073: producto con tallas vendido sin elegir talla (auditoría B7)
  ].some((s) => message.includes(s))
}
