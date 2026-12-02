-- =====================================================
-- Verificación de la migración 00076 (gastos de Finanzas ocultos en Ventas del Día)
-- =====================================================
-- Pegar en Supabase → SQL Editor DESPUÉS de correr
-- supabase/migrations/00076_gastos_visibles_ventas_dia.sql. Solo lee, no cambia nada.
--
-- Debe dar UNA fila con todo en true y los conteos de abajo:
--   columna_creada          → existe operating_expenses.visible_in_daily_sales
--   funcion_nueva           → record_operating_expense tiene p_visible_in_daily_sales
--   funcion_vieja_borrada   → ya no existe la versión de 8 parámetros
--   solo_servidor           → los usuarios con sesión no pueden llamar la función
--   politica_admin          → el admin tiene acceso total
--   politica_vendedor       → el vendedor solo lee los visibles
--   politica_vieja_borrada  → ya no existe "Admins and sellers can manage..."
--   gastos_visibles / gastos_solo_finanzas → cuántos quedaron de cada lado
--   gmf_auto_visibles       → 4x1000 de abonos/transferencias/préstamos visibles (debe ser 0)
--   hijos_con_marca_distinta → 4x1000 con marca distinta a su gasto (debe ser 0)
-- =====================================================

SELECT
    EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'operating_expenses' AND column_name = 'visible_in_daily_sales'
    ) AS columna_creada,
    to_regprocedure('public.record_operating_expense(date,text,bigint,text,uuid,uuid,text,boolean,boolean)') IS NOT NULL
        AS funcion_nueva,
    to_regprocedure('public.record_operating_expense(date,text,bigint,text,uuid,uuid,text,boolean)') IS NULL
        AS funcion_vieja_borrada,
    NOT has_function_privilege('authenticated', 'public.record_operating_expense(date,text,bigint,text,uuid,uuid,text,boolean,boolean)', 'EXECUTE')
        AS solo_servidor,
    EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'operating_expenses' AND policyname = 'Admins can manage operating expenses' AND cmd = 'ALL')
        AS politica_admin,
    EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'operating_expenses' AND policyname = 'Sellers can read daily sales expenses' AND cmd = 'SELECT')
        AS politica_vendedor,
    NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'operating_expenses' AND policyname = 'Admins and sellers can manage operating expenses')
        AS politica_vieja_borrada,
    (SELECT count(*) FROM public.operating_expenses WHERE visible_in_daily_sales) AS gastos_visibles,
    (SELECT count(*) FROM public.operating_expenses WHERE NOT visible_in_daily_sales) AS gastos_solo_finanzas,
    (SELECT count(*) FROM public.operating_expenses WHERE visible_in_daily_sales AND gmf_source IS NOT NULL) AS gmf_auto_visibles,
    (SELECT count(*) FROM public.operating_expenses c JOIN public.operating_expenses p ON p.id = c.parent_expense_id
      WHERE c.visible_in_daily_sales <> p.visible_in_daily_sales) AS hijos_con_marca_distinta;
