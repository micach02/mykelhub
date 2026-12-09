import { Link, NavLink } from 'react-router-dom'
import { HardDrive, LogOut, X } from 'lucide-react'
import { cn } from '../../lib/utils'
import { useStore } from '../../store/useStore'
import { useCloudSync, type CloudState } from '../../lib/cloudSync'
import { toast } from '../ui/Toast'
import { BrandMark } from './BrandMark'
import { NAV_ITEMS, badgeTitle, useNavCounts } from './nav'

/** How the account's sync reads at a glance, and the colour of its dot. */
const SYNC_STATUS: Partial<Record<CloudState, [string, string]>> = {
  ready: ['In sync', 'var(--status-good)'],
  syncing: ['Syncing…', 'var(--brand)'],
  offline: ['Offline, saved here', 'var(--status-warning)'],
  conflict: ['Needs a decision in Settings', 'var(--status-warning)'],
  error: ['Sync problem, see Settings', 'var(--status-critical)'],
}

/**
 * The shop front. An awning over a painted signboard with the store's name,
 * then the menu: each page by its plain name, with what it is called at the
 * counter underneath. On a phone it slides in from "More" in the bottom bar.
 */
export function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const storeName = useStore((s) => s.settings.storeName)
  const email = useCloudSync((s) => s.email)
  const cloudState = useCloudSync((s) => s.state)
  const signOut = useCloudSync((s) => s.signOut)
  const [syncLabel, syncColor] = SYNC_STATUS[cloudState] ?? ['Signed in', 'var(--text-muted)']
  const counts = useNavCounts()

  return (
    <>
      {open ? (
        <div
          className="fixed inset-0 z-30 bg-[rgb(38_24_10/0.5)] lg:hidden"
          onClick={onClose}
          aria-hidden
        />
      ) : null}

      <aside
        className={cn(
          'no-print fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-(--edge) bg-surface shadow-[8px_0_24px_-14px_rgb(60_36_10/0.35)] transition-transform duration-200 lg:translate-x-0',
          open ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <div className="awning shrink-0" aria-hidden />

        <div className="relative px-3.5 pt-2 pb-3">
          <Link
            to="/"
            onClick={onClose}
            className="signboard flex items-center gap-2.5 rounded-xl px-3 py-2.5"
            title={storeName}
          >
            <BrandMark size="sm" />
            <span className="min-w-0">
              <span className="sign-lettering line-clamp-2 text-[16px] wrap-anywhere">
                {storeName}
              </span>
            </span>
          </Link>
          <button
            onClick={onClose}
            className="absolute top-0 right-1.5 grid size-7 place-items-center rounded-full bg-surface-pop text-ink-2 shadow-(--shadow-control) hover:text-ink lg:hidden"
            aria-label="Close menu"
          >
            <X size={15} />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 pt-1 pb-2" aria-label="Main">
          <ul className="flex flex-col gap-1">
            {NAV_ITEMS.map((item) => {
              const count = item.badge ? counts[item.badge] : 0
              return (
                <li key={item.to}>
                  <NavLink
                    to={item.to}
                    end={item.to === '/'}
                    onClick={onClose}
                    title={item.sublabel}
                    className={({ isActive }) =>
                      cn(
                        'flex min-h-12 items-center gap-3 rounded-xl px-3 py-1.5 transition-[color,background,box-shadow] duration-150',
                        isActive
                          ? 'bg-sign-soft text-ink shadow-[inset_0_0_0_1.5px_var(--primary-edge)]'
                          : 'text-ink-2 hover:bg-surface-2 hover:text-ink',
                      )
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <item.icon
                          size={19}
                          strokeWidth={isActive ? 2.2 : 1.9}
                          className={cn('shrink-0', isActive && 'text-brand')}
                          aria-hidden
                        />
                        <span className="min-w-0 flex-1 leading-tight">
                          <span className="block text-[13.5px] font-semibold">{item.label}</span>
                          <span className="block truncate text-[11px] text-muted">{item.local}</span>
                        </span>
                        {count > 0 && item.badge ? (
                          <span
                            className="tnum grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-[11px] font-bold"
                            style={{
                              background:
                                item.badge === 'credit'
                                  ? 'color-mix(in srgb, var(--status-critical) 16%, transparent)'
                                  : 'color-mix(in srgb, var(--status-warning) 26%, transparent)',
                              color:
                                item.badge === 'credit'
                                  ? 'var(--status-critical)'
                                  : 'var(--text-primary)',
                            }}
                            title={badgeTitle(item.badge, count)}
                          >
                            {count}
                          </span>
                        ) : null}
                      </>
                    )}
                  </NavLink>
                </li>
              )
            })}
          </ul>
        </nav>

        <div className="p-3">
          {email ? (
            // Who is signed in and whether the store is in step with the cloud.
            <div className="flex items-center gap-2.5 rounded-2xl bg-surface-2 p-3 shadow-(--shadow-inset-sm)">
              <span
                className="font-display grid size-8 shrink-0 place-items-center rounded-full bg-sign text-[13px] font-bold text-sign-ink uppercase shadow-[inset_0_0_0_1.5px_var(--primary-edge)]"
                aria-hidden
              >
                {email.charAt(0)}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[12.5px] font-medium text-ink" title={email}>
                  {email}
                </p>
                <p className="flex items-center gap-1.5 text-[11px] text-muted">
                  <span className="size-1.5 shrink-0 rounded-full" style={{ background: syncColor }} />
                  {syncLabel}
                </p>
              </div>
              <button
                type="button"
                onClick={async () => {
                  await signOut()
                  toast.info('Signed out. The data stays on this device.')
                }}
                aria-label="Sign out"
                title="Sign out"
                className="grid size-8 shrink-0 place-items-center rounded-full text-muted transition-[color,background] hover:bg-surface hover:text-ink"
              >
                <LogOut size={15} />
              </button>
            </div>
          ) : (
            <div className="flex gap-2.5 rounded-2xl bg-surface-2 p-3.5 shadow-(--shadow-inset-sm)">
              <HardDrive size={15} className="mt-px shrink-0 text-muted" aria-hidden />
              <p className="text-[11.5px] leading-relaxed text-ink-2">
                Data is stored in this browser.{' '}
                <Link to="/login" onClick={onClose} className="font-medium text-brand hover:underline">
                  Sign in to sync it across devices.
                </Link>
              </p>
            </div>
          )}
        </div>
      </aside>
    </>
  )
}
