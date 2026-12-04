import { NextRequest, NextResponse } from 'next/server'
import { createAuthenticatedClient, getServiceSupabase } from '@/lib/supabase'
import { requireAuth } from '@/lib/auth-helpers'
import { resolveSale } from '@/lib/pos-sale'
import { logAudit } from '@/lib/audit'
import { loanSaleSchema, loadLoan, catalogCost, isLoanRuleError } from '@/lib/loans'
import { POS_PLACEHOLDER_EMAIL } from '@/lib/pos-placeholder-email'
import { MOUNTED_WITHOUT_COST_ENABLED } from '@/lib/montado-sin-costo'

// POST - "Lo vendí" (Debemos): vendimos a un cliente el producto que otro
// local nos prestó. Entra como venta de mostrador con ítem manual, así que
// NO toca nuestro inventario (la unidad era del otro local). La deuda sigue
// abierta hasta cerrarla (pagando o devolviendo una unidad igual).
// "Solo ganancia" (without_cost, solo donde la tienda lo permite, 00077): la
// venta es lo que queda en la tienda, con costo 0, y la deuda se cierra en la
// misma operación (al otro local se le pagó al momento, por fuera de la caja).
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  try {
    const auth = await requireAuth(request, ['admin', 'seller'])
    if (!auth.success) {
      return auth.response
    }

    const validation = loanSaleSchema.safeParse(await request.json())
    if (!validation.success) {
      return NextResponse.json(
        { error: validation.error.errors[0]?.message || 'Datos inválidos', details: validation.error.errors },
        { status: 400 }
      )
    }
    const { price_cents, cost_cents, payment, created_at, without_cost } = validation.data
    if (without_cost && !MOUNTED_WITHOUT_COST_ENABLED) {
      return NextResponse.json({ error: 'Esta tienda no permite vender sin costo' }, { status: 400 })
    }

    const supabase = createAuthenticatedClient(auth.token)
    const loan = await loadLoan(supabase, id)
    if (!loan) {
      return NextResponse.json({ error: 'Deuda no encontrada' }, { status: 404 })
    }
    if (loan.direction !== 'borrowed' || loan.status !== 'pending' || loan.sale_order_id) {
      return NextResponse.json({ error: 'Solo se vende una deuda pendiente que no se haya vendido' }, { status: 400 })
    }

    // Costo: el que se escriba, o el del catálogo si el producto existe. Si
    // después se le paga en plata al otro local, el costo pasa a ser lo pagado.
    const cost = without_cost ? 0 : cost_cents || (await catalogCost(supabase, loan.product_id, loan.variant_id))
    if (!without_cost && !cost) {
      return NextResponse.json({ error: 'Escribe el costo del producto (cuánto nos cuesta)' }, { status: 400 })
    }

    const { resolvedItems, resolvedPayments, subtotal_cents, discount_cents, total_cents } = await resolveSale(
      supabase,
      // Montado (00075): el producto es de otro local que nos lo "montó"; no da
      // comisión a los vendedores. sell_borrowed_loan pasa los ítems tal cual
      // a create_pos_sale, que guarda is_mounted.
      [{ product_id: null, manual_title: loan.product_title, manual_cost_cents: cost, qty: 1, price_cents, is_mounted: true, without_cost }],
      [{ ...payment, amount_cents: price_cents }]
    )

    const service = getServiceSupabase()
    const { data, error } = await (service.rpc as any)('sell_borrowed_loan', {
      p_loan_id: id,
      p_order: {
        customer_email: POS_PLACEHOLDER_EMAIL,
        seller_id: auth.user.id,
        subtotal_cents,
        discount_cents,
        total_cents,
        notes: `Producto prestado por ${loan.warehouse}`,
        metadata: { loan_id: id },
      },
      p_items: resolvedItems,
      p_payments: resolvedPayments,
      p_created_at: created_at || null,
      // Solo se manda si es "Solo ganancia": así sirve también con la función
      // de antes de la 00077.
      ...(without_cost ? { p_paid_outside: true } : {}),
    })

    if (error) {
      if (isLoanRuleError(error.message)) {
        return NextResponse.json({ error: error.message }, { status: 400 })
      }
      throw error
    }

    await logAudit(service, {
      actorId: auth.user.id,
      actorEmail: auth.user.email,
      action: 'loan_borrowed_sold',
      tableName: 'loans',
      recordId: id,
      newData: { sale_order_id: (data as any)?.sale_order_id, price_cents, method: payment.method, without_cost },
    })

    return NextResponse.json(data)
  } catch (error) {
    console.error('Error selling borrowed loan:', error)
    if (error instanceof Error && isLoanRuleError(error.message)) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    return NextResponse.json({ error: 'Error al registrar la venta' }, { status: 500 })
  }
}
