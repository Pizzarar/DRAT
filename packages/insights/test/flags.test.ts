import { describe, expect, it } from 'vitest';
import { overspendFlags } from '../src/flags';
import { tx } from './helpers';

const hist = (cat: string, a: number, b: number, c: number) => [
  tx('2026-08-10', -a, 'M', cat), tx('2026-09-10', -b, 'M', cat), tx('2026-10-10', -c, 'M', cat),
];

const cap = (categoryId: string, capCents: number) => ({ categoryId, capCents, factId: `fact-${categoryId}` });

describe('overspendFlags', () => {
  it('empty month -> no flags', () => {
    expect(overspendFlags([], '2026-11')).toEqual([]);
    expect(overspendFlags(hist('food', 100, 100, 100), '2026-11')).toEqual([]);
  });
  it('no history -> no median flag, but cap still flags', () => {
    const t = [tx('2026-11-02', -90000, 'M', 'food')];
    expect(overspendFlags(t, '2026-11')).toEqual([]);
    const f = overspendFlags(t, '2026-11', [cap('food', 50000)]);
    expect(f).toHaveLength(1);
    expect(f[0]!.reasons).toEqual(['cap']);
    expect(f[0]!.overCap!.value).toBe(40000);
    expect(f[0]!.cap!.source).toBe('user');
    expect(f[0]!.cap!.from).toEqual([{ kind: 'fact', id: 'fact-food' }]);
    expect(f[0]!.median).toBeUndefined();
  });
  it('flags >1.25x median with delta>=$25 and carries the math', () => {
    const t = [...hist('food', 20000, 30000, 24000), tx('2026-11-05', -40000, 'M', 'food')];
    const [f] = overspendFlags(t, '2026-11');
    expect(f!.reasons).toEqual(['median']);
    expect(f!.median!.value).toBe(24000);
    expect(f!.delta!.value).toBe(16000);
    expect(f!.thisMonth.value).toBe(40000);
    expect(f!.priorMonths!.map((p) => p.month)).toEqual(['2026-08', '2026-09', '2026-10']);
    expect(f!.median!.source).toBe('derived');
    expect(f!.median!.math!.inputs.map((i) => i.value)).toEqual([20000, 30000, 24000]);
    expect(f!.delta!.math!.inputs).toEqual([f!.thisMonth, f!.median]);
  });
  it('boundaries: exactly 1.25x is not flagged; small delta under $25 is not flagged', () => {
    expect(overspendFlags([...hist('food', 20000, 20000, 20000), tx('2026-11-05', -25000, 'M', 'food')], '2026-11')).toEqual([]);
    expect(overspendFlags([...hist('tea', 1000, 1000, 1000), tx('2026-11-05', -3000, 'M', 'tea')], '2026-11')).toEqual([]);
    expect(overspendFlags([...hist('tea', 1000, 1000, 1000), tx('2026-11-05', -3600, 'M', 'tea')], '2026-11')).toHaveLength(1);
  });
  it('transfers and refunds do not trigger / are netted', () => {
    const t = [...hist('shop', 10000, 10000, 10000), tx('2026-11-05', -30000, 'M', 'shop'), tx('2026-11-06', 20000, 'M', 'shop'), tx('2026-11-07', -90000, 'X', null, true)];
    expect(overspendFlags(t, '2026-11')).toEqual([]);
  });
  it('both reasons can apply; sorted by size', () => {
    const t = [...hist('a', 10000, 10000, 10000), tx('2026-11-05', -20000, 'M', 'a'), ...hist('b', 1000, 1000, 1000), tx('2026-11-05', -5000, 'M', 'b')];
    const f = overspendFlags(t, '2026-11', [cap('a', 15000)]);
    expect(f.map((x) => x.categoryId)).toEqual(['a', 'b']);
    expect(f[0]!.reasons).toEqual(['median', 'cap']);
  });
  it('all-uncategorized spend is evaluated under the uncategorized bucket', () => {
    const t = [...hist('x', 1, 1, 1).map((x) => ({ ...x, categoryId: null })), tx('2026-11-05', -50000, 'M', null)];
    expect(overspendFlags(t, '2026-11').map((f) => f.categoryId)).toEqual(['uncategorized']);
  });
});
