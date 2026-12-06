/**
 * Cycle interest for one calendar-month cycle.
 *
 * Daily periodic rate = APR / 365 (also in leap years; a leap February has 29 days).
 *
 * - With dated txns in the cycle: average daily balance (ADB) × APR/365 × days.
 *   Since ADB = Σ daily balances / days, this equals Σ daily balances × APR / 365,
 *   computed exactly in integers. A txn counts in the balance from its own date
 *   onward. Days with a negative (credit) balance accrue 0. Source: derived.
 * - Without txns: balance × APR/365 × days (constant balance within the cycle).
 *   For a projected cycle this is the projection's own premise → plain
 *   `derived` with inputs [opening, APR]. For an observed (historical) cycle the
 *   constant balance is a guess about the past, so the result is still
 *   `derived` (formula FORMULA_CONST) but its math.inputs carry an explicit
 *   `assumed` balance basis (label BASIS_LABEL, value = opening, range
 *   {lo: max(0, opening − that cycle's planned payment), hi: opening}) next to
 *   the APR and the day count. E6 finds assumptions by walking math.inputs.
 *   At 0% APR the result is 0 whatever the balance did → plain `derived`.
 *
 * The plan's payment is applied at the end of the cycle (after interest), so it
 * does not reduce the ADB.
 *
 * The result is rounded half-even once (one posting).
 */
import { daysInMonth, parseDate, type Month } from "./calendar.js";
import { BPS_PER_UNIT, DAYS_PER_YEAR, assertCents, assertNonNegativeBps, assertNonNegativeCents, divHalfEven, type Bps, type Cents } from "./money.js";
import { assumed, derived, stated, type Resolved } from "./resolved.js";
import type { DatedTxn } from "./types.js";

const DENOM = BigInt(BPS_PER_UNIT * DAYS_PER_YEAR); // 3_650_000

export interface CycleInterestArgs {
  opening: Resolved<Cents>;
  apr: Resolved<Bps>;
  month: Month;
  /** Txns for this debt; only those dated inside `month` are used. */
  txns?: readonly DatedTxn[];
  /**
   * "observed" (default): a cycle where ledger data was expected, so a missing
   * txn list makes the constant-balance basis an `assumed` input.
   * "projected": a future cycle; constant balance is the model → `derived`.
   */
  basis?: "observed" | "projected";
  /**
   * Observed cycles only: the payment made in this cycle, which bounds the
   * assumed balance basis below (lo = max(0, opening − payment)). Absent → lo = 0
   * (a payoff on day 1 is the loosest honest bound).
   */
  plannedPaymentCents?: Cents;
  label?: string;
}

/** Label of the assumed balance-basis input of a constant-balance observed cycle. */
export const BASIS_LABEL = "balance basis: start-of-cycle, no dated txns";

export const FORMULA_ADB = "average daily balance × APR ÷ 365 × days in cycle";
export const FORMULA_CONST = "balance × APR ÷ 365 × days in cycle";

export function cycleInterest(args: CycleInterestArgs): Resolved<Cents> {
  const { opening, apr, month } = args;
  assertCents(opening.value, "opening balance");
  assertNonNegativeBps(apr.value, "APR");
  const days = daysInMonth(month);
  const inCycle = sortTxns((args.txns ?? []).filter((t) => parseDate(t.date).month === month));
  const labelOpt = args.label === undefined ? {} : { label: args.label };

  if (inCycle.length > 0) {
    const dailySum = dailyBalanceSum(opening.value, inCycle, days);
    const value = divHalfEven(dailySum * BigInt(apr.value), DENOM);
    const txnInputs = inCycle.map((t) =>
      stated(t.amountCents, [{ kind: "txn", id: t.id }], { label: `Transaction ${t.date}` }),
    );
    return derived(value, `${FORMULA_ADB} (${days} days)`, [opening, apr, ...txnInputs], labelOpt);
  }

  const value = constBalanceInterest(Math.max(0, opening.value), apr.value, days);
  const formula = `${FORMULA_CONST} (${days} days)`;
  // A projected cycle, or a 0% APR (0 whatever the balance did), is not a guess.
  if ((args.basis ?? "observed") === "projected" || apr.value === 0) {
    return derived(value, formula, [opening, apr], labelOpt);
  }
  const daysR = derived(days, `calendar days in ${month}`, [], { label: `Days in cycle ${month}` });
  return derived(value, formula, [balanceBasis(opening, args.plannedPaymentCents), apr, daysR], labelOpt);
}

/**
 * Constant-balance cycle interest: balance × APR ÷ 365 × days, rounded half-even
 * once. A balance ≤ 0 accrues 0. Shared by cycleInterest and the E6 closed-form
 * balance-basis impact (asks.ts).
 */
export function constBalanceInterest(balanceCents: Cents, aprBps: Bps, days: number): Cents {
  if (balanceCents <= 0) return 0;
  return divHalfEven(BigInt(balanceCents) * BigInt(aprBps) * BigInt(days), DENOM);
}

/**
 * The assumed balance basis of an observed constant-balance cycle. No math
 * (Core's contract types `math` as never on assumed values); provenance is the
 * opening balance's refs.
 */
export function balanceBasis(opening: Resolved<Cents>, plannedPaymentCents?: Cents): Resolved<Cents> {
  const hi = Math.max(0, opening.value);
  const lo = plannedPaymentCents === undefined ? 0 : Math.max(0, hi - assertNonNegativeCents(plannedPaymentCents, "planned payment"));
  return assumed(hi, { label: BASIS_LABEL, range: { lo, hi }, from: opening.from ?? [] });
}

/**
 * The same interest value with its assumed balance basis (if any) re-bounded by
 * the cycle's actual planned payment. Returns `r` itself when it has no basis
 * input. Pure: builds new objects, never mutates `r`.
 */
export function withPlannedPayment(r: Resolved<Cents>, paymentCents: Cents): Resolved<Cents> {
  if (r.source !== "derived") return r;
  const inputs = r.math.inputs;
  const idx = inputs.findIndex((x) => x.source === "assumed" && x.label === BASIS_LABEL);
  if (idx < 0) return r;
  const basis = inputs[idx] as Resolved<Cents>;
  const lo = Math.max(0, basis.value - assertNonNegativeCents(paymentCents, "planned payment"));
  const next = [...inputs];
  next[idx] = assumed(basis.value, { label: BASIS_LABEL, range: { lo, hi: basis.value }, from: basis.from ?? [] });
  const opts = r.label === undefined ? {} : { label: r.label };
  return derived(r.value, r.math.formula, next, opts);
}

/** Σ over each day of the cycle of max(0, balance at end of that day). */
export function dailyBalanceSum(openingCents: Cents, txnsInCycle: readonly DatedTxn[], days: number): bigint {
  const deltas = new Array<number>(days + 1).fill(0);
  for (const t of txnsInCycle) {
    assertCents(t.amountCents, `txn ${t.id} amount`);
    const { day } = parseDate(t.date);
    deltas[day] = assertCents(deltas[day]! + t.amountCents);
  }
  let bal = BigInt(openingCents);
  let sum = 0n;
  for (let d = 1; d <= days; d++) {
    bal += BigInt(deltas[d]!);
    if (bal > 0n) sum += bal;
  }
  return sum;
}

/** Deterministic txn order: date, then id. */
export function sortTxns<T extends DatedTxn>(txns: readonly T[]): T[] {
  return [...txns].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
