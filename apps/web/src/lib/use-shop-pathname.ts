'use client'

import { usePathname } from 'next/navigation'

/**
 * La ruta actual para marcar el enlace activo del menú.
 *
 * Cuando Vercel regenera la portada (ISR, `revalidate`), el servidor la arma
 * con la ruta "/index" en vez de "/". El navegador ve "/", así que "Inicio"
 * salía marcado solo en el navegador y React avisaba el error #418 (el HTML
 * del servidor no coincide). Se trata "/index" como "/".
 */
export function normalizeShopPathname(pathname: string | null | undefined): string {
  if (!pathname || pathname === '/index') return '/'
  return pathname
}

export function useShopPathname(): string {
  return normalizeShopPathname(usePathname())
}
