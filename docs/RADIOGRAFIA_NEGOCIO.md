# Radiografía del negocio — métricas para vender más (propuesta, 2026-12-02)

> Estado: **propuesta, sin implementar.** Falta que el usuario elija por qué fase empezar.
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
