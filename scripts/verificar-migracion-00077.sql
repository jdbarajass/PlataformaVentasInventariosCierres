-- =====================================================
-- Verificación de la migración 00077 (préstamos "Debemos" con gasto, cuentas e inventario)
-- =====================================================
-- Pegar en Supabase → SQL Editor DESPUÉS de correr
-- supabase/migrations/00077_prestamos_pago_gasto_inventario.sql. Solo lee, no cambia nada.
--
-- Debe dar UNA fila con todo en true:
--   metodo_paid_outside       → loans.close_method acepta 'paid_outside'
--   columna_close_stock_qty   → existe loans.close_stock_qty
--   columna_loan_id           → existe operating_expenses.loan_id
--   cerrar_nueva              → close_borrowed_loan tiene p_stock_qty (10 parámetros)
--   cerrar_vieja_borrada      → ya no existe la versión de 9 parámetros
--   vender_nueva              → sell_borrowed_loan tiene p_paid_outside (6 parámetros)
--   vender_vieja_borrada      → ya no existe la versión de 5 parámetros
--   solo_servidor             → los usuarios con sesión no pueden llamar las funciones
-- Y los conteos (informativos):
--   gastos_de_prestamos       → gastos creados al pagar deudas en plata (0 recién corrida)
--   deudas_con_inventario     → deudas cerradas que bajaron inventario
-- =====================================================

SELECT
    EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'loans_close_method_check' AND pg_get_constraintdef(oid) LIKE '%paid_outside%'
    ) AS metodo_paid_outside,
    EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'loans' AND column_name = 'close_stock_qty'
    ) AS columna_close_stock_qty,
    EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'operating_expenses' AND column_name = 'loan_id'
    ) AS columna_loan_id,
    to_regprocedure('public.close_borrowed_loan(uuid,text,uuid,uuid,bigint,uuid,timestamptz,uuid,boolean,integer)') IS NOT NULL
        AS cerrar_nueva,
    to_regprocedure('public.close_borrowed_loan(uuid,text,uuid,uuid,bigint,uuid,timestamptz,uuid,boolean)') IS NULL
        AS cerrar_vieja_borrada,
    to_regprocedure('public.sell_borrowed_loan(uuid,jsonb,jsonb,jsonb,timestamptz,boolean)') IS NOT NULL
        AS vender_nueva,
    to_regprocedure('public.sell_borrowed_loan(uuid,jsonb,jsonb,jsonb,timestamptz)') IS NULL
        AS vender_vieja_borrada,
    NOT has_function_privilege('authenticated', 'public.close_borrowed_loan(uuid,text,uuid,uuid,bigint,uuid,timestamptz,uuid,boolean,integer)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public.sell_borrowed_loan(uuid,jsonb,jsonb,jsonb,timestamptz,boolean)', 'EXECUTE')
        AS solo_servidor,
    (SELECT count(*) FROM public.operating_expenses WHERE loan_id IS NOT NULL) AS gastos_de_prestamos,
    (SELECT count(*) FROM public.loans WHERE close_stock_qty > 0) AS deudas_con_inventario;
