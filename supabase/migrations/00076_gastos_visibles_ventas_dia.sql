-- =====================================================
-- Migración 076: los gastos de Finanzas no se ven en Ventas del Día
-- =====================================================
-- Igual en YJBMOTOCOM y YBMOTOCOM. Pedido del usuario (2026-12-01): lo que el
-- dueño anota en Finanzas → Estado de resultados → Gastos (sueldos, pagos
-- suyos...) salía también en Ventas del Día → "Gastos operativos del día",
-- donde lo ven los vendedores. Desde ahora:
--
--   * Ventas del Día (y el efectivo esperado de Cierres, que se calcula igual)
--     solo muestra los gastos registrados desde Ventas del Día.
--   * Finanzas sigue mostrando y sumando TODOS los gastos, como siempre.
--   * Los vendedores no pueden leer los gastos ocultos ni por el API ni
--     consultando la tabla directamente (RLS).
--
-- Cómo queda:
--   * operating_expenses.visible_in_daily_sales (BOOLEAN, FALSE por defecto).
--     Lo marca el API: TRUE si el gasto se registra desde Ventas del Día, o si
--     lo registra un vendedor (desde cualquier pantalla: es su propio gasto).
--     El 4x1000 hijo hereda la marca de su gasto. El 4x1000 automático de
--     abonos, transferencias y préstamos (charge_account_gmf) queda en FALSE.
--   * Gastos ya guardados: Finanzas → Gastos nunca guardó created_by, Ventas
--     del Día y Presupuesto sí. Así que se marcan visibles los que tienen
--     created_by y no son 4x1000 automático de abonos/transferencias/préstamos;
--     los anotados desde Finanzas (created_by vacío) quedan ocultos.
--   * record_operating_expense: mismo cuerpo de la 00064 (vigente) más el
--     parámetro p_visible_in_daily_sales. Cambia de firma, por eso se borra
--     la versión anterior antes de crearla.
--   * RLS: el admin sigue con acceso total; el vendedor solo LEE los gastos
--     visibles (antes tenía ALL; sus registros/ediciones van por el API con
--     la service role, que no pasa por RLS).
--
-- No mueve plata ni saldos. Idempotente: se puede correr más de una vez.
-- Correrla en el SQL Editor y subir el código enseguida.
-- =====================================================

-- 1. Columna nueva
ALTER TABLE public.operating_expenses
    ADD COLUMN IF NOT EXISTS visible_in_daily_sales BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN public.operating_expenses.visible_in_daily_sales IS
    'TRUE si el gasto se registró desde Ventas del Día (o lo registró un vendedor): se ve en Ventas del Día y Cierres. Los de Finanzas solo se ven en Finanzas.';

CREATE INDEX IF NOT EXISTS idx_operating_expenses_visible_date
    ON public.operating_expenses(date) WHERE visible_in_daily_sales;

-- 2. Gastos ya guardados. Solo la primera vez que corre (si ya hay alguno
-- marcado, la migración ya corrió y no se vuelve a tocar lo que el sistema
-- haya marcado después).
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.operating_expenses WHERE visible_in_daily_sales) THEN
        UPDATE public.operating_expenses
        SET visible_in_daily_sales = TRUE
        WHERE created_by IS NOT NULL
          AND gmf_source IS NULL;
    END IF;
END $$;

-- 3. record_operating_expense con la marca (cuerpo igual a la 00064)
DROP FUNCTION IF EXISTS public.record_operating_expense(DATE, TEXT, BIGINT, TEXT, UUID, UUID, TEXT, BOOLEAN);

CREATE OR REPLACE FUNCTION public.record_operating_expense(
    p_date DATE,
    p_description TEXT,
    p_amount_cents BIGINT,
    p_category TEXT,
    p_account_id UUID DEFAULT NULL,
    p_created_by UUID DEFAULT NULL,
    p_notes TEXT DEFAULT NULL,
    p_apply_gmf BOOLEAN DEFAULT false,
    p_visible_in_daily_sales BOOLEAN DEFAULT false
)
RETURNS public.operating_expenses AS $$
DECLARE
    v_expense public.operating_expenses;
    v_child public.operating_expenses;
    v_method TEXT;
    v_gmf BIGINT := 0;
BEGIN
    IF p_amount_cents <= 0 THEN
        RAISE EXCEPTION 'El monto del gasto debe ser mayor a 0';
    END IF;

    INSERT INTO public.operating_expenses (date, description, amount_cents, category, account_id, created_by, notes, visible_in_daily_sales)
    VALUES (COALESCE(p_date, CURRENT_DATE), p_description, p_amount_cents, p_category, p_account_id, p_created_by, NULLIF(BTRIM(p_notes), ''), COALESCE(p_visible_in_daily_sales, false))
    RETURNING * INTO v_expense;

    IF p_account_id IS NOT NULL THEN
        SELECT payment_method INTO v_method FROM public.accounts WHERE id = p_account_id;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Cuenta % no encontrada', p_account_id;
        END IF;

        UPDATE public.accounts SET balance_cents = balance_cents - p_amount_cents WHERE id = p_account_id;

        INSERT INTO public.account_movements (account_id, type, amount_cents, description, reference_id, reference_type, created_by)
        VALUES (p_account_id, 'operating_expense', -p_amount_cents, p_description, v_expense.id, 'operating_expense', p_created_by);

        -- 4x1000 sobre lo que no es efectivo, redondeado al peso
        -- (misma fórmula que lib/finance/gmf.ts).
        IF p_apply_gmf AND v_method <> 'cash' THEN
            v_gmf := ROUND(p_amount_cents * 4 / 1000.0 / 100) * 100;
        END IF;

        IF v_gmf > 0 THEN
            INSERT INTO public.operating_expenses (date, description, amount_cents, category, account_id, created_by, parent_expense_id, visible_in_daily_sales)
            VALUES (v_expense.date, '4x1000: ' || p_description, v_gmf, '4X1000 impuestos (Gastos Bancarios)', p_account_id, p_created_by, v_expense.id, v_expense.visible_in_daily_sales)
            RETURNING * INTO v_child;

            UPDATE public.accounts SET balance_cents = balance_cents - v_gmf WHERE id = p_account_id;

            INSERT INTO public.account_movements (account_id, type, amount_cents, description, reference_id, reference_type, created_by)
            VALUES (p_account_id, 'operating_expense', -v_gmf, v_child.description, v_child.id, 'operating_expense', p_created_by);

            UPDATE public.operating_expenses SET gmf_cents = v_gmf WHERE id = v_expense.id
            RETURNING * INTO v_expense;
        END IF;
    END IF;

    RETURN v_expense;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION public.record_operating_expense(DATE, TEXT, BIGINT, TEXT, UUID, UUID, TEXT, BOOLEAN, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_operating_expense(DATE, TEXT, BIGINT, TEXT, UUID, UUID, TEXT, BOOLEAN, BOOLEAN) TO service_role;

-- 4. RLS: admin todo; vendedor solo lee los visibles en Ventas del Día
DROP POLICY IF EXISTS "Admins and sellers can manage operating expenses" ON public.operating_expenses;
DROP POLICY IF EXISTS "Admins can manage operating expenses" ON public.operating_expenses;
DROP POLICY IF EXISTS "Sellers can read daily sales expenses" ON public.operating_expenses;

CREATE POLICY "Admins can manage operating expenses"
ON public.operating_expenses FOR ALL
USING (public.get_user_role(auth.uid()) = 'admin')
WITH CHECK (public.get_user_role(auth.uid()) = 'admin');

CREATE POLICY "Sellers can read daily sales expenses"
ON public.operating_expenses FOR SELECT
USING (public.get_user_role(auth.uid()) = 'seller' AND visible_in_daily_sales);
