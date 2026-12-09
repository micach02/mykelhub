import { useState } from 'react'
import { NavLink } from 'react-router-dom'
import { Menu, Plus } from 'lucide-react'
import { cn } from '../../lib/utils'
import { RecordSaleModal } from '../sales/RecordSaleModal'
import { NAV_ITEMS, badgeTitle, useNavCounts, type NavItem } from './nav'

const TABS = ['/', '/credit', '/inventory'].map(
  (to) => NAV_ITEMS.find((item) => item.to === to) as NavItem,
)

/**
 * The bar under the thumb on a phone or tablet. Selling is the thing done
 * most, so it sits in the middle as the big yellow button; the credit list
 * and the shelves sit either side, and More opens the full menu.
 */
export function MobileNav({ onOpenMenu }: { onOpenMenu: () => void }) {
  const counts = useNavCounts()
  const [saleOpen, setSaleOpen] = useState(false)
  const [home, credit, inventory] = TABS

  return (
    <>
      <nav
        aria-label="Quick"
        className="no-print fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface-pop/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-10px_28px_-18px_rgb(60_36_10/0.45)] backdrop-blur-md lg:hidden"
      >
        <ul className="mx-auto grid h-16 max-w-xl grid-cols-5">
          <li>
            <Tab item={home} count={0} />
          </li>
          <li>
            <Tab item={credit} count={counts.credit} />
          </li>
          <li className="relative">
            <button
              type="button"
              onClick={() => setSaleOpen(true)}
              className="group absolute -top-5 left-1/2 flex -translate-x-1/2 flex-col items-center gap-1"
            >
              <span className="grid size-14 place-items-center rounded-full text-(--primary-ink) shadow-(--shadow-primary) ring-4 ring-surface-pop transition-transform [background:var(--primary-fill)] group-active:translate-y-px">
                <Plus size={26} strokeWidth={2.4} aria-hidden />
              </span>
              <span className="text-[11px] font-bold text-ink">Sell</span>
            </button>
          </li>
          <li>
            <Tab item={inventory} count={counts.lowStock} />
          </li>
          <li>
            <button
              type="button"
              onClick={onOpenMenu}
              className="flex h-full w-full flex-col items-center justify-center gap-1 text-[11px] font-medium text-ink-2"
            >
              <span className="grid h-7 w-12 place-items-center rounded-full">
                <Menu size={20} aria-hidden />
              </span>
              More
            </button>
          </li>
        </ul>
      </nav>

      <RecordSaleModal open={saleOpen} presetSettlement="cash" onClose={() => setSaleOpen(false)} />
    </>
  )
}

function Tab({ item, count }: { item: NavItem; count: number }) {
  return (
    <NavLink
      to={item.to}
      end={item.to === '/'}
      className={({ isActive }) =>
        cn(
          'flex h-full flex-col items-center justify-center gap-1 text-[11px]',
          isActive ? 'font-bold text-ink' : 'font-medium text-ink-2',
        )
      }
    >
      {({ isActive }) => (
        <>
          <span
            className={cn(
              'relative grid h-7 w-12 place-items-center rounded-full transition-colors',
              isActive && 'bg-sign-soft text-brand shadow-[inset_0_0_0_1.5px_var(--primary-edge)]',
            )}
          >
            <item.icon size={19} strokeWidth={isActive ? 2.2 : 1.9} aria-hidden />
            {count > 0 && item.badge ? (
              <span
                className="tnum absolute -top-1 right-0.5 grid h-4 min-w-4 place-items-center rounded-full px-1 text-[9.5px] font-bold"
                style={
                  item.badge === 'credit'
                    ? { background: 'var(--status-critical)', color: '#fff' }
                    : { background: 'var(--status-warning)', color: '#2b1c10' }
                }
                title={badgeTitle(item.badge, count)}
              >
                {count > 9 ? '9+' : count}
              </span>
            ) : null}
          </span>
          {item.label}
        </>
      )}
    </NavLink>
  )
}
