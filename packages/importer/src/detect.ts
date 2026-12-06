import { addMonthsIso, daysToIso, isoToDays } from './dates.js';
import type { Cadence, RecurringSeries, SeriesCharge, SeriesKind } from './types.js';
import type { DetectTxn, TransferPair } from './transfers.js';

export interface DetectOptions {
  /** Reference date (ISO). Txns after it are ignored; series that stopped >1 period before it are dropped. */
  asOf: string;
  excludeTxnIds?: Iterable<string>;
  /** Output of findTransfers: debt_payment outflow legs become kind 'debt_payment'; all other
   *  legs of detected pairs (transfer legs, card-side inflows) are excluded from recurring. */
  transfers?: readonly TransferPair[];
}

export const AMOUNT_TOLERANCE = 0.1;

interface CadenceSpec { cadence: Cadence; nominal: number; tol: number; minHits: number }
/** Days between hits: nominal ± tol. */
const CADENCES: CadenceSpec[] = [
  { cadence: 'weekly', nominal: 7, tol: 1, minHits: 3 },
  { cadence: 'biweekly', nominal: 14, tol: 2, minHits: 3 },
  { cadence: 'monthly', nominal: 30.4, tol: 4, minHits: 3 },
  { cadence: 'quarterly', nominal: 91.3, tol: 8, minHits: 3 },
  { cadence: 'yearly', nominal: 365.25, tol: 12, minHits: 2 },
];
/** Fraction of intervals that must fit the cadence. */
const MIN_FIT = 0.8;

/**
 * categoryId -> kind for outflows. 'bill' = utilities, insurance, rent, phone_internet
 * (truth classes phone/internet as bills, not subscriptions); everything else
 * (subscriptions, entertainment, health, groceries CSA boxes, ...) = 'subscription'.
 * Inflow = 'income'. Debt-payment outflows = 'debt_payment'.
 */
const BILL_CATEGORIES = new Set(['utilities', 'insurance', 'rent', 'phone_internet']);

/** FNV-1a 32-bit, hex. Platform-free, sync. */
export function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export function seriesId(accountId: string, merchantKey: string, cadence: Cadence): string {
  return `${fnv1a(accountId)}${fnv1a(`${accountId}\u0000${merchantKey}\u0000${cadence}`)}`;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : Math.round((s[m - 1]! + s[m]!) / 2);
}

function fitCadence(days: number[]): { spec: CadenceSpec; fit: number } | null {
  const gaps: number[] = [];
  for (let i = 1; i < days.length; i++) gaps.push(days[i]! - days[i - 1]!);
  if (gaps.length === 0) return null;
  const med = median(gaps);
  let best: { spec: CadenceSpec; fit: number } | null = null;
  for (const spec of CADENCES) {
    if (Math.abs(med - spec.nominal) > spec.tol) continue;
    const ok = gaps.filter((g) => Math.abs(g - spec.nominal) <= spec.tol).length;
    const fit = ok / gaps.length;
    if (fit >= MIN_FIT && (!best || fit > best.fit)) best = { spec, fit };
  }
  return best;
}

function nextDate(last: string, cadence: Cadence): string {
  switch (cadence) {
    case 'weekly': return daysToIso(isoToDays(last) + 7);
    case 'biweekly': return daysToIso(isoToDays(last) + 14);
    case 'monthly': return addMonthsIso(last, 1);
    case 'quarterly': return addMonthsIso(last, 3);
    case 'yearly': return addMonthsIso(last, 12);
  }
}

function titleCase(key: string): string {
  return key.replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

/**
 * Detects recurring series. Grouped by accountId + merchantKey + sign; within a group, txns whose
 * amount is within ±10% of the group median form the candidate set (outliers like fees/refunds are
 * ignored). Needs ≥3 hits (yearly ≥2) whose gaps fit a cadence for ≥80% of intervals.
 *
 * confidence (0..1) = 0.5*intervalFit + 0.3*amountConsistency + 0.2*countFactor, where
 * amountConsistency = 1 - (maxDeviation/median)/0.1 (clamped), countFactor = min(1, hits/ (yearly?2:6)).
 * Output sorted by (accountId, merchantKey, cadence) for determinism.
 */
export function detectRecurring(txns: readonly DetectTxn[], opts: DetectOptions): RecurringSeries[] {
  const excluded = new Set(opts.excludeTxnIds ?? []);
  const debtOut = new Set<string>();
  for (const p of opts.transfers ?? []) {
    if (p.kind === 'debt_payment') debtOut.add(p.outTxnId);
    else excluded.add(p.outTxnId);
    excluded.add(p.inTxnId);
  }
  for (const id of debtOut) excluded.delete(id);
  const asOfDay = isoToDays(opts.asOf);

  const groups = new Map<string, DetectTxn[]>();
  for (const t of txns) {
    if (excluded.has(t.id) || t.amountCents === 0 || t.date > opts.asOf) continue;
    // Card-side inflow of a payment (categorized as debt_payment/transfer) is never a series.
    if (t.amountCents > 0 && (t.categoryId === 'debt_payment' || t.categoryId === 'transfer')) continue;
    const key = `${t.accountId}\u0000${t.merchantKey}\u0000${t.amountCents > 0 ? '+' : '-'}`;
    const g = groups.get(key);
    if (g) g.push(t); else groups.set(key, [t]);
  }

  const out: RecurringSeries[] = [];
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const med = median(g.map((t) => t.amountCents));
    const band = Math.abs(med) * AMOUNT_TOLERANCE;
    const hits = g
      .filter((t) => Math.abs(t.amountCents - med) <= band)
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    // collapse nothing: same-day duplicates would break gaps, so require distinct-ish dates via fit
    const days = hits.map((t) => isoToDays(t.date));
    const fitted = fitCadence(days);
    if (!fitted || hits.length < fitted.spec.minHits) continue;

    const first = hits[0]!;
    const last = hits[hits.length - 1]!;
    const { cadence } = fitted.spec;
    const typical = median(hits.map((t) => t.amountCents));
    const next = nextDate(last.date, cadence);
    // stale: next expected is more than one period before asOf
    if (asOfDay - isoToDays(next) > fitted.spec.nominal) continue;

    const categoryId = first.categoryId ?? null;
    let kind: SeriesKind;
    if (med > 0) kind = 'income';
    else if (hits.some((t) => debtOut.has(t.id)) || categoryId === 'debt_payment') kind = 'debt_payment';
    else kind = categoryId !== null && BILL_CATEGORIES.has(categoryId) ? 'bill' : 'subscription';

    const maxDev = Math.max(...hits.map((t) => Math.abs(t.amountCents - typical)));
    const amountConsistency = Math.max(0, 1 - maxDev / (Math.abs(typical) * AMOUNT_TOLERANCE));
    const countFactor = Math.min(1, hits.length / (cadence === 'yearly' ? 2 : 6));
    const confidence = Math.round((0.5 * fitted.fit + 0.3 * amountConsistency + 0.2 * countFactor) * 100) / 100;

    const charges: SeriesCharge[] = hits.map((t) => ({ txnId: t.id, date: t.date, amountCents: t.amountCents }));
    out.push({
      id: seriesId(first.accountId, first.merchantKey, cadence),
      merchant: titleCase(first.merchantKey),
      merchantKey: first.merchantKey,
      accountId: first.accountId,
      cadence,
      kind,
      categoryId,
      charges,
      typicalAmountCents: typical,
      nextExpectedDate: next,
      confidence,
    });
  }
  return out.sort((a, b) =>
    a.accountId < b.accountId ? -1 : a.accountId > b.accountId ? 1
    : a.merchantKey < b.merchantKey ? -1 : a.merchantKey > b.merchantKey ? 1
    : a.cadence < b.cadence ? -1 : a.cadence > b.cadence ? 1 : 0);
}
