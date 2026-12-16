// Hoja "Inventario" (tallas). La columna Stock NO se escribe en tallas que ya
// existen: el archivo es una foto de cuando se exportó, y escribir ese número
// borraba del inventario todo lo vendido (o ajustado) después — la venta
// quedaba "sin descontar" y sin movimiento. Las cantidades se cambian en
// Inventario (ajuste atómico con movimiento). Las tallas nuevas (fila sin ID)
// sí entran con su stock, como antes. Van en dos llamadas separadas porque
// un upsert con filas de columnas distintas rellena con NULL las que faltan.
export async function importarTallas(
  supabase: { from: (t: string) => any },
  rows: Record<string, any>[],
  warnings: string[]
): Promise<{ imported: number; error?: string }> {
  const existentes = rows.filter((r) => r.id).map(({ stock_qty: _stock, ...resto }) => resto)
  const nuevas = rows.filter((r) => !r.id)
  const stockArchivo = new Map(rows.filter((r) => r.id).map((r) => [r.id as string, r.stock_qty as number]))

  // Cuántas tallas traían en el archivo un stock distinto al actual (solo
  // para avisar: no se aplica).
  let distintas = 0
  const ids = Array.from(stockArchivo.keys())
  for (let i = 0; i < ids.length; i += 150) {
    const { data } = await supabase.from('product_variants').select('id, stock_qty').in('id', ids.slice(i, i + 150))
    for (const v of (data as { id: string; stock_qty: number }[] | null) || []) {
      if (stockArchivo.get(v.id) !== v.stock_qty) distintas++
    }
  }
  if (distintas > 0) {
    warnings.push(
      `"Inventario": ${distintas} talla(s) traían en el archivo un stock distinto al actual. El stock de las tallas que ya existen no se importa (el archivo es de antes y borraría las ventas posteriores): si hace falta, ajústalo en Inventario.`
    )
  }

  let imported = 0
  for (const lote of [existentes, nuevas]) {
    if (lote.length === 0) continue
    const { data, error } = await supabase.from('product_variants').upsert(lote, { onConflict: 'id' }).select('id')
    if (error) return { imported, error: error.message }
    imported += data?.length || lote.length
  }
  return { imported }
}
