-- Verificación de la 00078 (Cambios atómico y candado de la primera talla).
-- Solo lectura: no cambia nada. Correr en el SQL Editor de cada tienda.
-- Las 5 columnas deben salir en true.
SELECT
  to_regprocedure('public.exchange_inventory(uuid,uuid,integer,uuid,uuid,text,integer,uuid)') IS NOT NULL AS funcion_cambios,
  to_regprocedure('public.guard_first_talla_stock()') IS NOT NULL AS funcion_candado,
  EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'trg_guard_first_talla_stock' AND NOT tgisinternal AND tgenabled <> 'D'
      AND tgrelid = 'public.product_variants'::regclass
  ) AS candado_activo,
  COALESCE(has_function_privilege('service_role', to_regprocedure('public.exchange_inventory(uuid,uuid,integer,uuid,uuid,text,integer,uuid)')::oid, 'EXECUTE'), false) AS servidor_puede,
  COALESCE(NOT has_function_privilege('anon', to_regprocedure('public.exchange_inventory(uuid,uuid,integer,uuid,uuid,text,integer,uuid)')::oid, 'EXECUTE')
       AND NOT has_function_privilege('authenticated', to_regprocedure('public.exchange_inventory(uuid,uuid,integer,uuid,uuid,text,integer,uuid)')::oid, 'EXECUTE'), false) AS publico_bloqueado;
