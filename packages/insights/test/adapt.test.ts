import { describe, expect, it } from 'vitest';
import { toDetectTxns, transferTxnIds } from '../src/adapt';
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
});
