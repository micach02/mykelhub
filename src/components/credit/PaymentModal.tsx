import { useEffect, useState } from 'react'
import { Modal } from '../ui/Modal'
import { Button } from '../ui/Button'
import { Field, NumberInput, TextInput } from '../ui/Field'
import { SegmentedControl } from '../ui/SegmentedControl'
import { toast } from '../ui/Toast'
import { useStore } from '../../store/useStore'
import { useFormat } from '../../lib/useFormat'
import { dayKey, plural } from '../../lib/utils'
import { monthsPaidAheadBy, paymentAllocation, type Account } from '../../lib/analytics'
import type { Payment, PaymentMethod } from '../../types'

/** Stands in for the payment being typed, to see what it would cover. */
const DRAFT_ID = 'pay_draft'

/** How many months ahead the quick picks offer. */
const AHEAD_PICKS = [1, 2, 3, 6]

/** Parking first, or everything owed oldest first. */
type PaysFor = 'parking' | 'all'

/** Keeps the time of day when it is today, so same-day entries stay ordered. */
function paidAtFor(paidOn: string): Date {
  if (paidOn === dayKey(new Date())) return new Date()
  const [y, m, d] = paidOn.split('-').map(Number)
  return new Date(y, m - 1, d, 12, 0, 0, 0)
}

const chip =
  'rounded-lg border border-line px-2.5 py-1 text-[12.5px] font-medium text-ink-2 transition-colors hover:border-brand hover:text-ink'

/**
 * Records a payment against a customer's balance. By default it clears
 * whatever they owe, oldest first, goods or parking, and for someone who
 * parks anything beyond that can pay parking ahead. A payment for parking
 * can instead pay parking first: unpaid months, then months ahead, with only
 * what is left going to goods.
 */
export function PaymentModal({
  open,
  onClose,
  account,
  onRecorded,
  focus = 'all',
}: {
  open: boolean
  onClose: () => void
  account: Account | null
  /** Fires with the saved payment, so the caller can offer a receipt. */
  onRecorded?: (payment: Payment) => void
  /** What the payment is for to begin with. The Parking page starts on parking. */
  focus?: PaysFor
}) {
  const fmt = useFormat()
  const recordPayment = useStore((s) => s.recordPayment)
  const customers = useStore((s) => s.customers)
  const sales = useStore((s) => s.sales)
  const payments = useStore((s) => s.payments)
  const dueDay = useStore((s) => s.settings.collectionDay)

  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState<PaymentMethod>('cash')
  const [paidOn, setPaidOn] = useState(dayKey(new Date()))
  const [note, setNote] = useState('')
  const [paysFor, setPaysFor] = useState<PaysFor>(focus)
  const [ahead, setAhead] = useState(true)

  useEffect(() => {
    if (!open) return
    setAmount('')
    setMethod('cash')
    setPaidOn(dayKey(new Date()))
    setNote('')
    setPaysFor(focus)
    setAhead(true)
  }, [open, account, focus])

  if (!account) return null

  const value = Math.max(0, Number(amount) || 0)
  const overpay = value > account.balance

  const customer = customers.find((c) => c.id === account.customerId) ?? null
  const canPayAhead = Boolean(customer) && account.parkingActive && account.parkingRate > 0
  // Only someone with parking to pay can put a payment toward it first.
  const offerParking = account.parks && (account.parkingActive || account.parkingOwed > 0)
  const parkingFirst = offerParking && paysFor === 'parking'

  // Everything below is worked out the way the balance will be once the
  // payment is saved, so what is shown here is what gets recorded.
  const opts = { dueDay }
  const withDraft = (flags: Pick<Payment, 'parkingAhead' | 'parkingFirst'>): Payment[] => [
    ...payments,
    {
      id: DRAFT_ID,
      customerId: account.customerId,
      amount: value,
      method,
      createdAt: paidAtFor(paidOn).toISOString(),
      ...flags,
    },
  ]

  // Paying everything owed: how many months the extra could pay ahead.
  const coverable =
    customer && !parkingFirst && canPayAhead && overpay
      ? monthsPaidAheadBy(customer, sales, withDraft({ parkingAhead: true }), DRAFT_ID, opts)
      : []
  const flags: Pick<Payment, 'parkingAhead' | 'parkingFirst'> = parkingFirst
    ? { parkingFirst: true }
    : ahead && coverable.length > 0
      ? { parkingAhead: true }
      : {}
  const aheadMonths =
    customer && value > 0 && (flags.parkingFirst || flags.parkingAhead)
      ? monthsPaidAheadBy(customer, sales, withDraft(flags), DRAFT_ID, opts)
      : []
  const aheadTotal = aheadMonths.reduce((sum, m) => sum + m.amount, 0)
  // Months paid ahead are billed with the payment, so they add to what it clears.
  const remaining = Math.max(0, account.balance + aheadTotal - value)
  // Credit already on the account counts toward the months too.
  const leftover = Math.max(0, value + account.credit - account.balance - aheadTotal)

  // Paying parking first: which months it covers, and what goes to goods.
  const settled =
    customer && parkingFirst && value > 0
      ? paymentAllocation(customer, sales, withDraft(flags), DRAFT_ID, opts)
      : []
  const monthOf = (due?: string) => {
    const d = new Date(due ?? '')
    return new Date(d.getFullYear(), d.getMonth(), 1)
  }
  const parkingPaid = settled.filter((r) => r.kind === 'parking' && r.cleared).map((r) => monthOf(r.due))
  const parkingPart = settled.find((r) => r.kind === 'parking' && !r.cleared)
  const toGoods = settled.filter((r) => r.kind === 'goods').reduce((sum, r) => sum + r.applied, 0)

  const monthName = (d: Date) =>
    d.toLocaleDateString(fmt.locale, { month: 'long', year: 'numeric' })
  const range = (months: Date[]) =>
    months.length === 0
      ? ''
      : months.length === 1
        ? monthName(months[0])
        : `${monthName(months[0])} to ${monthName(months[months.length - 1])}`

  const paidMonths = parkingFirst ? parkingPaid : aheadMonths.map((m) => m.month)
  const throughMonth =
    paidMonths.length > 0 ? monthName(paidMonths[paidMonths.length - 1]) : null

  /** What to pay for the parking owed and this many months ahead. */
  const parkingPicks = canPayAhead
    ? AHEAD_PICKS.map((months) => ({
        months,
        amount: Math.round((account.parkingOwed + months * account.parkingRate) * 100) / 100,
      }))
    : []

  /** What to pay to settle up and cover this many months ahead. */
  const settlePicks = canPayAhead
    ? AHEAD_PICKS.map((months) => ({
        months,
        amount:
          Math.round((account.balance - account.credit + months * account.parkingRate) * 100) /
          100,
      })).filter((pick) => pick.amount > 0)
    : []

  function save() {
    if (!account || value <= 0) return

    const payment = recordPayment({
      customerId: account.customerId,
      amount: value,
      method,
      note: note.trim() || undefined,
      paidAt: paidAtFor(paidOn).toISOString(),
      parkingFirst: parkingFirst || undefined,
      parkingAhead: Boolean(flags.parkingAhead) || undefined,
    })

    toast.success(
      throughMonth
        ? `${account.name} has paid parking through ${throughMonth}.`
        : parkingPart
          ? `${fmt.money(parkingPart.applied)} toward ${monthName(monthOf(parkingPart.due))} parking.`
          : remaining === 0
            ? `${account.name} is fully paid up.`
            : `${fmt.money(value)} received, ${fmt.money(remaining)} still owed.`,
    )
    onClose()
    onRecorded?.(payment)
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Record payment"
      description={`Payment from ${account.name}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={value <= 0}>
            Record {fmt.money(value)}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="rounded-2xl bg-surface-2 shadow-(--shadow-inset-sm) px-4 py-3">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-[12px] text-ink-2">Currently owes</p>
              <p className="tnum text-lg font-semibold text-ink">{fmt.money(account.balance)}</p>
            </div>
            <span className="text-muted" aria-hidden>
              &rarr;
            </span>
            <div className="text-right">
              <p className="text-[12px] text-ink-2">After payment</p>
              <p className="tnum text-lg font-semibold text-ink">{fmt.money(remaining)}</p>
            </div>
          </div>

          {account.parkingOwed > 0 ? (
            <p className="mt-2.5 border-t border-line pt-2.5 text-[12px] text-ink-2">
              That includes{' '}
              <span className="tnum font-semibold text-ink">
                {fmt.money(account.parkingOwed)}
              </span>{' '}
              of unpaid parking
              {account.parkingBehind > 0
                ? ` (${account.parkingBehind} month${account.parkingBehind === 1 ? '' : 's'})`
                : ''}
              .{parkingFirst ? null : ' Payments clear the oldest thing owed first.'}
            </p>
          ) : null}

          {parkingFirst && settled.length > 0 ? (
            <ul className="mt-2.5 flex flex-col gap-0.5 border-t border-line pt-2.5 text-[12px] text-ink-2">
              {parkingPaid.length > 0 ? (
                <li>
                  Pays parking for{' '}
                  <span className="font-semibold text-ink">{range(parkingPaid)}</span>
                  {aheadMonths.length > 0
                    ? aheadMonths.length === parkingPaid.length
                      ? ', paid ahead'
                      : `, ${aheadMonths.length} of ${plural(parkingPaid.length, 'month')} ahead`
                    : ''}
                  .
                </li>
              ) : null}
              {parkingPart ? (
                <li>
                  <span className="tnum font-semibold text-ink">
                    {fmt.money(parkingPart.applied)}
                  </span>{' '}
                  toward {monthName(monthOf(parkingPart.due))}, the rest still owed.
                </li>
              ) : null}
              {toGoods > 0.005 ? (
                <li>
                  <span className="tnum font-semibold text-ink">{fmt.money(toGoods)}</span> goes to
                  goods owed.
                </li>
              ) : null}
              {leftover > 0.005 ? (
                <li>
                  <span className="tnum font-semibold text-ink">{fmt.money(leftover)}</span> stays
                  as credit.
                </li>
              ) : null}
            </ul>
          ) : null}

          {!parkingFirst && aheadMonths.length > 0 ? (
            <p className="mt-2.5 border-t border-line pt-2.5 text-[12px] text-ink-2">
              Also pays{' '}
              <span className="font-semibold text-ink">{plural(aheadMonths.length, 'month')}</span>{' '}
              of parking ahead, {range(aheadMonths.map((m) => m.month))}
              {leftover > 0.005 ? (
                <>
                  , and{' '}
                  <span className="tnum font-semibold text-ink">{fmt.money(leftover)}</span> stays
                  as credit
                </>
              ) : null}
              .
            </p>
          ) : null}
        </div>

        {offerParking ? (
          <div>
            <p className="mb-1.5 text-[13px] font-medium text-ink-2">What is it for?</p>
            <SegmentedControl
              ariaLabel="What the payment is for"
              value={paysFor}
              onChange={setPaysFor}
              segments={[
                { value: 'parking', label: 'Parking first' },
                { value: 'all', label: 'Everything owed' },
              ]}
            />
            <p className="mt-1.5 text-[12px] text-muted">
              {parkingFirst
                ? 'Pays unpaid parking, then the next months ahead. Only what is left goes to goods.'
                : 'Clears the oldest thing owed first, goods or parking.'}
            </p>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            label="How much?"
            required
            hint={
              throughMonth
                ? `Pays parking through ${throughMonth}.`
                : !parkingFirst && overpay
                  ? 'More than owed. The extra is kept as credit.'
                  : undefined
            }
          >
            {(id) => (
              <NumberInput
                id={id}
                min={0}
                step="0.01"
                autoFocus
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
              />
            )}
          </Field>

          <Field label="Date paid" hint="Change this if they paid on an earlier day.">
            {(id) => (
              <TextInput
                id={id}
                type="date"
                max={dayKey(new Date())}
                value={paidOn}
                onChange={(e) => setPaidOn(e.target.value)}
              />
            )}
          </Field>
        </div>

        {parkingFirst ? (
          <>
            {account.parkingOwed > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                <button
                  onClick={() => setAmount(String(Math.round(account.parkingOwed * 100) / 100))}
                  className={chip}
                >
                  Parking owed, {fmt.money(account.parkingOwed)}
                </button>
              </div>
            ) : null}
            {parkingPicks.length > 0 ? (
              <div>
                <p className="mb-1.5 text-[13px] font-medium text-ink-2">
                  {account.parkingOwed > 0 ? 'Parking owed, plus months ahead' : 'Pay parking ahead'}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {parkingPicks.map((pick) => (
                    <button
                      key={pick.months}
                      onClick={() => setAmount(String(pick.amount))}
                      className={chip}
                    >
                      {plural(pick.months, 'month')}, {fmt.money(pick.amount)}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </>
        ) : (
          <>
            {account.balance > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                <button
                  onClick={() => setAmount(String(Math.round(account.balance * 100) / 100))}
                  className={chip}
                >
                  Everything, {fmt.money(account.balance)}
                </button>
              </div>
            ) : null}

            {settlePicks.length > 0 ? (
              <div>
                <p className="mb-1.5 text-[13px] font-medium text-ink-2">
                  {account.balance > 0 ? 'Settle up and pay parking ahead' : 'Pay parking ahead'}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {settlePicks.map((pick) => (
                    <button
                      key={pick.months}
                      onClick={() => {
                        setAmount(String(pick.amount))
                        setAhead(true)
                      }}
                      className={chip}
                    >
                      {plural(pick.months, 'month')}, {fmt.money(pick.amount)}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {coverable.length > 0 ? (
              <div>
                <p className="mb-1.5 text-[13px] font-medium text-ink-2">
                  The {fmt.money(value - account.balance)} over what is owed
                </p>
                <SegmentedControl
                  ariaLabel="What the extra is for"
                  value={ahead ? 'ahead' : 'credit'}
                  onChange={(next) => setAhead(next === 'ahead')}
                  segments={[
                    { value: 'ahead', label: 'Pays parking ahead' },
                    { value: 'credit', label: 'Stays as credit' },
                  ]}
                />
                {!ahead ? (
                  <p className="mt-1.5 text-[12px] text-muted">
                    Credit clears whatever comes next, goods on credit included.
                  </p>
                ) : null}
              </div>
            ) : null}
          </>
        )}

        <div>
          <p className="mb-1.5 text-[13px] font-medium text-ink-2">Paid with</p>
          <SegmentedControl
            ariaLabel="Payment method"
            value={method}
            onChange={setMethod}
            segments={[
              { value: 'cash', label: 'Cash' },
              { value: 'maya', label: 'Maya' },
              { value: 'transfer', label: 'Bank transfer' },
            ]}
          />
        </div>

        <Field label="Note">
          {(id) => (
            <TextInput
              id={id}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Optional, e.g. for March parking"
            />
          )}
        </Field>
      </div>
    </Modal>
  )
}
