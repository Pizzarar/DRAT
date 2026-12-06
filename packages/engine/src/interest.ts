/**
 * Cycle interest for one calendar-month cycle.
 *
 * Daily periodic rate = APR / 365 (also in leap years; a leap February has 29 days).
 *
 * - With dated txns in the cycle: average daily balance (ADB) × APR/365 × days.
 *   Since ADB = Σ daily balances / days, this equals Σ daily balances × APR / 365,
 *   computed exactly in integers. A txn counts in the balance from its own date
 *   onward. Days with a negative (credit) balance accrue 0. Source: derived.
 * - Without txns: opening × APR/365 × days (constant balance within the cycle).
 *   For an observed (historical) cycle this is a guess about the past → source
 *   "assumed" (except at 0% APR, where the result is 0 regardless). For a
 *   projected cycle it is the projection's own premise → source "derived".
 *
 * The plan's payment is applied at the end of the cycle (after interest), so it
 * does not reduce the ADB.
 *
 * The result is rounded half-even once (one posting).
 */
import { daysInMonth, parseDate, type Month } from "./calendar.js";
import { BPS_PER_UNIT, DAYS_PER_YEAR, assertCents, assertNonNegativeBps, divHalfEven, type Bps, type Cents } from "./money.js";
import { assumed, derived, stated, unionRefs, type Resolved } from "./resolved.js";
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
   * txn list makes the constant-balance result `assumed`.
   * "projected": a future cycle; constant balance is the model → `derived`.
   */
  basis?: "observed" | "projected";
  label?: string;
}

export const FORMULA_ADB = "average daily balance × APR ÷ 365 × days in cycle";
export const FORMULA_CONST = "opening balance × APR ÷ 365 × days in cycle";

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

  const bal = BigInt(Math.max(0, opening.value));
  const value = divHalfEven(bal * BigInt(apr.value) * BigInt(days), DENOM);
  const formula = `${FORMULA_CONST} (${days} days)`;
  // A projected cycle, or a 0% APR (0 whatever the balance did), is not a guess.
  if ((args.basis ?? "observed") === "projected" || apr.value === 0) {
    return derived(value, formula, [opening, apr], labelOpt);
  }
  return assumed(value, {
    label: `${args.label ?? `Interest ${month}`} (assumed: no dated transactions, balance held at the opening balance all cycle)`,
    from: unionRefs([opening, apr]),
    math: {
      formula: `${formula}; assumes the balance stayed constant (no dated transactions for ${month})`,
      inputs: [opening, apr],
    },
  });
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
