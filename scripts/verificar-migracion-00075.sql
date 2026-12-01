-- =====================================================
-- Verificación de la migración 00075 (productos montados)
-- =====================================================
-- Pegar en Supabase → SQL Editor DESPUÉS de correr
-- supabase/migrations/00075_productos_montados.sql. Solo lee, no cambia nada.
--
-- Debe dar UNA fila con las tres columnas en true:
--   columna_creada        → existe order_items.is_mounted
--   venta_guarda_montado  → create_pos_sale ya guarda la marca
--   editar_guarda_montado → edit_pos_sale ya guarda la marca
-- =====================================================

SELECT
    EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'order_items' AND column_name = 'is_mounted'
    ) AS columna_creada,
    pg_get_functiondef('public.create_pos_sale(jsonb,jsonb,jsonb,boolean,timestamptz)'::regprocedure) LIKE '%is_mounted%'
        AS venta_guarda_montado,
    pg_get_functiondef('public.edit_pos_sale(uuid,jsonb,jsonb,jsonb,boolean)'::regprocedure) LIKE '%is_mounted%'
        AS editar_guarda_montado;
