import { NextRequest, NextResponse } from 'next/server'
import { createAuthenticatedClient } from '@/lib/supabase'
import { requireAuth } from '@/lib/auth-helpers'
import { productVariantSchema } from '@/lib/validations/product'
import { variantConflictMessage } from '@/lib/variant-conflict-message'
import { ordenarPorTalla } from '@/lib/tallas'
import { ZodError } from 'zod'

// GET - Listar variantes (tallas/código de barras) de un producto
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
      .from('product_variants')
      .select('*')
      .eq('product_id', id)

    if (error) {
      throw error
    }

    // De menor a mayor (XS, S, M, L, XL, 2XL), no alfabético — ver lib/tallas.ts
    return NextResponse.json({ data: ordenarPorTalla(data || []) })
  } catch (error) {
    console.error('Error fetching product variants:', error)
    return NextResponse.json(
      { error: 'Error al obtener las variantes del producto' },
      { status: 500 }
    )
  }
}

// POST - Crear una variante nueva (talla/código de barras) para un producto
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  try {
    // Solo admin puede crear variantes de inventario (ver PUT/DELETE en
    // /api/product-variants/[id] para el mismo criterio).
    const auth = await requireAuth(request, ['admin'])
    if (!auth.success) {
      return auth.response
    }

    const supabase = createAuthenticatedClient(auth.token)

    const body = await request.json()
    const validatedData = productVariantSchema.parse(body)

    const { data: product } = await supabase
      .from('products')
      .select('id')
      .eq('id', id)
      .single()

    if (!product) {
      return NextResponse.json(
        { error: 'Producto no encontrado' },
        { status: 404 }
      )
    }

    const { data: variant, error } = await supabase
      .from('product_variants')
      // @ts-ignore - Supabase type inference issue
      .insert({ ...validatedData, product_id: id })
      .select()
      .single()

    if (error) {
      if (error.code === '23505') {
        return NextResponse.json({ error: variantConflictMessage(error) }, { status: 409 })
      }
      // 00078: primera talla de un producto que aún tiene unidades sin talla
      // (si se creara, el trigger de sincronización las borraría).
      if (error.message?.includes('sin talla')) {
        return NextResponse.json({ error: error.message }, { status: 400 })
      }
      throw error
    }

    return NextResponse.json(variant, { status: 201 })
  } catch (error) {
    // Datos inválidos (Zod): 400 con su mensaje, sin registrarlo como falla del servidor.
    if (error instanceof ZodError) {
      return NextResponse.json({ error: 'Datos de validación inválidos', details: error.errors }, { status: 400 })
    }
    console.error('Error creating product variant:', error)

    return NextResponse.json(
      { error: 'Error al crear la variante' },
      { status: 500 }
    )
  }
}
