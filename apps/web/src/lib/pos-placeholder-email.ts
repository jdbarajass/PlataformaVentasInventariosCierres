import { BRAND } from '@/config/brand'

// Correo de relleno de las ventas de mostrador (orders.customer_email es
// obligatorio y en el mostrador casi nunca se pide el correo). Lo mandan las
// rutas que crean ventas de mostrador (Registrar Venta, Préstamos → "Lo vendí" y
// "Cobrar"); la función create_pos_sale de la base solo pone su propio valor por
// defecto ('mostrador@yjbmotocom.com', de cuando había una sola tienda) si no le
// llega ninguno. Cada tienda tiene el suyo en config/brand.ts.
export const POS_PLACEHOLDER_EMAIL: string = BRAND.posPlaceholderEmail

/** ¿Es un correo de relleno de mostrador (de esta tienda o de cualquiera)? */
export function isPosPlaceholderEmail(email: string | null | undefined): boolean {
  return !!email && email.trim().toLowerCase().startsWith('mostrador@')
}

/** Cómo mostrar al cliente de una venta: su nombre, su correo real o "Cliente de mostrador". */
export function customerLabel(name: string | null | undefined, email: string | null | undefined): string {
  if (name?.trim()) return name.trim()
  if (email && !isPosPlaceholderEmail(email)) return email
  return 'Cliente de mostrador'
}
