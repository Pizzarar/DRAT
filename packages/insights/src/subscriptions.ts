import { addDays, daysBetween } from './dates';
import type { Cadence, RecurringSeries } from './recurring-contract';
import { derived, stated, type Resolved } from '@clearpath/contract';

export const GRACE_DAYS: Record<Cadence, number> = { weekly: 2, biweekly: 3, monthly: 5, quarterly: 10, yearly: 15 };
export const PERIODS_PER_YEAR: Record<Cadence, number> = { weekly: 52, biweekly: 26, monthly: 12, quarterly: 4, yearly: 1 };
export const HIKE_PCT = 5;
export const HIKE_MIN_CENTS = 100;

export interface SubscriptionReview {
  seriesId: string;
  merchant: string;
  cadence: Cadence;
  /** Magnitudes (positive cents) */
  latest: Resolved<number>;
  previous?: Resolved<number>;
  priceHike?: {
    delta: Resolved<number>;
    /** Absent when the previous charge was $0 (no percentage defined). */
    pctBp?: Resolved<number>;
  };
  missed?: { nextExpected: Resolved<string>; daysLate: Resolved<number> };
  annualCost: Resolved<number>;
}

const charge = (c: RecurringSeries['charges'][number], label?: string): Resolved<number> =>
  stated(Math.abs(c.amountCents), { from: [{ kind: 'txn', id: c.txnId }], ...(label ? { label } : {}) });

/** Review recurring outflow series (income is skipped). Pure; `today` is ISO. */
export function reviewSubscriptions(series: RecurringSeries[], today: string): SubscriptionReview[] {
  const out: SubscriptionReview[] = [];
  for (const s of series) {
    if (s.kind === 'income' || s.charges.length === 0) continue;
    const last = s.charges[s.charges.length - 1]!;
    const prev = s.charges.length > 1 ? s.charges[s.charges.length - 2]! : undefined;
    const latest = charge(last, `${s.merchant} latest charge`);
    const review: SubscriptionReview = {
      seriesId: s.id, merchant: s.merchant, cadence: s.cadence, latest,
      annualCost: undefined as unknown as Resolved<number>,
    };

    if (prev) {
      const previous = charge(prev, `${s.merchant} previous charge`);
      review.previous = previous;
      const d = latest.value - previous.value;
      // previous === 0 (e.g. a trial month): the absolute >= $1 rule decides; no percentage is defined.
      if (d * 100 > previous.value * HIKE_PCT && d >= HIKE_MIN_CENTS) {
        review.priceHike = {
          delta: derived(d, 'latest charge - previous charge', [latest, previous], { label: `${s.merchant} price increase` }),
          ...(previous.value > 0
            ? { pctBp: derived(Math.round((d * 10000) / previous.value), '(latest - previous) / previous, in basis points', [latest, previous], { label: `${s.merchant} price increase (bp)` }) }
            : {}),
        };
      }
    }

    const nextExpected = derived(s.nextExpectedDate, `last charge date + 1 ${s.cadence} period`, [
      stated(last.date, [{ kind: 'txn', id: last.txnId }]),
    ], { label: `${s.merchant} next expected charge` });
    const lateBy = daysBetween(s.nextExpectedDate, today);
    if (today > addDays(s.nextExpectedDate, GRACE_DAYS[s.cadence])) {
      review.missed = {
        nextExpected,
        daysLate: derived(lateBy, `today - next expected date (grace ${GRACE_DAYS[s.cadence]}d exceeded)`, [nextExpected], { label: `${s.merchant} days overdue` }),
      };
    }

    // Annual cost uses the current price (latest charge), not the median; typicalAmountCents stays the median.
    review.annualCost = derived(
      latest.value * PERIODS_PER_YEAR[s.cadence],
      `latest charge × ${PERIODS_PER_YEAR[s.cadence]} per year`,
      [latest],
      { label: `${s.merchant} annual cost` },
    );
    out.push(review);
  }
  return out;
}
