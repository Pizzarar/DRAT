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
      // one missed/skipped charge: the gap spans two periods
      if (Math.abs(gaps[i]! - 2 * spec.nominal) <= spec.tol) { ok++; continue; }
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

/** Largest level change still considered "this series" (a +20% / -20% price change is a step; a charge
 *  >35% away from the current level is a different thing and is not attached). */
export const MAX_STEP = 0.35;
/** Same-merchant charges closer than this (to the last on-level charge) cannot belong to one series. */
const MIN_JOIN_GAP_DAYS = 5;
const MAX_JOIN_GAP_DAYS = 400;
/** A charge within this of the current level's median is "on level". */
const ON_LEVEL_TOL = AMOUNT_TOLERANCE;
/** A level is established by 2 consecutive charges within this of each other. */
const LEVEL_PAIR_TOL = 0.05;
/** A new level inside ±10% (a 5-10% hike) is confirmed by two consecutive charges within this of each other. */
const NEAR_STEP_TOL = 0.03;
/** At least this share of a chain's charges must be on a level; the rest are outliers. */
const MIN_ON_LEVEL_SHARE = 0.8;

const near = (a: number, ref: number, tol: number) => Math.abs(a - ref) <= Math.abs(ref) * tol;
const rel = (a: number, ref: number) => Math.abs(a - ref) / Math.abs(ref);
const cmpStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Always an amount actually charged (upper-middle element of the sorted amounts; never an average). */
function pick(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[s.length >> 1]!;
}

interface Item { t: DetectTxn; on: boolean; ref: number }
/** A candidate series. `items` = every attached charge in date order; `on` marks charges on a price level,
 *  the rest are outliers (kept in charges[] but they never move the level or the cadence). `level` = charges
 *  of the CURRENT level. Before any level exists (`level` empty) charges are provisional outliers. */
interface Chain { items: Item[]; level: DetectTxn[]; lastOnDay: number }

const levelMed = (c: Chain) => median(c.level.map((t) => t.amountCents));

function refDay(c: Chain): number {
  return c.level.length ? c.lastOnDay : isoToDays(c.items[c.items.length - 1]!.t.date);
}

/** Whether/how t can extend c: 'init' = establishes the first level, 'on' = on level, 'off' = outlier. */
function classify(c: Chain, t: DetectTxn, day: number): { kind: 'init' | 'on' | 'off'; d: number } | null {
  const gap = day - refDay(c);
  if (gap < MIN_JOIN_GAP_DAYS || gap > MAX_JOIN_GAP_DAYS) return null;
  if (!c.level.length) {
    const d = rel(t.amountCents, c.items[c.items.length - 1]!.t.amountCents);
    return d <= LEVEL_PAIR_TOL ? { kind: 'init', d } : d <= MAX_STEP ? { kind: 'off', d } : null;
  }
  const d = rel(t.amountCents, levelMed(c));
  return d <= ON_LEVEL_TOL ? { kind: 'on', d } : d <= MAX_STEP ? { kind: 'off', d } : null;
}

function setLevel(c: Chain, run: Item[], day: number) {
  c.level = run.map((i) => i.t);
  const m = levelMed(c);
  for (const i of run) { i.on = true; i.ref = m; }
  c.lastOnDay = day;
}

function apply(c: Chain, t: DetectTxn, day: number, kind: 'init' | 'on' | 'off') {
  const prev = c.items[c.items.length - 1]!;
  const item: Item = { t, on: false, ref: 0 };
  c.items.push(item);
  if (!c.level.length) {
    if (kind !== 'init') return;
    setLevel(c, [prev, item], day);
    const m = levelMed(c);
    for (const i of c.items) if (!i.on && near(i.t.amountCents, m, ON_LEVEL_TOL)) { i.on = true; i.ref = m; }
    return;
  }
  const lm = levelMed(c);
  // a level change that HOLDS (two consecutive charges at the new amount) starts a new level
  const confirm = kind === 'off' ? (!prev.on && near(t.amountCents, prev.t.amountCents, LEVEL_PAIR_TOL))
    : (rel(t.amountCents, lm) > NEAR_STEP_TOL && near(t.amountCents, prev.t.amountCents, NEAR_STEP_TOL));
  if (confirm) {
    const runTol = kind === 'off' ? LEVEL_PAIR_TOL : NEAR_STEP_TOL;
    const run = [item];
    for (let i = c.items.length - 2; i >= 0 && near(c.items[i]!.t.amountCents, t.amountCents, runTol); i--) run.unshift(c.items[i]!);
    setLevel(c, run, day);
  } else if (kind === 'on') {
    item.on = true; item.ref = lm; c.level.push(t); c.lastOnDay = day;
  }
}

/**
 * Detects recurring series. Grouped by accountId + merchantKey + sign; within a group, txns are
 * walked in date order and assigned to chains (so two subscriptions at one merchant stay separate).
 *
 * Price-level model. A level is established by 2 consecutive charges within 5% of each other. A charge
 * within ±10% of the current level's median is on level. A level CHANGE that holds (2 consecutive charges
 * at the new amount: ≥3% off the old level within ±10%, or up to 35% off, each pair within 3%/5% of
 * each other) starts a new level inside the SAME series, so a hike/drop continues one series with both
 * prices in charges[]. A single off-level charge is an outlier: it stays in charges[] but does not move
 * the level, and cadence/gap checks use on-level charges only (gaps are measured from the last on-level
 * charge). Amounts that never settle (no stable level: ramps, bouncing card payments, irregular coffee)
 * are not recurring; at least 80% of a chain's charges (not counting trailing unconfirmed ones) must be on a level.
 *
 * Needs ≥3 on-level hits (yearly ≥2) whose gaps fit a cadence for ≥80% of intervals (a +3d holiday shift
 * followed by a -3d catch-up counts as fitting; so does one skipped period).
 *
 * typicalAmountCents = median (an actually charged amount, never an average of two prices) of the CURRENT
 * level's charges. A lone trailing new-price charge is an outlier until a 2nd confirms it, so typical
 * keeps the old price while charges[] already shows the new one (latest vs previous in charges[] is how a
 * hike is seen).
 * nextExpectedDate and the staleness check use the last on-schedule charge whatever its price (see below).
 * nextExpectedDate for month-based cadences keeps the dominant day-of-month (no short-month drift).
 *
 * confidence (0..1) = 0.5*intervalFit + 0.3*amountConsistency + 0.2*countFactor, where
 * amountConsistency = 1 - (maxDeviation/levelMedian)/0.1 over on-level charges (clamped),
 * countFactor = min(1, hits/(yearly?2:6)). Output sorted by (accountId, merchantKey, cadence, first
 * charge). Several series of one cadence from one group get id suffix '#n' on merchantKey, ordered by
 * (typicalAmountCents, first charge date) so ids don't depend on txn ids.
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
      let best: { c: Chain; kind: 'init' | 'on' | 'off'; d: number } | null = null;
      for (const c of chains) {
        const r = classify(c, t, day);
        if (!r) continue;
        const rank = r.kind === 'off' ? 1 : 0;
        if (!best || rank < (best.kind === 'off' ? 1 : 0) || (rank === (best.kind === 'off' ? 1 : 0) && r.d < best.d)) best = { c, ...r };
      }
      if (!best) { chains.push({ items: [{ t, on: false, ref: 0 }], level: [], lastOnDay: day }); continue; }
      apply(best.c, t, day, best.kind);
    }

    const made: RecurringSeries[] = [];
    for (const c of chains) {
      if (!c.level.length) continue;
      const onItems = c.items.filter((i) => i.on);
      // trailing off-level charges are not yet judged (an unconfirmed hike), so they don't count against the share
      let judged = c.items.length;
      while (judged > 0 && !c.items[judged - 1]!.on) judged--;
      if (onItems.length < judged * MIN_ON_LEVEL_SHARE) continue;
      const hits = onItems.map((i) => i.t);
      const fitted = fitCadence(hits.map((t) => isoToDays(t.date)));
      if (!fitted || hits.length < fitted.spec.minHits) continue;

      const first = c.items[0]!.t;
      // Schedule anchor: the last on-schedule charge whatever its price. A trailing off-level charge (an
      // unconfirmed hike) about one period after the last on-level charge counts for dates only; it does
      // not move the level or typicalAmountCents.
      let last = hits[hits.length - 1]!;
      for (let i = c.items.length - 1; i >= 0 && !c.items[i]!.on; i--) {
        const gap = isoToDays(c.items[i]!.t.date) - isoToDays(last.date);
        if (Math.abs(gap - fitted.spec.nominal) <= fitted.spec.tol) { last = c.items[i]!.t; break; }
      }
      const { cadence } = fitted.spec;
      const typical = pick(c.level.map((t) => t.amountCents));
      const dayCount = new Map<number, number>();
      for (const t of hits) { const d = Number(t.date.slice(8, 10)); dayCount.set(d, (dayCount.get(d) ?? 0) + 1); }
      let anchor = 0, anchorN = 0;
      for (const [d, n] of dayCount) if (n > anchorN || (n === anchorN && d > anchor)) { anchor = d; anchorN = n; }
      const next = nextDate(last.date, cadence, anchor);
      // stale: next expected is more than one period before asOf
      if (asOfDay - isoToDays(next) > fitted.spec.nominal) continue;

      const catCount = new Map<string, number>();
      for (const i of c.items) if (i.t.categoryId) catCount.set(i.t.categoryId, (catCount.get(i.t.categoryId) ?? 0) + 1);
      let categoryId: string | null = null, catN = 0;
      for (const [k, n] of catCount) if (n > catN) { categoryId = k; catN = n; }
      let kind: SeriesKind;
      if (typical > 0) kind = 'income';
      else if (hits.some((t) => debtOut.has(t.id)) || categoryId === 'debt_payment') kind = 'debt_payment';
      else kind = categoryId !== null && BILL_CATEGORIES.has(categoryId) ? 'bill' : 'subscription';

      let amountConsistency = 1;
      for (const i of onItems) amountConsistency = Math.min(amountConsistency, Math.max(0, 1 - rel(i.t.amountCents, i.ref) / AMOUNT_TOLERANCE));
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
        charges: c.items.map((i) => ({ txnId: i.t.id, date: i.t.date, amountCents: i.t.amountCents })),
        typicalAmountCents: typical,
        nextExpectedDate: next,
        confidence,
      });
    }
    // intrinsic order (not txn-id order) so '#n' suffixes survive id changes
    made.sort((a, b) => a.typicalAmountCents - b.typicalAmountCents || cmpStr(a.charges[0]!.date, b.charges[0]!.date));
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
    || cmpStr(a.charges[0]!.date, b.charges[0]!.date) || a.typicalAmountCents - b.typicalAmountCents
    || cmpStr(a.charges[0]!.txnId, b.charges[0]!.txnId));
}
