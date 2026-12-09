import { cn } from '../../lib/utils'

/** Up to two initials: "Aling Nena" is AN, "Boy Tricycle" is BT, "Jenny" is J. */
function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  return words
    .slice(0, 2)
    .map((w) => w.charAt(0))
    .join('')
    .toUpperCase()
}

/** A customer's initials in a little yellow tag, so a list reads at a glance. */
export function Avatar({ name, size = 'md' }: { name: string; size?: 'sm' | 'md' }) {
  return (
    <span
      className={cn(
        'font-display grid shrink-0 place-items-center rounded-full bg-sign-soft font-bold text-brand shadow-[inset_0_0_0_1px_var(--border)]',
        size === 'sm' ? 'size-8 text-[12px]' : 'size-10 text-[14px]',
      )}
      aria-hidden
    >
      {initials(name) || '?'}
    </span>
  )
}
