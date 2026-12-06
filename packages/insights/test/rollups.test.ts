import { describe, expect, it } from 'vitest';
import { monthlySeries, spendByCategory, topMerchants } from '../src/rollups';
import { tx } from './helpers';

describe('spendByCategory', () => {
  it('empty month -> no categories, zero derived total', () => {
    const r = spendByCategory([], '2026-11');
    expect(r.categories).toEqual([]);
    expect(r.total.value).toBe(0);
    expect(r.total.source).toBe('derived');
  });
  it('sums outflows by category, sorted desc, month-scoped', () => {
    const r = spendByCategory(
      [tx('2026-11-01', -1000, 'A', 'food'), tx('2026-11-09', -2500, 'B', 'food'), tx('2026-11-03', -9000, 'C', 'rent'), tx('2026-10-31', -777, 'D', 'food')],
      '2026-11',
    );
    expect(r.categories.map((c) => [c.categoryId, c.total.value])).toEqual([['rent', 9000], ['food', 3500]]);
    expect(r.total.value).toBe(12500);
  });
  it('all uncategorized -> single uncategorized bucket', () => {
    const r = spendByCategory([tx('2026-11-01', -500, 'A', null), tx('2026-11-02', -700, 'B', null)], '2026-11');
    expect(r.categories).toHaveLength(1);
    expect(r.categories[0]!.categoryId).toBe('uncategorized');
    expect(r.categories[0]!.total.value).toBe(1200);
  });
  it('excludes transfers and inflows', () => {
    const r = spendByCategory(
      [tx('2026-11-01', -50000, 'Savings', null, true), tx('2026-11-01', 50000, 'Savings', null, true), tx('2026-11-01', 300000, 'Employer', null), tx('2026-11-02', -400, 'A', 'food')],
      '2026-11',
    );
    expect(r.total.value).toBe(400);
    expect(r.categories).toHaveLength(1);
  });
  it('refunds net against their category', () => {
    const r = spendByCategory([tx('2026-11-01', -12000, 'Shop', 'shopping'), tx('2026-11-05', 4500, 'Shop', 'shopping')], '2026-11');
    expect(r.categories[0]!.total.value).toBe(7500);
  });
  it('Resolved shape: derived with formula + statement inputs', () => {
    const r = spendByCategory([tx('2026-11-01', -1000, 'A', 'food'), tx('2026-11-02', -500, 'A', 'food')], '2026-11');
    const t = r.categories[0]!.total;
    expect(t.source).toBe('derived');
    expect(t.math!.formula).toContain('food');
    expect(t.math!.inputs.map((i) => [i.value, i.source])).toEqual([[1000, 'statement'], [500, 'statement']]);
    expect(t.math!.inputs.every((i) => i.from!.length === 1 && i.from![0]!.kind === 'txn')).toBe(true);
    expect(r.total.math!.inputs).toEqual([t]);
  });
  it('caps inputs for huge sums but keeps the true value', () => {
    const many = Array.from({ length: 100 }, (_, i) => tx('2026-11-01', -100, `M${i}`, 'food'));
    const t = spendByCategory(many, '2026-11').categories[0]!.total;
    expect(t.value).toBe(10000);
    expect(t.math!.inputs).toHaveLength(25);
  });
});

describe('monthlySeries', () => {
  it('returns a total per requested month incl. empty ones', () => {
    const s = monthlySeries([tx('2026-10-02', -100, 'A', 'x')], ['2026-09', '2026-10']);
    expect(s.map((m) => [m.month, m.total.value])).toEqual([['2026-09', 0], ['2026-10', 100]]);
  });
});

describe('topMerchants', () => {
  const data = [
    tx('2026-11-01', -3000, 'Big', 'a'), tx('2026-11-20', -3000, 'Big', 'a'), tx('2026-11-02', -4000, 'Mid', 'a'),
    tx('2026-11-03', -100, 'Tiny', null), tx('2026-11-04', -9999, 'Xfer', null, true), tx('2026-12-01', -999999, 'Out', 'a'),
  ];
  it('ranks by net spend within range, limits n, skips transfers', () => {
    const r = topMerchants(data, { from: '2026-11-01', to: '2026-11-30' }, 2);
    expect(r.map((m) => [m.merchant, m.total.value])).toEqual([['Big', 6000], ['Mid', 4000]]);
    expect(r[0]!.total.source).toBe('derived');
  });
  it('empty range -> []', () => {
    expect(topMerchants(data, { from: '2030-01-01', to: '2030-01-31' }, 5)).toEqual([]);
  });
});

describe('category override provenance', () => {
  it('statement leaf carries txn + override refs', () => {
    const t = { ...tx('2026-11-01', -1000, 'A', 'food'), categoryOverrideId: 'ov-1' };
    const leaf = spendByCategory([t], '2026-11').categories[0]!.total.math!.inputs[0] as { from: unknown };
    expect(leaf.from).toEqual([{ kind: 'txn', id: t.id }, { kind: 'override', id: 'ov-1' }]);
  });
});
