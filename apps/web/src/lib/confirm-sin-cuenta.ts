// Aviso al registrar plata sin escoger cuenta (pedido del usuario 2026-12-01).
// En gastos, abonos a facturas, préstamos y fiado el menú de cuenta trae la
// opción "Sin cuenta", que no mueve ningún saldo. Es fácil darle Registrar sin
// haber escogido la cuenta: antes de guardar se pregunta si es a propósito.
// Usa el confirm() del navegador, igual que los demás avisos de la app.

/** 'sale': gastos y pagos (la plata sale de la cuenta). 'entra': abonos que recibe la tienda. */
export type SentidoPlata = 'sale' | 'entra'

export function mensajeSinCuenta(sentido: SentidoPlata = 'sale'): string {
  return sentido === 'entra'
    ? 'No seleccionaste la cuenta a la que entra la plata.\n\n¿Seguro que quieres registrarlo sin cuenta? Así no se suma a ningún saldo.'
    : 'No seleccionaste la cuenta de pago (de dónde sale la plata).\n\n¿Seguro que quieres registrarlo sin cuenta? Así no se descuenta de ningún saldo.'
}

/**
 * true si se puede seguir: hay cuenta, o no la hay y el usuario confirmó.
 * false si el usuario canceló para escoger la cuenta.
 */
export function confirmSinCuenta(accountId: string | null | undefined, sentido: SentidoPlata = 'sale'): boolean {
  if (accountId) return true
  return window.confirm(mensajeSinCuenta(sentido))
}
