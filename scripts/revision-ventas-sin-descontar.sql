-- =====================================================
-- ¿Hay ventas que no bajaron el inventario? — SOLO LECTURA
-- =====================================================
-- Revisión del 2026-12-16. Lista, caso por caso (factura, fecha, producto),
-- las ventas de los últimos 60 días que NO descontaron todo del inventario,
-- y por qué. Son solo SELECT: no crea, cambia ni borra nada.
--
-- Cómo usarlo: Supabase (el de la tienda que se quiere revisar) -> SQL Editor
-- -> pegar TODO -> Run. Para otro rango, cambiar '60 days' abajo.
--
-- Qué significa cada "motivo":
--   1 Fuera de catálogo con nombre de un producto nuestro: se vendió como
--     "Producto fuera de catálogo" y no descontó. Si era de este local, hay
--     que bajarlo a mano (Inventario -> Salida) y venderlo desde el catálogo.
--   2 Vendido con más unidades de las que decía el sistema: se forzó la venta
--     y solo bajó lo que había (el stock no queda negativo). Si después se
--     ingresó mercancía, esa unidad vendida quedó contando de más.
--   3 Producto del catálogo vendido sin movimiento de venta: no debería pasar.
--     (Puede salir en ventas viejas editadas sin talla, de antes de la 00073.)
--   4 Producto con tallas cuyo total no es la suma de sus tallas.
--   5 Cambio de producto con un solo lado (antes de la 00078 podía quedar
--     medio cambio).
-- =====================================================

WITH params AS (
    SELECT NOW() - INTERVAL '60 days' AS desde
),
vendidos AS (
    SELECT o.order_number, o.created_at AS vendido_en, oi.*
    FROM public.order_items oi
    JOIN public.orders o ON o.id = oi.order_id, params
    WHERE o.created_at >= params.desde
      AND o.status NOT IN ('cancelled', 'refunded')
      AND (o.channel = 'pos' OR o.payment_status = 'paid')
)
SELECT * FROM (
    -- 1
    SELECT 1 AS motivo, 'Fuera de catálogo con nombre de un producto nuestro' AS que_paso,
           v.order_number AS factura, (v.vendido_en AT TIME ZONE 'America/Bogota')::date AS fecha,
           v.product_title AS vendido_como, p.title AS producto_del_catalogo, v.qty AS unidades_sin_descontar
    FROM vendidos v
    JOIN LATERAL (
        SELECT p.title FROM public.products p
        WHERE p.deleted_at IS NULL
          AND (lower(trim(p.title)) = lower(trim(v.product_title))
               OR (length(trim(v.product_title)) >= 6 AND lower(p.title) LIKE '%' || lower(trim(v.product_title)) || '%'))
        ORDER BY length(p.title) LIMIT 1
    ) p ON TRUE
    WHERE v.product_id IS NULL AND v.variant_id IS NULL

    UNION ALL
    -- 2
    SELECT 2, 'Vendido con más unidades de las que decía el sistema',
           v.order_number, (v.vendido_en AT TIME ZONE 'America/Bogota')::date,
           v.product_title || COALESCE(' (talla ' || v.product_talla || ')', ''), NULL,
           v.qty - v.stock_deducted
    FROM vendidos v
    WHERE v.stock_deducted IS NOT NULL AND v.stock_deducted < v.qty

    UNION ALL
    -- 3
    SELECT 3, 'Producto del catálogo vendido sin movimiento de venta',
           v.order_number, (v.vendido_en AT TIME ZONE 'America/Bogota')::date,
           v.product_title || COALESCE(' (talla ' || v.product_talla || ')', ''), NULL, v.qty
    FROM vendidos v
    WHERE (v.product_id IS NOT NULL OR v.variant_id IS NOT NULL)
      AND NOT EXISTS (
          SELECT 1 FROM public.inventory_movements m
          WHERE m.reference_id = v.order_id AND m.type = 'sale'
            AND m.product_id IS NOT DISTINCT FROM v.product_id
            AND m.variant_id IS NOT DISTINCT FROM v.variant_id
      )

    UNION ALL
    -- 4
    SELECT 4, 'Total del producto distinto a la suma de sus tallas',
           NULL, NULL, p.title,
           'total ' || p.stock_qty || ' / suma tallas ' || s.suma, p.stock_qty - s.suma
    FROM public.products p
    JOIN (SELECT product_id, SUM(stock_qty)::int AS suma FROM public.product_variants
          WHERE active = true GROUP BY product_id) s ON s.product_id = p.id
    WHERE p.deleted_at IS NULL AND p.stock_qty <> s.suma

    UNION ALL
    -- 5
    SELECT 5, 'Cambio de producto con un solo lado',
           m.reference_id::text, (MIN(m.created_at) AT TIME ZONE 'America/Bogota')::date,
           string_agg(COALESCE(p.title, '?'), ' / '), NULL, SUM(m.qty)::int
    FROM public.inventory_movements m
    LEFT JOIN public.products p ON p.id = m.product_id, params
    WHERE m.type = 'exchange' AND m.created_at >= params.desde
    GROUP BY m.reference_id
    HAVING COUNT(*) <> 2
) r
ORDER BY motivo, fecha DESC NULLS LAST, factura;
