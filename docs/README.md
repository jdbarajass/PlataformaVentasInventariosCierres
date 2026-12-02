# 📚 Documentación - YJBMOTOCOM

Bienvenido a la documentación del proyecto YJBMOTOCOM.

## 🗂️ Índice de Documentación

> ⚠️ **[PENDIENTES.md](PENDIENTES.md)** — lista viva de lo que sigue abierto (migraciones de YBMOTOCOM, seguridad). Revisarla al empezar.

### 🔍 Auditoría técnica

| Documento | Descripción | Para quién |
|-----------|-------------|------------|
| **[AUDITORIA_2026-06.md](AUDITORIA_2026-06.md)** | Auditoría integral (seguridad, pagos, BD, SEO, tests, deuda técnica) y bitácora completa de las 4 fases de remediación. Incluye qué hacía Prisma (eliminado) y cómo retomarlo si se necesita. | 👨‍💻 Desarrolladores + 🔐 Seguridad |
| **[AUDITORIA_VENTAS_INVENTARIO_2026-10.md](AUDITORIA_VENTAS_INVENTARIO_2026-10.md)** | Auditoría del flujo de ventas, cuentas e inventario: pruebas contra las migraciones reales, causas de faltantes, fallas de plata y plan de corrección. | 👨‍💻 Desarrolladores + 🧑‍💼 Dueño del negocio |

### 💳 Integración de Pagos (Stripe)

| Documento | Descripción | Para quién |
|-----------|-------------|------------|
| **[STRIPE_QUICK_START.md](STRIPE_QUICK_START.md)** | Setup en 5 minutos, guía rápida | 👨‍💻 Desarrolladores nuevos |
| **[INTEGRACION_PAGOS_STRIPE.md](INTEGRACION_PAGOS_STRIPE.md)** | Documentación técnica completa | 👨‍💻 Desarrolladores + DevOps |
| **[CHANGELOG_STRIPE.md](CHANGELOG_STRIPE.md)** | Historial de cambios y decisiones | 📝 Todo el equipo |

### 🔄 Unificación YJBMOTOCOM (tienda + software local de ventas)

| Documento | Descripción | Para quién |
|-----------|-------------|------------|
| **[UNIFICACION_YJBMOTOCOM.md](UNIFICACION_YJBMOTOCOM.md)** | Estado vivo del proyecto de unificación: entendimiento de ambos sistemas, plan aprobado, decisiones tomadas y progreso fase por fase. Leer primero si se retoma este trabajo. | 👨‍💻 Desarrolladores + 🧑‍💼 Dueño del negocio |

### 💰 Control financiero

| Documento | Descripción | Para quién |
|-----------|-------------|------------|
| **[PLAN_CONTROL_FINANCIERO.md](PLAN_CONTROL_FINANCIERO.md)** | Estado de resultados, compras, inventario y flujo de caja (reemplazo del Excel KOAJ): fórmulas, decisiones, qué no se hace y estado por fase. | 👨‍💻 Desarrolladores + 🧑‍💼 Dueño del negocio |
| **[RADIOGRAFIA_NEGOCIO.md](RADIOGRAFIA_NEGOCIO.md)** | Propuesta de métricas del negocio (horas, productos, margen, inventario quieto, tallas, clientes, combos): qué existe hoy, qué falta y plan por fases. Sin implementar. | 🧑‍💼 Dueño del negocio + 👨‍💻 Desarrolladores |

### 🎨 Diseño UX

| Documento | Descripción | Para quién |
|-----------|-------------|------------|
| **[UX/guide.md](UX/guide.md)** | Guía de diseño y componentes | 🎨 Diseñadores + Frontend |
| **[MOVIL_PANEL_ADMIN.md](MOVIL_PANEL_ADMIN.md)** | Plan por fases y bitácora de la adaptación del panel admin a celular (vendedores lo usan como respaldo) | 👨‍💻 Frontend |
| **[CLAUDE_SKILLS.md](CLAUDE_SKILLS.md)** | Skills de Claude Code y MCP servers instalados (diseño/UX), y su dependencia de red/GitHub | 👨‍💻 Desarrolladores usando Claude Code |

### 📦 Otros Recursos

- **[README.md principal](../README.md)** - Descripción general del proyecto

## 🚀 Quick Links

### Para empezar rápido

1. **Nuevo en el proyecto?**
   - Leer: [README principal](../README.md)
   - Configurar: [STRIPE_QUICK_START.md](STRIPE_QUICK_START.md)

2. **Implementar pagos?**
   - Guía rápida: [STRIPE_QUICK_START.md](STRIPE_QUICK_START.md)
   - Docs completas: [INTEGRACION_PAGOS_STRIPE.md](INTEGRACION_PAGOS_STRIPE.md)

3. **Troubleshooting?**
   - Stripe: [INTEGRACION_PAGOS_STRIPE.md#troubleshooting](INTEGRACION_PAGOS_STRIPE.md#🔍-troubleshooting)

4. **Deploy a producción?**
   - Stripe: [INTEGRACION_PAGOS_STRIPE.md#despliegue](INTEGRACION_PAGOS_STRIPE.md#🚀-próximos-pasos)
   - General: [README principal](../README.md#despliegue)

## 📖 Por Categoría

### Desarrollo

```
├── Setup inicial → README.md
├── Configurar pagos → STRIPE_QUICK_START.md
├── Tests → INTEGRACION_PAGOS_STRIPE.md#testing
└── Debugging → INTEGRACION_PAGOS_STRIPE.md#troubleshooting
```

### Diseño

```
└── Guía UX → UX/guide.md
```

### DevOps

```
├── Deploy → INTEGRACION_PAGOS_STRIPE.md#despliegue
├── Webhooks → INTEGRACION_PAGOS_STRIPE.md#webhooks
└── Monitoreo → INTEGRACION_PAGOS_STRIPE.md#monitoreo
```

### Producto/Negocio

```
├── Funcionalidades → README.md#características
└── Roadmap → CHANGELOG_STRIPE.md#próximos-pasos
```

## 🔄 Actualizaciones Recientes

### 2026-02-16
- ✅ Integración completa de Stripe
- ✅ Documentación técnica de pagos
- ✅ Tests automatizados
- ✅ Quick start guide

## 🤝 Contribuir

Al agregar nueva funcionalidad:

1. **Implementar** la funcionalidad
2. **Escribir tests** (unitarios + E2E)
3. **Documentar** en este directorio
4. **Actualizar** este README.md si es necesario

## 📞 Contacto

- **Issues**: [GitHub Issues](https://github.com/yjbmotocom/yb-motocom/issues)
- **Documentación externa**: Ver links en cada documento

---

**Última actualización**: 2026-02-16
**Mantenido por**: Equipo de desarrollo YJBMOTOCOM
