// Colombia no tiene horario de verano — UTC-5 todo el año, así que el
// desfase es siempre fijo. Estos helpers usan explícitamente
// 'America/Bogota' en vez de confiar en la zona horaria del sistema
// operativo del navegador, para evitar el bug histórico del software local
// donde la hora mostrada no siempre coincidía con la hora real de Colombia
// (dependía de la configuración del equipo). Usado por Préstamos y
// Registrar Venta — ver docs/UNIFICACION_YJBMOTOCOM.md secciones 24 y 28.

export const BOGOTA_TZ = 'America/Bogota'

export function bogotaDateStr(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: BOGOTA_TZ }).format(d)
}

export function bogotaTimeStr(d: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: BOGOTA_TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d)
  const hh = parts.find((p) => p.type === 'hour')?.value ?? '00'
  const mm = parts.find((p) => p.type === 'minute')?.value ?? '00'
  return `${hh}:${mm}`
}

// Combina una fecha (YYYY-MM-DD) y hora (HH:MM) locales de Bogotá en el
// instante UTC correcto, sin depender de la zona horaria del navegador.
export function bogotaToISO(dateStr: string, timeStr: string): string {
  return new Date(`${dateStr}T${timeStr}:00-05:00`).toISOString()
}

// Hora (0-23) de un timestamp ISO, en zona horaria de Bogotá — para agrupar
// por franja horaria (ej. "horas pico") sin depender de Date.getHours(),
// que usa la zona horaria del dispositivo/servidor donde corre el código.
export function bogotaHour(iso: string): number {
  const h = new Intl.DateTimeFormat('en-US', { timeZone: BOGOTA_TZ, hour: '2-digit', hour12: false }).format(new Date(iso))
  return parseInt(h, 10) % 24
}

// Formatea la hora (HH:MM a. m./p. m.) de un timestamp ISO en hora de
// Bogotá, para mostrar "a qué hora se vendió/registró algo" de forma
// consistente sin importar la zona horaria del dispositivo o del servidor
// (las funciones API corren en Vercel, normalmente en UTC).
export function formatBogotaTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('es-CO', { timeZone: BOGOTA_TZ, hour: '2-digit', minute: '2-digit' })
}

// Límites UTC (ISO) del día de Bogotá `dateStr` (YYYY-MM-DD), pensados para
// filtrar TIMESTAMPTZ con `.gte(from).lt(to)` (límite superior EXCLUSIVO).
//
// Bug que corrige: construir el filtro como `${dateStr}T00:00:00` /
// `${dateStr}T23:59:59` (sin offset) y mandarlo tal cual a PostgREST hace
// que Postgres lo interprete en la zona horaria de la SESIÓN del servidor
// (UTC en Supabase por defecto), no en hora de Bogotá. Como Bogotá es
// UTC-5, esa ventana queda corrida 5 horas hacia atrás: se cuelan las
// últimas 5 horas del día ANTERIOR de Bogotá (7pm-medianoche) y se pierden
// las últimas 5 horas del día pedido (que terminan cayendo en la consulta
// del día siguiente). Con `bogotaToISO` el offset -05:00 va explícito en el
// string, así que Postgres ya no tiene que adivinar la zona horaria.
export function bogotaDayRange(dateStr: string): { from: string; to: string } {
  const from = bogotaToISO(dateStr, '00:00')
  const next = new Date(`${dateStr}T00:00:00-05:00`)
  next.setUTCDate(next.getUTCDate() + 1)
  const to = next.toISOString()
  return { from, to }
}

// Límites UTC (ISO) del mes de Bogotá `year`-`month` (mismo patrón que
// `bogotaDayRange`, pero para un mes completo) — pensado para `.gte(from)
// .lt(to)` (límite superior EXCLUSIVO). `month` es 1-12; `month=13` da
// diciembre del año siguiente, así que también sirve para calcular "hasta
// el primer día del mes siguiente" pasando `month + 1` sin envolver a mano.
export function bogotaMonthRange(year: number, month: number): { from: string; to: string } {
  const firstDayISO = (y: number, m: number) => {
    const yy = m > 12 ? y + 1 : y
    const mm = ((m - 1) % 12) + 1
    return bogotaToISO(`${yy}-${String(mm).padStart(2, '0')}-01`, '00:00')
  }
  return { from: firstDayISO(year, month), to: firstDayISO(year, month + 1) }
}

// Corre una fecha YYYY-MM-DD `days` días (negativo = hacia atrás) — flechas de
// día anterior / siguiente de Ventas del Día. Es aritmética de calendario pura
// en UTC (Date.UTC + toISOString), sin pasar por la zona horaria del navegador:
// `new Date('2026-11-29')` y `setDate()` usan la hora local del equipo y
// pueden saltar o repetir un día. Si el texto no es una fecha válida devuelve null.
export function shiftDateStr(dateStr: string, days: number): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr)
  if (!m) return null
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const t = new Date(Date.UTC(y, mo - 1, d))
  // 2026-02-31 no existe: Date.UTC lo pasaría a marzo sin avisar.
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return null
  t.setUTCDate(t.getUTCDate() + days)
  return t.toISOString().slice(0, 10)
}

// "domingo, 29 de noviembre de 2026" para una fecha YYYY-MM-DD, siempre en
// hora de Bogotá (mediodía, lejos de la medianoche, con offset explícito).
export function formatBogotaDateLong(dateStr: string): string {
  if (!shiftDateStr(dateStr, 0)) return dateStr
  return new Date(`${dateStr}T12:00:00-05:00`).toLocaleDateString('es-CO', {
    timeZone: BOGOTA_TZ, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  })
}
