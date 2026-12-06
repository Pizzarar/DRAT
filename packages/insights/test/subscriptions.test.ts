import { describe, expect, expectTypeOf, it } from 'vitest';
import { detectRecurring } from '@clearpath/importer';
import { toDetectTxns, transferTxnIds } from '../src/adapt';
import type {
  Cadence as InsightsCadence,
  RecurringSeries as InsightsRecurringSeries,
  SeriesCharge as InsightsSeriesCharge,
  SeriesKind as InsightsSeriesKind,
} from '../src/index';
import type { Cadence, RecurringSeries, SeriesCharge, SeriesKind } from '@clearpath/importer';
import { reviewSubscriptions } from '../src/subscriptions';
import { tx } from './helpers';
import type { InsightTxn } from '../src/types';
import { assertResolvedContract } from './walk';

const detect = (t: InsightTxn[], asOf = '2026-12-06') => detectRecurring(toDetectTxns(t), { asOf, excludeTxnIds: transferTxnIds(t) });
const series = (dates: string[], amt: number | number[], merchant = 'Netflix') =>
  detect(dates.map((d, i) => tx(d, -(Array.isArray(amt) ? amt[i]! : amt), merchant, 'subs')), dates[dates.length - 1]);

describe('importer detector via adapter', () => {
  it('returns the @import RecurringSeries contract (type-level)', () => {
    const s: RecurringSeries[] = detect([]);
    expectTypeOf(detect([])).toEqualTypeOf<RecurringSeries[]>();
    expectTypeOf<InsightsCadence>().toEqualTypeOf<Cadence>();
    expectTypeOf<InsightsSeriesKind>().toEqualTypeOf<SeriesKind>();
    expectTypeOf<InsightsSeriesCharge>().toEqualTypeOf<SeriesCharge>();
    expectTypeOf<InsightsRecurringSeries>().toEqualTypeOf<RecurringSeries>();
    expect(s).toEqual([]);
  });
  const cases: [string, string[], string][] = [
    ['weekly', ['2026-10-05', '2026-10-12', '2026-10-19', '2026-10-26'], '2026-11-02'],
    ['biweekly', ['2026-09-04', '2026-09-18', '2026-10-02', '2026-10-16'], '2026-10-30'],
    ['monthly', ['2026-08-31', '2026-09-30', '2026-10-31'], '2026-11-30'],
    ['quarterly', ['2026-01-15', '2026-04-15', '2026-07-15'], '2026-10-15'],
    ['yearly', ['2025-09-14', '2026-09-14'], '2027-09-14'],
  ];
  for (const [cadence, dates, next] of cases) {
    it(`detects ${cadence}`, () => {
      const [s, ...rest] = series(dates, 1299);
      expect(rest).toEqual([]);
      expect(s!.cadence).toBe(cadence);
      expect(s!.nextExpectedDate).toBe(next);
      expect(s!.kind).toBe('subscription');
      expect(s!.typicalAmountCents).toBe(-1299);
      expect(s!.merchantKey).toBe('netflix');
      expect(s!.confidence).toBeGreaterThan(0);
      expect(s!.confidence).toBeLessThanOrEqual(1);
      expect(s!.charges).toHaveLength(dates.length);
    });
  }
  it('needs 3 hits (yearly 2), stable id, ±10% amounts, skips transfers', () => {
    expect(series(['2026-09-01', '2026-10-01'], 500)).toEqual([]);
    expect(series(['2026-08-01', '2026-09-01', '2026-10-01'], [1000, 2000, 1000])).toEqual([]);
    expect(series(['2026-08-01', '2026-09-01', '2026-10-01'], 500)[0]!.id).toBe(series(['2026-08-01', '2026-09-01', '2026-10-01'], 500)[0]!.id);
    expect(detect(['2026-08-01', '2026-09-01', '2026-10-01'].map((d) => tx(d, -500, 'X', null, true)), '2026-10-02')).toEqual([]);
  });
  it('inflow -> income', () => {
    const s = detect(['2026-08-01', '2026-08-15', '2026-08-29'].map((d) => tx(d, 200000, 'Employer', null)), '2026-08-30');
    expect(s[0]!.kind).toBe('income');
    expect(s[0]!.cadence).toBe('biweekly');
  });
});

describe('reviewSubscriptions', () => {
  it('price hike: >5% and >= $1, absolute amounts', () => {
    const s = series(['2026-08-05', '2026-09-05', '2026-10-05', '2026-11-05'], [1299, 1299, 1299, 1399]);
    const [r] = reviewSubscriptions(s, '2026-11-10');
    expect(r!.priceHike!.delta.value).toBe(100);
    expect(r!.priceHike!.pctBp!.value).toBe(770);
    expect(r!.priceHike!.delta.source).toBe('derived');
    expect(r!.missed).toBeUndefined();
    expect(r!.annualCost.value).toBe(1399 * 12);
    assertResolvedContract(r);
  });
  it('no hike when under 5% or under $1', () => {
    expect(reviewSubscriptions(series(['2026-08-05', '2026-09-05', '2026-10-05'], [10000, 10000, 10400]), '2026-10-06')[0]!.priceHike).toBeUndefined();
    expect(reviewSubscriptions(series(['2026-08-05', '2026-09-05', '2026-10-05'], [500, 500, 520]), '2026-10-06')[0]!.priceHike).toBeUndefined();
  });
  it('missed monthly charge only after next + 5d grace', () => {
    const s = series(['2026-07-05', '2026-08-05', '2026-09-05'], 999);
    expect(s[0]!.nextExpectedDate).toBe('2026-10-05');
    expect(reviewSubscriptions(s, '2026-10-10')[0]!.missed).toBeUndefined();
    const m = reviewSubscriptions(s, '2026-10-11')[0]!.missed!;
    expect(m.daysLate.value).toBe(6);
    expect(m.nextExpected.value).toBe('2026-10-05');
    assertResolvedContract(m);
  });
  it('missed quarterly charge after 10d grace', () => {
    const s = series(['2026-01-15', '2026-04-15', '2026-07-15'], 5000, 'Insure');
    expect(reviewSubscriptions(s, '2026-10-25')[0]!.missed).toBeUndefined();
    expect(reviewSubscriptions(s, '2026-10-26')[0]!.missed).toBeDefined();
    expect(reviewSubscriptions(s, '2026-10-26')[0]!.annualCost.value).toBe(20000);
  });
  it('yearly series: annual cost = charge, grace 15d', () => {
    const s = series(['2025-09-14', '2026-09-14'], 13900, 'Prime');
    const [r] = reviewSubscriptions(s, '2026-12-06');
    expect(r!.annualCost.value).toBe(13900);
    expect(r!.missed).toBeUndefined();
    expect(reviewSubscriptions(s, '2027-10-01')[0]!.missed).toBeDefined();
  });
  it('annual cost = latest charge x periods, derived from the latest statement leaf (after a hike too)', () => {
    const s = series(['2026-08-05', '2026-09-05', '2026-10-05', '2026-11-05'], [1299, 1299, 1299, 1399]);
    expect(s[0]!.typicalAmountCents).toBe(-1299); // contract field stays the median
    const [r] = reviewSubscriptions(s, '2026-11-06');
    expect(r!.annualCost.value).toBe(1399 * 12);
    expect(r!.annualCost.source).toBe('derived');
    expect(r!.annualCost.math!.formula).toBe('latest charge × 12 per year');
    expect(r!.annualCost.math!.inputs).toEqual([r!.latest]);
    expect(r!.latest.from).toEqual([{ kind: 'txn', id: s[0]!.charges[3]!.txnId }]);
  });
  it('skips income series and empty list', () => {
    expect(reviewSubscriptions([], '2026-11-01')).toEqual([]);
    const inc = detect(['2026-08-01', '2026-08-15', '2026-08-29'].map((d) => tx(d, 200000, 'Employer', null)), '2026-08-30');
    expect(reviewSubscriptions(inc, '2026-09-01')).toEqual([]);
  });
});
