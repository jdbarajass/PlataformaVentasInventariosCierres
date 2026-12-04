/**
 * Identidad de marca de este deployment — fuente única para nombre, dominio,
 * contacto, redes y datos de pago que hoy están escritos a mano en decenas
 * de archivos (footer, header, metadata SEO, emails, recibo térmico, etc).
 *
 * Al hacer fork de este proyecto para otro negocio, este es el ÚNICO archivo
 * que hace falta editar para cambiar la identidad de marca — el resto del
 * código debe importar de aquí en vez de repetir literales.
 *
 * No confundir con `store_settings` (tabla en Supabase, ver lib/settings.ts):
 * eso es configuración editable en runtime desde /admin/configuracion
 * (teléfono, redes, logo, colores) y sigue siendo la fuente de verdad
 * cuando está disponible — los valores de aquí son el fallback estático
 * que se usa mientras esa tabla no responde, y lo único que existe para
 * datos que store_settings no cubre (SEO, emails, recibo térmico, pagos).
 */

const DOMAIN_FALLBACK = 'https://yjbmotocom.com'

export const BRAND = {
  /** Nombre de marca corto, en mayúsculas (usado en textos, copyright, subjects de email) */
  name: 'YJBMOTOCOM',
  /** Texto del logo en header/footer (junto al ícono) */
  shortName: 'MOTOCOM',
  /** Iniciales del ícono cuadrado del logo en header/footer */
  logoInitials: 'YJB',
  /** Textos del escudo/sello dibujado en el recibo térmico POS (distinto del logo del sitio) */
  receiptSeal: { top: 'YJB', bottom: 'MOTOCOM' },
  tagline: 'Tu tienda de confianza para accesorios y equipamiento de motos en Colombia.',
  description:
    'Tienda especializada en accesorios y equipamiento para motociclistas en Colombia. Cascos, guantes, chaquetas, protecciones y más. Envíos a todo el país.',

  /** Subtítulo bajo el logo en la tarjeta destacada de la portada (home) */
  heroCardSubtitle: 'Racing Dark Premium',
  /**
   * Estadísticas mostradas en la misma tarjeta destacada de la portada.
   * "Clientes" es una cifra de marketing (a propósito, decisión del usuario:
   * mostrar algo da más credibilidad que no mostrar nada). "Productos" NO
   * vive aquí — se calcula en vivo contra la base de datos en page.tsx, para
   * que nunca muestre un número inventado ni desactualizado.
   */
  heroClientsStat: { value: '+5K', label: 'Clientes' },
  heroYearsStat: { value: '15', label: 'Años exp.' },

  /** Dominio público del sitio — fallback estático cuando la env var no está definida */
  domain: DOMAIN_FALLBACK,

  supportEmail: 'yjbmotocom@gmail.com',
  ordersFromAddress: 'YJBMOTOCOM <pedidos@yjbmotocom.com>',

  /** Correo de relleno de las ventas de mostrador sin correo (lib/pos-placeholder-email.ts). No se imprime en la factura. */
  posPlaceholderEmail: 'mostrador@yjbmotocom.com',

  /** Sin '+', tal como lo usan los enlaces wa.me. Solo fallback si store_settings no trae uno propio. */
  whatsapp: '573214111371',
  twitterHandle: '@yjbmotocom',

  /** Handles (sin URL completa) usados para armar los sameAs de structured data */
  socialHandles: {
    facebook: 'yjbmotocom',
    instagram: 'yjbmotocom',
    twitter: 'yjbmotocom',
    tiktok: 'yjbmotocom',
  },

  /**
   * Contacto/ubicación mostrados en el sitio público (footer, structured
   * data). Fallback si store_settings no trae contact_info.
   * OJO al hacer fork: esta dirección/teléfono es DISTINTA de `receipt`
   * (abajo) a propósito — son dos direcciones reales diferentes del mismo
   * negocio. Confirmar y editar las DOS por separado, no asumir que
   * corregir una corrige la otra.
   */
  contact: {
    phonePrimary: '+57 321 411 1371',
    phoneSecondary: '+57 314 406 5520',
    address: 'Av Caracas No. 17-47, Cc Megacentro, Local 127 Exterior',
    city: 'Bogotá',
    cityCountry: 'Bogotá, Colombia',
    region: 'Cundinamarca',
    postalCode: '110111',
    country: 'CO',
    geo: { latitude: 4.598889, longitude: -74.075833 },
  },

  /** Datos fiscales/ubicación impresos en el recibo térmico POS (venta de mostrador) */
  receipt: {
    nit: 'NIT 1032464724-2',
    address: 'AK 14 # 17-21 LOCAL 127, Bogotá D.C.',
    phone: 'Tel: +57 314 406 5520',
    regimen: 'No responsable de IVA',
    /** Nombre de vendedor mostrado cuando la venta no tiene uno asociado */
    defaultSellerName: 'YJB Motocom',
  },

  /** Datos de pago manual (transferencia/Nequi/Daviplata) mostrados al cliente tras el checkout */
  payment: {
    bank: {
      bankName: 'Bancolombia',
      accountType: 'Ahorros',
      accountNumber: '912-962660-81',
      /** Persona natural con registro de Cámara de Comercio — sin razón social ni NIT, no inventar ninguno de los dos. */
      holderName: 'YJBMOTOCOM',
    },
    nequi: { phone: '314 406 5520', name: 'YJBMOTOCOM' },
    daviplata: { phone: '314 406 5520', name: 'YJBMOTOCOM' },
  },

  /**
   * Locales con los que más se presta / se debe mercancía (Préstamos →
   * "Almacén / destino"). Solo son sugerencias rápidas: el campo sigue siendo
   * libre para escribir cualquier otro. Pedido del usuario 2026-11-17.
   */
  loanPartners: ['YBMOTOCOM', 'YOJAN (VECINO)', 'EDEN', 'RENZO', 'PATRICIA MT'],

  /**
   * Dominio propio comprado en Vercel con renovación automática anual (se cobra
   * a la tarjeta de la cuenta de Vercel). El panel avisa al admin 5 días antes
   * (components/admin/domain-renewal-banner.tsx). Registrado el 2026-03-19;
   * se renueva cada 19 de marzo. null = la tienda no tiene dominio propio.
   */
  domainRenewal: { domain: 'yjbmotocom.com', monthDay: '03-19' } as { domain: string; monthDay: string } | null,

  /**
   * Muestra la categoría de gasto "Planilla (seguridad social)" en las listas
   * (va dentro del sueldo fijo, como "Sueldo"). Solo YBMOTOCOM paga planilla
   * (pedido del usuario, 2026-12-03); en YJBMOTOCOM queda en false.
   */
  showPayrollTaxCategory: false as boolean,

  /**
   * Producto montado vendido "Sin costo" (lib/montado-sin-costo.ts). Pedido
   * del usuario, 2026-12-04, solo YBMOTOCOM: cuando otro local nos monta un
   * producto, el cliente paga, a ese local se le devuelve su parte al momento
   * y en la tienda solo queda la ganancia. La venta se anota por esa ganancia,
   * con costo $0. En YJBMOTOCOM queda en false (todo lleva costo).
   */
  allowMountedWithoutCost: false as boolean,
} as const
