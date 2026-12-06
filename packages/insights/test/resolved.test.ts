import { describe, expect, it } from 'vitest';
import { overspendFlags } from '../src/flags';
import { monthlySeries, spendByCategory, topMerchants } from '../src/rollups';
import { assertResolvedContract } from './walk';
import { tx } from './helpers';

const ledger = [
  tx('2026-08-10', -20000, 'M', 'food'), tx('2026-09-10', -22000, 'M', 'food'), tx('2026-10-10', -21000, 'M', 'food'),
  tx('2026-11-10', -60000, 'M', 'food'), tx('2026-11-11', 5000, 'M', 'food'), tx('2026-11-12', -900, 'N', null),
  tx('2026-11-13', -5000, 'S', null, true), tx('2026-11-14', 100000, 'Pay', null),
];

describe('Resolved contract on outputs', () => {
  it('rollups + flags satisfy derived->math, statement->from', () => {
    let n = 0;
    n += assertResolvedContract(spendByCategory(ledger, '2026-11'));
    n += assertResolvedContract(monthlySeries(ledger, ['2026-08', '2026-11']));
    n += assertResolvedContract(topMerchants(ledger, { from: '2026-08-01', to: '2026-11-30' }, 5));
    n += assertResolvedContract(overspendFlags(ledger, '2026-11', [{ categoryId: 'food', capCents: 30000, factId: 'f1' }]));
    expect(n).toBeGreaterThan(20);
  });
});

describe('labels', () => {
  it('top-level outputs carry non-empty labels', () => {
    const m = spendByCategory(ledger, '2026-11');
    const labels = [m.total, ...m.categories.map((c) => c.total), ...topMerchants(ledger, { from: '2026-08-01', to: '2026-11-30' }, 5).map((x) => x.total),
      ...monthlySeries(ledger, ['2026-11']).map((x) => x.total)];
    for (const f of overspendFlags(ledger, '2026-11', [{ categoryId: 'food', capCents: 30000, factId: 'f1' }])) labels.push(f.thisMonth, f.median!, f.delta!, f.cap!, f.overCap!);
    expect(labels.length).toBeGreaterThan(8);
    for (const l of labels) expect(l.label?.length ?? 0).toBeGreaterThan(0);
  });
});

describe('fixture ledger contract', () => {
  it('every public output satisfies the Resolved contract and the demo scenarios are present', async () => {
    const { buildFixtureLedger, FIXTURE_MONTH, FIXTURE_MONTHS, FIXTURE_TODAY } = await import('../src/fixtures');
    const { detectRecurring } = await import('@clearpath/importer');
    const { toDetectTxns, transferTxnIds, withDisplayMerchants } = await import('../src/adapt');
    const { reviewSubscriptions } = await import('../src/subscriptions');
    const t = buildFixtureLedger();
    const caps = [{ categoryId: 'groceries', capCents: 40000, factId: 'f-g' }];
    const series = withDisplayMerchants(detectRecurring(toDetectTxns(t), { asOf: FIXTURE_TODAY, excludeTxnIds: transferTxnIds(t) }), t);
    const reviews = reviewSubscriptions(series, FIXTURE_TODAY);
    let n = 0;
    n += assertResolvedContract(spendByCategory(t, FIXTURE_MONTH));
    n += assertResolvedContract(monthlySeries(t, FIXTURE_MONTHS));
    n += assertResolvedContract(topMerchants(t, { from: '2026-06-01', to: '2026-11-30' }, 10));
    n += assertResolvedContract(overspendFlags(t, FIXTURE_MONTH, caps));
    n += assertResolvedContract(reviews);
    n += assertResolvedContract(series);
    expect(n).toBeGreaterThan(100);
    expect(buildFixtureLedger()).toEqual(t); // deterministic
    expect(reviews.find((r) => r.merchant === 'Streamy')!.priceHike).toBeDefined();
    expect(reviews.find((r) => r.merchant === 'CloudBox')!.missed).toBeDefined();
    expect(reviews.find((r) => r.merchant === 'PrimeShip')!.cadence).toBe('yearly');
    expect(reviews.find((r) => r.merchant === 'SafeHome Insurance')!.cadence).toBe('quarterly');
    expect(series.find((s) => s.merchant === 'Acme Payroll')!.cadence).toBe('biweekly');
    expect(overspendFlags(t, FIXTURE_MONTH).map((f) => f.categoryId)).toContain('dining');
  });
});
