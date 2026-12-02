import { NextRequest, NextResponse } from 'next/server'
import { createAuthenticatedClient } from '@/lib/supabase'
import { requireAuth } from '@/lib/auth-helpers'
import { logAudit } from '@/lib/audit'
import { z, ZodError } from 'zod'

const accountSchema = z.object({
  name: z.string().min(1, 'El nombre es obligatorio').max(100),
  payment_method: z.string().min(1, 'El método de pago es obligatorio'),
  color: z.string().optional().nullable(),
  sort_order: z.number().int().default(0),
})

// GET - Listar cuentas. Se mantiene disponible para 'seller' porque otras
// pantallas (Registrar Venta, Ventas del Día, Presupuesto, Fiado, Facturas)
// necesitan la lista de cuentas para elegir a cuál se acredita/debita un
// pago — igual que el software local, donde el combo de "cuenta" está en
// todos esos formularios. Lo que sí se oculta a 'seller' es el saldo
// (balance_cents): el módulo Cuentas en sí (saldos, movimientos, ajustes,
// transferencias, cierres) es 100% admin, ver /admin/cuentas y
// /api/account-movements.
export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request, ['admin', 'seller'])
    if (!auth.success) {
      return auth.response
    }

    const supabase = createAuthenticatedClient(auth.token)

    const { data, error } = await supabase
      .from('accounts')
      .select('*')
      .eq('active', true)
      .order('sort_order', { ascending: true })

    if (error) {
      throw error
    }

    // admin_readonly ve todo lo que vería un admin real (solo no puede
    // escribir, ver auth-helpers.ts) — antes solo se comparaba contra
    // 'admin' literal, así que este rol perdía balance_cents igual que
    // 'seller' (para quien sí es intencional ocultarlo, ver comentario
    // arriba) y el módulo Cuentas quedaba con "$ NaN" en todos los saldos.
    // `notes` es la misma información sensible que balance_cents (cómo
    // está distribuida en verdad la plata entre cuentas) -- se oculta
    // igual para 'seller', ver migración 00058.
    const canSeeBalance = auth.user.role === 'admin' || auth.user.role === 'admin_readonly'
    const sanitized = canSeeBalance
      ? data
      : (data || []).map(({ balance_cents, notes, ...rest }: any) => rest)

    return NextResponse.json({ data: sanitized })
  } catch (error) {
    console.error('Error fetching accounts:', error)
    return NextResponse.json(
      { error: 'Error al obtener las cuentas' },
      { status: 500 }
    )
  }
}

// POST - Crear una cuenta nueva (poco frecuente; ya existen las 6 por defecto)
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth(request, ['admin'])
    if (!auth.success) {
      return auth.response
    }

    const supabase = createAuthenticatedClient(auth.token)

    const body = await request.json()
    const validatedData = accountSchema.parse(body)

    const { data: account, error } = await supabase
      .from('accounts')
      // @ts-ignore - Supabase type inference issue
      .insert(validatedData)
      .select()
      .single()

    if (error) {
      if (error.code === '23505') {
        return NextResponse.json(
          { error: 'Ya existe una cuenta con ese nombre' },
          { status: 409 }
        )
      }
      throw error
    }

    await logAudit(supabase, {
      actorId: auth.user.id,
      actorEmail: auth.user.email,
      action: 'account_created',
      tableName: 'accounts',
      recordId: (account as any)?.id,
      newData: validatedData,
    })

    return NextResponse.json(account, { status: 201 })
  } catch (error) {
    // Datos inválidos (Zod): 400 con su mensaje, sin registrarlo como falla del servidor.
    if (error instanceof ZodError) {
      return NextResponse.json({ error: 'Datos de validación inválidos', details: error.errors }, { status: 400 })
    }
    console.error('Error creating account:', error)

    return NextResponse.json(
      { error: 'Error al crear la cuenta' },
      { status: 500 }
    )
  }
}
