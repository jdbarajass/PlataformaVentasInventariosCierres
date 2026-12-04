'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import {
  Search,
  Plus,
  Minus,
  Trash2,
  Loader2,
  ShoppingCart,
  Receipt,
  X,
  ChevronDown,
  Package,
  Banknote,
  CreditCard,
  Smartphone,
  QrCode,
  Wallet,
  MoreHorizontal,
  Layers,
  ArrowLeft,
  RotateCcw,
  Star,
  Tag,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { MoneyInput } from '@/components/ui/money-input'
import { Badge } from '@/components/ui/badge'
import { useAuth } from '@/lib/auth-context'
import { useToast } from '@/components/ui/use-toast'
import { AdminAuthorizationDialog } from '@/components/admin/admin-authorization-dialog'
import { bogotaDateStr, bogotaDayRange, bogotaTimeStr, bogotaToISO, formatBogotaTime } from '@/lib/bogota-time'
import { buscarCoincidenciaCatalogo } from '@/lib/coincidencia-catalogo'
import { MOUNTED_WITHOUT_COST_ENABLED, SIN_COSTO_AYUDA, effectiveCostCents, manualLineMissingCost, pendingMountedCostChoice } from '@/lib/montado-sin-costo'

interface ProductVariant {
  id: string
  talla: string | null
  barcode: string | null
  stock_qty: number
  cost_cents: number
}

interface ProductResult {
  id: string
  title: string
  sku: string | null
  barcode: string | null
  price_cents: number
  cost_cents: number
  stock_qty: number
  images: string[]
  variants: ProductVariant[]
  matched_variant_id?: string
}

interface Category {
  id: string
  name: string
}

interface CartLine {
  key: string
  // null = ítem manual fuera de catálogo (igual que el software local, que
  // permite vender un producto que no está en inventario con nombre/costo
  // /precio libres — ver _LineaProducto._cargar_variantes en venta_form.py).
  product_id: string | null
  variant_id: string | null
  title: string
  talla: string | null
  qty: number
  price_cents: number
  cost_cents: number
  discount_cents: number
  max_stock: number
  // true = se agregó al carrito a sabiendas de que no había stock (el
  // vendedor ya confirmó esto al agregarlo, ver addToCart) — evita volver a
  // preguntar "Stock insuficiente, ¿continuar?" al momento de vender.
  stock_override: boolean
  // Producto montado (00075): vendido a otro local o mayorista a precio
  // menor, o que otra tienda nos monta. No da comisión a los vendedores.
  is_mounted?: boolean
  // Solo YBMOTOCOM (lib/montado-sin-costo.ts): en una línea montada hay que
  // escoger "Con costo" (false) o "Sin costo" (true); undefined = sin escoger.
  without_cost?: boolean
}

type Method = 'cash' | 'card' | 'nequi' | 'nu' | 'qr' | 'daviplata' | 'addi' | 'sistecredito' | 'other'

interface PaymentSplit {
  key: string
  method: Method
  method_detail: string
  account_id: string
  amount: string
}

interface Account {
  id: string
  name: string
  payment_method: string
  color: string | null
}

// Los 4 sub-tipos de transferencia (Nequi/NU/QR/Daviplata) tienen comisión
// propia configurable en Comisiones y Gastos Fijos — igual que el software
// local, que nunca ofrece un "Transferencia" genérico, solo estos 4 nombres.
const methodLabels: Record<Method, string> = {
  cash: 'Efectivo',
  card: 'Datáfono',
  nequi: 'Nequi',
  nu: 'NU',
  qr: 'QR/Bancolombia',
  daviplata: 'Daviplata',
  addi: 'Addi',
  sistecredito: 'SisteCrédito',
  other: 'Otro',
}

// Atajos para ítems fuera de catálogo que se repiten seguido (servicios,
// no productos de inventario — ej. lavado de cascos) — evita escribir el
// mismo nombre/precio/costo a mano en cada venta. Si con el tiempo se
// necesitan varios más y da pereza tocar código cada vez, vale la pena
// moverlos a Configuración POS; por ahora es solo este uno.
const MANUAL_ITEM_PRESETS = [
  { label: 'Servicio lavado de casco', title: 'Servicio lavado de casco', price: '30000', cost: '6000' },
]

const methodIcons: Record<Method, React.ComponentType<{ className?: string }>> = {
  cash: Banknote,
  card: CreditCard,
  nequi: Smartphone,
  nu: Smartphone,
  qr: QrCode,
  daviplata: Smartphone,
  addi: Wallet,
  sistecredito: Wallet,
  other: MoreHorizontal,
}

const emptyPayment = (method: Method = 'cash'): PaymentSplit => ({
  key: crypto.randomUUID(),
  method,
  method_detail: '',
  account_id: '',
  amount: '',
})

// Una "sesión de venta" = una pestaña de la barra de arriba (inspirada en la
// interfaz de Alegra: varias ventas en curso en paralelo, cada una con su
// propio carrito/cliente/pagos, cambiando de una a otra con un clic — sin el
// paso extra de "pausar" que tenía el prototipo anterior). Reemplaza al
// standby-por-chips (parquear/restaurar) del software local con algo más
// directo, aunque el concepto de fondo (varios carritos en memoria del
// navegador, sin persistencia en BD hasta que se registra la venta) es el
// mismo que venta_form.py.
interface SaleSession {
  id: string
  label: string
  cart: CartLine[]
  payments: PaymentSplit[]
  customerName: string
  customerPhone: string
  customerIdNumber: string
  // Cliente registrado vinculado (opcional) — si se elige uno, la venta
  // otorga puntos de fidelización a esa cuenta (Fase 6 del plan de mejoras
  // integrales). customerUserLabel es solo para mostrar quién quedó
  // seleccionado sin tener que volver a buscarlo.
  customerUserId: string | null
  customerUserLabel: string | null
  notes: string
  // Fecha editable de la venta (por defecto hoy en Bogotá) — el software
  // local permite elegirla para registrar ventas de días anteriores (ej. si
  // se fue la luz y no se pudo registrar a tiempo). La hora siempre se
  // captura real al momento de dar clic en "Vender" (ver handleSubmitSale),
  // igual que Préstamos, para no arrastrar una hora vieja si el formulario
  // quedó abierto un rato — ver docs/UNIFICACION_YJBMOTOCOM.md sección 24.
  saleDate: string
  lastSaleId: string | null
  // "Montado" encendido: lo que se agregue al carrito entra marcado como
  // montado. Es de cada pestaña y se apaga al registrar o limpiar la venta.
  mountMode?: boolean
}

const newSession = (label: string): SaleSession => ({
  id: crypto.randomUUID(),
  label,
  cart: [],
  payments: [emptyPayment()],
  customerName: '',
  customerPhone: '',
  customerIdNumber: '',
  customerUserId: null,
  customerUserLabel: null,
  notes: '',
  saleDate: bogotaDateStr(new Date()),
  lastSaleId: null,
})

export default function VentasPage() {
  const [query, setQuery] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [categories, setCategories] = useState<Category[]>([])
  const [results, setResults] = useState<ProductResult[]>([])
  const [searching, setSearching] = useState(false)
  const [accounts, setAccounts] = useState<Account[]>([])
  const [saving, setSaving] = useState(false)
  const [cancellingSaleId, setCancellingSaleId] = useState<string | null>(null)
  const [todaySales, setTodaySales] = useState<any[]>([])
  const [loadingSales, setLoadingSales] = useState(true)
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Buscador de cliente registrado (opcional, Fase 6 — puntos de
  // fidelización también en mostrador) — mismo patrón que el buscador de
  // productos de arriba, pero contra /api/customers/search.
  const [customerQuery, setCustomerQuery] = useState('')
  const [customerResults, setCustomerResults] = useState<
    { id: string; name: string | null; email: string; phone: string | null; loyalty_points_balance: number }[]
  >([])
  const [customerSearching, setCustomerSearching] = useState(false)
  const customerSearchTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const [commissionRates, setCommissionRates] = useState<Record<string, number>>({})

  // Pestañas de venta en paralelo (ver comentario de SaleSession arriba).
  const [sessions, setSessions] = useState<SaleSession[]>([newSession('Venta principal')])
  const [activeSessionId, setActiveSessionId] = useState(sessions[0].id)
  const sessionCounter = useRef(1)

  const activeSession = sessions.find((s) => s.id === activeSessionId) || sessions[0]
  const mountMode = !!activeSession.mountMode

  const updateActiveSession = useCallback(
    (updater: (s: SaleSession) => SaleSession) => {
      setSessions((prev) => prev.map((s) => (s.id === activeSessionId ? updater(s) : s)))
    },
    [activeSessionId]
  )

  const addSessionTab = () => {
    sessionCounter.current += 1
    const s = newSession(`Venta ${sessionCounter.current}`)
    setSessions((prev) => [...prev, s])
    setActiveSessionId(s.id)
  }

  const closeSessionTab = (id: string) => {
    const target = sessions.find((s) => s.id === id)
    if (!target) return
    if (sessions.length === 1) return // siempre debe quedar al menos una pestaña
    if (target.cart.length > 0 && !confirm('Esta venta tiene productos sin registrar. ¿Cerrar de todas formas?')) {
      return
    }
    setSessions((prev) => prev.filter((s) => s.id !== id))
    if (activeSessionId === id) {
      const remaining = sessions.filter((s) => s.id !== id)
      setActiveSessionId(remaining[0].id)
    }
  }

  // Ítem manual fuera de catálogo (ver CartLine.product_id) — mismo caso de
  // uso que el software local: un producto que no está en inventario.
  const [showManualForm, setShowManualForm] = useState(false)
  const [manualTitle, setManualTitle] = useState('')
  const [manualPrice, setManualPrice] = useState('')
  const [manualCost, setManualCost] = useState('')
  // Producto fuera de catálogo con "Montado" encendido: Con costo (false) o
  // Sin costo (true); null = sin escoger (lib/montado-sin-costo.ts).
  const [manualSinCosto, setManualSinCosto] = useState<boolean | null>(null)
  // Producto del catálogo que se llama igual que el ítem manual escrito
  // (auditoría B10): se avisa sin bloquear — revender de otro local es válido,
  // pero si es nuestro, venderlo como manual no baja el inventario.
  const [manualCoincide, setManualCoincide] = useState<ProductResult | null>(null)
  const manualMatchTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Turno de la última búsqueda: una respuesta vieja que llegue tarde (se
  // siguió escribiendo) no debe pisar el aviso del nombre actual.
  const manualMatchSeq = useRef(0)

  // Elegir talla de un producto con variantes — panel flotante sobre la
  // grilla en vez de expandir cada card (más simple de mantener en un grid).
  const [pickingVariantsFor, setPickingVariantsFor] = useState<ProductResult | null>(null)

  // Cliente colapsado por defecto (como "Consumidor final" en Alegra),
  // se expande solo si el vendedor necesita registrar los datos.
  const [showCustomerFields, setShowCustomerFields] = useState(false)

  // Celular: la grilla de productos puede ser larga (hasta 60) y la factura
  // queda debajo. Una barra fija abajo muestra el total y baja a la factura;
  // se esconde cuando la factura ya está en pantalla para no duplicar el
  // botón "Vender". Solo presentación. Ver docs/MOVIL_PANEL_ADMIN.md (Fase 3).
  // Foco inicial en el buscador solo con mouse (PC): ahí sirve para escanear
  // el código de barras apenas abre la página, igual que antes con autoFocus.
  // En pantallas táctiles no, para que el teclado no aparezca solo tapando
  // media pantalla. Fase 8 — auditoría Web Interface Guidelines.
  // Callback ref estable (no un efecto de montaje): se ejecuta cada vez que el
  // campo se monta — igual que autoFocus, que el campo puede volver a montarse
  // al cargar los datos — y nunca en re-renders, así no roba el foco.
  const searchInputRef = useCallback((el: HTMLInputElement | null) => {
    if (el && window.matchMedia('(pointer: fine)').matches) el.focus()
  }, [])

  const facturaRef = useRef<HTMLDivElement>(null)
  const [facturaVisible, setFacturaVisible] = useState(false)
  useEffect(() => {
    const el = facturaRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(([entry]) => setFacturaVisible(entry.isIntersecting), { threshold: 0.15 })
    io.observe(el)
    return () => io.disconnect()
  }, [])

  // Modal de pago (se abre al presionar "Vender", igual que "Pagar factura"
  // en Alegra): primero se eligen tiles de método, o "Combinado" para el
  // editor de pagos divididos que ya existía.
  const [showPaymentModal, setShowPaymentModal] = useState(false)
  const [paymentStep, setPaymentStep] = useState<'methods' | 'single' | 'combined'>('methods')

  const { session, userProfile } = useAuth()
  const { toast } = useToast()
  // Igual que en el software local: solo Admin ve costo/ganancia/comisión.
  const canViewProfit = userProfile?.role === 'admin' || userProfile?.role === 'admin_readonly'

  const authHeaders = useCallback(
    () => ({ Authorization: `Bearer ${session?.access_token}` }),
    [session?.access_token]
  )

  const fetchAccounts = useCallback(async () => {
    if (!session?.access_token) return
    try {
      const res = await fetch('/api/accounts', { headers: authHeaders() })
      if (!res.ok) return
      const { data } = await res.json()
      setAccounts(data || [])
    } catch (error) {
      console.error('Error fetching accounts:', error)
    }
  }, [session?.access_token, authHeaders])

  const fetchTodaySales = useCallback(async () => {
    if (!session?.access_token) return
    setLoadingSales(true)
    try {
      // Inicio del día en hora de Bogotá explícita — `setHours(0,0,0,0)`
      // usa la medianoche de la zona horaria del dispositivo, que solo es
      // correcta si el equipo está configurado en hora de Colombia.
      const { from } = bogotaDayRange(bogotaDateStr(new Date()))
      const res = await fetch(`/api/pos/sales?from=${from}`, {
        headers: authHeaders(),
      })
      if (!res.ok) return
      const { data } = await res.json()
      setTodaySales(data || [])
    } catch (error) {
      console.error('Error fetching today sales:', error)
    } finally {
      setLoadingSales(false)
    }
  }, [session?.access_token, authHeaders])

  useEffect(() => {
    fetchAccounts()
    fetchTodaySales()
  }, [fetchAccounts, fetchTodaySales])

  useEffect(() => {
    fetch('/api/categories')
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => setCategories(json?.categories || []))
      .catch(() => {})
  }, [])

  useEffect(() => {
    if (!canViewProfit || !session?.access_token) return
    // Con la sesión: sin ella /api/settings oculta pos_commission_rates
    // (la comisión guardada la calcula el servidor; esto es solo la vista previa).
    fetch('/api/settings', { headers: authHeaders() })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (json?.data?.pos_commission_rates) setCommissionRates(json.data.pos_commission_rates)
      })
      .catch(() => {})
  }, [canViewProfit, session?.access_token, authHeaders])

  // Sin texto de búsqueda se muestra igual una grilla navegable (modo
  // catálogo, como el POS de Alegra) — /api/pos/search ya soporta esto.
  useEffect(() => {
    if (searchTimer.current) clearTimeout(searchTimer.current)
    searchTimer.current = setTimeout(async () => {
      if (!session?.access_token) return
      setSearching(true)
      try {
        const params = new URLSearchParams()
        if (query.trim()) params.set('q', query.trim())
        if (categoryId) params.set('category_id', categoryId)
        const res = await fetch(`/api/pos/search?${params.toString()}`, {
          headers: authHeaders(),
        })
        if (!res.ok) return
        const { data } = await res.json()
        setResults(data || [])
      } catch (error) {
        console.error('Error searching products:', error)
      } finally {
        setSearching(false)
      }
    }, 250)
  }, [query, categoryId, session?.access_token, authHeaders])

  useEffect(() => {
    if (manualMatchTimer.current) clearTimeout(manualMatchTimer.current)
    const turno = ++manualMatchSeq.current
    const nombre = manualTitle.trim()
    if (!showManualForm || nombre.length < 4) {
      setManualCoincide(null)
      return
    }
    manualMatchTimer.current = setTimeout(async () => {
      if (!session?.access_token) return
      try {
        const res = await fetch(`/api/pos/search?q=${encodeURIComponent(nombre)}`, { headers: authHeaders() })
        if (!res.ok || turno !== manualMatchSeq.current) return
        const { data } = await res.json()
        if (turno !== manualMatchSeq.current) return
        setManualCoincide(buscarCoincidenciaCatalogo(nombre, (data || []) as ProductResult[]))
      } catch {
        if (turno === manualMatchSeq.current) setManualCoincide(null)
      }
    }, 400)
    return () => {
      if (manualMatchTimer.current) clearTimeout(manualMatchTimer.current)
    }
  }, [manualTitle, showManualForm, session?.access_token, authHeaders])

  useEffect(() => {
    if (customerSearchTimer.current) clearTimeout(customerSearchTimer.current)
    if (customerQuery.trim().length < 2) {
      setCustomerResults([])
      return
    }
    customerSearchTimer.current = setTimeout(async () => {
      if (!session?.access_token) return
      setCustomerSearching(true)
      try {
        const res = await fetch(`/api/customers/search?q=${encodeURIComponent(customerQuery.trim())}`, {
          headers: authHeaders(),
        })
        if (!res.ok) return
        const { data } = await res.json()
        setCustomerResults(data || [])
      } catch (error) {
        console.error('Error searching customers:', error)
      } finally {
        setCustomerSearching(false)
      }
    }, 250)
  }, [customerQuery, session?.access_token, authHeaders])

  const selectCustomer = (customer: { id: string; name: string | null; email: string; phone: string | null; loyalty_points_balance: number }) => {
    updateActiveSession((s) => ({
      ...s,
      customerUserId: customer.id,
      customerUserLabel: `${customer.name || customer.email} — ${customer.loyalty_points_balance} pts`,
      customerName: customer.name || s.customerName,
      customerPhone: customer.phone || s.customerPhone,
    }))
    setCustomerQuery('')
    setCustomerResults([])
  }

  const clearSelectedCustomer = () => {
    updateActiveSession((s) => ({ ...s, customerUserId: null, customerUserLabel: null }))
  }

  const formatPrice = (cents: number) =>
    new Intl.NumberFormat('es-CO', {
      style: 'currency',
      currency: 'COP',
      minimumFractionDigits: 0,
    }).format(cents / 100)

  const addToCart = (product: ProductResult, variant: ProductVariant | null) => {
    const baseKey = variant ? `${product.id}:${variant.id}` : product.id
    const variantId = variant?.id || null
    const available = variant ? variant.stock_qty : product.stock_qty
    // Mismo producto/talla, sin importar si es montado (para no volver a
    // preguntar "sin stock" por cada unidad extra).
    const alreadyInCart = cart.some((l) => l.product_id === product.id && l.variant_id === variantId)

    // Se pregunta ACÁ, al agregarlo al carrito — no al confirmar la venta al
    // final — para que la confirmación de "sin stock" nunca choque con la
    // apertura de la pestaña de la factura al cerrar la venta (ver
    // docs/UNIFICACION_YJBMOTOCOM.md sección 81.9). Si ya estaba en el
    // carrito no se vuelve a preguntar por cada unidad extra.
    if (!alreadyInCart && available <= 0) {
      const talla = variant?.talla ? ` (talla ${variant.talla})` : ''
      if (!confirm(`"${product.title}"${talla} no tiene stock disponible.\n\n¿Agregarlo a la venta de todas formas?`)) {
        return
      }
    }

    updateActiveSession((s) => {
      // La unidad se suma solo a una línea del mismo producto/talla Y con la
      // misma marca de montado que el botón "Montado" (la casilla de cada
      // línea se puede cambiar a mano, así que no basta con la clave).
      const existing = s.cart.find(
        (l) => l.product_id === product.id && l.variant_id === variantId && !!l.is_mounted === mountMode
      )
      let key = baseKey + (mountMode ? ':montado' : '')
      if (!existing && s.cart.some((l) => l.key === key)) key = `${key}:${crypto.randomUUID()}`
      const cart = existing
        ? s.cart.map((l) => (l.key === existing.key ? { ...l, qty: l.qty + 1 } : l))
        : [
            ...s.cart,
            {
              key,
              product_id: product.id,
              variant_id: variant?.id || null,
              title: product.title,
              talla: variant?.talla || null,
              qty: 1,
              price_cents: product.price_cents,
              cost_cents: variant ? variant.cost_cents : product.cost_cents,
              discount_cents: 0,
              // Si ya está en 0, no hay un tope real de inventario que
              // respetar — se deja un margen amplio para poder forzar la
              // cantidad que el vendedor necesite; el backend sigue
              // validando el stock real al registrar la venta
              // (create_pos_sale con p_force, ver handleSubmitSale).
              max_stock: available || 999,
              stock_override: available <= 0,
              is_mounted: mountMode,
            },
          ]
      return { ...s, cart }
    })
  }

  const handleCardClick = (product: ProductResult) => {
    if (product.variants.length === 0) {
      addToCart(product, null)
    } else {
      setPickingVariantsFor(product)
    }
  }

  const handlePickVariant = (product: ProductResult, variant: ProductVariant) => {
    addToCart(product, variant)
    setPickingVariantsFor(null)
  }

  const handleBarcodeEnter = async (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter' || !query.trim() || !session?.access_token) return
    try {
      const res = await fetch(`/api/pos/search?barcode=${encodeURIComponent(query.trim())}`, {
        headers: authHeaders(),
      })
      if (!res.ok) return
      const { data } = await res.json()
      if (data && data[0]) {
        const product = data[0] as ProductResult
        const variant = product.variants.find((v) => v.id === product.matched_variant_id)
        addToCart(product, variant || null)
        setQuery('')
      }
    } catch (error) {
      console.error('Error scanning barcode:', error)
    }
  }

  const addManualItem = () => {
    const price = Math.round((parseFloat(manualPrice) || 0) * 100)
    if (!manualTitle.trim() || price <= 0) {
      toast({ title: 'Error', description: 'Ingresa un nombre y un precio mayor a cero', variant: 'destructive' })
      return
    }
    // El costo de un ítem fuera de catálogo no revela ningún margen del
    // catálogo real (el vendedor es quien acaba de fijar ese costo, ej. un
    // producto que consiguió en otro local para revender) — a diferencia
    // del costo de un producto SÍ catalogado, este campo no se oculta por
    // rol. Antes se forzaba a 0 para cualquiera que no fuera admin,
    // perdiendo el costo real que la vendedora sí necesitaba registrar.
    const preguntaCosto = MOUNTED_WITHOUT_COST_ENABLED && mountMode
    if (preguntaCosto && manualSinCosto === null) {
      toast({ title: 'Falta escoger', description: 'Es un montado: escoge «Costo y venta» o «Solo ganancia».', variant: 'destructive' })
      return
    }
    const sinCosto = preguntaCosto && manualSinCosto === true
    const cost = sinCosto ? 0 : Math.round((parseFloat(manualCost) || 0) * 100)
    // Todo tiene un costo (decisión del dueño, 2026-11-05): sin costo, la
    // venta mostraría una utilidad del 100 % que no existe. Si se revende algo
    // de otra tienda, el costo es lo que se le pagó a esa tienda. Excepción
    // (solo YBMOTOCOM): montado "Sin costo", donde el precio es solo la
    // ganancia que queda en la tienda (lib/montado-sin-costo.ts).
    if (!sinCosto && cost <= 0) {
      toast({ title: 'Falta el costo', description: 'Escribe cuánto nos costó este producto (si lo trajiste de otra tienda, lo que le pagaste).', variant: 'destructive' })
      return
    }
    updateActiveSession((s) => ({
      ...s,
      cart: [
        ...s.cart,
        {
          key: crypto.randomUUID(),
          product_id: null,
          variant_id: null,
          title: manualTitle.trim(),
          talla: null,
          qty: 1,
          price_cents: price,
          cost_cents: cost,
          discount_cents: 0,
          max_stock: 999999,
          stock_override: false,
          is_mounted: mountMode,
          without_cost: preguntaCosto ? sinCosto : undefined,
        },
      ],
    }))
    setManualTitle('')
    setManualPrice('')
    setManualCost('')
    setManualSinCosto(null)
    setShowManualForm(false)
  }

  const updateCartLine = (key: string, patch: Partial<CartLine>) => {
    updateActiveSession((s) => ({ ...s, cart: s.cart.map((l) => (l.key === key ? { ...l, ...patch } : l)) }))
  }

  const removeCartLine = (key: string) => {
    updateActiveSession((s) => ({ ...s, cart: s.cart.filter((l) => l.key !== key) }))
  }

  const cart = activeSession.cart
  const payments = activeSession.payments

  const subtotal = cart.reduce((sum, l) => sum + l.qty * l.price_cents, 0)
  const totalDiscount = cart.reduce((sum, l) => sum + l.discount_cents, 0)
  const total = subtotal - totalDiscount
  const mountedTotal = cart.reduce((sum, l) => sum + (l.is_mounted ? l.qty * l.price_cents - l.discount_cents : 0), 0)
  const mountModeButton = (
    <Button
      type="button"
      variant="outline"
      size="sm"
      aria-pressed={mountMode}
      onClick={() => updateActiveSession((s) => ({ ...s, mountMode: !s.mountMode }))}
      className={`rounded-lg touch:h-11 ${mountMode ? 'border-violet-500 bg-violet-500/10 text-violet-700 hover:bg-violet-500/20 dark:text-violet-300' : ''}`}
      title="Montado: venta a otro local o mayorista a precio menor, o producto que otra tienda nos monta. No da comisión."
    >
      <Tag className="mr-1 h-3 w-3" /> Montado: {mountMode ? 'Sí' : 'No'}
    </Button>
  )
  // Barra fija del carrito en celular (ver facturaRef).
  const cartItemCount = cart.reduce((n, l) => n + l.qty, 0)
  const cartBarVisible = cart.length > 0 && !facturaVisible && !showPaymentModal

  // Con la barra visible, lo que el navegador desplaza a la vista (campo
  // enfocado, tarjeta con Tab/teclado) debe quedar por encima de ella y no
  // escondido detrás. Solo en < lg, donde existe la barra.
  useEffect(() => {
    if (!cartBarVisible || window.matchMedia('(min-width: 1024px)').matches) return
    const root = document.documentElement
    const prev = root.style.scrollPaddingBottom
    root.style.scrollPaddingBottom = '5.5rem'
    return () => {
      root.style.scrollPaddingBottom = prev
    }
  }, [cartBarVisible])
  const paymentsTotal = payments.reduce((sum, p) => sum + (parseFloat(p.amount) || 0) * 100, 0)

  // Costo/ganancia/comisión estimados del carrito actual — solo Admin (ver
  // canViewProfit). La comisión se traslada al cliente como sobreprecio y
  // no afecta la ganancia registrada, igual que en el software local.
  const totalCost = cart.reduce((sum, l) => sum + l.qty * effectiveCostCents(l), 0)
  const estimatedProfit = total - totalCost
  const estimatedCommission = payments.reduce((sum, p) => {
    const amount = (parseFloat(p.amount) || 0) * 100
    return sum + amount * ((commissionRates[p.method] || 0) / 100)
  }, 0)

  // Cada método de pago se abona siempre a la cuenta del mismo nombre (ver
  // /admin/cuentas) — antes había un selector "Cuenta (opcional)" aparte que
  // permitía elegir cualquier cuenta sin importar el método, algo que
  // generaba confusión y en la práctica esta tienda nunca usa (una cuenta
  // por método, sin excepciones). Si no existe una cuenta con ese método
  // (ej. la desactivaron), la venta se registra igual pero sin abonar a
  // ninguna cuenta — mismo comportamiento que antes al dejar el campo vacío.
  // Excepción: Tarjeta (datafono) no tiene cuenta propia — se liquida junto
  // con NU, mismo mapeo que ya usaba el software local
  // (database/cuentas_repo.py: "Datafono" cae en "Transferencia NU").
  const resolveAccountId = useCallback(
    (method: Method) => {
      const lookupMethod = method === 'card' ? 'nu' : method
      return accounts.find((a) => a.payment_method === lookupMethod)?.id || ''
    },
    [accounts]
  )

  const addPaymentSplit = () => {
    updateActiveSession((s) => ({ ...s, payments: [...s.payments, { ...emptyPayment(), account_id: resolveAccountId('cash') }] }))
  }

  const updatePaymentSplit = (key: string, patch: Partial<PaymentSplit>) => {
    updateActiveSession((s) => ({ ...s, payments: s.payments.map((p) => (p.key === key ? { ...p, ...patch } : p)) }))
  }

  const removePaymentSplit = (key: string) => {
    updateActiveSession((s) => ({
      ...s,
      payments: s.payments.length > 1 ? s.payments.filter((p) => p.key !== key) : s.payments,
    }))
  }

  const setCustomerName = (v: string) => updateActiveSession((s) => ({ ...s, customerName: v }))
  const setCustomerPhone = (v: string) => updateActiveSession((s) => ({ ...s, customerPhone: v }))
  const setCustomerIdNumber = (v: string) => updateActiveSession((s) => ({ ...s, customerIdNumber: v }))
  const setNotes = (v: string) => updateActiveSession((s) => ({ ...s, notes: v }))
  const setSaleDate = (v: string) => updateActiveSession((s) => ({ ...s, saleDate: v }))

  // Vacía la pestaña activa (carrito, cliente, pagos, ítem manual) — pide
  // confirmación para no perder por accidente una venta a medio armar.
  const limpiarVenta = () => {
    if (!confirm('¿Limpiar esta venta? Se borrará el carrito, el cliente y el método de pago de esta pestaña.')) return
    updateActiveSession((s) => ({
      ...s,
      mountMode: false,
      cart: [],
      payments: [emptyPayment()],
      customerName: '',
      customerPhone: '',
      customerIdNumber: '',
      customerUserId: null,
      customerUserLabel: null,
      notes: '',
      saleDate: bogotaDateStr(new Date()),
    }))
    setManualTitle('')
    setManualPrice('')
    setManualCost('')
    setShowManualForm(false)
    setShowCustomerFields(false)
  }

  // Abre el modal de pago — "Vender" en Alegra abre "Pagar factura". Si solo
  // hay un producto o el carrito está vacío se avisa antes de abrir nada.
  // Montados (solo YBMOTOCOM): cada uno debe decir "Con costo" o "Sin costo",
  // y uno fuera de catálogo "Con costo" necesita su costo. null = todo bien.
  const mountedCostProblem = (lines: CartLine[]): string | null => {
    const i = pendingMountedCostChoice(lines)
    if (i >= 0) return `«${lines[i].title}» es montado: escoge «Costo y venta» o «Solo ganancia».`
    const sinCostoManual = lines.find((l) => manualLineMissingCost(l))
    if (sinCostoManual) {
      return `«${sinCostoManual.title}» no tiene costo: márcalo «Solo ganancia» si es montado, o quítalo y agrégalo otra vez con su costo.`
    }
    return null
  }

  const openPaymentModal = () => {
    if (cart.length === 0) {
      toast({ title: 'Error', description: 'Agrega al menos un producto al carrito', variant: 'destructive' })
      return
    }
    const problem = mountedCostProblem(cart)
    if (problem) {
      toast({ title: 'Falta escoger', description: problem, variant: 'destructive' })
      return
    }
    setPaymentStep('methods')
    setShowPaymentModal(true)
  }

  const selectQuickMethod = (method: Method) => {
    updateActiveSession((s) => ({
      ...s,
      payments: [{ ...emptyPayment(method), account_id: resolveAccountId(method), amount: (total / 100).toString() }],
    }))
    setPaymentStep('single')
  }

  const selectCombined = () => {
    updateActiveSession((s) => ({
      ...s,
      payments: s.payments.length > 1
        ? s.payments
        : [
            { ...emptyPayment(), account_id: resolveAccountId('cash') },
            { ...emptyPayment(), account_id: resolveAccountId('cash') },
          ],
    }))
    setPaymentStep('combined')
  }

  const handleSubmitSale = async (forceParam = false) => {
    const activeId = activeSessionId
    const current = sessions.find((s) => s.id === activeId)
    if (!current) return
    // Si algún ítem del carrito ya se agregó a sabiendas de que no tenía
    // stock (el vendedor lo confirmó ahí mismo, ver addToCart), se manda
    // force=true desde el primer intento — así el diálogo de "Stock
    // insuficiente" nunca aparece acá, evitando que choque con la apertura
    // de la factura al cerrar la venta.
    const force = forceParam || current.cart.some((l) => l.stock_override)
    if (current.cart.length === 0) {
      toast({ title: 'Error', description: 'Agrega al menos un producto al carrito', variant: 'destructive' })
      return
    }
    const costProblem = mountedCostProblem(current.cart)
    if (costProblem) {
      toast({ title: 'Falta escoger', description: costProblem, variant: 'destructive' })
      return
    }
    const validPayments = current.payments.filter((p) => parseFloat(p.amount) > 0)
    if (validPayments.length === 0) {
      toast({ title: 'Error', description: 'Ingresa al menos un método de pago', variant: 'destructive' })
      return
    }
    // Toda venta entra a una cuenta (el servidor también lo exige, 00068).
    // Pasa si el método no tiene cuenta de su tipo (ej. "Otro") o si la
    // desactivaron en Cuentas.
    const sinCuenta = validPayments.find((p) => !p.account_id)
    if (sinCuenta) {
      toast({
        title: 'Error',
        description: `El método "${methodLabels[sinCuenta.method]}" no tiene una cuenta activa: usa otro método o créala en Cuentas`,
        variant: 'destructive',
      })
      return
    }
    const currentTotal =
      current.cart.reduce((sum, l) => sum + l.qty * l.price_cents, 0) -
      current.cart.reduce((sum, l) => sum + l.discount_cents, 0)
    const currentPaymentsTotal = validPayments.reduce((sum, p) => sum + (parseFloat(p.amount) || 0) * 100, 0)
    // Los pagos deben sumar EXACTO al total (igual que el software local: no
    // se calcula vuelto dentro del sistema, el vendedor lo entrega por fuera).
    if (Math.round(currentPaymentsTotal) !== currentTotal) {
      const diff = Math.round(currentPaymentsTotal) - currentTotal
      toast({
        title: 'Error',
        description: diff < 0
          ? `Faltan ${formatPrice(-diff)} para cubrir el total`
          : `Sobran ${formatPrice(diff)} — ajusta el monto pagado (el vuelto se entrega por fuera del sistema)`,
        variant: 'destructive',
      })
      return
    }

    try {
      setSaving(true)
      const res = await fetch('/api/pos/sales', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          customer_name: current.customerName || null,
          customer_phone: current.customerPhone || null,
          customer_id_number: current.customerIdNumber || null,
          customer_user_id: current.customerUserId || null,
          notes: current.notes || null,
          items: current.cart.map((l) => ({
            product_id: l.product_id,
            variant_id: l.variant_id,
            manual_title: l.product_id ? undefined : l.title,
            manual_cost_cents: l.product_id ? undefined : l.cost_cents,
            qty: l.qty,
            price_cents: l.price_cents,
            discount_cents: l.discount_cents,
            is_mounted: !!l.is_mounted,
            without_cost: MOUNTED_WITHOUT_COST_ENABLED && !!l.is_mounted && l.without_cost === true,
          })),
          payments: validPayments.map((p) => ({
            method: p.method,
            method_detail: p.method_detail || null,
            account_id: p.account_id || null,
            amount_cents: Math.round(parseFloat(p.amount) * 100),
          })),
          // La hora siempre se captura real al momento del clic en "Vender"
          // (no la de apertura del formulario) — solo la fecha es editable,
          // igual que Préstamos (ver docs/UNIFICACION_YJBMOTOCOM.md sección 28).
          created_at: bogotaToISO(current.saleDate, bogotaTimeStr(new Date())),
          force,
        }),
      })

      if (!res.ok) {
        const error = await res.json()
        // Igual que el software local: avisa "Stock insuficiente" con opción
        // de continuar de todas formas (el stock nunca queda negativo).
        if (!force && typeof error.error === 'string' && error.error.includes('Stock insuficiente')) {
          setSaving(false)
          // Primero se valida el stock y se pregunta — recién si el usuario
          // confirma se reintenta y se registra la venta. La pestaña de la
          // factura no se abre hasta que la venta quede realmente hecha (ver
          // más abajo), nunca antes de saber si hay o no stock.
          if (confirm(`${error.error}\n\n¿Continuar de todas formas?`)) {
            await handleSubmitSale(true)
          }
          return
        }
        throw new Error(error.error || 'Error al registrar la venta')
      }

      const { data } = await res.json()
      toast({ title: 'Venta registrada', description: `Orden ${data.order_number}` })
      setShowPaymentModal(false)

      // La pestaña con la factura se abre recién ACÁ, con la venta ya
      // registrada — nunca antes (ni en blanco, ni antes de confirmar
      // "Stock insuficiente"). Si el navegador la bloquea por haber pasado
      // el gesto de clic original (ej. tras el diálogo de confirmación), el
      // link "Ver recibo de la última venta" de abajo sigue sirviendo como
      // respaldo para abrirla manualmente.
      const receiptWindow = window.open(`/api/orders/${data.id}/invoice`, '_blank')
      if (!receiptWindow) {
        toast({
          title: 'Factura lista',
          description: 'El navegador bloqueó la pestaña — usa "Ver recibo de la última venta" para abrirla.',
        })
      }

      // Si era una pestaña extra (no la primera), se cierra sola para no
      // acumular pestañas vacías; la primera pestaña se deja lista para la
      // siguiente venta, mostrando el link al recibo.
      const isFirst = sessions[0]?.id === activeId
      if (!isFirst && sessions.length > 1) {
        const remaining = sessions.filter((s) => s.id !== activeId)
        setSessions(remaining)
        setActiveSessionId(remaining[0].id)
      } else {
        // OJO: se mantiene el mismo `id` de la pestaña (`s.id`) en vez del
        // que genera `newSession()` — de lo contrario `activeSessionId`
        // queda apuntando a un id que ya no existe en `sessions`, y
        // `updateActiveSession` (usado por `addToCart` y todo lo demás)
        // deja de encontrar coincidencia y no hace nada en silencio hasta
        // recargar la página. Bug real reportado por el usuario: tras una
        // venta exitosa, la siguiente venta en la misma pestaña quedaba
        // "pegada" — se podía buscar productos pero no agregarlos.
        setSessions((prev) =>
          prev.map((s) => (s.id === activeId ? { ...newSession(s.label), id: s.id, lastSaleId: data.id } : s))
        )
      }
      await Promise.all([fetchAccounts(), fetchTodaySales()])
    } catch (error: any) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' })
    } finally {
      setSaving(false)
    }
  }

  // Admin confirma y cancela; un vendedor necesita la autorización de un admin
  // (el servidor la exige igual, esto es solo el flujo en pantalla).
  const handleCancelSale = async (id: string) => {
    if (userProfile?.role !== 'admin') {
      setCancellingSaleId(id)
      return
    }
    if (!confirm('¿Cancelar esta venta? Se restaura el stock y el saldo de las cuentas.')) return
    try {
      await cancelSale(id)
    } catch (error: any) {
      toast({ title: 'Error', description: error.message, variant: 'destructive' })
    }
  }

  const cancelSale = async (id: string, credentials?: { adminEmail: string; adminPassword: string }) => {
    const res = await fetch(`/api/pos/sales/${id}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: credentials ? JSON.stringify(credentials) : undefined,
    })
    if (!res.ok) {
      const error = await res.json()
      throw new Error(error.error || 'Error al cancelar la venta')
    }
    setCancellingSaleId(null)
    toast({ title: 'Venta cancelada' })
    await fetchTodaySales()
  }

  return (
    <div className={`space-y-6 sm:space-y-8 ${cart.length > 0 ? 'pb-20 lg:pb-0' : ''}`}>
      {cancellingSaleId && (
        <AdminAuthorizationDialog
          title="Autorización de admin"
          description="Cancelar una venta requiere que un admin la autorice. Se restaura el stock y el saldo de las cuentas."
          confirmLabel="Cancelar venta"
          onAuthorize={(credentials) => cancelSale(cancellingSaleId, credentials)}
          onClose={() => setCancellingSaleId(null)}
        />
      )}

      <div>
        <h1 className="text-2xl font-bold sm:text-3xl">Registrar Venta</h1>
        <p className="text-sm text-muted-foreground sm:text-base">Venta de mostrador — carrito, tallas y pagos combinados</p>
      </div>

      {/* Pestañas de venta en paralelo (estilo Alegra) */}
      <div className="flex flex-wrap items-center gap-1 border-b">
        {sessions.map((s) => (
          // Contenedor con el aspecto de la pestaña; adentro, la pestaña y la ✕
          // son dos botones hermanos (antes la ✕ era un ícono con onClick
          // dentro del botón: HTML inválido y fuera del alcance del teclado).
          // Mismos rellenos y espacios que antes. Fase 8.
          <div
            key={s.id}
            className={`group flex items-center rounded-t-lg border-b-2 text-sm font-medium transition-colors touch:min-h-11 ${
              s.id === activeSessionId
                ? 'border-primary bg-card text-primary'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            <button
              type="button"
              onClick={() => setActiveSessionId(s.id)}
              aria-current={s.id === activeSessionId ? 'page' : undefined}
              className={`flex items-center gap-2 self-stretch rounded-t-lg py-2 pl-3 ${sessions.length > 1 ? 'pr-0' : 'pr-3'}`}
            >
              <ShoppingCart className="h-3.5 w-3.5" />
              {s.label}
              {s.cart.length > 0 && s.id !== activeSessionId && (
                <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
              )}
            </button>
            {sessions.length > 1 && (
              <button
                type="button"
                aria-label={`Cerrar ${s.label}`}
                onClick={() => closeSessionTab(s.id)}
                // Se ve igual que antes (ícono de 12px, visible al pasar el
                // mouse o al enfocarlo con teclado; siempre en táctil). En
                // táctil ocupa 44×44 (regla global de globals.css, Fase 1).
                className="ml-2 mr-3 text-muted-foreground opacity-0 hover:text-red-500 focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100 touch:m-0 touch:inline-flex touch:items-center touch:justify-center"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        ))}
        <button
          onClick={addSessionTab}
          title="Nueva venta en paralelo"
          className="flex items-center gap-1 rounded-t-lg px-3 py-2 text-sm text-muted-foreground hover:text-foreground touch:min-h-11 touch:min-w-11 touch:justify-center"
        >
          <Plus className="h-4 w-4" />
        </button>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        {/* Búsqueda + grilla de productos */}
        <div className="space-y-4 lg:col-span-3">
          {/* Celular: buscador a todo el ancho y categorías debajo (antes el
              select tomaba el ancho de la categoría más larga y empujaba la
              página más allá de la pantalla). sm+: en la misma fila, como antes. */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-0 basis-full sm:flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                enterKeyHint="search"
                placeholder="Buscar por nombre/SKU o escanear código de barras…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleBarcodeEnter}
                className="rounded-xl pl-10 touch:h-11"
                ref={searchInputRef}
              />
              {searching && (
                <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground" />
              )}
            </div>
            <select
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              aria-label="Filtrar por categoría"
              className="w-full min-w-0 rounded-xl border bg-background px-3 py-2 text-sm sm:w-auto touch:h-11"
            >
              <option value="">Categorías</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          {/* Ítem manual fuera de catálogo — igual que el software local,
              que permite vender un producto que no está en inventario. */}
          <div>
            {showManualForm ? (
              <div className="space-y-2 rounded-xl border bg-card p-3">
                <p className="text-xs font-medium text-muted-foreground">Producto fuera de catálogo</p>
                <div className="flex flex-wrap gap-2">
                  {MANUAL_ITEM_PRESETS.map((preset) => (
                    <Button
                      key={preset.label}
                      type="button"
                      variant="secondary"
                      size="sm"
                      className="rounded-lg touch:h-11"
                      onClick={() => {
                        setManualTitle(preset.title)
                        setManualPrice(preset.price)
                        setManualCost(preset.cost)
                      }}
                    >
                      {preset.label}
                    </Button>
                  ))}
                </div>
                <div className="grid gap-2 sm:grid-cols-3">
                  <Input
                    placeholder="Nombre del producto"
                    value={manualTitle}
                    onChange={(e) => setManualTitle(e.target.value)}
                    className="rounded-lg"
                  />
                  <MoneyInput placeholder="Precio de venta" value={manualPrice} onChange={setManualPrice} className="rounded-lg" />
                  {MOUNTED_WITHOUT_COST_ENABLED && mountMode && manualSinCosto === true ? (
                    <p className="flex items-center rounded-lg border border-dashed px-3 text-xs text-muted-foreground">Solo ganancia (costo $0)</p>
                  ) : (
                    <MoneyInput placeholder="Costo (obligatorio)" aria-label="Costo (obligatorio)" value={manualCost} onChange={setManualCost} className="rounded-lg" />
                  )}
                </div>
                {MOUNTED_WITHOUT_COST_ENABLED && mountMode && (
                  <div className="space-y-1">
                    <div role="group" aria-label="¿El montado se anota con costo y venta o solo la ganancia?" className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="text-muted-foreground">Es montado: ¿se anota costo y venta, o solo la ganancia?</span>
                      {[false, true].map((sin) => (
                        <Button
                          key={String(sin)}
                          type="button"
                          size="sm"
                          variant="outline"
                          aria-pressed={manualSinCosto === sin}
                          onClick={() => setManualSinCosto(sin)}
                          className={`h-7 rounded-lg touch:h-11 ${manualSinCosto === sin ? 'border-violet-500 bg-violet-500/10 text-violet-700 dark:text-violet-300' : ''}`}
                        >
                          {sin ? 'Solo ganancia' : 'Costo y venta'}
                        </Button>
                      ))}
                    </div>
                    {manualSinCosto === true && (
                      <p className="text-xs text-violet-700 dark:text-violet-300">{SIN_COSTO_AYUDA}</p>
                    )}
                  </div>
                )}
                {manualCoincide && (
                  <div role="status" className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-700 dark:text-amber-300">
                    <p>
                      <strong>{manualCoincide.title}</strong> está en el catálogo (stock {manualCoincide.stock_qty}). Si es de
                      este local, agrégalo desde el catálogo para que descuente el inventario. Si lo trajiste de otro local
                      para revender, puedes seguir como producto fuera de catálogo.
                    </p>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="rounded-lg touch:h-11"
                      onClick={() => {
                        const producto = manualCoincide
                        setShowManualForm(false)
                        setManualTitle('')
                        setManualPrice('')
                        setManualCost('')
                        setManualCoincide(null)
                        handleCardClick(producto)
                      }}
                    >
                      Usar el del catálogo
                    </Button>
                  </div>
                )}
                <div className="flex gap-2">
                  <Button size="sm" className="rounded-lg touch:h-11 max-sm:flex-1" onClick={addManualItem}>
                    <Plus className="mr-1 h-3 w-3" /> Agregar al carrito
                  </Button>
                  <Button size="sm" variant="ghost" className="rounded-lg touch:h-11" onClick={() => setShowManualForm(false)}>
                    Cancelar
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" size="sm" className="rounded-lg touch:h-11" onClick={() => setShowManualForm(true)}>
                  <Plus className="mr-1 h-3 w-3" /> Producto fuera de catálogo
                </Button>
                {mountModeButton}
              </div>
            )}
            {showManualForm && (
              <div className="mt-2">
                {mountModeButton}
              </div>
            )}
            {mountMode && (
              <p className="mt-2 text-xs text-violet-700 dark:text-violet-300">
                Lo que agregues ahora entra como <strong>montado</strong> (venta a otro local o mayorista, o producto que
                otra tienda nos montó). No da comisión. Apágalo para seguir vendiendo normal.
                {MOUNTED_WITHOUT_COST_ENABLED && ' En cada montado escoge «Costo y venta» o «Solo ganancia».'}
              </p>
            )}
          </div>

          {/* Elegir talla — panel flotante sobre la grilla */}
          {pickingVariantsFor && (
            <div className="rounded-xl border-2 border-primary bg-card p-3">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-sm font-medium">Elige la talla de &quot;{pickingVariantsFor.title}&quot;</p>
                <Button variant="ghost" size="icon" className="h-6 w-6" aria-label="Cerrar selección de talla" onClick={() => setPickingVariantsFor(null)}>
                  <X className="h-3.5 w-3.5" />
                </Button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {pickingVariantsFor.variants.map((v) => (
                  <Button
                    key={v.id}
                    size="sm"
                    variant="outline"
                    className={`${v.stock_qty === 0 ? 'rounded-lg border-amber-500/40 text-amber-600' : 'rounded-lg'} touch:h-11 touch:min-w-[3.5rem]`}
                    // No se deshabilita aunque esté en 0: bloquear aquí le
                    // quitaba al vendedor la opción de forzar la venta (ej.
                    // "CASCO SHAFT 560 NEGRO MATE" sin unidades) — el
                    // backend igual exige confirmar "Stock insuficiente
                    // ¿continuar?" al registrar, igual que ya pasa con
                    // productos sin tallas.
                    title={
                      v.stock_qty === 0
                        ? `Sin stock — se puede forzar la venta al confirmar${v.barcode ? ` · ${v.barcode}` : ''}`
                        : v.barcode || undefined
                    }
                    onClick={() => handlePickVariant(pickingVariantsFor, v)}
                  >
                    {v.talla || 'Única'} ({v.stock_qty === 0 ? 'agotada' : v.stock_qty})
                  </Button>
                ))}
              </div>
            </div>
          )}

          {/* Grilla de productos (estilo Alegra) */}
          {/* < lg: sin scroll interno (un scroll dentro de otro atrapa el dedo
              en celular); la página baja normal y la barra fija lleva a la factura. */}
          <div className="rounded-xl border bg-card p-2 sm:p-3 lg:max-h-[42rem] lg:overflow-y-auto">
            {searching && results.length === 0 ? (
              <div className="flex items-center justify-center p-12">
                <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
              </div>
            ) : results.length === 0 ? (
              <div className="p-8 text-center text-sm text-muted-foreground">No se encontraron productos</div>
            ) : (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3 xl:grid-cols-4">
                {results.map((product) => {
                  const totalStock =
                    product.variants.length > 0
                      ? product.variants.reduce((s, v) => s + v.stock_qty, 0)
                      : product.stock_qty
                  const agotado = totalStock === 0
                  // Un producto con tallas no tiene un solo código de barras
                  // (cada talla tiene el suyo, ver el selector de talla más
                  // abajo) — en ese caso la insignia de arriba muestra el
                  // conteo de tallas en vez de un código, y no se mezcla con
                  // "Inv. N" (antes iban juntos en la misma línea y era
                  // fácil confundir cuál número era cuál). Para un producto
                  // sin tallas, la insignia sigue mostrando su código de
                  // barras o SKU — nunca el fragmento del id interno que se
                  // mostraba antes (ej. "F57BE55C"), que no significaba nada.
                  const insignia =
                    product.variants.length > 0
                      ? `${product.variants.length} talla${product.variants.length !== 1 ? 's' : ''}`
                      : product.barcode || product.sku
                  return (
                    <button
                      key={product.id}
                      onClick={() => handleCardClick(product)}
                      title={product.title}
                      className="flex flex-col rounded-xl border bg-background p-3 text-left transition-colors hover:border-primary hover:shadow-sm"
                    >
                      {insignia && (
                        <span className="mb-1 self-start rounded bg-cyan-500/10 px-1.5 py-0.5 text-[10px] font-medium uppercase text-cyan-600">
                          {insignia}
                        </span>
                      )}
                      <div className="flex h-10 items-center justify-center sm:h-16">
                        <Package className="h-7 w-7 text-muted-foreground/30 sm:h-9 sm:w-9" />
                      </div>
                      <p
                        className={`text-center text-xs font-medium ${
                          agotado ? 'text-amber-600' : 'text-cyan-600'
                        }`}
                      >
                        {agotado ? 'Agotado' : `Inv. ${totalStock}`}
                      </p>
                      <p className="mt-1 line-clamp-2 text-sm font-medium leading-tight">{product.title}</p>
                      <p className="mt-1 font-bold">{formatPrice(product.price_cents)}</p>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        </div>

        {/* Factura de venta */}
        <div ref={facturaRef} id="factura-venta" className="scroll-mt-20 space-y-4 lg:col-span-2">
          <div className="rounded-xl border bg-card p-3 sm:p-4">
            {/* Siempre puede pasar a dos filas: la columna de la factura es angosta
                en portátil (~1024-1340px con el menú expandido) y en celular. */}
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold">Factura de venta</h2>
              <div className="flex items-center gap-2">
                <Input
                  type="date"
                  value={activeSession.saleDate}
                  onChange={(e) => setSaleDate(e.target.value)}
                  title="Fecha de la venta — se puede cambiar para registrar ventas de días anteriores"
                  aria-label="Fecha de la venta"
                  className="h-8 w-auto rounded-lg text-xs touch:h-11"
                />
                <Button type="button" variant="outline" size="sm" className="h-8 rounded-lg text-xs font-normal touch:h-11" onClick={limpiarVenta}>
                  <RotateCcw className="mr-1 h-3.5 w-3.5" /> Limpiar
                </Button>
              </div>
            </div>

            <button
              onClick={() => setShowCustomerFields((v) => !v)}
              aria-expanded={showCustomerFields}
              className="mb-3 flex w-full items-center justify-between rounded-lg border px-3 py-2 text-sm touch:min-h-11"
            >
              <span>Cliente: {activeSession.customerName || 'Consumidor final'}</span>
              <ChevronDown className={`h-4 w-4 transition-transform ${showCustomerFields ? 'rotate-180' : ''}`} />
            </button>
            {showCustomerFields && (
              <div className="mb-3 space-y-2 rounded-lg border p-3">
                {/* Cliente registrado (opcional) — si se vincula, la venta
                    otorga puntos de fidelización a esa cuenta. */}
                {activeSession.customerUserId ? (
                  <div className="flex items-center justify-between rounded-lg border border-primary/40 bg-primary/5 px-3 py-2 text-sm">
                    <span className="flex items-center gap-1.5">
                      <Star className="h-3.5 w-3.5 text-primary" /> {activeSession.customerUserLabel}
                    </span>
                    <button type="button" onClick={clearSelectedCustomer} aria-label="Quitar cliente registrado" className="text-muted-foreground hover:text-foreground">
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ) : (
                  <div className="relative">
                    <Input
                      placeholder="Buscar cliente registrado (nombre, email o teléfono)..."
                      value={customerQuery}
                      onChange={(e) => setCustomerQuery(e.target.value)}
                      className="rounded-lg"
                    />
                    {customerQuery.trim().length >= 2 && (customerResults.length > 0 || customerSearching) && (
                      <div className="absolute z-10 mt-1 max-h-48 w-full space-y-1 overflow-y-auto rounded-lg border bg-card p-2 shadow-lg">
                        {customerSearching ? (
                          <p className="p-2 text-xs text-muted-foreground">Buscando…</p>
                        ) : (
                          customerResults.map((c) => (
                            <button
                              key={c.id}
                              type="button"
                              className="block w-full rounded-lg p-2 text-left text-sm hover:bg-muted touch:py-3"
                              onClick={() => selectCustomer(c)}
                            >
                              {c.name || c.email} <span className="text-xs text-muted-foreground">— {c.loyalty_points_balance} pts</span>
                            </button>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                )}
                <div className="grid gap-2 sm:grid-cols-3">
                  <Input placeholder="Nombre" value={activeSession.customerName} onChange={(e) => setCustomerName(e.target.value)} className="rounded-lg" />
                  <Input placeholder="Teléfono" value={activeSession.customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} className="rounded-lg" />
                  <Input placeholder="Cédula" value={activeSession.customerIdNumber} onChange={(e) => setCustomerIdNumber(e.target.value)} className="rounded-lg" />
                </div>
                <Input
                  placeholder="Notas (opcional)"
                  value={activeSession.notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="rounded-lg"
                />
              </div>
            )}

            {/* Carrito compacto */}
            <div className="rounded-lg border">
              {cart.length === 0 ? (
                <div className="p-8 text-center text-muted-foreground">
                  <ShoppingCart className="mx-auto mb-2 h-8 w-8" />
                  Busca un producto para agregarlo a la venta
                </div>
              ) : (
                <div className="divide-y lg:max-h-80 lg:overflow-y-auto">
                  {cart.map((line) => (
                    <div key={line.key} className="p-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium" title={line.title}>{line.title}</p>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1">
                            {line.talla && <Badge variant="outline">{line.talla}</Badge>}
                            {!line.product_id && (
                              <Badge variant="outline" className="border-amber-500/30 bg-amber-500/10 text-amber-600">
                                Fuera de catálogo
                              </Badge>
                            )}
                            <label
                              className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-xs touch:min-h-9 ${line.is_mounted ? 'border-violet-500/40 bg-violet-500/10 font-medium text-violet-700 dark:text-violet-300' : 'text-muted-foreground'}`}
                              title="Producto montado: venta a otro local o mayorista, o producto que otra tienda nos montó. No da comisión."
                            >
                              <input
                                type="checkbox"
                                checked={!!line.is_mounted}
                                onChange={(e) => updateCartLine(line.key, { is_mounted: e.target.checked, without_cost: undefined })}
                                className="h-3 w-3 accent-violet-600"
                              />
                              Montado
                            </label>
                          </div>
                          {MOUNTED_WITHOUT_COST_ENABLED && line.is_mounted && (
                            <div className="mt-1 space-y-1">
                              <div
                                role="group"
                                aria-label={`¿${line.title} se anota con costo y venta o solo la ganancia?`}
                                className={`inline-flex items-center gap-1 rounded-lg p-0.5 text-xs ${typeof line.without_cost === 'boolean' ? '' : 'ring-1 ring-amber-500'}`}
                              >
                                <span className="px-1 text-muted-foreground">¿Cómo se anota?</span>
                                {[false, true].map((sin) => (
                                  <button
                                    key={String(sin)}
                                    type="button"
                                    aria-pressed={line.without_cost === sin}
                                    onClick={() => updateCartLine(line.key, { without_cost: sin })}
                                    className={`rounded-md border px-2 py-0.5 touch:min-h-9 ${line.without_cost === sin ? 'border-violet-500 bg-violet-500/15 font-medium text-violet-700 dark:text-violet-300' : 'text-muted-foreground hover:bg-muted'}`}
                                  >
                                    {sin ? 'Solo ganancia' : 'Costo y venta'}
                                  </button>
                                ))}
                              </div>
                              {line.without_cost === true && (
                                <p className="text-xs text-violet-700 dark:text-violet-300">{SIN_COSTO_AYUDA}</p>
                              )}
                            </div>
                          )}
                        </div>
                        <Button variant="ghost" size="icon" className="h-6 w-6 shrink-0" aria-label={`Quitar ${line.title} de la venta`} onClick={() => removeCartLine(line.key)}>
                          <Trash2 className="h-3.5 w-3.5 text-red-500" />
                        </Button>
                      </div>
                      {/* Fila 1 = cantidad + total de la línea; fila 2 = precio
                          (con order); fila 3 = descuento. En todos los tamaños:
                          en una sola fila no cabía en la columna de la factura
                          de un portátil (se salía de la tarjeta). Fase 5. */}
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1 rounded-lg border">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            aria-label="Restar una unidad"
                            onClick={() => updateCartLine(line.key, { qty: Math.max(1, line.qty - 1) })}
                          >
                            <Minus className="h-3 w-3" />
                          </Button>
                          <input
                            type="number"
                            min="1"
                            max={line.max_stock}
                            value={line.qty}
                            onChange={(e) =>
                              updateCartLine(line.key, {
                                qty: Math.min(line.max_stock, Math.max(1, parseInt(e.target.value) || 1)),
                              })
                            }
                            aria-label="Cantidad"
                            inputMode="numeric"
                            className="w-10 rounded-md border-0 bg-transparent text-center text-sm font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          />
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            aria-label="Sumar una unidad"
                            onClick={() => updateCartLine(line.key, { qty: Math.min(line.max_stock, line.qty + 1) })}
                          >
                            <Plus className="h-3 w-3" />
                          </Button>
                        </div>
                        <label className="order-last flex basis-full items-center justify-end gap-2 text-xs text-muted-foreground">
                          <span>Precio</span>
                          <MoneyInput
                            value={String(line.price_cents / 100)}
                            onChange={(v) => updateCartLine(line.key, { price_cents: (parseInt(v) || 0) * 100 })}
                            className="h-7 w-24 rounded-lg text-right text-xs touch:h-10 max-sm:w-32"
                          />
                        </label>
                        <p className="font-medium">{formatPrice(line.qty * line.price_cents - line.discount_cents)}</p>
                      </div>
                      <label className="mt-1 flex items-center justify-end gap-2 text-xs text-muted-foreground">
                        <span>Descuento</span>
                        <MoneyInput
                          value={String(line.discount_cents / 100)}
                          onChange={(v) => updateCartLine(line.key, { discount_cents: (parseInt(v) || 0) * 100 })}
                          className="h-7 w-24 rounded-lg text-right text-xs touch:h-10 max-sm:w-32"
                        />
                      </label>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="mt-3 space-y-1 border-t pt-3 text-sm">
              <div className="flex justify-between"><span className="text-muted-foreground">Subtotal</span><span>{formatPrice(subtotal)}</span></div>
              {totalDiscount > 0 && (
                <div className="flex justify-between text-green-500"><span>Descuento</span><span>-{formatPrice(totalDiscount)}</span></div>
              )}
              <div className="flex justify-between border-t pt-2 text-lg font-bold"><span>Total</span><span>{formatPrice(total)}</span></div>
              {mountedTotal > 0 && (
                <div className="flex justify-between text-xs text-violet-700 dark:text-violet-300">
                  <span>Incluye montados (sin comisión)</span><span>{formatPrice(mountedTotal)}</span>
                </div>
              )}
              {canViewProfit && (
                <div className="space-y-1 border-t pt-2 text-xs text-muted-foreground">
                  <div className="flex justify-between"><span>Costo</span><span>{formatPrice(totalCost)}</span></div>
                  <div className="flex justify-between"><span>Ganancia estimada</span><span className={estimatedProfit >= 0 ? 'text-green-500' : 'text-red-500'}>{formatPrice(estimatedProfit)}</span></div>
                </div>
              )}
            </div>
          </div>

          <Button className="w-full rounded-xl" size="lg" onClick={openPaymentModal} disabled={saving}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Vender {formatPrice(total)}
          </Button>

          {sessions.length > 1 && (
            <p className="text-center text-xs text-muted-foreground">
              Tienes {sessions.length} ventas en paralelo — cambia de pestaña arriba para atender otro cliente sin perder esta.
            </p>
          )}

          {activeSession.lastSaleId && (
            <div className="flex items-center justify-center gap-3 rounded-xl border p-3">
              <a
                href={`/api/orders/${activeSession.lastSaleId}/invoice`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 text-sm font-medium text-cyan-500 hover:underline"
              >
                <Receipt className="h-4 w-4" /> Ver recibo de la última venta
              </a>
              <a
                href={`/api/orders/${activeSession.lastSaleId}/invoice?formato=clasico`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs text-muted-foreground hover:underline"
                title="Recibo clásico tamaño carta (en vez del térmico 80mm)"
              >
                (clásico)
              </a>
            </div>
          )}
        </div>
      </div>

      {/* Barra fija del carrito — solo < lg, con productos en el carrito y
          mientras la factura no esté a la vista. Solo lleva a la factura: el
          cobro sigue siendo con el botón "Vender" de siempre. */}
      <div
        aria-hidden={!cartBarVisible}
        className={`fixed inset-x-0 bottom-0 z-20 border-t bg-card/95 px-4 py-2 shadow-[0_-4px_16px_rgba(0,0,0,0.08)] backdrop-blur transition-transform duration-200 ease-out motion-reduce:transition-none supports-[backdrop-filter]:bg-card/85 lg:hidden ${cartBarVisible ? 'translate-y-0' : 'pointer-events-none translate-y-full'}`}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">
              {cartItemCount} producto{cartItemCount !== 1 ? 's' : ''} · {activeSession.label}
            </p>
            <p className="text-lg font-bold leading-tight">{formatPrice(total)}</p>
          </div>
          <Button
            className="h-11 shrink-0 rounded-xl px-5"
            tabIndex={cartBarVisible ? undefined : -1}
            onClick={() => document.getElementById('factura-venta')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
          >
            Ver factura
            <ChevronDown className="ml-1 h-4 w-4" />
          </Button>
        </div>
      </div>

      {/* Modal de pago — "Pagar factura" al estilo Alegra */}
      {showPaymentModal && (
        // < sm: hoja inferior (sube desde abajo, botones al alcance del pulgar,
        // scroll propio). sm+: el diálogo centrado de siempre. Fase 5.
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4">
          <div role="dialog" aria-modal="true" aria-labelledby="pago-titulo" className="max-h-[92dvh] w-full max-w-md overflow-y-auto overscroll-contain rounded-t-2xl border bg-card p-4 pb-6 shadow-lg animate-in slide-in-from-bottom duration-300 motion-reduce:animate-none sm:max-h-none sm:overflow-visible sm:rounded-xl sm:p-6 sm:animate-none">
            <div className="mb-4 flex items-center justify-between">
              <h2 id="pago-titulo" className="text-lg font-semibold">
                {paymentStep === 'methods' ? 'Pagar factura' : 'Confirmar pago'}
              </h2>
              <Button variant="ghost" size="icon" className="h-7 w-7" aria-label="Cerrar pago" onClick={() => setShowPaymentModal(false)}>
                <X className="h-4 w-4" />
              </Button>
            </div>

            <div className="mb-4 text-center">
              <p className="text-xs uppercase text-muted-foreground">Total</p>
              <p className="text-3xl font-bold">{formatPrice(total)}</p>
            </div>

            {paymentStep === 'methods' && (
              <div className="grid grid-cols-3 gap-3">
                {(Object.keys(methodLabels) as Method[]).map((m) => {
                  const Icon = methodIcons[m]
                  return (
                    <button
                      key={m}
                      onClick={() => selectQuickMethod(m)}
                      className="flex flex-col items-center gap-2 rounded-xl border p-4 text-center hover:border-primary hover:bg-muted"
                    >
                      <Icon className="h-6 w-6" />
                      <span className="text-xs font-medium">{methodLabels[m]}</span>
                    </button>
                  )
                })}
                <button
                  onClick={selectCombined}
                  className="flex flex-col items-center gap-2 rounded-xl border p-4 text-center hover:border-primary hover:bg-muted"
                >
                  <Layers className="h-6 w-6" />
                  <span className="text-xs font-medium">Combinado</span>
                </button>
              </div>
            )}

            {paymentStep === 'single' && payments.length === 1 && (
              <div className="space-y-3">
                <button
                  onClick={() => setPaymentStep('methods')}
                  className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground touch:min-h-11"
                >
                  <ArrowLeft className="h-3.5 w-3.5" /> Cambiar método
                </button>
                <div className="rounded-lg border p-3">
                  <p className="mb-2 text-sm font-medium">{methodLabels[payments[0].method]}</p>
                  {payments[0].method === 'card' && (
                    <select
                      value={payments[0].method_detail}
                      onChange={(e) => updatePaymentSplit(payments[0].key, { method_detail: e.target.value })}
                      aria-label="Tipo de tarjeta" className="mb-2 w-full rounded-lg border bg-background px-3 py-2 text-sm touch:h-11"
                    >
                      <option value="">Selecciona Débito o Crédito…</option>
                      <option value="Débito">Débito</option>
                      <option value="Crédito">Crédito</option>
                    </select>
                  )}
                  {payments[0].method === 'other' && (
                    <Input
                      placeholder="Especifica…"
                      value={payments[0].method_detail}
                      onChange={(e) => updatePaymentSplit(payments[0].key, { method_detail: e.target.value })}
                      className="mb-2 rounded-lg touch:h-11"
                    />
                  )}
                  <label htmlFor="monto-recibido" className="mb-1 block text-xs text-muted-foreground">Monto recibido</label>
                  <MoneyInput
                    id="monto-recibido"
                    value={payments[0].amount}
                    onChange={(v) => updatePaymentSplit(payments[0].key, { amount: v })}
                    className="rounded-lg touch:h-12 touch:text-lg"
                  />
                </div>
                {Math.round(paymentsTotal) !== total && (
                  <p className={`text-xs font-medium ${Math.round(paymentsTotal) < total ? 'text-red-500' : 'text-amber-500'}`}>
                    {Math.round(paymentsTotal) < total
                      ? `Faltan ${formatPrice(total - Math.round(paymentsTotal))}`
                      : `Sobran ${formatPrice(Math.round(paymentsTotal) - total)} (vuelto por fuera del sistema)`}
                  </p>
                )}
                {canViewProfit && estimatedCommission > 0 && (
                  <p className="text-xs text-muted-foreground">
                    Comisión estimada: {formatPrice(Math.round(estimatedCommission))}
                  </p>
                )}
                <Button className="w-full rounded-xl" size="lg" onClick={() => handleSubmitSale()} disabled={saving}>
                  {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Confirmar venta
                </Button>
              </div>
            )}

            {paymentStep === 'combined' && (
              <div className="space-y-3">
                <button
                  onClick={() => setPaymentStep('methods')}
                  className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground touch:min-h-11"
                >
                  <ArrowLeft className="h-3.5 w-3.5" /> Cambiar método
                </button>
                <div className="space-y-2 sm:max-h-72 sm:overflow-y-auto">
                  {payments.map((p) => (
                    <div key={p.key} className="space-y-2 rounded-lg border p-2">
                      <div className="flex gap-2">
                        <select
                          value={p.method}
                          onChange={(e) => {
                            const newMethod = e.target.value as Method
                            updatePaymentSplit(p.key, { method: newMethod, account_id: resolveAccountId(newMethod) })
                          }}
                          aria-label="Método de pago" className="flex-1 rounded-lg border bg-background px-2 py-1 text-xs touch:h-11"
                        >
                          {(Object.keys(methodLabels) as Method[]).map((value) => (
                            <option key={value} value={value}>{methodLabels[value]}</option>
                          ))}
                        </select>
                        {payments.length > 1 && (
                          <Button variant="ghost" size="icon" className="h-7 w-7" aria-label="Quitar este pago" onClick={() => removePaymentSplit(p.key)}>
                            <X className="h-3 w-3 text-red-500" />
                          </Button>
                        )}
                      </div>
                      {p.method === 'card' && (
                        <select
                          value={p.method_detail}
                          onChange={(e) => updatePaymentSplit(p.key, { method_detail: e.target.value })}
                          aria-label="Tipo de tarjeta" className="h-8 w-full rounded-lg border bg-background px-2 text-xs touch:h-11"
                        >
                          <option value="">Débito o Crédito…</option>
                          <option value="Débito">Débito</option>
                          <option value="Crédito">Crédito</option>
                        </select>
                      )}
                      {p.method === 'other' && (
                        <Input
                          placeholder="Especifica…"
                          value={p.method_detail}
                          onChange={(e) => updatePaymentSplit(p.key, { method_detail: e.target.value })}
                          className="h-8 rounded-lg text-xs touch:h-11"
                        />
                      )}
                      <MoneyInput
                        placeholder="Monto"
                        value={p.amount}
                        onChange={(v) => updatePaymentSplit(p.key, { amount: v })}
                        className="h-8 rounded-lg text-xs touch:h-11"
                      />
                    </div>
                  ))}
                </div>
                <Button variant="outline" size="sm" className="w-full rounded-lg touch:h-11" onClick={addPaymentSplit}>
                  <Plus className="mr-1 h-3 w-3" /> Agregar otro método
                </Button>
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>Pagado</span>
                  <span>{formatPrice(Math.round(paymentsTotal))}</span>
                </div>
                {Math.round(paymentsTotal) !== total && (
                  <div className={`flex justify-between text-xs font-medium ${Math.round(paymentsTotal) < total ? 'text-red-500' : 'text-amber-500'}`}>
                    <span>{Math.round(paymentsTotal) < total ? 'Falta' : 'Sobra (vuelto por fuera)'}</span>
                    <span>{formatPrice(Math.abs(Math.round(paymentsTotal) - total))}</span>
                  </div>
                )}
                {canViewProfit && estimatedCommission > 0 && (
                  <p className="text-xs text-muted-foreground">
                    Comisión estimada: {formatPrice(Math.round(estimatedCommission))}
                  </p>
                )}
                <Button className="w-full rounded-xl" size="lg" onClick={() => handleSubmitSale()} disabled={saving}>
                  {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Confirmar venta
                </Button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Ventas de hoy */}
      <div className="rounded-xl border bg-card p-4 sm:p-6">
        <h2 className="mb-4 text-lg font-semibold">Ventas de hoy</h2>
        {loadingSales ? (
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        ) : todaySales.length === 0 ? (
          <p className="text-sm text-muted-foreground">Aún no hay ventas de mostrador registradas hoy.</p>
        ) : (
          <div className="space-y-2">
            {todaySales.map((sale) => {
              const saleCost = (sale.order_items || []).reduce(
                (sum: number, i: any) => sum + i.qty * (i.cost_cents || 0),
                0
              )
              const saleProfit = sale.total_cents - saleCost
              return (
              <div key={sale.id} className="flex flex-col gap-2 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="font-medium">
                    {sale.order_number} — {sale.customer_name || 'Cliente de mostrador'}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {(sale.order_items || []).length} producto(s) ·{' '}
                    {formatBogotaTime(sale.created_at)}
                  </p>
                  {canViewProfit && (
                    <p className="text-xs text-muted-foreground">
                      Costo {formatPrice(saleCost)} · Ganancia{' '}
                      <span className={saleProfit >= 0 ? 'text-green-500' : 'text-red-500'}>{formatPrice(saleProfit)}</span>
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <p className="font-bold max-sm:mr-auto">{formatPrice(sale.total_cents)}</p>
                  {sale.status === 'cancelled' ? (
                    <Badge variant="outline" className="bg-red-500/10 text-red-500 border-red-500/20">Cancelada</Badge>
                  ) : (
                    <>
                      <a
                        href={`/api/orders/${sale.id}/invoice`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-sm text-cyan-500 hover:underline touch:inline-flex touch:min-h-11 touch:items-center"
                      >
                        Recibo
                      </a>
                      <a
                        href={`/api/orders/${sale.id}/invoice?formato=clasico`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs text-muted-foreground hover:underline"
                        title="Recibo clásico tamaño carta"
                      >
                        (clásico)
                      </a>
                      <Button variant="ghost" size="sm" className="text-red-500 touch:h-11" onClick={() => handleCancelSale(sale.id)}>
                        Cancelar
                      </Button>
                    </>
                  )}
                </div>
              </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
