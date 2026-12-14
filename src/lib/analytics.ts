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

/**
 * The monthly parking fees a customer has run up. Derived on read rather than
 * written down, so a month's fee is owed the moment its day comes — no
 * scheduled job, nothing to forget.
 *
 * Billing is by calendar month with no proration, and each month's fee falls
 * due on the collection day, the 15th unless Settings says otherwise. Until
 * then it is not owed, so nobody is behind on a month that is not yet due.
 * Someone who starts after that day still owes for the month, from the day
 * they started; someone who stops before it settles the month as they leave.
 *
 * Months paid ahead are billed on the day they were paid instead, due or not.
 */
function parkingCharges(
  customer: Customer,
  opts: BillingOptions = {},
  paidAhead: PaidAhead = new Map(),
): Charge[] {
  if (!customer.parkingRate || customer.parkingRate <= 0 || !customer.parkingSince) return []
  const asOf = opts.asOf ?? new Date()
  const dueDay = clampDay(opts.dueDay ?? DEFAULT_COLLECTION_DAY)

  const start = new Date(customer.parkingSince)
  const stopped = customer.parkingUntil ? new Date(customer.parkingUntil) : null
  const end = stopped && stopped < asOf ? stopped : asOf

  // Months up to now, and any after that someone has already paid for.
  const billed = monthIndex(end) - monthIndex(start)
  const last = Math.max(billed, ...paidAhead.keys())
  if (last < 0) return []

  const charges: Charge[] = []
  for (let i = 0; i <= last; i++) {
    const { month, due } = feeMonth(start, stopped, dueDay, i)
    const ahead = paidAhead.get(i)
    // This month's day has not come yet, and nobody has paid it ahead.
    if (!ahead && (i > billed || due > asOf)) continue
    const name = month.toLocaleDateString('en-PH', { month: 'long', year: 'numeric' })
    charges.push({
      id: `park_${customer.id}_${month.getFullYear()}_${month.getMonth()}`,
      kind: 'parking',
      at: ahead ? ahead.at : due.toISOString(),
      amount: customer.parkingRate,
      label: ahead ? `Parking for ${name}, paid ahead` : `Parking for ${name}`,
      due: due.toISOString(),
      paidAheadBy: ahead?.paymentId,
    })
  }
  return charges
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

/** The months paid ahead, by their place counting from the first month parked. */
type PaidAhead = Map<number, { at: string; paymentId: ID }>

/**
 * The parking months paid ahead. A payment marked `parkingAhead` first clears
 * whatever was owed when it was made, goods and parking, oldest first. What is
 * left, with any credit already on the account, pays the months not yet due,
 * in order, as many whole months as it covers.
 *
 * Those months are billed on the day of the payment, not on their due day, so
 * goods taken on credit afterwards are owed in their own right rather than
 * quietly using up the parking money. Worked out on read like the fees
 * themselves: edit or delete the payment and the months follow it.
 */
function monthsPaidAhead(
  customer: Customer,
  goods: Charge[],
  payments: Payment[],
  dueDay: number,
): PaidAhead {
  const bought: PaidAhead = new Map()
  const rate = customer.parkingRate ?? 0
  if (rate <= 0 || !customer.parkingSince) return bought

  const theirs = payments
    .filter((p) => p.customerId === customer.id)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  if (!theirs.some((p) => p.parkingAhead)) return bought

  const start = new Date(customer.parkingSince)
  if (Number.isNaN(start.getTime())) return bought
  const stopped = customer.parkingUntil ? new Date(customer.parkingUntil) : null
  // Nothing after the month they stopped is owed, so nothing after it is paid for.
  const lastMonth = stopped ? monthIndex(stopped) - monthIndex(start) : Infinity

  // The first month a later payment could still pay ahead.
  let next = 0
  for (const payment of theirs) {
    if (!payment.parkingAhead) continue
    const t = payment.createdAt
    const when = new Date(t)
    if (Number.isNaN(when.getTime())) continue

    // Everything paid in by then, this payment included, against everything
    // owed by then: goods, months already due, and months paid ahead before.
    const paidIn = theirs.reduce((sum, p) => (p.createdAt <= t ? sum + p.amount : sum), 0)
    let owed = goods.reduce((sum, c) => (c.at <= t ? sum + c.amount : sum), 0)
    owed += bought.size * rate
    // No month after the payment's own can have fallen due by then.
    const upTo = Math.min(lastMonth, monthIndex(when) - monthIndex(start))
    let firstNotDue = 0
    for (; firstNotDue <= upTo; firstNotDue++) {
      if (feeMonth(start, stopped, dueDay, firstNotDue).due > when) break
      if (!bought.has(firstNotDue)) owed += rate
    }

    let left = paidIn - owed
    let month = Math.max(firstNotDue, next)
    let count = 0
    while (left >= rate - 0.005 && month <= lastMonth && count < MAX_MONTHS_AHEAD) {
      bought.set(month, { at: t, paymentId: payment.id })
      left -= rate
      month++
      count++
    }
    next = Math.max(next, month)
  }
  return bought
}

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

/**
 * Every charge against a customer, goods and parking, oldest first. Payments
 * are needed because a payment can pay parking ahead, which bills those
 * months early.
 */
function chargesFor(
  customer: Customer,
  sales: Sale[],
  payments: Payment[],
  opts: BillingOptions = {},
): Charge[] {
  const goods = goodsCharges(customer.id, sales)
  const dueDay = clampDay(opts.dueDay ?? DEFAULT_COLLECTION_DAY)
  const ahead = monthsPaidAhead(customer, goods, payments, dueDay)
  return [...goods, ...parkingCharges(customer, opts, ahead)].sort((a, b) =>
    a.at.localeCompare(b.at),
  )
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
  return chargesFor(customer, sales, payments, opts)
    .filter((c) => c.paidAheadBy === paymentId && c.due)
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
    chargesFor(customer, sales, payments, opts)
      .filter((c) => c.kind === 'parking' && c.due)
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

/** How much of each charge the payments have covered, oldest charge first. */
function allocate(charges: Charge[], totalPaid: number): number[] {
  let remaining = totalPaid
  return charges.map((charge) => {
    const covered = Math.min(charge.amount, Math.max(0, remaining))
    remaining -= covered
    return covered
  })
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
    const charges = chargesFor(customer, sales, paid, opts)

    const totalCharged = charges.reduce((sum, c) => sum + c.amount, 0)
    const totalPaid = paid.reduce((sum, p) => sum + p.amount, 0)
    const covered = allocate(charges, totalPaid)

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
  const charges = chargesFor(customer, sales, payments, opts)
  const totalPaid = payments
    .filter((p) => p.customerId === customer.id)
    .reduce((sum, p) => sum + p.amount, 0)
  const covered = allocate(charges, totalPaid)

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
}

/**
 * What one payment actually settled. Payments clear the oldest charge first,
 * so a receipt can say which months and which goods the money went to rather
 * than only quoting a balance.
 */
export function paymentAllocation(
  customer: Customer,
  sales: Sale[],
  payments: Payment[],
  paymentId: ID,
  opts: BillingOptions = {},
): AppliedTo[] {
  const charges = chargesFor(customer, sales, payments, opts)
  const theirs = payments
    .filter((p) => p.customerId === customer.id)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))

  const remaining = charges.map((c) => c.amount)
  const out: AppliedTo[] = []

  for (const payment of theirs) {
    let left = payment.amount
    for (let i = 0; i < charges.length && left > 0.001; i++) {
      if (remaining[i] <= 0.001) continue
      const take = Math.min(remaining[i], left)
      remaining[i] -= take
      left -= take
      if (payment.id === paymentId) {
        out.push({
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
          applied: take,
          cleared: remaining[i] <= 0.001,
        })
      }
    }
    // Later payments cannot change what this one settled.
    if (payment.id === paymentId) break
  }

  return out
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
  const rows: Array<Omit<LedgerEntry, 'runningBalance'>> = chargesFor(
    customer,
    sales,
    payments,
    opts,
  ).map((charge) => ({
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

  const charges = chargesFor(customer, sales, payments, opts)
  const paid = payments
    .filter((p) => p.customerId === customer.id)
    .reduce((sum, p) => sum + p.amount, 0)
  const covered = allocate(charges, paid)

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
