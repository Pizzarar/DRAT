/**
 * Monthly waterfall (E5). Each month the budget flows, in order:
 *
 *   1. every open debt's minimum (paid even when the budget is short; the gap
 *      is the shortfall and nothing else is funded);
 *   2. the emergency-fund floor: deposit to savings until the savings balance
 *      (after this month's savings interest) reaches the floor;
 *   3. extra to debts in `order` (the promo-cliff guard's priority targets first,
 *      then the strategy), spilling to the next debt once one is paid;
 *   4. whatever is left once every debt is at 0 → savings.
 *
 * Conservation per month (no shortfall):
 *   budget = Σ payments + efDeposit + savingsDeposit.
 */
import { addCents, assertNonNegativeCents, divHalfEven, sumCents, type Bps, type Cents } from "./money.js";
import { assumed, type Resolved } from "./resolved.js";
import type { Plan, SimInput } from "./types.js";

export interface WaterfallDebt {
  id: string;
  /** Statement balance this month. */
  owedCents: Cents;
  minPaymentCents: Cents;
}

export interface WaterfallArgs {
  budgetCents: Cents;
  debts: readonly WaterfallDebt[];
  /** Extra-payment order: every debt id in `debts` exactly once. */
  order: readonly string[];
  /** Savings still needed to reach the EF floor this month (≥ 0). */
  efNeedCents: Cents;
}

export interface WaterfallResult {
  pay: Map<string, Cents>;
  minimumsCents: Cents;
  paymentsCents: Cents;
  efDepositCents: Cents;
  savingsDepositCents: Cents;
  budgetShortfallCents: Cents;
}

export function allocateMonth(a: WaterfallArgs): WaterfallResult {
  assertNonNegativeCents(a.budgetCents, "budget");
  assertNonNegativeCents(a.efNeedCents, "emergency-fund need");
  const pay = new Map<string, Cents>();
  const byId = new Map<string, WaterfallDebt>();
  for (const d of a.debts) {
    pay.set(d.id, d.minPaymentCents);
    byId.set(d.id, d);
  }
  const minimumsCents = sumCents(a.debts.map((d) => d.minPaymentCents));
  const budgetShortfallCents = Math.max(0, minimumsCents - a.budgetCents);
  let rest = Math.max(0, a.budgetCents - minimumsCents);

  const efDepositCents = Math.min(rest, a.efNeedCents);
  rest -= efDepositCents;

  for (const id of a.order) {
    if (rest <= 0) break;
    const d = byId.get(id);
    if (!d) continue;
    const already = pay.get(id)!;
    const add = Math.min(rest, Math.max(0, d.owedCents - already));
    pay.set(id, already + add);
    rest -= add;
  }
  const paymentsCents = sumCents([...pay.values()]);
  return { pay, minimumsCents, paymentsCents, efDepositCents, savingsDepositCents: rest, budgetShortfallCents };
}

/** One month of savings interest: balance × rate ÷ 12, half-even. */
export function savingsInterest(balanceCents: Cents, apyBps: Bps): Cents {
  if (balanceCents <= 0 || apyBps === 0) return 0;
  return divHalfEven(BigInt(balanceCents) * BigInt(apyBps), 120_000n);
}

/** plan.efFloor, else 1 × monthly expenses (assumed), else $0 (assumed). */
export function resolveEfFloor(input: SimInput, plan: Plan): Resolved<Cents> {
  if (plan.efFloor !== undefined) return plan.efFloor;
  const exp = input.monthlyExpenses;
  if (exp !== undefined) {
    return assumed(exp.value, {
      label: "Emergency-fund floor (default: 1 × monthly expenses; editable)",
      from: exp.from ?? [],
    });
  }
  return assumed(0, { label: "Emergency-fund floor (default: no monthly expenses given → $0; editable)" });
}

export function resolveSavingsStart(input: SimInput): Resolved<Cents> {
  return input.savingsStart ?? assumed(0, { label: "Savings at start (not given: $0)" });
}

export function resolveSavingsApy(input: SimInput): Resolved<Bps> {
  return input.savingsApy ?? assumed(0, { label: "Savings rate (not given: 0%)" });
}

/** Savings closing balance after interest and deposits, overflow-checked. */
export function closeSavings(openingCents: Cents, interestCents: Cents, efCents: Cents, depositCents: Cents): Cents {
  return addCents(addCents(openingCents, interestCents, "savings"), addCents(efCents, depositCents, "savings"), "savings");
}
