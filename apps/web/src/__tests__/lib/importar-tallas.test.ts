import { describe, it, expect } from 'vitest'
import { importarTallas } from '@/lib/excel/importar-tallas'

// Revisión de inventario 2026-12-16: importar la hoja "Inventario" de un Excel
// exportado antes escribía su columna Stock en las tallas existentes, y así
// borraba del inventario todo lo vendido después de exportar.

function supabaseFalso(stockActual: Record<string, number>) {
  const upserts: Record<string, any>[][] = []
  const client = {
    from: () => ({
      select: () => ({
        in: async (_col: string, ids: string[]) => ({
          data: ids.filter((id) => id in stockActual).map((id) => ({ id, stock_qty: stockActual[id] })),
          error: null,
        }),
      }),
      upsert: (filas: Record<string, any>[]) => {
        upserts.push(filas)
        return { select: async () => ({ data: filas.map((f, i) => ({ id: f.id || `nueva-${i}` })), error: null }) }
      },
    }),
  }
  return { client, upserts }
}

describe('importarTallas (hoja Inventario del Excel)', () => {
  it('no escribe el stock de las tallas que ya existen y avisa si el archivo traía otro número', async () => {
    const { client, upserts } = supabaseFalso({ a: 3, b: 5 })
    const warnings: string[] = []
    const r = await importarTallas(
      client,
      [
        { id: 'a', product_id: 'p', talla: 'M', stock_qty: 10, cost_cents: 100 }, // se vendieron 7 después de exportar
        { id: 'b', product_id: 'p', talla: 'L', stock_qty: 5, cost_cents: 100 },
      ],
      warnings
    )
    expect(r).toEqual({ imported: 2 })
    expect(upserts).toHaveLength(1)
    for (const fila of upserts[0]) expect(fila).not.toHaveProperty('stock_qty')
    expect(upserts[0][0]).toMatchObject({ id: 'a', talla: 'M', cost_cents: 100 })
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('1 talla(s)')
  })

  it('las tallas nuevas (sin ID) sí entran con su stock, en una llamada aparte', async () => {
    const { client, upserts } = supabaseFalso({ a: 3 })
    const warnings: string[] = []
    const r = await importarTallas(
      client,
      [
        { id: 'a', product_id: 'p', talla: 'M', stock_qty: 3 },
        { product_id: 'p', talla: 'XL', stock_qty: 4 },
      ],
      warnings
    )
    expect(r.imported).toBe(2)
    expect(upserts).toHaveLength(2)
    expect(upserts[0]).toEqual([{ id: 'a', product_id: 'p', talla: 'M' }])
    expect(upserts[1]).toEqual([{ product_id: 'p', talla: 'XL', stock_qty: 4 }])
    expect(warnings).toHaveLength(0)
  })
})
