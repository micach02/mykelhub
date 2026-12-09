import { cn } from '../../lib/utils'

/**
 * The shop front: a striped awning over a window with candy jars on the
 * counter. The sidebar's logo, the favicon (public/favicon.svg draws the same
 * picture), and the face of the login page.
 */
export function BrandMark({ size = 'md', className }: { size?: 'sm' | 'md' | 'lg'; className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      className={cn(
        'shrink-0 drop-shadow-[0_2px_0_rgb(0_0_0/0.14)]',
        size === 'lg' ? 'size-16' : size === 'sm' ? 'size-8' : 'size-10',
        className,
      )}
      aria-hidden
    >
      <rect width="32" height="32" rx="8" fill="#c8461f" />
      <rect x="7.5" y="14" width="17" height="11.5" rx="1.2" fill="#fff4de" />
      <rect x="10" y="16.5" width="12" height="5.5" rx="0.8" fill="#6b2a10" />
      <circle cx="12.8" cy="20.6" r="1.2" fill="#f8c537" />
      <circle cx="16" cy="20.6" r="1.2" fill="#3cc0d2" />
      <circle cx="19.2" cy="20.6" r="1.2" fill="#f8c537" />
      <rect x="5" y="7" width="22" height="5" fill="#fff4de" />
      <path d="M8.667 7h3.666v5H8.667zM16 7h3.667v5H16zM23.333 7H27v5h-3.667z" fill="#f8c537" />
      <g fill="#fff4de">
        <circle cx="6.833" cy="12" r="1.833" />
        <circle cx="14.167" cy="12" r="1.833" />
        <circle cx="21.5" cy="12" r="1.833" />
      </g>
      <g fill="#f8c537">
        <circle cx="10.5" cy="12" r="1.833" />
        <circle cx="17.833" cy="12" r="1.833" />
        <circle cx="25.167" cy="12" r="1.833" />
      </g>
    </svg>
  )
}

/** Shown for the moment it takes to pick up a saved sign-in. */
export function Splash() {
  return (
    <div className="flex min-h-full flex-col items-center justify-center gap-4 px-4">
      <BrandMark size="lg" className="animate-fade-up" />
      <p className="text-[13px] text-muted">Binubuksan ang tindahan&hellip; opening your store</p>
    </div>
  )
}
