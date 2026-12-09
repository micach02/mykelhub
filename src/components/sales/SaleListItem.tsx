import type { ReactNode } from 'react'
import { Badge } from '../ui/Badge'
import { lineLabel } from '../../lib/analytics'
import { useFormat } from '../../lib/useFormat'
import { cn } from '../../lib/utils'
import type { Sale, Settlement } from '../../types'

export const SETTLEMENT_LABEL: Record<Settlement, string> = {
  cash: 'Cash',
  maya: 'Maya',
  credit: 'Credit',
}

/** How a sale was settled; a credit sale names whose account it went on. */
export function SettlementBadge({ sale, customerName }: { sale: Sale; customerName?: string }) {
  return sale.settlement === 'credit' ? (
    <Badge tone="warning">Credit: {customerName ?? 'no customer'}</Badge>
  ) : (
    <Badge tone="good">{SETTLEMENT_LABEL[sale.settlement]}</Badge>
  )
}

/**
 * One sale as a line in the day's book: when, what was taken, how it was
 * settled, and the amount. The same line on a phone and on a desktop, so it
 * never needs a table that scrolls sideways.
 */
export function SaleListItem({
  sale,
  customerName,
  showDate = false,
  onOpen,
  actions,
}: {
  sale: Sale
  customerName?: string
  /** The day as well as the time, for lists that span days. */
  showDate?: boolean
  onOpen?: () => void
  actions?: ReactNode
}) {
  const fmt = useFormat()
  const when = new Date(sale.createdAt)
  const time = when.toLocaleTimeString(fmt.locale, { hour: 'numeric', minute: '2-digit' })
  const day = when.toLocaleDateString(fmt.locale, { month: 'short', day: 'numeric' })
  const items = sale.items.map(lineLabel).join(', ') || 'No items'
  const pad = actions ? 'pr-2' : 'pr-4 sm:pr-5'

  const content = (
    <>
      <span className="tnum w-16 shrink-0 pt-0.5 text-[12px] leading-tight text-muted max-sm:hidden">
        {showDate ? <span className="block font-medium text-ink-2">{day}</span> : null}
        {time}
      </span>
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            'line-clamp-2 text-[13.5px] leading-snug font-medium text-ink',
            sale.voided && 'line-through decoration-ink-2/50',
          )}
        >
          {items}
        </span>
        <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-muted">
          <span className="tnum sm:hidden">
            {showDate ? `${day}, ` : ''}
            {time}
          </span>
          <span className="tnum">{sale.reference}</span>
          {sale.voided ? <Badge tone="critical">Voided</Badge> : <SettlementBadge sale={sale} customerName={customerName} />}
          {sale.note ? <span className="truncate">{sale.note}</span> : null}
        </span>
      </span>
      <span
        className={cn(
          'tnum shrink-0 pt-0.5 text-[14px] font-bold text-ink',
          sale.voided && 'text-muted line-through',
        )}
      >
        {fmt.money(sale.total)}
      </span>
    </>
  )

  return (
    <li className={cn('flex items-start gap-1', sale.voided && 'opacity-60')}>
      {onOpen ? (
        <button
          type="button"
          onClick={onOpen}
          className={cn(
            'flex min-w-0 flex-1 items-start gap-3 py-3 pl-4 text-left transition-colors hover:bg-surface-2 sm:pl-5',
            pad,
          )}
        >
          {content}
        </button>
      ) : (
        <div className={cn('flex min-w-0 flex-1 items-start gap-3 py-3 pl-4 sm:pl-5', pad)}>{content}</div>
      )}
      {actions ? (
        <span className="flex shrink-0 items-center self-center pr-2 sm:pr-3">{actions}</span>
      ) : null}
    </li>
  )
}
