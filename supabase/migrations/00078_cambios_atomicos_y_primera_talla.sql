-- =====================================================
-- Migración 078: cambios de producto atómicos y candado de la primera talla
-- =====================================================
-- Igual en YBMOTOCOM y YJBMOTOCOM (2026-12-16). Revisión del inventario pedida
-- por el usuario ("hay ventas que no se descuentan" y tallas).
--
-- 1. Cambios (Inventario → Cambios): la ruta leía el stock, le sumaba o
--    restaba en el servidor y escribía el número. Si entraba una venta entre
--    la lectura y la escritura, la escritura la pisaba y esa venta quedaba
--    sin descontar. Además los dos lados no iban en una sola transacción (si
--    fallaba el segundo, quedaba medio cambio) y no se validaba que la talla
--    fuera del producto. Ahora exchange_inventory hace todo en una
--    transacción, con FOR UPDATE, igual que las ventas (create_pos_sale):
--      * el lado que sale se rechaza si no alcanza el stock;
--      * un producto con tallas exige talla en los dos lados;
--      * "entra" con una talla que el producto aún no tiene la crea (copia
--        costo y mínimo de otra talla del mismo producto), como antes.
--    Los movimientos quedan iguales a los de antes (tipo 'exchange', mismo
--    reference_id en los dos lados, mismas notas).
--
-- 2. Primera talla de un producto que tiene unidades SIN talla: al crearla,
--    el trigger de sincronización (00039) pone products.stock_qty = suma de
--    las tallas, y las unidades que había sin talla desaparecían sin dejar
--    movimiento. Pasaba desde Inventario → agregar talla, Ingresar (nombre de
--    un producto existente sin tallas + talla) y Cargue de pedidos. Ahora la
--    base lo rechaza con un mensaje claro: primero se ajusta el producto a 0
--    y luego se cargan esas unidades en sus tallas.
--
-- No modifica datos existentes: solo crea funciones y un trigger.
-- Idempotente. Requiere la 00073.
-- =====================================================

-- -----------------------------------------------------
-- 1. exchange_inventory
-- -----------------------------------------------------
CREATE OR REPLACE FUNCTION public.exchange_inventory(
    p_sale_product_id UUID,
    p_sale_variant_id UUID,
    p_sale_qty INT,
    p_in_product_id UUID,
    p_in_variant_id UUID,
    p_in_talla TEXT,
    p_in_qty INT,
    p_created_by UUID DEFAULT NULL
)
RETURNS TABLE (sale_new_stock INT, entra_new_stock INT, exchange_id UUID) AS $$
DECLARE
    v_in_variant UUID := p_in_variant_id;
    v_talla TEXT := NULLIF(trim(p_in_talla), '');
    v_stock INT;
    v_sale_new INT;
    v_in_new INT;
    v_ref UUID := gen_random_uuid();
    v_cost INT;
    v_umbral INT;
BEGIN
    IF COALESCE(p_sale_qty, 0) <= 0 OR COALESCE(p_in_qty, 0) <= 0 THEN
        RAISE EXCEPTION 'Las cantidades del cambio deben ser mayores a cero';
    END IF;
    IF p_sale_product_id IS NULL OR p_in_product_id IS NULL THEN
        RAISE EXCEPTION 'Falta el producto que sale o el que entra';
    END IF;

    -- "Entra" con una talla estándar que el producto aún no tiene registrada.
    IF v_in_variant IS NULL AND v_talla IS NOT NULL THEN
        -- Bloquea el producto: dos cambios a la vez no crean la talla dos veces.
        PERFORM 1 FROM public.products WHERE id = p_in_product_id FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Producto que entra no encontrado';
        END IF;

        SELECT id INTO v_in_variant FROM public.product_variants
        WHERE product_id = p_in_product_id AND upper(trim(talla)) = upper(v_talla)
        ORDER BY active DESC LIMIT 1;

        IF v_in_variant IS NOT NULL THEN
            UPDATE public.product_variants SET active = true WHERE id = v_in_variant AND active = false;
        ELSE
            IF NOT public._inv_has_tallas(p_in_product_id) THEN
                RAISE EXCEPTION 'El producto que entra no tiene tallas: no se le puede crear la talla %', v_talla;
            END IF;
            SELECT cost_cents, low_stock_threshold INTO v_cost, v_umbral
            FROM public.product_variants
            WHERE product_id = p_in_product_id
            ORDER BY active DESC, cost_cents DESC LIMIT 1;

            INSERT INTO public.product_variants (product_id, talla, stock_qty, cost_cents, low_stock_threshold, active)
            VALUES (p_in_product_id, v_talla, 0, COALESCE(v_cost, 0), COALESCE(v_umbral, 2), true)
            RETURNING id INTO v_in_variant;
        END IF;
    END IF;

    -- La talla debe ser del producto, y un producto con tallas exige talla.
    IF p_sale_variant_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.product_variants WHERE id = p_sale_variant_id AND product_id = p_sale_product_id
    ) THEN
        RAISE EXCEPTION 'La talla que sale no es de ese producto';
    END IF;
    IF v_in_variant IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.product_variants WHERE id = v_in_variant AND product_id = p_in_product_id
    ) THEN
        RAISE EXCEPTION 'La talla que entra no es de ese producto';
    END IF;
    IF p_sale_variant_id IS NULL AND public._inv_has_tallas(p_sale_product_id) THEN
        RAISE EXCEPTION 'El producto que sale tiene tallas: elige la talla';
    END IF;
    IF v_in_variant IS NULL AND public._inv_has_tallas(p_in_product_id) THEN
        RAISE EXCEPTION 'El producto que entra tiene tallas: elige la talla';
    END IF;

    IF p_sale_product_id = p_in_product_id AND p_sale_variant_id IS NOT DISTINCT FROM v_in_variant THEN
        RAISE EXCEPTION 'El producto que sale y el que entra son el mismo. Selecciona artículos diferentes.';
    END IF;

    -- Lado que SALE (se entrega al cliente): el inventario baja.
    IF p_sale_variant_id IS NOT NULL THEN
        SELECT stock_qty INTO v_stock FROM public.product_variants WHERE id = p_sale_variant_id FOR UPDATE;
    ELSE
        SELECT stock_qty INTO v_stock FROM public.products WHERE id = p_sale_product_id FOR UPDATE;
    END IF;
    IF v_stock IS NULL THEN
        RAISE EXCEPTION 'Producto que sale no encontrado';
    END IF;
    IF v_stock < p_sale_qty THEN
        RAISE EXCEPTION 'El producto que sale solo tiene % unidad(es) disponible(s) — no alcanza para entregar %.', v_stock, p_sale_qty;
    END IF;

    IF p_sale_variant_id IS NOT NULL THEN
        UPDATE public.product_variants SET stock_qty = stock_qty - p_sale_qty
        WHERE id = p_sale_variant_id RETURNING stock_qty INTO v_sale_new;
    ELSE
        UPDATE public.products SET stock_qty = stock_qty - p_sale_qty
        WHERE id = p_sale_product_id RETURNING stock_qty INTO v_sale_new;
    END IF;

    INSERT INTO public.inventory_movements (product_id, variant_id, qty, type, note, reference_id, reference_type, created_by)
    VALUES (p_sale_product_id, p_sale_variant_id, -p_sale_qty, 'exchange',
            'Cambio de producto — entregado al cliente (' || p_sale_qty || ' unidad' || CASE WHEN p_sale_qty <> 1 THEN 'es' ELSE '' END || ')',
            v_ref, 'exchange', p_created_by);

    -- Lado que ENTRA (lo devuelve el cliente): el inventario sube.
    IF v_in_variant IS NOT NULL THEN
        UPDATE public.product_variants SET stock_qty = stock_qty + p_in_qty
        WHERE id = v_in_variant RETURNING stock_qty INTO v_in_new;
    ELSE
        UPDATE public.products SET stock_qty = stock_qty + p_in_qty
        WHERE id = p_in_product_id RETURNING stock_qty INTO v_in_new;
    END IF;
    IF v_in_new IS NULL THEN
        RAISE EXCEPTION 'Producto que entra no encontrado';
    END IF;

    INSERT INTO public.inventory_movements (product_id, variant_id, qty, type, note, reference_id, reference_type, created_by)
    VALUES (p_in_product_id, v_in_variant, p_in_qty, 'exchange',
            'Cambio de producto — devuelto por el cliente (' || p_in_qty || ' unidad' || CASE WHEN p_in_qty <> 1 THEN 'es' ELSE '' END || ')',
            v_ref, 'exchange', p_created_by);

    RETURN QUERY SELECT v_sale_new, v_in_new, v_ref;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- -----------------------------------------------------
-- 2. Candado: no crear (ni reactivar) la primera talla de un producto que
--    todavía tiene unidades sin talla.
-- -----------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_first_talla_stock()
RETURNS TRIGGER AS $$
DECLARE
    v_stock INT;
BEGIN
    IF TG_OP = 'UPDATE' AND NOT (OLD.active = false AND NEW.active = true) THEN
        RETURN NEW;
    END IF;
    IF public._inv_has_tallas(NEW.product_id) THEN
        RETURN NEW; -- ya tiene tallas: su stock ya es la suma de ellas
    END IF;

    SELECT stock_qty INTO v_stock FROM public.products WHERE id = NEW.product_id;
    IF COALESCE(v_stock, 0) > 0 THEN
        RAISE EXCEPTION 'Este producto tiene % unidad(es) sin talla: antes de crearle tallas, ajusta su cantidad a 0 y luego carga esas unidades en sus tallas', v_stock;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_guard_first_talla_stock ON public.product_variants;
CREATE TRIGGER trg_guard_first_talla_stock
    BEFORE INSERT OR UPDATE OF active ON public.product_variants
    FOR EACH ROW EXECUTE FUNCTION public.guard_first_talla_stock();

-- -----------------------------------------------------
-- Permisos: solo el servidor (service_role), igual que la 00073
-- -----------------------------------------------------
REVOKE ALL ON FUNCTION public.exchange_inventory(UUID, UUID, INT, UUID, UUID, TEXT, INT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_first_talla_stock() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.exchange_inventory(UUID, UUID, INT, UUID, UUID, TEXT, INT, UUID) TO service_role;

-- Verificación (debe dar 2 filas: exchange_inventory y guard_first_talla_stock;
-- y la segunda consulta, 1 fila con el trigger):
-- SELECT proname FROM pg_proc WHERE pronamespace = 'public'::regnamespace
--   AND proname IN ('exchange_inventory', 'guard_first_talla_stock');
-- SELECT tgname FROM pg_trigger WHERE tgname = 'trg_guard_first_talla_stock';
