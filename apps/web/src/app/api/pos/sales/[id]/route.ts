import { NextRequest, NextResponse } from 'next/server'
import { getServiceSupabase, createAuthenticatedClient } from '@/lib/supabase'
import { requireAuth } from '@/lib/auth-helpers'
import { authorizeSaleChange, resolveSale, isPosRuleError } from '@/lib/pos-sale'
import { logAudit } from '@/lib/audit'
import { z } from 'zod'

const saleItemSchema = z
  .object({
    // Ausente/null = ítem manual fuera de catálogo (ver route.ts de POST).
    product_id: z.string().uuid().optional().nullable(),
    variant_id: z.string().uuid().optional().nullable(),
    manual_title: z.string().trim().min(1).optional(),
    manual_cost_cents: z.number().int().min(0).optional(),
    qty: z.number().int().positive(),
    price_cents: z.number().int().positive(),
    discount_cents: z.number().int().min(0).default(0),
    // Producto montado (00075): no da comisión a los vendedores.
    is_mounted: z.boolean().optional().default(false),
    // Montado vendido "Sin costo" (solo donde la tienda lo permite, ver
    // lib/montado-sin-costo.ts): el servidor guarda costo 0.
    without_cost: z.boolean().optional().default(false),
  })
  .refine((item) => item.product_id || item.manual_title, {
    message: 'El ítem debe tener product_id o un nombre manual (manual_title)',
    path: ['product_id'],
  })

const salePaymentSchema = z.object({
  method: z.enum(['card', 'transfer', 'wallet', 'cash', 'nequi', 'nu', 'qr', 'daviplata', 'other', 'addi', 'sistecredito']),
  method_detail: z.string().optional().nullable(),
  account_id: z.string().uuid().optional().nullable(),
  amount_cents: z.number().int().positive(),
})

const editSaleSchema = z.object({
  customer_name: z.string().optional().nullable(),
  customer_phone: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
  items: z.array(saleItemSchema).min(1, 'La venta debe tener al menos un producto'),
  payments: z.array(salePaymentSchema).min(1, 'La venta debe tener al menos un método de pago'),
  force: z.boolean().optional().default(false),
})

// GET - Detalle de una venta de mostrador (para precargar el formulario de edición)
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  try {
    const auth = await requireAuth(request, ['admin', 'seller'])
    if (!auth.success) {
      return auth.response
    }

    const supabase = createAuthenticatedClient(auth.token)
    const { data, error } = await supabase
      .from('orders')
      .select('*, order_items(*), payments(*)')
      .eq('id', id)
      .eq('channel', 'pos')
      .single()

    if (error || !data) {
      return NextResponse.json({ error: 'Venta no encontrada' }, { status: 404 })
    }

    return NextResponse.json({ data })
  } catch (error) {
    console.error('Error fetching POS sale:', error)
    return NextResponse.json({ error: 'Error al obtener la venta' }, { status: 500 })
  }
}

// PUT - Editar una venta de mostrador ya registrada: revierte por completo
// el stock/saldo de cuentas de la venta actual y vuelve a aplicarlos con los
// datos nuevos, conservando el mismo id/order_number (función edit_pos_sale).
// Igual que al cancelar, un vendedor necesita la autorización de un admin.
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  try {
    const auth = await requireAuth(request, ['admin', 'seller'])
    if (!auth.success) {
      return auth.response
    }

    const body = await request.json()
    const validation = editSaleSchema.safeParse(body)

    if (!validation.success) {
      return NextResponse.json(
        { error: 'Datos inválidos', details: validation.error.errors },
        { status: 400 }
      )
    }

    const authorization = await authorizeSaleChange(auth.user, body, 'Editar una venta')
    if (authorization.error !== undefined) {
      return NextResponse.json({ error: authorization.error }, { status: 403 })
    }

    const { customer_name, customer_phone, notes, items, payments, force } = validation.data

    const supabase = createAuthenticatedClient(auth.token)

    const { resolvedItems, resolvedPayments, subtotal_cents, discount_cents, total_cents } =
      await resolveSale(supabase, items, payments)

    const orderPayload = {
      customer_name: customer_name || null,
      customer_phone: customer_phone || null,
      subtotal_cents,
      discount_cents,
      total_cents,
      notes: notes || null,
    }

    const serviceSupabase = getServiceSupabase()
    const { data: order, error } = await (serviceSupabase.rpc as any)('edit_pos_sale', {
      p_order_id: id,
      p_order: orderPayload,
      p_items: resolvedItems,
      p_payments: resolvedPayments,
      p_force: force,
    })

    if (error) {
      if (error.message?.includes('no encontrada') || error.message?.includes('no encontrado')) {
        return NextResponse.json({ error: error.message }, { status: 404 })
      }
      if (isPosRuleError(error.message)) {
        return NextResponse.json({ error: error.message }, { status: 400 })
      }
      throw error
    }

    await logAudit(serviceSupabase, {
      actorId: auth.user.id,
      actorEmail: auth.user.email,
      action: 'pos_sale_edited',
      tableName: 'orders',
      recordId: id,
      newData: { ...orderPayload, authorized_by: authorization.authorizedBy },
    })

    return NextResponse.json({ data: order })
  } catch (error) {
    console.error('Error editing POS sale:', error)
    if (error instanceof Error && (
      error.message.includes('no encontrado') ||
      error.message.includes('no encontrada') ||
      error.message.includes('suma de los pagos') ||
      error.message.includes('descuento no puede ser mayor') ||
      error.message.includes('vender sin costo')
    )) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    return NextResponse.json({ error: 'Error al editar la venta' }, { status: 500 })
  }
}

// DELETE - Cancelar una venta de mostrador: revierte stock y saldo de
// cuentas (función atómica cancel_pos_sale). Un vendedor necesita que un admin
// lo autorice con sus credenciales, verificadas aquí en el servidor.
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  try {
    const auth = await requireAuth(request, ['admin', 'seller'])
    if (!auth.success) {
      return auth.response
    }

    const body = await request.json().catch(() => null)
    const authorization = await authorizeSaleChange(auth.user, body, 'Cancelar una venta')
    if (authorization.error !== undefined) {
      return NextResponse.json({ error: authorization.error }, { status: 403 })
    }

    const supabase = getServiceSupabase()
    const { error } = await (supabase.rpc as any)('cancel_pos_sale', {
      p_order_id: id,
    })

    if (error) {
      if (error.message?.includes('no encontrada')) {
        return NextResponse.json({ error: error.message }, { status: 404 })
      }
      // 00068: cancelar dos veces se rechaza ("ya está cancelada").
      if (isPosRuleError(error.message)) {
        return NextResponse.json({ error: error.message }, { status: 400 })
      }
      throw error
    }

    await logAudit(supabase, {
      actorId: auth.user.id,
      actorEmail: auth.user.email,
      action: 'pos_sale_cancelled',
      tableName: 'orders',
      recordId: id,
      newData: { authorized_by: authorization.authorizedBy },
    })

    return NextResponse.json({ message: 'Venta cancelada exitosamente', id: id })
  } catch (error) {
    console.error('Error cancelling POS sale:', error)
    return NextResponse.json(
      { error: 'Error al cancelar la venta' },
      { status: 500 }
    )
  }
}
