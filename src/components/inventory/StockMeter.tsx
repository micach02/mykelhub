import { stockLevel } from '../../lib/analytics'
import { cn } from '../../lib/utils'
import type { Product } from '../../types'

const COLOR = {
  out: 'var(--status-critical)',
  low: 'var(--status-warning)',
  ok: 'var(--status-good)',
}

/**
 * How full the shelf is, as a short bar: full at three times the reorder
 * level, so "running low" sits a third of the way along. The number and its
 * badge carry the meaning; the bar is there to be read at a glance.
 */
export function StockMeter({ product, className }: { product: Product; className?: string }) {
  const level = stockLevel(product)
  const full = Math.max(product.reorderLevel * 3, 1)
  const ratio = Math.min(Math.max(product.stock / full, 0), 1)
  return (
    <span
      className={cn('block h-1.5 w-full overflow-hidden rounded-full bg-surface-3', className)}
      aria-hidden
    >
      <span
        className="block h-full rounded-full"
        style={{ width: `${Math.max(ratio * 100, level === 'out' ? 0 : 6)}%`, background: COLOR[level] }}
      />
    </span>
  )
}
