import { describe, expect, it } from 'vitest';
import { detectRecurring } from '@clearpath/importer';
import { toDetectTxns, transferTxnIds, withDisplayMerchants } from '../src/adapt';
import { tx } from './helpers';

describe('adapt', () => {
  it('maps InsightTxn to DetectTxn with a normalized merchantKey', () => {
    const t = tx('2026-01-05', -1299, '  NetFlix ', 'subs');
    expect(toDetectTxns([t])).toEqual([
      { id: t.id, accountId: 'chk', date: '2026-01-05', amountCents: -1299, merchantKey: 'netflix', categoryId: 'subs' },
    ]);
  });
  it('passes null category through and does not mutate input', () => {
    const t = tx('2026-01-05', -1, 'X', null);
    const copy = { ...t };
    expect(toDetectTxns([t])[0]!.categoryId).toBeNull();
    expect(t).toEqual(copy);
  });
  it('transferTxnIds selects only isTransfer txns', () => {
    const a = tx('2026-01-05', -100, 'A', null, true);
    const b = tx('2026-01-05', -100, 'B', null);
    expect([...transferTxnIds([a, b])]).toEqual([a.id]);
  });

  describe('withDisplayMerchants', () => {
    const txns = ['2026-08-05', '2026-09-05', '2026-10-05'].map((d) => tx(d, -999, 'CloudBox', 'subs'));
    const series = detectRecurring(toDetectTxns(txns), { asOf: '2026-10-06' });
    it('keeps the original merchant casing', () => {
      expect(series[0]!.merchant).toBe('Cloudbox');
      expect(withDisplayMerchants(series, txns)[0]!.merchant).toBe('CloudBox');
    });
    it('uses the most recent charge', () => {
      const renamed = txns.map((t, i) => (i === 2 ? { ...t, merchant: 'CloudBox Pro' } : t));
      expect(withDisplayMerchants(series, renamed)[0]!.merchant).toBe('CloudBox Pro');
    });
    it('falls back to the series merchant when the txn is missing', () => {
      expect(withDisplayMerchants(series, [])[0]!.merchant).toBe('Cloudbox');
    });
    it('does not mutate the input', () => {
      const copy = JSON.parse(JSON.stringify(series));
      const out = withDisplayMerchants(series, txns);
      expect(series).toEqual(copy);
      expect(out[0]).not.toBe(series[0]);
    });
  });
});
