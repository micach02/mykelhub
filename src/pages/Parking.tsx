import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  Banknote,
  CarFront,
  Check,
  CircleSlash,
  Download,
  Pencil,
  Play,
  Plus,
  X,
} from 'lucide-react'
import { PageHeader } from '../components/ui/PageHeader'
import { localName } from '../components/layout/nav'
import { Card, CardHeader } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { SearchInput } from '../components/ui/SearchInput'
import { SegmentedControl } from '../components/ui/SegmentedControl'
import { Badge } from '../components/ui/Badge'
import { Avatar } from '../components/ui/Avatar'
import { Menu } from '../components/ui/Menu'
import { EmptyState } from '../components/ui/EmptyState'
import { StatTile } from '../components/ui/StatTile'
import { ConfirmDialog } from '../components/ui/Modal'
import { toast } from '../components/ui/Toast'
import { ParkingPlanModal } from '../components/parking/ParkingPlanModal'
import { PaymentModal } from '../components/credit/PaymentModal'
import { PaymentReceiptModal } from '../components/credit/PaymentReceiptModal'
import { useStore } from '../store/useStore'
import { useFormat } from '../lib/useFormat'
import {
  buildAccounts,
  parkingMonths,
  parkingSummary,
  paymentsBetween,
  type Account,
  type MonthStanding,
  type ParkingMonth,
} from '../lib/analytics'
import { cn, downloadCsv, ordinal, plural, startOfDay } from '../lib/utils'
import { paymentMethodLabel } from '../lib/labels'
import type { Customer, Payment } from '../types'

type Filter = 'all' | 'behind' | 'stopped'

const STANDING: Record<MonthStanding, { label: string; className: string; style?: CSSProperties }> = {
  paid: {
    label: 'Paid',
    className: 'text-white',
    style: { background: 'var(--status-good)' },
  },
  part: {
    label: 'Part paid',
    className: 'text-ink',
    style: {
      background:
        'linear-gradient(135deg, var(--status-warning) 0 50%, color-mix(in srgb, var(--status-warning) 22%, transparent) 50%)',
    },
  },
  unpaid: {
    label: 'Unpaid',
    className: 'text-critical',
    style: {
      background: 'color-mix(in srgb, var(--status-critical) 14%, transparent)',
      boxShadow: 'inset 0 0 0 1.5px color-mix(in srgb, var(--status-critical) 55%, transparent)',
    },
  },
  upcoming: {
    label: 'Not yet due',
    className: 'border-[1.5px] border-dashed border-line-strong text-muted',
  },
}

/**
 * One month of the fee as a little square: filled green when paid, half
 * filled when part paid, ringed red when unpaid, dashed when not yet due.
 * The mark inside and the word on hover carry the meaning, not the colour.
 */
function MonthChip({ month, locale }: { month: ParkingMonth; locale: string }) {
  const look = STANDING[month.standing]
  const name = month.month.toLocaleDateString(locale, { month: 'short' })
  const full = month.month.toLocaleDateString(locale, { month: 'long', year: 'numeric' })
  return (
    <li className="flex flex-col items-center gap-1" title={`${full}: ${look.label}`}>
      <span
        className={cn('grid size-8 place-items-center rounded-lg text-[12px] font-bold', look.className)}
        style={look.style}
      >
        {month.standing === 'paid' ? (
          <Check size={15} strokeWidth={3} aria-hidden />
        ) : month.standing === 'unpaid' ? (
          <X size={15} strokeWidth={3} aria-hidden />
        ) : month.standing === 'part' ? (
          '½'
        ) : (
          '·'
        )}
      </span>
      <span className="text-[10.5px] font-medium text-muted">{name}</span>
      <span className="sr-only">
        {full}: {look.label}
      </span>
    </li>
  )
}

export function Parking() {
  const fmt = useFormat()
  const [params, setParams] = useSearchParams()
  const customers = useStore((s) => s.customers)
  const sales = useStore((s) => s.sales)
  const payments = useStore((s) => s.payments)
  const dueDay = useStore((s) => s.settings.collectionDay)
  const stopParking = useStore((s) => s.stopParking)
  const resumeParking = useStore((s) => s.resumeParking)
  const clearParkingPlan = useStore((s) => s.clearParkingPlan)

  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [planFor, setPlanFor] = useState<Customer | 'any' | null>(null)
  const [payFor, setPayFor] = useState<Account | null>(null)
  const [receiptFor, setReceiptFor] = useState<Payment | null>(null)
  const [pendingStop, setPendingStop] = useState<Customer | null>(null)
  const [pendingClear, setPendingClear] = useState<Customer | null>(null)

  // The dashboard's to-do list links straight to whoever is behind.
  useEffect(() => {
    const wanted = params.get('filter')
    if (!wanted) return
    if (wanted === 'behind' || wanted === 'stopped' || wanted === 'all') setFilter(wanted)
    setParams({}, { replace: true })
  }, [params, setParams])

  const accounts = useMemo(
    () => buildAccounts(customers, sales, payments, { dueDay }),
    [customers, sales, payments, dueDay],
  )

  const parkers = useMemo(
    () => customers.filter((c) => accounts.get(c.id)?.parks),
    [customers, accounts],
  )

  const summary = useMemo(
    () => parkingSummary([...accounts.values()]),
    [accounts],
  )

  /** Payments are one stream, so "collected" here is everything taken in. */
  const collectedThisMonth = useMemo(() => {
    const now = new Date()
    const monthStart = startOfDay(new Date(now.getFullYear(), now.getMonth(), 1))
    return paymentsBetween(payments, monthStart, now).reduce((s, p) => s + p.amount, 0)
  }, [payments])

  const counts = useMemo(() => {
    const list = parkers.map((c) => accounts.get(c.id)!)
    return {
      all: list.length,
      behind: list.filter((a) => a.parkingBehind > 0).length,
      stopped: list.filter((a) => !a.parkingActive).length,
    }
  }, [parkers, accounts])

  /** The last six months of each parker's fee, for the strip on their card. */
  const strips = useMemo(
    () =>
      new Map(
        parkers.map((c) => [c.id, parkingMonths(c, sales, payments, { dueDay })] as const),
      ),
    [parkers, sales, payments, dueDay],
  )

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    return parkers
      .filter((c) => {
        const a = accounts.get(c.id)!
        if (filter === 'behind' && a.parkingBehind === 0) return false
        if (filter === 'stopped' && a.parkingActive) return false
        if (!q) return true
        return c.name.toLowerCase().includes(q) || c.phone.includes(q)
      })
      .sort((a, b) => {
        const accA = accounts.get(a.id)!
        const accB = accounts.get(b.id)!
        return accB.parkingOwed - accA.parkingOwed || a.name.localeCompare(b.name)
      })
  }, [parkers, accounts, query, filter])

  /** Recent payments from anyone who parks, newest first. */
  const recentPayments = useMemo(() => {
    const parkerIds = new Set(parkers.map((c) => c.id))
    return payments.filter((p) => parkerIds.has(p.customerId)).slice(0, 12)
  }, [payments, parkers])

  const monthLabel = (d: Date | null) =>
    d ? d.toLocaleDateString(fmt.locale, { month: 'short', year: 'numeric' }) : 'Nothing yet'

  const nameOf = (id: string) => customers.find((c) => c.id === id)?.name ?? 'Unknown'

  function exportCsv() {
    downloadCsv(
      `mykelhub-parking-${new Date().toISOString().slice(0, 10)}.csv`,
      rows.map((c) => {
        const a = accounts.get(c.id)!
        return {
          Name: c.name,
          'Monthly fee': a.parkingRate,
          'Months billed': a.parkingBilled,
          'Months paid': a.parkingCovered,
          'Months behind': a.parkingBehind,
          'Paid through': a.parkingPaidThrough ? monthLabel(a.parkingPaidThrough) : '',
          'Parking owed': Math.round(a.parkingOwed * 100) / 100,
          'Total owed': Math.round(a.balance * 100) / 100,
          Status: a.parkingActive ? 'active' : 'stopped',
        }
      }),
    )
    toast.success(`Exported ${plural(rows.length, 'parker')}.`)
  }

  if (parkers.length === 0) {
    return (
      <>
        <PageHeader
          eyebrow={localName('/parking')}
          title="Parking"
          subtitle={`A monthly fee, due on the ${ordinal(dueDay)} of each month. Unpaid months join what they owe you.`}
          actions={
            <Button variant="primary" onClick={() => setPlanFor('any')}>
              <Plus size={16} aria-hidden />
              Add parking fee
            </Button>
          }
        />
        <Card>
          <EmptyState
            title="Nobody is on a parking fee yet"
            message={
              customers.length === 0
                ? 'Add a customer on the Credit page first, then put them on a monthly parking fee here.'
                : 'Pick a customer and set their monthly fee. It is added to what they owe at the start of every month, and unpaid months show up on their credit balance.'
            }
            icon={<CarFront size={20} aria-hidden />}
            action={
              customers.length > 0 ? (
                <Button variant="primary" size="sm" onClick={() => setPlanFor('any')}>
                  <Plus size={15} aria-hidden />
                  Add parking fee
                </Button>
              ) : undefined
            }
          />
        </Card>
        <ParkingPlanModal open={planFor !== null} onClose={() => setPlanFor(null)} />
      </>
    )
  }

  return (
    <>
      <PageHeader
        eyebrow={localName('/parking')}
        title="Parking"
        subtitle={`A monthly fee, due on the ${ordinal(dueDay)} of each month. Unpaid months join what they owe you.`}
        actions={
          <>
            <Menu
              variant="button"
              label="More parking actions"
              items={[
                {
                  label: 'Export the list (CSV)',
                  icon: <Download size={15} />,
                  onSelect: exportCsv,
                  disabled: rows.length === 0,
                },
              ]}
            />
            <Button variant="primary" onClick={() => setPlanFor('any')}>
              <Plus size={16} aria-hidden />
              Add parking fee
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatTile
          label="Expected each month"
          value={fmt.money(summary.monthlyExpected)}
          deltaLabel={`${summary.activeParkers} paying monthly`}
          icon={<CarFront size={16} aria-hidden />}
        />
        <StatTile
          label="Unpaid parking"
          value={fmt.money(summary.unpaid)}
          deltaLabel={
            summary.behindCount === 0
              ? 'everyone is up to date'
              : `${summary.behindCount} behind, already on their credit`
          }
        />
        <StatTile
          label="Collected this month"
          value={fmt.money(collectedThisMonth)}
          deltaLabel="all payments, parking and goods"
          icon={<Banknote size={16} aria-hidden />}
        />
        <StatTile
          label="On a parking fee"
          value={fmt.number(parkers.length)}
          deltaLabel={`${parkers.length - summary.activeParkers} stopped`}
        />
      </div>

      <div className="mt-6 mb-3 flex flex-col gap-3 lg:flex-row lg:items-center">
        <SearchInput
          value={query}
          onChange={setQuery}
          placeholder="Search a name"
          className="lg:max-w-xs lg:flex-1"
        />
        <SegmentedControl
          ariaLabel="Filter"
          value={filter}
          onChange={setFilter}
          size="sm"
          segments={[
            { value: 'all', label: 'All', count: counts.all },
            { value: 'behind', label: 'Behind', count: counts.behind },
            { value: 'stopped', label: 'Stopped', count: counts.stopped },
          ]}
        />
        {/* What the squares on each card mean. */}
        <ul className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-muted lg:ml-auto">
          {(['paid', 'part', 'unpaid', 'upcoming'] as const).map((standing) => (
            <li key={standing} className="flex items-center gap-1.5">
              <span
                className={cn('size-3 rounded-[4px]', STANDING[standing].className)}
                style={STANDING[standing].style}
                aria-hidden
              />
              {STANDING[standing].label}
            </li>
          ))}
        </ul>
      </div>

      {rows.length === 0 ? (
        <Card>
          <EmptyState
            title="No matches"
            message="Try a different filter, or clear the search."
            icon={<CarFront size={20} aria-hidden />}
            action={
              <Button
                size="sm"
                onClick={() => {
                  setQuery('')
                  setFilter('all')
                }}
              >
                Show all
              </Button>
            }
          />
        </Card>
      ) : (
        // One card per parker: who, the fee, six months at a glance, and what
        // is owed, with collecting the money right there.
        <ul className="grid grid-cols-1 gap-3 sm:gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {rows.map((c) => {
            const a = accounts.get(c.id)!
            const strip = strips.get(c.id) ?? []
            return (
              <li
                key={c.id}
                className="flex flex-col rounded-3xl border border-(--edge) bg-surface shadow-(--shadow-card)"
              >
                <div className="flex items-start gap-3 p-4 pb-3">
                  <Avatar name={c.name} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[15px] font-semibold text-ink">{c.name}</p>
                    <p className="text-[12px] text-muted">
                      <span className="tnum font-medium text-ink-2">{fmt.money(a.parkingRate)}</span> a
                      month
                    </p>
                    {c.phone ? <p className="tnum truncate text-[11.5px] text-muted">{c.phone}</p> : null}
                  </div>
                  {!a.parkingActive ? (
                    <Badge tone="neutral">Stopped</Badge>
                  ) : a.parkingBehind === 0 && a.parkingAhead > 0 ? (
                    <Badge tone="good">Paid ahead</Badge>
                  ) : a.parkingBehind === 0 ? (
                    <Badge tone="good">Up to date</Badge>
                  ) : (
                    <Badge tone={a.parkingBehind >= 2 ? 'critical' : 'warning'}>
                      {a.parkingBehind} month{a.parkingBehind === 1 ? '' : 's'} behind
                    </Badge>
                  )}
                </div>

                <div className="px-4 pb-4">
                  <ol
                    className="flex flex-wrap gap-2"
                    aria-label="The last six months, and any paid ahead"
                  >
                    {strip.map((m) => (
                      <MonthChip key={m.month.toISOString()} month={m} locale={fmt.locale} />
                    ))}
                  </ol>
                  <p className="mt-2 text-[11.5px] text-muted">
                    Paid through {monthLabel(a.parkingPaidThrough)} · {a.parkingCovered} of{' '}
                    {plural(a.parkingBilled, 'month')} paid
                  </p>
                </div>

                <div className="mt-auto flex items-center justify-between gap-3 border-t border-line px-4 py-3">
                  <div className="min-w-0">
                    <p className="text-[11.5px] text-muted">Parking owed</p>
                    <p
                      className={cn(
                        'tnum text-[17px] leading-tight font-bold',
                        a.parkingOwed > 0 ? 'text-ink' : 'text-ink-2',
                      )}
                    >
                      {a.parkingOwed > 0 ? fmt.money(a.parkingOwed) : 'Paid up'}
                    </p>
                    {a.goodsOwed > 0 ? (
                      <p className="truncate text-[11px] text-muted">
                        plus {fmt.money(a.goodsOwed)} goods on credit
                      </p>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      size="sm"
                      variant={a.parkingOwed > 0 ? 'primary' : 'secondary'}
                      // With nothing owed, someone still parking can pay ahead.
                      disabled={a.balance <= 0 && !a.parkingActive}
                      onClick={() => setPayFor(a)}
                    >
                      <Banknote size={14} aria-hidden />
                      {a.balance > 0 ? 'Collect' : 'Pay ahead'}
                    </Button>
                    <Menu
                      label={`More for ${c.name}`}
                      items={[
                        {
                          label: 'Edit the fee',
                          icon: <Pencil size={15} />,
                          onSelect: () => setPlanFor(c),
                        },
                        a.parkingActive
                          ? {
                              label: 'Stop charging',
                              icon: <CircleSlash size={15} />,
                              onSelect: () => setPendingStop(c),
                            }
                          : {
                              label: 'Resume charging',
                              icon: <Play size={15} />,
                              onSelect: () => {
                                resumeParking(c.id)
                                toast.info(`${c.name} is parking again. The fee resumes.`)
                              },
                            },
                        {
                          label: 'Remove parking fee',
                          icon: <X size={15} />,
                          danger: true,
                          onSelect: () => setPendingClear(c),
                        },
                      ]}
                    />
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      <Card className="mt-4">
        <CardHeader
          title="Recent payments"
          subtitle="From people who park. Collected here, a payment pays parking before goods."
        />
        {recentPayments.length === 0 ? (
          <EmptyState
            title="No payments yet"
            message="Record a payment when somebody settles up."
            icon={<Banknote size={20} aria-hidden />}
          />
        ) : (
          <ul className="divide-y divide-line">
            {recentPayments.map((payment) => (
              <li key={payment.id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                <Avatar name={nameOf(payment.customerId)} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-semibold text-ink">
                    {nameOf(payment.customerId)}
                  </span>
                  <span className="block truncate text-[11.5px] text-muted">
                    {fmt.date(payment.createdAt)} · {paymentMethodLabel(payment.method)}
                    {payment.note ? ` · ${payment.note}` : ''}
                  </span>
                </span>
                <span className="tnum shrink-0 text-[14px] font-bold" style={{ color: 'var(--delta-up)' }}>
                  +{fmt.money(payment.amount)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <ParkingPlanModal
        open={planFor !== null}
        customer={planFor && planFor !== 'any' ? planFor : null}
        onClose={() => setPlanFor(null)}
      />

      <PaymentModal
        open={payFor !== null}
        account={payFor ? (accounts.get(payFor.customerId) ?? payFor) : null}
        onClose={() => setPayFor(null)}
        onRecorded={setReceiptFor}
        focus="parking"
      />

      <PaymentReceiptModal
        payment={receiptFor}
        customer={
          receiptFor ? (customers.find((c) => c.id === receiptFor.customerId) ?? null) : null
        }
        onClose={() => setReceiptFor(null)}
      />

      <ConfirmDialog
        open={pendingStop !== null}
        onClose={() => setPendingStop(null)}
        onConfirm={() => {
          if (!pendingStop) return
          stopParking(pendingStop.id)
          toast.info(`${pendingStop.name} stopped parking. No new monthly fee.`)
        }}
        title="Stop charging for parking?"
        message={`${pendingStop?.name ?? ''} keeps whatever parking they still owe, but no new monthly fee will be added from now on. You can resume them later.`}
        confirmLabel="Stop charging"
      />

      <ConfirmDialog
        open={pendingClear !== null}
        onClose={() => setPendingClear(null)}
        onConfirm={() => {
          if (!pendingClear) return
          clearParkingPlan(pendingClear.id)
          toast.info(`Parking fee removed for ${pendingClear.name}.`)
        }}
        title="Remove the parking fee?"
        message={`Every parking month charged to ${pendingClear?.name ?? ''} disappears from their balance, including any still unpaid. If they simply stopped parking, use "Stop charging" instead so what they owe survives.`}
        confirmLabel="Remove parking fee"
        destructive
      />
    </>
  )
}
