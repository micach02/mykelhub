import { useEffect, useState } from 'react'
import { Modal } from '../ui/Modal'
import { Button } from '../ui/Button'
import { Field, NumberInput, TextInput } from '../ui/Field'
import { SegmentedControl } from '../ui/SegmentedControl'
import { toast } from '../ui/Toast'
import { useStore } from '../../store/useStore'
import { useFormat } from '../../lib/useFormat'
import { dayKey, plural } from '../../lib/utils'
import { monthsPaidAheadBy, type Account } from '../../lib/analytics'
import type { Payment, PaymentMethod } from '../../types'

/** Stands in for the payment being typed, to see what it would cover. */
const DRAFT_ID = 'pay_draft'

/** How many months ahead the quick picks offer. */
const AHEAD_PICKS = [1, 2, 3, 6]

/** Keeps the time of day when it is today, so same-day entries stay ordered. */
function paidAtFor(paidOn: string): Date {
  if (paidOn === dayKey(new Date())) return new Date()
  const [y, m, d] = paidOn.split('-').map(Number)
  return new Date(y, m - 1, d, 12, 0, 0, 0)
}

/**
 * Records a payment against a customer's balance. One payment clears whatever
 * they owe, oldest first, whether that was goods or parking. For someone who
 * parks, anything beyond that can pay parking ahead, in whole months.
 */
export function PaymentModal({
  open,
  onClose,
  account,
  onRecorded,
}: {
  open: boolean
  onClose: () => void
  account: Account | null
  /** Fires with the saved payment, so the caller can offer a receipt. */
  onRecorded?: (payment: Payment) => void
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
  const [ahead, setAhead] = useState(true)

  useEffect(() => {
    if (!open) return
    setAmount('')
    setMethod('cash')
    setPaidOn(dayKey(new Date()))
    setNote('')
    setAhead(true)
  }, [open, account])

  if (!account) return null

  const value = Math.max(0, Number(amount) || 0)
  const remaining = Math.max(0, account.balance - value)
  const overpay = value > account.balance

  const customer = customers.find((c) => c.id === account.customerId) ?? null
  const canPayAhead = Boolean(customer) && account.parkingActive && account.parkingRate > 0

  // The months this payment would pay ahead, worked out the way the balance
  // will be once it is saved, so what is shown here is what gets recorded.
  const coverable =
    customer && canPayAhead && overpay
      ? monthsPaidAheadBy(
          customer,
          sales,
          [
            ...payments,
            {
              id: DRAFT_ID,
              customerId: customer.id,
              amount: value,
              method,
              createdAt: paidAtFor(paidOn).toISOString(),
              parkingAhead: true,
            },
          ],
          DRAFT_ID,
          { dueDay },
        )
      : []
  const aheadMonths = ahead ? coverable : []
  const aheadTotal = aheadMonths.reduce((sum, m) => sum + m.amount, 0)
  // Credit already on the account counts toward the months too.
  const leftover = Math.max(0, value + account.credit - account.balance - aheadTotal)

  const monthName = (d: Date) =>
    d.toLocaleDateString(fmt.locale, { month: 'long', year: 'numeric' })
  const throughMonth =
    aheadMonths.length > 0 ? monthName(aheadMonths[aheadMonths.length - 1].month) : null
  const aheadRange =
    aheadMonths.length === 0
      ? ''
      : aheadMonths.length === 1
        ? monthName(aheadMonths[0].month)
        : `${monthName(aheadMonths[0].month)} to ${throughMonth}`

  const presets =
    account.balance > 0
      ? [account.balance, account.parkingOwed, account.parkingRate].filter(
          (v, i, arr) => v > 0 && arr.indexOf(v) === i,
        )
      : []

  /** What to pay to settle up and cover this many months ahead. */
  const aheadPicks = canPayAhead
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
      parkingAhead: aheadMonths.length > 0,
    })

    toast.success(
      throughMonth
        ? `${account.name} has paid parking through ${throughMonth}.`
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
              . Payments clear the oldest thing owed first.
            </p>
          ) : null}

          {aheadMonths.length > 0 ? (
            <p className="mt-2.5 border-t border-line pt-2.5 text-[12px] text-ink-2">
              Also pays{' '}
              <span className="font-semibold text-ink">{plural(aheadMonths.length, 'month')}</span>{' '}
              of parking ahead, {aheadRange}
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

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            label="How much?"
            required
            hint={
              throughMonth
                ? `Pays parking through ${throughMonth}.`
                : overpay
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

        {presets.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {presets.map((preset) => (
              <button
                key={preset}
                onClick={() => setAmount(String(Math.round(preset * 100) / 100))}
                className="rounded-lg border border-line px-2.5 py-1 text-[12.5px] font-medium text-ink-2 transition-colors hover:border-brand hover:text-ink"
              >
                {preset === account.balance
                  ? `Everything, ${fmt.money(preset)}`
                  : preset === account.parkingOwed
                    ? `Parking owed, ${fmt.money(preset)}`
                    : `One month parking, ${fmt.money(preset)}`}
              </button>
            ))}
          </div>
        ) : null}

        {aheadPicks.length > 0 ? (
          <div>
            <p className="mb-1.5 text-[13px] font-medium text-ink-2">
              {account.balance > 0 ? 'Settle up and pay parking ahead' : 'Pay parking ahead'}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {aheadPicks.map((pick) => (
                <button
                  key={pick.months}
                  onClick={() => {
                    setAmount(String(pick.amount))
                    setAhead(true)
                  }}
                  className="rounded-lg border border-line px-2.5 py-1 text-[12.5px] font-medium text-ink-2 transition-colors hover:border-brand hover:text-ink"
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
