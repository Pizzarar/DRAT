import { addMonths, monthOf } from './dates';
import { derived, statement, sumResolved, type Resolved } from './resolved';
import { UNCATEGORIZED, type InsightTxn, type Month } from './types';

/**
 * Spend contribution of a txn in cents (positive = spend), or null if excluded.
 * Excluded: transfers; inflows (positive amount with no category).
 * Refunds (positive amount on a categorized txn) are negative spend, so they net.
 */
export function spendContribution(t: InsightTxn): number | null {
  if (t.isTransfer) return null;
  if (t.amountCents < 0) return -t.amountCents;
  if (t.amountCents > 0 && t.categoryId !== null) return -t.amountCents;
  return null;
}

const toInput = (t: InsightTxn): Resolved<number> => statement(spendContribution(t) as number, [
    { kind: 'txn', id: t.id },
    ...(t.categoryOverrideId ? [{ kind: 'override' as const, id: t.categoryOverrideId }] : []),
  ]);
const byId = (a: InsightTxn, b: InsightTxn) => (a.date + a.id < b.date + b.id ? -1 : 1);

export interface CategorySpend {
  categoryId: string;
  total: Resolved<number>;
}
export interface MonthSpend {
  month: Month;
  categories: CategorySpend[];
  total: Resolved<number>;
}

/** Spend per category for one month, largest first. Categories with net spend <= 0 are dropped. */
export function spendByCategory(txns: InsightTxn[], month: Month): MonthSpend {
  const groups = new Map<string, InsightTxn[]>();
  for (const t of txns.filter((x) => monthOf(x.date) === month && spendContribution(x) !== null).sort(byId)) {
    const key = t.categoryId ?? UNCATEGORIZED;
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(t);
  }
  const categories: CategorySpend[] = [];
  for (const [categoryId, list] of groups) {
    const total = sumResolved(`${categoryId} spend ${month}`, list.map(toInput));
    if (total.value > 0) categories.push({ categoryId, total });
  }
  categories.sort((a, b) => b.total.value - a.total.value || a.categoryId.localeCompare(b.categoryId));
  const total = derived(
    categories.reduce((a, c) => a + c.total.value, 0),
    `total spend in ${month} = sum of category totals`,
    categories.map((c) => c.total),
    `Total spend ${month}`,
  );
  return { month, categories, total };
}

/** Total spend per month, in the order of `months`. */
export function monthlySeries(txns: InsightTxn[], months: Month[]): { month: Month; total: Resolved<number> }[] {
  return months.map((month) => ({ month, total: spendByCategory(txns, month).total }));
}

export interface MerchantSpend {
  merchant: string;
  total: Resolved<number>;
}

/** Top n merchants by net spend over inclusive ISO range [from, to]. */
export function topMerchants(txns: InsightTxn[], range: { from: string; to: string }, n: number): MerchantSpend[] {
  const groups = new Map<string, InsightTxn[]>();
  for (const t of txns.filter((x) => x.date >= range.from && x.date <= range.to && spendContribution(x) !== null).sort(byId)) {
    (groups.get(t.merchant) ?? groups.set(t.merchant, []).get(t.merchant)!).push(t);
  }
  const out: MerchantSpend[] = [];
  for (const [merchant, list] of groups) {
    const total = sumResolved(`${merchant} spend ${range.from}..${range.to}`, list.map(toInput));
    if (total.value > 0) out.push({ merchant, total });
  }
  out.sort((a, b) => b.total.value - a.total.value || a.merchant.localeCompare(b.merchant));
  return out.slice(0, Math.max(0, n));
}

/** The n full months immediately before `month`, oldest first. */
export const priorMonths = (month: Month, n: number): Month[] =>
  Array.from({ length: n }, (_, i) => addMonths(month, i - n));
