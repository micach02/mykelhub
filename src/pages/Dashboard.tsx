import { useMemo, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  Boxes,
  CarFront,
  CheckCircle2,
  NotebookPen,
  Plus,
  Wallet,
} from 'lucide-react'
import { PageHeader } from '../components/ui/PageHeader'
import { DeltaPill, StatTile } from '../components/ui/StatTile'
import { Card, CardBody, CardHeader } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { SegmentedControl } from '../components/ui/SegmentedControl'
import { StockBadge } from '../components/ui/Badge'
import { EmptyState } from '../components/ui/EmptyState'
import { toast } from '../components/ui/Toast'
import { TrendChart } from '../components/charts/TrendChart'
import { BarList } from '../components/charts/BarList'
import { RecordSaleModal } from '../components/sales/RecordSaleModal'
import { SaleListItem } from '../components/sales/SaleListItem'
import { useStore } from '../store/useStore'
import { useFormat } from '../lib/useFormat'
import {
  ageBucket,
  buildAccounts,
  inventoryValue,
  lowStock,
  parkingSummary,
  paymentsBetween,
  productPerformance,
  salesBetween,
  seriesByDay,
  stockLevel,
  totals,
  vaultBalance,
} from '../lib/analytics'
import { addDays, lastNDays, pctChange, plural, startOfDay } from '../lib/utils'
import type { Settlement } from '../types'

type RangeKey = '7' | '30' | '60'

/** The greeting across the counter, by the hour. */
function greeting(now = new Date()): string {
  const hour = now.getHours()
  if (hour >= 4 && hour < 11) return 'Magandang umaga'
  if (hour >= 11 && hour < 13) return 'Magandang tanghali'
  if (hour >= 13 && hour < 18) return 'Magandang hapon'
  return 'Magandang gabi'
}

/** One of today's figures in the hero: what, how much, and a line under it. */
function TodayFigure({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="min-w-0 rounded-2xl bg-surface-2 px-3 py-2.5 shadow-(--shadow-inset-sm) sm:px-4 sm:py-3">
      <dt className="text-[11.5px] font-medium text-ink-2 sm:text-[12.5px]">{label}</dt>
      <dd className="font-display tnum mt-1 text-[17px] leading-tight font-bold wrap-anywhere text-ink sm:text-[22px]">
        {value}
      </dd>
      <dd className="mt-0.5 truncate text-[11px] text-muted sm:text-[12px]">{note}</dd>
    </div>
  )
}

interface Attention {
  key: string
  tone: 'critical' | 'warning'
  icon: ReactNode
  title: string
  detail: string
  action: string
  to: string
}

/** A line on the to-do list: what needs doing, how much, and where to do it. */
function AttentionRow({ item }: { item: Attention }) {
  const color = item.tone === 'critical' ? 'var(--status-critical)' : 'var(--status-warning)'
  return (
    <li>
      <Link
        to={item.to}
        className="group flex items-center gap-3 px-4 py-3 transition-colors hover:bg-surface-2 sm:px-5"
      >
        <span
          className="grid size-10 shrink-0 place-items-center rounded-full"
          style={{ color, background: `color-mix(in srgb, ${color} 15%, transparent)` }}
        >
          {item.icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13.5px] font-semibold text-ink">{item.title}</span>
          <span className="block text-[12px] text-ink-2">{item.detail}</span>
        </span>
        <span className="flex shrink-0 items-center gap-1 text-[12.5px] font-semibold text-brand">
          <span className="max-sm:hidden">{item.action}</span>
          <ArrowRight
            size={15}
            className="transition-transform group-hover:translate-x-0.5"
            aria-hidden
          />
        </span>
      </Link>
    </li>
  )
}

/** A period figure in the chart's header, with how it moved. */
function PeriodFigure({
  label,
  value,
  delta,
  note,
}: {
  label: string
  value: string
  delta?: number
  note?: string
}) {
  return (
    <div className="min-w-0">
      <p className="text-[12px] font-medium text-ink-2">{label}</p>
      <p className="font-display tnum mt-0.5 text-[16px] leading-tight font-bold wrap-anywhere text-ink sm:text-[22px]">
        {value}
      </p>
      <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted">
        {delta !== undefined ? <DeltaPill delta={delta} /> : null}
        {note}
      </p>
    </div>
  )
}

export function Dashboard() {
  const navigate = useNavigate()
  const fmt = useFormat()
  const products = useStore((s) => s.products)
  const customers = useStore((s) => s.customers)
  const sales = useStore((s) => s.sales)
  const payments = useStore((s) => s.payments)
  const dueDay = useStore((s) => s.settings.collectionDay)
  const vault = useStore((s) => s.vault)
  const storeName = useStore((s) => s.settings.storeName)
  const loadDemoData = useStore((s) => s.loadDemoData)

  const [range, setRange] = useState<RangeKey>('30')
  const [saleOpen, setSaleOpen] = useState<Settlement | null>(null)
  const days = Number(range)

  const accounts = useMemo(
    () => buildAccounts(customers, sales, payments, { dueDay }),
    [customers, sales, payments, dueDay],
  )

  const view = useMemo(() => {
    const now = new Date()
    const currentFrom = startOfDay(addDays(now, -(days - 1)))
    const previousFrom = startOfDay(addDays(now, -(days * 2 - 1)))
    const previousTo = addDays(currentFrom, -1)
    previousTo.setHours(23, 59, 59, 999)

    const current = salesBetween(sales, currentFrom, now)
    const previous = salesBetween(sales, previousFrom, previousTo)
    const currentPayments = paymentsBetween(payments, currentFrom, now)
    const previousPayments = paymentsBetween(payments, previousFrom, previousTo)

    return {
      current: totals(current),
      previous: totals(previous),
      collected: currentPayments.reduce((sum, p) => sum + p.amount, 0),
      collectedBefore: previousPayments.reduce((sum, p) => sum + p.amount, 0),
      trend: seriesByDay(current, currentPayments, lastNDays(days, now)),
      best: productPerformance(current).slice(0, 6),
    }
  }, [sales, payments, days])

  const today = useMemo(() => {
    const now = new Date()
    const from = startOfDay(now)
    const collected = paymentsBetween(payments, from, now)
    return {
      sold: totals(salesBetween(sales, from, now)),
      collected: collected.reduce((sum, p) => sum + p.amount, 0),
      payments: collected.length,
      date: now.toLocaleDateString(fmt.locale, { weekday: 'long', month: 'long', day: 'numeric' }),
    }
  }, [sales, payments, fmt.locale])

  const credit = useMemo(() => {
    const owing = [...accounts.values()].filter((a) => a.balance > 0)
    return {
      outstanding: owing.reduce((sum, a) => sum + a.balance, 0),
      owingCount: owing.length,
      overdue: owing.filter((a) => ageBucket(a.daysOutstanding) === 'overdue'),
      biggest: [...owing].sort((a, b) => b.balance - a.balance).slice(0, 5),
    }
  }, [accounts])

  const parking = useMemo(() => {
    const list = [...accounts.values()]
    return {
      summary: parkingSummary(list),
      behind: list.filter((a) => a.parkingActive && a.parkingBehind > 0),
    }
  }, [accounts])

  const stock = useMemo(() => inventoryValue(products), [products])
  const needsRestock = useMemo(() => lowStock(products), [products])
  const soldOut = needsRestock.filter((p) => p.stock <= 0).length
  const recent = useMemo(() => sales.slice(0, 6), [sales])
  const nameOf = (id: string | null) => customers.find((c) => c.id === id)?.name
  const { current, previous } = view

  // The to-do list: what is owed too long, parking behind, shelves running out.
  const attention: Attention[] = []
  if (credit.overdue.length > 0) {
    attention.push({
      key: 'overdue',
      tone: 'critical',
      icon: <AlertTriangle size={17} aria-hidden />,
      title: `${plural(credit.overdue.length, 'customer')} owing for over a month`,
      detail: `${fmt.money(credit.overdue.reduce((s, a) => s + a.balance, 0))} still unpaid`,
      action: 'See who owes',
      to: '/credit?filter=overdue',
    })
  }
  if (parking.behind.length > 0) {
    attention.push({
      key: 'parking',
      tone: 'warning',
      icon: <CarFront size={17} aria-hidden />,
      title: `${plural(parking.behind.length, 'parker')} behind on the monthly fee`,
      detail: `${fmt.money(parking.behind.reduce((s, a) => s + a.parkingOwed, 0))} unpaid, already counted in what they owe`,
      action: 'Collect parking',
      to: '/parking?filter=behind',
    })
  }
  if (needsRestock.length > 0) {
    attention.push({
      key: 'restock',
      tone: 'warning',
      icon: <Boxes size={17} aria-hidden />,
      title: `${plural(needsRestock.length, 'product')} running low`,
      detail:
        soldOut > 0
          ? `${soldOut} already out of stock`
          : 'At or below the reorder level',
      action: 'See what to buy',
      to: '/inventory?filter=low',
    })
  }

  if (products.length === 0 && customers.length === 0) {
    return (
      <>
        <PageHeader
          eyebrow="Maligayang pagdating"
          title={`Welcome to ${storeName}`}
          subtitle="Nothing here yet. Start with what you sell, then add the customers who buy on credit."
        />
        <Card>
          <CardBody className="flex flex-col items-center gap-5 py-12 text-center">
            <span className="grid size-12 place-items-center rounded-full bg-sign-soft text-brand">
              <Boxes size={22} aria-hidden />
            </span>
            <div>
              <p className="font-display text-[17px] font-bold text-ink">Set up your store</p>
              <p className="mx-auto mt-1.5 max-w-md text-[13px] leading-relaxed text-ink-2">
                Add the products on your shelves and the customers who buy on credit. This page
                then tracks what you are owed, what is running out, and how the store is doing.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button variant="primary" onClick={() => navigate('/inventory')}>
                <Boxes size={16} aria-hidden />
                Add products
              </Button>
              <Button onClick={() => navigate('/credit')}>
                <NotebookPen size={15} aria-hidden />
                Add customers
              </Button>
              <Button
                onClick={() => {
                  loadDemoData()
                  toast.success('Demo store loaded.')
                }}
              >
                Load demo data
              </Button>
            </div>
            <p className="text-[12px] text-muted">
              Demo data is a sample store you can clear again from Settings.
            </p>
          </CardBody>
        </Card>
      </>
    )
  }

  return (
    <>
      {/* Today at the counter: the shop front, what came in today, and the
          two things done most, selling for cash and selling on credit. */}
      <section className="overflow-hidden rounded-3xl border border-(--edge) bg-surface shadow-(--shadow-card)">
        <div className="awning" aria-hidden />
        <div className="flex flex-col gap-5 px-4 pt-3 pb-5 sm:px-6 sm:pb-6 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-semibold text-brand">
              {greeting()}! <span className="font-normal text-ink-2">· {today.date}</span>
            </p>
            <h1 className="mt-1 text-[26px] leading-tight font-bold wrap-anywhere text-ink sm:text-[32px]">
              {storeName}
            </h1>
            <p className="mt-1 text-[13.5px] text-ink-2">
              Today at the counter <span className="text-muted">· Ngayong araw</span>
            </p>
            <dl className="mt-4 grid max-w-2xl grid-cols-3 gap-2 sm:gap-3">
              <TodayFigure
                label="Sales today"
                value={fmt.money(today.sold.revenue)}
                note={plural(today.sold.sales, 'sale')}
              />
              <TodayFigure
                label="Collected"
                value={fmt.money(today.collected)}
                note={plural(today.payments, 'payment')}
              />
              <TodayFigure
                label="Sold on credit"
                value={fmt.money(today.sold.creditRevenue)}
                note="to collect later"
              />
            </dl>
          </div>
          <div className="grid grid-cols-2 gap-2 lg:w-52 lg:grid-cols-1">
            <Button
              variant="primary"
              size="lg"
              onClick={() => setSaleOpen('cash')}
              className="justify-center"
            >
              <Plus size={18} strokeWidth={2.4} aria-hidden />
              Record sale
            </Button>
            <Button size="lg" onClick={() => setSaleOpen('credit')} className="justify-center">
              <NotebookPen size={17} aria-hidden />
              Credit sale
            </Button>
          </div>
        </div>
      </section>

      {/* Where the store stands right now, whatever the period below says. */}
      <div className="mt-4 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatTile
          label="Owed to you"
          value={fmt.money(credit.outstanding)}
          deltaLabel={`${plural(credit.owingCount, 'customer')} on the listahan`}
          icon={<NotebookPen size={16} aria-hidden />}
          to="/credit"
        />
        <StatTile
          label="In the vault"
          value={fmt.money(vaultBalance(vault))}
          deltaLabel="cash in the drawer"
          icon={<Wallet size={16} aria-hidden />}
          to="/sales"
        />
        <StatTile
          label="Stock value"
          value={fmt.money(stock.atCost)}
          deltaLabel={`${fmt.number(stock.units)} items on the shelf`}
          icon={<Boxes size={16} aria-hidden />}
          to="/inventory"
        />
        <StatTile
          label="Parking each month"
          value={fmt.money(parking.summary.monthlyExpected)}
          deltaLabel={
            parking.summary.unpaid > 0
              ? `${fmt.money(parking.summary.unpaid)} unpaid`
              : `${parking.summary.activeParkers} paying monthly`
          }
          icon={<CarFront size={16} aria-hidden />}
          to="/parking"
        />
      </div>

      <Card className="mt-4">
        <CardHeader
          title="Needs attention"
          subtitle={attention.length === 0 ? 'Kailangang asikasuhin' : `Kailangang asikasuhin · ${plural(attention.length, 'thing')}`}
        />
        {attention.length === 0 ? (
          <p className="flex items-center gap-2.5 px-5 py-4 text-[13px] text-ink-2">
            <CheckCircle2 size={18} style={{ color: 'var(--status-good)' }} aria-hidden />
            All clear. Nobody is overdue, parking is paid up, and the shelves are stocked.
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {attention.map((item) => (
              <AttentionRow key={item.key} item={item} />
            ))}
          </ul>
        )}
      </Card>

      <div className="mt-8 mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[20px] leading-tight font-bold text-ink">How the store is doing</h2>
          <p className="mt-1 text-[13px] text-ink-2">
            The last {days} days, compared with the {days} days before.
          </p>
        </div>
        <SegmentedControl
          ariaLabel="Period"
          value={range}
          onChange={setRange}
          segments={[
            { value: '7', label: '7 days' },
            { value: '30', label: '30 days' },
            { value: '60', label: '60 days' },
          ]}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Sales and collections" subtitle={`Daily totals over the last ${days} days`} />
          <CardBody>
            <div className="mb-5 grid grid-cols-3 gap-3 border-b border-line pb-5">
              <PeriodFigure
                label="Sales"
                value={fmt.money(current.revenue)}
                delta={pctChange(current.revenue, previous.revenue)}
                note={plural(current.sales, 'sale')}
              />
              <PeriodFigure
                label="Profit"
                value={fmt.money(current.profit)}
                delta={pctChange(current.profit, previous.profit)}
                note={
                  current.revenue > 0
                    ? `${((current.profit / current.revenue) * 100).toFixed(0)}% margin`
                    : undefined
                }
              />
              <PeriodFigure
                label="Collected"
                value={fmt.money(view.collected)}
                delta={pctChange(view.collected, view.collectedBefore)}
              />
            </div>
            <TrendChart
              data={view.trend}
              locale={fmt.locale}
              series={[
                { key: 'revenue', name: 'Sales', slot: 1 },
                { key: 'collected', name: 'Payments collected', slot: 2 },
              ]}
              formatValue={fmt.money}
              formatTick={(v) => fmt.compactMoney(v)}
              height={260}
            />
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            title="Best sellers"
            subtitle={`What moved most in ${days} days`}
            action={
              <Link to="/reports" className="text-[12.5px] font-semibold text-brand hover:underline">
                Reports
              </Link>
            }
          />
          <CardBody>
            <BarList
              rows={view.best.map((p) => ({
                id: p.productId,
                label: p.name,
                value: p.revenue,
                meta: `${fmt.number(p.units)} sold`,
              }))}
              formatValue={fmt.money}
              onSelect={(id) => navigate(`/inventory?focus=${id}`)}
              emptyMessage="No sales in this period yet."
            />
          </CardBody>
        </Card>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader
            title="Recent sales"
            subtitle="The latest from the counter"
            action={
              <Link to="/sales" className="text-[12.5px] font-semibold text-brand hover:underline">
                All sales
              </Link>
            }
          />
          {recent.length === 0 ? (
            <EmptyState
              title="No sales recorded yet"
              message="Recording a sale is optional, but it keeps stock and reports accurate."
              icon={<Banknote size={20} aria-hidden />}
              action={
                <Button variant="primary" size="sm" onClick={() => setSaleOpen('cash')}>
                  Record a sale
                </Button>
              }
            />
          ) : (
            <ul className="divide-y divide-line">
              {recent.map((sale) => (
                <SaleListItem
                  key={sale.id}
                  sale={sale}
                  customerName={nameOf(sale.customerId)}
                  showDate
                  onOpen={() => navigate(`/sales?open=${sale.id}`)}
                />
              ))}
            </ul>
          )}
        </Card>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader
              title="Largest balances"
              subtitle="Who owes the most"
              action={
                <Link to="/credit" className="text-[12.5px] font-semibold text-brand hover:underline">
                  Credit
                </Link>
              }
            />
            <CardBody>
              <BarList
                rows={credit.biggest.map((a) => ({
                  id: a.customerId,
                  label: a.name,
                  value: a.balance,
                  meta: a.daysOutstanding > 0 ? plural(a.daysOutstanding, 'day') : 'just today',
                }))}
                formatValue={fmt.money}
                onSelect={(id) => navigate(`/credit?customer=${id}`)}
                emptyMessage="Nobody owes anything. Everyone is settled."
              />
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              title="Running low"
              subtitle="What needs restocking"
              action={
                <Link
                  to="/inventory?filter=low"
                  className="text-[12.5px] font-semibold text-brand hover:underline"
                >
                  Inventory
                </Link>
              }
            />
            {needsRestock.length === 0 ? (
              <EmptyState
                title="Everything is stocked"
                message="No product is at or below its reorder level."
                icon={<Boxes size={20} aria-hidden />}
              />
            ) : (
              <ul className="divide-y divide-line">
                {needsRestock.slice(0, 5).map((p) => (
                  <li key={p.id}>
                    <button
                      onClick={() => navigate(`/inventory?focus=${p.id}`)}
                      className="flex w-full items-center justify-between gap-3 px-5 py-2.5 text-left transition-colors hover:bg-surface-2"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-[13px] font-medium text-ink">{p.name}</span>
                        <span className="block text-[11.5px] text-muted">
                          {p.stock} {p.unit} left · reorder at {p.reorderLevel}
                        </span>
                      </span>
                      <StockBadge level={stockLevel(p)} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      <RecordSaleModal
        open={saleOpen !== null}
        presetSettlement={saleOpen ?? 'cash'}
        onClose={() => setSaleOpen(null)}
      />
    </>
  )
}
