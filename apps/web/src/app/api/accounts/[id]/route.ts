import { NextRequest, NextResponse } from 'next/server'
import { createAuthenticatedClient } from '@/lib/supabase'
import { requireAuth } from '@/lib/auth-helpers'
import { logAudit } from '@/lib/audit'
import { z, ZodError } from 'zod'

// Nunca se acepta balance_cents aquí: el saldo solo cambia a través de
// movimientos (adjust_account_balance / transfer_between_accounts), para
// que siempre quede un movimiento que explique cada cambio de saldo.
const accountUpdateSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  payment_method: z.string().min(1).optional(),
  color: z.string().optional().nullable(),
  active: z.boolean().optional(),
  sort_order: z.number().int().optional(),
  // Observación libre (ej. "700 mil están en Nu, 300 mil en Nequi") para
  // dejar constancia de movimientos de plata entre cuentas que no pasan
  // por el saldo real -- ver migración 00058.
  notes: z.string().max(2000).optional().nullable(),
})

// PUT - Actualizar datos de una cuenta (nunca el saldo directamente)
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  try {
    const auth = await requireAuth(request, ['admin'])
    if (!auth.success) {
      return auth.response
    }

    const supabase = createAuthenticatedClient(auth.token)

    const body = await request.json()
    const validatedData = accountUpdateSchema.parse(body)

    const { data: account, error } = await supabase
      .from('accounts')
      // @ts-ignore - Supabase type inference issue
      .update({ ...validatedData, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select()
      .single()

    if (error) {
      throw error
    }

    await logAudit(supabase, {
      actorId: auth.user.id,
      actorEmail: auth.user.email,
      action: 'account_updated',
      tableName: 'accounts',
      recordId: id,
      newData: validatedData,
    })

    return NextResponse.json(account)
  } catch (error) {
    // Datos inválidos (Zod): 400 con su mensaje, sin registrarlo como falla del servidor.
    if (error instanceof ZodError) {
      return NextResponse.json({ error: 'Datos de validación inválidos', details: error.errors }, { status: 400 })
    }
    console.error('Error updating account:', error)

    return NextResponse.json(
      { error: 'Error al actualizar la cuenta' },
      { status: 500 }
    )
  }
}
