import type { ReactNode } from 'react'

/**
 * The top of a page. The eyebrow is what the shopkeeper would call the page
 * in the store, in Filipino (Listahan ng utang, Paninda); the title is the
 * plain English name the menu uses.
 */
export function PageHeader({
  title,
  subtitle,
  eyebrow,
  actions,
}: {
  title: string
  subtitle?: string
  eyebrow?: string
  actions?: ReactNode
}) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        {eyebrow ? (
          <p className="mb-1 inline-flex items-center gap-1.5 text-[12px] font-semibold tracking-wide text-brand">
            <span className="size-1.5 rounded-full bg-sign shadow-[0_0_0_2px_var(--sign-soft)]" aria-hidden />
            {eyebrow}
          </p>
        ) : null}
        <h1 className="text-[28px] leading-tight font-bold text-ink">{title}</h1>
        {subtitle ? <p className="mt-1.5 max-w-2xl text-[13.5px] text-ink-2">{subtitle}</p> : null}
      </div>
      {actions ? <div className="no-print flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  )
}
