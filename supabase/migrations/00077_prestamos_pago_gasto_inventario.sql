-- =====================================================
-- Migración 077: préstamos "Debemos" conectados a gastos, cuentas e inventario
-- =====================================================
-- Igual en YBMOTOCOM y YJBMOTOCOM (2026-12-04). Pedido del usuario:
--
-- 1. "Cerrar deuda → Le pagué en plata" ahora crea un gasto "Montado" (con
--    record_operating_expense, visible en Ventas del Día). Antes solo
--    descontaba la cuenta: el pago no salía en los gastos del día y Cierres
--    no lo restaba del efectivo esperado (si se pagaba en efectivo, la caja
--    quedaba descuadrada). La cuenta se descuenta UNA sola vez (la descuenta
--    el gasto) y el 4x1000 va como hijo del gasto, igual que cualquier gasto.
--    "Montado" no baja la utilidad: el costo ya va en la venta (y si se
--    vendió, el costo de esa venta pasa a ser lo pagado, como antes).
--    El gasto queda atado al préstamo (operating_expenses.loan_id) y no se
--    edita ni se borra desde Gastos (lo bloquea el API).
--
-- 2. Al cerrar una deuda, de cualquier forma, se puede descontar del
--    inventario el producto (y talla) que se escoja y la CANTIDAD (antes solo
--    "devolví una igual de surtido", y siempre 1). Si no alcanza el stock, se
--    rechaza (antes se descontaba lo que hubiera). Queda en
--    inventory_movements con referencia al préstamo y en loans.close_stock_qty.
--    Una deuda que bajó inventario no se reabre ni se borra.
--
-- 3. "Lo vendí" con "Solo ganancia" (solo YBMOTOCOM; lo decide el servidor
--    con BRAND.allowMountedWithoutCost): la venta va con costo 0 y la deuda
--    se cierra en la misma operación (close_method 'paid_outside'), porque la
--    plata del otro local se le entregó al momento, por fuera de la caja. Si
--    se cancela esa venta, la deuda vuelve a quedar pendiente.
--
-- No modifica datos existentes. Idempotente. Requiere la 00076.
-- =====================================================

-- 1. Columnas ------------------------------------------------------------
DO $$
DECLARE
    v_con TEXT;
BEGIN
    SELECT conname INTO v_con
    FROM pg_constraint
    WHERE conrelid = 'public.loans'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%close_method%';
    IF v_con IS NOT NULL THEN
        EXECUTE format('ALTER TABLE public.loans DROP CONSTRAINT %I', v_con);
    END IF;
END $$;

ALTER TABLE public.loans
    ADD CONSTRAINT loans_close_method_check
    CHECK (close_method IN ('same_unit', 'restock_unit', 'money', 'paid_outside'));

ALTER TABLE public.loans
    ADD COLUMN IF NOT EXISTS close_stock_qty INT NOT NULL DEFAULT 0 CHECK (close_stock_qty >= 0);

COMMENT ON COLUMN public.loans.close_stock_qty IS
    'Unidades que se descontaron del inventario al cerrar la deuda (00077).';

ALTER TABLE public.operating_expenses
    ADD COLUMN IF NOT EXISTS loan_id UUID REFERENCES public.loans(id) ON DELETE SET NULL;

COMMENT ON COLUMN public.operating_expenses.loan_id IS
    'Gasto creado al pagar en plata una deuda de Préstamos (00077). Se maneja desde Préstamos.';

CREATE INDEX IF NOT EXISTS idx_operating_expenses_loan_id
    ON public.operating_expenses(loan_id) WHERE loan_id IS NOT NULL;

-- 2. close_borrowed_loan --------------------------------------------------
DROP FUNCTION IF EXISTS public.close_borrowed_loan(UUID, TEXT, UUID, UUID, BIGINT, UUID, TIMESTAMPTZ, UUID);
DROP FUNCTION IF EXISTS public.close_borrowed_loan(UUID, TEXT, UUID, UUID, BIGINT, UUID, TIMESTAMPTZ, UUID, BOOLEAN);

CREATE OR REPLACE FUNCTION public.close_borrowed_loan(
    p_loan_id UUID,
    p_method TEXT,
    p_product_id UUID DEFAULT NULL,
    p_variant_id UUID DEFAULT NULL,
    p_amount_cents BIGINT DEFAULT NULL,
    p_account_id UUID DEFAULT NULL,
    p_date TIMESTAMPTZ DEFAULT NULL,
    p_actor UUID DEFAULT NULL,
    p_apply_gmf BOOLEAN DEFAULT false,
    -- Unidades a descontar del inventario. NULL = como antes: 1 si es
    -- "devolví una igual" con producto, 0 en lo demás.
    p_stock_qty INT DEFAULT NULL
)
RETURNS public.loans AS $$
DECLARE
    v_loan public.loans;
    v_when TIMESTAMPTZ := COALESCE(p_date, NOW());
    v_day DATE := (COALESCE(p_date, NOW()) AT TIME ZONE 'America/Bogota')::DATE;
    v_qty INT;
    v_current INT;
    v_expense public.operating_expenses;
    v_desc TEXT;
BEGIN
    SELECT * INTO v_loan FROM public.loans WHERE id = p_loan_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Préstamo no encontrado';
    END IF;
    IF v_loan.direction <> 'borrowed' THEN
        RAISE EXCEPTION 'Solo se cierran así las deudas (Debemos)';
    END IF;
    IF v_loan.status <> 'pending' THEN
        RAISE EXCEPTION 'Esta deuda ya está cerrada';
    END IF;
    IF p_method NOT IN ('same_unit', 'restock_unit', 'money') THEN
        RAISE EXCEPTION 'Forma de cierre no válida';
    END IF;
    IF p_method = 'same_unit' AND v_loan.sale_order_id IS NOT NULL THEN
        RAISE EXCEPTION 'Ese producto ya se vendió: no se puede devolver la misma unidad';
    END IF;
    IF p_method = 'money' AND (p_amount_cents IS NULL OR p_amount_cents <= 0) THEN
        RAISE EXCEPTION 'Escribe cuánto le pagaste al otro local';
    END IF;

    -- Inventario (cualquier forma de cierre) ------------------------------
    IF p_variant_id IS NOT NULL THEN
        SELECT product_id INTO p_product_id FROM public.product_variants WHERE id = p_variant_id;
        IF p_product_id IS NULL THEN
            RAISE EXCEPTION 'Talla no encontrada';
        END IF;
    END IF;

    v_qty := COALESCE(p_stock_qty, CASE WHEN p_method = 'restock_unit' AND p_product_id IS NOT NULL THEN 1 ELSE 0 END);
    IF v_qty < 0 THEN
        RAISE EXCEPTION 'La cantidad a descontar del inventario no puede ser negativa';
    END IF;
    IF v_qty > 0 AND p_product_id IS NULL THEN
        RAISE EXCEPTION 'Elige el producto que se descuenta del inventario';
    END IF;

    IF v_qty > 0 THEN
        -- Mismo cuidado que en las ventas: con tallas, el descuento va a la talla.
        IF p_variant_id IS NULL AND public._inv_has_tallas(p_product_id) THEN
            RAISE EXCEPTION 'Elige la talla del producto que se descuenta del inventario';
        END IF;

        IF p_variant_id IS NOT NULL THEN
            SELECT stock_qty INTO v_current FROM public.product_variants WHERE id = p_variant_id FOR UPDATE;
        ELSE
            SELECT stock_qty INTO v_current FROM public.products WHERE id = p_product_id FOR UPDATE;
        END IF;
        IF v_current IS NULL THEN
            RAISE EXCEPTION 'Producto no encontrado';
        END IF;
        IF v_current < v_qty THEN
            RAISE EXCEPTION 'Solo hay % unidades de ese producto en el inventario: no se pueden descontar %', v_current, v_qty;
        END IF;

        IF p_variant_id IS NOT NULL THEN
            UPDATE public.product_variants SET stock_qty = stock_qty - v_qty WHERE id = p_variant_id;
        ELSE
            UPDATE public.products SET stock_qty = stock_qty - v_qty WHERE id = p_product_id;
        END IF;

        INSERT INTO public.inventory_movements (
            product_id, variant_id, qty, type, note, reference_id, reference_type, created_by
        ) VALUES (
            p_product_id, p_variant_id, -v_qty, 'out',
            'Entregado a ' || v_loan.warehouse || ' (deuda de Préstamos: ' || v_loan.product_title || ')',
            v_loan.id, 'loan', p_actor
        );
    END IF;

    -- Forma de cierre -----------------------------------------------------
    IF p_method IN ('same_unit', 'restock_unit') THEN
        UPDATE public.loans
        SET status = 'returned', close_method = p_method, close_stock_qty = v_qty,
            closed_at = v_when, updated_at = NOW()
        WHERE id = p_loan_id
        RETURNING * INTO v_loan;

    ELSE -- money
        -- Venta "Solo ganancia": la plata del otro local ya se entregó por fuera
        -- (esa deuda se cierra sola al vender). Se deja la guarda por si acaso.
        IF v_loan.sale_order_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM public.order_items
            WHERE order_id = v_loan.sale_order_id AND is_mounted AND COALESCE(cost_cents, 0) = 0
        ) THEN
            RAISE EXCEPTION 'Esa venta se anotó «Solo ganancia»: la plata del otro local ya se entregó por fuera, no se paga otra vez';
        END IF;

        v_desc := 'Pago a ' || v_loan.warehouse || ' por préstamo: ' || v_loan.product_title;
        v_expense := public.record_operating_expense(
            v_day, v_desc, p_amount_cents, 'Montado', p_account_id, p_actor, NULL, COALESCE(p_apply_gmf, false), TRUE
        );
        UPDATE public.operating_expenses SET loan_id = v_loan.id
        WHERE id = v_expense.id OR parent_expense_id = v_expense.id;

        -- El costo real de lo vendido es lo que le pagamos al otro local.
        IF v_loan.sale_order_id IS NOT NULL THEN
            UPDATE public.order_items
            SET cost_cents = ROUND(p_amount_cents::NUMERIC / GREATEST(qty, 1))::INT
            WHERE order_id = v_loan.sale_order_id AND product_id IS NULL;
        END IF;

        UPDATE public.loans
        SET status = 'charged', close_method = 'money', paid_cents = p_amount_cents,
            paid_account_id = p_account_id, paid_gmf_cents = COALESCE(v_expense.gmf_cents, 0),
            close_stock_qty = v_qty, closed_at = v_when, updated_at = NOW()
        WHERE id = p_loan_id
        RETURNING * INTO v_loan;
    END IF;

    RETURN v_loan;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- 3. sell_borrowed_loan: "Solo ganancia" cierra la deuda --------------------
DROP FUNCTION IF EXISTS public.sell_borrowed_loan(UUID, JSONB, JSONB, JSONB, TIMESTAMPTZ);

CREATE OR REPLACE FUNCTION public.sell_borrowed_loan(
    p_loan_id UUID,
    p_order JSONB,
    p_items JSONB,
    p_payments JSONB,
    p_created_at TIMESTAMPTZ DEFAULT NULL,
    -- true = venta "Solo ganancia": al otro local se le pagó por fuera.
    p_paid_outside BOOLEAN DEFAULT false
)
RETURNS public.loans AS $$
DECLARE
    v_loan public.loans;
    v_order public.orders;
BEGIN
    SELECT * INTO v_loan FROM public.loans WHERE id = p_loan_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Préstamo no encontrado';
    END IF;
    IF v_loan.direction <> 'borrowed' THEN
        RAISE EXCEPTION 'Solo se venden así los productos que nos prestaron (Debemos)';
    END IF;
    IF v_loan.status <> 'pending' THEN
        RAISE EXCEPTION 'Esta deuda ya está cerrada';
    END IF;
    IF v_loan.sale_order_id IS NOT NULL THEN
        RAISE EXCEPTION 'Este producto ya se vendió';
    END IF;
    IF EXISTS (
        SELECT 1 FROM jsonb_array_elements(p_items) i
        WHERE NULLIF(i->>'product_id', '') IS NOT NULL OR NULLIF(i->>'variant_id', '') IS NOT NULL
    ) THEN
        RAISE EXCEPTION 'La venta de un producto prestado no debe tocar nuestro inventario';
    END IF;

    v_order := public.create_pos_sale(p_order, p_items, p_payments, FALSE, p_created_at);

    IF COALESCE(p_paid_outside, false) THEN
        UPDATE public.loans
        SET sale_order_id = v_order.id, status = 'charged', close_method = 'paid_outside',
            closed_at = v_order.created_at, updated_at = NOW()
        WHERE id = p_loan_id
        RETURNING * INTO v_loan;
    ELSE
        UPDATE public.loans
        SET sale_order_id = v_order.id, updated_at = NOW()
        WHERE id = p_loan_id
        RETURNING * INTO v_loan;
    END IF;

    RETURN v_loan;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- 4. Cancelar la venta: la deuda "Solo ganancia" vuelve a quedar pendiente --
CREATE OR REPLACE FUNCTION public.reopen_loans_on_sale_cancel()
RETURNS TRIGGER AS $$
BEGIN
    UPDATE public.loans
    SET status = 'pending', sale_order_id = NULL, closed_at = NULL, updated_at = NOW()
    WHERE sale_order_id = NEW.id AND direction = 'lent';

    UPDATE public.loans
    SET status = 'pending', close_method = NULL, closed_at = NULL, sale_order_id = NULL, updated_at = NOW()
    WHERE sale_order_id = NEW.id AND direction = 'borrowed' AND close_method = 'paid_outside';

    UPDATE public.loans
    SET sale_order_id = NULL, updated_at = NOW()
    WHERE sale_order_id = NEW.id AND direction = 'borrowed';

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- 5. Reabrir / borrar: tampoco si se descontó inventario al cerrar ----------
CREATE OR REPLACE FUNCTION public.set_loan_status(
    p_loan_id UUID,
    p_status TEXT,
    p_actor UUID DEFAULT NULL
)
RETURNS public.loans AS $$
DECLARE
    v_loan public.loans;
BEGIN
    SELECT * INTO v_loan FROM public.loans WHERE id = p_loan_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Préstamo no encontrado';
    END IF;

    IF p_status NOT IN ('pending', 'returned') THEN
        RAISE EXCEPTION 'Para cobrar o pagar usa el botón Cobrar / Cerrar deuda';
    END IF;

    IF v_loan.status = p_status THEN
        RETURN v_loan;
    END IF;

    IF v_loan.sale_order_id IS NOT NULL AND v_loan.direction = 'lent' THEN
        RAISE EXCEPTION 'Este préstamo ya tiene una venta: para reabrirlo cancela la venta en Ventas del Día';
    END IF;

    IF v_loan.close_method IN ('money', 'restock_unit', 'paid_outside') OR COALESCE(v_loan.close_stock_qty, 0) > 0 THEN
        RAISE EXCEPTION 'Esta deuda ya se cerró con un pago o con mercancía: no se puede reabrir';
    END IF;

    IF p_status = 'returned' AND v_loan.direction = 'borrowed' AND v_loan.sale_order_id IS NOT NULL THEN
        RAISE EXCEPTION 'Ese producto ya se vendió: cierra la deuda pagando o devolviendo una unidad igual';
    END IF;

    UPDATE public.loans
    SET status = p_status,
        close_method = CASE WHEN p_status = 'returned' AND direction = 'borrowed' THEN 'same_unit' ELSE NULL END,
        closed_at = CASE WHEN p_status = 'returned' THEN NOW() ELSE NULL END,
        updated_at = NOW()
    WHERE id = p_loan_id
    RETURNING * INTO v_loan;

    RETURN v_loan;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.delete_loan(p_loan_id UUID, p_actor UUID DEFAULT NULL)
RETURNS void AS $$
DECLARE
    v_loan public.loans;
BEGIN
    SELECT * INTO v_loan FROM public.loans WHERE id = p_loan_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN;
    END IF;

    IF v_loan.sale_order_id IS NOT NULL
       OR v_loan.close_method IN ('money', 'restock_unit', 'paid_outside')
       OR COALESCE(v_loan.close_stock_qty, 0) > 0 THEN
        RAISE EXCEPTION 'Este préstamo tiene una venta, un pago o mercancía registrada: no se puede eliminar';
    END IF;

    DELETE FROM public.loans WHERE id = p_loan_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- 6. Permisos: solo el servidor ---------------------------------------------
REVOKE ALL ON FUNCTION public.close_borrowed_loan(UUID, TEXT, UUID, UUID, BIGINT, UUID, TIMESTAMPTZ, UUID, BOOLEAN, INT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sell_borrowed_loan(UUID, JSONB, JSONB, JSONB, TIMESTAMPTZ, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reopen_loans_on_sale_cancel() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_loan_status(UUID, TEXT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.delete_loan(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.close_borrowed_loan(UUID, TEXT, UUID, UUID, BIGINT, UUID, TIMESTAMPTZ, UUID, BOOLEAN, INT) TO service_role;
GRANT EXECUTE ON FUNCTION public.sell_borrowed_loan(UUID, JSONB, JSONB, JSONB, TIMESTAMPTZ, BOOLEAN) TO service_role;
GRANT EXECUTE ON FUNCTION public.set_loan_status(UUID, TEXT, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.delete_loan(UUID, UUID) TO service_role;

-- Verificación: scripts/verificar-migracion-00077.sql
