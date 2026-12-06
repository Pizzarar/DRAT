// WORKAROUND (SI-ADAPT-3): minimal fallback until @import block E detector lands; will be deleted in SI-ADAPT-3.
// Merchant "normalization" here is only lowercase+trim; real normalization belongs to @import.
import { byDateId } from './compare';
import { addCalendarMonths, addDays, daysBetween } from './dates';
import type { Cadence, RecurringSeries, SeriesCharge } from '@clearpath/importer';
import type { InsightTxn } from './types';

export const CADENCES: Cadence[] = ['weekly', 'biweekly', 'monthly', 'quarterly', 'yearly'];
const GAP: Record<Cadence, [number, number]> = {
  weekly: [5, 9], biweekly: [12, 16], monthly: [26, 35], quarterly: [85, 96], yearly: [355, 375],
};
const MIN_HITS: Record<Cadence, number> = { weekly: 3, biweekly: 3, monthly: 3, quarterly: 3, yearly: 2 };

/** ISO date one cadence period after `iso`. */
export function addCadence(iso: string, cadence: Cadence): string {
  switch (cadence) {
    case 'weekly': return addDays(iso, 7);
    case 'biweekly': return addDays(iso, 14);
    case 'monthly': return addCalendarMonths(iso, 1);
    case 'quarterly': return addCalendarMonths(iso, 3);
    case 'yearly': return addCalendarMonths(iso, 12);
  }
}

const hash = (s: string): string => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
};

export const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? (s[m] as number) : Math.round(((s[m - 1] as number) + (s[m] as number)) / 2);
};

/** Longest trailing run of charges that fits the cadence (gap window + amount within ±10% of previous). */
function trailingRun(charges: SeriesCharge[], cadence: Cadence): SeriesCharge[] {
  const [lo, hi] = GAP[cadence];
  let start = charges.length - 1;
  while (start > 0) {
    const a = charges[start - 1]!, b = charges[start]!;
    const gap = daysBetween(a.date, b.date);
    const diff = Math.abs(Math.abs(b.amountCents) - Math.abs(a.amountCents));
    if (gap < lo || gap > hi || diff * 10 > Math.abs(a.amountCents)) break;
    start--;
  }
  return charges.slice(start);
}

export function detectRecurring(txns: InsightTxn[]): RecurringSeries[] {
  const groups = new Map<string, { t: InsightTxn[]; key: string }>();
  for (const t of txns) {
    if (t.isTransfer || t.amountCents === 0) continue;
    const key = t.merchant.trim().toLowerCase();
    const gk = `${t.accountId}|${key}|${t.amountCents < 0 ? 'out' : 'in'}`;
    (groups.get(gk) ?? groups.set(gk, { t: [], key }).get(gk)!).t.push(t);
  }
  const out: RecurringSeries[] = [];
  for (const { t, key } of groups.values()) {
    t.sort(byDateId);
    const charges: SeriesCharge[] = t.map((x) => ({ txnId: x.id, date: x.date, amountCents: x.amountCents }));
    let best: { cadence: Cadence; run: SeriesCharge[] } | null = null;
    for (const cadence of CADENCES) {
      const run = trailingRun(charges, cadence);
      if (run.length >= MIN_HITS[cadence] && (!best || run.length > best.run.length)) best = { cadence, run };
    }
    if (!best) continue;
    const { cadence, run } = best;
    const last = run[run.length - 1]!;
    const latestTxn = t.find((x) => x.id === last.txnId)!;
    const accountId = t[0]!.accountId;
    out.push({
      id: hash(`${accountId}|${key}|${cadence}`),
      merchant: t[0]!.merchant.trim(),
      merchantKey: key,
      accountId,
      cadence,
      kind: last.amountCents < 0 ? 'subscription' : 'income',
      categoryId: latestTxn.categoryId,
      charges: run,
      typicalAmountCents: median(run.map((c) => c.amountCents)),
      nextExpectedDate: addCadence(last.date, cadence),
      confidence: Math.min(1, Math.max(0, 0.4 + 0.1 * run.length)),
    });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}
