import { cn } from '../../lib/utils'

export interface Segment<T extends string> {
  value: T
  label: string
  /** How many items the choice holds, shown beside its label. */
  count?: number
}

export function SegmentedControl<T extends string>({
  segments,
  value,
  onChange,
  ariaLabel,
  size = 'md',
  className,
}: {
  segments: Array<Segment<T>>
  value: T
  onChange: (next: T) => void
  ariaLabel: string
  size?: 'sm' | 'md'
  className?: string
}) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      // A track set into the page, with the chosen option raised out of it.
      // Too many choices for a phone's width scroll rather than spill out.
      className={cn(
        'no-scrollbar inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-full bg-surface-2 p-1 shadow-(--shadow-inset-sm)',
        className,
      )}
    >
      {segments.map((segment) => {
        const active = segment.value === value
        return (
          <button
            key={segment.value}
            role="tab"
            aria-selected={active}
            onClick={() => onChange(segment.value)}
            className={cn(
              'flex shrink-0 items-center gap-1.5 rounded-full font-medium whitespace-nowrap transition-[color,background,box-shadow] duration-150',
              size === 'sm' ? 'px-3 py-1 text-[12px]' : 'px-3.5 py-1.5 text-[13px]',
              active
                ? 'bg-surface-pop font-semibold text-ink shadow-(--shadow-control)'
                : 'text-ink-2 hover:text-ink',
            )}
          >
            {segment.label}
            {segment.count !== undefined ? (
              <span
                className={cn(
                  'tnum rounded-full px-1.5 text-[10.5px] font-semibold',
                  active ? 'bg-sign-soft text-ink' : 'bg-surface text-muted',
                )}
              >
                {segment.count}
              </span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}
