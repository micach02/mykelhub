import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Ban, Banknote, Download, Plus, Trash2, Wallet } from 'lucide-react'
import { PageHeader } from '../components/ui/PageHeader'
import { localName } from '../components/layout/nav'
import { Card, CardBody, CardHeader } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { SearchInput } from '../components/ui/SearchInput'
import { SegmentedControl } from '../components/ui/SegmentedControl'
import { Menu } from '../components/ui/Menu'
import { EmptyState } from '../components/ui/EmptyState'
import { StatTile } from '../components/ui/StatTile'
import { ConfirmDialog } from '../components/ui/Modal'
import { toast } from '../components/ui/Toast'
import { RecordSaleModal } from '../components/sales/RecordSaleModal'
import { SETTLEMENT_LABEL, SaleListItem } from '../components/sales/SaleListItem'
import { VaultAdjustModal } from '../components/vault/VaultAdjustModal'
import { useStore } from '../store/useStore'
import { useFormat } from '../lib/useFormat'
import { lineLabel, totals, vaultBalance, vaultFlow } from '../lib/analytics'
import { addDays, downloadCsv, plural, startOfDay } from '../lib/utils'
import { Pagination, usePagination } from '../components/ui/Pagination'
import type { Sale, Settlement } from '../types'

type RangeKey = 'today' | '7' | '30' | '60' | 'all'

const PAGE_SIZE = 25

const RANGE_DAYS: Record<RangeKey, number | null> = {
  today: 1,
  '7': 7,
  '30': 30,
  '60': 60,
  all: null,
}

/** A day's heading in the book: Today, Yesterday, or the weekday and date. */
function dayHeading(key: string, locale: string): string {
  const [y, m, d] = key.split('-').map(Number)
  const day = new Date(y, m - 1, d)
  const today = startOfDay(new Date())
  const diff = Math.round((today.getTime() - day.getTime()) / 86_400_000)
  const date = day.toLocaleDateString(locale, { weekday: 'long', month: 'long', day: 'numeric' })
  if (diff === 0) return `Today · ${date}`
  if (diff === 1) return `Yesterday · ${date}`
  return date
}

/** The local calendar day a moment falls on, as YYYY-MM-DD. */
function dayKey(iso: string): string {
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function Sales() {
  const fmt = useFormat()
  const [params, setParams] = useSearchParams()
  const sales = useStore((s) => s.sales)
  const customers = useStore((s) => s.customers)
  const voidSale = useStore((s) => s.voidSale)
  const vault = useStore((s) => s.vault)
  const deleteVaultEntry = useStore((s) => s.deleteVaultEntry)

  const [query, setQuery] = useState('')
  const [range, setRange] = useState<RangeKey>('30')
  const [settlement, setSettlement] = useState<'all' | Settlement>('all')
  const [recordOpen, setRecordOpen] = useState(false)
  const [pendingVoid, setPendingVoid] = useState<Sale | null>(null)
  const [vaultOpen, setVaultOpen] = useState(false)
  const [pendingVaultDelete, setPendingVaultDelete] = useState<string | null>(null)

  useEffect(() => {
    const id = params.get('open')
    if (!id) return
    // Deep links from the dashboard land on the row; highlight by searching it.
    const match = sales.find((s) => s.id === id)
    if (match) setQuery(match.reference)
    setParams({}, { replace: true })
  }, [params, sales, setParams])

  const inRange = useMemo(() => {
    const days = RANGE_DAYS[range]
    const from = days === null ? null : startOfDay(addDays(new Date(), -(days - 1)))
    const q = query.trim().toLowerCase()
    const nameById = new Map(customers.map((c) => [c.id, c.name.toLowerCase()]))

    return sales.filter((sale) => {
      if (from && new Date(sale.createdAt) < from) return false
      if (!q) return true
      return (
        sale.reference.toLowerCase().includes(q) ||
        (sale.customerId ? (nameById.get(sale.customerId) ?? '').includes(q) : false) ||
        sale.items.some((i) => i.name.toLowerCase().includes(q))
      )
    })
  }, [sales, customers, query, range])

  const rows = useMemo(
    () => (settlement === 'all' ? inRange : inRange.filter((s) => s.settlement === settlement)),
    [inRange, settlement],
  )

  const settlementCounts = useMemo(() => {
    const counts = { all: inRange.length, cash: 0, maya: 0, credit: 0 }
    for (const sale of inRange) counts[sale.settlement]++
    return counts
  }, [inRange])

  /** Each day's count and takings across everything filtered, not just this page. */
  const dayTotals = useMemo(() => {
    const byDay = new Map<string, Sale[]>()
    for (const sale of rows) {
      const key = dayKey(sale.createdAt)
      const list = byDay.get(key) ?? []
      list.push(sale)
      byDay.set(key, list)
    }
    return new Map([...byDay].map(([key, list]) => [key, totals(list)]))
  }, [rows])

  // A page at a time, so a month of sales does not push the vault thousands of
  // pixels down.
  const pager = usePagination(rows, PAGE_SIZE, [query, range, settlement])

  const summary = useMemo(() => totals(rows), [rows])

  // This page's sales, in runs of one day each.
  const groups = useMemo(() => {
    const out: Array<{ key: string; sales: Sale[] }> = []
    for (const sale of pager.visible) {
      const key = dayKey(sale.createdAt)
      const last = out[out.length - 1]
      if (last && last.key === key) last.sales.push(sale)
      else out.push({ key, sales: [sale] })
    }
    return out
  }, [pager.visible])

  const cash = useMemo(() => {
    const now = new Date()
    const monthStart = startOfDay(new Date(now.getFullYear(), now.getMonth(), 1))
    return {
      balance: vaultBalance(vault),
      month: vaultFlow(vault, monthStart, now),
      recent: vault.slice(0, 8),
    }
  }, [vault])

  function exportCsv() {
    downloadCsv(
      `mykelhub-sales-${new Date().toISOString().slice(0, 10)}.csv`,
      rows.map((s) => ({
        Ref: s.reference,
        Date: new Date(s.createdAt).toISOString(),
        Items: s.items.map(lineLabel).join('; '),
        Settled: SETTLEMENT_LABEL[s.settlement],
        Customer: customers.find((c) => c.id === s.customerId)?.name ?? '',
        Amount: s.total,
        Voided: s.voided ? 'yes' : 'no',
      })),
    )
    toast.success(`Exported ${rows.length} sales.`)
  }

  return (
    <>
      <PageHeader
        eyebrow={localName('/sales')}
        title="Sales"
        subtitle="The record of what you sold. Logging cash sales is optional, but it keeps stock and reports accurate."
        actions={
          <>
            <Menu
              variant="button"
              label="More sales actions"
              items={[
                {
                  label: 'Put money in or take it out',
                  icon: <Wallet size={15} />,
                  onSelect: () => setVaultOpen(true),
                },
                {
                  label: 'Export these sales (CSV)',
                  icon: <Download size={15} />,
                  onSelect: exportCsv,
                  disabled: rows.length === 0,
                },
              ]}
            />
            <Button variant="primary" onClick={() => setRecordOpen(true)}>
              <Plus size={16} aria-hidden />
              Record sale
            </Button>
          </>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatTile
          label="Total sales"
          value={fmt.money(summary.revenue)}
          deltaLabel={plural(summary.sales, 'transaction')}
        />
        <StatTile
          label="Profit"
          value={fmt.money(summary.profit)}
          deltaLabel={`${plural(summary.units, 'item')} sold`}
        />
        <StatTile
          label="In the vault"
          value={fmt.money(cash.balance)}
          deltaLabel={`${fmt.money(cash.month.inflow)} in, ${fmt.money(cash.month.outflow)} out this month`}
        />
        <StatTile
          label="Went on credit"
          value={fmt.money(summary.creditRevenue)}
          deltaLabel="added to accounts"
        />
      </div>

      <Card>
        <div className="flex flex-col gap-3 border-b border-line p-4 xl:flex-row xl:items-center">
          <SearchInput
            value={query}
            onChange={setQuery}
            placeholder="Search ref, customer, or product"
            className="xl:max-w-xs xl:flex-1"
          />
          <SegmentedControl
            ariaLabel="Period"
            size="sm"
            value={range}
            onChange={setRange}
            segments={[
              { value: 'today', label: 'Today' },
              { value: '7', label: '7 days' },
              { value: '30', label: '30 days' },
              { value: '60', label: '60 days' },
              { value: 'all', label: 'All time' },
            ]}
          />
          <SegmentedControl
            ariaLabel="Settlement"
            size="sm"
            value={settlement}
            onChange={setSettlement}
            className="xl:ml-auto"
            segments={[
              { value: 'all', label: 'All', count: settlementCounts.all },
              { value: 'cash', label: 'Cash', count: settlementCounts.cash },
              { value: 'maya', label: 'Maya', count: settlementCounts.maya },
              { value: 'credit', label: 'Credit', count: settlementCounts.credit },
            ]}
          />
        </div>

        {rows.length === 0 ? (
          <EmptyState
            title="No sales recorded"
            message="Record a sale to keep stock accurate, or widen the filters if you expected to see something here."
            icon={<Banknote size={20} aria-hidden />}
            action={
              <Button variant="primary" size="sm" onClick={() => setRecordOpen(true)}>
                Record a sale
              </Button>
            }
          />
        ) : (
          // The day book: a heading for each day with its count and takings,
          // then that day's sales, newest first.
          <div>
            {groups.map((group) => {
              const day = dayTotals.get(group.key)
              return (
                <section key={group.key} aria-label={dayHeading(group.key, fmt.locale)}>
                  <header className="flex items-baseline justify-between gap-3 border-b border-line bg-surface-2 px-4 py-2 sm:px-5">
                    <h3 className="text-[13px] font-bold text-ink">{dayHeading(group.key, fmt.locale)}</h3>
                    {day ? (
                      <p className="tnum shrink-0 text-[12px] text-ink-2">
                        {plural(day.sales, 'sale')} ·{' '}
                        <span className="font-bold text-ink">{fmt.money(day.revenue)}</span>
                      </p>
                    ) : null}
                  </header>
                  <ul className="divide-y divide-line">
                    {group.sales.map((sale) => (
                      <SaleListItem
                        key={sale.id}
                        sale={sale}
                        customerName={customers.find((c) => c.id === sale.customerId)?.name}
                        actions={
                          sale.voided ? null : (
                            <Menu
                              label={`More for ${sale.reference}`}
                              items={[
                                {
                                  label: 'Void this sale',
                                  icon: <Ban size={15} />,
                                  danger: true,
                                  onSelect: () => setPendingVoid(sale),
                                },
                              ]}
                            />
                          )
                        }
                      />
                    ))}
                  </ul>
                </section>
              )
            })}
          </div>
        )}

        <Pagination {...pager} onPage={pager.setPage} noun="sale" />
      </Card>

      <Card className="mt-4">
        <CardHeader
          title="Vault"
          subtitle="Cash in the drawer. Cash sales and cash payments go in on their own."
          action={
            <Button size="sm" onClick={() => setVaultOpen(true)}>
              <Wallet size={14} aria-hidden />
              Adjust
            </Button>
          }
        />
        <CardBody className="border-b border-line">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-2xl bg-surface-2 shadow-(--shadow-inset-sm) px-3.5 py-3">
              <p className="text-[12px] text-ink-2">In the drawer now</p>
              <p className="tnum mt-0.5 text-[20px] font-semibold text-ink">
                {fmt.money(cash.balance)}
              </p>
            </div>
            <div className="rounded-2xl bg-surface-2 shadow-(--shadow-inset-sm) px-3.5 py-3">
              <p className="text-[12px] text-ink-2">Money in this month</p>
              <p className="tnum mt-0.5 text-[20px] font-semibold" style={{ color: 'var(--delta-up)' }}>
                {fmt.money(cash.month.inflow)}
              </p>
            </div>
            <div className="rounded-2xl bg-surface-2 shadow-(--shadow-inset-sm) px-3.5 py-3">
              <p className="text-[12px] text-ink-2">Money out this month</p>
              <p
                className="tnum mt-0.5 text-[20px] font-semibold"
                style={{ color: 'var(--status-critical)' }}
              >
                {fmt.money(cash.month.outflow)}
              </p>
            </div>
          </div>
        </CardBody>

        {cash.recent.length === 0 ? (
          <EmptyState
            title="Nothing in the vault yet"
            message="Record a cash sale, or put money in by hand to set your opening float."
            icon={<Wallet size={20} aria-hidden />}
            action={
              <Button variant="primary" size="sm" onClick={() => setVaultOpen(true)}>
                Put money in
              </Button>
            }
          />
        ) : (
          <ul className="divide-y divide-line">
            {cash.recent.map((entry) => (
              <li key={entry.id} className="flex items-center gap-3 py-3 pr-3 pl-4 sm:pl-5">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-medium text-ink">{entry.reason}</span>
                  <span className="block truncate text-[11.5px] text-muted">
                    {fmt.dateTime(entry.createdAt)}
                    {entry.reference ? ` · ${entry.reference}` : ''}
                  </span>
                </span>
                <span
                  className="tnum shrink-0 text-[14px] font-bold"
                  style={{
                    color: entry.amount >= 0 ? 'var(--delta-up)' : 'var(--status-critical)',
                  }}
                >
                  {entry.amount >= 0 ? '+' : '−'}
                  {fmt.money(Math.abs(entry.amount))}
                </span>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => setPendingVaultDelete(entry.id)}
                  aria-label="Delete this vault entry"
                  title="Delete this vault entry"
                  className="text-muted hover:text-critical"
                >
                  <Trash2 size={15} />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <VaultAdjustModal open={vaultOpen} onClose={() => setVaultOpen(false)} />

      <ConfirmDialog
        open={pendingVaultDelete !== null}
        onClose={() => setPendingVaultDelete(null)}
        onConfirm={() => {
          if (!pendingVaultDelete) return
          deleteVaultEntry(pendingVaultDelete)
          toast.info('Vault entry deleted.')
        }}
        title="Delete this vault entry?"
        message="Use this only if it was recorded by mistake. The vault balance changes by that amount."
        confirmLabel="Delete entry"
        destructive
      />

      <RecordSaleModal open={recordOpen} onClose={() => setRecordOpen(false)} />

      <ConfirmDialog
        open={pendingVoid !== null}
        onClose={() => setPendingVoid(null)}
        onConfirm={() => {
          if (!pendingVoid) return
          voidSale(pendingVoid.id)
          toast.info(`${pendingVoid.reference} voided. Stock returned.`)
        }}
        title="Void this sale?"
        message={
          pendingVoid?.settlement === 'credit'
            ? `${pendingVoid.reference} will be cancelled, the items put back on the shelf, and the amount taken off the customer's balance.`
            : `${pendingVoid?.reference ?? ''} will be cancelled and the items put back on the shelf.`
        }
        confirmLabel="Void sale"
        destructive
      />
    </>
  )
}
