import type { Customer, ID, Payment, Product, Sale, SaleItem, VaultEntry } from '../types'
import { dayKey } from './utils'
import { paymentMethodLabel } from './labels'

/** Voided sales stay in the log but count for nothing. */
export const isLive = (s: Sale) => !s.voided

/** Cash lent from the vault on a sale. It is owed back, but it was never sold. */
export function cashLent(sale: Pick<Sale, 'items'>): number {
  return Math.round(sale.items.reduce((sum, i) => (i.cash ? sum + i.unitPrice : sum), 0) * 100) / 100
}

/** What a sale actually sold, leaving out any cash lent with it. */
export function goodsTotal(sale: Sale): number {
  return Math.round((sale.total - cashLent(sale)) * 100) / 100
}

/** How a line reads in a list: "2 x Piattos", or just "Cash borrowed". */
export function lineLabel(line: Pick<SaleItem, 'qty' | 'name' | 'cash'>): string {
  return line.cash ? line.name : `${line.qty} x ${line.name}`
}

// ---------------------------------------------------------------------------
// What a customer owes
//
// Two things put a customer in debt: goods taken on credit, and the monthly
// parking fee. They share one balance and one payment stream, because that is
// how it works across the counter — money handed over clears the oldest thing
// owed, whatever it was for.
// ---------------------------------------------------------------------------

/** Calendar months since year zero, so month maths never touches day-of-month. */
function monthIndex(d: Date): number {
  return d.getFullYear() * 12 + d.getMonth()
}

function daysSince(iso: string): number {
  const ms = Date.now() - new Date(iso).getTime()
  return Math.max(0, Math.floor(ms / 86_400_000))
}

export type ChargeKind = 'goods' | 'parking'

export interface Charge {
  id: string
  kind: ChargeKind
  at: string
  amount: number
  label: string
  sale?: Sale
  /** Parking only: the day this month's fee falls due. */
  due?: string
  /**
   * Parking only: the payment that paid this month ahead. The month is then
   * billed on the day of that payment rather than on its due day.
   */
  paidAheadBy?: ID
}

/** The collection day when Settings does not say otherwise. */
export const DEFAULT_COLLECTION_DAY = 15

/**
 * When the figures are worked out for, and the day of the month money is
 * collected, which is when each month's parking fee falls due.
 */
export interface BillingOptions {
  asOf?: Date
  /** Day of the month, 1 to 28. Defaults to the 15th. */
  dueDay?: number
}

/** A collection day that exists in every month. */
function clampDay(day: number): number {
  return Math.min(Math.max(1, Math.round(day)), 28)
}

/** The i-th month someone parks, counting from the month they started, and when its fee falls due. */
function feeMonth(
  start: Date,
  stopped: Date | null,
  dueDay: number,
  i: number,
): { month: Date; due: Date } {
  const month = new Date(start.getFullYear(), start.getMonth() + i, 1)
  // Due from the start of the collection day.
  let due = new Date(month.getFullYear(), month.getMonth(), dueDay)
  if (due < start) due = start
  if (stopped && due > stopped) due = stopped
  return { month, due }
}

/** Most months one payment pays ahead, so a slip of the finger cannot bill years. */
export const MAX_MONTHS_AHEAD = 24

/** Amounts this close count as equal: half a centavo. */
const EPSILON = 0.005

function goodsCharges(customerId: ID, sales: Sale[]): Charge[] {
  const out: Charge[] = []
  for (const sale of sales) {
    if (!isLive(sale) || sale.settlement !== 'credit' || sale.customerId !== customerId) continue
    out.push({
      id: sale.id,
      kind: 'goods',
      at: sale.createdAt,
      amount: sale.total,
      label: sale.items.map(lineLabel).join(', ') || 'Credit sale',
      sale,
    })
  }
  return out
}

interface Settled {
  /** Every charge, goods and parking, oldest first. */
  charges: Charge[]
  /** How much of each charge payments have covered. */
  covered: number[]
  /** What each payment went to: a charge's place in `charges`, how much, and whether that finished it. */
  applied: Map<ID, Array<{ charge: number; amount: number; cleared: boolean }>>
}

/**
 * Works through one customer's account in date order: credit sales as they
 * were made, parking months as they fall due, and payments as they came in.
 * Nothing here is stored. It is worked out on read, so a month's fee is owed
 * the moment its day comes, with no scheduled job and nothing to forget. An
 * edited or deleted payment changes everything after it.
 *
 * Parking is billed by calendar month with no proration. Each month's fee
 * falls due on the collection day, the 15th unless Settings says otherwise,
 * and is not owed before then. Someone who starts after that day still owes
 * for the month, from the day they started. Someone who stops before it
 * settles the month as they leave.
 *
 * A payment clears what is owed at the time, oldest first, goods or parking.
 * What is left over is credit, which covers the next charge as soon as it is
 * made. Two kinds of payment do more:
 *
 * - `parkingFirst` pays parking before anything else: unpaid months oldest
 *   first, then months not yet due, in whole months. Only what is left after
 *   that goes to goods.
 * - `parkingAhead` clears everything owed first. The money left over, with any
 *   credit already there, then pays whole months not yet due.
 *
 * A month paid ahead is billed on the day of its payment rather than its due
 * day. Goods taken on credit afterwards are then owed in their own right
 * instead of quietly using up the parking money.
 */
function settle(
  customer: Customer,
  sales: Sale[],
  payments: Payment[],
  opts: BillingOptions = {},
): Settled {
  const asOf = opts.asOf ?? new Date()
  const asOfMs = asOf.getTime()
  const dueDay = clampDay(opts.dueDay ?? DEFAULT_COLLECTION_DAY)

  const rate = customer.parkingRate ?? 0
  const start = customer.parkingSince ? new Date(customer.parkingSince) : new Date(NaN)
  const parks = rate > 0 && !Number.isNaN(start.getTime())
  const stopped = customer.parkingUntil ? new Date(customer.parkingUntil) : null
  // Months count from the first one parked. Nothing after the month they
  // stopped is ever billed, and without paying ahead nothing after now.
  const lastMonth = !parks ? -1 : stopped ? monthIndex(stopped) - monthIndex(start) : Infinity
  const end = stopped && stopped < asOf ? stopped : asOf
  const lastDue = parks ? Math.min(lastMonth, monthIndex(end) - monthIndex(start)) : -1
  let nextMonth = 0

  const charges: Charge[] = []
  const covered: number[] = []
  /** Charges with something still owed, oldest first. */
  const open: number[] = []
  /** Money paid beyond what was owed, oldest first, with the payment it came from. */
  const credit: Array<{ paymentId: ID; amount: number }> = []
  const applied: Settled['applied'] = new Map()

  const owing = (i: number) => charges[i].amount - covered[i]
  const creditLeft = () => credit.reduce((sum, pot) => sum + pot.amount, 0)

  /** Puts a payment's money toward a charge, and returns what is left of it. */
  function pay(paymentId: ID, i: number, money: number): number {
    const take = Math.min(owing(i), money)
    if (take <= 0) return money
    covered[i] += take
    const cleared = owing(i) <= EPSILON
    const list = applied.get(paymentId) ?? []
    list.push({ charge: i, amount: take, cleared })
    applied.set(paymentId, list)
    if (cleared) {
      const k = open.indexOf(i)
      if (k >= 0) open.splice(k, 1)
    }
    return money - take
  }

  /** Adds a charge. Credit on the account covers it, unless `fromCredit` is false. */
  function addCharge(charge: Charge, fromCredit = true): number {
    const i = charges.push(charge) - 1
    covered.push(0)
    if (owing(i) > EPSILON) open.push(i)
    while (fromCredit && credit.length > 0 && owing(i) > EPSILON) {
      const pot = credit[0]
      pot.amount = pay(pot.paymentId, i, pot.amount)
      if (pot.amount <= EPSILON) credit.shift()
    }
    return i
  }

  /** The next month's fee, billed when due, or now when a payment pays it ahead. */
  function nextFee(ahead?: { at: string; paymentId: ID }): Charge {
    const { month, due } = feeMonth(start, stopped, dueDay, nextMonth++)
    const name = month.toLocaleDateString('en-PH', { month: 'long', year: 'numeric' })
    return {
      id: `park_${customer.id}_${month.getFullYear()}_${month.getMonth()}`,
      kind: 'parking',
      at: ahead ? ahead.at : due.toISOString(),
      amount: rate,
      label: ahead ? `Parking for ${name}, paid ahead` : `Parking for ${name}`,
      due: due.toISOString(),
      paidAheadBy: ahead?.paymentId,
    }
  }

  /** Bills every month whose fee has fallen due by `until`, and never past now. */
  function billDue(until: number) {
    const limit = Number.isNaN(until) ? asOfMs : Math.min(until, asOfMs)
    while (nextMonth <= lastDue) {
      if (feeMonth(start, stopped, dueDay, nextMonth).due.getTime() > limit) break
      addCharge(nextFee())
    }
  }

  /** Whether one more month can be paid ahead by a payment that has paid `count`. */
  const canPayAhead = (count: number) =>
    parks && nextMonth <= lastMonth && count < MAX_MONTHS_AHEAD

  function receive(payment: Payment) {
    const ahead = { at: payment.createdAt, paymentId: payment.id }
    let money = payment.amount

    if (payment.parkingFirst && parks) {
      for (const i of [...open]) {
        if (money <= EPSILON) break
        if (charges[i].kind === 'parking') money = pay(payment.id, i, money)
      }
      for (let n = 0; money >= rate - EPSILON && canPayAhead(n); n++) {
        money = pay(payment.id, addCharge(nextFee(ahead), false), money)
      }
    }

    for (const i of [...open]) {
      if (money <= EPSILON) break
      money = pay(payment.id, i, money)
    }
    if (money > EPSILON) credit.push({ paymentId: payment.id, amount: money })

    if (payment.parkingAhead && parks) {
      for (let n = 0; creditLeft() >= rate - EPSILON && canPayAhead(n); n++) {
        addCharge(nextFee(ahead))
      }
    }
  }

  // Charges before payments made at the same moment, so a payment can clear them.
  const events = [
    ...goodsCharges(customer.id, sales).map((charge) => ({ at: charge.at, charge })),
    ...payments
      .filter((p) => p.customerId === customer.id)
      .map((payment) => ({ at: payment.createdAt, payment })),
  ].sort(
    (a, b) =>
      a.at.localeCompare(b.at) || ('payment' in a ? 1 : 0) - ('payment' in b ? 1 : 0),
  )

  for (const event of events) {
    billDue(new Date(event.at).getTime())
    if ('charge' in event) addCharge(event.charge)
    else receive(event.payment)
  }
  billDue(asOfMs)

  return { charges, covered, applied }
}

/**
 * The parking months one payment paid ahead, oldest first. Works for a payment
 * not saved yet too: pass it in with the rest to see what it would cover.
 */
export function monthsPaidAheadBy(
  customer: Customer,
  sales: Sale[],
  payments: Payment[],
  paymentId: ID,
  opts: BillingOptions = {},
): Array<{ month: Date; amount: number }> {
  return settle(customer, sales, payments, opts)
    .charges.filter((c) => c.paidAheadBy === paymentId && c.due)
    .map((c) => {
      const due = new Date(c.due as string)
      return { month: new Date(due.getFullYear(), due.getMonth(), 1), amount: c.amount }
    })
}

export interface UpcomingParking {
  /** The first of the month. */
  month: Date
  /** When its fee falls due. */
  due: Date
  amount: number
}

/**
 * The next month of parking nobody has been billed for yet: the one after
 * every month already due and every month paid ahead. It is what a statement
 * can ask for in advance. Null for someone not parking or who has stopped.
 */
export function nextParkingMonth(
  customer: Customer,
  sales: Sale[],
  payments: Payment[],
  opts: BillingOptions = {},
): UpcomingParking | null {
  const rate = customer.parkingRate ?? 0
  if (rate <= 0 || !customer.parkingSince || customer.parkingUntil) return null
  const start = new Date(customer.parkingSince)
  if (Number.isNaN(start.getTime())) return null
  const dueDay = clampDay(opts.dueDay ?? DEFAULT_COLLECTION_DAY)

  const first = monthIndex(start)
  const billed = new Set(
    settle(customer, sales, payments, opts)
      .charges.filter((c) => c.kind === 'parking' && c.due)
      .map((c) => monthIndex(new Date(c.due as string)) - first),
  )
  // One more than the months billed is always enough to reach a gap.
  for (let i = 0; i <= billed.size; i++) {
    if (billed.has(i)) continue
    const { month, due } = feeMonth(start, null, dueDay, i)
    return { month, due, amount: rate }
  }
  return null
}

export interface Account {
  customerId: ID
  name: string
  /** Everything still owed: goods plus parking. */
  balance: number
  /** Paid beyond what is owed. */
  credit: number
  totalCharged: number
  totalPaid: number
  /** The part of the balance that is goods taken on credit. */
  goodsOwed: number
  /** The part of the balance that is unpaid monthly parking. */
  parkingOwed: number
  /** Date of the oldest charge the payments have not covered. */
  oldestUnpaidAt: string | null
  daysOutstanding: number
  lastActivityAt: string | null
  chargeCount: number

  // Parking, when the customer rents a space -------------------------------
  parks: boolean
  parkingRate: number
  /** False once they have stopped parking. */
  parkingActive: boolean
  parkingBilled: number
  parkingCovered: number
  parkingBehind: number
  /** Months paid for ahead that have not fallen due yet. */
  parkingAhead: number
  /** Last month whose parking fee is fully covered, months paid ahead included. */
  parkingPaidThrough: Date | null
}

export function buildAccounts(
  customers: Customer[],
  sales: Sale[],
  payments: Payment[],
  opts: BillingOptions = {},
): Map<ID, Account> {
  const paidByCustomer = new Map<ID, Payment[]>()
  for (const payment of payments) {
    const list = paidByCustomer.get(payment.customerId) ?? []
    list.push(payment)
    paidByCustomer.set(payment.customerId, list)
  }

  const accounts = new Map<ID, Account>()
  const asOf = opts.asOf ?? new Date()

  for (const customer of customers) {
    const paid = paidByCustomer.get(customer.id) ?? []
    const { charges, covered } = settle(customer, sales, paid, opts)

    const totalCharged = charges.reduce((sum, c) => sum + c.amount, 0)
    const totalPaid = paid.reduce((sum, p) => sum + p.amount, 0)

    let goodsOwed = 0
    let parkingOwed = 0
    let parkingBilled = 0
    let parkingCovered = 0
    let parkingAhead = 0
    let parkingPaidThrough: Date | null = null
    let oldestUnpaidAt: string | null = null

    charges.forEach((charge, i) => {
      const short = charge.amount - covered[i]
      if (short > 0.0001 && oldestUnpaidAt === null) oldestUnpaidAt = charge.at

      if (charge.kind === 'parking') {
        parkingBilled++
        parkingOwed += short
        if (short <= 0.0001) {
          parkingCovered++
          // The month it is for, which a month paid ahead is not billed in.
          const due = new Date(charge.due ?? charge.at)
          if (parkingPaidThrough === null || due > parkingPaidThrough) parkingPaidThrough = due
          if (due > asOf) parkingAhead++
        }
      } else {
        goodsOwed += short
      }
    })

    // paidThrough should name the month, not the day the space was taken.
    if (parkingPaidThrough) {
      const d: Date = parkingPaidThrough
      parkingPaidThrough = new Date(d.getFullYear(), d.getMonth(), 1)
    }

    const stamps = [...charges.map((c) => c.at), ...paid.map((p) => p.createdAt)].sort()

    accounts.set(customer.id, {
      customerId: customer.id,
      name: customer.name,
      balance: Math.max(0, totalCharged - totalPaid),
      credit: Math.max(0, totalPaid - totalCharged),
      totalCharged,
      totalPaid,
      goodsOwed,
      parkingOwed,
      oldestUnpaidAt,
      daysOutstanding: oldestUnpaidAt ? daysSince(oldestUnpaidAt) : 0,
      lastActivityAt: stamps.length > 0 ? stamps[stamps.length - 1] : null,
      chargeCount: charges.length,

      parks: Boolean(customer.parkingRate && customer.parkingSince),
      parkingRate: customer.parkingRate ?? 0,
      parkingActive: Boolean(customer.parkingRate && customer.parkingSince && !customer.parkingUntil),
      parkingBilled,
      parkingCovered,
      parkingBehind: parkingBilled - parkingCovered,
      parkingAhead,
      parkingPaidThrough,
    })
  }

  return accounts
}

export interface OutstandingCharge {
  id: string
  kind: ChargeKind
  at: string
  description: string
  /** What the charge was for in full. */
  amount: number
  /** How much of it payments have already covered. */
  paid: number
  /** What is still owed on it. */
  due: number
  /** The goods on it, line by line, and any cash lent. Empty for parking. */
  items: Array<{ qty: number; name: string; unitPrice: number; cash?: boolean }>
}

/**
 * Only the charges still owed, oldest first, with the part-paid one showing
 * its remainder. This is what a statement asks for: not the whole history,
 * just what is left to settle.
 */
export function outstandingCharges(
  customer: Customer,
  sales: Sale[],
  payments: Payment[],
  opts: BillingOptions = {},
): OutstandingCharge[] {
  const { charges, covered } = settle(customer, sales, payments, opts)

  return charges
    .map((charge, i) => ({
      id: charge.id,
      kind: charge.kind,
      at: charge.at,
      description: charge.label,
      amount: charge.amount,
      paid: covered[i],
      due: charge.amount - covered[i],
      items: (charge.sale?.items ?? []).map((line) => ({
        qty: line.qty,
        name: line.name,
        unitPrice: line.unitPrice,
        cash: line.cash,
      })),
    }))
    .filter((row) => row.due > 0.001)
}

export interface Repricing {
  /** The credit sales whose lines for the product move to the new price. */
  saleIds: Set<ID>
  /** How many customers those sales belong to. */
  customers: number
  /** How much what they owe goes up in total; negative when it goes down. */
  change: number
  /** Unpaid charges left alone because their price was set by hand. */
  kept: number
}

/**
 * Credit still owed follows the shelf price. Finds the credit sales holding a
 * product at anything other than `price` that payments have not fully covered,
 * part paid included. A charge already paid off keeps the price it was paid at,
 * and so does a line whose price was set by hand on the charge.
 */
export function unpaidRepricing(
  productId: ID,
  price: number,
  customers: Customer[],
  sales: Sale[],
  payments: Payment[],
  opts: BillingOptions = {},
): Repricing {
  const differs = (line: SaleItem) => line.productId === productId && line.unitPrice !== price

  const holding = new Map<ID, Sale>()
  const owners = new Set<ID>()
  for (const sale of sales) {
    if (!isLive(sale) || sale.settlement !== 'credit' || !sale.customerId) continue
    if (!sale.items.some(differs)) continue
    holding.set(sale.id, sale)
    owners.add(sale.customerId)
  }

  const saleIds = new Set<ID>()
  const affected = new Set<ID>()
  let change = 0
  let kept = 0
  for (const customer of customers) {
    if (!owners.has(customer.id)) continue
    for (const row of outstandingCharges(customer, sales, payments, opts)) {
      const sale = holding.get(row.id)
      if (!sale) continue
      const moving = sale.items.filter((line) => differs(line) && !line.priceSetByHand)
      if (moving.length === 0) {
        kept++
        continue
      }
      saleIds.add(sale.id)
      affected.add(customer.id)
      for (const line of moving) change += line.qty * (price - line.unitPrice)
    }
  }

  return { saleIds, customers: affected.size, change: Math.round(change * 100) / 100, kept }
}

export interface AppliedTo {
  chargeId: string
  kind: ChargeKind
  at: string
  description: string
  /** The goods themselves, so a receipt can list them rather than run them together. */
  items: Array<{ qty: number; name: string; cash?: boolean }>
  chargeAmount: number
  /** How much of this payment went to this charge. */
  applied: number
  /** Whether this payment finished the charge off. */
  cleared: boolean
  /** A parking month billed early because a payment paid it ahead. */
  paidAhead: boolean
  /** Parking only: the day the month's fee falls due. */
  due?: string
}

/**
 * What one payment actually settled, oldest charge first, so a receipt can say
 * which months and which goods the money went to rather than only quoting a
 * balance. Money it left as credit shows against the charges that credit
 * later covered.
 */
export function paymentAllocation(
  customer: Customer,
  sales: Sale[],
  payments: Payment[],
  paymentId: ID,
  opts: BillingOptions = {},
): AppliedTo[] {
  const { charges, applied } = settle(customer, sales, payments, opts)
  return [...(applied.get(paymentId) ?? [])]
    .sort((a, b) => a.charge - b.charge)
    .map(({ charge: i, amount, cleared }) => ({
      chargeId: charges[i].id,
      kind: charges[i].kind,
      at: charges[i].at,
      description: charges[i].label,
      items: (charges[i].sale?.items ?? []).map((line) => ({
        qty: line.qty,
        name: line.name,
        cash: line.cash,
      })),
      chargeAmount: charges[i].amount,
      applied: amount,
      cleared,
      paidAhead: Boolean(charges[i].paidAheadBy),
      due: charges[i].due,
    }))
}

/**
 * The next collection date. Money is collected on or before this day of the
 * month; once it has passed, the next one is a month out. Clamped to the 28th
 * so the date exists in every month.
 */
export function nextCollectionDate(day: number, from: Date = new Date()): Date {
  const target = clampDay(day)
  return from.getDate() <= target
    ? new Date(from.getFullYear(), from.getMonth(), target)
    : new Date(from.getFullYear(), from.getMonth() + 1, target)
}

export type LedgerKind = 'goods' | 'parking' | 'payment'

export interface LedgerEntry {
  id: ID
  kind: LedgerKind
  at: string
  amount: number
  description: string
  /** Balance after this entry, counting from the oldest. */
  runningBalance: number
  sale?: Sale
  payment?: Payment
}

/** One customer's ledger, newest entry first. */
export function buildLedger(
  customer: Customer,
  sales: Sale[],
  payments: Payment[],
  opts: BillingOptions = {},
): LedgerEntry[] {
  // A month paid ahead is billed at the moment of its payment. Charges go in
  // first and the sort is stable, so it lands just before that payment.
  const rows: Array<Omit<LedgerEntry, 'runningBalance'>> = settle(
    customer,
    sales,
    payments,
    opts,
  ).charges.map((charge) => ({
    id: charge.id,
    kind: charge.kind,
    at: charge.at,
    amount: charge.amount,
    description: charge.label,
    sale: charge.sale,
  }))

  for (const payment of payments) {
    if (payment.customerId !== customer.id) continue
    rows.push({
      id: payment.id,
      kind: 'payment',
      at: payment.createdAt,
      amount: payment.amount,
      description: payment.note?.trim()
        ? `Payment, ${payment.note.trim()}`
        : `Payment (${paymentMethodLabel(payment.method).toLowerCase()})`,
      payment,
    })
  }

  rows.sort((a, b) => a.at.localeCompare(b.at))

  let running = 0
  return rows
    .map((row) => {
      running += row.kind === 'payment' ? -row.amount : row.amount
      return { ...row, runningBalance: running }
    })
    .reverse()
}

export type AgeBucket = 'current' | 'week' | 'fortnight' | 'overdue'

export const AGE_LABELS: Record<AgeBucket, string> = {
  current: 'This week',
  week: '1–2 weeks',
  fortnight: '2–4 weeks',
  overdue: 'Over a month',
}

export function ageBucket(days: number): AgeBucket {
  if (days <= 7) return 'current'
  if (days <= 14) return 'week'
  if (days <= 30) return 'fortnight'
  return 'overdue'
}

export interface AgingRow {
  bucket: AgeBucket
  label: string
  amount: number
  customers: number
}

export function agingBreakdown(accounts: Account[]): AgingRow[] {
  const buckets: AgeBucket[] = ['current', 'week', 'fortnight', 'overdue']
  const rows = buckets.map<AgingRow>((bucket) => ({
    bucket,
    label: AGE_LABELS[bucket],
    amount: 0,
    customers: 0,
  }))
  const index = new Map(rows.map((r) => [r.bucket, r]))

  for (const account of accounts) {
    if (account.balance <= 0) continue
    const row = index.get(ageBucket(account.daysOutstanding))
    if (!row) continue
    row.amount += account.balance
    row.customers += 1
  }

  return rows
}

// ---------------------------------------------------------------------------
// Parking, viewed on its own
// ---------------------------------------------------------------------------

export interface ParkingSummary {
  /** What the active spaces should bring in every month. */
  monthlyExpected: number
  /** Unpaid parking across everyone, part of their credit balance. */
  unpaid: number
  behindCount: number
  activeParkers: number
}

export function parkingSummary(accounts: Account[]): ParkingSummary {
  const parkers = accounts.filter((a) => a.parks)
  return {
    monthlyExpected: parkers
      .filter((a) => a.parkingActive)
      .reduce((sum, a) => sum + a.parkingRate, 0),
    unpaid: parkers.reduce((sum, a) => sum + a.parkingOwed, 0),
    behindCount: parkers.filter((a) => a.parkingBehind > 0).length,
    activeParkers: parkers.filter((a) => a.parkingActive).length,
  }
}

/** Where one month's parking fee stands. */
export type MonthStanding = 'paid' | 'part' | 'unpaid' | 'upcoming'

export interface ParkingMonth {
  /** The first of the month. */
  month: Date
  standing: MonthStanding
}

/**
 * The last few months of someone's parking, oldest first, each paid, part
 * paid, unpaid, or not yet due. Payments are applied oldest charge first, the
 * same way the balance is worked out, so the strip always agrees with what
 * they owe. Months before they started or after they stopped are left out.
 * Months paid ahead follow the current one, up to `count` of them.
 */
export function parkingMonths(
  customer: Customer,
  sales: Sale[],
  payments: Payment[],
  opts: BillingOptions = {},
  count = 6,
): ParkingMonth[] {
  if (!customer.parkingRate || customer.parkingRate <= 0 || !customer.parkingSince) return []
  const asOf = opts.asOf ?? new Date()

  const { charges, covered } = settle(customer, sales, payments, opts)

  const billed = new Map<number, MonthStanding>()
  charges.forEach((charge, i) => {
    if (charge.kind !== 'parking') return
    const short = charge.amount - covered[i]
    billed.set(
      // The month the fee is for: one paid ahead is billed in an earlier one.
      monthIndex(new Date(charge.due ?? charge.at)),
      short <= 0.0001 ? 'paid' : covered[i] > 0.0001 ? 'part' : 'unpaid',
    )
  })

  const first = monthIndex(new Date(customer.parkingSince))
  const last = customer.parkingUntil ? monthIndex(new Date(customer.parkingUntil)) : Infinity
  const current = monthIndex(asOf)
  const lastBilled = Math.max(current, ...billed.keys())
  const to = Math.min(lastBilled, current + count)

  const out: ParkingMonth[] = []
  for (let m = current - count + 1; m <= to; m++) {
    if (m < first || m > last) continue
    out.push({
      month: new Date(Math.floor(m / 12), m % 12, 1),
      standing: billed.get(m) ?? 'upcoming',
    })
  }
  return out
}

export function paymentsBetween(payments: Payment[], from: Date, to: Date): Payment[] {
  const start = from.getTime()
  const end = to.getTime()
  return payments.filter((p) => {
    const t = new Date(p.createdAt).getTime()
    return t >= start && t <= end
  })
}

// ---------------------------------------------------------------------------
// Vault
// ---------------------------------------------------------------------------

/** Cash that should be in the drawer right now. */
export function vaultBalance(entries: VaultEntry[]): number {
  return entries.reduce((sum, e) => sum + e.amount, 0)
}

export interface VaultFlow {
  inflow: number
  outflow: number
  net: number
}

/** What went in and out over a period, for the cash-movement summary. */
export function vaultFlow(entries: VaultEntry[], from: Date, to: Date): VaultFlow {
  const start = from.getTime()
  const end = to.getTime()
  let inflow = 0
  let outflow = 0
  for (const entry of entries) {
    const t = new Date(entry.createdAt).getTime()
    if (t < start || t > end) continue
    if (entry.amount >= 0) inflow += entry.amount
    else outflow += -entry.amount
  }
  return { inflow, outflow, net: inflow - outflow }
}

// ---------------------------------------------------------------------------
// Sales & inventory
// ---------------------------------------------------------------------------

export interface Totals {
  revenue: number
  profit: number
  sales: number
  units: number
  cashRevenue: number
  creditRevenue: number
}

export function totals(sales: Sale[]): Totals {
  let revenue = 0
  let cost = 0
  let units = 0
  let count = 0
  let cashRevenue = 0
  let creditRevenue = 0

  for (const sale of sales) {
    if (!isLive(sale)) continue
    // Cash lent is owed back but was never sold, so it is not sales or profit,
    // and a loan on its own is not a sale at all.
    if (sale.items.length > 0 && sale.items.every((i) => i.cash)) continue
    const goods = goodsTotal(sale)
    count++
    revenue += goods
    if (sale.settlement === 'credit') creditRevenue += goods
    else cashRevenue += goods
    for (const item of sale.items) {
      if (item.cash) continue
      cost += item.qty * item.unitCost
      units += item.qty
    }
  }

  return { revenue, profit: revenue - cost, sales: count, units, cashRevenue, creditRevenue }
}

export function salesBetween(sales: Sale[], from: Date, to: Date): Sale[] {
  const start = from.getTime()
  const end = to.getTime()
  return sales.filter((s) => {
    const t = new Date(s.createdAt).getTime()
    return t >= start && t <= end
  })
}

export interface DayPoint {
  day: string
  revenue: number
  profit: number
  /** Revenue that went onto customer accounts rather than being paid. */
  credit: number
  /** Payments received against balances. */
  collected: number
}

/** One row per day, including quiet days (zeros, not gaps). */
export function seriesByDay(sales: Sale[], payments: Payment[], days: string[]): DayPoint[] {
  const index = new Map<string, DayPoint>(
    days.map((day) => [day, { day, revenue: 0, profit: 0, credit: 0, collected: 0 }]),
  )

  for (const sale of sales) {
    if (!isLive(sale)) continue
    const row = index.get(dayKey(sale.createdAt))
    if (!row) continue
    const goods = goodsTotal(sale)
    row.revenue += goods
    row.profit += sale.items.reduce(
      (sum, i) => (i.cash ? sum : sum + i.qty * (i.unitPrice - i.unitCost)),
      0,
    )
    if (sale.settlement === 'credit') row.credit += goods
  }

  for (const payment of payments) {
    const row = index.get(dayKey(payment.createdAt))
    if (row) row.collected += payment.amount
  }

  return days.map((d) => index.get(d)!)
}

export interface ProductPerformance {
  productId: ID
  name: string
  units: number
  revenue: number
  profit: number
}

export function productPerformance(sales: Sale[]): ProductPerformance[] {
  const map = new Map<ID, ProductPerformance>()

  for (const sale of sales) {
    if (!isLive(sale)) continue
    for (const item of sale.items) {
      if (item.cash) continue
      // Each item typed in by hand has its own made-up id, so the same thing
      // sold twice is put together by its name instead.
      const key = item.custom ? `custom:${item.name.trim().toLowerCase()}` : item.productId
      const row = map.get(key) ?? {
        productId: key,
        name: item.name,
        units: 0,
        revenue: 0,
        profit: 0,
      }
      row.units += item.qty
      row.revenue += item.qty * item.unitPrice
      row.profit += item.qty * (item.unitPrice - item.unitCost)
      map.set(key, row)
    }
  }

  return [...map.values()].sort((a, b) => b.revenue - a.revenue)
}

export interface CategoryPerformance {
  category: string
  revenue: number
  units: number
}

export function categoryPerformance(sales: Sale[], products: Product[]): CategoryPerformance[] {
  const categoryOf = new Map(products.map((p) => [p.id, p.category]))
  const map = new Map<string, CategoryPerformance>()

  for (const sale of sales) {
    if (!isLive(sale)) continue
    for (const item of sale.items) {
      if (item.cash) continue
      const category = item.custom
        ? 'Not in inventory'
        : (categoryOf.get(item.productId) ?? 'Uncategorized')
      const row = map.get(category) ?? { category, revenue: 0, units: 0 }
      row.revenue += item.qty * item.unitPrice
      row.units += item.qty
      map.set(category, row)
    }
  }

  return [...map.values()].sort((a, b) => b.revenue - a.revenue)
}

export interface InventoryValue {
  atCost: number
  atRetail: number
  units: number
  skus: number
}

export function inventoryValue(products: Product[]): InventoryValue {
  return products.reduce<InventoryValue>(
    (acc, p) => {
      if (p.status !== 'active') return acc
      acc.atCost += p.stock * p.cost
      acc.atRetail += p.stock * p.price
      acc.units += p.stock
      acc.skus += 1
      return acc
    },
    { atCost: 0, atRetail: 0, units: 0, skus: 0 },
  )
}

export type StockLevel = 'out' | 'low' | 'ok'

export function stockLevel(product: Product): StockLevel {
  if (product.stock <= 0) return 'out'
  if (product.stock <= product.reorderLevel) return 'low'
  return 'ok'
}

export function lowStock(products: Product[]): Product[] {
  return products
    .filter((p) => p.status === 'active' && stockLevel(p) !== 'ok')
    .sort((a, b) => a.stock - b.stock || a.name.localeCompare(b.name))
}

export function marginPct(price: number, cost: number): number {
  if (price <= 0) return 0
  return ((price - cost) / price) * 100
}
