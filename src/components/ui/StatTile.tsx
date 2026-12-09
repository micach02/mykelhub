import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowDownRight, ArrowUpRight, ChevronRight, Minus } from 'lucide-react'
import { cn, formatPercent } from '../../lib/utils'

/**
 * A change against the period before. It ships an arrow plus the sign, so
 * direction is never carried by colour alone.
 */
export function DeltaPill({ delta, invert = false }: { delta: number; invert?: boolean }) {
  if (!Number.isFinite(delta)) return null
  const flat = Math.abs(delta) < 0.05
  const rising = delta > 0
  const good = invert ? !rising : rising
  const Arrow = flat ? Minus : rising ? ArrowUpRight : ArrowDownRight
  return (
    <span
      className={cn(
        'inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[12px] font-semibold shadow-(--shadow-inset-sm)',
        flat ? 'text-ink-2' : good ? 'bg-up/10 text-up' : 'bg-down/10 text-down',
      )}
    >
      <Arrow size={13} aria-hidden />
      {formatPercent(delta)}
    </span>
  )
}

/**
 * A headline figure. Given somewhere to go, the whole tile becomes the way
 * there, so a figure that needs acting on is one tap from where to act.
 */
export function StatTile({
  label,
  value,
  delta,
  deltaLabel,
  icon,
  /** Some measures (cost, refunds) are better when they fall. */
  invertDelta = false,
  footer,
  to,
}: {
  label: string
  value: ReactNode
  delta?: number
  deltaLabel?: string
  icon?: ReactNode
  invertDelta?: boolean
  footer?: ReactNode
  to?: string
}) {
  const hasDelta = typeof delta === 'number' && Number.isFinite(delta)

  const body = (
    <>
      <div className="flex items-start justify-between gap-3">
        <p className="flex items-center gap-1 pt-0.5 text-[12.5px] font-medium text-ink-2 sm:text-[13px]">
          {label}
          {to ? (
            <ChevronRight
              size={14}
              className="text-muted transition-transform group-hover:translate-x-0.5"
              aria-hidden
            />
          ) : null}
        </p>
        {icon ? (
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-sign-soft text-brand shadow-[inset_0_0_0_1px_var(--border)]">
            {icon}
          </span>
        ) : null}
      </div>

      {/* Tiles sit two across on a phone, so the figure steps down a size there
          rather than squeezing a long amount out of its card. */}
      <p className="font-display mt-3 text-[21px] leading-none font-bold tracking-tight wrap-anywhere text-ink sm:text-[26px]">
        {value}
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px]">
        {hasDelta ? <DeltaPill delta={delta} invert={invertDelta} /> : null}
        {deltaLabel ? <span className="text-muted">{deltaLabel}</span> : null}
        {footer}
      </div>
    </>
  )

  const shell =
    'min-w-0 rounded-3xl border border-(--edge) bg-surface p-4 shadow-(--shadow-card) sm:p-5'

  return to ? (
    <Link
      to={to}
      className={cn(shell, 'group block transition-[box-shadow,transform] hover:-translate-y-0.5 hover:shadow-(--shadow-raise)')}
    >
      {body}
    </Link>
  ) : (
    <div className={shell}>{body}</div>
  )
}
