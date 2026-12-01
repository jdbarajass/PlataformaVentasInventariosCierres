-- =====================================================
-- Migración 075: productos "montados" en las ventas de mostrador
-- =====================================================
-- Igual en YJBMOTOCOM y YBMOTOCOM (2026-12-01). Un producto montado es el que
-- se vende a otro local o mayorista a precio menor, o el que otra tienda nos
-- monta a nosotros (lo pedimos, lo revendemos y le pagamos a esa tienda). Hay
-- que poder marcarlo porque NO da comisión a los vendedores.
--
--   * order_items.is_mounted (BOOLEAN, FALSE por defecto): las ventas que ya
--     existen quedan como "no montado", nada cambia en ellas.
--   * create_pos_sale y edit_pos_sale: copia EXACTA de la 00073 (la versión
--     vigente en las dos tiendas); lo único que cambia es que el INSERT de
--     order_items guarda también is_mounted, leído del JSON de cada ítem
--     (si no viene, FALSE). Así se guarda en la misma operación atómica que
--     el resto de la venta.
--
-- No toca stock, plata, cuentas ni ventas existentes. Idempotente: se puede
-- correr más de una vez. Requiere la 00073 (ya corrida en las dos tiendas).
-- =====================================================

ALTER TABLE public.order_items
    ADD COLUMN IF NOT EXISTS is_mounted BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN public.order_items.is_mounted IS
    'Producto montado (venta a otro local/mayorista o producto que otra tienda nos monta): no da comisión a los vendedores.';

-- -----------------------------------------------------
-- create_pos_sale: igual que en la 00073, más is_mounted.
-- -----------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_pos_sale(
    p_order JSONB,
    p_items JSONB,
    p_payments JSONB,
    p_force BOOLEAN DEFAULT FALSE,
    p_created_at TIMESTAMPTZ DEFAULT NULL
)
RETURNS public.orders AS $$
DECLARE
    v_order public.orders;
    v_item JSONB;
    v_payment JSONB;
    v_product_id UUID;
    v_variant_id UUID;
    v_qty INT;
    v_current_stock INT;
    v_actual_deduct INT;
    v_account_id UUID;
    v_amount_cents BIGINT;
    v_sale_date DATE;
    v_talla TEXT;
BEGIN
    -- Validar las cuentas antes de tocar inventario (B9).
    FOR v_payment IN SELECT * FROM jsonb_array_elements(p_payments)
    LOOP
        IF NULLIF(v_payment->>'account_id', '') IS NULL THEN
            RAISE EXCEPTION 'Cada pago debe tener una cuenta (método %)', v_payment->>'method';
        END IF;
    END LOOP;

    INSERT INTO public.orders (
        user_id, customer_email, customer_name, customer_phone,
        subtotal_cents, discount_cents, shipping_cents, tax_cents, total_cents,
        status, payment_status, notes, metadata, channel, seller_id, created_at
    )
    VALUES (
        NULLIF(p_order->>'user_id', '')::UUID,
        COALESCE(NULLIF(p_order->>'customer_email', ''), 'mostrador@yjbmotocom.com'),
        NULLIF(p_order->>'customer_name', ''),
        NULLIF(p_order->>'customer_phone', ''),
        COALESCE((p_order->>'subtotal_cents')::INT, 0),
        COALESCE((p_order->>'discount_cents')::INT, 0),
        0,
        0,
        COALESCE((p_order->>'total_cents')::INT, 0),
        'delivered',
        'paid',
        NULLIF(p_order->>'notes', ''),
        COALESCE(p_order->'metadata', '{}'::jsonb),
        'pos',
        NULLIF(p_order->>'seller_id', '')::UUID,
        COALESCE(p_created_at, NOW())
    )
    RETURNING * INTO v_order;

    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_product_id := NULLIF(v_item->>'product_id', '')::UUID;
        v_variant_id := NULLIF(v_item->>'variant_id', '')::UUID;
        v_qty := (v_item->>'qty')::INT;
        v_actual_deduct := NULL;
        v_talla := NULLIF(v_item->>'product_talla', '');

        IF v_variant_id IS NOT NULL THEN
            SELECT stock_qty, COALESCE(v_talla, talla) INTO v_current_stock, v_talla
            FROM public.product_variants WHERE id = v_variant_id FOR UPDATE;

            IF v_current_stock IS NULL THEN
                RAISE EXCEPTION 'Variante % no encontrada', v_variant_id;
            END IF;
            IF v_current_stock < v_qty AND NOT p_force THEN
                RAISE EXCEPTION 'Stock insuficiente para la variante %', v_variant_id;
            END IF;

            v_actual_deduct := LEAST(v_qty, v_current_stock);
            UPDATE public.product_variants SET stock_qty = GREATEST(0, stock_qty - v_qty) WHERE id = v_variant_id;
        ELSIF v_product_id IS NOT NULL THEN
            IF public._inv_has_tallas(v_product_id) THEN
                RAISE EXCEPTION 'El producto "%" tiene tallas: elige la talla al venderlo', v_item->>'product_title';
            END IF;

            SELECT stock_qty INTO v_current_stock
            FROM public.products WHERE id = v_product_id FOR UPDATE;

            IF v_current_stock IS NULL THEN
                RAISE EXCEPTION 'Producto % no encontrado', v_product_id;
            END IF;
            IF v_current_stock < v_qty AND NOT p_force THEN
                RAISE EXCEPTION 'Stock insuficiente para el producto %', v_product_id;
            END IF;

            v_actual_deduct := LEAST(v_qty, v_current_stock);
            UPDATE public.products SET stock_qty = GREATEST(0, stock_qty - v_qty) WHERE id = v_product_id;
        END IF;

        INSERT INTO public.order_items (
            order_id, product_id, product_title, product_sku, product_image,
            variant_id, product_talla, qty, price_cents, cost_cents, discount_cents, total_cents,
            stock_deducted, is_mounted
        ) VALUES (
            v_order.id, v_product_id, v_item->>'product_title', NULLIF(v_item->>'product_sku', ''),
            NULLIF(v_item->>'product_image', ''), v_variant_id, v_talla,
            v_qty, (v_item->>'price_cents')::INT, COALESCE((v_item->>'cost_cents')::INT, 0),
            COALESCE((v_item->>'discount_cents')::INT, 0), (v_item->>'total_cents')::INT,
            v_actual_deduct, COALESCE((v_item->>'is_mounted')::BOOLEAN, FALSE)
        );

        IF v_product_id IS NOT NULL OR v_variant_id IS NOT NULL THEN
            INSERT INTO public.inventory_movements (
                product_id, variant_id, qty, type, note, reference_id, reference_type, created_by
            ) VALUES (
                v_product_id, v_variant_id, -v_actual_deduct, 'sale', 'Venta de mostrador ' || v_order.order_number,
                v_order.id, 'order', NULLIF(p_order->>'seller_id', '')::UUID
            );
        END IF;
    END LOOP;

    v_sale_date := (v_order.created_at AT TIME ZONE 'America/Bogota')::date;

    FOR v_payment IN SELECT * FROM jsonb_array_elements(p_payments)
    LOOP
        v_account_id := NULLIF(v_payment->>'account_id', '')::UUID;
        v_amount_cents := (v_payment->>'amount_cents')::BIGINT;

        INSERT INTO public.payments (
            order_id, provider, amount_cents, method, method_detail, status, commission_cents, account_id
        ) VALUES (
            v_order.id, 'pos', v_amount_cents, v_payment->>'method',
            NULLIF(v_payment->>'method_detail', ''), 'succeeded',
            COALESCE((v_payment->>'commission_cents')::INT, 0), v_account_id
        );

        PERFORM public._pos_apply_payment(
            v_order.id, v_order.order_number, v_sale_date, v_payment->>'method', v_account_id, v_amount_cents,
            NULLIF(p_order->>'seller_id', '')::UUID, 'Venta de mostrador ' || v_order.order_number, FALSE
        );
    END LOOP;

    RETURN v_order;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- -----------------------------------------------------
-- edit_pos_sale: igual que en la 00073, más is_mounted.
-- -----------------------------------------------------
CREATE OR REPLACE FUNCTION public.edit_pos_sale(
    p_order_id UUID,
    p_order JSONB,
    p_items JSONB,
    p_payments JSONB,
    p_force BOOLEAN DEFAULT FALSE
)
RETURNS public.orders AS $$
DECLARE
    v_order public.orders;
    v_item RECORD;
    v_new_item JSONB;
    v_new_payment JSONB;
    v_idx BIGINT;
    v_product_id UUID;
    v_variant_id UUID;
    v_qty INT;
    v_current_stock INT;
    v_actual_deduct INT;
    v_account_id UUID;
    v_amount_cents BIGINT;
    v_method TEXT;
    v_sale_date DATE;
    v_keep JSONB := '{}'::jsonb;
    v_kept_rows UUID[] := '{}';
    v_matched BIGINT[] := '{}';
    v_row_id UUID;
    v_credited BIGINT;
    v_talla TEXT;
    -- Ítems sin talla de productos con tallas que traía la venta original:
    -- { product_id: { "qty": n, "ded": n, "talla": "..." } }
    v_sin_talla JSONB := '{}'::jsonb;
    v_key TEXT;
    v_left_qty INT;
    v_left_ded INT;
    v_skip_stock BOOLEAN;
BEGIN
    SELECT * INTO v_order FROM public.orders WHERE id = p_order_id AND channel = 'pos' FOR UPDATE;
    IF v_order IS NULL THEN
        RAISE EXCEPTION 'Venta de mostrador % no encontrada', p_order_id;
    END IF;
    IF v_order.status = 'cancelled' THEN
        RAISE EXCEPTION 'La venta % ya está cancelada: no se puede editar', v_order.order_number;
    END IF;

    FOR v_new_payment IN SELECT * FROM jsonb_array_elements(p_payments)
    LOOP
        IF NULLIF(v_new_payment->>'account_id', '') IS NULL THEN
            RAISE EXCEPTION 'Cada pago debe tener una cuenta (método %)', v_new_payment->>'method';
        END IF;
    END LOOP;

    -- Inventario: devolver lo de la versión anterior.
    FOR v_item IN SELECT * FROM public.order_items WHERE order_id = p_order_id
    LOOP
        IF v_item.variant_id IS NULL AND public._inv_has_tallas(v_item.product_id) THEN
            v_key := v_item.product_id::text;
            v_sin_talla := jsonb_set(v_sin_talla, ARRAY[v_key], jsonb_build_object(
                'qty', COALESCE((v_sin_talla->v_key->>'qty')::INT, 0) + v_item.qty,
                'ded', COALESCE((v_sin_talla->v_key->>'ded')::INT, 0) + COALESCE(v_item.stock_deducted, v_item.qty),
                'talla', COALESCE(v_sin_talla->v_key->>'talla', v_item.product_talla)
            ));
            CONTINUE;
        END IF;

        IF v_item.variant_id IS NOT NULL THEN
            UPDATE public.product_variants SET stock_qty = stock_qty + COALESCE(v_item.stock_deducted, v_item.qty) WHERE id = v_item.variant_id;
        ELSIF v_item.product_id IS NOT NULL THEN
            UPDATE public.products SET stock_qty = stock_qty + COALESCE(v_item.stock_deducted, v_item.qty) WHERE id = v_item.product_id;
        END IF;

        IF v_item.product_id IS NOT NULL OR v_item.variant_id IS NOT NULL THEN
            INSERT INTO public.inventory_movements (product_id, variant_id, qty, type, note, reference_id, reference_type)
            VALUES (v_item.product_id, v_item.variant_id, COALESCE(v_item.stock_deducted, v_item.qty), 'return', 'Reversa por edicion de venta de mostrador', p_order_id, 'order');
        END IF;
    END LOOP;

    DELETE FROM public.order_items WHERE order_id = p_order_id;

    -- Desembolsos que se conservan: pago nuevo idéntico (método, cuenta y
    -- valor) a uno ya desembolsado. Así corregir el cliente no mueve plata.
    FOR v_new_payment, v_idx IN SELECT value, ordinality FROM jsonb_array_elements(p_payments) WITH ORDINALITY
    LOOP
        v_method := v_new_payment->>'method';
        v_account_id := NULLIF(v_new_payment->>'account_id', '')::UUID;
        v_amount_cents := (v_new_payment->>'amount_cents')::BIGINT;
        v_row_id := NULL;

        IF v_method = 'card' THEN
            SELECT id, amount_cents INTO v_row_id, v_credited FROM public.card_pending_releases
            WHERE order_id = p_order_id AND account_id = v_account_id AND amount_cents = v_amount_cents
              AND released_at IS NOT NULL AND NOT (id = ANY(v_kept_rows)) LIMIT 1;
        ELSIF v_method = 'addi' THEN
            SELECT id, amount_cents INTO v_row_id, v_credited FROM public.addi_pending_releases
            WHERE order_id = p_order_id AND account_id = v_account_id AND amount_cents = v_amount_cents
              AND released_at IS NOT NULL AND NOT (id = ANY(v_kept_rows)) LIMIT 1;
        ELSIF v_method = 'sistecredito' THEN
            SELECT id, ROUND(base_amount_cents * (1 + margin_pct / 100))::BIGINT INTO v_row_id, v_credited
            FROM public.sistecredito_pending_releases
            WHERE order_id = p_order_id AND account_id = v_account_id AND base_amount_cents = v_amount_cents
              AND released_at IS NOT NULL AND NOT (id = ANY(v_kept_rows)) LIMIT 1;
        END IF;

        IF v_row_id IS NOT NULL THEN
            v_kept_rows := v_kept_rows || v_row_id;
            v_matched := v_matched || v_idx;
            v_keep := jsonb_set(v_keep, ARRAY[v_account_id::text],
                to_jsonb(COALESCE((v_keep->>(v_account_id::text))::BIGINT, 0) + v_credited));
        END IF;
    END LOOP;

    PERFORM public._pos_reverse_order_money(p_order_id, 'Reversa por edicion de venta de mostrador', v_keep);

    DELETE FROM public.payments WHERE order_id = p_order_id;

    UPDATE public.orders
    SET customer_name = NULLIF(p_order->>'customer_name', ''),
        customer_phone = NULLIF(p_order->>'customer_phone', ''),
        notes = NULLIF(p_order->>'notes', ''),
        subtotal_cents = COALESCE((p_order->>'subtotal_cents')::INT, 0),
        discount_cents = COALESCE((p_order->>'discount_cents')::INT, 0),
        total_cents = COALESCE((p_order->>'total_cents')::INT, 0),
        updated_at = NOW()
    WHERE id = p_order_id
    RETURNING * INTO v_order;

    FOR v_new_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_product_id := NULLIF(v_new_item->>'product_id', '')::UUID;
        v_variant_id := NULLIF(v_new_item->>'variant_id', '')::UUID;
        v_qty := (v_new_item->>'qty')::INT;
        v_actual_deduct := NULL;
        v_talla := NULLIF(v_new_item->>'product_talla', '');
        v_skip_stock := FALSE;

        IF v_variant_id IS NOT NULL THEN
            SELECT stock_qty, COALESCE(v_talla, talla) INTO v_current_stock, v_talla
            FROM public.product_variants WHERE id = v_variant_id FOR UPDATE;
            IF v_current_stock IS NULL THEN
                RAISE EXCEPTION 'Variante % no encontrada', v_variant_id;
            END IF;
            IF v_current_stock < v_qty AND NOT p_force THEN
                RAISE EXCEPTION 'Stock insuficiente para la variante %', v_variant_id;
            END IF;
            v_actual_deduct := LEAST(v_qty, v_current_stock);
            UPDATE public.product_variants SET stock_qty = GREATEST(0, stock_qty - v_qty) WHERE id = v_variant_id;
        ELSIF v_product_id IS NOT NULL AND public._inv_has_tallas(v_product_id) THEN
            v_key := v_product_id::text;
            v_left_qty := COALESCE((v_sin_talla->v_key->>'qty')::INT, 0);
            IF v_qty > v_left_qty THEN
                RAISE EXCEPTION 'El producto "%" tiene tallas: elige la talla al venderlo', v_new_item->>'product_title';
            END IF;
            v_left_ded := COALESCE((v_sin_talla->v_key->>'ded')::INT, 0);
            v_actual_deduct := LEAST(v_qty, v_left_ded);
            v_talla := COALESCE(v_talla, v_sin_talla->v_key->>'talla');
            v_sin_talla := jsonb_set(v_sin_talla, ARRAY[v_key], jsonb_build_object(
                'qty', v_left_qty - v_qty, 'ded', v_left_ded - v_actual_deduct, 'talla', v_sin_talla->v_key->>'talla'));
            v_skip_stock := TRUE;
        ELSIF v_product_id IS NOT NULL THEN
            SELECT stock_qty INTO v_current_stock FROM public.products WHERE id = v_product_id FOR UPDATE;
            IF v_current_stock IS NULL THEN
                RAISE EXCEPTION 'Producto % no encontrado', v_product_id;
            END IF;
            IF v_current_stock < v_qty AND NOT p_force THEN
                RAISE EXCEPTION 'Stock insuficiente para el producto %', v_product_id;
            END IF;
            v_actual_deduct := LEAST(v_qty, v_current_stock);
            UPDATE public.products SET stock_qty = GREATEST(0, stock_qty - v_qty) WHERE id = v_product_id;
        END IF;

        INSERT INTO public.order_items (
            order_id, product_id, product_title, product_sku, product_image,
            variant_id, product_talla, qty, price_cents, cost_cents, discount_cents, total_cents,
            stock_deducted, is_mounted
        ) VALUES (
            p_order_id, v_product_id, v_new_item->>'product_title', NULLIF(v_new_item->>'product_sku', ''),
            NULLIF(v_new_item->>'product_image', ''), v_variant_id, v_talla,
            v_qty, (v_new_item->>'price_cents')::INT, COALESCE((v_new_item->>'cost_cents')::INT, 0),
            COALESCE((v_new_item->>'discount_cents')::INT, 0), (v_new_item->>'total_cents')::INT,
            v_actual_deduct, COALESCE((v_new_item->>'is_mounted')::BOOLEAN, FALSE)
        );

        IF (v_product_id IS NOT NULL OR v_variant_id IS NOT NULL) AND NOT v_skip_stock THEN
            INSERT INTO public.inventory_movements (
                product_id, variant_id, qty, type, note, reference_id, reference_type
            ) VALUES (
                v_product_id, v_variant_id, -v_actual_deduct, 'sale', 'Venta de mostrador editada ' || v_order.order_number,
                p_order_id, 'order'
            );
        END IF;
    END LOOP;

    v_sale_date := (v_order.created_at AT TIME ZONE 'America/Bogota')::date;

    FOR v_new_payment, v_idx IN SELECT value, ordinality FROM jsonb_array_elements(p_payments) WITH ORDINALITY
    LOOP
        v_account_id := NULLIF(v_new_payment->>'account_id', '')::UUID;
        v_amount_cents := (v_new_payment->>'amount_cents')::BIGINT;

        INSERT INTO public.payments (
            order_id, provider, amount_cents, method, method_detail, status, commission_cents, account_id
        ) VALUES (
            p_order_id, 'pos', v_amount_cents, v_new_payment->>'method',
            NULLIF(v_new_payment->>'method_detail', ''), 'succeeded',
            COALESCE((v_new_payment->>'commission_cents')::INT, 0), v_account_id
        );

        IF NOT (v_idx = ANY(v_matched)) THEN
            PERFORM public._pos_apply_payment(
                p_order_id, v_order.order_number, v_sale_date, v_new_payment->>'method', v_account_id, v_amount_cents,
                NULL, 'Venta de mostrador editada ' || v_order.order_number, TRUE
            );
        END IF;
    END LOOP;

    RETURN v_order;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- -----------------------------------------------------
-- Permisos: solo el servidor (service_role), igual que la 00073
-- -----------------------------------------------------
REVOKE ALL ON FUNCTION public.create_pos_sale(JSONB, JSONB, JSONB, BOOLEAN, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.edit_pos_sale(UUID, JSONB, JSONB, JSONB, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_pos_sale(JSONB, JSONB, JSONB, BOOLEAN, TIMESTAMPTZ) TO service_role;
GRANT EXECUTE ON FUNCTION public.edit_pos_sale(UUID, JSONB, JSONB, JSONB, BOOLEAN) TO service_role;

-- Verificación (las dos deben dar true):
-- SELECT EXISTS (SELECT 1 FROM information_schema.columns
--   WHERE table_schema = 'public' AND table_name = 'order_items' AND column_name = 'is_mounted') AS columna,
--   (SELECT pg_get_functiondef('public.create_pos_sale(jsonb,jsonb,jsonb,boolean,timestamptz)'::regprocedure) LIKE '%is_mounted%')
--   AND (SELECT pg_get_functiondef('public.edit_pos_sale(uuid,jsonb,jsonb,jsonb,boolean)'::regprocedure) LIKE '%is_mounted%') AS funciones;
