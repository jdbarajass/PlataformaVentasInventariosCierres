-- =====================================================================
-- SOLO YJBMOTOCOM (Supabase agwjqetdlgmqtnepaqzj). Corrección de datos del
-- 2026-12-03, pedida por el usuario. Correr en el SQL Editor de Supabase.
--
-- 1) 14 líneas vendidas SIN COSTO en septiembre y octubre (productos fuera
--    de catálogo). Como ya no se sabe el costo real, se pone el 70 % del
--    precio de venta (= se vendió con 30 % de ganancia: costo = precio × 0,7).
-- 2) CASCO TECH (28/11, YJBM-20261130-5403): era un montado. Costo real
--    $86.000 (lo que se le pagó a la otra tienda, gasto "Casco montado Tech",
--    ya pasado a la categoría "Montado") y se marca como montado.
--
-- Solo cambia el costo (y la marca de montado) de esas líneas: no toca
-- inventario, cuentas, pagos ni totales de venta. Cada UPDATE exige el valor
-- de hoy (costo 0 o 90.000), así que correrlo dos veces no cambia nada más.
-- =====================================================================

BEGIN;

-- 1) Costo = 70 % del precio de venta de cada unidad, redondeado al peso.
UPDATE public.order_items
SET cost_cents = ROUND(total_cents::numeric / qty * 0.7 / 100) * 100
WHERE cost_cents = 0
  AND id IN (
    'f956612f-76e7-45d0-aa85-a967e92a6344', -- 27/09 BASE TCOM                $25.000
    '2074d03d-a9e4-4f30-b4d6-88016f5acc70', -- 28/09 CASCO X ONE ABATIBLE     $190.000
    '3ef74811-c4d8-43d2-9b2a-4a3cba3643fa', -- 29/09 CHAQUETA PROTECCION      $140.000
    '375f28b7-3b55-4a5e-b0dc-b6ef42c2b964', -- 30/09 SILICONA SIOMONIZ         $20.000
    'b5eab093-8928-4f8e-8d70-67e36a8e2127', -- 03/10 CASCO SPARTAN FENIX      $380.000
    '6d5c8098-360f-4ad0-9738-a56148033973', -- 07/10 BASE KYV2                 $20.000
    '3d0d9648-7aaa-44a4-844c-8cc974352e5a', -- 22/10 pijama sin maletro        $75.000
    '53a29b28-0da5-4fa4-9e2f-e6888a75f725', -- 24/10 PIJAMA SIN MALETERO       $85.000
    'b3e5cdf1-5203-4274-821c-f601a9c937f7', -- 27/10 Q58MAX x2                $180.000
    '3b0254a3-0233-4acb-9579-fc557298baac', -- 27/10 Q58MAX x1                $120.000
    '848aa505-9d07-4e11-9bde-ef683a936fa4', -- 28/10 silicona simoniz          $20.000
    '5cddc17d-5f57-412b-a9f0-ce1ac3e29390', -- 30/10 LAVADO CASCO              $35.000
    'b4d2c0d0-1c6e-403c-92d1-274ed28e0594', -- 30/10 VISOR SHAFT 526 TORNASOL  $70.000
    'fa8c7595-48b0-4afd-8036-2b21c5937472'  -- 31/10 CASCO DE NIÑA            $100.000
  );

-- 2) CASCO TECH: costo real y marcado como montado.
UPDATE public.order_items
SET cost_cents = 8600000, is_mounted = true
WHERE id = '67cc9242-e2e0-4fd6-95c0-2794c719cc1f'
  AND cost_cents = 9000000;

-- Verificación: deben salir 15 filas, ninguna con costo 0.
SELECT oi.product_title, oi.qty, oi.total_cents / 100 AS venta, oi.cost_cents / 100 AS costo_unidad,
       oi.is_mounted, o.order_number
FROM public.order_items oi
JOIN public.orders o ON o.id = oi.order_id
WHERE oi.id IN (
  'f956612f-76e7-45d0-aa85-a967e92a6344', '2074d03d-a9e4-4f30-b4d6-88016f5acc70',
  '3ef74811-c4d8-43d2-9b2a-4a3cba3643fa', '375f28b7-3b55-4a5e-b0dc-b6ef42c2b964',
  'b5eab093-8928-4f8e-8d70-67e36a8e2127', '6d5c8098-360f-4ad0-9738-a56148033973',
  '3d0d9648-7aaa-44a4-844c-8cc974352e5a', '53a29b28-0da5-4fa4-9e2f-e6888a75f725',
  'b3e5cdf1-5203-4274-821c-f601a9c937f7', '3b0254a3-0233-4acb-9579-fc557298baac',
  '848aa505-9d07-4e11-9bde-ef683a936fa4', '5cddc17d-5f57-412b-a9f0-ce1ac3e29390',
  'b4d2c0d0-1c6e-403c-92d1-274ed28e0594', 'fa8c7595-48b0-4afd-8036-2b21c5937472',
  '67cc9242-e2e0-4fd6-95c0-2794c719cc1f'
)
ORDER BY o.created_at;

COMMIT;
