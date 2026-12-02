# Radiografía del negocio — métricas para vender más (propuesta, 2026-12-02)

> Estado: **las 3 fases hechas, probadas y subidas en las dos tiendas (2026-12-02)**, un commit por fase en cada
> repo con su documentación (YJBMOTOCOM `10562e7`, `173092b`, `4b92ea3`; YBMOTOCOM `30a7c036`, `d9792f13`, `24fed497`). El usuario pidió ponerla en **Reportes** e ir fase por fase, probando
> cada una de punta a punta antes de seguir.
> Aplica a las dos tiendas (YJBMOTOCOM y YBMOTOCOM): lo que se construya se replica en las dos.
> Pedido del usuario: "¿hay métricas del negocio, como mejores horas de venta o qué productos se venden más?
> Dime qué otras métricas se deberían tener para tener una radiografía del local e impulsar más ventas".

## 1. Qué existe hoy (revisado en el código el 2026-12-02)

| Pantalla | Métricas |
|---|---|
| Reportes (`app/admin/reportes/page.tsx`) | Ingresos, número de ventas, ticket promedio, método de pago más usado, horas pico (franjas de 2 h, **solo cantidad de ventas**), Top 10 productos (**solo por ingresos**), ventas diarias, días sin venta, día más rentable. Solo admin: costo, comisiones, ganancia, utilidad real, comisión por método. |
| Historial Mensual | Lo mismo por mes + rentabilidad por producto (top 10 por ganancia neta) y desglose de gastos. |
| Rendimiento Vendedores | Ventas por vendedor, montados, detalle con filtros y Excel. |
| Dashboard | Meta y bono del equipo. |
| Finanzas | Estado de resultados, "¿Cuánto hay que vender?" (punto de equilibrio), flujo de caja, año. |
| Finanzas → Inventario (`components/finanzas/inventory-view.tsx`, `lib/finance/inventory-insights.ts`) | **Ya existía** (control financiero, Fase 4) y no se vio en la primera revisión: inventario a costo, días de inventario, rotación, **plata quieta** (productos sin venta en 60/90/180 días), los que más y menos rotan, los que más utilidad dejan y rentabilidad por categoría. Por eso las métricas 6 (por categoría), 7 y 8 de abajo **no se duplican**: la Radiografía enlaza a esa pestaña (`/admin/finanzas?tab=inventario`). |

Huecos: las horas pico no cruzan día de la semana ni plata; el top no mide margen, rotación ni inventario quieto;
no hay nada de clientes, combos, tallas, comparación entre periodos ni demanda no atendida.

## 2. Métricas propuestas

Casi todo sale de datos que **ya se guardan**: `orders` (fecha, canal `online`/`pos`, vendedor, cliente),
`order_items` (producto, talla, cantidad, precio, costo, descuento, montado), `payments` (método, comisión),
`products`/`product_variants` (stock, costo, categoría), `inventory_movements`, `colombian_holidays`,
`restock_subscriptions`, `wishlists`, `abandoned_carts`.

### A. ¿Cuándo vendo?
1. Mapa de calor **día de la semana × hora**, en número de ventas y en plata.
2. **Efecto quincena**: días 1–5 y 15–20 frente al resto del mes.
3. **Comparación** contra el periodo anterior y contra el mismo periodo del año pasado (% de crecimiento).
4. **Festivos y puentes** (tabla `colombian_holidays`).

### B. ¿Qué vendo y qué me deja plata?
5. **ABC / Pareto**: qué productos hacen el 80 % de la venta.
6. **Margen** por producto y por categoría (ordenar por ganancia, no por ingresos).
7. **Inventario quieto**: sin venta en 30/60/90 días y plata detenida (costo × stock).
8. **Rotación**: días de inventario al ritmo de venta actual.
9. **Agotados que se venden**: productos A/B en stock 0 (venta perdida).
10. **Curva de tallas**: tallas vendidas frente a tallas en stock, por producto.
11. **Productos que se compran juntos** (canasta), para combos y venta cruzada.

### C. ¿Cómo me pagan?
12. Costo real de cada método de pago en % de lo vendido.
13. Ticket promedio por método (¿el crédito sube el ticket?).

### D. Clientes
14. Clientes que vuelven y cada cuánto.
15. Mejores clientes y clientes dormidos (más de 90 días sin comprar) para escribirles.
16. % de ventas con cliente identificado. **Condición previa:** en Registrar Venta el teléfono es opcional; sin
    capturarlo, las métricas 14–15 no sirven.

### E. Equipo y descuentos
17. Plata regalada en descuentos, por mes y por vendedor.
18. Unidades por venta y ticket promedio por vendedor.

### F. Canal online y demanda no atendida
19. Tienda frente a online (`orders.channel`).
20. Demanda no atendida: "avísame cuando llegue", lista de deseos y carritos abandonados.

No se puede medir con el sistema: **conversión** (personas que entran y no compran); requiere contar visitas.

## 3. Plan recomendado (pantalla nueva "Radiografía del negocio", solo admin)

1. **Fase 1 — comprar mejor:** métricas 5–10.
2. **Fase 2 — vender a la hora correcta:** métricas 1–3.
3. **Fase 3 — clientes y combos:** métricas 11 y 14–16 (antes, reforzar la captura del teléfono del cliente).

Reglas: el costo y el margen solo los ve el admin (ver pendiente de costo expuesto en `PENDIENTES.md`); horas y
días siempre en hora de Bogotá (`lib/bogota-time.ts`); excluir ventas canceladas como lo hacen Reportes y
Rendimiento Vendedores; si alguna fase necesita migración, avisar aparte para YBMOTOCOM.

## 4. Fase 1 — "Comprar mejor" (hecha 2026-12-02)

Dónde: **Reportes**, debajo de lo que ya había, sección "Radiografía: ¿qué conviene comprar?". Solo admin y admin de
solo lectura (usa costo); el vendedor no la ve ni puede pedirla al API (403). Usa el mismo rango de fechas de arriba;
el stock es el de hoy.

Qué muestra:
- **ABC**: tarjetas A/B/C (productos, % y $ de la venta; tocar una filtra la tabla) y margen de la tienda. Los ítems
  fuera de catálogo no entran al ABC (se muestra cuánto fue aparte).
- **Agotados importantes**: A o B con stock 0, con cuántos vendían por semana.
- **Por agotarse**: A o B que al ritmo del rango duran ≤ 15 días.
- **Tallas agotadas que se venden**: A o B con stock, pero una talla vendida en el rango hoy está en 0.
- **Venden mucho, dejan poco**: A o B con margen 10 puntos o más por debajo del de la tienda.
- **Vendidos sin costo registrado** (solo si hay): su margen sale inflado.
- **Curva de tallas**: % de lo vendido por talla frente a % del stock de hoy; señal Falta / Sobra / Bien
  (diferencia de 5 puntos).
- **Tabla de productos** por venta: clase, unidades, venta, % acumulado, ganancia, margen, stock hoy y días que dura;
  filtro por clase y búsqueda; tocar un producto con tallas muestra vendidas y quedan por talla. En celular cada
  producto es una tarjeta (`table-stack`).
- Enlace a Finanzas → Inventario para plata quieta, rotación y categorías (Finanzas ahora acepta `?tab=`).

Código: `lib/reports/radiografia-compras.ts` (cálculo puro, definiciones en el encabezado),
`app/api/reports/radiografia/route.ts` (GET, solo admin, rango máx. 366 días, paginado de a 1000, ventas pagadas de
mostrador y online como Reportes), `components/reportes/radiografia-compras.tsx`. Sin migraciones.

**Bug viejo corregido de paso (integralidad):** Reportes pedía las ventas sin paginar y Supabase entrega máximo 1000
filas: en rangos de ≈ 10 meses o más se perdían en silencio las ventas **más recientes**. Con un año de YJBMOTOCOM,
Ingresos Totales salía $157.339.000 / 1.000 órdenes en vez de $173.780.000 / 1.077. Ahora pagina (`fetchAll`). Las
demás consultas de órdenes sin paginar (Dashboard, Historial Mensual) son de un día/semana/mes y no llegan a 1000.

Pruebas:
- `__tests__/lib/radiografia-compras.test.ts` (16) y `__tests__/api/reports-radiografia.test.ts` (7); suite completa
  341/341, `tsc` y lint OK (la única advertencia de lint es vieja, en `admin/productos`).
- Datos reales de YJBMOTOCOM (solo lectura, script de verificación cruzada contra la base): **995 cruces OK, 0
  fallas** en 6 rangos (30, 90 y 365 días, noviembre, hoy y un rango que llega al futuro): venta, costo y fuera de
  catálogo = suma de ítems pagados; ABC suma el 100 % y va en orden; venta, unidades, costo y stock de cada producto
  contra la base; tallas; alertas coherentes con su definición; stock de la curva = todas las tallas de productos
  vivos; 401 sin sesión, 400 con fecha inválida.
- En el navegador con sesión de admin (creada por script): escritorio 1440 y celular 390 sin desborde, sin errores de
  consola; filtro por clase y despliegue de tallas; el enlace abre Finanzas en Inventario; Reportes con un año muestra
  $173.780.000 / 1.077.
- No se pudo probar como vendedor en el navegador (la contraseña guardada ya no sirve); lo cubren la condición de la
  página (`canViewProfit`) y la prueba del API (403).

Datos reales que salieron (30 días al 2026-12-02): 20 productos A hacen el 81 % de la venta de catálogo; 8 A/B
agotados (casi todos cascos); 8 con una talla agotada (sobre todo M); margen de la tienda 30,7 %; la talla **M** es el
39 % de lo vendido pero solo el 23 % del stock (Falta) y la **S** el 6 % frente al 19 % (Sobra).
Con un año, el ABC solo cubre $105,9 M de $173,8 M: el resto es fuera de catálogo (sobre todo el historial importado
del software local, que no tiene producto enlazado).

## 5. Fase 2 — "Vender a la hora correcta" (hecha 2026-12-02)

Dónde: Reportes → Radiografía del negocio, que desde esta fase va en **pestañas**: "¿Qué comprar?" (Fase 1) y
"¿Cuándo se vende?" (Fase 2). Solo se carga la pestaña abierta. Mismo rango de fechas de arriba; si el rango llega al
futuro, se corta en hoy.

Qué muestra:
- **Comparación** contra los N días inmediatamente anteriores (mismo largo) y contra las mismas fechas del año pasado
  (29 de febrero → 28): ventas, número de ventas, ticket promedio y ganancia, con % de cambio. Si el periodo de
  comparación no tiene ventas, lo dice en una línea (hoy pasa con el año pasado: la app tiene ventas desde dic. 2025).
- **Mejor día de la semana** (promedio por día), **hora que más vende** y **hora más floja** con la tienda abierta
  (sin contar la primera ni la última hora con ventas; solo si hay ventas y 4 horas o más).
- **Mapa de calor** con horas en filas y días en columnas (caben los 7 en celular): promedio por cada vez que ese día
  de la semana aparece en el rango, en plata (miles de pesos) o en número de ventas; fila final con el promedio del día.
- **Efecto quincena**: venta promedio por día en inicio de mes (último día y 1 al 5), quincena (15 al 20) y resto,
  contando los días sin venta con $0; % contra el resto del mes.
- **Entre semana, sábado, domingo y festivo** (tabla `colombian_holidays`, 00055; el festivo manda sobre el día de la
  semana): promedio por día y % contra lunes a viernes.

Código: `lib/reports/radiografia-ventas.ts` (cálculo puro), `app/api/reports/radiografia-ventas/route.ts` (GET, solo
admin, rango máx. 366 días; trae por separado el periodo actual, el anterior y el del año pasado, porque con rangos
largos el anterior y el del año pasado se cruzan y mezclarlos contaría ventas dos veces), `components/reportes/
radiografia-ventas.tsx` y `components/reportes/radiografia-negocio.tsx` (pestañas). Sin migraciones.

Pruebas:
- `__tests__/lib/radiografia-ventas.test.ts` (12) y `__tests__/api/reports-radiografia-ventas.test.ts` (7); suite
  360/360, `tsc` y lint OK. Una prueba encontró un error antes de publicar: sin ventas salía una "hora más floja"
  del horario por defecto; corregido.
- Datos reales de YJBMOTOCOM: **500 cruces OK, 0 fallas** en 6 rangos (30, 90 y 366 días, noviembre, diciembre que
  llega al futuro y hoy): totales de los tres periodos, % de cambio, veces de cada día, cada celda del mapa, horas del
  mapa, partes del mes, tipos de día y festivos, contra un recálculo independiente desde la base. La Fase 1 sigue en
  995 cruces OK.
- Navegador con sesión de admin, escritorio 1440 y celular 390: pestañas, cambio plata/número de ventas, cambio de
  rango con la pestaña abierta, mapa de calor sin desplazamiento lateral en celular, sin errores de consola.

Datos reales que salieron (31 días al 2026-12-02, YJBMOTOCOM): ventas +2,5 % contra los 31 días anteriores pero
12,5 % menos ventas (el ticket promedio subió 17,1 %) y la ganancia bajó 11,3 %; la hora que más vende es de 3 a 4
p. m. (23,3 % de la venta); la más floja de 10 a 11 a. m.; **la quincena (15 al 20) vendió 49 % menos por día que el
resto del mes** y el inicio de mes 25 % más; sábados, domingos y festivos venden más por día que entre semana.

## 6. Fase 3 — "Clientes y combos" (hecha 2026-12-02)

Dónde: Reportes → Radiografía del negocio → pestaña **"Clientes y combos"** (en celular las pestañas usan textos
cortos: Comprar, Cuándo vender, Clientes). Muestra datos de contacto de clientes: solo admin (página y API).

Qué muestra:
- **¿Se está registrando al cliente?** % de ventas de mostrador del rango con cliente identificado (celular, cédula
  o cliente registrado buscado en Registrar Venta), en total y **por vendedor**. Si es menos del 50 % sale un aviso
  con la recomendación. No cuenta las ventas importadas del software anterior (`HIST-…`, ahí no se podía registrar
  al cliente); lo dice en pantalla.
- **Clientes**: en el rango, nuevos (primera compra en el rango), que volvieron (y qué % de la venta identificada
  hicieron), cada cuánto vuelven (días promedio entre compras de días distintos).
- **Mejores clientes del rango** y **clientes dormidos** (más de 90 días sin comprar, a hoy, primero los que más
  han comprado), con contacto y botón de **WhatsApp** (`wa.me/57…`, solo celulares de 10 dígitos que empiezan por 3).
- **Combos**: % de ventas con 2 o más productos distintos del catálogo, unidades por venta, **categorías que se
  compran juntas** y **productos que se compran juntos** (pares que se repiten 2 o más veces), con "de N ventas con
  X, el % llevó también Y".
- Si no hay clientes identificados, la sección de clientes explica por qué en vez de salir vacía.

Cómo se reconoce a un cliente (`lib/reports/radiografia-clientes.ts`): cliente registrado (`user_id`), cédula
(`metadata.customer_id_number`), teléfono (últimos 10 dígitos: `+57 300…` = `300…`) o, solo online, el correo real.
El correo de relleno `mostrador@…` que la base pone a las ventas de mostrador no cuenta. Si dos datos aparecen en la
misma venta (teléfono y cédula), todas las ventas con cualquiera de los dos son de la misma persona. Para nuevos, que
vuelven y dormidos se mira toda la historia (también las importadas); para los combos, solo el rango.

Código: `lib/reports/radiografia-clientes.ts`, `app/api/reports/radiografia-clientes/route.ts` (GET, solo admin,
rango máx. 366 días, paginado), `components/reportes/radiografia-clientes.tsx`; pestaña nueva en
`radiografia-negocio.tsx`. Sin migraciones.

Pruebas:
- `__tests__/lib/radiografia-clientes.test.ts` (9) y `__tests__/api/reports-radiografia-clientes.test.ts` (7); suite
  376/376, `tsc` y lint OK.
- Datos reales de YJBMOTOCOM: **121 cruces OK, 0 fallas** en 5 rangos, contra un recálculo independiente (los
  clientes agrupados por otro método): captura total y por vendedor, clientes conocidos, nuevos y que vuelven, días
  entre compras, dormidos, ventas con 2+ productos, unidades por venta y cada par de productos y de categorías. Las
  Fases 1 y 2 siguen en 995 y 500 cruces OK.
- Navegador escritorio y celular: las tres pestañas, "Ver los N", rango de un año, pestañas y páginas sin
  desplazamiento lateral, sin errores de consola.
- YBMOTOCOM (réplica): 379/379; con sus datos **104 cruces OK** (Fases 1 y 2: 572 y 486); navegador igual de
  limpio. Allá sí se registra al cliente en parte: 5 de 29 ventas de mostrador (Marylin 2 de 16 en noviembre).

Datos reales que salieron (YJBMOTOCOM): **0 de 316 ventas de mostrador hechas en la app tienen al cliente**
(Deiby 0/252, Sindy 0/55, Admin 0/9 en el año). Solo hay 3 clientes conocidos (del historial importado de junio) y
los 3 están dormidos. El 9 % de las ventas lleva más de un producto (1,3 unidades por venta); **Cascos +
Audio/Intercomunicadores** es la pareja que más se repite (44 veces en el año: el 34 % de las ventas con casco llevó
intercomunicador), seguida de Accesorios + Cascos (26).

Hallazgos y lo que se decidió (2026-12-02):
- La métrica de clientes solo se llena si se registra al cliente. El usuario decidió **no** poner un recordatorio
  en Registrar Venta.
- En YBMOTOCOM las ventas de mostrador sin correo quedaban con `mostrador@yjbmotocom.com`. **Corregido** sin
  migración (`docs/UNIFICACION_YJBMOTOCOM.md` sección 120). La Radiografía reconoce el relleno por el prefijo
  `mostrador@`, así que sirve con el viejo y con el nuevo.
