'use client'

import { useState } from 'react'
import { ScanSearch } from 'lucide-react'
import { RadiografiaComprasSection } from '@/components/reportes/radiografia-compras'
import { RadiografiaVentasSection } from '@/components/reportes/radiografia-ventas'
import { RadiografiaClientesSection } from '@/components/reportes/radiografia-clientes'

// Reportes → Radiografía del negocio (docs/RADIOGRAFIA_NEGOCIO.md): una pestaña
// por fase. Solo Admin (lo decide la página; cada API también lo exige). Solo se
// monta la pestaña abierta, así que solo esa consulta el servidor.

const TABS = [
  // `short`: en celular las tres pestañas caben sin desplazarse.
  { id: 'compras', label: '¿Qué comprar?', short: 'Comprar' },
  { id: 'ventas', label: '¿Cuándo se vende?', short: 'Cuándo vender' },
  { id: 'clientes', label: 'Clientes y combos', short: 'Clientes' },
] as const
type TabId = (typeof TABS)[number]['id']

export function RadiografiaNegocio({
  accessToken, dateFrom, dateTo,
}: {
  accessToken: string | undefined
  dateFrom: string
  dateTo: string
}) {
  const [tab, setTab] = useState<TabId>('compras')
  return (
    <section className="space-y-4 sm:space-y-6" aria-labelledby="radiografia-titulo">
      <div>
        <h2 id="radiografia-titulo" className="flex items-center gap-2 text-xl font-bold sm:text-2xl">
          <ScanSearch className="h-5 w-5 text-cyan-500" aria-hidden />
          Radiografía del negocio
        </h2>
        <p className="text-sm text-muted-foreground">Usa el rango de fechas de arriba · solo lo ve el administrador</p>
      </div>
      <div className="scrollbar-hide -mx-4 flex gap-2 overflow-x-auto border-b px-4 sm:mx-0 sm:px-0" role="tablist" aria-label="Radiografía del negocio">
        {TABS.map(({ id, label, short }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-label={label}
            id={`radiografia-tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`radiografia-panel-${id}`}
            onClick={() => setTab(id)}
            className={`-mb-px shrink-0 border-b-2 px-3 py-2 text-sm font-medium transition-colors touch:h-11 ${
              tab === id ? 'border-cyan-500 text-cyan-500' : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            <span className="sm:hidden">{short}</span>
            <span className="hidden sm:inline">{label}</span>
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`radiografia-panel-${tab}`} aria-labelledby={`radiografia-tab-${tab}`}>
        {tab === 'compras' ? (
          <RadiografiaComprasSection accessToken={accessToken} dateFrom={dateFrom} dateTo={dateTo} />
        ) : tab === 'ventas' ? (
          <RadiografiaVentasSection accessToken={accessToken} dateFrom={dateFrom} dateTo={dateTo} />
        ) : (
          <RadiografiaClientesSection accessToken={accessToken} dateFrom={dateFrom} dateTo={dateTo} />
        )}
      </div>
    </section>
  )
}
