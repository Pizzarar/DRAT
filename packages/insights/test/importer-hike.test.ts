import { detectRecurring, type DetectTxn } from '@clearpath/importer';
import { describe, expect, it } from 'vitest';
import { reviewSubscriptions } from '../src/subscriptions';

describe('importer -> insights: price hike right after a >10% rise', () => {
  const txns: DetectTxn[] = ['2026-01-10', '2026-02-10', '2026-03-10', '2026-04-10', '2026-05-10', '2026-06-10']
    .map((date, i) => ({ id: `t${i}`, accountId: 'a', date, amountCents: i === 5 ? -1200 : -1000, merchantKey: 'streamly', categoryId: 'subscriptions' }));

  it('same series id before and after the hike charge', () => {
    const before = detectRecurring(txns.slice(0, 5), { asOf: '2026-05-15' });
    const after = detectRecurring(txns, { asOf: '2026-06-15' });
    expect(before).toHaveLength(1);
    expect(after).toHaveLength(1);
    expect(after[0]!.id).toBe(before[0]!.id);
    expect(after[0]!.charges).toHaveLength(6);
  });

  for (const today of ['2026-06-15', '2026-07-11']) {
    it(`flags the hike and keeps the series at ${today}`, () => {
      const series = detectRecurring(txns, { asOf: today });
      expect(series).toHaveLength(1);
      const reviews = reviewSubscriptions(series, today);
      expect(reviews).toHaveLength(1);
      expect(reviews[0]!.priceHike?.delta.value).toBe(200);
      expect(reviews[0]!.latest.value).toBe(1200);
      expect(reviews[0]!.previous?.value).toBe(1000);
      expect(reviews[0]!.annualCost.value).toBe(14400); // latest charge $12 x 12
    });
  }
});
