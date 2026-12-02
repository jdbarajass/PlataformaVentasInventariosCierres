import { NextRequest, NextResponse } from 'next/server'
import { getServiceSupabase, createAuthenticatedClient } from '@/lib/supabase'
import { requireAuth } from '@/lib/auth-helpers'
import { logAudit } from '@/lib/audit'
import { checkSufficientBalance } from '@/lib/account-balance'
import { expenseGmfCents } from '@/lib/finance/gmf'
import { z } from 'zod'

const expenseSchema = z.object({
  date: z.string().optional(),
  description: z.string().min(1, 'La descripción es obligatoria'),
  amount_cents: z.number().int().positive('El monto debe ser mayor a 0'),
  category: z.string().min(1, 'La categoría es obligatoria'),
  account_id: z.string().uuid().optional().nullable(),
  created_by: z.string().uuid().optional(),
  notes: z.string().max(2000).optional().nullable(),
  // Casilla "cobrar 4x1000": por defecto sí (solo aplica si la cuenta no es efectivo).
  apply_gmf: z.boolean().optional(),
  // true solo desde Ventas del Día (migración 00076): los gastos que el admin
  // anota en Finanzas o Presupuesto no se ven allá. Lo que registra un
  // vendedor siempre se ve (es su propio gasto).
  from_daily_sales: z.boolean().optional(),
})

// GET - Listar gastos operativos (filtros: from, to, category, daily_sales)
// daily_sales=1: solo los registrados desde Ventas del Día (migración 00076);
// lo usan Ventas del Día y el efectivo esperado de Cierres. Al vendedor, la RLS
// ya le devuelve solo esos, pase o no el filtro.
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request, ['admin', 'seller'])
    if (!auth.success) {
      return auth.response
    }

    const { searchParams } = new URL(request.url)
    const from = searchParams.get('from')
    const to = searchParams.get('to')
    const category = searchParams.get('category')
    const dailySalesOnly = searchParams.get('daily_sales') === '1'

    const supabase = createAuthenticatedClient(auth.token)

    let query = supabase
      .from('operating_expenses')
      .select('*')
      .order('date', { ascending: false })

    if (from) {
      query = query.gte('date', from)
    }
    if (to) {
      query = query.lte('date', to)
    }
    if (category) {
      query = query.eq('category', category)
    }
    if (dailySalesOnly) {
      query = query.eq('visible_in_daily_sales', true)
    }

    const { data, error } = await query

    if (error) {
      throw error
    }

    return NextResponse.json({ data })
  } catch (error) {
    console.error('Error fetching operating expenses:', error)
    return NextResponse.json(
      { error: 'Error al obtener los gastos operativos' },
      { status: 500 }
    )
  }
}

// POST - Registrar un gasto operativo (debita la cuenta indicada, si hay).
// Si la cuenta no es efectivo y apply_gmf no es false, la BD registra además
// el 4x1000 como gasto hijo en "4X1000 impuestos (Gastos Bancarios)" y descuenta el total
// (migración 00061, lib/finance/gmf.ts).
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth(request, ['admin', 'seller'])
    if (!auth.success) {
      return auth.response
    }

    const body = await request.json()
    const validation = expenseSchema.safeParse(body)

    if (!validation.success) {
      return NextResponse.json(
        { error: 'Datos inválidos', details: validation.error.errors },
        { status: 400 }
      )
    }

    const { date, description, amount_cents, category, account_id, created_by, notes } = validation.data
    const apply_gmf = validation.data.apply_gmf ?? true
    const visible_in_daily_sales = validation.data.from_daily_sales === true || auth.user.role !== 'admin'

    const supabase = getServiceSupabase()

    let gmf_cents = 0
    if (account_id) {
      const { data: account } = await supabase.from('accounts').select('payment_method').eq('id', account_id).maybeSingle()
      gmf_cents = expenseGmfCents(amount_cents, (account as any)?.payment_method, apply_gmf)
      const insufficient = await checkSufficientBalance(supabase, account_id, amount_cents + gmf_cents)
      if (insufficient) return insufficient
    }

    const { data: expense, error } = await (supabase.rpc as any)('record_operating_expense', {
      p_date: date || null,
      p_description: description,
      p_amount_cents: amount_cents,
      p_category: category,
      p_account_id: account_id || null,
      p_created_by: created_by || null,
      p_notes: notes?.trim() || null,
      p_apply_gmf: apply_gmf,
      p_visible_in_daily_sales: visible_in_daily_sales,
    })

    if (error) {
      throw error
    }

    await logAudit(supabase, {
      actorId: auth.user.id,
      actorEmail: auth.user.email,
      action: 'operating_expense_created',
      tableName: 'operating_expenses',
      recordId: (expense as any)?.id,
      newData: { description, amount_cents, category, gmf_cents: (expense as any)?.gmf_cents ?? gmf_cents, notes: notes?.trim() || null, visible_in_daily_sales },
    })

    return NextResponse.json({ data: expense }, { status: 201 })
  } catch (error) {
    console.error('Error creating operating expense:', error)
    return NextResponse.json(
      { error: 'Error al registrar el gasto' },
      { status: 500 }
    )
  }
}
