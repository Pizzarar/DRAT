/**
 * Extra-payment ordering strategies (E4). Pure comparators over the debts that
 * are open this month; the simulator calls `strategyOrder` once per month, so
 * the order follows balances and promo rates as they change.
 *
 * Ids compare by UTF-16 code units (`<`), never locale, so the order is
 * deterministic on every platform.
 */
import type { Month } from "../calendar.js";
import type { Bps, Cents } from "../money.js";
import type { Debt, Plan, Strategy } from "../types.js";

export interface OpenDebt {
  debt: Debt;
  /** Statement balance this month (opening + interest + fees + charges). */
  owedCents: Cents;
  minPaymentCents: Cents;
  /** APR in effect this month (the promo rate during a promo; 0 for deferred). */
  aprBps: Bps;
}

/** What an ordering strategy sees for one month. */
export interface OrderContext {
  month: Month;
  /** Debts with something owed (or a txn) this month, in input order. */
  open: ReadonlyArray<OpenDebt>;
}

/** The plan's effective strategy: `strategy`, else `{custom: order}`, else avalanche. */
export function effectiveStrategy(plan: Plan): Strategy {
  if (plan.strategy !== undefined) return plan.strategy;
  if (plan.order !== undefined) return { custom: [...plan.order] };
  return "avalanche";
}

export function strategyLabel(s: Strategy): string {
  return typeof s === "string" ? s : `custom (${s.custom.join(", ")})`;
}

const cmpId = (a: OpenDebt, b: OpenDebt) => (a.debt.id < b.debt.id ? -1 : a.debt.id > b.debt.id ? 1 : 0);

export function cmpAvalanche(a: OpenDebt, b: OpenDebt): number {
  return b.aprBps - a.aprBps || a.owedCents - b.owedCents || cmpId(a, b);
}

export function cmpSnowball(a: OpenDebt, b: OpenDebt): number {
  return a.owedCents - b.owedCents || b.aprBps - a.aprBps || cmpId(a, b);
}

/** owed ÷ minimum ascending, compared exactly by cross-multiplication; a $0 minimum ranks last. */
export function cmpCashflow(a: OpenDebt, b: OpenDebt): number {
  const am = a.minPaymentCents;
  const bm = b.minPaymentCents;
  if (am === 0 || bm === 0) {
    if (am === 0 && bm !== 0) return 1;
    if (bm === 0 && am !== 0) return -1;
    return cmpId(a, b);
  }
  const l = BigInt(a.owedCents) * BigInt(bm);
  const r = BigInt(b.owedCents) * BigInt(am);
  return l < r ? -1 : l > r ? 1 : cmpId(a, b);
}

/** Debt ids in extra-payment order for this month. Every open debt appears exactly once. */
export function strategyOrder(ctx: OrderContext, strategy: Strategy): string[] {
  const open = [...ctx.open];
  if (typeof strategy === "string") {
    const cmp = strategy === "avalanche" ? cmpAvalanche : strategy === "snowball" ? cmpSnowball : cmpCashflow;
    return open.sort(cmp).map((o) => o.debt.id);
  }
  const openIds = new Set(open.map((o) => o.debt.id));
  const listed = strategy.custom.filter((id) => openIds.has(id));
  const listedSet = new Set(listed);
  const rest = open.filter((o) => !listedSet.has(o.debt.id)).sort(cmpAvalanche);
  return [...listed, ...rest.map((o) => o.debt.id)];
}
