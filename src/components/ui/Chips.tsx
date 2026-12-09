import { cn } from '../../lib/utils'

export interface Chip<T extends string> {
  value: T
  label: string
  count?: number
}

/**
 * A row of tappable choices that scrolls sideways instead of wrapping, for
 * lists that can run long, like product categories. On a phone it runs to the
 * card's edges so the last chip visibly continues off-screen.
 */
export function Chips<T extends string>({
  chips,
  value,
  onChange,
  ariaLabel,
}: {
  chips: Array<Chip<T>>
  value: T
  onChange: (next: T) => void
  ariaLabel: string
}) {
  return (
    <div role="group" aria-label={ariaLabel} className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-0.5">
      {chips.map((chip) => {
        const active = chip.value === value
        return (
          <button
            key={chip.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(chip.value)}
            className={cn(
              'flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[12.5px] whitespace-nowrap transition-[color,background,box-shadow]',
              active
                ? 'bg-sign-soft font-semibold text-ink shadow-[inset_0_0_0_1.5px_var(--primary-edge)]'
                : 'bg-surface text-ink-2 shadow-(--shadow-control) hover:text-ink',
            )}
          >
            {chip.label}
            {chip.count !== undefined ? (
              <span className="tnum text-[11px] text-muted">{chip.count}</span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}
