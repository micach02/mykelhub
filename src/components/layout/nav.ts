import { useMemo } from 'react'
import {
  BarChart3,
  Banknote,
  Boxes,
  CarFront,
  NotebookPen,
  Settings as SettingsIcon,
  Store,
} from 'lucide-react'
import { useStore } from '../../store/useStore'
import { ageBucket, buildAccounts, lowStock } from '../../lib/analytics'
import { plural } from '../../lib/utils'

export type NavBadge = 'credit' | 'lowStock' | 'parking'

export interface NavItem {
  to: string
  label: string
  /** What the page is called at the counter, in Filipino. */
  local: string
  /** A line on what the page is for, shown on hover. */
  sublabel: string
  icon: typeof Boxes
  badge?: NavBadge
}

export const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Dashboard', local: 'Tindahan', sublabel: 'How the store is doing', icon: Store },
  { to: '/credit', label: 'Credit', local: 'Listahan ng utang', sublabel: 'Who owes you', icon: NotebookPen, badge: 'credit' },
  { to: '/parking', label: 'Parking', local: 'Paradahan', sublabel: 'Spaces and fees', icon: CarFront, badge: 'parking' },
  { to: '/inventory', label: 'Inventory', local: 'Paninda', sublabel: 'What is on the shelf', icon: Boxes, badge: 'lowStock' },
  { to: '/sales', label: 'Sales', local: 'Benta', sublabel: 'Recorded transactions', icon: Banknote },
  { to: '/reports', label: 'Reports', local: 'Kita at ulat', sublabel: 'Profit, credit, stock', icon: BarChart3 },
  { to: '/settings', label: 'Settings', local: 'Ayos ng tindahan', sublabel: 'Store and data', icon: SettingsIcon },
]

/** The Filipino name of a page, for its header's eyebrow. */
export function localName(to: string): string | undefined {
  return NAV_ITEMS.find((item) => item.to === to)?.local
}

/** What each badge counts: customers overdue, products low, parkers behind. */
export function useNavCounts(): Record<NavBadge, number> {
  const products = useStore((s) => s.products)
  const customers = useStore((s) => s.customers)
  const sales = useStore((s) => s.sales)
  const payments = useStore((s) => s.payments)
  const dueDay = useStore((s) => s.settings.collectionDay)

  return useMemo(() => {
    const accounts = [...buildAccounts(customers, sales, payments, { dueDay }).values()]
    return {
      credit: accounts.filter((a) => a.balance > 0 && ageBucket(a.daysOutstanding) === 'overdue')
        .length,
      lowStock: lowStock(products).length,
      parking: accounts.filter((a) => a.parkingActive && a.parkingBehind > 0).length,
    }
  }, [products, customers, sales, payments, dueDay])
}

/** What a badge's number means, for its tooltip. */
export function badgeTitle(badge: NavBadge, count: number): string {
  return badge === 'credit'
    ? `${plural(count, 'customer')} owing for over a month`
    : badge === 'parking'
      ? `${plural(count, 'parker')} behind on the fee`
      : `${plural(count, 'product')} running low`
}
