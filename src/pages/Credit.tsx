import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Banknote, ChevronRight, Download, FileText, NotebookPen, Pencil, Plus, Trash2, UserPlus } from 'lucide-react'
import { PageHeader } from '../components/ui/PageHeader'
import { localName } from '../components/layout/nav'
import { Card, CardBody, CardHeader } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { SearchInput } from '../components/ui/SearchInput'
import { Select } from '../components/ui/Field'
import { SegmentedControl } from '../components/ui/SegmentedControl'
import { Table, TableWrap, Td, Th, Tr } from '../components/ui/Table'
import { Badge } from '../components/ui/Badge'
import { Avatar } from '../components/ui/Avatar'
import { Menu } from '../components/ui/Menu'
import { EmptyState } from '../components/ui/EmptyState'
import { Pagination, usePagination } from '../components/ui/Pagination'
import { StatTile } from '../components/ui/StatTile'
import { ConfirmDialog } from '../components/ui/Modal'
import { toast } from '../components/ui/Toast'
import { BarList } from '../components/charts/BarList'
import { CustomerFormModal } from '../components/credit/CustomerFormModal'
import { PaymentModal } from '../components/credit/PaymentModal'
import { PaymentReceiptModal } from '../components/credit/PaymentReceiptModal'
import { LedgerModal } from '../components/credit/LedgerModal'
import { RecordSaleModal } from '../components/sales/RecordSaleModal'
import { useStore } from '../store/useStore'
import { useFormat } from '../lib/useFormat'
import {
  AGE_LABELS,
  ageBucket,
  agingBreakdown,
  buildAccounts,
  nextParkingMonth,
  outstandingCharges,
  paymentsBetween,
  type Account,
} from '../lib/analytics'
import { downloadAllStatementsPdf } from '../lib/pdf'
import { useDocumentMeta } from '../lib/useDocumentMeta'
import { downloadCsv, plural, startOfDay } from '../lib/utils'
import type { Customer, Payment } from '../types'

type Filter = 'owing' | 'all' | 'overdue' | 'settled'
type SortKey = 'balance' | 'name' | 'age'

export function Credit() {
  const fmt = useFormat()
  const [params, setParams] = useSearchParams()
  const customers = useStore((s) => s.customers)
  const sales = useStore((s) => s.sales)
  const payments = useStore((s) => s.payments)
  const dueDay = useStore((s) => s.settings.collectionDay)
  const deleteCustomer = useStore((s) => s.deleteCustomer)

  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('owing')
  const [sort, setSort] = useState<SortKey>('balance')

  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Customer | null>(null)
  const [payingFor, setPayingFor] = useState<Account | null>(null)
  const [receiptFor, setReceiptFor] = useState<Payment | null>(null)
  const [ledgerFor, setLedgerFor] = useState<Customer | null>(null)
  /** A customer preselects the account; 'any' opens the picker unset. */
  const [chargeFor, setChargeFor] = useState<Customer | 'any' | null>(null)
  const [pendingDelete, setPendingDelete] = useState<Customer | null>(null)
  const [savingAll, setSavingAll] = useState(false)
  const meta = useDocumentMeta()

  const accounts = useMemo(
    () => buildAccounts(customers, sales, payments, { dueDay }),
    [customers, sales, payments, dueDay],
  )
  const allAccounts = useMemo(() => [...accounts.values()], [accounts])

  // Deep links: a customer from search or the dashboard, or a filter from the
  // dashboard's to-do list.
  useEffect(() => {
    const focus = params.get('customer')
    const wanted = params.get('filter')
    if (!focus && !wanted) return
    if (focus) {
      const match = customers.find((c) => c.id === focus)
      if (match) setLedgerFor(match)
    }
    if (wanted === 'overdue' || wanted === 'owing' || wanted === 'settled' || wanted === 'all') {
      setFilter(wanted)
    }
    setParams({}, { replace: true })
  }, [params, customers, setParams])

  const summary = useMemo(() => {
    const owing = allAccounts.filter((a) => a.balance > 0)
    const overdue = owing.filter((a) => ageBucket(a.daysOutstanding) === 'overdue')
    const now = new Date()
    const monthStart = startOfDay(new Date(now.getFullYear(), now.getMonth(), 1))
    return {
      outstanding: owing.reduce((sum, a) => sum + a.balance, 0),
      parkingOwed: owing.reduce((sum, a) => sum + a.parkingOwed, 0),
      owingCount: owing.length,
      overdueAmount: overdue.reduce((sum, a) => sum + a.balance, 0),
      overdueCount: overdue.length,
      collected: paymentsBetween(payments, monthStart, now).reduce((sum, p) => sum + p.amount, 0),
      biggest: [...owing].sort((a, b) => b.balance - a.balance).slice(0, 6),
    }
  }, [allAccounts, payments])

  const aging = useMemo(() => agingBreakdown(allAccounts), [allAccounts])

  const filterCounts = useMemo(() => {
    const owing = allAccounts.filter((a) => a.balance > 0)
    return {
      owing: owing.length,
      overdue: owing.filter((a) => ageBucket(a.daysOutstanding) === 'overdue').length,
      settled: allAccounts.length - owing.length,
      all: allAccounts.length,
    }
  }, [allAccounts])

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = customers.filter((c) => {
      const account = accounts.get(c.id)
      if (!account) return false
      if (filter === 'owing' && account.balance <= 0) return false
      if (filter === 'settled' && account.balance > 0) return false
      if (filter === 'overdue') {
        if (account.balance <= 0) return false
        if (ageBucket(account.daysOutstanding) !== 'overdue') return false
      }
      if (!q) return true
      return c.name.toLowerCase().includes(q) || c.phone.includes(q)
    })

    return list.sort((a, b) => {
      const accA = accounts.get(a.id)!
      const accB = accounts.get(b.id)!
      if (sort === 'name') return a.name.localeCompare(b.name)
      if (sort === 'age') return accB.daysOutstanding - accA.daysOutstanding
      return accB.balance - accA.balance
    })
  }, [customers, accounts, query, filter, sort])

  const pager = usePagination(rows, 25, [query, filter, sort])

  /**
   * One PDF holding a statement for everyone who owes something. With
   * `withAdvance`, everyone still parking is also asked for next month's fee
   * in advance, so a parker who owes nothing gets a statement for that alone.
   */
  async function downloadEveryStatement(withAdvance = false) {
    const owing = customers
      .map((c) => {
        const account = accounts.get(c.id)!
        const advance = withAdvance ? nextParkingMonth(c, sales, payments, { dueDay }) : null
        const total =
          account.balance + (advance ? advance.amount - Math.min(account.credit, advance.amount) : 0)
        return { customer: c, account, advance, total }
      })
      .filter(({ account, total }) => account && total > 0.005)
      .sort((a, b) => b.total - a.total)

    if (owing.length === 0) {
      toast.info('Nobody owes anything, so there is nothing to send out.')
      return
    }

    setSavingAll(true)
    try {
      await downloadAllStatementsPdf(
        owing.map(({ customer, account, advance }) => ({
          customer,
          account,
          outstanding: outstandingCharges(customer, sales, payments, { dueDay }),
          advance,
          meta,
        })),
      )
      toast.success(`${owing.length} statements downloaded as one PDF.`)
    } catch {
      toast.error('The statements could not be prepared.')
    } finally {
      setSavingAll(false)
    }
  }

  function exportCsv() {
    downloadCsv(
      `mykelhub-credit-${new Date().toISOString().slice(0, 10)}.csv`,
      rows.map((c) => {
        const a = accounts.get(c.id)!
        return {
          Customer: c.name,
          Mobile: c.phone,
          Balance: Math.round(a.balance * 100) / 100,
          'Goods owed': Math.round(a.goodsOwed * 100) / 100,
          'Parking owed': Math.round(a.parkingOwed * 100) / 100,
          'Total charged': Math.round(a.totalCharged * 100) / 100,
          'Total paid': Math.round(a.totalPaid * 100) / 100,
          'Days outstanding': a.daysOutstanding,
          'Last activity': a.lastActivityAt ? new Date(a.lastActivityAt).toISOString() : '',
        }
      }),
    )
    toast.success(`Exported ${rows.length} accounts.`)
  }

  if (customers.length === 0) {
    return (
      <>
        <PageHeader
          eyebrow={localName('/credit')}
          title="Credit"
          subtitle="Who owes you, how much, and for how long."
          actions={
            <Button
              variant="primary"
              onClick={() => {
                setEditing(null)
                setFormOpen(true)
              }}
            >
              <UserPlus size={16} aria-hidden />
              Add customer
            </Button>
          }
        />
        <Card>
          <EmptyState
            title="No customers on credit yet"
            message="Add the customers who buy on credit. Cash buyers do not need a record here, only the ones you have to keep track of."
            icon={<NotebookPen size={20} aria-hidden />}
            action={
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  setEditing(null)
                  setFormOpen(true)
                }}
              >
                <UserPlus size={15} aria-hidden />
                Add your first customer
              </Button>
            }
          />
        </Card>
        <CustomerFormModal
          open={formOpen}
          customer={editing}
          onClose={() => {
            setFormOpen(false)
            setEditing(null)
          }}
        />
      </>
    )
  }

  return (
    <>
      <PageHeader
        eyebrow={localName('/credit')}
        title="Credit"
        subtitle="Who owes you, how much, and for how long."
        actions={
          <>
            <Menu
              variant="button"
              label="More credit actions"
              buttonText={savingAll ? 'Preparing…' : 'More'}
              items={[
                {
                  label: 'Statements for everyone (PDF)',
                  icon: <FileText size={15} />,
                  onSelect: () => void downloadEveryStatement(),
                  disabled: savingAll,
                },
                allAccounts.some((a) => a.parkingActive) && {
                  label: 'Statements with 1 month parking in advance (PDF)',
                  icon: <FileText size={15} />,
                  onSelect: () => void downloadEveryStatement(true),
                  disabled: savingAll,
                },
                {
                  label: 'Export the list (CSV)',
                  icon: <Download size={15} />,
                  onSelect: exportCsv,
                  disabled: rows.length === 0,
                },
              ]}
            />
            <Button
              onClick={() => {
                setEditing(null)
                setFormOpen(true)
              }}
            >
              <UserPlus size={15} aria-hidden />
              Add customer
            </Button>
            <Button variant="primary" onClick={() => setChargeFor('any')}>
              <Plus size={16} aria-hidden />
              Add credit sale
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatTile
          label="Total outstanding"
          value={fmt.money(summary.outstanding)}
          deltaLabel={
            summary.parkingOwed > 0
              ? `${fmt.money(summary.parkingOwed)} of it is parking`
              : `${plural(summary.owingCount, 'customer')} ${summary.owingCount === 1 ? 'owes' : 'owe'} you`
          }
        />
        <StatTile
          label="Over a month old"
          value={fmt.money(summary.overdueAmount)}
          deltaLabel={
            summary.overdueCount === 0
              ? 'nothing overdue'
              : `${plural(summary.overdueCount, 'customer')}, still unpaid`
          }
        />
        <StatTile
          label="Collected this month"
          value={fmt.money(summary.collected)}
          deltaLabel="payments received"
        />
        <StatTile
          label="Customers on file"
          value={fmt.number(customers.length)}
          deltaLabel={`${customers.length - summary.owingCount} fully settled`}
        />
      </div>

      <Card className="mt-4">
        <CardHeader
          title="Listahan"
          subtitle="Tap a name to open their page: every charge, every payment, and the balance."
        />
        <div className="flex flex-col gap-3 border-b border-line p-4 lg:flex-row lg:items-center">
          <SearchInput
            value={query}
            onChange={setQuery}
            placeholder="Search name or number"
            className="lg:max-w-xs lg:flex-1"
          />
          <SegmentedControl
            ariaLabel="Filter accounts"
            value={filter}
            onChange={setFilter}
            size="sm"
            segments={[
              { value: 'owing', label: 'Owing', count: filterCounts.owing },
              { value: 'overdue', label: 'Overdue', count: filterCounts.overdue },
              { value: 'settled', label: 'Settled', count: filterCounts.settled },
              { value: 'all', label: 'All', count: filterCounts.all },
            ]}
          />
          <Select
            value={sort}
            onChange={(e) => setSort(e.target.value as SortKey)}
            aria-label="Sort by"
            className="w-auto min-w-36 lg:ml-auto"
          >
            <option value="balance">Largest first</option>
            <option value="age">Oldest first</option>
            <option value="name">Name (A&ndash;Z)</option>
          </Select>
        </div>

        {rows.length === 0 ? (
          <EmptyState
            title="No matches"
            message="Try a different filter, or clear the search."
            icon={<NotebookPen size={20} aria-hidden />}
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
        ) : (
          <>
            {/* On a phone: a name, how long, and how much, one tap from their page. */}
            <ul className="divide-y divide-line md:hidden">
              {pager.visible.map((c) => {
                const account = accounts.get(c.id)!
                const bucket = ageBucket(account.daysOutstanding)
                return (
                  <li key={c.id}>
                    <button
                      type="button"
                      onClick={() => setLedgerFor(c)}
                      className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-2"
                    >
                      <Avatar name={c.name} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[14px] font-semibold text-ink">{c.name}</span>
                        <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted">
                          {account.balance > 0 ? (
                            <Badge tone={bucket === 'overdue' ? 'critical' : bucket === 'fortnight' ? 'warning' : 'neutral'}>
                              {AGE_LABELS[bucket]}
                            </Badge>
                          ) : (
                            <Badge tone="good">Settled</Badge>
                          )}
                          {account.parkingOwed > 0 ? <span>incl. parking</span> : null}
                        </span>
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="tnum block text-[15px] font-bold text-ink">
                          {account.balance > 0 ? fmt.money(account.balance) : '–'}
                        </span>
                        <span className="block text-[11px] text-muted">
                          {account.lastActivityAt ? fmt.date(account.lastActivityAt) : 'No activity'}
                        </span>
                      </span>
                      <ChevronRight size={16} className="shrink-0 text-muted" aria-hidden />
                    </button>
                  </li>
                )
              })}
            </ul>

            <TableWrap className="max-md:hidden">
              <Table className="min-w-[860px]">
                <thead>
                  <tr>
                    <Th>Customer</Th>
                    <Th align="right">Balance</Th>
                    <Th>Age</Th>
                    <Th>Paid so far</Th>
                    <Th>Last activity</Th>
                    <Th align="right">Actions</Th>
                  </tr>
                </thead>
                <tbody>
                  {pager.visible.map((c) => {
                    const account = accounts.get(c.id)!
                    const bucket = ageBucket(account.daysOutstanding)
                    const paidShare =
                      account.totalCharged > 0
                        ? Math.min(account.totalPaid / account.totalCharged, 1)
                        : 1
                    return (
                      <Tr key={c.id} onClick={() => setLedgerFor(c)}>
                        <Td>
                          <span className="flex items-center gap-3">
                            <Avatar name={c.name} size="sm" />
                            <span className="min-w-0">
                              <span className="block font-semibold">{c.name}</span>
                              <span className="block text-[12px] whitespace-nowrap text-muted">
                                {c.phone || 'No number'}
                              </span>
                            </span>
                          </span>
                        </Td>
                        <Td align="right" numeric>
                          {account.balance > 0 ? (
                            <>
                              <span className="text-[14.5px] font-bold">
                                {fmt.money(account.balance)}
                              </span>
                              {account.parkingOwed > 0 && account.goodsOwed > 0 ? (
                                <span className="block text-[11px] whitespace-nowrap text-muted">
                                  {fmt.money(account.goodsOwed)} goods +{' '}
                                  {fmt.money(account.parkingOwed)} parking
                                </span>
                              ) : account.parkingOwed > 0 ? (
                                <span className="block text-[11px] text-muted">parking</span>
                              ) : null}
                            </>
                          ) : account.credit > 0 ? (
                            <span className="text-ink-2">{fmt.money(account.credit)} in credit</span>
                          ) : (
                            <span className="text-muted">&ndash;</span>
                          )}
                        </Td>
                        <Td>
                          {account.balance <= 0 ? (
                            <Badge tone="good">Settled</Badge>
                          ) : (
                            <Badge
                              tone={
                                bucket === 'overdue'
                                  ? 'critical'
                                  : bucket === 'fortnight'
                                    ? 'warning'
                                    : 'neutral'
                              }
                            >
                              {AGE_LABELS[bucket]}
                            </Badge>
                          )}
                        </Td>
                        <Td>
                          {/* How much of everything charged has come back. */}
                          <span className="block w-36">
                            <span className="tnum flex justify-between text-[12px] text-ink-2">
                              <span>{fmt.money(account.totalPaid)}</span>
                              <span className="text-muted">of {fmt.money(account.totalCharged)}</span>
                            </span>
                            <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-surface-3" aria-hidden>
                              <span
                                className="block h-full rounded-full"
                                style={{ width: `${paidShare * 100}%`, background: 'var(--status-good)' }}
                              />
                            </span>
                          </span>
                        </Td>
                        <Td className="text-ink-2">
                          {account.lastActivityAt ? fmt.date(account.lastActivityAt) : 'Never'}
                        </Td>
                        <Td align="right">
                          <span
                            className="flex items-center justify-end gap-1"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <Button
                              size="sm"
                              // Someone who parks can pay ahead with nothing owed.
                              disabled={account.balance <= 0 && !account.parkingActive}
                              onClick={() => setPayingFor(account)}
                            >
                              <Banknote size={14} aria-hidden />
                              Payment
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              title="Add credit sale"
                              aria-label={`Add credit sale for ${c.name}`}
                              onClick={() => setChargeFor(c)}
                            >
                              <Plus size={14} aria-hidden />
                              Utang
                            </Button>
                            <Menu
                              label={`More for ${c.name}`}
                              items={[
                                {
                                  label: 'Edit customer',
                                  icon: <Pencil size={15} />,
                                  onSelect: () => {
                                    setEditing(c)
                                    setFormOpen(true)
                                  },
                                },
                                {
                                  label: 'Delete customer',
                                  icon: <Trash2 size={15} />,
                                  danger: true,
                                  onSelect: () => setPendingDelete(c),
                                },
                              ]}
                            />
                          </span>
                        </Td>
                      </Tr>
                    )
                  })}
                </tbody>
              </Table>
            </TableWrap>
          </>
        )}
        <Pagination {...pager} onPage={pager.setPage} noun="customer" />
      </Card>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader title="How long it has been owed" subtitle="Balances grouped by age" />
          <CardBody>
            <BarList
              rows={aging
                .filter((a) => a.amount > 0)
                .map((a) => ({
                  id: a.bucket,
                  label: a.label,
                  value: a.amount,
                  meta: plural(a.customers, 'customer'),
                }))}
              formatValue={fmt.money}
              emptyMessage="Nothing owed right now. Everyone is settled."
            />
          </CardBody>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader title="Largest balances" subtitle="Who owes the most right now" />
          <CardBody>
            <BarList
              rows={summary.biggest.map((a) => ({
                id: a.customerId,
                label: a.name,
                value: a.balance,
                meta: a.daysOutstanding > 0 ? plural(a.daysOutstanding, 'day') : 'just today',
              }))}
              formatValue={fmt.money}
              onSelect={(id) => {
                const match = customers.find((c) => c.id === id)
                if (match) setLedgerFor(match)
              }}
              emptyMessage="Nobody owes anything right now."
            />
          </CardBody>
        </Card>
      </div>


      <CustomerFormModal
        open={formOpen}
        customer={editing}
        onClose={() => {
          setFormOpen(false)
          setEditing(null)
        }}
      />

      <PaymentModal
        open={payingFor !== null}
        account={payingFor ? (accounts.get(payingFor.customerId) ?? payingFor) : null}
        onClose={() => setPayingFor(null)}
        onRecorded={setReceiptFor}
      />

      <PaymentReceiptModal
        payment={receiptFor}
        customer={
          receiptFor ? (customers.find((c) => c.id === receiptFor.customerId) ?? null) : null
        }
        onClose={() => setReceiptFor(null)}
      />

      <RecordSaleModal
        open={chargeFor !== null}
        presetSettlement="credit"
        presetCustomerId={chargeFor && chargeFor !== 'any' ? chargeFor.id : null}
        onClose={() => setChargeFor(null)}
      />

      <LedgerModal
        customer={ledgerFor}
        account={ledgerFor ? (accounts.get(ledgerFor.id) ?? null) : null}
        onClose={() => setLedgerFor(null)}
        onAddCharge={(c) => {
          setLedgerFor(null)
          setChargeFor(c)
        }}
        onRecordPayment={(a) => {
          setLedgerFor(null)
          setPayingFor(a)
        }}
        onEdit={(c) => {
          setLedgerFor(null)
          setEditing(c)
          setFormOpen(true)
        }}
        onDelete={(c) => {
          setLedgerFor(null)
          setPendingDelete(c)
        }}
      />

      <ConfirmDialog
        open={pendingDelete !== null}
        onClose={() => setPendingDelete(null)}
        onConfirm={() => {
          if (!pendingDelete) return
          deleteCustomer(pendingDelete.id)
          toast.info(`${pendingDelete.name} removed.`)
        }}
        title="Delete this customer?"
        message={`${pendingDelete?.name ?? ''} will be removed along with their credit history and every payment recorded against it. Settle the balance first if it is still owed.`}
        confirmLabel="Delete customer"
        destructive
      />
    </>
  )
}
