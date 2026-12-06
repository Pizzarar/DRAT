import { addMonthsAnchored, daysToIso, isoToDays } from './dates.js';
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
/** Largest single-gap deviation a holiday shift may cause (and is compensated by the next gap). */
const MAX_SHIFT_DAYS = 4;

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
    // A gap fits if it is on-cadence, or if it and its neighbour jointly span two periods
    // (a holiday/weekend shift: 17d + 11d for biweekly still sums to 2*14).
    let ok = 0;
    for (let i = 0; i < gaps.length; i++) {
      if (Math.abs(gaps[i]! - spec.nominal) <= spec.tol) { ok++; continue; }
      const nxt = gaps[i + 1];
      if (nxt !== undefined && Math.abs(gaps[i]! + nxt - 2 * spec.nominal) <= spec.tol
        && Math.abs(gaps[i]! - spec.nominal) <= MAX_SHIFT_DAYS && Math.abs(nxt - spec.nominal) <= MAX_SHIFT_DAYS
        && Math.abs(nxt - spec.nominal) > spec.tol) {
        ok += 2; i++;
      }
    }
    const fit = ok / gaps.length;
    if (fit >= MIN_FIT && (!best || fit > best.fit)) best = { spec, fit };
  }
  return best;
}

function nextDate(last: string, cadence: Cadence, anchorDay: number): string {
  switch (cadence) {
    case 'weekly': return daysToIso(isoToDays(last) + 7);
    case 'biweekly': return daysToIso(isoToDays(last) + 14);
    case 'monthly': return addMonthsAnchored(last, 1, anchorDay);
    case 'quarterly': return addMonthsAnchored(last, 3, anchorDay);
    case 'yearly': return addMonthsAnchored(last, 12, anchorDay);
  }
}

function titleCase(key: string): string {
  return key.replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

/** Max relative step between consecutive price segments (a +20% / -20% price change is a step; a
 *  charge >35% away from the current price is a different thing, not this series). */
export const MAX_STEP = 0.35;
/** Same-merchant charges closer than this cannot belong to one series (min cadence is weekly). */
const MIN_JOIN_GAP_DAYS = 5;
const MAX_JOIN_GAP_DAYS = 400;
/** A chain that contains a price step needs this many charges (>=2 old price + a new one, with room for
 *  cadence evidence); rejects irregular-amount decoys that chain by luck. */
const MIN_STEPPED_HITS = 4;

/** typicalAmountCents = median of the last N charges of the current price segment (tracks slow drift). */
const TYPICAL_WINDOW = 4;
const near = (a: number, ref: number, tol: number) => Math.abs(a - ref) <= Math.abs(ref) * tol;
const cmpStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** A candidate series: price segments in time order. Each segment is a run of charges within
 *  ±AMOUNT_TOLERANCE of that segment's median. `strays` are one-off outliers (fees, partial
 *  refunds) that were followed by a return to the previous price; they are not charges of the series. */
interface Chain { segs: DetectTxn[][]; day: number }

const segMed = (seg: DetectTxn[]) => median(seg.map((t) => t.amountCents));

/** How t could extend chain c: 1 = same price, 2 = outlier skipped (return to prior price), 3 = price step. */
function joinKind(c: Chain, t: DetectTxn, day: number): 1 | 2 | 3 | 0 {
  const gap = day - c.day;
  if (gap < MIN_JOIN_GAP_DAYS || gap > MAX_JOIN_GAP_DAYS) return 0;
  const last = c.segs[c.segs.length - 1]!;
  // same price: near the segment median, or near the previous charge (slowly drifting amounts, e.g. utilities)
  if (near(t.amountCents, segMed(last), AMOUNT_TOLERANCE)
    || near(t.amountCents, last[last.length - 1]!.amountCents, AMOUNT_TOLERANCE)) return 1;
  // a brand-new chain has no price yet: its 2nd charge may differ up to 2x tolerance (variable bills)
  if (c.segs.length === 1 && last.length === 1 && near(t.amountCents, last[0]!.amountCents, 2 * AMOUNT_TOLERANCE)) return 1;
  if (c.segs.length >= 2 && last.length === 1 && near(t.amountCents, segMed(c.segs[c.segs.length - 2]!), AMOUNT_TOLERANCE)) return 2;
  if (last.length >= 2 && near(t.amountCents, segMed(last), MAX_STEP)) return 3;
  return 0;
}

/**
 * Detects recurring series. Grouped by accountId + merchantKey + sign; within a group, txns are
 * walked in date order and assigned to chains (so two subscriptions at one merchant stay separate).
 * A charge extends a chain when it is ≥5 days after the chain's last charge and either
 *  - within ±10% of the current price segment's median (same price), or
 *  - within ±10% of the previous segment while the current segment is a lone outlier (the outlier
 *    is dropped: fee/refund noise), or
 *  - a price step (≤35% from the current segment) once the current segment has ≥2 charges.
 * So a series continues as ONE series through price rises/drops, with every charge kept in charges[].
 * Needs ≥3 hits (yearly ≥2) whose gaps fit a cadence for ≥80% of intervals (a +3d holiday shift
 * followed by a -3d catch-up counts as fitting), and ≥4 charges if the chain contains a price step.
 *
 * typicalAmountCents = median of the last 4 charges of the CURRENT (last) price segment, i.e. the price now being paid;
 * never a blend across steps. A lone charge after a step is the new price (hike detection).
 * nextExpectedDate for month-based cadences keeps the dominant day-of-month (no short-month drift).
 *
 * confidence (0..1) = 0.5*intervalFit + 0.3*amountConsistency + 0.2*countFactor, where
 * amountConsistency = 1 - (maxDeviation/segmentMedian)/0.1 (clamped; deviation measured within each
 * charge's own price segment), countFactor = min(1, hits/(yearly?2:6)).
 * Output sorted by (accountId, merchantKey, cadence, first charge) for determinism. If one group yields
 * several series of the same cadence, the 2nd+ get id suffix '#n' on merchantKey for uniqueness.
 */
export function detectRecurring(txns: readonly DetectTxn[], opts: DetectOptions): RecurringSeries[] {
  const explicit = new Set(opts.excludeTxnIds ?? []);
  const excluded = new Set(explicit);
  const debtOut = new Set<string>();
  for (const p of opts.transfers ?? []) {
    if (p.kind === 'debt_payment') debtOut.add(p.outTxnId);
    else excluded.add(p.outTxnId);
    excluded.add(p.inTxnId);
  }
  // debt_payment outflows stay (they become kind 'debt_payment') unless the caller excluded them.
  for (const id of debtOut) if (!explicit.has(id)) excluded.delete(id);
  const asOfDay = isoToDays(opts.asOf);

  const groups = new Map<string, DetectTxn[]>();
  for (const t of txns) {
    if (excluded.has(t.id) || t.amountCents === 0 || t.date > opts.asOf) continue;
    // Card-side inflow of a payment (categorized as debt_payment/transfer) is never a series;
    // neither is a transfer-categorized outflow (even when no transfer pairs were supplied).
    if (t.amountCents > 0 && (t.categoryId === 'debt_payment' || t.categoryId === 'transfer')) continue;
    if (t.amountCents < 0 && t.categoryId === 'transfer') continue;
    const key = `${t.accountId}\u0000${t.merchantKey}\u0000${t.amountCents > 0 ? '+' : '-'}`;
    const g = groups.get(key);
    if (g) g.push(t); else groups.set(key, [t]);
  }

  const out: RecurringSeries[] = [];
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    g.sort((a, b) => cmpStr(a.date, b.date) || cmpStr(a.id, b.id));
    const chains: Chain[] = [];
    for (const t of g) {
      const day = isoToDays(t.date);
      let best: { c: Chain; kind: 1 | 2 | 3; diff: number } | null = null;
      for (const c of chains) {
        const kind = joinKind(c, t, day);
        if (!kind) continue;
        const ref = segMed(c.segs[c.segs.length - (kind === 2 ? 2 : 1)]!);
        const diff = Math.abs(t.amountCents - ref) / Math.abs(ref);
        if (!best || kind < best.kind || (kind === best.kind && diff < best.diff)) best = { c, kind, diff };
      }
      if (!best) { chains.push({ segs: [[t]], day }); continue; }
      const { c, kind } = best;
      if (kind === 1) c.segs[c.segs.length - 1]!.push(t);
      else if (kind === 2) { c.segs.pop(); c.segs[c.segs.length - 1]!.push(t); }
      else c.segs.push([t]);
      c.day = day;
    }

    const made: RecurringSeries[] = [];
    for (const c of chains) {
      const hits = c.segs.flat();
      const days = hits.map((t) => isoToDays(t.date));
      const fitted = fitCadence(days);
      if (!fitted || hits.length < fitted.spec.minHits) continue;
      // 2-hit (yearly) evidence must be same-price; the 2x first-join slack needs >=3 hits
      if (hits.length < 3 && !near(hits[1]!.amountCents, hits[0]!.amountCents, AMOUNT_TOLERANCE)) continue;
      if (c.segs.length > 1 && hits.length < MIN_STEPPED_HITS) continue;

      const first = hits[0]!;
      const last = hits[hits.length - 1]!;
      const { cadence } = fitted.spec;
      const typical = segMed(c.segs[c.segs.length - 1]!.slice(-TYPICAL_WINDOW));
      const dayCount = new Map<number, number>();
      for (const t of hits) { const d = Number(t.date.slice(8, 10)); dayCount.set(d, (dayCount.get(d) ?? 0) + 1); }
      let anchor = 0, anchorN = 0;
      for (const [d, n] of dayCount) if (n > anchorN || (n === anchorN && d > anchor)) { anchor = d; anchorN = n; }
      const next = nextDate(last.date, cadence, anchor);
      // stale: next expected is more than one period before asOf
      if (asOfDay - isoToDays(next) > fitted.spec.nominal) continue;

      const catCount = new Map<string, number>();
      for (const t of hits) if (t.categoryId) catCount.set(t.categoryId, (catCount.get(t.categoryId) ?? 0) + 1);
      let categoryId: string | null = null, catN = 0;
      for (const [k, n] of catCount) if (n > catN) { categoryId = k; catN = n; }
      let kind: SeriesKind;
      if (typical > 0) kind = 'income';
      else if (hits.some((t) => debtOut.has(t.id)) || categoryId === 'debt_payment') kind = 'debt_payment';
      else kind = categoryId !== null && BILL_CATEGORIES.has(categoryId) ? 'bill' : 'subscription';

      let amountConsistency = 1;
      for (const s of c.segs) {
        const m = segMed(s);
        for (const t of s) amountConsistency = Math.min(amountConsistency, Math.max(0, 1 - Math.abs(t.amountCents - m) / (Math.abs(m) * AMOUNT_TOLERANCE)));
      }
      const countFactor = Math.min(1, hits.length / (cadence === 'yearly' ? 2 : 6));
      const confidence = Math.round((0.5 * fitted.fit + 0.3 * amountConsistency + 0.2 * countFactor) * 100) / 100;

      made.push({
        id: '',
        merchant: titleCase(first.merchantKey),
        merchantKey: first.merchantKey,
        accountId: first.accountId,
        cadence,
        kind,
        categoryId,
        charges: hits.map((t) => ({ txnId: t.id, date: t.date, amountCents: t.amountCents })),
        typicalAmountCents: typical,
        nextExpectedDate: next,
        confidence,
      });
    }
    const perCadence = new Map<Cadence, number>();
    for (const s of made) {
      const n = (perCadence.get(s.cadence) ?? 0) + 1;
      perCadence.set(s.cadence, n);
      s.id = seriesId(s.accountId, n === 1 ? s.merchantKey : `${s.merchantKey}#${n}`, s.cadence);
      out.push(s);
    }
  }
  return out.sort((a, b) =>
    cmpStr(a.accountId, b.accountId) || cmpStr(a.merchantKey, b.merchantKey) || cmpStr(a.cadence, b.cadence)
    || cmpStr(a.charges[0]!.date, b.charges[0]!.date) || cmpStr(a.charges[0]!.txnId, b.charges[0]!.txnId));
}
