// @ts-nocheck
import { NextRequest, NextResponse } from 'next/server'
import { getServiceSupabase, createAuthenticatedClient } from '@/lib/supabase'
import { productSchema } from '@/lib/validations/product'
import { requireAuth } from '@/lib/auth-helpers'
import { ZodError } from 'zod'

// GET - Obtener producto por ID
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  try {
    const supabase = getServiceSupabase()

    const { data: product, error } = await supabase
      .from('products')
      .select('*, categories(name, slug)')
      .eq('id', id)
      .single()

    if (error || !product) {
      return NextResponse.json(
        { error: 'Producto no encontrado' },
        { status: 404 }
      )
    }

    // Ruta pública: sin el % del precio mínimo al cliente (solo admin, se lee
    // de /api/products). cost_cents sigue saliendo — pendiente en
    // docs/PENDIENTES.md.
    const { client_min_markup_pct: _pct, ...publicProduct } = product
    return NextResponse.json(publicProduct)
  } catch (error) {
    console.error('Error fetching product:', error)
    return NextResponse.json(
      { error: 'Error interno del servidor' },
      { status: 500 }
    )
  }
}

// PUT - Actualizar producto
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  try {
    // Validate authentication and role
    const auth = await requireAuth(request, ['admin', 'seller'])
    if (!auth.success) {
      return auth.response
    }

    // Use authenticated client (respects RLS)
    const supabase = createAuthenticatedClient(auth.token)

    const body = await request.json()

    // Validar datos con Zod.
    // stock_qty se descarta a propósito (auditoría B11): un formulario abierto
    // mandaba el número que tenía al abrirse y borraba las ventas que entraron
    // mientras tanto, sin dejar movimiento. El stock solo cambia por ventas,
    // Ingresar o /api/inventory/adjust (con su movimiento y auditoría).
    const { stock_qty: stockIgnorado, ...validatedData } = productSchema.parse(body)
    void stockIgnorado

    // Actualizar producto
    // @ts-ignore - Supabase type inference issue
    const { data: product, error } = await supabase
      .from('products')
      .update({
        ...validatedData,
        slug: body.slug, // El slug viene del formulario
        // Guardar con "Producto activo" marcado es la forma de restaurar
        // uno que se había eliminado — limpia deleted_at para que vuelva
        // a aparecer en Registrar Venta/Cambios (ver migración 00040).
        // JSON.stringify descarta las llaves en `undefined`, así que no
        // toca deleted_at cuando active sigue en false (ej. un producto
        // recién ingresado desde "Ingresar", nunca eliminado).
        deleted_at: validatedData.active ? null : undefined,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select()
      .single()

    if (error) {
      console.error('Error updating product:', error)
      return NextResponse.json(
        { error: 'Error al actualizar producto: ' + error.message },
        { status: 500 }
      )
    }

    // Registrar auditoría (TODO: agregar a audit_logs)

    return NextResponse.json(product)
  } catch (error) {
    // Datos inválidos (Zod): 400 con su mensaje, sin registrarlo como falla del servidor.
    if (error instanceof ZodError) {
      return NextResponse.json({ error: 'Datos de validación inválidos', details: error.errors }, { status: 400 })
    }
    console.error('Error updating product:', error)

    return NextResponse.json(
      { error: 'Error interno del servidor' },
      { status: 500 }
    )
  }
}

// DELETE - Eliminar producto
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  try {
    // Validate authentication and role
    const auth = await requireAuth(request, ['admin', 'seller'])
    if (!auth.success) {
      return auth.response
    }

    // Use authenticated client (respects RLS)
    const supabase = createAuthenticatedClient(auth.token)

    // Verificar si el producto existe
    const { data: product } = await supabase
      .from('products')
      .select('id, title')
      .eq('id', id)
      .single()

    if (!product) {
      return NextResponse.json(
        { error: 'Producto no encontrado' },
        { status: 404 }
      )
    }

    // Soft delete: Marcar como inactivo en lugar de eliminar
    // Esto preserva el historial de órdenes
    // deleted_at (además de active) marca que esto fue un borrado real —
    // a diferencia de un producto simplemente "sin publicar todavía"
    // (ver migración 00040) — para que Registrar Venta/Cambios puedan
    // dejar de mostrarlo sin esconder los que "Ingresar" crea a propósito
    // con active=false.
    const { error: updateError } = await supabase
      .from('products')
      .update({ active: false, deleted_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq('id', id)

    if (updateError) {
      console.error('Error deleting product:', updateError)
      return NextResponse.json(
        { error: 'Error al eliminar producto: ' + updateError.message },
        { status: 500 }
      )
    }

    // Registrar auditoría (TODO: agregar a audit_logs)

    return NextResponse.json({
      message: 'Producto eliminado exitosamente',
      id: id,
    })
  } catch (error) {
    console.error('Error deleting product:', error)
    return NextResponse.json(
      { error: 'Error interno del servidor' },
      { status: 500 }
    )
  }
}
