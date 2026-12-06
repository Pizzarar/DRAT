import { derived, userSet, type Resolved } from '@clearpath/contract';
import { priorMonths, spendByCategory } from './rollups';
import type { InsightTxn, Month } from './types';

export const OVERSPEND_RATIO_NUM = 5; // 1.25 = 5/4
export const OVERSPEND_RATIO_DEN = 4;
export const MIN_DELTA_CENTS = 2500;

/** User category cap; factId is the Core fact id of the cap. */
export interface CategoryCap { categoryId: string; capCents: number; factId: string }

export interface OverspendFlag {
  categoryId: string;
  reasons: ('median' | 'cap')[];
  thisMonth: Resolved<number>;
  /** The 3 prior full months (oldest first); present when the median rule applied. */
  priorMonths?: { month: Month; total: Resolved<number> }[];
  median?: Resolved<number>;
  /** thisMonth - median */
  delta?: Resolved<number>;
  cap?: Resolved<number>;
  /** thisMonth - cap, when over cap */
  overCap?: Resolved<number>;
}

const median3 = (xs: number[]): number => [...xs].sort((a, b) => a - b)[1] as number;

/**
 * Overspend flags for `month`. caps: user inputs, one per category.
 * Median rule: this > 1.25 x median(prior 3 full months) AND delta >= $25; skipped when the
 * category has no spend at all in those 3 months (no history). Cap rule: this > cap.
 */
export function overspendFlags(txns: InsightTxn[], month: Month, caps: CategoryCap[] = []): OverspendFlag[] {
  const now = spendByCategory(txns, month);
  const prior = priorMonths(month, 3).map((m) => spendByCategory(txns, m));
  const flags: OverspendFlag[] = [];

  for (const c of now.categories) {
    const reasons: ('median' | 'cap')[] = [];
    const flag: OverspendFlag = { categoryId: c.categoryId, reasons, thisMonth: c.total };

    const hist = prior.map((p) => ({
      month: p.month,
      total: p.categories.find((x) => x.categoryId === c.categoryId)?.total ?? derived(0, `no ${c.categoryId} spend in ${p.month}`, [], { label: `${c.categoryId} spend ${p.month}` }),
    }));
    if (hist.some((h) => h.total.value > 0)) {
      const med = median3(hist.map((h) => h.total.value));
      const delta = c.total.value - med;
      if (c.total.value * OVERSPEND_RATIO_DEN > med * OVERSPEND_RATIO_NUM && delta >= MIN_DELTA_CENTS) {
        reasons.push('median');
        flag.priorMonths = hist;
        flag.median = derived(med, 'median of the 3 prior full months', hist.map((h) => h.total), { label: `Median prior 3 months (${c.categoryId})` });
        flag.delta = derived(delta, 'this month - median', [c.total, flag.median], { label: `Over median (${c.categoryId})` });
      }
    }

    const capIn = caps.find((x) => x.categoryId === c.categoryId);
    if (capIn && c.total.value > capIn.capCents) {
      reasons.push('cap');
      flag.cap = userSet(capIn.capCents, { from: [{ kind: 'fact', id: capIn.factId }], label: `Cap: ${c.categoryId}` });
      flag.overCap = derived(c.total.value - capIn.capCents, 'this month - cap', [c.total, flag.cap], { label: `Over cap (${c.categoryId})` });
    }
    if (reasons.length) flags.push(flag);
  }

  const size = (f: OverspendFlag) => Math.max(f.delta?.value ?? 0, f.overCap?.value ?? 0);
  return flags.sort((a, b) => size(b) - size(a) || a.categoryId.localeCompare(b.categoryId));
}
