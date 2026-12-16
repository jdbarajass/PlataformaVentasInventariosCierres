import { NextRequest, NextResponse } from 'next/server'
import { getServiceSupabase } from '@/lib/supabase'
import { requireAuth } from '@/lib/auth-helpers'
import { z } from 'zod'

const sideSchema = z.object({
  productId: z.string().uuid(),
  variantId: z.string().uuid().optional().nullable(),
  // Talla estándar elegida en "Producto que ENTRA" cuando el producto
  // todavía no tiene esa talla registrada como variante (ej. el cliente
  // devuelve una XS de un casco que hoy solo tiene M/L/XL con stock) — se
  // usa solo cuando variantId viene vacío, para crear esa variante al vuelo
  // en vez de bloquear el cambio por no tenerla ya cargada.
  talla: z.string().trim().min(1).max(20).optional().nullable(),
  // Cuántas unidades cambian de lado (cada lado tiene su propia cantidad,
  // no tienen que coincidir: ej. 3 cascos talla M por 3 talla L).
  qty: z.number().int().positive().default(1),
})

const exchangeSchema = z.object({
  sale: sideSchema, // se entrega al cliente — el inventario BAJA
  entra: sideSchema, // lo devuelve el cliente — el inventario SUBE
})

// Reglas de exchange_inventory (00078) que se muestran tal cual (400).
const REGLAS = [
  'solo tiene',
  'tiene tallas',
  'no tiene tallas',
  'no es de ese producto',
  'son el mismo',
  'no encontrado',
  'mayores a cero',
  'sin talla',
]

// POST - Cambio físico de producto: el cliente devuelve un artículo y se
// lleva otro (ej. la misma talla de casco en otro color/talla) — descuenta
// del que sale y suma al que entra, ambos como movimiento tipo 'exchange'
// enlazados por el mismo reference_id. Admin y vendedor (igual que
// Registrar Venta, es una operación normal de mostrador, no administrativa).
//
// Todo va en la función atómica exchange_inventory (migración 00078): antes
// esta ruta leía el stock, lo sumaba aquí y escribía el número, y una venta
// que entrara en medio quedaba pisada (sin descontar).
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAuth(request, ['admin', 'seller'])
    if (!auth.success) {
      return auth.response
    }

    const body = await request.json()
    const validation = exchangeSchema.safeParse(body)
    if (!validation.success) {
      return NextResponse.json({ error: 'Datos inválidos', details: validation.error.errors }, { status: 400 })
    }
    const { sale, entra } = validation.data

    const supabase = getServiceSupabase()
    const { data, error } = await (supabase.rpc as any)('exchange_inventory', {
      p_sale_product_id: sale.productId,
      p_sale_variant_id: sale.variantId || null,
      p_sale_qty: sale.qty,
      p_in_product_id: entra.productId,
      p_in_variant_id: entra.variantId || null,
      p_in_talla: entra.variantId ? null : entra.talla || null,
      p_in_qty: entra.qty,
      p_created_by: auth.user.id,
    })

    if (error) {
      if (REGLAS.some((r) => error.message?.includes(r))) {
        return NextResponse.json({ error: error.message }, { status: 400 })
      }
      throw error
    }

    const row = (Array.isArray(data) ? data[0] : data) as
      | { sale_new_stock: number; entra_new_stock: number; exchange_id: string }
      | undefined

    return NextResponse.json({
      data: {
        saleNewStock: row?.sale_new_stock,
        entraNewStock: row?.entra_new_stock,
        referenceId: row?.exchange_id,
      },
    })
  } catch (error) {
    console.error('Error processing product exchange:', error)
    return NextResponse.json({ error: 'Error al procesar el cambio' }, { status: 500 })
  }
}
